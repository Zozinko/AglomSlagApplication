// Port of the user-provided and accepted reference. See source-manifest.json.
// Adaptations: namespace/visibility and diagnostic instrumentation; formulas retained.
namespace SlagModeSolver.ReferenceModel;

internal static class BaselineProject
{
    private const double FractionTolerance = 1e-10;

    public static bool HasNoInputChanges(PeriodData basePeriod, PeriodData project)
    {
        if (basePeriod is null || project is null) return false;
        static bool Same(double a, double b) => double.IsFinite(a) && double.IsFinite(b)
            && Math.Abs(a - b) <= FractionTolerance * Math.Max(1.0, Math.Max(Math.Abs(a), Math.Abs(b)));
        static bool SameComposition(ChemicalComposition a, ChemicalComposition b) =>
            Same(a.Fe, b.Fe) && Same(a.FeO, b.FeO) && Same(a.Fe2O3, b.Fe2O3) &&
            Same(a.CaO, b.CaO) && Same(a.SiO2, b.SiO2) && Same(a.MgO, b.MgO) &&
            Same(a.Al2O3, b.Al2O3) && Same(a.TiO2, b.TiO2) && Same(a.MnO, b.MnO) &&
            Same(a.P, b.P) && Same(a.S, b.S) && Same(a.Zn, b.Zn) &&
            Same(a.LossOnIgnition, b.LossOnIgnition) && Same(a.H2O, b.H2O) && Same(a.Cr, b.Cr);

        var actualTotal = basePeriod.IronOreMaterials.Sum(x => x.Amount);
        var projectTotal = project.IronOreMaterials.Sum(x => x.Amount);
        if (!double.IsFinite(actualTotal) || actualTotal <= 0.0 ||
            !Same(projectTotal, 1.0) ||
            basePeriod.IronOreMaterials.Count != project.IronOreMaterials.Count ||
            basePeriod.Fluxes.Count != project.Fluxes.Count)
            return false;

        // WinForms допускает сортировку строк по заголовку столбца. Порядок
        // строк не является физическим параметром доменной шихты: сравнение
        // по индексам ошибочно отключало режим нулевого отклонения после
        // сортировки только одной из таблиц. При одинаковом наименовании
        // дополнительно сопоставляем расходы (проектные доли пропорциональны
        // базовым расходам), не изменяя порядок исходных коллекций.
        var baseOres = basePeriod.IronOreMaterials
            .OrderBy(x => x.Name, StringComparer.Ordinal).ThenBy(x => x.Amount).ToArray();
        var projectOres = project.IronOreMaterials
            .OrderBy(x => x.Name, StringComparer.Ordinal).ThenBy(x => x.Amount).ToArray();
        for (var i = 0; i < baseOres.Length; i++)
        {
            var b = baseOres[i];
            var p = projectOres[i];
            if (!string.Equals(b.Name, p.Name, StringComparison.Ordinal) ||
                !Same(b.Amount / actualTotal, p.Amount) ||
                !Same(b.Reducibility, p.Reducibility) ||
                !Same(b.MoisturePct, p.MoisturePct) ||
                !SameComposition(b.Composition, p.Composition)) return false;
        }
        var baseFluxes = basePeriod.Fluxes
            .OrderBy(x => x.Name, StringComparer.Ordinal).ThenBy(x => x.Amount).ToArray();
        var projectFluxes = project.Fluxes
            .OrderBy(x => x.Name, StringComparer.Ordinal).ThenBy(x => x.Amount).ToArray();
        for (var i = 0; i < baseFluxes.Length; i++)
        {
            var b = baseFluxes[i];
            var p = projectFluxes[i];
            if (!string.Equals(b.Name, p.Name, StringComparison.Ordinal) ||
                !Same(b.Amount, p.Amount) ||
                !SameComposition(b.Composition, p.Composition)) return false;
        }

        var cb = basePeriod.Coke;
        var cp = project.Coke;
        var bb = basePeriod.Blast;
        var bp = project.Blast;
        var ib = basePeriod.HotMetal;
        var ip = project.HotMetal;
        return Same(basePeriod.DustKgPerTHm, project.DustKgPerTHm) &&
            Same(basePeriod.HotMetalTemperatureC, project.HotMetalTemperatureC) &&
            Same(bb.PressureAti, bp.PressureAti) && Same(bb.TemperatureC, bp.TemperatureC) &&
            Same(bb.HumidityGm3, bp.HumidityGm3) && Same(bb.OxygenPct, bp.OxygenPct) &&
            Same(bb.NaturalGasM3PerTHm, bp.NaturalGasM3PerTHm) &&
            Same(ib.Si, ip.Si) && Same(ib.Mn, ip.Mn) && Same(ib.C, ip.C) && Same(ib.P, ip.P) &&
            Same(cb.AshPct, cp.AshPct) && Same(cb.SulfurPct, cp.SulfurPct) &&
            Same(cb.VolatilesPct, cp.VolatilesPct) && Same(cb.DurabilityM25, cp.DurabilityM25) &&
            Same(cb.AbrasionM10, cp.AbrasionM10) && Same(cb.HotStrength, cp.HotStrength) &&
            Same(cb.Reactivity, cp.Reactivity) && Same(cb.FractionOver80, cp.FractionOver80) &&
            SameComposition(cb.AshComposition, cp.AshComposition);
    }
}
