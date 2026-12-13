# src/lib

- `sessionLockRecovery.ts` wraps `navigator.locks.request` for `lock:sb-…-auth-token` only and is imported by `backendEndpoints.ts` so it loads before the Supabase client; a stuck tab holding the lock otherwise makes sign-in and every data request in other tabs fail with "signal is aborted without reason". Since supabase-js 2.120 (lockless auth, test `authLockless.test.ts`) the client no longer requests this lock, so the wrapper is inert; it stays only for tabs still running an older build and can be removed later.
- Streaming AI POSTs (`STREAMING_AI_FUNCTIONS`): api3 first, fresh probe each send (Yandex buffers SSE).
- `posterSource.ts`: the cover-picker player has no cascade, so it tries the direct api3 video URL, then the same path on api2 after an error or 12 s without a first frame, and shows a message instead of an endless spinner.
