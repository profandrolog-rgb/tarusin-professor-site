import { assertEquals, assert } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { autoEnable, enqueueStreams, setStreamEnabled, streamStatuses, verifyStream } from './streams.ts';

Deno.test('самозапуск: ключ расписания вместо Authorization; ошибка пишется только кодом', async () => {
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  const vars = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'CRON_INVOKE_KEY'];
  const old = vars.map((name) => Deno.env.get(name));
  Deno.env.set('SUPABASE_URL', 'https://backend.example');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service');
  Deno.env.set('SUPABASE_ANON_KEY', 'test-anon');
  Deno.env.set('CRON_INVOKE_KEY', 'test-cron');
  const errors: unknown[][] = [];
  console.error = (...args) => errors.push(args);
  let complete!: () => void;
  const completed = new Promise<void>((resolve) => { complete = resolve; });
  let headers: Headers | undefined;
  let body = '';
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (url.includes('/rest/v1/')) return new Response(JSON.stringify([{
      object_key: 'article-videos/test.mp4', status: 'uploading', enabled: false,
      file_size: 100, bytes_sent: 58, locked_until: null,
      updated_at: new Date(Date.now() - 60_000).toISOString(),
    }]), { headers: { 'Content-Type': 'application/json' } });
    headers = new Headers(init?.headers);
    body = String(init?.body);
    const response = new Response('private response must not be logged', { status: 403 });
    queueMicrotask(() => queueMicrotask(complete));
    return response;
  }) as typeof fetch;
  try {
    const rows = await streamStatuses(['article-videos/test.mp4']);
    await completed;
    // body.cancel and the logging continuation finish before the next task.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert(headers);
    assertEquals(headers.get('x-cron-key'), 'test-cron');
    assertEquals(headers.get('Authorization'), null);
    assertEquals(JSON.parse(body), { operation: 'stream_tick', objectKey: 'article-videos/test.mp4' });
    assertEquals(rows[0].objectKey, 'article-videos/test.mp4');
    assertEquals(errors, [['article-video-stream kick: HTTP 403']]);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
    vars.forEach((name, i) => old[i] === undefined ? Deno.env.delete(name) : Deno.env.set(name, old[i]!));
  }
});

/** Подменяет сеть: записывает запросы к базе и отвечает строкой таблицы. */
async function withBackend(row: Record<string, unknown> | null, run: (calls: Array<{ method: string; url: URL; body: unknown }>) => Promise<void>) {
  const originalFetch = globalThis.fetch;
  const vars = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'CRON_INVOKE_KEY'];
  const old = vars.map((name) => Deno.env.get(name));
  vars.forEach((name) => Deno.env.set(name, name === 'SUPABASE_URL' ? 'https://backend.example' : 'test'));
  const calls: Array<{ method: string; url: URL; body: unknown }> = [];
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = String(init?.method ?? 'GET').toUpperCase();
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const single = String(new Headers(init?.headers).get('Accept') ?? '').includes('vnd.pgrst.object');
    const data = url.pathname.endsWith('/disease_articles') ? { title: 'Статья' } : row;
    return new Response(JSON.stringify(single ? data : data ? [data] : []), { headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
    vars.forEach((name, i) => old[i] === undefined ? Deno.env.delete(name) : Deno.env.set(name, old[i]!));
  }
}

const readyRow = {
  id: 'row-1', object_key: 'article-videos/test.mp4', title: 'Статья — Этап', video_id: null, status: 'ready',
  enabled: true, manual_off: false, file_size: 100, bytes_sent: 100, duration_seconds: 12, error: null,
  locked_until: null, updated_at: new Date().toISOString(),
};

Deno.test('готовность: поток открылся и длительность больше 0 — проверка пройдена', async () => {
  const probed: string[] = [];
  await verifyStream(12, () => Promise.resolve('https://x.video.cloud.yandex.net/m.m3u8'), (u) => { probed.push(u); return Promise.resolve(200); });
  assertEquals(probed.length, 1);
});

Deno.test('готовность: нулевая длительность, нет адреса или поток не открылся — понятная ошибка', async () => {
  const ok = () => Promise.resolve(200);
  const url = () => Promise.resolve('https://x.video.cloud.yandex.net/m.m3u8');
  await assertRejects(() => verifyStream(0, url, ok), Error, 'длительность');
  await assertRejects(() => verifyStream(null, url, ok), Error, 'длительность');
  await assertRejects(() => verifyStream(12, () => Promise.resolve(null), ok), Error, 'не открылась');
  await assertRejects(() => verifyStream(12, url, () => Promise.resolve(404)), Error, 'не открылась');
  await assertRejects(() => verifyStream(12, url, () => Promise.reject(new Error('net'))), Error, 'не открылась');
});

Deno.test('автоматическое включение: только готовый ролик, не выключенный врачом', async () => {
  await withBackend(readyRow, async (calls) => {
    await autoEnable(createClient('https://backend.example', 'test'), 'row-1');
    assertEquals(calls.length, 1);
    assertEquals(calls[0].method, 'PATCH');
    assertEquals(calls[0].body && (calls[0].body as { enabled: boolean }).enabled, true);
    assertEquals(calls[0].url.searchParams.get('manual_off'), 'eq.false');
    assertEquals(calls[0].url.searchParams.get('status'), 'eq.ready');
    assertEquals(calls[0].url.searchParams.get('id'), 'eq.row-1');
  });
});

Deno.test('ручное выключение запоминается, ручное включение снимает запрет', async () => {
  await withBackend(readyRow, async (calls) => {
    await setStreamEnabled('article-videos/test.mp4', false);
    const off = calls[0].body as { enabled: boolean; manual_off: boolean };
    assertEquals([off.enabled, off.manual_off], [false, true]);
    await setStreamEnabled('article-videos/test.mp4', true);
    const on = calls[1].body as { enabled: boolean; manual_off: boolean };
    assertEquals([on.enabled, on.manual_off], [true, false]);
  });
});

Deno.test('повторное сохранение: уже стоящий в очереди ролик не дублируется и не запускается заново', async () => {
  await withBackend(readyRow, async (calls) => {
    const out = await enqueueStreams({ id: '', slug: 'statya' }, [{ objectKey: 'article-videos/test.mp4', caption: 'Этап' }], true);
    assertEquals(out.length, 1);
    assertEquals(calls.filter((c) => c.method !== 'GET').length, 0);
    assertEquals(calls.filter((c) => c.url.pathname.includes('/functions/')).length, 0);
  });
});
