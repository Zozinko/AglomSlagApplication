using SlagModeSolver.DTOs.Periods;

namespace ReportImport;

/// <summary>
/// Port of the provided MonthlyExcelReportReader map, adapted to nullable values,
/// stable material IDs and explicit assumptions. No formulas or macros execute.
/// </summary>
public static class MonthlyExcelReportReader
{
    public static MonthImportResult Read(Stream source, string originalFileName, int year, int month,
        ImportOptions? options = null)
    {
        if (year is < 2000 or > 2100 || month is < 1 or > 12)
            throw new ArgumentOutOfRangeException(nameof(month), "Укажите существующий месяц ГГГГ-ММ.");
        ArgumentNullException.ThrowIfNull(source);
        using var workbook = new MonthlyWorkbook(source);
        var period = $"{year:D4}-{month:D2}";
        var slag = workbook.ReadMonth("Шлак", period, 5);
        var report = workbook.ReadMonth("Отчетные данные", period, 4);
        ReportTemplate.Validate(slag);
        ReportTemplate.Validate(report);
        var result = new MonthImportResult
        {
            Period = period,
            SourceWorkbook = Path.GetFileName(originalFileName.Replace('\\', '/')),
            WorkbookSha256 = workbook.Sha256,
            BasePeriod = new PeriodDataV1 { Name = $"ДП-1 ММК, {month:D2}.{year}" }
        };
        var data = result.BasePeriod;
        foreach (var field in ReportMapping.Scalars)
        {
            var sheet = field.Sheet == "Шлак" ? slag : report;
            ReportMapping.Set(data, field.Path, ReadNumber(sheet, field.Row, field.Path, field.Unit, required: true));
        }
        ReadMaterials(true);
        ReadMaterials(false);
        foreach (var row in new[] { 44, 49 })
        {
            var reserved = slag.Read(row).Source;
            if (reserved.Status != "blank")
                throw new InvalidDataException($"UnsupportedReserve: Шлак!{slag.Address(row)} заполнен, карта химанализа резерва отсутствует.");
        }
        var oreTotal = ReadNumber(slag, 552, "Reference.OreRateKgPerTHm", "kg/t hot metal");
        if (data.IronOreMaterials.All(m => m.Amount.HasValue) && oreTotal.HasValue
            && Math.Abs(data.IronOreMaterials.Sum(m => m.Amount!.Value) - oreTotal.Value) > 0.15)
            AddIssue("OreRateMismatch", "Blocking", "Сумма расходов ЖРМ отличается от строки 552 более чем на 0.15 кг/т.", $"Шлак!{slag.Address(552)}");
        ReadNumber(slag, 550, "Reference.AgglomerateRateKgPerTHm", "kg/t hot metal");
        var otherTemperature = ReadNumber(report, 14, "Reference.HotMetalTemperatureC", "C");
        if (otherTemperature.HasValue && data.HotMetalTemperatureC.HasValue
            && Math.Abs(otherTemperature.Value - data.HotMetalTemperatureC.Value) > 0.01)
            AddIssue("HotMetalTemperatureConflict", "Warning", "Источники температуры чугуна различаются; использован лист «Шлак».",
                $"Шлак!{slag.Address(51)}; Отчетные данные!{report.Address(14)}");
        AddIssue("BlastPressureBasisCheck", "Warning", "Исходное давление обозначено «атм»; абсолютная/избыточная основа не подтверждена, преобразование не выполнено.", $"Шлак!{slag.Address(10)}");
        AddIssue("CokeBasisCheck", "Warning", "Суммарный расход кокса сохранён; соответствие сухому коксу не подтверждено.", $"Шлак!{slag.Address(50)}");
        var slagValues = new[] { data.Slag.CaO, data.Slag.SiO2, data.Slag.Al2O3, data.Slag.MgO,
            data.Slag.S, data.Slag.TiO2, data.Slag.MnO, data.Slag.FeO };
        if (slagValues.All(v => v.HasValue) && slagValues.Sum(v => v!.Value) > 100.1)
            AddIssue("SlagAnalysisSumCheck", "Warning", "Сумма восьми компонентов шлака превышает 100.1%; анализ не нормирован.",
                $"Шлак!{slag.Address(20)}:{slag.Address(25)}; Отчетные данные!{report.Address(73)}:{report.Address(74)}");
        if (options?.UseAgglomerateScreeningsProxy == true) ScreeningsProxy.Apply(result);
        return result;

        void ReadMaterials(bool ore)
        {
            var keys = ore ? ReportMapping.OreKeys : ReportMapping.FluxKeys;
            var fields = ore ? ReportMapping.OreFields : ReportMapping.FluxFields;
            for (var i = 0; i < keys.Length; i++)
            {
                var material = new MaterialDataV1 { RowId = ReportMapping.RowId(ore, i), Name = ReportMapping.MaterialName(ore, i) };
                var listName = ore ? "IronOreMaterials" : "Fluxes";
                var path = $"{listName}[{material.RowId}]";
                var row = (ore ? 26 : 45) + i;
                material.Amount = ReadNumber(slag, row, $"{path}.Amount", "kg/t hot metal", material.RowId, true);
                // A blank limestone cell is recoverable ONLY from an explicit zero.
                if (!ore && i == 0 && slag.Read(row).Source.Status == "blank")
                {
                    var alternative = ReadNumber(report, 41, "Reference.LimestoneKgPerTHm", "kg/t hot metal");
                    if (alternative == 0)
                    {
                        material.Amount = 0;
                        result.Issues.RemoveAll(x => x.Code == "MissingValue" && x.RowId == material.RowId && x.MissingFields.Contains("Amount"));
                        var sourceField = result.CellSources.Single(x => x.Field == $"{path}.Amount");
                        sourceField.Origin = "derived";
                        sourceField.RuleId = "explicit-zero-limestone-fallback.v1";
                        sourceField.Cells.Add(report.Read(41).Source);
                        result.Provenance[$"{path}.Amount"] = $"Шлак!{slag.Address(row)} (пусто); Отчетные данные!{report.Address(41)} (явный 0)";
                    }
                }
                var missing = new List<string>();
                for (var j = 0; j < fields.Length; j++)
                {
                    var field = fields[j];
                    var analysisRow = (ore ? 53 : 339) + i * fields.Length + j;
                    var value = ReadNumber(slag, analysisRow, $"{path}.Composition.{field}", "mass %", material.RowId);
                    if (value is null) missing.Add(field);
                    if (field == "ZnO")
                    {
                        material.Composition.Zn = value * 65.38 / (65.38 + 15.999);
                        result.CellSources.Add(new FieldSource { Field = $"{path}.Composition.Zn", RowId = material.RowId,
                            Origin = "derived", RuleId = "ZnO-to-Zn.v1", Unit = "mass %", Cells = [slag.Read(analysisRow).Source] });
                        result.Provenance[$"{path}.Composition.Zn"] = $"Шлак!{slag.Address(analysisRow)}; Zn = ZnO × 65.38 / (65.38 + 15.999)";
                    }
                    else ReportMapping.Set(material.Composition, field, value);
                }
                if (material.Amount > 0 && missing.Count > 0)
                    result.Issues.Add(new ReportImportIssue { Severity = "Blocking", Code = "MissingChemicalAnalysis",
                        RowId = material.RowId, MaterialName = material.Name, MissingFields = missing,
                        Source = $"Шлак!{slag.Address((ore ? 53 : 339) + i * fields.Length)}:{slag.Address((ore ? 53 : 339) + (i + 1) * fields.Length - 1)}",
                        Message = "При положительном расходе анализ неполон; пропуски сохранены как null." });
                (ore ? data.IronOreMaterials : data.Fluxes).Add(material);
            }
        }

        double? ReadNumber(MonthColumn sheet, int row, string field, string unit, string? rowId = null, bool required = false)
        {
            var (value, cell) = sheet.Read(row);
            result.CellSources.Add(new FieldSource { Field = field, RowId = rowId, Unit = unit, Cells = [cell] });
            result.Provenance[field] = $"{sheet.Name}!{cell.Address}";
            var code = cell.Status switch
            {
                "missingFormulaCache" => "MissingFormulaCache", "excelError" => "ExcelCellError",
                "invalidNumber" => "InvalidNumericCell", "blank" when required => "MissingValue", _ => null
            };
            if (code is not null)
                result.Issues.Add(new ReportImportIssue { Severity = "Blocking", Code = code, RowId = rowId,
                    Source = $"{sheet.Name}!{cell.Address}", MissingFields = [field.EndsWith(".Amount", StringComparison.Ordinal) ? "Amount" : field],
                    Message = $"{field}: {cell.Status}; числовое значение не подставлено." });
            if (value < 0 || (unit.EndsWith('%') && value > 100))
            {
                AddIssue("InvalidNumericRange", "Blocking", $"Недопустимое исходное значение {field}={value}.", $"{sheet.Name}!{cell.Address}");
            }
            return value;
        }
        void AddIssue(string code, string severity, string message, string address) =>
            result.Issues.Add(new ReportImportIssue { Code = code, Severity = severity, Message = message, Source = address });
    }
}
