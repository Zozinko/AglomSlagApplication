#!/usr/bin/env python3
"""Prepare import examples from the published fixture and seed files.

No credentials, network downloads or database connections are used. All generated
files are built in a temporary directory before copying into examples/import/.
"""
from __future__ import annotations

import argparse
import copy
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "examples" / "import"
PERIODS = ("2008-01", "2025-11", "2026-06")

CONVERTER = r'''
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using ReportImport;
using SlagModeSolver;
using SlagModeSolver.DTOs.Periods;

var json = new JsonSerializerOptions(JsonSerializerDefaults.Web)
{
    WriteIndented = true,
    Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
};
foreach (var period in args.Skip(2))
{
    var parts = period.Split('-');
    using var workbook = File.OpenRead(args[0]);
    var report = MonthlyExcelReportReader.Read(workbook, Path.GetFileName(args[0]),
        int.Parse(parts[0]), int.Parse(parts[1]), new ImportOptions(true));
    if (report.HasBlockingIssues || report.Corrections is not null)
        throw new InvalidDataException("The source cannot produce an uncorrected complete monthly report.");
    File.WriteAllText(Path.Combine(args[1], "monthly-json", $"monthly-{period}.json"),
        MonthlyReportJson.Serialize(report) + Environment.NewLine);

    // This is a separate, explicitly configured calculation input. The monthly
    // import itself must retain its empty coefficients and diagnostic limits.
    var defaults = ReferencePeriodCalculator.ReferenceDefaultSettings();
    var input = new ScenarioSnapshotV1
    {
        PeriodKind = PeriodKind.Base,
        OreAmountMode = OreAmountMode.KgPerTHm,
        Baseline = report.BasePeriod,
        Coefficients = defaults.Coefficients,
        Limits = defaults.Limits,
        Source = new SnapshotSourceV1
        {
            Kind = "manual", Period = report.Period, DatePrecision = report.DatePrecision,
            FileName = report.SourceWorkbook, FileSha256 = report.WorkbookSha256,
            Description = "Explicit referenceDefaultSettings; screenings proxy is documented in the monthly source."
        }
    };
    foreach (var field in report.CellSources.Where(field => field.Origin == "assumption"))
    {
        object current = report.BasePeriod;
        var path = field.Field;
        if (field.RowId is { } rowId)
        {
            current = report.BasePeriod.IronOreMaterials.Concat(report.BasePeriod.Fluxes).Single(row => row.RowId == rowId);
            path = path[(path.IndexOf(']') + 2)..];
        }
        foreach (var part in path.Split('.'))
            current = current.GetType().GetProperty(part)?.GetValue(current)
                ?? throw new InvalidDataException("An assumed report field has no value.");
        input.Values.Add(new ValueProvenanceV1
        {
            Path = "baseline." + field.Field, Origin = ValueOrigin.Assumed, Value = (double)current,
            Reason = field.RuleId ?? string.Join("; ", field.Cells.Select(cell => $"{cell.Sheet}!{cell.Address}"))
        });
    }
    var companion = new JsonObject
    {
        ["input"] = JsonSerializer.SerializeToNode(input, json)
    };
    File.WriteAllText(Path.Combine(args[1], "calculation-inputs", $"monthly-{period}.variables.json"),
        companion.ToJsonString(json) + Environment.NewLine);
}
'''

README = r'''# Готовые примеры импорта

Папка содержит готовые примеры из ранее опубликованных контрольной книги
и полного исходного снимка проекта. Они доступны после обычного `git clone`.
Новые частные источники и реальные пользовательские данные сюда не добавляйте;
для них зарезервирован исключённый из Git путь `examples/import/private/`.

| Файл | Куда загружать | Что ожидать на чистом стенде |
|---|---|---|
| `monthly-xlsx/monthly-control.xlsx` | «Импорт месячных отчётов», Excel | Выбрать только 2008-01, 2025-11, 2026-06; три импортных базы |
| `monthly-json/monthly-2008-01.json` | «Импорт месячных отчётов», JSON `aglocharge.monthly.v1` | Одна импортная база за 2008-01 |
| `monthly-json/monthly-2025-11.json` | Тот же месячный JSON | Одна импортная база за 2025-11 |
| `monthly-json/monthly-2026-06.json` | Тот же месячный JSON | Одна импортная база за 2026-06 |
| `scenario-set/baseline-and-project.json` | «Восстановить JSON», `aglom-scenario-set` v1; API `POST /api/scenarios/import` | Две пары: одна база; ещё одна база и связанный проект, всего три новые записи |
| `calculation-inputs/monthly-*.variables.json` | Переменные GraphQL для `calculatePeriodPair` | Готовый отдельный ввод расчёта, не файл месячного импорта |
| `calculation-inputs/portable-{baseline,project}.variables.json` | Переменные той же GraphQL-команды | Готовый ввод расчёта базы или проекта из переносимого файла |

Два вида импортируемых JSON не взаимозаменяемы. `calculation-inputs` —
третий, вспомогательный формат для явного расчёта, его нельзя загружать
командой импорта. Файлы результатов не вложены: `calculation: null`.

## Показ месячного импорта

1. Запустите приложение обычным способом, войдите обычным пользователем.
   Выберите существующую печь. Владелец определяется текущим входом;
   чужие ID, пароли и токены в файлах не нужны.
2. Откройте импорт месячных отчётов и выберите книгу. В ней оставлены
   только три проверенных исторических периода: 2008-01 (E), 2025-11 (HK),
   2026-06 (HR). Текущие колонки C/D не импортируются.
3. Явно разрешите условный состав агломерационного отсева
   (`useAgglomerateScreeningsProxy=true`). В исходной книге нет его анализа;
   действующий конвертер вычисляет proxy как средневзвешенный состав
   использованных агломератов. Это допущение, а не измерение. Оно отмечено
   в происхождении и предупреждении `AgglomerateScreeningsProxy`.
   Без согласия сохранение блокируется. Не снимайте предупреждение вручную.
4. Проверьте выбранные периоды и предупреждения, подтвердите. На чистом
   стенде появятся три защищённые импортные базы. Исходники сохраняются.
5. Повторите тот же импорт: добавленных записей — 0, пропущенных — 3.
   Затем загрузите каждый месячный JSON с тем же явным разрешением proxy:
   это те же данные; для того же владельца и печи новых баз не появится.
   Каждый JSON содержит один период, исходное происхождение и допущение,
   без audit `Corrections`; отдельные исправления для этих примеров не нужны.
6. Импорт изменённых исходных данных для уже сохранённого периода должен
   вернуть конфликт и сохранить прежнюю базу. Для показа используйте
   `POST /api/imports` с тем же оригиналом, периодом и multipart-полем
   `corrections`: JSON-массив `{period,field,rowId?,value,reason}`.
   Например, поле `ProductivityTDay`, без `rowId`, новое согласованное
   числовое `value` и явная причина «Проверка конфликта, не измерение».
   Сначала сохраните такой массив отдельным локальным файлом; затем:

   ```bash
   curl "$API_URL/api/imports" -H "Authorization: Bearer $TOKEN" \
     -F "file=@examples/import/monthly-json/monthly-2008-01.json" \
     -F "bfId=$BF_ID" -F 'periods=["2008-01"]' \
     -F 'useAgglomerateScreeningsProxy=true' \
     -F "corrections=</закрытый/путь/corrections.json"
   ```

   `API_URL`, `TOKEN` и `BF_ID` задайте для выбранного стенда и входа;
   не сохраняйте токен в файл. Ожидается HTTP 409 / `IMPORT_MONTH_CONFLICT`,
   без новых записей и перезаписи исходника. Готовой кнопки ввода правок
   в браузере пока нет. Не вкладывайте `Corrections` в исходный JSON.

Месячный импорт не подставляет настройки расчёта: `coefficients` и `limits`
сохранённого снимка пустые. Для расчёта явно получите
`referenceDefaultSettings` и примените только его `coefficients`/`limits`
к отдельному полному входу `calculatePeriodPair`; измерения и анализы не
меняйте. В `calculation-inputs` подготовлены такие отдельные переменные
из тех же месячных отчётов и текущего `ReferenceDefaultSettings()`.
Все условные поля отсева сохранены в `values` с `origin: ASSUMED`,
значением и явной причиной из исходного отчёта.
В GraphQL IDE используйте авторизацию текущего пользователя и запрос:

```graphql
mutation Calculate($input: ScenarioSnapshotV1Input!) {
  calculatePeriodPair(input: $input) {
    base { finalSlag { eta1450 slagTemperature } }
    project { finalSlag { eta1450 slagTemperature } }
  }
}
```

Вставьте содержимое соответствующего `.variables.json` в поле переменных.
Результат относится к явному расчётному входу, не изменяет защищённый
импортный оригинал и не выдаёт допущения за измерения.

## Показ переносимых сценариев

Войдите и выберите существующую печь на целевом стенде. Восстановите
`scenario-set/baseline-and-project.json`. Файл содержит самостоятельную
базу и проект вместе с его собственной базой. Проект задаёт те же режимные
входы, что база: количества ЖРМ переведены в доли от их исходной суммы;
предсказываемые расход кокса, расход дутья и сера чугуна не копируются
в проектный ввод. Химические составы, коэффициенты и границы взяты из
полного локального исходного снимка без придуманных измерений.

Команда API принимает `{ "bfId": <выбранная существующая печь>,
"document": <содержимое файла> }`. Встроенная команда выбирает печь отдельно.
При восстановлении сервер назначает новые ID, владельца и связи; исходные
ID и привязки к чужому справочнику в файле отсутствуют. `calculation: null`
означает, что результат нужно получить отдельной командой расчёта.
Для немедленного расчёта в GraphQL IDE используйте запрос `Calculate`
выше: для любой из двух восстановленных баз вставьте готовые переменные
`calculation-inputs/portable-baseline.variables.json`, для проектной записи —
`calculation-inputs/portable-project.variables.json`. Они содержат тот же
физический ввод и настройки, с готовыми GraphQL enum `BASE`/`PROJECT`,
`KG_PER_T_HM`/`FRACTION` и полем `topGas.co2`; ручное преобразование не нужно.
Идентификаторы и происхождение не входят в физический `inputHash`.
Для сохранения результата в конкретной записи используйте её актуальный
полный typed input. Для показа расчёта готовые переменные достаточны.
Проектная запись поддерживается сервером, даже если конкретный экран
пока её не показывает.

Повторное восстановление переносимого файла намеренно создаёт ещё три
новые записи с новыми ID; это не месячная дедупликация. Источники и ранее
восстановленные записи не перезаписываются.

## Обычный пользователь и администратор

Повторите показ под обоими входами. Каждый вход создаёт записи текущего
владельца. Обычный пользователь работает со своими; администратор может
просматривать записи других владельцев, но новый импорт всё равно
принадлежит администратору. Для месячного повтора используйте того же
владельца и печь; смена владельца или печи — другой набор импортов.
Не записывайте учётные данные в эту папку или команды общего журнала.

## Повторная подготовка

Готовые файлы уже входят в репозиторий: отдельная подготовка для показа
не нужна. Для обновления примеров из тех же опубликованных источников
используйте Python 3 и .NET SDK из `global.json`:

```bash
python3 scripts/prepare-import-examples.py
```

Если `dotnet` не в PATH, передайте `--dotnet /путь/к/dotnet`.
Скрипт читает только `tests/fixtures/ref03/monthly-control.xlsx` и
`Soft/DBStructure/SeedData/SlagMode/V1/historical-base-input.json`.
Он ничего не скачивает, не читает `.env`, не подключается к API или БД.
NuGet restore использует только пустой локальный источник; сетевые пакеты
здесь не нужны. Существующие неизвестные файлы в папке не удаляются.
Новые расчётные результаты для демонстрации получайте на выбранном стенде;
не включайте в Git реальные пользовательские данные, токены и пароли.
'''


def run_quiet(command: list[str], *, cwd: Path, dotnet_home: Path) -> None:
    dotnet_home.mkdir(parents=True, exist_ok=True)
    environment = dict(os.environ, DOTNET_CLI_HOME=str(dotnet_home),
                       TMPDIR=str(dotnet_home), XDG_RUNTIME_DIR=str(dotnet_home),
                       NUGET_PACKAGES=str(dotnet_home / "packages"), DOTNET_NOLOGO="1",
                       DOTNET_SKIP_FIRST_TIME_EXPERIENCE="1")
    completed = subprocess.run(command, cwd=cwd, env=environment, capture_output=True, text=True)
    if completed.returncode:
        raise RuntimeError(f"Local converter step {Path(command[1]).name} failed (exit {completed.returncode}); output hidden to protect source data.")


def safe_target(path: Path) -> None:
    relative = path.relative_to(ROOT).as_posix()
    if path.is_symlink() or any(parent.is_symlink() for parent in path.parents if parent != ROOT):
        raise RuntimeError(f"Refusing a symlink target: {relative}")


def clean_snapshot(snapshot: dict) -> dict:
    snapshot = copy.deepcopy(snapshot)
    # Source identity and foreign catalogue bindings do not belong to a portable sample.
    snapshot["source"] = {"kind": "manual", "description": "Local full baseline; portable example"}
    for section in (snapshot["baseline"], snapshot.get("projectInputs")):
        if section:
            for row in section["ironOreMaterials"] + section["fluxes"]:
                row["componentGuideId"] = None
    return snapshot


def graphql_input(snapshot: dict) -> dict:
    """Convert storage JSON naming/enums into the exact GraphQL input contract."""
    result = copy.deepcopy(snapshot)

    def clean(node):
        if isinstance(node, list):
            for value in node:
                clean(value)
        elif isinstance(node, dict):
            if "cO2" in node:
                node["co2"] = node.pop("cO2")
            for value in node.values():
                clean(value)

    clean(result)
    result["periodKind"] = result["periodKind"].upper()
    result["oreAmountMode"] = "FRACTION" if result["oreAmountMode"] == "fraction" else "KG_PER_T_HM"
    for item in result["values"]:
        item["origin"] = {"userInput": "USER_INPUT", "legacyUnknown": "LEGACY_UNKNOWN"}.get(
            item["origin"], item["origin"].upper())
    return result


def write_variables(path: Path, snapshot: dict) -> None:
    path.write_text(json.dumps({"input": graphql_input(snapshot)}, ensure_ascii=False,
                               indent=2, allow_nan=False) + "\n", encoding="utf-8")


def prepare_scenarios(source: Path, destination: Path) -> None:
    baseline = clean_snapshot(json.loads(source.read_text(encoding="utf-8-sig")))
    if baseline.get("schemaVersion") != 1 or baseline.get("projectInputs") is not None:
        raise RuntimeError("The local source must be a full base snapshot v1.")
    baseline["periodKind"] = "base"
    baseline["oreAmountMode"] = "kgPerTHm"
    project = copy.deepcopy(baseline)
    project["periodKind"] = "project"
    project["oreAmountMode"] = "fraction"
    b = baseline["baseline"]
    total = sum(row["amount"] for row in b["ironOreMaterials"])
    if total <= 0:
        raise RuntimeError("The local baseline needs a positive ore total.")
    inputs = {key: copy.deepcopy(b[key]) for key in
              ("dustKgPerTHm", "hotMetalTemperatureC", "blast", "hotMetal", "coke", "ironOreMaterials", "fluxes")}
    for section, output in (("blast", "flowM3Min"), ("hotMetal", "s"), ("coke", "rateKgPerTHm")):
        inputs[section].pop(output, None)
    for row in inputs["ironOreMaterials"]:
        row["amount"] /= total
    project["projectInputs"] = inputs
    write_variables(destination.parent.parent / "calculation-inputs/portable-baseline.variables.json", baseline)
    write_variables(destination.parent.parent / "calculation-inputs/portable-project.variables.json", project)
    pairs = []
    for name, snapshot in (("Локальный пример — база", baseline),
                           ("Локальный пример — проект без изменения режима", project)):
        pairs.append({"variant": {"variantName": name, "calcDate": "2026-11-08T00:00:00Z",
                                  "snapshotJson": json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")),
                                  "calculation": None}})
    destination.write_text(json.dumps({"format": "aglom-scenario-set", "version": 1, "pairs": pairs},
                                     ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dotnet", default=shutil.which("dotnet"))
    args = parser.parse_args()
    args.workbook = ROOT / "tests/fixtures/ref03/monthly-control.xlsx"
    args.snapshot = ROOT / "Soft/DBStructure/SeedData/SlagMode/V1/historical-base-input.json"
    if not args.workbook.is_file() or not args.snapshot.is_file():
        raise RuntimeError("Published local sources are missing. Nothing was downloaded.")
    if not args.dotnet:
        raise RuntimeError(".NET SDK is required; supply --dotnet or add dotnet to PATH.")
    names = ["README.md", "monthly-xlsx/monthly-control.xlsx", "scenario-set/baseline-and-project.json"]
    names += [f"monthly-json/monthly-{period}.json" for period in PERIODS]
    names += [f"calculation-inputs/monthly-{period}.variables.json" for period in PERIODS]
    names += ["calculation-inputs/portable-baseline.variables.json", "calculation-inputs/portable-project.variables.json"]
    for name in names:
        safe_target(DESTINATION / name)
    if args.workbook.resolve() == (DESTINATION / names[1]).resolve():
        raise RuntimeError("The source workbook must be outside its generated destination.")
    DESTINATION.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="import-examples-") as folder:
        staging = Path(folder)
        for name in names:
            (staging / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(args.workbook, staging / names[1])
        prepare_scenarios(args.snapshot, staging / names[2])
        (staging / "README.md").write_text(README, encoding="utf-8")
        builder = staging / "builder"
        builder.mkdir()
        (builder / "empty-feed").mkdir()
        reference = escape(str(ROOT / "Soft/ReportImport/ReportImport.csproj"), {'"': '&quot;'})
        (builder / "Builder.csproj").write_text(
            '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType>'
            '<TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings>'
            '<Nullable>enable</Nullable></PropertyGroup><ItemGroup>'
            f'<ProjectReference Include="{reference}" /></ItemGroup></Project>', encoding="utf-8")
        (builder / "Program.cs").write_text(CONVERTER, encoding="utf-8")
        output_flags = [f"-p:ArtifactsPath={builder / 'artifacts'}", "-p:UseArtifactsOutput=true"]
        run_quiet([args.dotnet, "restore", str(builder / "Builder.csproj"), *output_flags,
                   "--source", str(builder / "empty-feed"), "-p:NuGetAudit=false"], cwd=ROOT, dotnet_home=builder / "dotnet-home")
        run_quiet([args.dotnet, "build", str(builder / "Builder.csproj"), *output_flags, "--no-restore", "--nologo", "-m:1", "-nr:false", "-p:UseSharedCompilation=false"], cwd=ROOT, dotnet_home=builder / "dotnet-home")
        run_quiet([args.dotnet, str(builder / "artifacts/bin/Builder/debug/Builder.dll"),
                   str(staging / names[1]), str(staging), *PERIODS], cwd=ROOT, dotnet_home=builder / "dotnet-home")
        for period in PERIODS:
            companion = staging / f"calculation-inputs/monthly-{period}.variables.json"
            write_variables(companion, json.loads(companion.read_text(encoding="utf-8"))["input"])
        for name in names:
            target = DESTINATION / name
            safe_target(target)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(staging / name, target)
    print(f"Prepared {len(names)} example files in examples/import/; no payload printed.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
    except (OSError, ValueError, KeyError, TypeError):
        # Source parsing/build errors can carry payload: deliberately keep them local.
        print("Preparation failed; verify source files and .NET SDK. No data printed.",
              file=sys.stderr)
        raise SystemExit(1)
