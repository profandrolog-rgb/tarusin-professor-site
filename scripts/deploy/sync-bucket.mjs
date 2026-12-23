import { readdir, readFile, realpath, stat, appendFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  contentType, cacheControl, keysForFile, planCleanup, parseListObjectsXml,
  RETIRED_ASSETS_KEY, parseRetiredAssets, updateRetiredAssets,
} from './syncBucketLib.mjs';

const md5 = bytes => createHash('md5').update(bytes).digest('hex');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const token = process.env.YC_IAM_TOKEN;
  const bucket = process.env.BUCKET;
  if (!token || !bucket || !/^[a-z0-9][a-z0-9.-]*$/.test(bucket)) throw new Error('Missing or invalid bucket configuration');
  console.log(`::add-mask::${token}`);
  const root = await realpath(process.argv[2] || 'dist');
  const index = await stat(`${root}/index.html`);
  if (!index.isFile()) throw new Error('Build index.html is not a file; sync refused');
  const files = [];
  async function walk(relative = '') {
    const entries = await readdir(`${root}/${relative}`, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.push(name);
      else throw new Error('Non-regular file in build; sync refused');
    }
  }
  await walk();
  const current = new Map();
  for (const file of files) {
    for (const key of keysForFile(file)) {
      if (current.has(key)) throw new Error('Conflicting page alias in build; sync refused');
      current.set(key, { file, html: file.endsWith('.html') });
    }
  }
  if (!current.size || !current.has('index.html')) throw new Error('Empty build; sync refused');

  let authHeader = 'X-YaCloud-SubjectToken';
  let firstRequest = true;
  function objectUrl(key = '', query) {
    const url = new URL(`https://storage.yandexcloud.net/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`);
    if (query) url.search = new URLSearchParams(query).toString();
    return url;
  }
  async function request(method, key = '', { query, body, headers = {} } = {}) {
    const maySelectAuth = firstRequest;
    firstRequest = false;
    let triedBearer = false;
    for (let retry = 0; retry <= 3; retry++) {
      let result;
      try {
        const response = await fetch(objectUrl(key, query), {
          method, body, redirect: 'error', signal: AbortSignal.timeout(60000),
          headers: { ...headers, [authHeader]: authHeader === 'Authorization' ? `Bearer ${token}` : token },
        });
        if (maySelectAuth && !triedBearer && (response.status === 401 || response.status === 403)) {
          await response.body?.cancel();
          authHeader = 'Authorization';
          triedBearer = true;
          retry--;
          continue;
        }
        if (response.status >= 500 && response.status <= 599) {
          await response.body?.cancel();
          if (retry === 3) throw new Error('retry exhausted');
        } else {
          if (!response.ok) {
            await response.body?.cancel();
            throw Object.assign(new Error(`Bucket ${method}: HTTP ${response.status}`), { permanent: true });
          }
          result = new Uint8Array(await response.arrayBuffer());
        }
      } catch (error) {
        if (error.permanent) throw error;
        if (retry === 3) throw new Error(`Bucket ${method}: transport/5xx retries exhausted`);
      }
      if (result) {
        if (maySelectAuth) console.log(`Bucket authentication: ${authHeader}${triedBearer ? ' (Bearer)' : ''}`);
        return result;
      }
      await pause(1000 * 2 ** retry);
    }
    throw new Error(`Bucket ${method}: retries exhausted`);
  }

  const remote = new Map();
  const seenTokens = new Set();
  let continuation;
  do {
    const query = { 'list-type': '2', ...(continuation ? { 'continuation-token': continuation } : {}) };
    const page = parseListObjectsXml(new TextDecoder().decode(await request('GET', '', { query })));
    for (const [key, value] of page.objects) remote.set(key, value);
    continuation = page.nextToken;
    if (continuation && seenTokens.has(continuation)) throw new Error('Repeated continuation token; sync refused');
    if (continuation) seenTokens.add(continuation);
  } while (continuation);

  // Complete each phase before starting the next; HTML and its aliases go last.
  const phases = [[], [], []];
  for (const [key, entry] of current) phases[entry.html ? 2 : key.startsWith('assets/') ? 0 : 1].push([key, entry]);
  let uploaded = 0, skipped = 0, deleted = 0, bytes = 0;
  const changedHtml = new Set();
  async function parallel(items, operation) {
    let cursor = 0;
    let failure;
    await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
      while (!failure && cursor < items.length) {
        const item = items[cursor++];
        try { await operation(item); }
        catch (error) { failure = error; }
      }
    }));
    if (failure) throw failure;
  }
  for (const phase of phases) {
    await parallel(phase, async ([key, entry]) => {
      const body = await readFile(`${root}/${entry.file}`);
      if (remote.get(key)?.etag === md5(body)) { skipped++; return; }
      await request('PUT', key, { body, headers: {
        'Content-Type': entry.html ? 'text/html; charset=utf-8' : contentType(key),
        'Cache-Control': entry.html ? 'no-cache' : cacheControl(key),
      } });
      uploaded++;
      bytes += body.length;
      if (entry.html) changedHtml.add(entry.file);
    });
  }

  // Verify the new entry before any destructive cleanup and again at completion.
  const localIndex = md5(await readFile(`${root}/index.html`));
  async function verify() {
    if (md5(await request('GET', 'index.html', { headers: { 'Cache-Control': 'no-cache' } })) !== localIndex) {
      throw new Error('Bucket index.html MD5 mismatch');
    }
  }
  await verify();
  // Record when assets left the build before deleting anything; a missing or
  // unreadable ledger restarts every grace period instead of deleting early.
  const now = Date.now();
  const previousRetired = remote.has(RETIRED_ASSETS_KEY)
    ? parseRetiredAssets(new TextDecoder().decode(await request('GET', RETIRED_ASSETS_KEY, { headers: { 'Cache-Control': 'no-cache' } })))
    : {};
  const retired = updateRetiredAssets(remote, current.keys(), previousRetired, now);
  const cleanup = planCleanup(remote, current.keys(), true, now, retired);
  for (const key of cleanup) delete retired[key];
  await request('PUT', RETIRED_ASSETS_KEY, { body: JSON.stringify(retired), headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache',
  } });
  await parallel(cleanup, async key => { await request('DELETE', key); deleted++; });
  await verify();
  const summary = `Bucket ${bucket}: uploaded ${uploaded}, skipped ${skipped}, deleted ${deleted}, uploaded bytes ${bytes}; index.html MD5 verified.`;
  console.log(summary);
  // HTML files uploaded in this deploy, read by indexnow.mjs.
  if (process.env.CHANGED_HTML_LIST) await writeFile(process.env.CHANGED_HTML_LIST, [...changedHtml].sort().join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}

main().catch(() => {
  // Never dump provider responses, transport errors, request headers or tokens.
  console.error('Bucket sync failed; deployment incomplete. No credentials were logged.');
  process.exitCode = 1;
});