namespace SlagModeSolver.DTOs.Periods;

public enum PeriodKind { Base, Project }
public enum OreAmountMode { KgPerTHm, Fraction }
public enum ValueOrigin { Missing, Measured, UserInput, LegacyUnknown, Assumed, Derived }

public sealed class ScenarioSnapshotV1 : ExtensibleDataV1
{
    public int SchemaVersion { get; set; } = 1;
    public PeriodKind PeriodKind { get; set; }
    public OreAmountMode OreAmountMode { get; set; }
    // Baseline always stores factual ore amounts in kg/t, including for projects.
    public PeriodDataV1 Baseline { get; set; } = new();
    public ProjectInputsV1? ProjectInputs { get; set; }
    public FactorCoefficientsV1 Coefficients { get; set; } = new();
    public DiagnosticLimitsV1 Limits { get; set; } = new();
    public SnapshotSourceV1 Source { get; set; } = new();
    public List<ValueProvenanceV1> Values { get; set; } = [];
    public string? UserComment { get; set; }
}

public sealed class FactorCoefficientsV1 : ExtensibleDataV1
{
    public string? Version { get; set; }
    public List<FactorCoefficientV1> Coke { get; set; } = [];
    public List<FactorCoefficientV1> Productivity { get; set; } = [];
}

public sealed class FactorCoefficientV1 : ExtensibleDataV1
{
    public string Key { get; set; } = string.Empty;
    public double? Value { get; set; }
}

public sealed class SnapshotSourceV1 : ExtensibleDataV1
{
    public string? SourceId { get; set; }
    public string? BatchId { get; set; }
    public string? Period { get; set; }
    public string? DatePrecision { get; set; }
    public string? TemplateVersion { get; set; }
    public string Kind { get; set; } = "manual";
    public string? FileName { get; set; }
    public string? FileSha256 { get; set; }
    public string? Description { get; set; }
    public int? SourceVariantId { get; set; }
    public int? SourceRevision { get; set; }
    public int? ComparisonBaseVariantId { get; set; }
    public int? ComparisonBaseRevision { get; set; }
}

public sealed class ValueProvenanceV1 : ExtensibleDataV1
{
    public string Path { get; set; } = string.Empty;
    public ValueOrigin Origin { get; set; }
    public double? Value { get; set; }
    public string? Reason { get; set; }
}
