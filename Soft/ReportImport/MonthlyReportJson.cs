using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using SlagModeSolver.DTOs.Periods;

namespace ReportImport;

/// <summary>Monthly report exchange, distinct from scenario/snapshot JSON.</summary>
public static class MonthlyReportJson
{
    public const string Schema = "aglocharge.monthly.v1";
    private static readonly JsonSerializerOptions Options = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = false,
        MaxDepth = 64
    };

    public static MonthImportResult Read(Stream source, ImportOptions? options = null)
    {
        try
        {
            var result = ReadDocument(source);
            if (options?.UseAgglomerateScreeningsProxy == true) ScreeningsProxy.Apply(result);
            return result;
        }
        catch (JsonException ex) { throw new InvalidDataException("InvalidMonthlyJson: неверная структура или тип значения JSON.", ex); }
    }

    // Only the server's original-file + corrections path uses this raw reader.
    // Schema, identity, shape, legacy placeholders and provenance remain checked.
    public static MonthImportResult ReadForCorrections(Stream source)
    {
        try { return ReadDocument(source, deferPhysicalValidation: true); }
        catch (JsonException ex) { throw new InvalidDataException("InvalidMonthlyJson: неверная структура или тип значения JSON.", ex); }
    }

    private static MonthImportResult ReadDocument(Stream source, bool deferPhysicalValidation = false)
    {
        ArgumentNullException.ThrowIfNull(source);
        using var data = new MemoryStream();
        byte[] buffer = new byte[81920];
        int count;
        while ((count = source.Read(buffer)) != 0)
        {
            if (data.Length + count > ImportLimits.MaxFileBytes)
                throw new InvalidDataException("MonthlyJsonLimit: файл превышает 32 МиБ.");
            data.Write(buffer, 0, count);
        }
        using var document = JsonDocument.Parse(data.ToArray(), new JsonDocumentOptions { MaxDepth = 64 });
        CheckDuplicateKeys(document.RootElement);
        if (document.RootElement.ValueKind != JsonValueKind.Object
            || !document.RootElement.TryGetProperty("SchemaVersion", out var version)
            || version.ValueKind != JsonValueKind.String || version.GetString() != Schema)
            throw new InvalidDataException("UnsupportedMonthlySchema: ожидается aglocharge.monthly.v1, не JSON сценария.");
        if (!document.RootElement.TryGetProperty("BasePeriod", out var period) || period.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("InvalidMonthlyJson: отсутствует BasePeriod.");
        var result = document.RootElement.Deserialize<MonthImportResult>(Options)
            ?? throw new InvalidDataException("InvalidMonthlyJson: пустой документ.");
        if (document.RootElement.EnumerateObject().Any(p => p.Name.Equals("Corrections", StringComparison.OrdinalIgnoreCase)))
            throw new InvalidDataException("UploadedCorrectionsNotAllowed: передайте исходный файл и отдельное поле corrections.");
        Validate(result, deferPhysicalValidation);
        AdaptLegacyProvenance(result);
        RecheckSourceStatuses(result);
        ValidateImportedProxy(result);
        return result;
    }

    public static string Serialize(MonthImportResult value)
    {
        Validate(value);
        AdaptLegacyProvenance(value);
        RecheckSourceStatuses(value);
        ValidateImportedProxy(value);
        var json = JsonSerializer.Serialize(value, Options);
        if (Encoding.UTF8.GetByteCount(json) > ImportLimits.MaxFileBytes)
            throw new InvalidDataException("MonthlyJsonLimit: файл превышает 32 МиБ.");
        return json;
    }

    internal static void RevalidateCorrected(MonthImportResult value)
    {
        Validate(value);
        RecheckSourceStatuses(value);
        ValidateImportedProxy(value);
    }

    private static void Validate(MonthImportResult value, bool deferPhysicalValidation = false)
    {
        if (value.SchemaVersion != Schema || value.DatePrecision != "month")
            throw new InvalidDataException("UnsupportedMonthlySchema: неизвестная версия или точность даты.");
        if (!Regex.IsMatch(value.Period ?? "", @"^20\d{2}-(0[1-9]|1[0-2])$", RegexOptions.CultureInvariant)
            || !DateTime.TryParseExact(value.Period, "yyyy-MM", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            throw new InvalidDataException("InvalidMonthlyJson: месяц должен иметь формат ГГГГ-ММ.");
        if (value.Furnace != "ДП-1 ММК" || value.SourceSheet != "Шлак" || string.IsNullOrWhiteSpace(value.SourceWorkbook))
            throw new InvalidDataException("InvalidMonthlyJson: неверный источник отчёта ДП-1 ММК.");
        if (value.BasePeriod is null || value.BasePeriod.Blast is null || value.BasePeriod.TopGas is null
            || value.BasePeriod.HotMetal is null || value.BasePeriod.Slag is null || value.BasePeriod.Coke is null
            || value.BasePeriod.Coke.AshComposition is null || value.BasePeriod.IronOreMaterials is null || value.BasePeriod.Fluxes is null
            || value.Issues is null || value.Provenance is null || value.CellSources is null)
            throw new InvalidDataException("InvalidMonthlyJson: отсутствует обязательный раздел.");
        if (value.Provenance.Any(p => string.IsNullOrWhiteSpace(p.Key) || string.IsNullOrWhiteSpace(p.Value))
            || value.CellSources.Any(s => s is null || string.IsNullOrWhiteSpace(s.Field)
                || s.Origin is not ("source" or "derived" or "assumption") || s.Cells is null
                || s.Cells.Any(c => c is null || string.IsNullOrWhiteSpace(c.Sheet) || string.IsNullOrWhiteSpace(c.Address))))
            throw new InvalidDataException("InvalidMonthlyJson: неверные источники значений.");
        if (value.Issues.Any(i => i is null || i.Severity is not ("Warning" or "Blocking")
            || string.IsNullOrWhiteSpace(i.Code) || i.MissingFields is null))
            throw new InvalidDataException("InvalidMonthlyJson: неверный раздел замечаний.");
        foreach (var field in ReportMapping.Scalars)
        {
            var number = ReportMapping.Get(value.BasePeriod, field.Path);
            if (number is null && !value.Issues.Any(i => i.Severity == "Blocking" && i.MissingFields.Contains(field.Path)))
                value.Issues.Add(new ReportImportIssue { Severity = "Blocking", Code = "MissingValue",
                    MissingFields = [field.Path], Message = $"Отсутствует {field.Path}; сохранён null." });
            if (!deferPhysicalValidation && number is double n && (!double.IsFinite(n) || n < 0 || field.Unit.EndsWith('%') && n > 100))
                throw new InvalidDataException($"InvalidMonthlyJson: недопустимое число {field.Path}.");
        }
        if (!deferPhysicalValidation) CheckPhysicalNumbers(value.BasePeriod);
        AssignMaterialIds(value.BasePeriod.IronOreMaterials, true);
        AssignMaterialIds(value.BasePeriod.Fluxes, false);
        foreach (var issue in value.Issues.Where(i => string.IsNullOrEmpty(i.RowId) && !string.IsNullOrEmpty(i.MaterialName)))
            issue.RowId = value.BasePeriod.IronOreMaterials.Concat(value.BasePeriod.Fluxes)
                .SingleOrDefault(m => m.Name == issue.MaterialName)?.RowId;
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var material in value.BasePeriod.IronOreMaterials.Concat(value.BasePeriod.Fluxes))
        {
            if (!ids.Add(material.RowId)) throw new InvalidDataException("InvalidMonthlyJson: повтор rowId.");
            if (!deferPhysicalValidation && material.Amount is double amount && (!double.IsFinite(amount) || amount < 0))
                throw new InvalidDataException("InvalidMonthlyJson: недопустимый расход материала.");
            // Old monthly v1 encoded missing analysis as zero plus MissingFields.
            // Restore those explicitly described placeholders to null, preserving the issue.
            foreach (var missing in value.Issues.Where(i => i.Code == "MissingChemicalAnalysis" && i.RowId == material.RowId)
                .SelectMany(i => i.MissingFields).Distinct())
            {
                var field = missing switch { "ZnO" => "Zn", "Пмпп" => "LossOnIgnition", _ => missing };
                if (field == "Amount" || ImportCorrections.IsCorrected(value, material.RowId, field)) continue;
                var property = typeof(ChemicalCompositionV1).GetProperty(field);
                if (property?.PropertyType != typeof(double?)) continue;
                if (property.GetValue(material.Composition) is double known && known != 0)
                    throw new InvalidDataException($"InvalidMonthlyJson: {material.RowId}.{field} одновременно заполнен и отмечен отсутствующим.");
                property.SetValue(material.Composition, null);
            }
            var chemistry = typeof(ChemicalCompositionV1).GetProperties().Where(p => p.PropertyType == typeof(double?));
            foreach (var property in chemistry)
                if (!deferPhysicalValidation && property.GetValue(material.Composition) is double n && (!double.IsFinite(n) || n < 0 || n > 100))
                    throw new InvalidDataException($"InvalidMonthlyJson: недопустимый анализ {material.RowId}.{property.Name}.");
            if (material.Amount is null)
                EnsureMissing("Amount");
            var fields = material.RowId.Contains(".ore.", StringComparison.Ordinal) ? ReportMapping.OreFields : ReportMapping.FluxFields;
            if (material.Amount > 0 && material.RowId.Contains(".ore.", StringComparison.Ordinal)
                && material.Composition.Fe is null or 0 && material.Composition.FeO is null or 0
                && material.Composition.Fe2O3 is null or 0)
                EnsureMissing("IronAnalysis");
            if (material.Amount > 0 && fields.All(f => ReportMapping.Get(material.Composition, f == "ZnO" ? "Zn" : f) is null or 0))
                EnsureMissing("CompleteAnalysis");
            foreach (var field in fields)
                if (material.Amount > 0 && ReportMapping.Get(material.Composition, field == "ZnO" ? "Zn" : field) is null)
                    EnsureMissing(field);
            void EnsureMissing(string field)
            {
                if (!value.Issues.Any(i => i.Severity == "Blocking" && (i.RowId == material.RowId || i.MaterialName == material.Name)
                    && i.MissingFields.Contains(field)))
                    value.Issues.Add(new ReportImportIssue { Severity = "Blocking", Code = "MissingChemicalAnalysis",
                        RowId = material.RowId, MaterialName = material.Name, MissingFields = [field],
                        Message = $"Отсутствует {field}; нулевой заполнитель не подставлен." });
            }
        }
    }

    private static void CheckPhysicalNumbers(object? node)
    {
        if (node is null) throw new InvalidDataException("InvalidMonthlyJson: null вместо обязательного раздела.");
        if (node is System.Collections.IEnumerable sequence && node is not string)
        {
            foreach (var item in sequence) CheckPhysicalNumbers(item);
            return;
        }
        foreach (var property in node.GetType().GetProperties())
        {
            if (property.Name == nameof(ExtensibleDataV1.ExtensionData)) continue;
            var value = property.GetValue(node);
            if (property.PropertyType == typeof(double?))
            {
                if (value is double n && (!double.IsFinite(n) || n < 0))
                    throw new InvalidDataException($"InvalidMonthlyJson: недопустимое число {property.Name}.");
                // Fields outside the scalar map are compositions or percentages.
                if ((node is ChemicalCompositionV1 or HotMetalCompositionV1 || property.Name is "MoisturePct" or "Reducibility")
                    && value is double percent && percent > 100)
                    throw new InvalidDataException($"InvalidMonthlyJson: процент {property.Name} больше 100.");
            }
            else if (property.PropertyType.Namespace == typeof(PeriodDataV1).Namespace
                || property.PropertyType.IsGenericType && property.PropertyType.GetGenericTypeDefinition() == typeof(List<>))
                CheckPhysicalNumbers(value);
        }
    }

    private static void AdaptLegacyProvenance(MonthImportResult value)
    {
        foreach (var field in ReportMapping.Scalars)
            Adapt(field.Path, null, "BasePeriod." + field.Path, field.Unit);
        foreach (var material in value.BasePeriod.IronOreMaterials.Concat(value.BasePeriod.Fluxes))
        {
            var ore = material.RowId.Contains(".ore.", StringComparison.Ordinal);
            var list = ore ? "IronOreMaterials" : "Fluxes";
            var prefix = $"{list}[{material.RowId}]";
            Adapt(prefix + ".Amount", material.RowId, $"BasePeriod.{list}[{material.Name}].Amount", "kg/t hot metal");
            foreach (var field in ore ? ReportMapping.OreFields : ReportMapping.FluxFields)
            {
                var legacy = field == "LossOnIgnition" ? "Пмпп" : field;
                var target = field == "ZnO" ? "Zn" : field;
                Adapt(prefix + ".Composition." + target, material.RowId,
                    $"{(ore ? "ЖРМ" : "Флюс")}[{material.Name}].{legacy}", "mass %");
            }
        }
        void Adapt(string target, string? rowId, string legacy, string unit)
        {
            if (value.CellSources.Any(x => x.Field == target)) return;
            if (!value.Provenance.TryGetValue(target, out var address)
                && !value.Provenance.TryGetValue(legacy, out address)) return;
            var source = new FieldSource { Field = target, RowId = rowId, Unit = unit,
                Origin = address.StartsWith("РАСЧЕТНОЕ ДОПУЩЕНИЕ:", StringComparison.Ordinal) ? "assumption" : "source" };
            if (source.Origin == "assumption") source.RuleId = "weighted-agglomerate-screenings.v1";
            foreach (Match match in Regex.Matches(address, @"(Шлак|Отчетные данные)!([A-Z]+[1-9][0-9]*)"))
                source.Cells.Add(new SourceCell { Sheet = match.Groups[1].Value, Address = match.Groups[2].Value,
                    Status = "legacyCacheStatusUnavailable" });
            value.CellSources.Add(source);
            value.Provenance.TryAdd(target, address);
        }
    }

    private static void RecheckSourceStatuses(MonthImportResult value)
    {
        if (value.CellSources.Any(s => s is null || string.IsNullOrWhiteSpace(s.Field) || s.Cells is null
            || s.Cells.Any(c => c is null || string.IsNullOrWhiteSpace(c.Sheet) || string.IsNullOrWhiteSpace(c.Address))))
            throw new InvalidDataException("InvalidMonthlyJson: неверные адресные источники.");
        foreach (var field in value.CellSources)
        {
            foreach (var source in field.Cells)
            {
                if (source.Status is not ("number" or "blank" or "missingFormulaCache" or "excelError" or "invalidNumber" or "legacyCacheStatusUnavailable"))
                    throw new InvalidDataException("InvalidMonthlyJson: неизвестное состояние кэша ячейки.");
                if (source.HasFormula && string.IsNullOrWhiteSpace(source.RawValue) && source.Status != "legacyCacheStatusUnavailable")
                    source.Status = "missingFormulaCache";
                if (source.Status == "number" && (!double.TryParse(source.RawValue, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) || !double.IsFinite(n)))
                    source.Status = "invalidNumber";
                var code = source.Status switch
                {
                    "missingFormulaCache" => "MissingFormulaCache", "excelError" => "ExcelCellError",
                    "invalidNumber" => "InvalidNumericCell", _ => null
                };
                if (code is not null && !ImportCorrections.IsCorrectedPath(value, field.Field) && !value.Issues.Any(i => i.Code == code && i.Source == $"{source.Sheet}!{source.Address}"))
                    value.Issues.Add(new ReportImportIssue { Code = code, Severity = "Blocking", RowId = field.RowId,
                        Source = $"{source.Sheet}!{source.Address}", MissingFields = [field.Field], Message = "Блокировка восстановлена из состояния исходной ячейки." });
            }
        }
        foreach (var field in ReportMapping.Scalars)
        {
            var actual = ReportMapping.Get(value.BasePeriod, field.Path);
            if (actual.HasValue && !ImportCorrections.IsCorrectedPath(value, field.Path) && value.CellSources.Any(s => s.Field == field.Path && s.Origin == "source"
                && s.Cells.Any(c => c.Status == "blank")))
                throw new InvalidDataException($"InvalidMonthlyJson: {field.Path} заполнен при пустом источнике.");
        }
        foreach (var field in ReportMapping.Scalars)
            if (!ImportCorrections.IsCorrectedPath(value, field.Path) && !value.CellSources.Any(s => s.Field == field.Path && s.Cells.Count > 0)
                && !value.Issues.Any(i => i.Code == "MissingProvenance" && i.MissingFields.Contains(field.Path)))
                value.Issues.Add(new ReportImportIssue { Code = "MissingProvenance", Severity = "Blocking",
                    MissingFields = [field.Path], Message = "Отсутствует источник исходного поля." });
    }

    private static void ValidateImportedProxy(MonthImportResult value)
    {
        var material = value.BasePeriod.IronOreMaterials.Single(m => m.RowId == ReportMapping.RowId(true, 16));
        var prefix = $"IronOreMaterials[{material.RowId}].Composition.";
        var declared = value.Issues.Any(i => i.Code == "AgglomerateScreeningsProxy")
            || value.CellSources.Any(s => s.RowId == material.RowId && s.Origin == "assumption");
        if (!declared) return;
        var sources = value.BasePeriod.IronOreMaterials.Take(6).Where(m => m.Amount > 0).ToArray();
        var total = sources.Sum(m => m.Amount!.Value);
        if (sources.Length == 0 || !double.IsFinite(total) || total <= 0)
            throw new InvalidDataException("InvalidMonthlyJson: у условного состава отсева нет источников.");
        foreach (var originalField in ReportMapping.OreFields)
        {
            var field = originalField == "ZnO" ? "Zn" : originalField;
            if (sources.Any(m => ReportMapping.Get(m.Composition, field) is null))
                throw new InvalidDataException("InvalidMonthlyJson: условный отсев опирается на неполный анализ.");
            var expected = sources.Sum(m => m.Amount!.Value * ReportMapping.Get(m.Composition, field)!.Value) / total;
            var actual = ReportMapping.Get(material.Composition, field);
            if (actual is null || !double.IsFinite(expected) || Math.Abs(actual.Value - expected) > 1e-9)
                throw new InvalidDataException($"InvalidMonthlyJson: условный отсев {field} отличается от средневзвешенного анализа.");
            if (!value.CellSources.Any(s => s.Field == prefix + field && s.Origin == "assumption" && s.Cells.Count > 0))
                throw new InvalidDataException($"InvalidMonthlyJson: отсутствует происхождение допущения {field}.");
        }
        if (!value.Issues.Any(i => i.Code == "AgglomerateScreeningsProxy"))
            value.Issues.Add(new ReportImportIssue { Code = "AgglomerateScreeningsProxy", RowId = material.RowId,
                MaterialName = material.Name, Message = "Предупреждение об условном составе отсева восстановлено из provenance." });
    }

    private static void AssignMaterialIds(List<MaterialDataV1> materials, bool ore)
    {
        var keys = ore ? ReportMapping.OreKeys : ReportMapping.FluxKeys;
        if (materials.Count != keys.Length)
            throw new InvalidDataException($"InvalidMonthlyJson: ожидается {(ore ? 18 : 4)} строк материалов.");
        var seen = new HashSet<int>();
        foreach (var material in materials)
        {
            if (material is null || material.Composition is null)
                throw new InvalidDataException("InvalidMonthlyJson: отсутствует материал/анализ.");
            var index = Enumerable.Range(0, keys.Length).SingleOrDefault(i => ReportMapping.MaterialName(ore, i) == material.Name, -1);
            if (index < 0 || !seen.Add(index))
                throw new InvalidDataException($"InvalidMonthlyJson: неизвестное/повторное имя {material.Name}.");
            var rowId = ReportMapping.RowId(ore, index);
            if (!string.IsNullOrEmpty(material.RowId) && material.RowId != rowId)
                throw new InvalidDataException($"InvalidMonthlyJson: rowId {material.RowId} не соответствует карте {rowId}.");
            material.RowId = rowId;
        }
        // JSON array order must not change flux positions or proxy membership.
        var order = Enumerable.Range(0, keys.Length).ToDictionary(i => ReportMapping.RowId(ore, i), i => i);
        materials.Sort((left, right) => order[left.RowId].CompareTo(order[right.RowId]));
    }

    private static void CheckDuplicateKeys(JsonElement node)
    {
        if (node.ValueKind == JsonValueKind.Object)
        {
            var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var property in node.EnumerateObject())
            {
                if (!keys.Add(property.Name)) throw new InvalidDataException("InvalidMonthlyJson: повтор JSON-поля.");
                CheckDuplicateKeys(property.Value);
            }
        }
        else if (node.ValueKind == JsonValueKind.Array)
            foreach (var item in node.EnumerateArray()) CheckDuplicateKeys(item);
    }
}
