# WEB-01: браузерный transport и CORS

Реализация 02.11.2026 подготовлена к review.

CORS_ALLOWED_ORIGINS читается из общей конфигурации и передаётся Compose из
единственного Soft/.env. Пустая настройка подходит same-origin интерфейсу.
Разрешены только точные HTTP(S) origins, GET/POST/OPTIONS и
Content-Type/Authorization; middleware расположен перед auth.

wwwroot/api.js хранит JWT пару только в памяти, разделяет одновременный refresh,
повторяет запрос один раз после явного AUTH_NOT_AUTHENTICATED и не повторяет
запись после network failure. Account generation не позволяет ответам прежней
сессии попасть в новую; reset callbacks очищают приватное состояние UI.
Typed GraphQL inputs строятся по известному SDL, исходный JSON draft сохраняется.

GET /api/imports/specification требует JWT и отдаёт только версионированные
постоянные labels/map/units/options/limits из ReportImport.PreviewSpecification.
Файл этот endpoint не принимает и не разбирает.

Проверено: git diff --check. Review и общий Docker build прошли. Pure transport: 9/9 PASS:
`node --test --experimental-test-isolation=none tests/api/browser-transport.test.mjs`.
Проверены memory only, общий refresh, один auth retry и reset после повторного
отказа, отсутствие retry записи после network failure, logout и гонки аккаунтов,
точный calculation JSON, whitelist полей и numeric/camel enums.

Добавлены browser-cors.test.mjs и infrastructure/browser-config.test.mjs:
разрешённый и посторонний origin, anonymous OPTIONS без записи, JWT business,
login/refresh/logout, metadata specification; отдельный API с пустой настройкой
и отклонение неверных origins. Адресный живой QA-прогон выполнен: 18/18 PASS (см. ниже). Общий runner выполняет root.
TODO пока не закрывается.

Проверка синтаксиса всех JS в tests/api и tests/infrastructure: PASS.
`git diff --check`: PASS. Полный runner этим агентом не запускался.

## Адресный QA-прогон 02.11.2026

Команда на изолированном QA-стенде:

```bash
python3 tasks/REF-06/local/qa/stand.py node tests/api/browser-transport.test.mjs tests/api/paging.test.mjs tests/api/browser-cors.test.mjs tests/infrastructure/paging.test.mjs tests/infrastructure/browser-config.test.mjs > logs/API-01-targeted.log 2>&1
```

Результат: exit 0, 18/18 PASS, 0 failed/skipped/cancelled.
Подтверждены SQL count/order/paging обеими ролями при всех заданных фильтрах,
UTC endpoints, стабильные равные даты, страницы после конца и valid negative/0
IDs; metadata-only SDL и отсутствие старых backlists; CORS allow/deny, anonymous
preflight без бизнес-записи, auth login/refresh/logout и pure specification;
отдельный запуск API с пустым CORS и отклонение пяти неверных origins.
Transport 9/9 входит в эти 18 проверок. Ошибок реализации не обнаружено.
Рабочий стенд не затронут, общий runner не запускался, requests/schema.graphql
этим агентом не менялся. Последний git diff --check: PASS.

## Регрессия публичного корня интерфейса

В общем прогоне прежний authentication test ожидал redirect `/` → `/graphql`.
Контракт изменён намеренно: `/` обслуживает HTML рабочего места с login-формой.
Исправлен только этот test: проверяются прямой HTTP 200 без redirect,
Content-Type HTML, форма входа с password и подключение ES-модуля `/app.js`.
Отдельные проверки публичного GraphQL IDE, SDL/introspection и JWT для
бизнес-запросов сохранены.

```bash
python3 tasks/REF-06/local/qa/stand.py node tests/api/authentication.test.mjs > logs/WEB-01-authentication-targeted.log 2>&1
```

Изолированный QA: exit 0, 6/6 PASS, 0 failed/skipped/cancelled.
`git diff --check`: PASS. Код приложения, документация и runner не менялись.
