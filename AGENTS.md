# Project rules

- Track Minsk VPS deployments through the public GitHub Actions `deploy-minsk.yml` workflow, not the retired Timeweb API; workflow completion reflects deployment, not independent uptime.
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
- Use api-reserve as the app-level alternative route: reads retry once on network error, 8 s timeout or 502–504; writes follow the active route and are never retried; return to api2 after 3 consecutive 30 s health checks; Realtime follows the active route via realtimeFailover.ts, so outages neither stop service nor duplicate records.
- Guard admin/staff edge functions with `_shared/requireRole.ts` (service key or listed role) and every `analytics_*` SQL function with `analytics_assert_admin()`, so access checks stay uniform and server-side.
- Preview hosts and exactly tarusin.pro / www.tarusin.pro (`cascadeRoutes.ts`) use the ordered cascade api2 → Yandex gateway 1 → Yandex gateway 2 with `?route_test=` and the route badge on preview only; Realtime stays on api2 (client base), and Yandex only gets the auth/REST-read calls , the 17 whitelisted functions (`YANDEX_FUNCTIONS`) and only POST ai_conversations/ai_messages + PATCH ai_conversations as REST writes (≤2.5 MB).
