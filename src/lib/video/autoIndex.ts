// Автоматическая индексация видео для поиска по видеотеке.
//
// Раньше нужно было вручную нажать «Расшифровка», затем «Индексация» — в итоге
// ни одно видео не попало в поиск. Теперь после сохранения опубликованного видео
// (и кнопкой «Проиндексировать все» в списке) цепочка идёт сама:
//   1) расшифровка речи, если её ещё нет (слишком большой файл — пропуск);
//   2) индексация: фрагменты расшифровки или, без неё, название + описание + вопросы.
import { supabase } from "@/integrations/supabase/client";

export type AutoIndexResult = { ok: boolean; indexed: number; transcribed: boolean; note?: string };

async function chunkCount(videoId: string): Promise<number> {
  const { count } = await supabase
    .from("video_chunks" as never)
    .select("id", { count: "exact", head: true })
    .eq("video_id", videoId)
    .not("embedding", "is", null);
  return count ?? 0;
}

export async function autoIndexVideo(videoId: string, opts: { force?: boolean } = {}): Promise<AutoIndexResult> {
  if (!opts.force && (await chunkCount(videoId)) > 0) return { ok: true, indexed: 0, transcribed: false, note: "уже в поиске" };

  const { data: v } = await supabase.from("videos").select("transcript, video_url").eq("id", videoId).maybeSingle();
  let transcribed = false;
  let note: string | undefined;
  if (v && !(v.transcript ?? "").trim() && v.video_url) {
    const { data, error } = await supabase.functions.invoke("transcribe-video", { body: { video_id: videoId } });
    const status = (data as { status?: string } | null)?.status;
    if (!error && status === "done") transcribed = true;
    else note = status === "too_large" ? "файл слишком большой для расшифровки — в поиск по описанию" : "расшифровка не удалась — в поиск по описанию";
  }
  const { data, error } = await supabase.functions.invoke("index-video", { body: { video_id: videoId } });
  if (error) return { ok: false, indexed: 0, transcribed, note: error.message };
  return { ok: true, indexed: (data as { indexed?: number } | null)?.indexed ?? 0, transcribed, note };
}
