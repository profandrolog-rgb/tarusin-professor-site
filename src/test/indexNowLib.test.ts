import { describe, expect, it } from 'vitest';
// @ts-ignore JavaScript deploy helper without type declarations
import { buildIndexNowUrls, fileToUrl, indexNowPayload } from '../../scripts/deploy/indexNowLib.mjs';

const sitemap = ['/', '/blog/', '/en/contacts/'].map((p) => `<url><loc>https://tarusin.pro${p}</loc></url>`).join('');

describe('IndexNow URL list', () => {
  it('maps HTML files to public URLs', () => {
    expect(fileToUrl('index.html')).toBe('https://tarusin.pro/');
    expect(fileToUrl('en/contacts/index.html')).toBe('https://tarusin.pro/en/contacts/');
    expect(fileToUrl('404.html')).toBeNull();
  });

  it('keeps only changed pages listed in the sitemap', () => {
    const changed = ['blog/index.html', 'admin/index.html', 'en/blog/index.html', 'index.html', 'blog/index.html'];
    expect(buildIndexNowUrls(changed, sitemap)).toEqual(['https://tarusin.pro/blog/', 'https://tarusin.pro/']);
  });

  it('returns an empty list when nothing public changed', () => {
    expect(buildIndexNowUrls(['auth/index.html'], sitemap)).toEqual([]);
  });

  it('caps the list at 10000 URLs', () => {
    const many = Array.from({ length: 10005 }, (_, i) => `p${i}/index.html`);
    const xml = many.map((f) => `<loc>https://tarusin.pro/${f.slice(0, -10)}</loc>`).join('');
    expect(buildIndexNowUrls(many, xml)).toHaveLength(10000);
  });

  it('builds the payload with key location', () => {
    expect(indexNowPayload(['https://tarusin.pro/'], 'abc')).toEqual({
      host: 'tarusin.pro', key: 'abc', keyLocation: 'https://tarusin.pro/abc.txt', urlList: ['https://tarusin.pro/'],
    });
  });
});
