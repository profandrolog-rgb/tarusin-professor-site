# Спецификации Яндекс-шлюзов

Здесь хранятся текущие спецификации `tarusin-auth-pilot` и `tarusin-auth-pilot-2`. Фронтенд обоих шлюзов читается из бакета `tarusin-site`; API-маршруты и HEAD-маршруты фронтенда сохранены отдельно.

Бакет наполняет GitHub Actions workflow `deploy-bucket.yml` после сборки сайта.

## Таймауты потоковых ИИ-функций

Потоковые ИИ-функции (STREAMING_AI_FUNCTIONS): read 600 с в обоих шлюзах, таймаут обработки шлюза 10 мин (05.12.2026). Это запасной путь: основной для SSE — api3, Яндекс отдаёт SSE одним куском.

В спецификациях это `"read": 600` в `post`-маршрутах `/functions/v1/ai-chat`, `/functions/v1/ai-council`, `/functions/v1/ai-agent`, `/functions/v1/orchestrate-article`, `/functions/v1/patient-chat`, `/functions/v1/format-disease-article`; остальные функции и `options` остались без изменений. «Таймаут обработки запроса» 10 мин задаётся в настройках шлюза в консоли и в файл спецификации не попадает.

## Откат фронтенда на Минск

В папке `rollback/` сохранены спецификации с фронтендом на api3. Для отката откройте нужный шлюз в консоли Yandex Cloud, вставьте всё содержимое соответствующего rollback-файла в редактор спецификации и сохраните изменения. Файл `tarusin-auth-pilot.minsk-frontend-2026-12-05.yaml` предназначен для первого шлюза, `tarusin-auth-pilot-2.minsk-frontend-2026-12-05.yaml` — для второго.

## Редиректы

Объединённые статьи перенаправляются постоянным 301 dummy-интеграцией (`get` и `head`) в начале `paths` обоих шлюзов. 05.12.2026: `/for-parents/prezhdevremennoe-ranee-polovoe-razvitie-malchikov` и `/en/for-parents/prezhdevremennoe-ranee-polovoe-razvitie-malchikov` (с завершающим `/` и без) → `https://tarusin.pro/for-parents/prezhdevremennoe-i-rannee-polovoe-razvitie-u-malchikov/`, `Cache-Control: public, max-age=86400`. Дубликат снят с публикации; копия основной статьи до объединения — `disease_articles` со slug `prezhdevremennoe-i-rannee-polovoe-razvitie-u-malchikov-backup-20261205` (`is_published=false`). Новые редиректы добавляются по тому же образцу в оба файла и в консоль.

## Код 404 для несуществующих адресов (24.12.2026)

Раньше `GET /{sitePath+}` при отсутствии объекта отдавал `index.html` (главную) с кодом 200, и поисковики видели «мягкую 404». Теперь `error_object` у `/{sitePath+}` — `404.html` с кодом 404. Файл `404.html` пишет postbuild (`scripts/write-not-found-page.mjs`): оболочка приложения без canonical и разметки главной, с `noindex`. В браузере приложение всё равно рисует маршрут, так что статья, опубликованная после последней сборки, у человека откроется.

Маршруты с идентификаторами, которых нет в сборке, по-прежнему получают `index.html` с кодом 200 через отдельные пути. Жадные `/{префикс}/{spaPath+}` только для `admin`, `cabinet`, `portal`, `parent`, `for-doctors/research`, `en/for-doctors/research`. Для `p`, `s`, `video`, `video/rubric`, `en/video`, `en/video/rubric` — пути с одним сегментом `/{префикс}/{spaSlug}` и `/{префикс}/{spaSlug}/`. HEAD этих путей, как и раньше, идёт на api3.

Важно: Яндекс-шлюз сопоставляет жадный путь `/s/{x+}` как префикс строки `/s`, то есть он ловит и `/sitemap.xml`, `/self-check/`, а `/video/{x+}` ловит `/videos/` и `/video-sitemap.xml`. Поэтому жадные пути допустимы только для префиксов, с которых не начинается ни один настоящий адрес (проверено 24.12 на запасном шлюзе).

Откат: вставить в консоль `rollback/tarusin-auth-pilot.before-404-2026-12-24.yaml` и `rollback/tarusin-auth-pilot-2.before-404-2026-12-24.yaml` (сняты с живых шлюзов 24.12; у основного есть пути `/ytimg/{path+}` и `/unsplash/{path+}`, которых раньше не было в репозитории). Файл `404.html` в бакете не мешает и может остаться.

Порядок выкладки: сначала сборка с `404.html` в бакете (push в main), затем шлюз `tarusin-auth-pilot-2` и проверка через его служебный домен, затем `tarusin-auth-pilot` (на нём домен tarusin.pro).
