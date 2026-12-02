# Резерв только после подтверждения, что он отвечает

## Причина зависаний
Пока резерв ни разу не проверялся, он считается «рабочим». Первый же сбой api2 переключает вкладку на мёртвый резерв, а повтор запроса на резерв идёт без таймаута — чтение и вход висят.

## Diff 1 — src/lib/backendRouteManager.ts (reportFailure)
```diff
       if (base !== active) return;
       const candidate = bestAlternative();
-      if (candidate && score(candidate) !== Number.POSITIVE_INFINITY) setActive(candidate);
+      // Переключаемся только на маршрут, который уже ответил на проверку.
+      const verified = candidate ? stats.get(candidate) : undefined;
+      if (candidate && verified?.ok && verified.latency != null) setActive(candidate);
+      else void this.probeNow();
     },
```

## Diff 2 — src/lib/backendFailover.ts (повтор чтения на резерв, 2 места)
```diff
-          const retried = await originalFetch(withUrl(input, rebaseUrl(url, alt)) as any, init);
+          const retried = await fetchWithTimeout(originalFetch, withUrl(input, rebaseUrl(url, alt)), init, READ_TIMEOUT_MS);
```

## Тесты
Добавить в src/test/backendRouteManager.test.ts: «непроверенный резерв не становится активным при сбое api2»; «проверенный резерв становится активным».

Не трогаю: адреса, api2/api3, Realtime, запись (без повторов), vite.config.ts, main.tsx, client.ts. Без коммита и публикации.
