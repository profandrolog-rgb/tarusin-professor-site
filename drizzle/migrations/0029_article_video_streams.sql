CREATE TABLE public.article_video_streams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  object_key text NOT NULL UNIQUE,
  title text NOT NULL DEFAULT '',
  video_id text,
  upload_url text,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'uploading', 'processing', 'ready', 'error')),
  enabled boolean NOT NULL DEFAULT false,
  file_size bigint CHECK (file_size IS NULL OR file_size > 0),
  bytes_sent bigint NOT NULL DEFAULT 0 CHECK (bytes_sent >= 0),
  duration_seconds integer,
  error text,
  attempts integer NOT NULL DEFAULT 0,
  failures integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX article_video_streams_status_idx ON public.article_video_streams (status, created_at);

REVOKE ALL ON public.article_video_streams FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.article_video_streams TO service_role;

ALTER TABLE public.article_video_streams ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.article_video_streams IS 'Потоковые копии видео статей в Yandex Cloud Video; доступ только серверной функции article-video-signurl';
COMMENT ON COLUMN public.article_video_streams.object_key IS 'Ключ исходного файла в Object Storage (article-videos/...), как в метке VIDEO_GALLERY';
COMMENT ON COLUMN public.article_video_streams.enabled IS 'Показывать зрителям потоковую версию (иначе исходный файл)';
COMMENT ON COLUMN public.article_video_streams.upload_url IS 'Адрес дозагрузки TUS; наружу не отдаётся';