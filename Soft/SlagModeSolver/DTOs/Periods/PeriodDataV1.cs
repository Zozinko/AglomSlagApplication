using System.Text.Json;
using System.Text.Json.Serialization;

namespace SlagModeSolver.DTOs.Periods;

// Unknown imported fields survive a read/edit/write round trip.
public abstract class ExtensibleDataV1
{
    [JsonExtensionData]
    public Dictionary<string, JsonElement>? ExtensionData { get; set; }
}

public sealed class ChemicalCompositionV1 : ExtensibleDataV1
{
    public double? Fe { get; set; }
    public double? FeO { get; set; }
    public double? Fe2O3 { get; set; }
    public double? SiO2 { get; set; }
    public double? Al2O3 { get; set; }
    public double? CaO { get; set; }
    public double? MgO { get; set; }
    public double? MnO { get; set; }
    public double? TiO2 { get; set; }
    public double? P { get; set; }
    public double? S { get; set; }
    public double? Zn { get; set; }
    public double? LossOnIgnition { get; set; }
    public double? H2O { get; set; }
    public double? Cr { get; set; }
}

public sealed class BlastParametersV1 : ExtensibleDataV1
{
    public double? FlowM3Min { get; set; }
    public double? PressureAti { get; set; }
    public double? TemperatureC { get; set; }
    public double? HumidityGm3 { get; set; }
    public double? OxygenPct { get; set; }
    public double? NaturalGasM3PerTHm { get; set; }
}

public sealed class TopGasCompositionV1 : ExtensibleDataV1
{
    public double? CO { get; set; }
    public double? CO2 { get; set; }
    public double? H2 { get; set; }
}

public sealed class HotMetalCompositionV1 : ExtensibleDataV1
{
    public double? Si { get; set; }
    public double? S { get; set; }
    public double? Mn { get; set; }
    public double? C { get; set; }
    public double? P { get; set; }
    public double? Ti { get; set; }
    public double? Cr { get; set; }
}

public sealed class SlagCompositionV1 : ExtensibleDataV1
{
    public double? CaO { get; set; }
    public double? SiO2 { get; set; }
    public double? Al2O3 { get; set; }
    public double? MgO { get; set; }
    public double? S { get; set; }
    public double? TiO2 { get; set; }
    public double? MnO { get; set; }
    public double? FeO { get; set; }
}

public sealed class CokeDataV1 : ExtensibleDataV1
{
    public double? RateKgPerTHm { get; set; }
    public double? AshPct { get; set; }
    public double? SulfurPct { get; set; }
    public double? VolatilesPct { get; set; }
    public double? DurabilityM25 { get; set; }
    public double? AbrasionM10 { get; set; }
    public double? HotStrength { get; set; }
    public double? Reactivity { get; set; }
    public double? FractionOver80 { get; set; }
    public ChemicalCompositionV1 AshComposition { get; set; } = new();
}

public sealed class PeriodDataV1 : ExtensibleDataV1
{
    public double? ProductivityTDay { get; set; }
    public double? SlagRateKgPerTHm { get; set; }
    public double? DustKgPerTHm { get; set; }
    public double? HotMetalTemperatureC { get; set; }
    public string Name { get; set; } = string.Empty;
    public BlastParametersV1 Blast { get; set; } = new();
    public TopGasCompositionV1 TopGas { get; set; } = new();
    public HotMetalCompositionV1 HotMetal { get; set; } = new();
    public SlagCompositionV1 Slag { get; set; } = new();
    public CokeDataV1 Coke { get; set; } = new();
    public List<MaterialDataV1> IronOreMaterials { get; set; } = [];
    public List<MaterialDataV1> Fluxes { get; set; } = [];
}

public sealed class MaterialDataV1 : ExtensibleDataV1
{
    public double? Amount { get; set; }
    public double? MoisturePct { get; set; }
    public double? Reducibility { get; set; }
    public string RowId { get; set; } = string.Empty;
    public int? ComponentGuideId { get; set; }
    public string Name { get; set; } = string.Empty;
    public ChemicalCompositionV1 Composition { get; set; } = new();
}

public sealed class DiagnosticLimitsV1 : ExtensibleDataV1
{
    public double? MinViscosity1450 { get; set; }
    public double? NormalViscosity1450 { get; set; }
    public double? MaxViscosity1450 { get; set; }
    public double? MaxGradient7To25 { get; set; }
    public double? MaxGradient1400To1500 { get; set; }
    public double? DustFeOPct { get; set; }
}

public sealed class ProjectBlastInputsV1 : ExtensibleDataV1
{
    public double? PressureAti { get; set; }
    public double? TemperatureC { get; set; }
    public double? HumidityGm3 { get; set; }
    public double? OxygenPct { get; set; }
    public double? NaturalGasM3PerTHm { get; set; }
}

public sealed class ProjectHotMetalInputsV1 : ExtensibleDataV1
{
    public double? Si { get; set; }
    public double? Mn { get; set; }
    public double? C { get; set; }
    public double? P { get; set; }
    public double? Ti { get; set; }
    public double? Cr { get; set; }
}

public sealed class ProjectCokeInputsV1 : ExtensibleDataV1
{
    public double? AshPct { get; set; }
    public double? SulfurPct { get; set; }
    public double? VolatilesPct { get; set; }
    public double? DurabilityM25 { get; set; }
    public double? AbrasionM10 { get; set; }
    public double? HotStrength { get; set; }
    public double? Reactivity { get; set; }
    public double? FractionOver80 { get; set; }
    public ChemicalCompositionV1 AshComposition { get; set; } = new();
}

public sealed class ProjectInputsV1 : ExtensibleDataV1
{
    public double? DustKgPerTHm { get; set; }
    public double? HotMetalTemperatureC { get; set; }
    public ProjectBlastInputsV1 Blast { get; set; } = new();
    public ProjectHotMetalInputsV1 HotMetal { get; set; } = new();
    public ProjectCokeInputsV1 Coke { get; set; } = new();
    public List<MaterialDataV1> IronOreMaterials { get; set; } = [];
    public List<MaterialDataV1> Fluxes { get; set; } = [];
}
