# AGLO-05 — демонстрационные снимки агломерата

## Реализация

`AgloContext.HasData` задаёт два корня: Id/UserId `-1` с известняком и `-2` с доломитом. Полный ввод и результат взяты из согласованного примера и эталона DLL; происхождение описано в `Soft/DBStructure/SeedData/Aglo/V1/README.md`. Дата фиксирована: `2026-11-01T00:00:00Z`. JSON соответствует регистру persisted DTO (`PMPP`, `FeOinAgl`, numeric FluxType), receipt отсутствует.

Новая миграция `20261104130000_SeedAgloDemoCalculations` добавляет строки после уже существующей `InitialAglo`; initial и immutable trigger не изменены. Данные встроены в DBStructure, ссылок на сервер или математическую DLL нет. EF history обеспечивает однократное выполнение и сохраняет пользовательские изменения имён при повторном migrator. Versioned V1 ресурсы не должны изменяться после выпуска.

## Проверки реализации

- Сопоставление enum фактической DLL небольшим временным .NET executable: `Limestone=0`, `Dolomite=1`.
- `docker run --rm --entrypoint dotnet --mount type=bind,src=<repo>,dst=/repo,readonly --workdir /repo aglom-api-tests-0c8a16f7d07c-migrator:latest build Soft/DBStructure/DBStructure.csproj --artifacts-path /tmp/aglo05-build --ignore-failed-sources -p:NuGetAudit=false` — PASS, 0 warnings/errors.
- Постоянные тесты добавляются после ревью реализации; общий API runner запускает основной агент после объединения AGLO-04/05.

## Проверки после ревью реализации

- `tests/aglo01/Program.cs` расширен: новая чистая БД; существующая БД на `InitialAglo` с положительным пользовательским деревом → новая seed-миграция; точные Id/owner/date корней; `HasPendingModelChanges=false`; переименование demo; повторная миграция сохраняет всё дерево и JSON; положительные ID, immutable trigger, FK, точность чисел и ограниченное удаление. Отдельный запуск `dotnet run --project tests/aglo01/StorageChecks.csproj --artifacts-path /tmp/aglo05-storage -p:NuGetAudit=false` в cached migrator SDK против временного PostgreSQL — PASS. Контейнер PostgreSQL удалён после проверки, данные рабочего стенда не затрагивались.
- Первая попытка создать временную Docker-сеть не удалась: `all predefined address pools have been fully subnetted`. Проверка успешно выполнена с отдельным временным PostgreSQL в уже существующей `soft_agloslag_network`.
- `tests/api/aglom-demo.test.mjs`: полное чтение входа/результата обоих demo, сравнение с golden и фактическим DLL calculate через API; UTC, родители, новое подписанное подтверждение при чтении; в persisted ResultJson receipt отсутствует; обычный пользователь видит только свой корень, администратор оба. Выполнение — в общем runner основным агентом.
- `tests/infrastructure/aglo-storage.test.mjs`: ожидания двух миграций и двух seed-строк, переименование demo, повторный обычный migrator и PostgreSQL restart с побайтовой проверкой JSON всего дерева. Выполнение — в общем runner основным агентом.
- `node --check` для обоих изменённых/новых `.mjs` — PASS; `git diff --check` — PASS.
- `tests/Run-ApiTests.ps1` подключает согласованный `tests/aglo04/MaterialChecks.csproj` после StorageChecks. Общий runner здесь не запускался.

## Финальный общий прогон AGLO-01…05, 04.11.2026

`./tests/Run-ApiTests.ps1 -UpdateSchema -TestSubnet 192.168.101.0/24` выполнен через локальные PowerShell/Node/.NET из `tasks/REF-01/local/tools`. **Код завершения 0**: **237/237 Node-тестов**, **60 проверок материала**, 2752 расчётных проверки, 293 конвертера, 231 защиты импорта, 126 версий, DLL, CredentialChecks и Aglo StorageChecks прошли. Схема SDL обновлена, запросы и JSON-примеры согласованы с ней.

Проверены полные входы и результаты двух начальных записей против фактической DLL, права обеих ролей, сохранение восьми значений в справочник без истории и пересчёта, все варианты имени, независимость от версий, использование в расчёте шлака и сохранённый снимок состава, реальный SQL-отказ без частичной записи, API/PostgreSQL restart, миграция заполненной Aglo и повторный migrator без дублей или изменения пользовательских данных.

Первый прогон группы обнаружил гонку в подготовке тестового PostgreSQL: socket-only сервер initdb успевал ответить до окончательного старта. В тесте готовность теперь проверяется через TCP `pg_isready`, затем SQL. Исправление проверено отдельно на новом контейнере, а повторный полный прогон прошёл. Прикладной код для этого исправления не менялся.

Журнал полного успешного прогона: `logs/AGLO-04-05-suite-retry.log` (вне Git). Одноразовые контейнеры, сеть, volume и образы runner удалены; рабочие БД не менялись. `git diff --check`, JSON-примеры и локальные ссылки документации проверены. Изменений математических DLL нет.
