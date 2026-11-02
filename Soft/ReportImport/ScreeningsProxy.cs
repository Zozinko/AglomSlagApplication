using SlagModeSolver.DTOs.Periods;

namespace ReportImport;

internal static class ScreeningsProxy
{
    public static void Apply(MonthImportResult result)
    {
        var ores = result.BasePeriod.IronOreMaterials;
        var screenings = ores.Single(m => m.RowId == ReportMapping.RowId(true, 16));
        if (!(screenings.Amount > 0)) return;
        var prefix = $"IronOreMaterials[{screenings.RowId}].Composition.";
        var originals = result.CellSources.Where(s => s.Field.StartsWith(prefix, StringComparison.Ordinal) && s.Origin == "source").ToArray();
        // Missing caches, errors and partial analyses must never trigger the proxy.
        if (originals.Length != 15 || originals.Any(x => x.Cells.Count != 1 || x.Cells[0].Status != "blank")) return;
        var sources = ores.Take(6).Where(m => m.Amount > 0).ToArray();
        var fields = ReportMapping.OreFields.Select(f => f == "ZnO" ? "Zn" : f).ToArray();
        if (sources.Length == 0 || sources.Any(m => !(m.Composition.Fe > 0)
            || fields.Any(f => ReportMapping.Get(m.Composition, f) is not double v || v < 0 || v > 100)
            || result.Issues.Any(i => i.Severity == "Blocking" && i.RowId == m.RowId))) return;
        var total = sources.Sum(m => m.Amount!.Value);
        if (!double.IsFinite(total) || total <= 0) return;
        var recorded = result.CellSources.Single(s => s.Field == "Reference.AgglomerateRateKgPerTHm").Cells.Single();
        var expected = recorded.Status == "number" ? double.Parse(recorded.RawValue!, System.Globalization.CultureInfo.InvariantCulture) : (double?)null;
        if (expected.HasValue && Math.Abs(total - expected.Value) > 0.15)
        {
            result.Issues.Add(new ReportImportIssue { Severity = "Blocking", Code = "AgglomerateRateMismatch",
                RowId = screenings.RowId, Source = $"{recorded.Sheet}!{recorded.Address}",
                Message = "Набор источников условного отсева не совпадает с итогом агломерата; допущение не применено." });
            return;
        }
        foreach (var field in fields)
        {
            var weighted = sources.Sum(m => m.Amount!.Value * ReportMapping.Get(m.Composition, field)!.Value) / total;
            ReportMapping.Set(screenings.Composition, field, weighted);
            var target = prefix + field;
            var trace = new FieldSource { Field = target, RowId = screenings.RowId, Origin = "assumption",
                RuleId = "weighted-agglomerate-screenings.v1", Unit = "mass %" };
            var originalField = field == "Zn" ? "ZnO" : field;
            trace.Cells.AddRange(originals.Single(s => s.Field == prefix + originalField).Cells);
            foreach (var source in sources)
            {
                var sourcePrefix = $"IronOreMaterials[{source.RowId}]";
                trace.Cells.AddRange(result.CellSources.Single(s => s.Field == sourcePrefix + ".Amount").Cells);
                trace.Cells.AddRange(result.CellSources.Single(s => s.Field == sourcePrefix + ".Composition." + field).Cells);
            }
            result.CellSources.RemoveAll(s => s.Field == target);
            result.CellSources.Add(trace);
            result.Provenance[target] = "РАСЧЕТНОЕ ДОПУЩЕНИЕ: Σ(расход×анализ)/Σрасход; "
                + string.Join("; ", trace.Cells.Select(c => $"{c.Sheet}!{c.Address}"));
        }
        result.Issues.RemoveAll(i => i.Code == "MissingChemicalAnalysis" && i.RowId == screenings.RowId);
        result.Issues.Add(new ReportImportIssue { Code = "AgglomerateScreeningsProxy", RowId = screenings.RowId,
            MaterialName = screenings.Name, Source = string.Join("; ", originals.SelectMany(x => x.Cells).Select(c => $"{c.Sheet}!{c.Address}")),
            Message = "Явно выбранное допущение: вместо полностью отсутствующего анализа отсева принят средневзвешенный состав расходуемых агломератов. Это условный состав, не измерение." });
    }
}
