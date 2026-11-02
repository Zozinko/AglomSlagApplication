# REF-08: проверка версий и истории

Дата: 02.11.2026. Реализация, включая единый фильтр current/history/calculation, прошла ревью перед тестовой фазой. Миграция `20261102135723_ImportHistoryAndCalculation` общая с REF-04; существующие строки получают Revision=1, CalculationJson остаётся null.

## Постоянные проверки

`tests/ref08/VersionChecks.csproj` создаёт уникальную PostgreSQL-БД `VersionChecks_<UUID>`, выполняет настоящие миграции и удаляет только её в finally. Проверяются:

- шесть SaveChanges-перегрузок, новая версия 1 и пустая история создания;
- точные предыдущие метаданные, полный JSON, расчёт, legacy-компоненты, increment и delete без потери архива;
- независимые два контекста с одинаковым исходным токеном: sync/async update/update и update/delete, ровно один успешный writer;
- принудительный SQL-отказ записи истории и компонента, rollback всего состояния, включая version/history;
- неизменяемая история, приоритет защиты импортов, direct component-only update существующего ручного варианта и ID=0;
- реальное повторное использование pooled context после sync/async SaveChanges(false), запрет повторного использования прежнего history-объекта как разрешения на вставку;
- четыре добавленные проверки изменения уже сохранённой внутренней history-записи в том же lease до AcceptAllChanges. Для пользовательских сущностей Save(false) оставляет прежнюю EF-семантику, внутренний сохранённый архив сразу становится Unchanged/неизменяемым.

`tests/api/versions.test.mjs` использует raw graphql и фиксированные явно прочитанные expectedVersion. Проверяются missing/stale, update/delete, sequential delete→stale update/delete, API-гонки, архив после удаления, saved-owner/admin, отсутствие раскрытия чужих записей, SourceRevision/ComparisonBaseRevision и отсутствие клиентских полномочий на них.

`tests/infrastructure/versions.test.mjs` проверяет отказ history INSERT, полный rollback, приоритет import readonly перед версией и общий privacy-фильтр. Для последнего настоящий CalculatePeriodPair.ResultJson сохраняется, исходные foreign IDs/revisions остаются в БД, но скрываются в MetadataJson.ParentId, SnapshotJson.Source и Calculation.ResultJson.InputSnapshot.Source ответа; inputHash остаётся прежним. Администратор видит разрешённые ссылки, обычный пользователь — только собственный архив, включая удалённый.

Прежние CRUD-регрессии используют явно названный `graphqlWithCurrentVersion` только в тестах. Он создаёт копию variables, при чтении отсутствующего варианта оставляет expectedVersion=null и сохраняет явно переданный старый токен. Базовый graphql не подставляет версию, специальные гонки его не обходят. Производственные сервисы/PowerShell-клиент не читают версию за пользователя. Requests содержат отдельный expectedVersion и выбирают revision в ответах.

REF-01 catalog намеренно обновлён для Revision/CalculationJson/history/CalculationSnapshot, metadata Source и enum Derived; прежние leaf-mappings и различия float/double сохранены. Проверка каталога — 6/6 PASS.

## Выполненный адресный прогон

Изолированный проект `aglom-api-tests-0c8a16f7d07c`, сеть `192.168.102.0/24`, tmpfs PostgreSQL, отдельные API и migrator. Рабочие контейнеры/volume не использовались.

- SDK10 build и построение схемы — PASS; 0 ошибок, только прежние nullable warnings.
- Version/history checks — 122 PASS, 0 FAIL.
- Node API/infrastructure subset — 23/23 PASS: новые версии/история и прежние full/persistence/variants.
- Публичная схема загружена только в local-артефакт; общий runner обновляет requests/schema.graphql из `/graphql?sdl`.
- Finally удалил собственные контейнеры и сеть; уникальная БД context checks удалена самим harness.
- Журналы `logs/REF-08-context-checks.log`, `logs/REF-08-targeted-*.log` вне Git; секреты маскируются.

После этого добавлены четыре проверки same-lease tampering после Save(false) и соответствующее закрытие возможности повторно использовать внутренний Added history-объект. Все четыре дополнительные проверки пройдены в общем прогоне: итог harness — 126 PASS. Второй отдельный стенд не запускался по согласованию.

## Общий регрессионный прогон

Общий `tests/Run-ApiTests.ps1 -UpdateSchema -TestSubnet 192.168.101.0/24` завершён с кодом 0. Журнал — `logs/REF-04-05-07-08-full.log`, вне Git.

- Node: 150/150 PASS, включая прежние регрессии и новые API/инфраструктурные сценарии.
- Эталонные расчёты: 2752 PASS.
- Парсер: 293 PASS.
- Защита импортов: 231 PASS.
- Версии и история PostgreSQL: 126 PASS, включая все четыре дополнительные проверки SaveChanges(false).
- CredentialChecks PASS.
- Публичный SDL обновлён из `/graphql?sdl`, изолированный общий стенд удалён в finally; рабочие данные сохранены.

REF-08 реализован и проверен. Отметки плана ведёт основной агент. Новые тесты проверяют техническое соответствие принятому эталону и сохранность данных; они не определяют научную погрешность модели.
