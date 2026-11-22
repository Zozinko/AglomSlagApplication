using System.Text.Json;

namespace ReportImport;

// Pure, versioned metadata from the same map as the server reader; no file is read.
public static class PreviewSpecification
{
    public static string GetPreviewSpecificationJson()
    {
        var specification = new
        {
            version = "mmk-dp1-preview.v1", templateVersion = "mmk-dp1-report.v1",
            sheets = new[]
            {
                new { name = "Шлак", headerRow = 5, firstMonthColumn = 5, lastMonthColumn = 226 },
                new { name = "Отчетные данные", headerRow = 4, firstMonthColumn = 5, lastMonthColumn = 226 }
            },
            template = ReportTemplate.Rows.SelectMany(sheet => sheet.Value.Select(row => new
            { sheet = sheet.Key, row = row.Row, label = row.Label, unit = row.Unit, labelColumn = "A", unitColumn = "D" })),
            scalars = ReportMapping.Scalars.Select(field => new
            {
                path = field.Path, sheet = field.Sheet, row = field.Row, unit = field.Unit,
                label = ReportTemplate.Rows[field.Sheet].Single(row => row.Row == field.Row).Label, required = true
            }),
            materials = new[] { true, false }.SelectMany(ore =>
                (ore ? ReportMapping.OreKeys : ReportMapping.FluxKeys).Select((key, index) => new
                {
                    key, rowId = ReportMapping.RowId(ore, index), name = ReportMapping.MaterialName(ore, index),
                    path = ore ? "IronOreMaterials" : "Fluxes", sheet = "Шлак",
                    amountRow = (ore ? 26 : 45) + index, amountUnit = "kg/t hot metal",
                    composition = (ore ? ReportMapping.OreFields : ReportMapping.FluxFields).Select((field, offset) => new
                    {
                        field, targetField = field == "ZnO" ? "Zn" : field,
                        row = (ore ? 53 : 339) + index * (ore ? ReportMapping.OreFields.Length : ReportMapping.FluxFields.Length) + offset,
                        unit = "mass %"
                    })
                })),
            references = new[]
            {
                new { path = "Reference.OreRateKgPerTHm", sheet = "Шлак", row = 552, unit = "kg/t hot metal" },
                new { path = "Reference.AgglomerateRateKgPerTHm", sheet = "Шлак", row = 550, unit = "kg/t hot metal" },
                new { path = "Reference.HotMetalTemperatureC", sheet = "Отчетные данные", row = 14, unit = "C" },
                new { path = "Reference.LimestoneKgPerTHm", sheet = "Отчетные данные", row = 41, unit = "kg/t hot metal" }
            },
            corrections = new
            {
                requestField = "corrections", maxCount = ImportCorrections.MaxCount,
                reasonRequired = false, maxReasonLength = ImportCorrections.MaxReasonLength,
                scalarField = "scalars.path", materialFields = new[] { "Amount", "Composition.<composition.field>" },
                rowId = "materials.rowId", units = "same as specification; ZnO is oxide mass %, not elemental Zn",
                fields = new[] { "period", "field", "rowId", "value", "reason" }
            },
            options = new { useAgglomerateScreeningsProxy = false },
            constants = new
            {
                minYear = 2000, maxYear = 2100, oreRateTolerance = 0.15, temperatureTolerance = 0.01, slagAnalysisSumWarning = 100.1,
                reservedRows = new[] { 44, 49 }, zincAtomicMass = 65.38, oxygenAtomicMass = 15.999,
                screeningsRowId = ReportMapping.RowId(true, 16), proxySourceRowIds = Enumerable.Range(0, 6).Select(i => ReportMapping.RowId(true, i))
            },
            limits = new { maxFileBytes = ImportLimits.MaxFileBytes, maxEntries = ImportLimits.MaxEntries,
                maxExpandedBytes = ImportLimits.MaxExpandedBytes, maxXmlBytes = ImportLimits.MaxXmlBytes }
        };
        return JsonSerializer.Serialize(specification, new JsonSerializerOptions(JsonSerializerDefaults.Web));
    }
}
