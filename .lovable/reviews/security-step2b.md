# Этап 2Б — доступ к данным пациентов

Замечания, которые закрывает этот diff (из глубокого скана 01.12.2026):
- `lov_finding_e456491420dd9085` — любой вошедший может открыть и изменить чужую ИИ-консультацию
- `lov_finding_edd66577e687284b` — любой вошедший может искать по всем пациентам
- `lov_finding_2c807c2447cb3176` — служебные роли могут вписать анализы чужому пациенту
- `lov_finding_2f7c0d3673306a06` — любой может изменить статус подготовки к операции

Ничего другого эти правки не касаются: маршрутизация, резерв, галереи, статьи, фото, печать — не меняются.

---

## A. `supabase/functions/ai-agent/index.ts`

### A1. Сессия агента — только своя

Сейчас (строки 315–336): функция берёт `runId` из запроса, читает `agent_runs` служебным клиентом и, если строка найдена, продолжает работу и обновляет её. Владелец не проверяется.

Было:
```ts
      if (runId) {
        const { data: run } = await sbSvc.from("agent_runs").select("*").eq("id", runId).single();
        if (run) {
          messages = run.steps?.find((s: any) => s.type === "messages")?.messages ?? messages;
          steps = run.steps ?? [];
          if (approval && run.pending_approval) {
```

Станет:
```ts
      if (runId) {
        const { data: run } = await sbSvc.from("agent_runs").select("*").eq("id", runId).single();
        if (!run) {
          await send("error", { message: "Сессия не найдена" });
          return writer.close();
        }
        if (run.user_id !== user.id) {
          await send("error", { message: "Нет доступа к этой сессии" });
          return writer.close();
        }
        messages = run.steps?.find((s: any) => s.type === "messages")?.messages ?? messages;
        steps = run.steps ?? [];
        if (approval && run.pending_approval) {
```

Дальше блок `if (approval && run.pending_approval) { ... }` остаётся как есть, закрывающая скобка `if (run)` убирается вместе с переходом на меньший отступ.

### A2. Поиск пациентов и их протоколы — только для врача

Сразу после проверки входа (строка 305) добавляется чтение ролей вызывающего через его собственный клиент (политика «Users can view their own roles» это разрешает):

```ts
      const { data: roleRows } = await sbUser.from("user_roles").select("role").eq("user_id", user.id);
      const callerRoles = new Set((roleRows ?? []).map((r: { role: string }) => r.role));
      const canReadPatients = callerRoles.has("admin") || callerRoles.has("surgeon");
```

Сигнатура инструмента (строка 183):
```ts
async function runTool(name: string, args: any, sb: any, jwt?: string, canReadPatients = false): Promise<any> {
```

В `case "patient_lookup"` (строка 243) и в `case "patient_protocols"` (строка 248) первыми строками:
```ts
        if (!canReadPatients) return { error: "нет доступа к данным пациентов" };
```

Место вызова (строка 410):
```ts
          const result = await runTool(name, args, sbSvc, jwt, canReadPatients);
```

Соответствует политике базы «Admins and surgeons can view patients». Роль parent и любой аккаунт без этих ролей получают отказ до обращения к таблице пациентов.

---

## B. `supabase/functions/parse-medical-pdf/index.ts`

После проверки «patient_id or consultation_case_id required» (строка 280), до создания служебного клиента:

```ts
    if (patient_id) {
      const { data: visiblePatient } = await authed
        .from("patients")
        .select("id")
        .eq("id", patient_id)
        .maybeSingle();
      if (!visiblePatient) {
        return new Response(JSON.stringify({ error: 'Пациент недоступен для этой учётной записи' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }
```

После `const supabase = createClient(SUPABASE_URL, SERVICE_KEY);` (строка 288):

```ts
    if (patient_id && visit_id) {
      const { data: ownVisit } = await supabase
        .from("patient_visits")
        .select("id")
        .eq("id", visit_id)
        .eq("patient_id", patient_id)
        .maybeSingle();
      if (!ownVisit) {
        return new Response(JSON.stringify({ error: 'visit_id не относится к указанному пациенту' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }
```

Что это меняет в работе:
- администратор и хирург — без изменений;
- роль editor больше не может прикрепить документ к пациенту (политика базы «Admins and surgeons can view patients» не даёт editor видеть пациентов). Путь через `consultation_case_id` не затрагивается.

---

## C. `supabase/functions/surgery-referral-bot/index.ts`

Рядом с остальными секретами (строка 9):
```ts
const TELEGRAM_WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
```

В начале обработчика, сразу после проверки метода (строка 33):
```ts
  if (TELEGRAM_WEBHOOK_SECRET && req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== TELEGRAM_WEBHOOK_SECRET) {
    return new Response("Forbidden", { status: 403 });
  }
```

Пока секрет не добавлен, бот работает ровно как сейчас — ничего не ломается. Чтобы замечание закрылось, нужны два шага с вашей стороны:
1. добавить секрет `TELEGRAM_WEBHOOK_SECRET` (любая длинная случайная строка);
2. переподписать вебхук этим секретом — одна команда с вашим токеном бота:
```
curl -F "url=https://api2.tarusin.pro/functions/v1/surgery-referral-bot" \
     -F "secret_token=<тот же секрет>" \
     "https://api.telegram.org/bot<токен бота>/setWebhook"
```

---

## D. Проверки

Новый файл `src/test/patientDataAccess.test.ts` по образцу `clinicalFunctionRoles.test.ts` (тот же способ: прочитать исходник функции, выполнить с подменёнными клиентом и сетью):
1. ai-agent: чужой `runId` → отказ, ни чтения шагов, ни обновления строки;
2. ai-agent: несуществующий `runId` → отказ;
3. ai-agent: инструмент поиска пациентов без ролей admin/surgeon → отказ, запрос к таблице пациентов не выполняется;
4. parse-medical-pdf: пациент не виден учётной записи → 403 до обращения к ИИ;
5. parse-medical-pdf: `visit_id` чужого пациента → 400 до записи;
6. surgery-referral-bot: неверный секрет при настроенном секрете → 403, записи в базу нет.

---

## E. Уже закрыто этапом 2А (только отметить)

В коде этих функций проверка роли администратора стоит и развёрнута на сервере:
- `interpret-metabolic-indices` (`2127d6930299d2d0`)
- `extract-visit-labs` (`4cb8b2f7a3203334`, `41c421c48348d6c7`)
- `summarize-patient-anamnesis` (`5ac8747d8b4d1a46`)

Код этих файлов не меняется, только статусы замечаний.

---

## Что не входит в этот diff

- Остальные 14 серьёзных замечаний (аналитика, служебные endpoint'ы, научные материалы) — этапы 1Б–1В, 3, 4.
- Развёртывание функций, коммит и публикация — только по вашим отдельным командам.
