# Project rules

- Track Minsk VPS deployments through the public GitHub Actions `deploy-minsk.yml` workflow, not the retired Timeweb API; workflow completion reflects deployment, not independent uptime.
- The frontend of both gateways (`/`, `/assets/{assetPath+}`, `/{sitePath+}` GET) is read from the `tarusin-site` bucket through service account `tarusin-site-reader`; `deploy-bucket.yml` fills the bucket through WIF without static keys; `deploy-minsk.yml` remains for api3 and as the rollback source (rollback specifications in `infra/yandex-gateways/rollback`); missing `/assets/*` returns 404, while unknown pages return `index.html` with 200.
- Enforce price-parsing pause at both existing function entrypoints and remove only their named schedules, so all callers are blocked without changing stored prices.
- Share abdominal ultrasound field definitions and print filtering across standalone and optional forms, storing the study in visit protocol JSON to avoid divergent copies.
- Keep batch document import scoped to the current visit's anamnesis and require review before applying AI condensation, so historical records cannot overwrite today's clinical fields.
- Normalize laboratory extraction in a function-local helper before caching or saving, preserving per-page dates so multi-document replies cannot silently lose results.
- Prescription preview edits remain local to the printable form; print and PDF read that exact edited DOM so existing stored prescriptions remain unchanged.- Store multiple referral operations in the existing `operation_name` text as numbered lines (`joinOperations`/`splitOperations`), avoiding a schema change that would break old referrals and effectiveness matching.
- Store postoperative dressing fields in visit protocol JSON and reuse the operation history lookup and shared print layout, so existing visits and operation records remain unchanged.
- Physiotherapy session protocol (`physio_session`) keeps procedures in visit protocol JSON and prints per-session sheets from its own form, so the shared protocol print layout stays unchanged.
- Store school certificates inside the current visit protocol JSON and print a dedicated sheet, so no schema or shared protocol printing changes are required.
- Assess document workload locally before medical protocol recognition; require explicit fragmentation approval for long sources and retain per-part results, so oversized requests and silent cross-document merges are avoided.
- Keep remote-browser readiness checks in a manual, read-only GitHub Actions workflow sharing the Minsk deployment queue, so inspection cannot install services or overlap deployment.
- Treat prerendered disease articles as the first frame; refresh saved content on opening and tab return, skipping open editors and overlapping reads to keep published text current without losing drafts.
- Resolve Yandex article videos to a stable streaming URL through the existing video function; keep signatures server-side and forward single byte ranges so stored gallery keys and seeking remain compatible.
- Prebuffer article-gallery videos in persistent media elements only after the clinical curtain permits viewing; reuse those elements for playback to retain their buffers.
- backendFailover/backendRouteManager/realtimeFailover (без резервного адреса: api-reserve выведен 05.12.2026) apply only on hosts outside the cascade (not tarusin.pro, www, Yandex gateway hosts or official previews); on production the cascade in `cascadeRoutes.ts` is the only router, so do not rely on app-level failover there.
- Guard admin/staff edge functions with `_shared/requireRole.ts` (service key or listed role) and every `analytics_*` SQL function with `analytics_assert_admin()`, so access checks stay uniform and server-side.
- Preview hosts keep the api2 → Yandex 1 → Yandex 2 cascade with `?route_test=` and the badge; production hosts (tarusin.pro, www, both Yandex gateway hostnames) use the serving Yandex gateway first, then the other, then api2, routing auth/REST/RPC/functions/storage ≤2.5 MB through Yandex and unknown-size/large bodies and non-POST function calls (e.g. resolve-yandex-video GET/Range) via direct api3 → api2 (public Storage images by extension go serving gateway → other gateway → api3 → api2 via a forward-only media error chain; Realtime, other public/signed Storage links and article-video stream/File Browser URLs use api3 → api2); production sign-in sends exactly one password grant through the cascade, so blocked api2 TLS does not stop clinical work while sessions keep one storage key; production HTML and assets no longer depend on api3.
- Cascade reads (GET/HEAD) are hedged: api2 first, next route after 800 ms of silence or at once on transport failure/502–504, first non-retryable answer (4xx included) wins and losers are aborted; read and send health are tracked separately and older-started evidence is ignored, so one slow request cannot flip the shared route. Sends stay one-shot and fall back to a single api2 call instead of a synthetic "no route".
- Minsk deploy builds in a temporary sibling directory and swaps `dist` by rename after merging recent hashed assets, so open tabs never see a missing chunk window; clinical routes (/admin, /cabinet) show a reload banner instead of forcing a reload.
- Потоковые ИИ-функции (SSE, `STREAMING_AI_FUNCTIONS`): api3 → свой шлюз → другой шлюз → api2; Яндекс-шлюз буферизует SSE, на api3 nginx location /functions/v1/ с proxy_buffering off (05.12.2026).
- Потоковые ИИ-функции (STREAMING_AI_FUNCTIONS): read 600 с в обоих шлюзах, таймаут обработки шлюза 10 мин (05.12.2026). Это запасной путь: основной для SSE — api3, Яндекс отдаёт SSE одним куском.
- Cascade sends: POST streaming AI functions (`STREAMING_AI_FUNCTIONS`) have no header timeout; every other POST to `/functions/v1/*` waits up to 150 s; REST/auth writes keep 30 s. A cascade's own header timeout (`CascadeTimeoutError`) is not a route failure and never marks the route down; only transport errors and 502–504 do. Sends stay one-shot.
- Token refresh must finish inside supabase-js's 10 s session lock: `/auth/v1/token` sends skip route probes (first route not marked down) and refresh_token grants are cut at 7 s in `authRequestTimeout.ts`; a token send that fails at transport level within 3 s is resent once to the next route (safe: password grants do not duplicate, refresh tokens are reusable for 10 s). No other send is ever resent. Other sends start all probes in parallel but take the first passing route in priority order without waiting for slower probes.
- Edge functions that call AI models return their SSE `Response` immediately and run model attempts inside the stream with heartbeats (`ai-chat`, `ai-council`), so no gateway or client sees a silent connection.
- Visit protocol save is single-flight: a save requested while one is running is queued once and runs after it, so a late response cannot write an older protocol.
- The api2 Cloudflare Worker uses only HTTPS upstreams (requests carry user JWTs and patient data) and gives each read attempt an 8 s timeout.

- Every URL in the sitemap must have its own prerendered HTML with a matching canonical (`scripts/verify-sitemap-prerender.mjs` fails the build otherwise); new dynamic public routes ship only with `getStaticPaths` and a build-time loader, so crawlers never get a copy of the home page.
- English pages are indexed only when listed in `src/lib/englishSeo.ts` (translated); other `/en/...` URLs are still prerendered but get `noindex, follow`, no EN hreflang and no sitemap entry, so untranslated copies do not compete with Russian pages.

- Редиректы объединённых статей делаются dummy-интеграцией 301 в обоих шлюзах; новые — по тому же образцу (`infra/yandex-gateways/README.md`, «Редиректы»).
- IndexNow: `deploy-bucket.yml` submits changed sitemap HTML; failures warn only; key: `public/<32-hex>.txt`.

## Аналитика сайта

- Public site metrics live in src/lib/siteMetrics.ts, mounted in RootLayout.tsx and initially gated in index.html; src/lib/analytics is clinical admin analytics only.
- Закрытые префиксы: `/admin`, `/cabinet`, `/p`, `/portal`, `/parent`, `/s`, `/auth`, `/.lovable`. На первой загрузке там Яндекс Метрика и GA4 не инициализируются; при SPA-переходе сбор обеих систем отключается. `/en` — публичный маршрут.
- Первый просмотр Метрики отправляет `init`; GA4 настроен с `send_page_view:false`, его первый и SPA-просмотры отправляет `siteMetrics.ts`. Повторный публичный маршрут после закрытого снова отправляет просмотр.
- Цели в обеих системах: `consultation_submit`, `lead_submit`, `click_phone`, `click_telegram`, `click_whatsapp`, `click_max`, `click_email`, `click_youtube`, `click_booking`. Отправки форм отмечаются только после успешного ответа сервера.
- Site metric parameters allow only public page paths (no query/hash) and static form types; never send patient IDs, tokens, names, contacts or form text.

- Video sitemap: scripts/video-sitemap.ts; postbuild checks it.
- SSG JSON-LD: src/lib/medicalSchema.ts; no invented descriptions or ratings.
- RU landings share config: src/pages/AGENTS.md.
- cron → edge: x-cron-key = public.cron_invoke_key() (private.cron_keys), проверка verify_cron_key (`_shared/cronAuth.ts`); ключей в cron.job не хранить.

- The /en/ home uses EN metadata, ru/en UI dictionaries and translated links with RU fallback; preserve reviews. Postbuild rejects Cyrillic metadata or >=5% Cyrillic words outside reviews.

- `reviewMetrics.ts` derives scores; scraper/fallbacks use ProDoctorov and Yandex only.
- Streaming AI POSTs (`STREAMING_AI_FUNCTIONS`, incl. clean-dictation) go api3 first on production and re-probe api3 before every send, ignoring stale down marks: Yandex gateways buffer SSE to the end and cut at 150 s, so they are used only when api3 fails a fresh probe.
