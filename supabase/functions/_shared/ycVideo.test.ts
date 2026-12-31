import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isTusUrl, nextChunk, pickHls, streamTitle } from "./ycVideo.ts";

Deno.test("части файла: продолжение с подтверждённого смещения и последняя неполная часть", () => {
  assertEquals(nextChunk(0, 20, 8), { start: 0, end: 7 });
  assertEquals(nextChunk(8, 20, 8), { start: 8, end: 15 });
  assertEquals(nextChunk(16, 20, 8), { start: 16, end: 19 });
  assertEquals(nextChunk(20, 20, 8), null);
  assertEquals(nextChunk(5, 20, 8), { start: 5, end: 12 });
  assertEquals(nextChunk(0, 0, 8), null);
});

Deno.test("название ролика: статья и подпись, без служебного имени файла", () => {
  assertEquals(streamTitle("Крипторхизм", " Этапы   операции ", "article-videos/x.mp4"), "Крипторхизм — Этапы операции");
  assertEquals(streamTitle("Крипторхизм", "", "article-videos/x.mp4"), "Крипторхизм");
  assertEquals(
    streamTitle("", "", "article-videos/0a2c225f-77c8-44c8-a5de-210084fc2e0d-microtesa.mp4"),
    "Видео статьи (microtesa.mp4)",
  );
  assertEquals(streamTitle("а".repeat(400), "б", "k").length, 300);
});

Deno.test("адрес потока: только HLS с адреса Cloud Video", () => {
  const hls = "https://packman.video.cloud.yandex.net/vod/x/master.m3u8";
  assertEquals(pickHls([{ type: "DASH", url: "https://packman.video.cloud.yandex.net/x.mpd" }, { type: "HLS", url: hls }]), hls);
  assertEquals(pickHls([{ type: "HLS", url: "https://evil.example/master.m3u8" }]), null);
  assertEquals(pickHls([{ type: "HLS", url: "http://packman.video.cloud.yandex.net/master.m3u8" }]), null);
  assertEquals(pickHls(undefined), null);
});

Deno.test("адрес загрузки: только tusd.video.cloud.yandex.net по https", () => {
  assertEquals(isTusUrl("https://tusd.video.cloud.yandex.net/files/abc"), true);
  assertEquals(isTusUrl("https://tusd.video.cloud.yandex.net.evil.example/files/abc"), false);
  assertEquals(isTusUrl("http://tusd.video.cloud.yandex.net/files/abc"), false);
});
