# Поля GraphQL и единицы измерения

Готовые команды находятся в [инструкции запросов](README.md), точные типы — в [схеме API](schema.graphql). Здесь можно проверить смысл поля, единицу и способ преобразования сохранённого варианта в расчёт. Знак `!` означает обязательное значение. У расчётного `slag.s` и legacy-входа `slagSContent` значение по умолчанию `0`, поэтому их можно опустить. В полном snapshot отсутствующая сера сохраняется как null. В запросе нужно перечислить нужные поля ответа. Тип GraphQL `Float` используется и для C# `float` при хранении, и для `double` при расчёте; точность у них разная.

## Единицы и значения

Химический состав в демонстрационных данных передаётся в процентах: `fe=58.5`, `s=0.028`, а не `0.585` и `0.00028`. Имена `ash*Fraction` не означают, что сервер делит число на 100: значения передаются в DLL напрямую, в примере `ashCaOFraction=7.8`. Температура — °C. `materialParts.value` — доля 0..1. Для `totalSInOre` комментарий объекта данных указывает кг/т чугуна, для вязкости используются пуазы. Прочие единицы расходов/выходов сервер явно не формализует; не вводить пересчёт без уточнения единиц готовых библиотек.

Все примеры — технические данные для проверки интеграции. Даже успешный GraphQL-ответ не подтверждает предметную корректность состава: нормировка сумм и полная область применимости DLL не определены. Для шлакового расчёта сервер проверяет, что числа не равны NaN или бесконечности, а проценты лежат в пределах 0–100. Изменение расчёта агломерата не входило в нынешние исправления.

## Сохранение: ComponentGuideInput

Используется в `addComponentGuide` и `updateComponentGuide`. Пример: [AddComponentGuide.variables.json](examples/AddComponentGuide.variables.json).

| Поле | Тип | Смысл |
|---|---|---|
| `componentName` | `String!` | имя материала |
| `userId` | `Int!` | прежний обязательный совместимый аргумент; сервер игнорирует его и назначает владельца из JWT |
| `feContent` | `Float!` | Fe |
| `siO2Content` | `Float!` | SiO2 |
| `al2O3Content` | `Float!` | Al2O3 |
| `caOContent` | `Float!` | CaO |
| `mgOContent` | `Float!` | MgO |
| `sContent` | `Float!` | S |
| `mnOContent` | `Float!` | MnO |
| `tiO2Content` | `Float!` | TiO2 |

Ответ `ComponentGuide` дополнительно содержит `componentId`; обратной коллекции `componentVariants` в каталоге нет. Сохранение принимает весь объект; update полностью заменяет поля записи, сохраняя владельца. Все восемь химических показателей — конечные проценты 0…100 включительно; неверное значение даёт `VALIDATION_FAILED` до записи. Сумма 100% не требуется, автоматической нормировки нет. У неизвестного или недоступного ID update по-прежнему возвращает `null`.

## Сохранение: ComponentVariantInput

Элемент отдельного аргумента `components` в add/update варианта. Поля: `componentId: Int!`, `componentName: String!`, `consumption: Float!` и все восемь полей состава `*Content` из предыдущей таблицы. `userId` здесь отсутствует.

`componentId` должен существовать в справочнике и не повторяться внутри одного варианта. Имя, расход и состав сохраняются из входных данных, а не читаются автоматически из справочника. Ответ дополнительно содержит `variantId`, `calcVariant: CalcVariantReference!`, `componentGuide: ComponentGuideReference`; справочник скрывается (null), если его владелец недоступен текущему пользователю. Объекты ссылок содержат только простые поля, без обратных вложенных связей.

## Сохранение: CalcVariantInput

Используется при создании и изменении варианта. Пример: [AddCalcVariant.variables.json](examples/AddCalcVariant.variables.json). Прежние физические поля теперь nullable `Float`: при обычном сохранении без `snapshot` сервис по-прежнему требует все значения. Полный снимок допускает отсутствие физических данных.

| Группа | Поля | Назначение |
|---|---|---|
| Идентификация | `bfId: Int!`, `variantName: String!` | существующая печь и имя варианта |
| Дата и источник | `calcDate: DateTime!`, `isImport: Boolean!` | дата расчёта UTC ISO8601; обычные операции допускают только isImport=false; импортный оригинал нельзя менять и удалять |
| Кокс | `cokeConsumption`, `cokeSContent`, `cokeAshAmount` | расход, сера, количество золы |
| Зола кокса | `cokeAshCaOContent`, `cokeAshSiO2Content`, `cokeAshAl2O3Content`, `cokeAshMgOContent` | состав золы |
| Шлак | `slagCaOContent`, `slagSiO2Content`, `slagTiO2Content`, `slagAl2O3Content`, `slagMgOContent` | состав шлака |
| Сера шлака | `slagSContent: Float = 0` | сера шлака, %; прежний вход без snapshot сохраняет default 0 |
| Чугун | `ciTemperature`, `ciSiContent`, `ciSContent`, `ciMnContent`, `ciCContent`, `ciTiContent`, `ciCrContent` | температура и состав чугуна |

Входной объект не содержит `variantId`, `revision`, `saveTime`, `parentId` и `components`. Аргумент `expectedVersion: Int` для update/delete передаётся отдельно. Для существующего доступного ручного варианта expectedVersion семантически обязателен: отсутствие даёт VERSION_REQUIRED, несовпадение — VERSION_CONFLICT. Nullable SDL сохранён для описанного перехода и прежнего поведения неизвестных ID; сервер не делает автоматического чтения свежей версии за клиента. После удаления собственная запись deleted в истории позволяет распознать stale-запрос с expectedVersion и вернуть VERSION_CONFLICT; без версии missing update/delete сохраняют null/false. Импортный readonly-отказ проверяется первым. ID для изменения передаётся отдельным аргументом, компоненты — отдельным списком `components`. В ответе `CalcVariant` дополнительно присутствуют `variantId`, `revision: Int!`, `saveTime: DateTime`, `blastFurnace: BlastFurnaceReference!`, `parentId`, `parent: CalcVariantReference`, `children: [CalcVariantReference!]!`, `componentVariants`. `saveTime` — сохраняемое UTC-время создания, неизменное при редактировании; для прежних записей с неизвестным временем — `null`; новые полные SlagMode demo имеют фиксированное UTC-время 08.11.2026. `parent`/`children` загружаются полностью, но не редактируются через нынешний входной объект. Ответ изменения включает актуальную печь, в том числе после смены `bfId`.

Объекты ответа `BlastFurnace`, `ComponentGuide`, `CalcVariant`, `ComponentVariant` отделены от объектов БД. Добавление поля в БД не добавляет его в схему автоматически. Вложенные ссылки содержат только простые поля, поэтому связи нельзя раскрывать бесконечно. Готовые запросы из `requests/operations` сохранены; полный вариант можно получить через `calcVariantById`.

### Полный период и проектная ветка

Полный вариант передаётся в `input.snapshot: ScenarioSnapshotV1Input`. Пример — [AddCalcVariant.full.variables.json](examples/AddCalcVariant.full.variables.json); используйте прежнюю операцию AddCalcVariant с этим файлом переменных и укажите существующий `bfId`. `components` для полного варианта опускается либо равен `[]`: материалы принадлежат снимку, справочные ID необязательны. При snapshot физические поля прежнего плоского входа не используются.

| Раздел snapshot | Содержание и правило |
|---|---|
| `schemaVersion` | поддерживается только 1 |
| `periodKind`, `oreAmountMode` | GraphQL `BASE` + `KG_PER_T_HM` либо `PROJECT` + `FRACTION`; в JSON соответствуют base/kgPerTHm и project/fraction |
| `baseline` | собственная фактическая база: полный период, включая составы, газ, дутьё, производительность, расходы, кокс и флюсы; расходы ЖРМ всегда кг/т чугуна |
| `projectInputs` | только независимые проектные входы; отсутствует у базы; ЖРМ в долях, флюсы в кг/т; расход кокса, производительность, расход дутья, газ, шлак и S чугуна сюда не входят |
| `coefficients`, `limits` | собственные снимки коэффициентов с ключами/версией и диагностических границ; неизвестное значение = null, знаки коэффициентов сохраняются |
| `source`, `values`, `userComment` | происхождение, статусы по путям missing/measured/userInput/legacyUnknown/assumed и пользовательский текст; GraphQL enum для статусов — SCREAMING_SNAKE_CASE; assumed требует число и причину |

Каждый материал имеет `rowId`, имя, nullable расход и собственный `composition`. RowId уникален среди ЖРМ и флюсов одного периода; соответствующая строка базы и проекта сохраняет один rowId. Составы сохраняют Fe, FeO, Fe2O3, SiO2, Al2O3, CaO, MgO, MnO, TiO2, P, S, Zn, LossOnIgnition, H2O и Cr. `MoisturePct` отдельно от H2O. Составы — массовые %, газ — объёмные %, температура — °C, производительность — т/сут, давление PressureAti — ати. В GraphQL поле колошникового газа называется `topGas.co2`, а в JSON-снимке (`snapshotJson`) сериализатор сохраняет его как `topGas.cO2`; это одно свойство CO2. При переносе JSON в типизированный GraphQL-вход нужно учесть это написание и преобразовать enum в GraphQL-форму. Полные числа хранятся как `double?` без округления. Null означает отсутствие, ноль сохраняется нулём. NaN/Infinity и отрицательные физические величины отклоняются; проценты 0..100. Сумма полностью заполненных проектных долей должна равняться 1 с допуском 1e-6; save её не нормирует.

[CreateProjectVariant](operations/CreateProjectVariant.graphql) принимает `sourceVariantId` и `name`, возвращает созданный `CalcVariant!`. ID выдаёт БД, владелец берётся из JWT, `IsImport=false`, `ParentId` указывает непосредственный источник. Можно создавать проект от своего импортного оригинала, не изменяя оригинал. Из базы копируется frozen baseline, только расходы ЖРМ делятся на их положительную сумму. Из проекта копируются его inputs и унаследованная frozen baseline; повторной нормировки нет. Две ветки и их составы/коэффициенты независимы. Изменение источника и справочника не меняет сохранённую копию. Сервер не выполняет расчёт при сохранении/копировании.

Новый проект от импортной базы получает коэффициенты и диагностические границы `referenceDefaultSettings` (`reference-default-v1`). Измеренные данные и оригинал сохраняются. Ручная база и дальнейшие проекты наследуют собственные настройки источника; чтение, расчёт и сохранение не сбрасывают пользовательские значения.

[CreateManualBaseVariant](operations/CreateManualBaseVariant.graphql) принимает ID доступного импортного или ручного базового периода, его `revision` в `expectedSourceVersion` и имя копии. Можно передать полный отредактированный `snapshot` и рассчитанный для него `calculation`. Сервер сохраняет копию вместе с правками за одну операцию. При вызове с прежним набором аргументов значения берутся из источника. Владелец копии берётся из JWT, а печь, дата и `ParentId` указывают на данные непосредственного источника. Устаревшая версия источника возвращает `VERSION_CONFLICT`.

`updateCalcVariant` полного варианта требует полный snapshot; отсутствие snapshot даёт `VALIDATION_FAILED` и оставляет запись целой. У проекта нельзя менять frozen baseline, вид периода и серверные ссылки происхождения. `SaveTime` сохраняется. Ответ полного варианта содержит typed `snapshot` и read-only `snapshotJson` для точного экспорта, включая неизвестные разделы. Типизированное редактирование сохраняет прежние неизвестные поля, не показываемые GraphQL. Недоступные source/comparison IDs скрываются и в JSON-ответе. Краткие parent/children/component ссылки не содержат полного snapshot.

Полные записи видны в прежних списках. Старые физические ответы — nullable-проекция общих значений; проектные результаты до отдельного расчёта равны null. Полный состав читается из snapshot, поскольку `componentVariants` полного варианта пуст. Прежняя таблица преобразования в DLL ниже относится к legacy-вариантам без snapshot: передавать nullable-проекцию полного сценария прямо в DLL нельзя.

Миграция REF-02 сохраняет существующие строки, владельцев, связи и числа, добавляет nullable JSONB и делает прежние физические поля nullable. Исторические строки остаются без snapshot; существующие нулевые значения не переобозначаются измерениями. Default серы для новых SQL-записей снят, прежний GraphQL default без snapshot сохранён. Откат миграции отказывает при сохранённых полных снимках или физических NULL, чтобы не потерять JSON и не подменить отсутствие нулями. Подробнее — [отчёт REF-02](../tasks/REF-02/implementation.md).

### Версии, архив и сохранённый расчёт

Каждая новая запись имеет `revision=1`. Атомарное изменение ручного варианта или его компонентов увеличивает revision и сохраняет прежние метаданные, полный snapshot, legacy-компоненты и расчёт в истории. Delete сохраняет предыдущую версию, после чего сама запись удаляется. `variantHistory(variantId)` выдаёт архивные версии по возрастанию revision; обычный пользователь видит только своего сохранённого владельца, администратор — всех. Чужая/неизвестная история — `[]`. Публичных операций изменения истории нет.

`metadataJson` содержит прежние поля по именам колонок (VariantName, Revision, UserId, ParentId и др.), `snapshotJson` — прежний полный ввод, `componentsJson` — прежние legacy-составы. Сохранённый архив точен; в копии ответа скрываются недоступные ParentId, source/comparison IDs и соответствующие source/base revisions. Эти ссылки также скрываются во вложенном InputSnapshot.Source расчёта. Связанные чужие записи из истории не раскрываются. Хеш физического ввода не пересчитывается: метаданные происхождения в него не входят.

`source.sourceRevision` фиксирует версию непосредственного источника, `comparisonBaseRevision` — версию замороженной фактической базы. Эти поля назначает сервер вместе с IDs: child от child получает новую непосредственную sourceRevision и сохраняет прежнюю comparisonBaseRevision.

В `input.calculation` можно передать `{modelVersion,inputHash,resultJson}` — именно поля явного ответа CalculatePeriodPair, включая его каноническую серверную строку resultJson. Не собирайте этот JSON из GraphQL-объекта: написание enum и CO2 отличается от внутреннего JSON. Сервер проверяет версию модели, хеш текущего физического ввода и внутренний InputSnapshot/форму результата, не запускает расчёт при save. Несовпадение отвергается до записи. `calculation` сохраняется отдельно от input snapshot и возвращается полным вариантом/историей. Без нового расчёта изменение физических входов очищает старый результат; изменение исключённых из хеша метаданных сохраняет его. Сохранение результата не означает повторной предметной проверки формул.

### Публичные ошибки

| `extensions.code` | Значение |
|---|---|
| `VERSION_REQUIRED` | не передана версия существующего ручного варианта для update/delete |
| `VERSION_CONFLICT` | версия устарела, включая распознанный stale-запрос к собственному удалённому варианту |
| `VALIDATION_FAILED` | пустое имя, дубликаты компонентов, неверная дата или вход расчёта |
| `REFERENCE_NOT_FOUND` | отсутствующая печь либо отсутствующий/недоступный источник createProjectVariant (чужой/отсутствующий компонент — FORBIDDEN) |
| `REFERENCE_CONFLICT` | используемая запись, родитель с детьми, ожидаемый FK/PK-конфликт |
| `CALCULATION_FAILED` | исключение DLL или нечисловой результат шлакового расчёта |
| `INTERNAL_ERROR` | неожидаемая внутренняя ошибка; детали клиенту не раскрываются |

`FORBIDDEN` означает отказ в доступе. Вход, права и запрет изменения импортных оригиналов проверяются нынешними методами API. Коды `IMPORT_PROTECTED`, `FILE_ERROR`, `PRESET_NOT_SUPPORTED` оставлены для будущего импорта и наборов настроек. Защита импортов также действует через EF SaveChanges (IMP-01). Прямые SQL-команды предназначены для оператора и не являются публичным API. Отсутствующий объект по-прежнему даёт `null` при update/read-by-ID и `false` при delete. После отказа валидации данные не изменяются.

## Расчёт: InputDataModelInput (шлаковый режим)

Отличается от объекта данных для хранения. Поля верхнего уровня: `coke: InputDataCokeInput!`, `iron: InputDataIronInput!`, `slag: InputDataSlagInput!`, `components: [MaterialInput!]!`. Пример: [CalculateSlagMode.variables.json](examples/CalculateSlagMode.variables.json).

| Объект | Все поля (числа — `Float!`) |
|---|---|
| `coke` | `consumption`, `sulfur`, `ashAmount`, `ashCaOFraction`, `ashSiO2Fraction`, `ashAl2O3Fraction`, `ashMgOFraction` |
| `iron` | `si`, `s`, `mn`, `c`, `ti`, `cr`, `temp` |
| `slag` | `caO`, `siO2`, `tiO2`, `al2O3`, `mgO`; новое `s: Float! = 0` — фактическая сера в шлаке, % |
| каждый `components[]` (`MaterialInput`) | `sourcename: String!`, `consumption`, `fe`, `siO2`, `al2O3`, `caO`, `mgO`, `s`, `mnO`, `tiO2` |

Написание `sourcename` слитное и полностью в нижнем регистре. Во входных данных расчёта нет `componentId`, `bfId`, `userId` или `variantId`: можно считать без сохранения в БД. Список материалов должен быть непустым, все расходы — неотрицательными, сумма материалов — положительной и конечной. Отдельный нулевой расход допустим. Все числовые входы должны быть конечными, проценты — 0–100, `slag.siO2 > 0`, `iron.temp > -273.15 °C`. Последняя проверка ограничивает абсолютный ноль и не является моделью плавления: точная температура полного расплавления (ликвидус) по составу не задана.

### Преобразование сохранённого варианта в расчёт

Метода «рассчитать по ID» на сервере нет. После `calcVariantById` клиент формирует входные данные по таблице:

| Источник (`CalcVariant`) | Поле входных данных расчёта |
|---|---|
| `cokeConsumption` | `coke.consumption` |
| `cokeSContent` | `coke.sulfur` |
| `cokeAshAmount` | `coke.ashAmount` |
| `cokeAshCaOContent` | `coke.ashCaOFraction` |
| `cokeAshSiO2Content` | `coke.ashSiO2Fraction` |
| `cokeAshAl2O3Content` | `coke.ashAl2O3Fraction` |
| `cokeAshMgOContent` | `coke.ashMgOFraction` |
| `ciTemperature` | `iron.temp` |
| `ciSiContent`, `ciSContent`, `ciMnContent`, `ciCContent`, `ciTiContent`, `ciCrContent` | соответственно `iron.si`, `iron.s`, `iron.mn`, `iron.c`, `iron.ti`, `iron.cr` |
| `slagCaOContent`, `slagSiO2Content`, `slagTiO2Content`, `slagAl2O3Content`, `slagMgOContent` | соответственно `slag.caO`, `slag.siO2`, `slag.tiO2`, `slag.al2O3`, `slag.mgO` |
| `slagSContent` | `slag.s` |
| `componentVariants[].componentName` | `components[].sourcename` |
| `componentVariants[].consumption` | `components[].consumption` |
| `componentVariants[].feContent`, `siO2Content`, `al2O3Content`, `caOContent`, `mgOContent`, `sContent`, `mnOContent`, `tiO2Content` | соответственно `components[].fe`, `siO2`, `al2O3`, `caO`, `mgO`, `s`, `mnO`, `tiO2` |

Использовать состав из `componentVariants`, если нужен повтор сохранённого расчёта; актуальный справочник мог быть отредактирован. Чтобы сохранить входные данные расчёта, дополнительно нужны ID печи и компонентов, дата, имя и `isImport`: в расчётном объекте этих полей нет.

### OutputSlagMode

Все скалярные результаты — `Float!`:

| Поля | Назначение / источник в адаптере |
|---|---|
| `slagBasicity1` | CaO / SiO2 из `BaseOsnovnost1` |
| `slagBasicity2` | (CaO + MgO) / SiO2 |
| `slagBasicity3` | (CaO + MgO) / (SiO2 + Al2O3) |
| `slagBasicityKulikov` | основность по Куликову из SlagSolver |
| `slagOut`, `balSlagMass` | оба из `MassOfOxSlagSum` UBF |
| `caOBalSlagMass` | выход по балансу CaO из `UdWeight` |
| `materialCons` | расход рудных материалов из `RashodRudMat` |
| `totalMat` | сумма входных `consumption` |
| `viscosity1400`, `viscosity1450`, `viscosity1500`, `viscosity1550` | вязкость при указанной температуре |
| `temp7Puaz`, `slagTemperature25Puaz` | температуры при вязкости 7 и 25 пуаз |
| `gradient725`, `gradient14001500` | градиенты из SlagSolver |
| `slagTemperature` | из `UBF_Functions.GetSlagTemparature` для входного чугуна |
| `currSlagViscosity` | вязкость при вычисленной температуре шлака |
| `totalSInOre` | масса серы, вносимой в печь, кг/т чугуна, из `GetTotalRuda_S` |
| `sActivity`, `sDistribution` | активность и фактический коэффициент распределения серы из UBF; для коэффициента теперь передаётся `slag.s` |
| `sContentInCastIron` | входное содержание S чугуна |
| `castIronTemp` | входное `iron.temp`, отдельное от вычисляемой `slagTemperature` |

`materialParts: [[KeyValuePairOfStringAndDouble!]!]!` — список словарей по одному материалу; выбирать `materialParts { key value }`, где `key` — имя материала, `value` — доля расхода. Форма JSON:

```json
{"materialParts":[[{"key":"Материал A","value":0.6}],[{"key":"Материал B","value":0.4}]]}
```

Имена разных материалов могут совпадать. Чтобы объединить список в один словарь, сначала нужно решить, суммировать ли доли одинаковых имён.

## Справочник входных компонентов аглошихты

`agloChargeComponents` возвращает общий для вошедших пользователей список
`AgloChargeComponentOutput`. `addAgloChargeComponent`, `updateAgloChargeComponent`
и `deleteAgloChargeComponent` доступны только администратору. Обновление
отсутствующей позиции возвращает `null`, удаление — `false`.

`AgloChargeComponentInput` содержит `name` и обязательные числовые поля
`wet`, `pmpp`, `fe`, `feO`, `caO`, `siO2`, `al2O3`, `mgO`, `tiO2`, `s`, `p`,
`cr`, `zn`, `mnO`. Все числа — конечные проценты от 0 до 100, без нормировки
суммы; хранятся с точностью `double`. В ответе дополнительно есть `id`.
Масса и владелец в справочнике не задаются.

Выбор позиции копирует название и состав в `chargeComponents` расчёта.
Дальнейшее изменение или удаление позиции справочника не меняет сохранённый
расчёт. Справочник итоговых материалов и `saveAglomMaterial` остаются отдельными.
Четыре исполняемых документа и примеры переменных лежат в `operations/`
и `examples/`; нули в примерах состава — заполнители для самостоятельного ввода.
Начальное заполнение описано в [настройке запуска](../docs/configuration.md#начальный-справочник-компонентов-аглошихты).

## Расчёт: CalculateAglomInput (агломерат)

Пример: [CalculateAglom.variables.json](examples/CalculateAglom.variables.json). Числа во вложенных объектах — `Float!`.

| Объект / поле | Поля и назначение |
|---|---|
| `userId: Int` | устаревшее необязательное поле, игнорируется; владельца задаёт JWT |
| `createPreset: Boolean! = false` | устаревшее поле; `true` даёт `PRESET_NOT_SUPPORTED`, сохранять отдельной командой |
| `compositionOfCokeAsh: CompositionOfCokeAshInput!` | `fe`, `caO`, `siO2`, `al2O3`, `mgO`, `p` — состав золы |
| `compositionOfCoke: CompositionOfCokeInput!` | `consumption`, `percentAsh`, `percentSulfur`, `percentVolatiles` — расход и показатели коксика |
| `fluxAdditions: FluxAdditionsInput!` | обязательные `limestone` и `dolomite` типа `FluxCompositionInput!`; у каждого `caO`, `siO2`, `al2O3`, `mgO` |
| `chargeComponents: [ChargeComponentInput!]!` | каждый компонент: `name: String!`, `weight`, `wet`, `pmpp`, `fe`, `feO`, `caO`, `siO2`, `mgO`, `al2O3`, `tiO2`, `s`, `p`, `cr`, `zn`, `mnO` |
| `aglomParameters: AglomParametersInput!` | `basicity`, `feOinAgl`, `fluxType: FluxType!` |

`wet` и `pmpp` передаются напрямую как показатели влажности и потерь при прокаливании; адаптер их не преобразует. При необходимости уточнения трактовки обращаться к описанию готовой библиотеки. `FluxType` в SDL имеет ровно два значения: `LIMESTONE`, `DOLOMITE`. В variables JSON enum передаётся строкой; в inline GraphQL — без кавычек. Оба состава флюсов обязательны независимо от выбранного типа.

Входной объект агломерата использует `name/weight`, шлакового расчёта — `sourcename/consumption`, а хранилище — `componentName/*Content`. Нельзя передать один объект данных вместо другого только переименованием верхнего объекта.

### AglomCalculationResult и AglomComponentResult

Результат: `message: String!`, `components: [AglomComponentResult!]!`, `calculationReceipt: String!` и полные верхнеуровневые итоги DLL. У несохранённого результата нет `id`; настоящий ID возвращает `saveAglomCalculation`. Сообщение успешного адаптера: «Расчёт выполнен». Каждая отчётная строка содержит:

| Поля | Назначение |
|---|---|
| `componentName: String!` | название строки отчёта |
| `reportComponentOfCharge` | отчётный показатель компонента шихты |
| `reportFe`, `reportS`, `reportP`, `reportFeO`, `reportFe2O3`, `reportCaO`, `reportSiO2`, `reportAl2O3`, `reportMgO`, `reportMnO`, `reportTiO2`, `reportZn` | отчётные значения соответствующих элементов/оксидов |
| `reportPMPP` | отчётный показатель ПМПП |
| `reportCaO_SiO2` | отчётный показатель CaO/SiO2 (с подчёркиванием в имени) |
| `reportOxideSum` | отчётная сумма оксидов |

Все `report*` — `Float!`. Адаптер только копирует результаты DLL; не следует трактовать каждую промежуточную строку как нормированный процент конечного продукта. В проверенном примере библиотека вернула строки «Шихта», «Известняк», «Доломит», «Коксик», «Зола коксика», «Итог». Это наблюдение конкретного примера, а не жёстко заданный сервером список.

### Сохранение и история агломерата

`calculateAglom` не записывает данные. Результат содержит `totalCharge`, `totalFe`, `totalS`, `totalP`, `totalFeO`, `totalFe2O3`, `totalCaO`, `totalSiO2`, `totalAl2O3`, `totalMgO`, `totalMnO`, `totalTiO2`, `totalZn`, `totalPMPP`, `caOSiO2`, `totalOxides`, а также все строки `components`. Значения копируются из DLL без нормировки и дополнительного округления.

`calculationReceipt` — подписанное сервером подтверждение пары полного ввода и результата, привязанное к текущему пользователю. Клиент хранит его вместе с результатом и передаёт в `saveAglomCalculation(name,input,calculationReceipt,parentId?)`. Сервер проверяет подпись и совпадение каждого расчётного параметра, затем сохраняет результат из подтверждения без повторного вызова DLL. Изменение ввода требует нового расчёта. Подтверждение работает после перезапуска с прежним `JWT_SIGNING_KEY`; смена ключа требует нового расчёта либо повторного чтения сохранённой записи. Оно не заменяет JWT входа.

В отдельной БД `Aglo` создаётся запись с `id`, `userId`, `name`, `parentId`, `createdAt` UTC и JSONB-снимками ввода и результата с точностью double. Пустое имя запрещено; одинаковые названия разрешены. `userId`, ID и время назначает сервер. `aglomCalculations(page=1,pageSize=20)` возвращает metadata и `totalCount`, без снимков; размер страницы 1–100, порядок `createdAt DESC,id DESC`. `aglomCalculationById(calculationId)` возвращает полный `input` и `result`, включая новое подтверждение для читателя. Обычный пользователь видит свои записи, администратор — всех владельцев; чужой/неизвестный ID при чтении даёт `null`.

`parentId` задаётся только при сохранении новой строки. У корня он пуст; у дочерней версии указывает непосредственно открытую исходную запись. Создавать детей можно только от собственных записей обеим ролям. Неизвестный родитель даёт `REFERENCE_NOT_FOUND`, чужой — `FORBIDDEN`. `aglomCalculationHistory(calculationId)` возвращает всё связное дерево от корня, включая соседние ветви, плоским списком metadata без JSON; чужой/неизвестный ID даёт пустой список. `renameAglomCalculation(calculationId,name)` меняет только имя. `deleteAglomCalculation(calculationId)` удаляет только лист; родитель с детьми даёт `REFERENCE_CONFLICT`. Неизменность снимков, владельца, времени и родительской связи защищена также в БД. Материалы шлакового справочника хранятся отдельно.

### Итоговый химсостав агломерата

`saveAglomMaterial(input,calculationReceipt,name?)` возвращает `ComponentGuide` с новым `componentId` и владельцем из текущего JWT. Подтверждение проверяется так же, как при сохранении полного расчёта; результат повторно не вычисляется. История Aglo не создаётся. Состав сохраняется независимо в `SlagMode.ComponentsGuide`, без обязательной ссылки на исходную версию.

| Поле справочника (float) | Поле единственной строки `componentName = "Итог"` (double) |
|---|---|
| `feContent` | `reportFe` |
| `siO2Content` | `reportSiO2` |
| `al2O3Content` | `reportAl2O3` |
| `caOContent` | `reportCaO` |
| `mgOContent` | `reportMgO` |
| `sContent` | `reportS` |
| `mnOContent` | `reportMnO` |
| `tiO2Content` | `reportTiO2` |

Все значения должны быть конечными и оставаться конечными после преобразования double → float. Дополнительное округление, нормировка и подстановка верхнеуровневых `Total*` не выполняются. Отсутствие или повтор строки «Итог» отклоняется до записи.

Имя задаёт пользователь. При `name=null`, `""` или только пробелах используется `Агломерат dd.MM.yyyy HH:mm` в часовом поясе Asia/Yekaterinburg на момент сохранения. `MM` — месяц, `mm` — минуты; одинаковые имена разрешены. Доступ и обычное изменение/удаление выполняются существующими методами справочника. Используемый материал защищён Restrict, а сохранённые шлаковые варианты содержат независимую копию состава.

## Вход и права

Все бизнес-методы, кроме `login`, требуют токен доступа в `Authorization: Bearer ...`. HTTP доступен также в Production: `http://localhost:5000/graphql`. Редактор запросов, GET, SDL и introspection открыты; доступ к бизнес-полям проверяется отдельно, включая смешанный документ с `login`.

`LoginInput` содержит необязательные `email`, `password`, `refreshToken` со значением по умолчанию `null`: нужно выбрать email+пароль либо только токен обновления. `LoginPayload` возвращает `accessToken`, `accessExpiresAt`, `refreshToken`, `refreshExpiresAt`, `user` (`userId`, `userName?`, `userEmail`, `admin`). Пароль и хеш в ответ не входят. Правила `Logout` и `ChangePassword` описаны в [инструкции входа](../docs/authentication.md).

`CalcVariant` и `CalcVariantRef` имеют `userId: Int!`. Владельца назначает сервер и сохраняет при изменении администратором. `CalcVariantInput.userId: Int! = 0` можно опустить; `ComponentGuideInput.userId: Int!` остаётся обязательным. Оба значения игнорируются сервером. Чужие `parentId`, `parent`, `children` скрываются; ссылка `componentGuide` на недоступный справочник равна `null`.

Дополнительные коды ошибок: `AUTH_NOT_AUTHENTICATED`, `INVALID_CREDENTIALS`, `LOGIN_RATE_LIMITED`, `FORBIDDEN`, `IMPORTED_DATA_READ_ONLY`, `IMPORTED_DATA_DELETE_FORBIDDEN`. Менять печи может только администратор. Отсутствующая ссылка на печь даёт `REFERENCE_NOT_FOUND`; недоступный или отсутствующий `componentId` при сохранении состава — `FORBIDDEN`. Обычные операции создания и изменения не принимают `isImport=true`. Уже сохранённый импорт нельзя изменять или удалять ни одной роли.

## Страницы вариантов и каталоги (API-01 / DTO-01)

`calcVariants(page: 1, pageSize: 20, isImport: null, dateFrom: null,
dateTo: null, bfId: null, userId: null)` возвращает объект
`{items,totalCount,page,pageSize}`. `items` содержит только `variantId`, `revision`,
`userId`, `bfId`, `calcDate`, `saveTime`, `variantName`, `isImport`, `parentId`.
Для полного снимка, расчёта и состава используйте `calcVariantById`.

Сначала применяется доступ владельца, затем все заданные фильтры, подсчёт и
страница. Чужой `userId` для обычного пользователя возвращает пустую страницу
с нулевым счётчиком. Администратор может выбирать любого владельца.
ID — целые числа: отрицательные и 0 допустимы. Сортировка: `calcDate DESC`, затем
`variantId DESC`. `page` начинается с 1, `pageSize` по умолчанию 20, допустимо
1…100. Неверные значения дают `VALIDATION_FAILED`; страница после конца пуста
и сохраняет правильный `totalCount`.

Период UTC: `dateFrom` включительно, `dateTo` исключительно; можно задать одну
границу. При двух границах `dateFrom < dateTo`. Для месяца передавайте начало
месяца и начало следующего месяца в UTC. Интерфейс отвечает за преобразование
включительной конечной даты в исключительную границу.

У каталогов удалены обратные поля `blastFurnaces.calcVariants` и
`componentGuides.componentVariants`: они обходили ограничение списка страницами.
Вместо них используйте `calcVariants(bfId: ..., page: ..., pageSize: ...)` и
открывайте нужные записи через `calcVariantById`. `parent`/`children` полного
варианта остаются краткими связями происхождения одной открытой записи,
без рекурсивного обхода и без раскрытия чужих вариантов.

`GET /api/imports/specification` с JWT возвращает версионированную карту исходной
Excel-книги: листы, заголовки, строки/единицы, соответствие полей, стабильные RowID,
параметры и ограничения. Это только постоянная metadata, без загрузки или
серверного предпросмотра файла. Сам импорт выполняется `POST /api/imports`.

### Ограничение фазовой проверки и числовая валидация BUG-08

04.11.2026 пользователь подтвердил расчёт по принятому эталону LavrovProject. `calculatePeriodPair` возвращает `REFERENCE_PHASE_CHECK_UNAVAILABLE`: отдельной liquidus/solidus-проверки в этой модели нет. T25 остаётся условным вязкостным показателем; расчёт при рабочей температуре ниже T25 сам по себе не запрещается. Полученный числовой результат не подтверждает жидкое состояние. К готовому агломерату критерий жидкого металла не применяется.

В Aglom, прежнем шлаковом DLL-пути и reference-адаптере сумма исходных расходов должна быть конечной и положительной. Отдельный нулевой расход допустим. В частности, два конечных числа могут переполнить сумму; такой ввод отклоняется как `VALIDATION_FAILED` до вычислений Core. Результаты всех расчётов проверяются на конечность независимо от выбранных клиентом полей. Автоматическая нормировка составов и дополнительные температурные пороги не вводятся.
