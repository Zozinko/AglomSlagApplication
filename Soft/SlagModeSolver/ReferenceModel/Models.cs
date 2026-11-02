// Port of the user-provided and accepted reference. See source-manifest.json.
// Adaptations: namespace/visibility and diagnostic instrumentation; formulas retained.
using System.Text.Json.Serialization;

namespace SlagModeSolver.ReferenceModel;

internal sealed class ChemicalComposition
{
    public double Fe { get; set; }
    public double FeO { get; set; }
    public double Fe2O3 { get; set; }
    public double SiO2 { get; set; }
    public double Al2O3 { get; set; }
    public double CaO { get; set; }
    public double MgO { get; set; }
    public double MnO { get; set; }
    public double TiO2 { get; set; }
    public double P { get; set; }
    public double S { get; set; }
    public double Zn { get; set; }
    public double LossOnIgnition { get; set; }
    public double H2O { get; set; }
    public double Cr { get; set; }
}

internal sealed class BurdenMaterial
{
    public string Name { get; set; } = "";
    public double Amount { get; set; }
    /// <summary>Справочное поле влажности материала для совместимости с историческими файлами.</summary>
    public double MoisturePct { get; set; }
    public double Reducibility { get; set; }
    public ChemicalComposition Composition { get; set; } = new();
}

internal sealed class BlastParameters
{
    public double FlowM3Min { get; set; }
    public double PressureAti { get; set; }
    public double TemperatureC { get; set; }
    public double HumidityGm3 { get; set; }
    public double OxygenPct { get; set; }
    public double NaturalGasM3PerTHm { get; set; }
}

internal sealed class TopGasComposition
{
    public double CO { get; set; }
    public double CO2 { get; set; }
    public double H2 { get; set; }
}

internal sealed class HotMetalComposition
{
    public double Si { get; set; }
    public double S { get; set; }
    public double Mn { get; set; }
    public double C { get; set; }
    public double P { get; set; }
    public double Ti { get; set; }
    public double Fe => Math.Max(0.0, 100.0 - (Si + S + Mn + C + P + Ti));
}

internal sealed class CokeData
{
    public double RateKgPerTHm { get; set; }
    public double AshPct { get; set; }
    public double SulfurPct { get; set; }
    public double VolatilesPct { get; set; }
    public double DurabilityM25 { get; set; }
    public double AbrasionM10 { get; set; }
    public double HotStrength { get; set; }
    public double Reactivity { get; set; }
    public double FractionOver80 { get; set; }
    public ChemicalComposition AshComposition { get; set; } = new();
}

internal sealed class SlagComposition
{
    public double CaO { get; set; }
    public double SiO2 { get; set; }
    public double Al2O3 { get; set; }
    public double MgO { get; set; }
    public double S { get; set; }
    public double TiO2 { get; set; }
    public double MnO { get; set; }
    public double FeO { get; set; }
    // Производный показатель: у незаполненного проектного шлака SiO2 = 0;
    // он не должен попадать в JSON и препятствовать добавлению периода.
    // Само значение NaN в физическом расчете НЕ заменяется придуманным числом.
    [JsonIgnore]
    public double Basicity => Math.Abs(SiO2) < 1e-12 ? double.NaN : CaO / SiO2;
}

internal sealed class PeriodData
{
    public string Name { get; set; } = "Период";
    public double ProductivityTDay { get; set; }
    public double SlagRateKgPerTHm { get; set; }
    public double DustKgPerTHm { get; set; }
    public double HotMetalTemperatureC { get; set; }
    public BlastParameters Blast { get; set; } = new();
    public TopGasComposition TopGas { get; set; } = new();
    public HotMetalComposition HotMetal { get; set; } = new();
    public SlagComposition Slag { get; set; } = new();
    public CokeData Coke { get; set; } = new();
    public List<BurdenMaterial> IronOreMaterials { get; set; } = new();
    public List<BurdenMaterial> Fluxes { get; set; } = new();
}


internal sealed class DiagnosticLimits
{
    public double MinViscosity1450 { get; set; } = 2.0;
    public double NormalViscosity1450 { get; set; } = 4.0;
    public double MaxViscosity1450 { get; set; } = 8.0;
    public double MaxGradient7To25 { get; set; } = 0.50;
    public double MaxGradient1400To1500 { get; set; } = 8.0;
    public double DustFeOPct { get; set; } = 50.0;
}

internal sealed class FactorCoefficients
{
    public Dictionary<string, double> Coke { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    public Dictionary<string, double> Productivity { get; set; } = new(StringComparer.OrdinalIgnoreCase);
}

internal sealed record SlagProperties(
    double Basicity,
    double GeneralizedBasicity,
    double BasicityCaOMgOToSiO2,
    double BasicityCaOMgOToSiO2Al2O3,
    double Eta1400,
    double Eta1450,
    double Eta1500,
    double PolythermA,
    double PolythermB,
    double TempAt7Poise,
    double TempAt25Poise,
    double SlagTemperature,
    double EtaAtSlagTemperature,
    double ViscosityGradient,
    double Gradient1400To1500,
    double SulfurActivityCoefficient,
    double Pco,
    double SulfurDistributionCoefficient,
    IReadOnlyList<(double T, double Eta)> Polytherm);

internal sealed record MaterialBalanceResult(
    double OreRate,
    SlagComposition Slag,
    double SlagMass,
    ChemicalComposition WeightedOreComposition,
    double SulfurInputKgPerTHm,
    double TitaniumDistributionToHotMetal);

internal sealed record PrimarySlagResult(
    double StartMeltingTemperature,
    double MeltingTemperature,
    double LowerCohesiveZoneTemperature,
    double MeanProductsTemperature,
    double CohesiveZoneHeight,
    double DirectReductionDegree,
    double ViscosityAtStart,
    double ViscosityAtLowerBoundary,
    double CrystallizationTemperature,
    SlagComposition StartComposition,
    SlagComposition LowerComposition,
    IReadOnlyList<(double T, double Eta)> Polytherm);

internal sealed record PeriodCalculationResult(
    MaterialBalanceResult Balance,
    SlagComposition EffectiveSlag,
    SlagProperties FinalSlag,
    PrimarySlagResult PrimarySlag,
    string DiagnosticText);

internal sealed record TechEconomicResult(double CokeRate, double Productivity);
