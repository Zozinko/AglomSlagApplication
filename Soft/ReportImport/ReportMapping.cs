using SlagModeSolver.DTOs.Periods;

namespace ReportImport;

internal sealed record ScalarField(string Path, string Sheet, int Row, string Unit);

internal static class ReportMapping
{
    public static readonly ScalarField[] Scalars =
    [
        new("ProductivityTDay", "Отчетные данные", 17, "t/day"),
        new("SlagRateKgPerTHm", "Шлак", 8, "kg/t hot metal"),
        new("DustKgPerTHm", "Шлак", 9, "kg/t hot metal"),
        new("HotMetalTemperatureC", "Шлак", 51, "C"),
        new("Blast.FlowM3Min", "Отчетные данные", 28, "m3/min"),
        new("Blast.PressureAti", "Шлак", 10, "atm (basis unconfirmed)"),
        new("Blast.TemperatureC", "Отчетные данные", 29, "C"),
        new("Blast.HumidityGm3", "Шлак", 11, "g/m3"),
        new("Blast.OxygenPct", "Шлак", 12, "volume %"),
        new("Blast.NaturalGasM3PerTHm", "Шлак", 13, "m3/t hot metal"),
        new("TopGas.CO", "Отчетные данные", 51, "volume %"),
        new("TopGas.CO2", "Отчетные данные", 50, "volume %"),
        new("TopGas.H2", "Отчетные данные", 52, "volume %"),
        new("HotMetal.Si", "Шлак", 14, "mass %"),
        new("HotMetal.S", "Шлак", 15, "mass %"),
        new("HotMetal.Mn", "Шлак", 16, "mass %"),
        new("HotMetal.C", "Шлак", 17, "mass %"),
        new("HotMetal.P", "Шлак", 18, "mass %"),
        new("HotMetal.Ti", "Шлак", 19, "mass %"),
        new("Slag.CaO", "Шлак", 20, "mass %"),
        new("Slag.SiO2", "Шлак", 21, "mass %"),
        new("Slag.Al2O3", "Шлак", 22, "mass %"),
        new("Slag.MgO", "Шлак", 23, "mass %"),
        new("Slag.S", "Шлак", 24, "mass %"),
        new("Slag.TiO2", "Шлак", 25, "mass %"),
        new("Slag.MnO", "Отчетные данные", 73, "mass %"),
        new("Slag.FeO", "Отчетные данные", 74, "mass %"),
        new("Coke.RateKgPerTHm", "Шлак", 50, "kg/t hot metal"),
        new("Coke.AshPct", "Шлак", 385, "mass %"),
        new("Coke.SulfurPct", "Шлак", 386, "mass %"),
        new("Coke.VolatilesPct", "Шлак", 387, "mass %"),
        new("Coke.DurabilityM25", "Отчетные данные", 82, "mass %"),
        new("Coke.AbrasionM10", "Отчетные данные", 84, "mass %"),
        new("Coke.HotStrength", "Отчетные данные", 85, "mass %"),
        new("Coke.Reactivity", "Отчетные данные", 86, "mass %"),
        new("Coke.FractionOver80", "Отчетные данные", 87, "mass %"),
        new("Coke.AshComposition.Fe", "Шлак", 388, "mass %"),
        new("Coke.AshComposition.CaO", "Шлак", 389, "mass %"),
        new("Coke.AshComposition.SiO2", "Шлак", 390, "mass %"),
        new("Coke.AshComposition.Al2O3", "Шлак", 391, "mass %"),
        new("Coke.AshComposition.MgO", "Шлак", 392, "mass %"),
        new("Coke.AshComposition.P", "Шлак", 393, "mass %"),
    ];
    public static readonly string[] OreFields =
        ["Fe", "FeO", "Fe2O3", "SiO2", "Al2O3", "CaO", "MgO", "P", "S", "MnO", "ZnO", "LossOnIgnition", "H2O", "TiO2", "Cr"];
    public static readonly string[] FluxFields =
        ["CaO", "SiO2", "Al2O3", "MgO", "TiO2", "MnO", "P", "S", "LossOnIgnition"];
    public static readonly string[] OreKeys =
        ["af2", "af3", "af4", "af5", "uncleaned-agglomerate", "pit-agglomerate", "sokol-pellets", "kostom-pellets",
         "lebedinsky-pellets", "kachkanar-pellets", "mikhailovsky-pellets", "welding-slag", "korolek", "blast-additive",
         "mikhailovsky-ore", "zhairem-manganese-ore", "agglomerate-screenings", "nizgulov-manganese-ore"];
    public static readonly string[] FluxKeys = ["limestone", "fluorspar", "quartzite", "fractionated-slag"];

    // Only paths from this fixed internal map are accessed, never uploaded field names.
    public static double? Get(object target, string path)
    {
        var parts = path.Split('.');
        foreach (var part in parts[..^1]) target = target.GetType().GetProperty(part)!.GetValue(target)!;
        return (double?)target.GetType().GetProperty(parts[^1])!.GetValue(target);
    }
    public static void Set(object target, string path, double? value)
    {
        var parts = path.Split('.');
        foreach (var part in parts[..^1]) target = target.GetType().GetProperty(part)!.GetValue(target)!;
        target.GetType().GetProperty(parts[^1])!.SetValue(target, value);
    }
    public static string MaterialName(bool ore, int index)
    {
        var row = ReportTemplate.Rows["Шлак"].Single(x => x.Row == (ore ? 26 : 45) + index);
        return row.Label[(ore ? "Расход материала — ".Length : "Расход флюса — ".Length)..].Trim();
    }
    public static string RowId(bool ore, int index) => $"mmk.dp1.{(ore ? "ore" : "flux")}.{(ore ? OreKeys : FluxKeys)[index]}";
}
