// Общий помощник вызова AI-шлюза с таймаутом и автоматическим переключением на fallback-модель.
// Три ступени по порядку: основная модель, запасная и третья через другого поставщика.
// Следующая ступень включается при отказе предыдущей (модель отключена, лимит, сбой, таймаут).

import { envChainKeys, planModelChain, shouldFailover } from './modelChain.ts';

export interface AiCallOptions {
  url: string;                    // endpoint (gateway или openrouter)
  headers: Record<string, string>;
  buildBody: (model: string) => any; // билдер тела под конкретную модель
  primary: string;
  fallback?: string;
  timeoutMs?: number;             // по умолчанию 120000
  label?: string;                 // для логов
}

export interface AiCallResult {
  json: any;
  modelUsed: string;
  wasFallback: boolean;
}

const RETRIABLE_STATUS = new Set([404, 400, 502, 503]);

function isRetriablePayload(status: number, bodyText: string): boolean {
  if (RETRIABLE_STATUS.has(status)) {
    // 400 повторяем только если это точно про модель
    if (status === 400) return /model|not_found|unsupported|unavailable|invalid_model/i.test(bodyText);
    return true;
  }
  return false;
}

async function once(url: string, headers: Record<string, string>, body: any, timeoutMs: number) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      throw new Error(`Модель ${body?.model || '?'} не ответила за ${Math.round(timeoutMs / 1000)} с (таймаут).`);
    }
    throw e;
  } finally {
    clearTimeout(to);
  }
}

export async function callWithFallback(opts: AiCallOptions): Promise<AiCallResult> {
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const label = opts.label || 'ai-call';
  const own = [opts.primary, opts.fallback].filter((m): m is string => !!m);

  // Три ступени: основная, запасная и третья через другого поставщика (см. modelChain.ts).
  // Для адресов вне двух шлюзов остаётся прежняя пара основная → запасная.
  const planned = planModelChain(opts.url, own, envChainKeys());
  const steps = planned.length
    ? planned.map((a) => ({
        url: a.url,
        model: a.model,
        headers: a.home ? opts.headers : { Authorization: `Bearer ${a.key}` },
      }))
    : [...new Set(own)].map((model) => ({ url: opts.url, model, headers: opts.headers }));

  const failures: string[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const isLast = i === steps.length - 1;
    let res: { ok: boolean; status: number; text: string };
    try {
      res = await once(step.url, step.headers, opts.buildBody(step.model), timeoutMs);
    } catch (e) {
      failures.push(`${step.model}: ${(e as Error).message}`);
      if (isLast) throw new Error(`${label}: ${failures.join(' | ')}`);
      console.warn(`[${label}] ${step.model} failed (${(e as Error).message}), trying next model`);
      continue;
    }
    if (res.ok) {
      try { return { json: JSON.parse(res.text), modelUsed: step.model, wasFallback: i > 0 }; }
      catch (e) { throw new Error(`${label}: не удалось распарсить ответ ${step.model} (${(e as Error).message})`); }
    }
    failures.push(`${step.model} → HTTP ${res.status}: ${res.text.slice(0, 300)}`);
    if (isLast || !(shouldFailover(res.status, res.text) || isRetriablePayload(res.status, res.text))) {
      throw new Error(`${label} ${failures.join(' | ')}`);
    }
    console.warn(`[${label}] ${step.model} failed (${res.status}), trying next model`);
  }
  throw new Error(`${label}: ни одна модель не ответила`);
}

// Достать текст-ответ chat-completions
export function extractCompletion(json: any): string {
  return String(json?.choices?.[0]?.message?.content ?? '');
}
