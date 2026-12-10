# src/lib

- `sessionLockRecovery.ts` wraps `navigator.locks.request` for `lock:sb-…-auth-token` only and is imported by `backendEndpoints.ts` so it loads before the Supabase client; a stuck tab holding the lock otherwise makes sign-in and every data request in other tabs fail with "signal is aborted without reason". Keep it when upgrading supabase-js until its own lock recovery is verified.
