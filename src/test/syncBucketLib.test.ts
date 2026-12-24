import { describe, expect, it } from 'vitest';
import {
  contentType, cacheControl, keysForFile, planCleanup, parseListObjectsXml,
  RETIRED_ASSETS_KEY, parseRetiredAssets, updateRetiredAssets,
} from '../../scripts/deploy/syncBucketLib.mjs';

describe('bucket content types', () => {
  it.each([
    ['index.html', 'text/html; charset=utf-8'], ['app.js', 'application/javascript; charset=utf-8'],
    ['app.mjs', 'application/javascript; charset=utf-8'], ['app.css', 'text/css; charset=utf-8'],
    ['a.json', 'application/json; charset=utf-8'], ['a.svg', 'image/svg+xml; charset=utf-8'],
    ['a.png', 'image/png'], ['a.jpg', 'image/jpeg'], ['a.jpeg', 'image/jpeg'], ['a.webp', 'image/webp'],
    ['a.avif', 'image/avif'], ['a.gif', 'image/gif'], ['a.ico', 'image/x-icon'],
    ['a.woff', 'font/woff'], ['a.woff2', 'font/woff2'], ['a.ttf', 'font/ttf'],
    ['robots.txt', 'text/plain; charset=utf-8'], ['a.xml', 'application/xml; charset=utf-8'],
    ['site.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['app.js.map', 'application/json; charset=utf-8'], ['a.bin', 'application/octet-stream'],
  ])('%s → %s', (key, type) => expect(contentType(key)).toBe(type));
});

describe('bucket caching', () => {
  it('keeps assets immutable for one year', () => {
    expect(cacheControl('assets/app.js')).toBe('public, max-age=31536000, immutable');
  });
  it.each(['index.html', 'a/index.html', 'sitemap.xml', 'sitemap-pages.xml', 'robots.txt', 'manifest', 'manifest.json', 'site.webmanifest'])
    ('does not cache %s', key => expect(cacheControl(key)).toBe('no-cache'));
  it('caches other files for one hour', () => expect(cacheControl('images/photo.webp')).toBe('public, max-age=3600'));
});

describe('prerendered object keys', () => {
  it('uses only index.html for root', () => expect(keysForFile('index.html')).toEqual(['index.html']));
  it('adds both exact-path aliases for nested pages', () => {
    expect(keysForFile('for-parents/fimoz/index.html')).toEqual([
      'for-parents/fimoz/index.html', 'for-parents/fimoz/', 'for-parents/fimoz',
    ]);
  });
  it('normalizes path separators', () => expect(keysForFile('a\\b\\index.html')).toEqual(['a/b/index.html', 'a/b/', 'a/b']));
  it('does not alias other files', () => expect(keysForFile('assets/app.js')).toEqual(['assets/app.js']));
});

describe('bucket cleanup safety', () => {
  const now = Date.parse('2026-12-05T07:00:00Z');
  const remote = new Map([
    ['assets/old.js', { etag: 'old', lastModified: new Date(now - 3 * 86400000 - 1).toISOString() }],
    ['assets/boundary.js', { etag: 'boundary', lastModified: new Date(now - 3 * 86400000).toISOString() }],
    ['assets/recent.js', { etag: 'recent', lastModified: new Date(now - 86400000).toISOString() }],
    ['assets/current.js', { etag: 'current', lastModified: '2020-01-01T00:00:00Z' }],
    ['old/index.html', { etag: 'html', lastModified: new Date(now).toISOString() }],
    ['old/', { etag: 'html', lastModified: new Date(now).toISOString() }],
    ['old', { etag: 'html', lastModified: new Date(now).toISOString() }],
    ['index.html', { etag: 'root', lastModified: '2020-01-01T00:00:00Z' }],
  ]);
  const keys = ['index.html', 'assets/current.js'];
  const day = 86400000;
  const retired = {
    'assets/old.js': new Date(now - 3 * day - 1).toISOString(),
    'assets/boundary.js': new Date(now - 3 * day).toISOString(),
    'assets/recent.js': new Date(now - 3 * day - 1).toISOString(),
  };
  it('deletes only assets that left the build more than three days ago', () => {
    expect(planCleanup(remote, keys, true, now, retired).filter((key: string) => key.startsWith('assets/'))).toEqual(['assets/old.js']);
  });
  it('keeps an old upload that has only just left the build', () => {
    const justRetired = { ...retired, 'assets/old.js': new Date(now - day).toISOString() };
    expect(planCleanup(remote, keys, true, now, justRetired).filter((key: string) => key.startsWith('assets/'))).toEqual([]);
  });
  it('deletes no asset without a retirement record', () => {
    expect(planCleanup(remote, keys, true, now).filter((key: string) => key.startsWith('assets/'))).toEqual([]);
  });
  it('never deletes the retirement ledger', () => {
    const withLedger = new Map([...remote, [RETIRED_ASSETS_KEY, { etag: 'l', lastModified: '2020-01-01T00:00:00Z' }]]);
    expect(planCleanup(withLedger, keys, true, now, retired)).not.toContain(RETIRED_ASSETS_KEY);
  });
  it('records retirement time once and forgets assets that return', () => {
    const first = updateRetiredAssets(remote, keys, {}, now);
    expect(first).toEqual({
      'assets/old.js': new Date(now).toISOString(),
      'assets/boundary.js': new Date(now).toISOString(),
      'assets/recent.js': new Date(now).toISOString(),
    });
    const later = updateRetiredAssets(remote, [...keys, 'assets/recent.js'], first, now + day);
    expect(later).toEqual({ 'assets/old.js': new Date(now).toISOString(), 'assets/boundary.js': new Date(now).toISOString() });
  });
  it('treats an unreadable ledger as empty', () => {
    expect(parseRetiredAssets('not json')).toEqual({});
    expect(parseRetiredAssets('[1]')).toEqual({});
    expect(parseRetiredAssets('{"assets/a.js":"bad","index.html":"2026-12-01T00:00:00Z","assets/b.js":"2026-12-01T00:00:00Z"}'))
      .toEqual({ 'assets/b.js': '2026-12-01T00:00:00Z' });
  });
  it('deletes obsolete non-assets and both page aliases immediately', () => {
    expect(planCleanup(remote, keys, true, now).filter((key: string) => !key.startsWith('assets/'))).toEqual(['old/index.html', 'old/', 'old']);
  });
  it('refuses cleanup with an empty key set', () => expect(planCleanup(remote, [], true, now)).toEqual([]));
  it('refuses cleanup without local index.html', () => expect(planCleanup(remote, keys, false, now)).toEqual([]));
  it('refuses cleanup without root in current keys', () => expect(planCleanup(remote, ['assets/current.js'], true, now)).toEqual([]));
});

describe('ListObjectsV2 XML', () => {
  it('parses objects, escaped keys, ETags and pagination', () => {
    const result = parseListObjectsXml(`<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
      <Contents><Key>a&amp;b/&#x444;&#1080;.html</Key><LastModified>2026-12-04T10:00:00Z</LastModified><ETag>&quot;abc123&quot;</ETag></Contents>
      <Contents><Key>assets/app.js</Key><LastModified>2026-12-03T10:00:00Z</LastModified><ETag>"def456"</ETag></Contents>
      <IsTruncated>true</IsTruncated><NextContinuationToken>a&amp;b+/=</NextContinuationToken></ListBucketResult>`);
    expect([...result.objects.entries()]).toEqual([
      ['a&b/фи.html', { etag: 'abc123', lastModified: '2026-12-04T10:00:00Z' }],
      ['assets/app.js', { etag: 'def456', lastModified: '2026-12-03T10:00:00Z' }],
    ]);
    expect(result.nextToken).toBe('a&b+/=');
  });
  it('handles an empty final page', () => {
    const result = parseListObjectsXml('<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>0</KeyCount></ListBucketResult>');
    expect(result.objects.size).toBe(0);
    expect(result.nextToken).toBeNull();
  });
  it('rejects invalid XML before any cleanup', () => expect(() => parseListObjectsXml('<Error>denied</Error>')).toThrow());
  it('rejects missing continuation tokens', () => {
    expect(() => parseListObjectsXml('<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>')).toThrow();
  });
  it('rejects invalid object dates', () => {
    expect(() => parseListObjectsXml('<ListBucketResult><Contents><Key>a</Key><ETag>abc</ETag><LastModified>bad</LastModified></Contents><IsTruncated>false</IsTruncated></ListBucketResult>')).toThrow();
  });
});