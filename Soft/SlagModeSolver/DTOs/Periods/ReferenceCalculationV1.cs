namespace SlagModeSolver.DTOs.Periods;
public sealed record PolythermPointV1(double TemperatureC, double ViscosityPoise);
public sealed record CalculationDiagnosticV1(string Severity, string Code, string Path, string Message);
public sealed record PeriodDeltaV1(string Path, string Unit, double BaseValue, double ProjectValue, double Delta);
public sealed record CoefficientMetadataV1(string Group, string Key, string Label, string Unit, string Description);
public sealed record ReferenceSettingsPresetV1(
    string Id, string Description, FactorCoefficientsV1 Coefficients, DiagnosticLimitsV1 Limits,
    string ModelVersion, IReadOnlyList<CoefficientMetadataV1> CoefficientCatalog);
public sealed class ReferenceCalculationResultV1
{
    public required string ModelVersion { get; init; }
    public required string InputHash { get; init; }
    public string ResultJson { get; set; } = string.Empty;
    public required ScenarioSnapshotV1 InputSnapshot { get; init; }
    public required PeriodCalculationResultV1 Base { get; init; }
    public PeriodCalculationResultV1? Project { get; init; }
    public PeriodDataV1? CalculatedProject { get; init; }
    public double? CalculatedProjectHotMetalFe { get; init; }
    public required IReadOnlyList<PeriodDeltaV1> Deltas { get; init; }
    public required IReadOnlyList<CalculationDiagnosticV1> Diagnostics { get; init; }
}

public sealed record SlagPropertiesV1(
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
    IReadOnlyList<PolythermPointV1> Polytherm);

public sealed record MaterialBalanceResultV1(
    double OreRate,
    SlagCompositionV1 Slag,
    double SlagMass,
    ChemicalCompositionV1 WeightedOreComposition,
    double SulfurInputKgPerTHm,
    double TitaniumDistributionToHotMetal);

public sealed record PrimarySlagResultV1(
    double StartMeltingTemperature,
    double MeltingTemperature,
    double LowerCohesiveZoneTemperature,
    double MeanProductsTemperature,
    double CohesiveZoneHeight,
    double DirectReductionDegree,
    double ViscosityAtStart,
    double ViscosityAtLowerBoundary,
    double CrystallizationTemperature,
    SlagCompositionV1 StartComposition,
    SlagCompositionV1 LowerComposition,
    IReadOnlyList<PolythermPointV1> Polytherm);

public sealed record PeriodCalculationResultV1(
    MaterialBalanceResultV1 Balance,
    SlagCompositionV1 EffectiveSlag,
    SlagPropertiesV1 FinalSlag,
    PrimarySlagResultV1 PrimarySlag,
    string DiagnosticText);

public sealed record TechEconomicResultV1(double CokeRate, double Productivity);
