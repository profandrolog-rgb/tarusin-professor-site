import { describe, expect, it, vi } from 'vitest';
import { cloudMetadata, cloudPlayer, generateVideoSitemap, plainText, type SitemapVideo } from '../../scripts/video-sitemap';
import { verifyVideoSitemap } from '../../scripts/verify-sitemap-prerender.mjs';

const page = 'https://tarusin.pro/video-cases/';
const urls = new Set([page]);
const video: SitemapVideo = {
  source: 'case', page, published: true, public: true,
  title: 'Видео & описание', description: '<p>Реальное описание &amp; аннотация</p>',
  thumbnail: 'https://resizer.video.cloud.yandex.net/thumbnail/hash=abc/orig',
  media: '<iframe src="https://runtime.video.cloud.yandex.net/player/video/example?autoplay=0&amp;mute=0"></iframe>',
  duration: 289, publicationDate: '2026-03-17T05:27:10.136808+00:00',
};
const generate = (changes: Partial<SitemapVideo> = {}) => generateVideoSitemap([{ ...video, ...changes }], urls);

describe('video sitemap', () => {
  it('exports a public page with real Cloud preview, player, duration and date as valid XML', () => {
    const result = generate();
    expect(result.included).toEqual([{ source: 'case', page }]);
    expect(result.skipped).toEqual([]);
    expect(result.xml).toContain(`<loc>${page}</loc>`);
    expect(result.xml).toContain('<video:duration>289</video:duration>');
    expect(result.xml).toContain('<video:publication_date>2026-03-17T05:27:10.136808+00:00</video:publication_date>');
    expect(result.xml).toContain('<video:player_loc>https://runtime.video.cloud.yandex.net/player/video/example</video:player_loc>');
    expect(result.xml).not.toContain('autoplay');
    expect(verifyVideoSitemap(result.xml, urls)).toEqual([]);
  });
  it.each(['admin', 'cabinet', 'p', 'portal', 'parent', 's', 'auth', '.lovable'])('never exports /%s even if in sitemap', prefix => {
    const privatePage = `https://tarusin.pro/${prefix}/test/`;
    const result = generateVideoSitemap([{ ...video, page: privatePage }], new Set([privatePage]));
    expect(result.included).toHaveLength(0);
    expect(result.skipped[0].reason).toBe('private_or_invalid_page');
  });
  it.each([{ public: false }, { published: false }])('excludes nonpublic/unpublished records %j', changes => {
    expect(generate(changes).skipped[0].reason).toBe('not_public');
  });
  it('excludes pages without a sitemap entry', () => {
    expect(generate({ page: '/video/rubric/missing/' }).skipped[0].reason).toBe('page_not_in_sitemap');
  });
  it.each([null, '', '  '])('does not invent a title when missing: %s', title => {
    expect(generate({ title }).skipped[0].reason).toBe('missing_title');
  });
  it.each([null, 'http://images.example/a.jpg', 'https://images.example/a.jpg?token=secret'])('excludes invalid or missing preview %s', thumbnail => {
    expect(generate({ thumbnail }).skipped[0].reason).toBe('missing_or_temporary_thumbnail');
  });
  it('requires Cloud Video preview rather than a site logo or unrelated poster', () => {
    expect(generate({ thumbnail: 'https://tarusin.pro/logo.png' }).skipped[0].reason).toBe('missing_cloud_thumbnail');
  });
  it.each(['https://cdn.example/a.mp4?X-Amz-Signature=secret', 'https://cdn.example/a.mp4?token=secret', 'https://cdn.example/object/sign/video/a.mp4', 'https://runtime.video.cloud.yandex.net/player/video/example?token=secret'])('never exports temporary/authenticated media %s', media => {
    const result = generate({ media });
    expect(result.included).toHaveLength(0);
    expect(result.xml).not.toContain('secret');
  });
  it('exports a permanent public storage file as content_loc', () => {
    const result = generate({ media: 'https://cdn.example/storage/v1/object/public/video-cases/test.mp4', thumbnail: 'https://cdn.example/storage/v1/object/public/video-cases/test.jpg' });
    expect(result.xml).toContain('<video:content_loc>https://cdn.example/storage/v1/object/public/video-cases/test.mp4</video:content_loc>');
    expect(result.xml).not.toContain('<video:player_loc>');
  });
  it('limits description to 2048 characters and removes HTML', () => {
    const result = generate({ description: '<p>' + 'А'.repeat(3000) + '</p>' });
    expect(result.xml.match(/<video:description>(.*?)<\/video:description>/)?.[1]).toHaveLength(2048);
    expect(plainText('<script>bad</script><p>Добро &amp; &#1076;ело</p>')).toBe('Добро & дело');
  });
  it('skips missing description instead of inventing it', () => {
    expect(generate({ description: null }).skipped[0].reason).toBe('missing_description');
  });
  it('deduplicates identical video-page pairs', () => {
    const result = generateVideoSitemap([video, video], urls);
    expect(result.included).toHaveLength(1);
    expect(result.skipped[0].reason).toBe('duplicate');
  });
  it('loads only public Cloud metadata, never signed playback streams', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ content: { thumbnail: video.thumbnail, duration: 289, streams: [{ url: 'https://cdn.example/file?token=secret' }] } })));
    const player = cloudPlayer(video.media);
    expect(player).toBe('https://runtime.video.cloud.yandex.net/player/video/example');
    const info = await cloudMetadata(player ?? '', fetcher);
    expect(info).toEqual({ thumbnail: video.thumbnail, duration: 289 });
    expect(fetcher.mock.calls[0][0]).toBe('https://runtime.video.cloud.yandex.net/player/video/example?format=json');
  });
  it('reports malformed XML', () => {
    expect(verifyVideoSitemap('<urlset><url></urlset>', urls)[0]).toContain('невалидный XML');
  });
  it('reports video loc absent from the main sitemap', () => {
    expect(verifyVideoSitemap(generate().xml, new Set())[0]).toContain('нет в sitemap.xml');
  });
  it('reports missing required video fields', () => {
    expect(verifyVideoSitemap(generate().xml.replace(/<video:thumbnail_loc>.*?<\/video:thumbnail_loc>/, ''), urls)[0]).toContain('thumbnail_loc');
  });
});