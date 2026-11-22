using System.Globalization;
using System.Text.Json;
using SlagModeSolver.DTOs.Periods;

namespace ReportImport;

/// <summary>Bounded physical edits against the fixed report map, never arbitrary DTO paths.</summary>
public static class ImportCorrections
{
    public const int MaxCount = 4096;
    public const int MaxReasonLength = 1000;
    private static readonly JsonSerializerOptions RequestOptions = new(JsonSerializerDefaults.Web)
    { PropertyNameCaseInsensitive = false };

    public static IReadOnlyList<ImportCorrection> ParseRequest(string json)
    {
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 });
        if (document.RootElement.ValueKind != JsonValueKind.Array || document.RootElement.GetArrayLength() > MaxCount)
            throw new InvalidDataException("CorrectionsInvalid: ожидается массив corrections (не более 4096 исправлений).");
        foreach (var item in document.RootElement.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) throw Invalid("Исправление должно быть объектом.");
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in item.EnumerateObject())
                if (!names.Add(property.Name) || property.Name is not ("period" or "field" or "rowId" or "value" or "reason"))
                    throw Invalid("Неизвестное или повторное поле исправления.");
            if (!new[] { "period", "field", "value" }.All(names.Contains))
                throw Invalid("Укажите period, field и value.");
        }
        return document.RootElement.Deserialize<List<ImportCorrection>>(RequestOptions) ?? throw Invalid("Пустой массив исправлений.");
    }

    public static void ValidateRequest(IReadOnlyList<ImportCorrection> corrections, IReadOnlyList<string> periods)
    {
        if (corrections.Count > MaxCount) throw Invalid("Слишком много исправлений.");
        var seen = new HashSet<(string, string?, string)>();
        foreach (var correction in corrections)
        {
            if (correction is null || !periods.Contains(correction.Period, StringComparer.Ordinal))
                throw Invalid("Исправление относится к невыбранному или неизвестному периоду.");
            if (correction.Reason is { Length: > MaxReasonLength } reason && !string.IsNullOrWhiteSpace(reason))
                throw Invalid($"Причина исправления должна содержать не более {MaxReasonLength} символов.");
            var target = Resolve(correction.Field, correction.RowId);
            if (!double.IsFinite(correction.Value) || correction.Value < 0 || target.Unit.EndsWith('%') && correction.Value > 100)
                throw Invalid("Значение должно быть конечным неотрицательным числом, процент — не более 100.");
            if (!seen.Add((correction.Period, correction.RowId, correction.Field)))
                throw Invalid("Повторное исправление одного поля периода.");
        }
    }

    public static void ApplyAndRevalidate(MonthImportResult report, IReadOnlyList<ImportCorrection> corrections, bool proxy)
    {
        if (report.Corrections is not null) throw Invalid("Загруженный JSON не может назначать пользовательские исправления.");
        ValidateRequest(corrections, [report.Period]);
        if (corrections.Count == 0) throw Invalid("Для повторной проверки требуется хотя бы одно исправление.");
        report.Corrections = [];
        var changedPaths = new HashSet<string>(StringComparer.Ordinal);
        var changedRows = new HashSet<string>(StringComparer.Ordinal);
        foreach (var correction in corrections.OrderBy(c => c.Field, StringComparer.Ordinal).ThenBy(c => c.RowId, StringComparer.Ordinal))
        {
            var target = Resolve(correction.Field, correction.RowId);
            var path = target.SourcePath;
            object owner = report.BasePeriod;
            if (target.RowId is { } rowId)
            {
                var material = report.BasePeriod.IronOreMaterials.Concat(report.BasePeriod.Fluxes).Single(m => m.RowId == rowId);
                owner = correction.Field == "Amount" ? material : material.Composition;
                changedRows.Add(rowId);
            }
            // TargetPath was taken from the fixed map by Resolve; no uploaded path reaches reflection.
            var original = ReportMapping.Get(owner, target.TargetPath);
            if (target.IsZincOxide) original *= (65.38 + 15.999) / 65.38;
            // An XLSX source may have a more exact ZnO reading than the derived elemental Zn.
            if (target.IsZincOxide && report.CellSources.FirstOrDefault(s => s.Field == path)?.Cells.FirstOrDefault() is { Status: "number" } cell
                && double.TryParse(cell.RawValue, NumberStyles.Float, CultureInfo.InvariantCulture, out var oxide) && double.IsFinite(oxide))
                original = oxide;
            var reason = string.IsNullOrWhiteSpace(correction.Reason) ? null : correction.Reason.Trim();
            report.Corrections.Add(new(report.Period, correction.Field, correction.RowId, correction.Value, reason, original));
            ReportMapping.Set(owner, target.TargetPath, target.IsZincOxide ? correction.Value * 65.38 / (65.38 + 15.999) : correction.Value);
            changedPaths.Add(path);
            if (target.IsZincOxide) changedPaths.Add(path[..^3] + "Zn");
        }
        // Recompute only diagnostics which depend on edited fields. Unknown codes and
        // unrelated source errors are retained, including all file/template blockers.
        foreach (var issue in report.Issues.ToArray())
        {
            if (issue.Code == "MissingChemicalAnalysis" && issue.RowId is { } id && changedRows.Contains(id))
            { report.Issues.Remove(issue); continue; }
            if (issue.Code is not ("MissingValue" or "MissingProvenance" or "MissingFormulaCache" or "ExcelCellError" or "InvalidNumericCell" or "InvalidNumericRange")) continue;
            if (issue.MissingFields.Count > 0)
            {
                var remaining = issue.MissingFields.Where(f => !changedPaths.Contains(f)
                    && !(issue.RowId is { } row && IsCorrected(report, row, f))).ToList();
                if (remaining.Count == 0) report.Issues.Remove(issue);
                else issue.MissingFields = remaining;
            }
            else if (!string.IsNullOrEmpty(issue.Source))
            {
                var affected = report.CellSources.Where(s => s.Cells.Any(c => issue.Source == $"{c.Sheet}!{c.Address}")).ToArray();
                if (affected.Length > 0 && affected.All(s => changedPaths.Contains(s.Field))) report.Issues.Remove(issue);
            }
        }
        RecheckDependentDiagnostics(report, corrections, changedPaths);
        MonthlyReportJson.RevalidateCorrected(report);
        // A corrected screenings composition is explicit input and cannot be replaced by proxy.
        if (proxy && !corrections.Any(c => c.RowId == ReportMapping.RowId(true, 16) && c.Field.StartsWith("Composition.", StringComparison.Ordinal)))
        {
            ScreeningsProxy.Apply(report);
            MonthlyReportJson.RevalidateCorrected(report);
        }
    }

    public static AppliedImportCorrection? FindForPath(MonthImportResult report, string path)
        => report.Corrections?.FirstOrDefault(c =>
        {
            var target = Resolve(c.Field, c.RowId);
            return target.SourcePath == path || target.IsZincOxide && target.SourcePath[..^3] + "Zn" == path;
        });

    internal static bool IsCorrectedPath(MonthImportResult report, string path) => FindForPath(report, path) is not null;
    internal static bool IsCorrected(MonthImportResult report, string rowId, string field)
        => report.Corrections?.Any(c => c.RowId == rowId && (c.Field == field || c.Field == "Composition." + field
            || c.Field == "Composition.ZnO" && field == "Zn")) == true;

    private sealed record Target(string SourcePath, string TargetPath, string Unit, string? RowId, bool IsZincOxide = false);
    private static Target Resolve(string field, string? rowId)
    {
        if (rowId is null)
        {
            var scalar = ReportMapping.Scalars.SingleOrDefault(s => s.Path == field) ?? throw Invalid("Неизвестное scalar-поле исправления.");
            return new(scalar.Path, scalar.Path, scalar.Unit, null);
        }
        // Resolve row identity from generated map IDs, never from a supplied list/path.
        var ore = Enumerable.Range(0, ReportMapping.OreKeys.Length).Any(i => ReportMapping.RowId(true, i) == rowId);
        var flux = Enumerable.Range(0, ReportMapping.FluxKeys.Length).Any(i => ReportMapping.RowId(false, i) == rowId);
        if (!ore && !flux) throw Invalid("Неизвестный rowId исправления.");
        var prefix = $"{(ore ? "IronOreMaterials" : "Fluxes")}[{rowId}]";
        if (field == "Amount") return new(prefix + ".Amount", "Amount", "kg/t hot metal", rowId);
        var chemical = (ore ? ReportMapping.OreFields : ReportMapping.FluxFields).SingleOrDefault(f => "Composition." + f == field)
            ?? throw Invalid("Неизвестное поле анализа исправления.");
        return new(prefix + ".Composition." + chemical, chemical == "ZnO" ? "Zn" : chemical, "mass %", rowId, chemical == "ZnO");
    }

    private static void RecheckDependentDiagnostics(MonthImportResult report, IReadOnlyList<ImportCorrection> corrections, HashSet<string> changedPaths)
    {
        double? Reference(string field)
        {
            var cell = report.CellSources.FirstOrDefault(s => s.Field == field)?.Cells.FirstOrDefault(c => c.Status == "number");
            return cell is not null && double.TryParse(cell.RawValue, NumberStyles.Float, CultureInfo.InvariantCulture, out var value)
                && double.IsFinite(value) ? value : null;
        }
        var data = report.BasePeriod;
        var total = Reference("Reference.OreRateKgPerTHm");
        if (corrections.Any(c => c.Field == "Amount" && c.RowId?.Contains(".ore.", StringComparison.Ordinal) == true)
            && total.HasValue && data.IronOreMaterials.All(m => m.Amount.HasValue))
        {
            report.Issues.RemoveAll(i => i.Code == "OreRateMismatch");
            if (Math.Abs(data.IronOreMaterials.Sum(m => m.Amount!.Value) - total.Value) > 0.15)
                Add("OreRateMismatch", "Blocking", "Сумма расходов ЖРМ отличается от строки 552 более чем на 0.15 кг/т.");
        }
        var temperature = Reference("Reference.HotMetalTemperatureC");
        if (changedPaths.Contains("HotMetalTemperatureC") && temperature.HasValue && data.HotMetalTemperatureC.HasValue)
        {
            report.Issues.RemoveAll(i => i.Code == "HotMetalTemperatureConflict");
            if (Math.Abs(temperature.Value - data.HotMetalTemperatureC.Value) > 0.01)
                Add("HotMetalTemperatureConflict", "Warning", "Источники температуры чугуна различаются; использован лист «Шлак».");
        }
        var slag = new[] { data.Slag.CaO, data.Slag.SiO2, data.Slag.Al2O3, data.Slag.MgO, data.Slag.S, data.Slag.TiO2, data.Slag.MnO, data.Slag.FeO };
        if (changedPaths.Any(p => p.StartsWith("Slag.", StringComparison.Ordinal)) && slag.All(v => v.HasValue))
        {
            report.Issues.RemoveAll(i => i.Code == "SlagAnalysisSumCheck");
            if (slag.Sum(v => v!.Value) > 100.1)
                Add("SlagAnalysisSumCheck", "Warning", "Сумма восьми компонентов шлака превышает 100.1%; анализ не нормирован.");
        }
        void Add(string code, string severity, string message) => report.Issues.Add(new() { Code = code, Severity = severity, Message = message });
    }

    private static InvalidDataException Invalid(string message) => new("CorrectionsInvalid: " + message);
}
