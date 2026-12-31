import { assertEquals, assert } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { streamStatuses } from './streams.ts';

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
