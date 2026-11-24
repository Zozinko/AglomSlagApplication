# Запросы GraphQL

Здесь находятся готовые запросы для входа, чтения, сохранения и расчётов. API содержит 11 запросов чтения/настроек (`query`) и 23 операции входа, изменения или расчёта (`mutation`).

Если приложение ещё не запущено, выполните [четыре шага настройки](../docs/configuration.md). Все команды ниже выполняются из корня репозитория. По умолчанию используется Docker: `http://localhost:5000/graphql`. Для API из IDE добавьте `-Endpoint http://localhost:5093/graphql`.

Справочные материалы: [поля и единицы](contracts.md), [схема API](schema.graphql), [вход и права](../docs/authentication.md), [ручная проверка](../docs/manual-auth-check.md).

## Подключение

Все бизнес-операции, включая Hello и расчёты, требуют `Authorization: Bearer <accessToken>`. Исключение — Login с email и паролем либо токеном обновления. Вход в соседнем поле документа не разрешает другие методы. Проверяйте `errors` даже при HTTP 200. Если ответ потерян из-за сетевой ошибки, результат сохранения нужно проверить отдельным запросом.

Исполняемый документ находится в `operations/<Operation>.graphql`, JSON с переменными — в `examples/<Operation>.variables.json`. Для Login/ChangePassword примеры содержат только заполнители, настоящие пароли не сохранять в Git. Даты UTC ISO8601, дробные числа с точкой, названия полей чувствительны к регистру. ID имеют тип `Int`. Значение 0 в примере — заполнитель, отрицательные ID демонстрационных данных — настоящие записи. В изменяющих операциях использовать собственные ID.

`Invoke-GraphQL.ps1` принимает `-Variables` (объект в памяти) или `-VariablesPath`, `-AccessToken`, `-Headers`, `-Endpoint`; отправляет одну операцию и прекращает выполнение при GraphQL errors. Совместим с PowerShell 5.1+. HTTP работает также в Production. В браузере доступен редактор GraphQL; схема (`SDL` и introspection) открыта без входа. GET поддерживается, но бизнес-поля всегда требуют JWT.

## Две роли, сохранение и расчёт

Для обычного пользователя ввести `DEMO_USER_EMAIL/PASSWORD` из `Soft/.env`. Его ID — `-1`; администратор с `DEMO_ADMIN_EMAIL/PASSWORD` имеет ID `-2`. Входы сохраняются в отдельных переменных:

```powershell
$credential = Get-Credential -Message 'Обычный пользователь из Soft/.env'
$user = (.\requests\Invoke-GraphQL.ps1 -Operation Login -Variables @{
    input = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password }
}).data.login
$credential = Get-Credential -Message 'Администратор из Soft/.env'
$admin = (.\requests\Invoke-GraphQL.ps1 -Operation Login -Variables @{
    input = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password }
}).data.login

# Пользователь читает свои варианты и рассчитывает шлак по готовому JSON-примеру.
.\requests\Invoke-GraphQL.ps1 -Operation CalcVariants -AccessToken $user.accessToken
.\requests\Invoke-GraphQL.ps1 -Operation CalculateSlagMode -AccessToken $user.accessToken
# Администратор читает варианты всех владельцев.
.\requests\Invoke-GraphQL.ps1 -Operation CalcVariants -AccessToken $admin.accessToken

# Пример сохранения своего варианта без состава, чтения и удаления.
$inputData = Get-Content requests/examples/AddCalcVariant.variables.json -Raw | ConvertFrom-Json
$furnaces = (.\requests\Invoke-GraphQL.ps1 -Operation BlastFurnaces -AccessToken $user.accessToken).data.blastFurnaces
$inputData.input.bfId = $furnaces[0].bfId
$inputData.input.variantName = 'manual-example'
$inputData.components = @()
$saved = (.\requests\Invoke-GraphQL.ps1 -Operation AddCalcVariant -Variables $inputData -AccessToken $user.accessToken).data.addCalcVariant
.\requests\Invoke-GraphQL.ps1 -Operation CalcVariantById -Variables @{ variantId = $saved.variantId } -AccessToken $user.accessToken
.\requests\Invoke-GraphQL.ps1 -Operation DeleteCalcVariant -Variables @{ variantId = $saved.variantId; expectedVersion = $saved.revision } -AccessToken $user.accessToken

# Печи меняет администратор. Удаляем только что созданную свободную печь.
$furnace = (.\requests\Invoke-GraphQL.ps1 -Operation AddBlastFurnace -Variables @{ bfName = 'manual-example' } -AccessToken $admin.accessToken).data.addBlastFurnace
.\requests\Invoke-GraphQL.ps1 -Operation DeleteBlastFurnace -Variables @{ bfId = $furnace.bfId } -AccessToken $admin.accessToken

# Обновить пару токенов и завершить обе сессии.
$user = (.\requests\Invoke-GraphQL.ps1 -Operation Login -Variables @{
    input = @{ refreshToken = $user.refreshToken }
}).data.login
.\requests\Invoke-GraphQL.ps1 -Operation Logout -AccessToken $user.accessToken
.\requests\Invoke-GraphQL.ps1 -Operation Logout -AccessToken $admin.accessToken
```

Пустой состав подходит для сохранения, расчёт требует полного входа. Чтобы рассчитать сохранённый вариант, преобразовать его поля по [таблице соответствий](contracts.md#преобразование-сохранённого-варианта-в-расчёт); сервер автоматически этого не делает. При повторном запуске Compose аккаунты, пароли и сохранённые данные остаются.

## Сессии

| Операция | Аргументы / результат | Правило |
|---|---|---|
| [Login](operations/Login.graphql) | `input: LoginInput!` → `LoginPayload!` | либо email+password, либо только refreshToken; accessToken/accessExpiresAt/refreshToken/refreshExpiresAt/user |
| [Logout](operations/Logout.graphql) | нет → Boolean! | защищённая операция, отзывает цепочку обновлений текущего токена доступа по sub/sid |
| [ChangePassword](operations/ChangePassword.graphql) | currentPassword, newPassword → Boolean! | защищена, проверяет прежний пароль, отзывает все токены обновления пользователя |

Пример обновления — [Login.refresh.variables.json](examples/Login.refresh.variables.json); это переменные операции **Login**. При успехе замените оба токена в памяти. Повторное использование прежнего токена обновления отзывает всю цепочку замен. При потере ответа войдите с паролем. После Logout, блокировки или смены пароля токен доступа остаётся действующим до конца своего срока (по умолчанию 300 секунд и допуск часов 5 секунд). Неизвестный email, неверный пароль или токен обновления дают `INVALID_CREDENTIALS`; превышение числа попыток — `LOGIN_RATE_LIMITED`. Подробнее — [вход и права](../docs/authentication.md).

## Чтение данных

| Операция | Аргументы → результат | Поведение |
|---|---|---|
| [Hello](operations/Hello.graphql) | нет → String! | доступность защищённого GraphQL, без проверки текущей доступности БД |
| [BlastFurnaces](operations/BlastFurnaces.graphql) | нет → [BlastFurnace!]! | общие печи; варианты загружаются отдельно через CalcVariants |
| [ComponentGuides](operations/ComponentGuides.graphql) | нет → [ComponentGuide!]! | собственный справочник; администратор видит всех; обратного списка вариантов нет |
| [CalcVariants](operations/CalcVariants.graphql) | page/pageSize и фильтры → CalcVariantPage! | metadata доступных вариантов; детали через CalcVariantById |
| [ReferenceDefaultSettings](operations/ReferenceDefaultSettings.graphql) | нет → ReferenceSettingsPresetV1! | явный стартовый preset, версия модели и каталог коэффициентов; настройки не применяются автоматически |
| [VariantHistory](operations/VariantHistory.graphql) | variantId:Int! → [VariantHistoryOutput!]! | прежние версии своего варианта, включая удалённый; администратор видит всех |
| [CalcVariantById](operations/CalcVariantById.graphql) | variantId:Int! → CalcVariant | отсутствующий/чужой ID обычному пользователю возвращает null |

CalcVariants поддерживает страницы и фильтры isImport, dateFrom/dateTo, bfId и userId; порядок — CalcDate DESC, VariantId DESC. Права и фильтры применяются до подсчёта totalCount. Объекты ответа отделены от объектов БД, глубина вложенных связей ограничена. Чужие parent/parentId/children скрываются. В собственном снимке состава `componentGuide` может быть null при чужом справочнике, сам снимок сохраняется.

## Расчёты

| Операция | Вход → результат | Поведение |
|---|---|---|
| [CalculateAglom](operations/CalculateAglom.graphql) | CalculateAglomInput! → AglomCalculationResult! | расчёт через DLL без записи; полный результат и calculationReceipt для отдельного сохранения |
| [CalculateSlagMode](operations/CalculateSlagMode.graphql) | InputDataModelInput! → OutputSlagMode! | полные входные данные расчёта, без чтения/записи вариантов |
| [CalculatePeriodPair](operations/CalculatePeriodPair.graphql) | ScenarioSnapshotV1Input! → ReferenceCalculationResultV1! | расчёт базы/проекта по принятому Core, диагностика и canonical ResultJson; без записи в БД |

Вариант шлакового расчёта можно сохранить через AddCalcVariant, загрузить и преобразовать на клиенте по [таблице соответствий](contracts.md#преобразование-сохранённого-варианта-в-расчёт). Проверки интеграции DLL не являются научными эталонами.

## Сохранение агломерата и версии

После CalculateAglom сохраните полный ввод и `calculationReceipt` из ответа. Для [SaveAglomCalculation](operations/SaveAglomCalculation.graphql) передайте имя, этот ввод и подтверждение. Сервер сохранит результат без повторного расчёта, вернёт настоящий ID и дату UTC. При изменении ввода сначала выполните новый расчёт; устаревшее `createPreset=true` даёт `PRESET_NOT_SUPPORTED`. Клиентский `userId` игнорируется.

| Операция | Аргументы | Результат |
|---|---|---|
| [AglomCalculations](operations/AglomCalculations.graphql) | page=1, pageSize=20 (1–100) | страница metadata своих записей; администратор видит всех |
| [AglomCalculationById](operations/AglomCalculationById.graphql) | calculationId | полный ввод/результат; чужая/отсутствующая запись → null |
| [SaveAglomCalculation](operations/SaveAglomCalculation.graphql) | name, input, calculationReceipt, parentId? | новая неизменяемая запись; одинаковые имена разрешены |
| [AglomCalculationHistory](operations/AglomCalculationHistory.graphql) | calculationId любой версии | плоское дерево от корня, без расчётных JSON |
| [RenameAglomCalculation](operations/RenameAglomCalculation.graphql) | calculationId, name | меняет только имя, сохраняя снимки и дату |
| [DeleteAglomCalculation](operations/DeleteAglomCalculation.graphql) | calculationId | удаляет лист; родитель с детьми → REFERENCE_CONFLICT |

Для ветвления откройте нужную версию, измените её ввод, рассчитайте и сохраните с `parentId`, равным ID открытой версии. A → B/C и B → D сохраняются отдельными строками; у D родитель B. Обычный пользователь создаёт детей только от своих записей. Администратор может создать дочернюю версию чужой записи; владелец новой версии берётся из родителя, дерево остаётся у исходного владельца. Подтверждение расчёта должно принадлежать текущему исполнителю. Новый корень принадлежит текущему пользователю. Администратор также может читать, переименовывать и удалять доступные чужие записи по общим ограничениям. Пустое имя запрещено. [Подробный контракт](contracts.md#сохранение-и-история-агломерата).

```powershell
$agloInput = (Get-Content requests/examples/CalculateAglom.variables.json -Raw | ConvertFrom-Json).input
$calculated = (.\requests\Invoke-GraphQL.ps1 -Operation CalculateAglom -AccessToken $user.accessToken -Variables @{ input = $agloInput }).data.calculateAglom
$savedAglo = (.\requests\Invoke-GraphQL.ps1 -Operation SaveAglomCalculation -AccessToken $user.accessToken -Variables @{
    name = 'Мой расчёт'; input = $agloInput; calculationReceipt = $calculated.calculationReceipt
}).data.saveAglomCalculation
.\requests\Invoke-GraphQL.ps1 -Operation AglomCalculationById -AccessToken $user.accessToken -Variables @{ calculationId = $savedAglo.id }
```

## Сохранение химсостава агломерата

[SaveAglomMaterial](operations/SaveAglomMaterial.graphql) принимает `input`, соответствующий ему `calculationReceipt` и необязательное `name`. Можно сохранить состав сразу после расчёта, без сохранения истории, либо взять ввод и подтверждение из AglomCalculationById. Команда создаёт новый материал в существующем справочнике шлака, возвращает его `componentId` и не создаёт запись истории Aglo. Изменение ввода требует нового расчёта.

Из единственной строки «Итог» переносятся Fe, FeO, SiO2, Al2O3, CaO, MgO, S, MnO и TiO2 с явным преобразованием double в float, без нормировки. Владелец — текущий пользователь обеих ролей. При пропуске, пустом или пробельном имени сервер использует `Агломерат dd.MM.yyyy HH:mm` в Asia/Yekaterinburg. Одинаковые имена разрешены.

Материал доступен через ComponentGuides; переименование выполняется UpdateComponentGuide, удаление — DeleteComponentGuide. Используемый в шлаковом варианте материал удалить нельзя. Пересчёт и удаление истории Aglo не меняют материал; изменение справочника не меняет ранее сохранённый состав шлакового варианта. [Точная таблица полей](contracts.md#итоговый-химсостав-агломерата).

## Создание, изменение и удаление печей

Только администратор; обычный пользователь получает `FORBIDDEN`.

| Операция | Аргументы | Поведение |
|---|---|---|
| [AddBlastFurnace](operations/AddBlastFurnace.graphql) | bfName | создаёт печь, возвращает BlastFurnace! |
| [UpdateBlastFurnace](operations/UpdateBlastFurnace.graphql) | bfId, bfName | новое имя / null при отсутствии |
| [DeleteBlastFurnace](operations/DeleteBlastFurnace.graphql) | bfId | Boolean!; используемая печь → REFERENCE_CONFLICT |

## Работа со справочником

| Операция | Аргументы | Поведение |
|---|---|---|
| [AddComponentGuide](operations/AddComponentGuide.graphql) | input:ComponentGuideInput! | владелец — текущий пользователь; input.userId игнорируется |
| [UpdateComponentGuide](operations/UpdateComponentGuide.graphql) | componentId, input | обновляет доступную запись без смены владельца; чужая/отсутствующая → null |
| [DeleteComponentGuide](operations/DeleteComponentGuide.graphql) | componentId | чужая/отсутствующая → false; используемая → REFERENCE_CONFLICT |

Администратор может менять чужой справочник, сохраняя владельца. Правка справочника не изменяет снимки состава сохранённых вариантов.

## Работа с вариантами

| Операция | Аргументы | Поведение |
|---|---|---|
| [AddCalcVariant](operations/AddCalcVariant.graphql) | input:CalcVariantInput!, components:[ComponentVariantInput!] | сервер назначает текущего владельца; input.userId игнорируется |
| [UpdateCalcVariant](operations/UpdateCalcVariant.graphql) | variantId, expectedVersion, input, components | полностью заменяет поля доступного обычного варианта, владелец/время создания сохраняются; чужой/отсутствующий → null |
| [CreateProjectVariant](operations/CreateProjectVariant.graphql) | sourceVariantId, name | создаёт независимый проект; ParentId — непосредственный источник, frozen baseline наследуется |
| [CreateManualBaseVariant](operations/CreateManualBaseVariant.graphql) | sourceVariantId, expectedSourceVersion, name, необязательные snapshot и calculation | сохраняет дочернюю копию импортного или ручного базового варианта вместе с переданными правками |
| [DeleteCalcVariant](operations/DeleteCalcVariant.graphql) | variantId, expectedVersion | чужой/отсутствующий → false, состав удаляется каскадно, родитель с детьми → REFERENCE_CONFLICT |

Ссылки на componentId должны быть доступны пользователю, иначе `FORBIDDEN`; отсутствующая печь → `REFERENCE_NOT_FOUND`. Компоненты уникальны внутри варианта. `components:[]` допустим для хранения/очистки, но непригоден для расчёта. Изменение возвращает актуальную печь, включая смену bfId. Время `saveTime` сохраняется в UTC и стабильно после update/restart; прежние записи с неизвестным временем имеют null, новые полные demo SlagMode — фиксированное время 08.11.2026 UTC.

Для изменения/удаления существующего ручного варианта передайте `expectedVersion`, равный `revision` последнего прочитанного ответа. Без версии — `VERSION_REQUIRED`, устаревшая — `VERSION_CONFLICT`; сервер не подставляет свежую версию. После конфликта перечитайте вариант и решите, какие правки сохранить. Удалённый собственный вариант со старой явно переданной версией тоже даёт конфликт; неизвестный/чужой ID сохраняет null/false. Старые состояния доступны через VariantHistory. Пример expectedVersion=1 в JSON нужно заменить реальной версией.

`isImport=true` в обычном Add/Update запрещён (`VALIDATION_FAILED`). Сохранённый импорт обеим ролям запрещено обновлять (`IMPORTED_DATA_READ_ONLY`) или удалять (`IMPORTED_DATA_DELETE_FORBIDDEN`); снятие флага и замена состава также запрещены. Импорт защищён также при сохранении через EF (IMP-01). Создать редактируемый проект от базы/проекта/импортного оригинала можно через CreateProjectVariant; `parentId` назначает сервер. Исходные файлы импортируются через POST /api/imports, описанный ниже.

Полный nullable-период сохраняется прежней операцией AddCalcVariant с [полным примером переменных](examples/AddCalcVariant.full.variables.json). Материалы и составы находятся в `input.snapshot`, `components` пуст. Полный update требует весь snapshot; результаты не рассчитываются при save. Точное чтение — `snapshotJson`, типизированное — `snapshot`; подробности и единицы находятся в [контракте полного периода](contracts.md#полный-период-и-проектная-ветка).

## Обновление SDL

SDL доступна по `http://localhost:5000/graphql?sdl`, IDE — по `/graphql`; introspection и GET доступны также в Production. Для бизнес-полей нужен JWT. Для обновления и проверки снимка публичного SDL:

```powershell
.\tests\Run-ApiTests.ps1 -UpdateSchema
```

Тестовый скрипт загружает `/graphql?sdl` временного API, сохраняет схему с `-UpdateSchema` и сравнивает её со снимком в тестах. Для обычной работы это не требуется. Сервер не читает `requests/schema.graphql` как источник схемы. Необязательная операторская команда `--export-schema` выводит внутреннюю схему; директивы проверки доступа не входят в публичный SDL, поэтому эти экспорты могут отличаться.

## Импорт исходного месячного отчёта

Для показа используйте готовую папку [`examples/import/`](../examples/import/README.md)
в корне проекта. README различает месячный XLSX/JSON и переносимый JSON
сценариев и даёт последовательность импорта, расчёта и проверки повторов.
Публичные примеры используют только разрешённые ранее опубликованные данные;
новые частные файлы храните отдельно в игнорируемой `examples/import/private/`.

`POST /api/imports` принимает тот же исходный XLSX, который пользователь просмотрел перед подтверждением. Нужен Bearer access token. Пример из корня репозитория с небольшим настоящим XLSX контрольных месяцев (вместо него можно указать `baseData/Без названия.xlsx`):

```bash
curl --fail-with-body http://localhost:5000/api/imports \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F 'file=@tests/fixtures/ref03/monthly-control.xlsx;type=application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' \
  -F 'bfId=-1' \
  -F 'periods=["2008-01","2025-11","2026-06"]' \
  -F 'useAgglomerateScreeningsProxy=true'
```

`bfId=-1` — существующая демонстрационная печь; можно выбрать другой доступный ID. `useAgglomerateScreeningsProxy` задаётся явно: `true` разрешает отмеченное предупреждением допущение о составе отсева, `false` сохраняет исходные пропуски и блокирует неполный набор. Для поддерживаемого месячного JSON отправляется сам файл `.json` и один соответствующий месяц в `periods`; JSON полного сценария этим методом не принимается. Максимум исходного файла — 32 МиБ.

Для исправления исходных показателей добавьте необязательное текстовое поле
`corrections` с JSON-массивом. Например, к запросу одного месяца `2008-01`
добавьте `-F 'corrections=<requests/examples/ImportCorrections.json'`.
[Пример](examples/ImportCorrections.json) использует давление учебного периода.
Сервер принимает исходный файл вместе с правками, самостоятельно разбирает его
и повторно проверяет весь выбранный набор; предпросмотр остаётся в браузере.

Каждая правка содержит `period`, `field`, `value` и для материала — `rowId`.
Поле `reason` необязательно. Строка с причиной может содержать до 1000 символов,
краевые пробелы удаляются. Имена полей чувствительны к регистру. Scalar-поля
берутся из `GET /api/imports/specification → scalars.path`, например
`Blast.PressureAti`. Для материала `rowId` берётся из `materials.rowId`, а `field`
равен `Amount` либо `Composition.<composition.field>`, например
`Composition.Fe` или `Composition.ZnO`. Единицы совпадают со спецификацией:
`Amount` — кг/т чугуна, `Composition.ZnO` — массовый процент оксида; элементный Zn
пересчитывает сервер. Поддерживаются только разрешённые физические показатели.
ID владельца, печь, месяц документа, названия, коэффициенты и metadata таким
способом не меняются. Значения конечные и неотрицательные, проценты 0…100.
Предел — 4096 правок; текстовое multipart-поле дополнительно ограничено 64 КиБ.

Неизвестные поля, повторная правка одного показателя и правки невыбранных
периодов дают `IMPORT_CORRECTIONS_INVALID`; неверная JSON-структура поля —
`IMPORT_REQUEST_INVALID`. Оставшиеся ошибки исходника блокируют весь набор.
Сервер сохраняет исходные байты и ячейки, а в `report.Corrections` — отдельно
`Period`, `Field`, `RowId`, `OriginalValue`, `Value`, `Reason`. В snapshot
исправленные показатели имеют происхождение `userInput`, а список правок
хранится в `importCorrections`. Пропущенная причина, `null`, пустая строка и
строка из одних пробелов сохраняются как `null` и считаются равными при повторе.
Повтор с теми же исходными данными и правками использует прежний вариант.
Изменение исправления или его причины для принятого месяца даёт
`IMPORT_MONTH_CONFLICT`. Без правок и с `corrections=[]` прежний контракт повтора
сохраняется.

Месячный JSON с вложенным `Corrections` не принимается как исходный документ
(`IMPORT_CORRECTIONS_IN_FILE`): передавайте первоначальный файл и отдельные
правки. Исправление не снимает непроверяемую блокировку, не обходит проверку
шаблона и не заменяет явное согласие на условный состав отсева. Если уже
объявленный в месячном JSON условный состав после правки его источника перестал
соответствовать средневзвешенному анализу, сервер отклоняет такой ввод.

Владельца, `IsImport=true` и источник `mmk.dp1.monthly-report` назначает сервер. Не передавайте эти поля в multipart. Выбранные месяцы сохраняются целиком либо не сохраняются. Логический ключ ограничен владельцем, печью, источником и месяцем: два пользователя независимо загружают один учебный отчёт. Равный повтор возвращает прежние ID вариантов с `repeated=true` и новую квитанцию партии; изменение другого месяца книги или имени файла не создаёт конфликт. Изменённый выбранный месяц даёт HTTP 409 без перезаписи оригинала.

Ответ содержит `batchId`, метаданные файла и месячные отчёты с `variantId`, предупреждениями и координатами. Сохранённый отчёт доступен владельцу и администратору:

```bash
curl --fail-with-body "http://localhost:5000/api/imports/$BATCH_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

Исходные байты хранятся на сервере и этим ответом не выдаются. Импортные варианты читаются через обычный GraphQL, включая полный snapshot; изменение и удаление оригиналов запрещены обеим ролям. Серверных preview/confirm/export нет.


`CalcVariants` возвращает `.data.calcVariants.items` и счётчик `totalCount`, а не
массив полных вариантов. Пример следующей страницы одного месяца:

```powershell
.\requests\Invoke-GraphQL.ps1 -Operation CalcVariants -AccessToken $user.accessToken -Variables @{
    page=2; pageSize=20; bfId=-1; isImport=$null
    dateFrom='2026-01-01T00:00:00Z'; dateTo='2026-02-01T00:00:00Z'
}
```

Используйте возвращённый `variantId` в `CalcVariantById`, чтобы получить состав,
полный snapshot и расчёт. Переход с прежних обратных списков каталогов описан в
[контрактах](contracts.md#страницы-вариантов-и-каталоги-api-01--dto-01).

## Переносимые наборы сценариев

JSON `aglom-scenario-set` версии 1 экспортируется браузером. Для восстановления интерфейс отправляет `POST /api/scenarios/import` с Bearer JWT и телом `{ "bfId": -1, "document": <содержимое экспортированного JSON> }`. Это application/json, а не multipart месячного отчёта. Лимиты — 32 МиБ и 100 пар.

Сервер проверяет весь набор и создаёт новые ручные варианты текущего пользователя: база и проект получают новые локальные ID, связи и revision=1. Исходные ID и владельцы сохраняются как сведения о происхождении; права из файла не переносятся. Пустой набор допустим. Неверная версия, повреждённый снимок или результат и ошибка записи отклоняют набор целиком. [Реализация и проверки](../tasks/REF-09/verification.md).
