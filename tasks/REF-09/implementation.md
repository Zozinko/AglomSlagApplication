# REF-09: переносимые сценарии и клиентские отчёты

Подготовлен код для ревью. Проверки форматов и API/PostgreSQL добавляются после принятого ревью; общий runner этой частью не запускается.

## Клиент

`wwwroot/exports.js` подключается через `initExports(adapter)`. Адаптер предоставляет `getActiveTab`, `getTabs`, `getActor`, `notify(message,{kind})`, `addToolbarAction({id,label,onClick})`, `resolveUnsaved(tab,{purpose})`, `api`, `refresh`, `openVariants`. Resolver возвращает `{tab,unsaved}` либо `null`. Рабочее место явно предлагает сохранить/отменить/экспортировать несохранённое; экспорт последнего помечен `unsaved-explicit`, прежний результат исключается целиком. Ни экспорт, ни печать расчёт не запускают.

`export-formats.js` содержит чистые функции JSON/таблицы/CSV/XLSX/печати. XLSX — ZIP store и XML, числа записываются числовыми ячейками, строки только `inlineStr`, формул нет. CSV — UTF-8 BOM, разделитель `;`, CRLF, каждое поле заключено в кавычки, внутренние кавычки удвоены. Дроби — точечная десятичная запись JavaScript. Таблица содержит полный ввод с путями полей, доступные единицы, исходные сведения, владельца/версию записи, modelVersion/inputHash, результаты, диагностику и отдельные строки сравнения с единицами сервера. Неизвестная единица остаётся пустой. Печать открывает браузерное окно с той же таблицей и легендой пропусков.

## JSON и восстановление

Единый формат для одного сценария и набора: `{format:"aglom-scenario-set",version:1,comment:"",pairs:[{state,resultStatus,variant:{variantName,variantId,revision,userId,bfId,parentId,isImport,calcDate,saveTime,snapshotJson,calculation}}]}`. `calculation` содержит `modelVersion/inputHash/resultJson` либо null. Пустой массив допустим и не обращается к выбранной вкладке. Snapshot экспортируется точной строкой доступного API, включая неизвестные расширения. ResultJson также переносится строкой без сборки из округлённых экранных чисел. Это отдельный формат от месячного JSON REF-03/04; AGL/AGW не поддерживаются.

JWT `POST /api/scenarios/import` принимает JSON `{bfId,document}`. Печь выбирается пользователем отдельно в диалоге; 0 и отрицательные ID допускаются при наличии записи. Лимит тела 32 МиБ, набора — 100 сценариев. Сервер проверяет формат/версию, повторяющиеся JSON-ключи, даты UTC, имена, весь snapshot через существующий validator и явный результат через ValidateCalculation без пересчёта. Неизвестная версия, повреждённый снимок, устаревшая модель/хеш или ошибочный результат отклоняют весь набор.

Создаются только manual-варианты текущего JWT-владельца с новыми ID, Revision=1 и IsImport=false. Полный базовый сценарий создаёт одну запись. Проектный сценарий создаёт самостоятельную базу и проект с новым локальным ParentId. Frozen baseline остаётся частью полного снимка проекта; никаких новых долей или результатов не вычисляется. Импортные оригиналы и существующие варианты не изменяются. Базы сохраняются первым SaveChanges, после выдачи ID проекты получают локальные source/comparison IDs и revision=1 и сохраняются вторым SaveChanges. Оба шага находятся внутри одной транзакции; отказ второго откатывает и базы.

Исходные ID/User/IsImport/BatchId/ревизии — исторические данные в `source.portableOrigin`, не полномочия и не внешние ключи. Типизированные source/comparison identities очищаются; source расширения сохраняются, все корневые метаданные документа, включая комментарий и неизвестные поля, кроме массива pairs переносятся в portableOrigin.document. ResultJson сохраняется точным. Адреса БД и учётные данные вообще не входят в разрешённый контракт подключения: импорт не выполняет никаких подключений по содержимому файла. Новых таблиц, миграций, server export/preview нет.

Работа по Sites skill выполняется локально в существующем checkout; регистрация и публикация не используются.

## Проверено после ревью

- Целевая offline SDK10 сборка API: PASS, 0 ошибок; 9 прежних CS8618 Aglom и 2 предупреждения недоступного offline vulnerability feed. `logs/REF-09-build.log`.
- `stand.py node tests/ref09/formats.test.mjs tests/api/scenarios.test.mjs`: **12 PASS, 0 FAIL**, `logs/REF-09-targeted-tests.log`.
- Восемь format/browser-contract проверок: 0/1/N JSON и точные строки snapshot/result, неизвестные расширения, dirty/stale без старого результата, UTF-8 BOM/semicolon/quotes/русский/дроби CSV, ZIP CRC/XML всех XLSX parts и типы numeric/inlineStr без формул через независимый Python stdlib reader, экранирование печати, empty-set без selected getter, account reset во время чтения файла и отмена unsaved resolver. `openpyxl` в окружении отсутствует; полноценное открытие в Excel/LibreOffice этой частью не выполнялось.
- Четыре API/PostgreSQL проверки: обе роли/владелец/manual/newIDs; local Parent/source/comparison IDs и revision=1; точный сохранённый canonical ResultJson, доступ по ролям, независимое редактирование двух пар, unknown snapshot/source/document metadata; JWT/empty/base-only/неверные версии/повторяющиеся ключи/повреждение/устаревшие model/hash/result; настоящий trigger failure вставки проекта откатывает базы первого SaveChanges; target furnace 0 и отрицательный ID.
- API tests используют только выделенную печь и собственный trigger с уникальными ref09-именами. После каждой проверки удалены её варианты/история/печь и trigger/function. Общий QA-стенд оставлен основному агенту для browser QA, рабочие aglom-контейнеры не затрагивались.
- `git diff --check`: PASS. Общий runner не запускался этой частью. Browser/Excel visual QA и общий регрессионный прогон остаются основному агенту.
