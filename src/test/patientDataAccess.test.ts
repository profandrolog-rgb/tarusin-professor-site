import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const HOST_GLOBALS = {
  Response,
  Request,
  Headers,
  FormData,
  Blob,
  URL,
  TextEncoder,
  TextDecoder,
  TransformStream,
  AbortController,
  console,
  setTimeout,
  clearTimeout,
  crypto: { subtle: { digest: async () => new Uint8Array([0]).buffer } },
};

function loadFunction(name: string, sandbox: Record<string, unknown>) {
  const source = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8')
    .replace(/^import .*;\s*$/gm, '');
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(code, sandbox);
  const handler = sandbox.handler as ((req: Request) => Promise<Response>) | undefined;
  if (!handler) throw new Error(`${name}: handler not registered`);
  return handler;
}

interface AgentOptions {
  roles?: string[];
  runRow?: Record<string, unknown> | null;
  body?: Record<string, unknown>;
  gatewayReplies?: Array<Record<string, unknown>>;
}

async function invokeAgent(options: AgentOptions) {
  const updates: Array<{ table: string; payload: unknown }> = [];
  const queried: string[] = [];
  const from = vi.fn((table: string) => {
    queried.push(table);
    let inserting = false;
    const query: Record<string, unknown> = {};
    for (const key of ['select', 'eq', 'order', 'limit', 'ilike', 'or']) query[key] = () => query;
    query.insert = () => {
      inserting = true;
      return query;
    };
    query.update = (payload: unknown) => {
      updates.push({ table, payload });
      return query;
    };
    query.single = async () => {
      if (inserting) return { data: { id: 'synthetic-run' }, error: null };
      if (table === 'agent_runs') {
        return { data: options.runRow ?? null, error: options.runRow ? null : new Error('no rows') };
      }
      return { data: null, error: null };
    };
    query.maybeSingle = async () => ({ data: null, error: null });
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(
      table === 'user_roles'
        ? { data: (options.roles ?? []).map((role) => ({ role })), error: null }
        : { data: [], error: null },
    ).then(resolve);
    return query;
  });

  const replies = options.gatewayReplies ?? [];
  let replyIndex = 0;
  const fetchMock = vi.fn(async () => {
    const reply = replies[replyIndex++];
    if (!reply) throw new Error('AI gateway must not be called again');
    return new Response(JSON.stringify(reply));
  });

  const sandbox: Record<string, unknown> = {
    ...HOST_GLOBALS,
    Deno: {
      serve: (fn: (req: Request) => Promise<Response>) => {
        sandbox.handler = fn;
      },
      env: { get: () => 'test-value' },
    },
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'signed-in-user' } }, error: null }) },
      from,
    }),
    fetch: fetchMock,
    // Импорты в песочнице вырезаны: цепочка моделей подставляется прямым вызовом fetch.
    fetchWithModelChain: () => fetchMock(),
  };
  const handler = loadFunction('ai-agent', sandbox);
  const response = await handler(
    new Request('https://example.test', {
      method: 'POST',
      headers: { Authorization: 'Bearer synthetic-token', 'Content-Type': 'application/json' },
      body: JSON.stringify(options.body ?? { task: 'synthetic task' }),
    }),
  );
  return { text: await response.text(), updates, queried, from };
}

describe('ai-agent: session ownership', () => {
  it('refuses to resume a run owned by another user', async () => {
    const r = await invokeAgent({
      roles: ['admin'],
      runRow: { user_id: 'another-user', steps: [], pending_approval: null },
      body: { task: 'synthetic task', runId: 'synthetic-run' },
    });
    expect(r.text).toContain('Нет доступа к этой сессии');
    expect(r.updates).toHaveLength(0);
    expect(r.from).not.toHaveBeenCalledWith('patients');
  });

  it('refuses a run id that does not exist', async () => {
    const r = await invokeAgent({
      roles: ['admin'],
      runRow: null,
      body: { task: 'synthetic task', runId: 'synthetic-run' },
    });
    expect(r.text).toContain('Сессия не найдена');
    expect(r.updates).toHaveLength(0);
  });

  it('lets the owner resume their own run', async () => {
    const r = await invokeAgent({
      roles: ['admin'],
      runRow: {
        user_id: 'signed-in-user',
        steps: [{ type: 'messages', messages: [{ role: 'user', content: 'synthetic' }] }],
        pending_approval: null,
      },
      body: { task: 'synthetic task', runId: 'synthetic-run' },
      gatewayReplies: [{ choices: [{ message: { content: 'synthetic answer' } }] }],
    });
    expect(r.text).toContain('synthetic answer');
    expect(r.text).not.toContain('Нет доступа к этой сессии');
  });
});

describe('ai-agent: patient data tools', () => {
  const toolCallReply = {
    choices: [
      {
        message: {
          tool_calls: [
            { id: 'call-1', function: { name: 'patient_lookup', arguments: JSON.stringify({ query: 'synthetic' }) } },
          ],
        },
      },
    ],
  };

  it('blocks patient search for an account without a clinical role', async () => {
    const r = await invokeAgent({
      roles: ['parent'],
      body: { task: 'synthetic task' },
      gatewayReplies: [toolCallReply, { choices: [{ message: { content: 'synthetic answer' } }] }],
    });
    expect(r.text).toContain('нет доступа к данным пациентов');
    expect(r.from).not.toHaveBeenCalledWith('patients');
  });

  it('allows patient search for a surgeon', async () => {
    const r = await invokeAgent({
      roles: ['surgeon'],
      body: { task: 'synthetic task' },
      gatewayReplies: [toolCallReply, { choices: [{ message: { content: 'synthetic answer' } }] }],
    });
    expect(r.text).not.toContain('нет доступа к данным пациентов');
    expect(r.from).toHaveBeenCalledWith('patients');
  });
});

interface PdfOptions {
  roles?: string[];
  patientVisible?: boolean;
  visitOk?: boolean;
  body?: Record<string, unknown>;
}

async function invokePdf(options: PdfOptions) {
  const from = vi.fn((table: string) => {
    const query: Record<string, unknown> = {};
    for (const key of ['select', 'eq', 'order', 'limit', 'upsert', 'insert']) query[key] = () => query;
    query.maybeSingle = async () => {
      if (table === 'patients') {
        return { data: options.patientVisible ? { id: 'synthetic-patient' } : null, error: null };
      }
      if (table === 'patient_visits') {
        return { data: options.visitOk ? { id: 'synthetic-visit' } : null, error: null };
      }
      return { data: null, error: null };
    };
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(
      table === 'user_roles'
        ? { data: (options.roles ?? []).map((role) => ({ role })), error: null }
        : { data: [], error: null },
    ).then(resolve);
    return query;
  });

  const fetchMock = vi.fn(() => {
    throw new Error('AI must not be called');
  });

  const sandbox: Record<string, unknown> = {
    ...HOST_GLOBALS,
    Deno: {
      serve: (fn: (req: Request) => Promise<Response>) => {
        sandbox.handler = fn;
      },
      env: { get: () => 'test-value' },
    },
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'signed-in-user' } }, error: null }) },
      from,
      storage: { from: () => ({ download: async () => ({ data: null, error: new Error('no file') }) }) },
    }),
    fetch: fetchMock,
  };
  const handler = loadFunction('parse-medical-pdf', sandbox);
  const response = await handler(
    new Request('https://example.test', {
      method: 'POST',
      headers: { Authorization: 'Bearer synthetic-token', 'Content-Type': 'application/json' },
      body: JSON.stringify(
        options.body ?? {
          file_data: 'c3ludGhldGlj',
          file_name: 'synthetic.pdf',
          patient_id: 'synthetic-patient',
        },
      ),
    }),
  );
  return { response, from, fetchMock };
}

describe('parse-medical-pdf: patient binding', () => {
  it('rejects a patient the account cannot see before any AI call', async () => {
    const r = await invokePdf({ roles: ['admin'], patientVisible: false });
    expect(r.response.status).toBe(403);
    expect(await r.response.json()).toMatchObject({ error: 'Пациент недоступен для этой учётной записи' });
    expect(r.fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a visit that belongs to another patient', async () => {
    const r = await invokePdf({
      roles: ['admin'],
      patientVisible: true,
      visitOk: false,
      body: {
        file_data: 'c3ludGhldGlj',
        file_name: 'synthetic.pdf',
        patient_id: 'synthetic-patient',
        visit_id: 'synthetic-visit',
      },
    });
    expect(r.response.status).toBe(400);
    expect(await r.response.json()).toMatchObject({ error: 'visit_id не относится к указанному пациенту' });
    expect(r.fetchMock).not.toHaveBeenCalled();
  });

  it('still rejects an account without a clinical role', async () => {
    const r = await invokePdf({ roles: ['parent'], patientVisible: true });
    expect(r.response.status).toBe(403);
    expect(r.fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a stored file that belongs to another patient folder', async () => {
    const r = await invokePdf({
      roles: ['admin'],
      patientVisible: true,
      body: { storage_bucket: 'patient-lab-docs', storage_path: 'other-patient/123-scan.pdf', file_name: 'scan.pdf', patient_id: 'synthetic-patient' },
    });
    expect(r.response.status).toBe(403);
    expect(r.fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a stored file from the same patient folder (reaches storage)', async () => {
    const r = await invokePdf({
      roles: ['admin'],
      patientVisible: true,
      body: { storage_bucket: 'patient-lab-docs', storage_path: 'synthetic-patient/123-scan.pdf', file_name: 'scan.pdf', patient_id: 'synthetic-patient' },
    });
    expect(r.response.status).not.toBe(403);
  });

  it('rejects an editor: articles role cannot write lab results', async () => {
    const r = await invokePdf({ roles: ['editor'], patientVisible: true, visitOk: true });
    expect(r.response.status).toBe(403);
    expect(r.fetchMock).not.toHaveBeenCalled();
  });
});

async function invokeBot(secret: string | null, headerValue?: string) {
  const from = vi.fn(() => {
    const query: Record<string, unknown> = {};
    for (const key of ['select', 'eq', 'order', 'limit', 'update', 'insert']) query[key] = () => query;
    query.maybeSingle = async () => ({ data: null, error: null });
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
    return query;
  });
  const createClient = vi.fn(() => ({ from }));
  const fetchMock = vi.fn(() => {
    throw new Error('Telegram must not be called');
  });

  const sandbox: Record<string, unknown> = {
    ...HOST_GLOBALS,
    Deno: {
      serve: (fn: (req: Request) => Promise<Response>) => {
        sandbox.handler = fn;
      },
      env: { get: (key: string) => (key === 'TELEGRAM_WEBHOOK_SECRET' ? secret : 'test-value') },
    },
    createClient,
    fetch: fetchMock,
  };
  const handler = loadFunction('surgery-referral-bot', sandbox);
  const response = await handler(
    new Request('https://example.test', {
      method: 'POST',
      headers: headerValue ? { 'X-Telegram-Bot-Api-Secret-Token': headerValue } : {},
      body: JSON.stringify({}),
    }),
  );
  return { response, createClient, fetchMock };
}

describe('surgery-referral-bot: webhook secret', () => {
  it('rejects an update without the secret when the secret is configured', async () => {
    const r = await invokeBot('synthetic-secret');
    expect(r.response.status).toBe(403);
    expect(r.createClient).not.toHaveBeenCalled();
    expect(r.fetchMock).not.toHaveBeenCalled();
  });

  it('accepts an update carrying the configured secret', async () => {
    const r = await invokeBot('synthetic-secret', 'synthetic-secret');
    expect(r.response.status).toBe(200);
    expect(r.createClient).toHaveBeenCalled();
  });

  it('keeps working while no secret is configured', async () => {
    const r = await invokeBot(null);
    expect(r.response.status).toBe(200);
    expect(r.createClient).toHaveBeenCalled();
  });
});
