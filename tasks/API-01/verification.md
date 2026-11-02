# API-01 / DTO-01: страницы и краткие ответы

Реализация 02.11.2026 подготовлена к review.

`calcVariants` возвращает страницу metadata, применяя owner scope и все фильтры
перед count и выборкой. SQL не выбирает SnapshotJson, CalculationJson и состав.
Порядок CalcDate DESC / VariantId DESC; offset считается в long, дальняя страница
возвращает пустой список. ID отрицательные и 0 сохраняют обычную семантику.
Внутренний полный reader требует конкретный ID.

Каталожные reverse collections убраны, потому что давали неограниченный список
в обход страниц. Links parent/children полного варианта оставлены; они относятся
к одной открытой записи. Переход описан в requests/contracts.md.

Проверено: git diff --check. Локальный build --no-restore пока не выполнен:
project.assets.json ссылается на отсутствующий /root/.nuget/packages.
Docker build после review прошёл (общий журнал logs/REF-06-09-backend-build.log).
Добавлены tests/api/paging.test.mjs и infrastructure/paging.test.mjs: defaults,
limits, stable ties, UTC [from,to), все фильтры и combinations, обе роли, SQL
counts/order/paging, valid negative/zero IDs. Existing relations/full data asserts
перенесены на ограниченные страницы и отдельный byId.
Адресный живой QA-прогон выполнен: 18/18 PASS (см. ниже). Общий runner выполняет root.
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
