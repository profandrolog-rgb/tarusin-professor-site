import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const names = ['summarize-patient-anamnesis', 'extract-visit-labs', 'interpret-metabolic-indices'];

async function invoke(name: string, role: string, authenticated = true, roleFails = false, token = true, method = 'POST') {
  const source = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8')
    .replace(/^import .*;\s*$/gm, '');
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let handler: ((req: Request) => Promise<Response>) | undefined;
  const from = vi.fn((table: string) => {
    const result = { data: table === 'patients' ? { full_name: 'Synthetic patient' } : [], error: null };
    const query: Record<string, unknown> = {};
    for (const key of ['select', 'eq', 'order']) query[key] = () => query;
    query.maybeSingle = async () => table === 'metabolic_maps'
      ? { data: { id: 'synthetic-map', indices_interpretation: { hash: 'cached-hash', groups: [] } }, error: null }
      : result;
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return query;
  });
  const rpc = vi.fn(async (_name: string, args: Record<string, string>) => ({
    data: !roleFails && authenticated && role === args._role,
    error: roleFails ? new Error('Role check failed') : null,
  }));
  const claims = async () => ({ data: authenticated ? { claims: { sub: 'verified-user' } } : null, error: authenticated ? null : new Error('Invalid token') });
  const createClient = vi.fn(() => ({
    auth: { getClaims: claims, getUser: async () => ({ data: { user: authenticated ? { id: 'verified-user' } : null }, error: authenticated ? null : new Error('Invalid token') }) },
    rpc, from,
  }));
  const fetch = vi.fn(() => { throw new Error('AI must not be called'); });
  runInNewContext(code, {
    Deno: { serve: (fn: typeof handler) => { handler = fn; }, env: { get: (key: string) => key === 'SUPABASE_URL' ? 'https://example.test' : 'test-value' } },
    createClient, fetch, Response, Request, TextEncoder,
    crypto: { subtle: { digest: async () => new Uint8Array([0]).buffer } },
    console, setTimeout, clearTimeout,
    callWithFallback: fetch, extractCompletion: vi.fn(),
  });
  if (!handler) throw new Error('Handler not registered');
  // Match the deterministic digest used above without calling AI.
  if (name === 'interpret-metabolic-indices') {
    from.mockImplementation(() => {
      const query: Record<string, unknown> = {};
      for (const key of ['select', 'eq']) query[key] = () => query;
      query.maybeSingle = async () => ({ data: { id: 'synthetic-map', indices_interpretation: { hash: '00', groups: [] } }, error: null });
      return query;
    });
  }
  const req = new Request('https://example.test', {
    method,
    headers: token ? { Authorization: 'Bearer synthetic-token', 'Content-Type': 'application/json' } : {},
    ...(method === 'POST' ? { body: JSON.stringify({ patient_id: 'synthetic-patient', indices: [] }) } : {}),
  });
  const response = await handler(req);
  return { response, from, rpc, fetch };
}

for (const name of names) {
  describe(`${name}: clinical role protection`, () => {
    it('rejects a missing session before reading patient data', async () => {
      const r = await invoke(name, 'admin', true, false, false);
      expect(r.response.status).toBe(401);
      expect(r.from).not.toHaveBeenCalled();
      expect(r.fetch).not.toHaveBeenCalled();
    });
    it('rejects an invalid session before reading patient data', async () => {
      const r = await invoke(name, 'admin', false);
      expect(r.response.status).toBe(401);
      expect(r.from).not.toHaveBeenCalled();
      expect(r.fetch).not.toHaveBeenCalled();
    });
    for (const role of ['parent', 'editor', 'surgeon']) {
      it(`denies ${role} access to administrator-only clinical data`, async () => {
        const r = await invoke(name, role);
        expect(r.response.status).toBe(403);
        expect(r.from).not.toHaveBeenCalled();
        expect(r.fetch).not.toHaveBeenCalled();
        expect(r.rpc).toHaveBeenCalledWith('has_role', { _user_id: 'verified-user', _role: 'admin' });
      });
    }
    it('fails closed when the server cannot verify the role', async () => {
      const r = await invoke(name, 'admin', true, true);
      expect(r.response.status).toBe(403);
      expect(r.from).not.toHaveBeenCalled();
      expect(r.fetch).not.toHaveBeenCalled();
    });
    it('preserves administrator access to existing empty-history/cache paths', async () => {
      const r = await invoke(name, 'admin');
      expect(r.response.status).toBe(200);
      expect(r.from).toHaveBeenCalled();
      expect(r.rpc).toHaveBeenCalledWith('has_role', { _user_id: 'verified-user', _role: 'admin' });
      expect(r.fetch).not.toHaveBeenCalled();
    });
    it('preserves OPTIONS without patient access', async () => {
      const r = await invoke(name, 'parent', false, false, false, 'OPTIONS');
      expect(r.response.status).toBe(200);
      expect(r.from).not.toHaveBeenCalled();
    });
  });
}
