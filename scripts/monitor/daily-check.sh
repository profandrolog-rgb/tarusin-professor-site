#!/usr/bin/env bash
# Read-only external checks. Failures accumulate; no check stops the others.
set -u
set +x
umask 077

# обновить при плановой смене
EXPECTED_SITE_A="51.250.66.26"
EXPECTED_API3_A="109.196.110.120"
GATEWAY1="d5drtco5eisaooth8hcj.ql6wied2.apigw.yandexcloud.net"
GATEWAY2="d5d084paseorkfneq44h.7qsg961h.apigw.yandexcloud.net"
API_HOSTS=("$GATEWAY1" "$GATEWAY2" api2.tarusin.pro api3.tarusin.pro api-ams.tarusin.pro api-nue.tarusin.pro)
TLS_HOSTS=(tarusin.pro www.tarusin.pro api2.tarusin.pro api3.tarusin.pro api-ams.tarusin.pro api-nue.tarusin.pro video.tarusin.pro "$GATEWAY1" "$GATEWAY2")
alerts=()
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
rows="$work/rows"
printf '| Проверка | Результат | Значение | Порог |\n|---|---|---|---|\n' > "$rows"

row() {
  local label="$1" status="$2" value="$3" threshold="$4"
  # Remote text must not inject markdown rows or workflow commands.
  value=$(printf '%s' "$value" | jq -Rs 'gsub("[\\r\\n|]"; " ") | .[0:700]' -r)
  printf '| %s | %s | %s | %s |\n' "$label" "$status" "$value" "$threshold" >> "$rows"
}
alarm() { alerts+=("$1"); }
mask() { if [[ -n "$1" ]]; then printf '::add-mask::%s\n' "$1"; fi; }

key=""
if [[ -f .env ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    case "$line" in
      VITE_SUPABASE_PUBLISHABLE_KEY=*)
        key=${line#*=}; key=${key%$'\r'}
        key=${key#\"}; key=${key%\"}; key=${key#\'}; key=${key%\'} ;;
    esac
  done < .env
fi
mask "$key"
mask "${GH_TOKEN:-}"
mask "${SUPABASE_SERVICE_ROLE_KEY:-}"
mask "${TELEGRAM_BOT_TOKEN:-}"
mask "${TELEGRAM_CHAT_ID:-}"
if [[ -z "$key" ]]; then
  row 'Публичный ключ' 'ТРЕВОГА' 'не найден в .env' 'ключ задан'
  alarm 'Публичный ключ не найден в .env'
fi

# Every HTTP request is bounded and does not print response bodies or headers.
http() {
  curl --silent --connect-timeout 5 --max-time 15 --proto '=https' "$@" 2>/dev/null
}

metrics=$(http -o "$work/site.html" -w '%{http_code} %{time_total}' https://tarusin.pro/)
read -r code elapsed <<< "$metrics"
if [[ "$code" == 200 ]] && jq -en --arg t "${elapsed:-}" '($t | tonumber) < 5' >/dev/null 2>&1; then
  row 'Сайт' 'OK' "HTTP $code; ${elapsed} с" '200; < 5 с'
else
  row 'Сайт' 'ТРЕВОГА' "HTTP ${code:-000}; ${elapsed:-нет} с" '200; < 5 с'
  alarm 'Сайт: HTTP не 200 или время ≥ 5 с'
fi
for extension in js css; do
  asset=""
  if [[ -f "$work/site.html" ]]; then
    asset=$(jq -Rrs --arg ext "$extension" '[scan("/assets/app-[A-Za-z0-9_-]+\\." + $ext)] | .[0] // empty' "$work/site.html")
  fi
  if [[ -z "$asset" ]]; then
    row "Бандл $extension" 'ТРЕВОГА' 'путь не найден в HTML' 'app-*.js / app-*.css'
    alarm "Бандл $extension отсутствует в HTML"
    continue
  fi
  metrics=$(http -o /dev/null -w '%{http_code} %{size_download}' "https://tarusin.pro$asset")
  read -r code size <<< "$metrics"
  if [[ "$code" == 200 ]] && { [[ "$extension" == css ]] || jq -en --arg n "${size:-}" '($n | tonumber) > 100000' >/dev/null 2>&1; }; then
    row "Бандл $extension" 'OK' "${asset##*/}; HTTP $code; $size байт" '200; JS > 100000 байт'
  else
    row "Бандл $extension" 'ТРЕВОГА' "${asset##*/}; HTTP ${code:-000}; ${size:-0} байт" '200; JS > 100000 байт'
    alarm "Бандл $extension: ошибка загрузки или слишком маленький JS"
  fi
done

site_bundle=""
if [[ -f "$work/site.html" ]]; then
  site_bundle=$(jq -Rrs '[scan("/assets/app-[A-Za-z0-9_-]+\\.js")] | .[0] // empty' "$work/site.html")
fi
gateway2_code=$(http -o "$work/gateway2-site.html" -w '%{http_code}' "https://$GATEWAY2/")
gateway2_bundle=""
if [[ -f "$work/gateway2-site.html" ]]; then
  gateway2_bundle=$(jq -Rrs '[scan("/assets/app-[A-Za-z0-9_-]+\\.js")] | .[0] // empty' "$work/gateway2-site.html")
fi
if [[ "$gateway2_code" == 200 && -n "$site_bundle" && "$site_bundle" == "$gateway2_bundle" ]]; then
  row 'Бандл сайта и шлюза 2' 'OK' "${site_bundle##*/}" 'одинаковое имя app-*.js'
else
  row 'Бандл сайта и шлюза 2' 'ТРЕВОГА' "сайт: ${site_bundle##*/}; шлюз 2: ${gateway2_bundle##*/}; HTTP ${gateway2_code:-000}" 'одинаковое имя app-*.js'
  alarm 'Имя app-*.js на сайте и шлюзе 2 различается или недоступно'
fi

code=$(http -o /dev/null -w '%{http_code}' https://tarusin.pro/assets/does-not-exist-monitor.js)
if [[ "$code" == 404 ]]; then
  row 'Отсутствующий asset' 'OK' 'HTTP 404' '404, не HTML с 200'
else
  row 'Отсутствующий asset' 'ТРЕВОГА' "HTTP ${code:-000}" '404, не HTML с 200'
  alarm 'Отсутствующий /assets/* не возвращает 404'
fi

article_code=$(http -o "$work/article.html" -w '%{http_code}' https://tarusin.pro/for-parents/fimoz-u-malchikov/)
article_h1=false
if [[ -f "$work/article.html" ]] && jq -Rrs -e 'test("<h1[^>]*>[^<]*Фимоз[^<]*</h1>"; "i")' "$work/article.html" >/dev/null 2>&1; then
  article_h1=true
fi
if [[ "$article_code" == 200 && "$article_h1" == true ]]; then
  row 'Пре-рендеренная статья' 'OK' 'HTTP 200; h1 содержит «Фимоз»' '200; h1 с «Фимоз»'
else
  row 'Пре-рендеренная статья' 'ТРЕВОГА' "HTTP ${article_code:-000}; h1 с «Фимоз»: $article_h1" '200; h1 с «Фимоз»'
  alarm 'Пре-рендеренная статья о фимозе недоступна или не содержит нужный h1'
fi

for host in "${API_HOSTS[@]}"; do
  samples=(); codes=(); all_ok=true
  for ((attempt=0; attempt<3; attempt++)); do
    metrics=$(http -H "apikey: $key" -H "Authorization: Bearer $key" -o /dev/null -w '%{http_code} %{time_total}' "https://$host/auth/v1/health")
    read -r code elapsed <<< "$metrics"
    codes+=("${code:-000}"); samples+=("${elapsed:-15}")
    [[ "$code" == 200 ]] || all_ok=false
  done
  stats=$(printf '%s\n' "${samples[@]}" | jq -Rs 'split("\n") | map(select(length > 0) | tonumber) | sort | {median: .[1], max: .[2]}')
  median=$(printf '%s' "$stats" | jq -r '.median // 15')
  maximum=$(printf '%s' "$stats" | jq -r '.max // 15')
  status=OK
  if [[ "$all_ok" != true ]] || ! jq -en --arg t "$median" '($t | tonumber) < 2' >/dev/null 2>&1; then
    status=ТРЕВОГА; alarm "$host: здоровье каскада или медиана ≥ 2 с"
  fi
  row "Каскад: $host" "$status" "HTTP ${codes[*]}; медиана $median с; максимум $maximum с" '3 × 200; медиана < 2 с'
done

code=$(http -o /dev/null -w '%{http_code}' https://video.tarusin.pro/health)
if [[ "$code" == 200 ]]; then
  row 'Видео /health' 'OK' 'HTTP 200' '200'
else
  row 'Видео /health' 'ТРЕВОГА' "HTTP ${code:-000}" '200'; alarm 'Видео /health не 200'
fi
metrics=$(http -o /dev/null -w '%{http_code} %{redirect_url}' https://www.tarusin.pro/)
read -r code redirect <<< "$metrics"
if [[ "$code" == 301 && "$redirect" == https://tarusin.pro/ ]]; then
  row 'Редирект www' 'OK' "$code → $redirect" '301 → https://tarusin.pro/'
else
  row 'Редирект www' 'ТРЕВОГА' "${code:-000} → ${redirect:-нет}" '301 → https://tarusin.pro/'
  alarm 'Неверный редирект www'
fi

# Submit five checks, then allow at least 15 seconds for all nodes to finish.
ru_urls=(https://tarusin.pro/ "https://$GATEWAY1/auth/v1/health" "https://$GATEWAY2/auth/v1/health" https://api2.tarusin.pro/auth/v1/health https://api3.tarusin.pro/auth/v1/health)
request_ids=()
for url in "${ru_urls[@]}"; do
  response=$(http -G -H 'Accept: application/json' --data-urlencode "host=$url" \
    --data-urlencode 'node=ru1.node.check-host.net' --data-urlencode 'node=ru2.node.check-host.net' \
    --data-urlencode 'node=ru3.node.check-host.net' --data-urlencode 'node=ru4.node.check-host.net' \
    --data-urlencode 'node=ru5.node.check-host.net' https://check-host.net/check-http)
  id=$(printf '%s' "$response" | jq -r '.request_id // empty' 2>/dev/null)
  if [[ "$id" =~ ^[A-Za-z0-9_-]+$ ]]; then request_ids+=("$id"); else request_ids+=(""); fi
  sleep 2
done
sleep 15
for index in "${!ru_urls[@]}"; do
  id=${request_ids[$index]}; url=${ru_urls[$index]}
  if [[ -z "$id" ]]; then
    row "РФ: $url" 'ПРЕДУПРЕЖДЕНИЕ' 'check-host недоступен / запрос не принят' '≥ 4 из 5 узлов с HTTP-кодом'
    continue
  fi
  response=$(http -H 'Accept: application/json' "https://check-host.net/check-result/$id")
  if ! printf '%s' "$response" | jq -e 'type == "object" and length > 0' >/dev/null 2>&1; then
    row "РФ: $url" 'ПРЕДУПРЕЖДЕНИЕ' 'check-host не вернул результаты' '≥ 4 из 5 узлов с HTTP-кодом'
  else
    # HTTP tuple: [success, time, message, HTTP status, IP]. 401 is reachable.
    success=$(printf '%s' "$response" | jq '[range(1;6) as $n | .["ru\($n).node.check-host.net"] | (if type == "array" then any(.[]; type == "array" and ((.[3] | tonumber? // 0) >= 100) and ((.[3] | tonumber? // 0) <= 599)) else false end) | select(.)] | length')
    status=OK
    if (( success < 4 )); then status=ТРЕВОГА; alarm "РФ: $url — $((5-success)) из 5 узлов без HTTP-ответа"; fi
    row "РФ: $url" "$status" "$success / 5 с HTTP-кодом (401 допустим)" '≥ 4 из 5 узлов с HTTP-кодом'
  fi
  sleep 2
done

for host in "${TLS_HOSTS[@]}"; do
  # verify_hostname validates SAN, including wildcard labels, not just a substring.
  timeout 15 openssl s_client -connect "$host:443" -servername "$host" -verify_return_error \
    -verify_hostname "$host" -showcerts < /dev/null > "$work/tls" 2>/dev/null
  tls_exit=$?
  verified=false
  while IFS= read -r line; do
    [[ "$line" == *'Verify return code: 0 (ok)'* ]] && verified=true
  done < "$work/tls"
  expiry=$(openssl x509 -in "$work/tls" -noout -enddate 2>/dev/null)
  san=$(openssl x509 -in "$work/tls" -noout -ext subjectAltName 2>/dev/null)
  end_seconds=$(date -u -d "${expiry#notAfter=}" +%s 2>/dev/null) || end_seconds=0
  now_seconds=$(date -u +%s)
  days=$(( (end_seconds - now_seconds) / 86400 ))
  status=OK
  if [[ "$tls_exit" != 0 || "$verified" != true || "$san" != *DNS:* ]] || (( days < 21 )); then
    status=ТРЕВОГА; alarm "TLS $host: проверка сертификата/SAN или срок < 21 дня"
  fi
  row "TLS: $host" "$status" "проверка=$verified; SAN проверен по имени; осталось $days дней" 'Verify 0; SAN совпадает; ≥ 21 дня'
done

for host in tarusin.pro api3.tarusin.pro; do
  expected=$EXPECTED_SITE_A
  [[ "$host" == api3.tarusin.pro ]] && expected=$EXPECTED_API3_A
  answer=$(dig @8.8.8.8 +short +time=5 +tries=1 "$host" A 2>/dev/null)
  status=OK
  if [[ "$answer" != "$expected" ]]; then status=ТРЕВОГА; alarm "DNS $host изменился или недоступен"; fi
  row "DNS A: $host" "$status" "${answer:-нет ответа}" "$expected"
done

# Equivalent to gh run list -L 1, using curl/jq only (no gh dependency).
deployment=$(http -H "Authorization: Bearer ${GH_TOKEN:-}" -H 'Accept: application/vnd.github+json' \
  "https://api.github.com/repos/${GITHUB_REPOSITORY:-}/actions/workflows/deploy-minsk.yml/runs?per_page=1")
conclusion=$(printf '%s' "$deployment" | jq -r '.workflow_runs[0].conclusion // "нет результата"' 2>/dev/null)
sha=$(printf '%s' "$deployment" | jq -r '.workflow_runs[0].head_sha // "нет sha"' 2>/dev/null)
created=$(printf '%s' "$deployment" | jq -r '.workflow_runs[0].created_at // "нет даты"' 2>/dev/null)
status=OK
if [[ "$conclusion" != success ]]; then status=ТРЕВОГА; alarm 'Последний deploy-minsk не success (или недоступен)'; fi
row 'Последняя выкладка Minsk' "$status" "$conclusion; ${sha:0:8}; $created" 'conclusion = success (не проверка uptime)'

bucket_deployment=$(http -H "Authorization: Bearer ${GH_TOKEN:-}" -H 'Accept: application/vnd.github+json' \
  "https://api.github.com/repos/${GITHUB_REPOSITORY:-}/actions/workflows/deploy-bucket.yml/runs?per_page=1")
bucket_conclusion=$(printf '%s' "$bucket_deployment" | jq -r '.workflow_runs[0].conclusion // "нет результата"' 2>/dev/null)
bucket_sha=$(printf '%s' "$bucket_deployment" | jq -r '.workflow_runs[0].head_sha // "нет sha"' 2>/dev/null)
bucket_created=$(printf '%s' "$bucket_deployment" | jq -r '.workflow_runs[0].created_at // "нет даты"' 2>/dev/null)
bucket_status=OK
if [[ "$bucket_conclusion" != success ]]; then bucket_status=ТРЕВОГА; alarm 'Последний deploy-bucket не success (или недоступен)'; fi
row 'Последняя выкладка Bucket' "$bucket_status" "$bucket_conclusion; ${bucket_sha:0:8}; $bucket_created" 'conclusion = success'

if [[ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
  since=$(date -u -d '24 hours ago' '+%Y-%m-%dT%H:%M:%SZ')
  code=$(http -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
    -H 'Prefer: count=exact' -D "$work/error-headers" -o "$work/errors" -w '%{http_code}' \
    "https://bpbwkizvvythqotcyfii.supabase.co/rest/v1/client_load_errors?select=error_kind&created_at=gte.$since&order=id.asc&limit=1000")
  total=""
  if [[ -f "$work/error-headers" ]]; then
    while IFS= read -r line; do
      if [[ "${line,,}" == content-range:* ]]; then total=${line##*/}; total=${total%$'\r'}; fi
    done < "$work/error-headers"
  fi
  if [[ "$code" == 200 || "$code" == 206 ]] && [[ "$total" =~ ^[0-9]+$ ]] && jq -e 'type == "array"' "$work/errors" >/dev/null 2>&1; then
    # PostgREST may cap one response at 1000 rows; count all pages by kind.
    counts=$(jq 'group_by(.error_kind) | map({key: .[0].error_kind, value: length}) | from_entries' "$work/errors")
    received=$(jq 'length' "$work/errors")
    page_ok=true
    while (( received < total )); do
      code=$(http -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
        -o "$work/error-page" -w '%{http_code}' \
        "https://bpbwkizvvythqotcyfii.supabase.co/rest/v1/client_load_errors?select=error_kind&created_at=gte.$since&order=id.asc&limit=1000&offset=$received")
      if [[ "$code" != 200 && "$code" != 206 ]] || ! jq -e 'type == "array" and length > 0' "$work/error-page" >/dev/null 2>&1; then
        page_ok=false; break
      fi
      page_counts=$(jq 'group_by(.error_kind) | map({key: .[0].error_kind, value: length}) | from_entries' "$work/error-page")
      counts=$(jq -n --argjson a "$counts" --argjson b "$page_counts" '$b | to_entries | reduce .[] as $e ($a; .[$e.key] = ((.[$e.key] // 0) + $e.value))')
      received=$((received + $(jq 'length' "$work/error-page")))
    done
    breakdown=$(printf '%s' "$counts" | jq -r 'to_entries | map("\(.key): \(.value)") | join(", ")')
    if [[ "$page_ok" != true ]]; then
      breakdown="неполная разбивка ($received из $total): $breakdown"
      alarm 'Не удалось прочитать полную разбивку сбоев посетителей'
    fi
    status=OK
    [[ "$page_ok" == true ]] || status=ТРЕВОГА
    if (( total > 30 )); then status=ТРЕВОГА; alarm "Сбои посетителей: $total за 24 часа (> 30)"; fi
    row 'Сбои посетителей за 24 часа' "$status" "$total; ${breakdown:-нет ошибок}" '≤ 30'
  else
    row 'Сбои посетителей за 24 часа' 'ТРЕВОГА' 'не удалось прочитать счётчик' '≤ 30'
    alarm 'Не удалось прочитать счётчик сбоев посетителей'
  fi
else
  row 'Сбои посетителей за 24 часа' 'ПРОПУЩЕНО' 'пропущено: нет секрета' '≤ 30'
fi

# Модели ИИ: снятая поставщиком модель автоматически заменяется в Edge-функциях
# на старшую того же класса (_shared/modelSuccessor.ts). Тревога — только если
# преемника нет.
models_out=$(timeout 60 node --experimental-strip-types --no-warnings scripts/monitor/check-models.mjs 2>/dev/null)
models_rc=$?
models_line=$(printf '%s\n' "$models_out" | head -1)
models_auto=$(printf '%s\n' "$models_out" | grep -E 'AUTO→' | awk '{for(i=1;i<=NF;i++) if($i=="AUTO→") print $2"→"$(i+1)}' | head -8 | paste -sd ', ' -)
models_bad=$(printf '%s\n' "$models_out" | grep -E 'NO-SUCCESSOR' | awk '{print $2}' | head -8 | paste -sd ', ' -)
if [[ $models_rc == 0 && -z "$models_auto" ]]; then
  row 'Модели ИИ (OpenRouter)' 'OK' "$models_line" 'все модели в каталоге'
elif [[ $models_rc == 0 ]]; then
  row 'Модели ИИ (OpenRouter)' 'OK' "автозамена: $models_auto" 'снятые модели заменяются автоматически'
elif [[ $models_rc == 1 ]]; then
  row 'Модели ИИ (OpenRouter)' 'ТРЕВОГА' "без преемника: ${models_bad:-логика автозамены не загрузилась}; автозамена: ${models_auto:-нет}" 'у каждой снятой модели есть преемник'
  alarm "Модели ИИ сняты, и замены нет: ${models_bad:-проверьте check-models}"
else
  row 'Модели ИИ (OpenRouter)' 'ПРЕДУПРЕЖДЕНИЕ' 'каталог OpenRouter недоступен' 'каталог доступен'
fi

result='✅ Всё в норме'
if (( ${#alerts[@]} > 0 )); then result="🚨 Тревог: ${#alerts[@]}"; fi
if [[ -n "${TELEGRAM_BOT_TOKEN:-}" && -n "${TELEGRAM_CHAT_ID:-}" ]]; then
  text="$result"
  for alert in "${alerts[@]}"; do text+=$'\n'; text+="• $alert"; done
  payload=$(jq -n --arg chat "$TELEGRAM_CHAT_ID" --arg text "$text" '{chat_id: $chat, text: $text}')
  code=$(http -H 'Content-Type: application/json' --data "$payload" -o "$work/telegram" -w '%{http_code}' \
    "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage")
  if [[ "$code" == 200 ]] && jq -e '.ok == true' "$work/telegram" >/dev/null 2>&1; then
    row 'Telegram' 'OK' 'итог отправлен' 'при заданных секретах'
  else
    row 'Telegram' 'ПРЕДУПРЕЖДЕНИЕ' 'не удалось отправить итог' 'при заданных секретах'
  fi
else
  row 'Telegram' 'ПРОПУЩЕНО' 'пропущено: нет секретов' 'при заданных секретах'
fi

summary=${GITHUB_STEP_SUMMARY:-$work/summary}
printf '%s\n\n' "$result" >> "$summary"
while IFS= read -r line; do printf '%s\n' "$line" >> "$summary"; done < "$rows"
if (( ${#alerts[@]} > 0 )); then
  printf '\n### Тревоги\n' >> "$summary"
  for alert in "${alerts[@]}"; do printf -- '- %s\n' "$alert" >> "$summary"; done
  exit 1
fi
exit 0