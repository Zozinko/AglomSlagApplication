using SlagModeSolver.DTOs.Periods;

namespace SlagModeSolver;

public static partial class ReferencePeriodCalculator
{
    // Exact defaults from AgxDocument.DefaultCoefficients and DiagnosticLimits.
    // Returned only on explicit request; never auto-applied to input snapshots.
    public static ReferenceSettingsPresetV1 ReferenceDefaultSettings() => new(
        "reference-default-v1",
        "Стартовый preset референса: замещение газа 0.7; исторический контроль использует отдельные 0.8 и другие пределы.",
        new FactorCoefficientsV1
        {
            Version = "reference-default-v1",
            Coke =
            [
                new() { Key = "Quartzite", Value = 0.0 },
                new() { Key = "RawLimestone", Value = 0.0 },
                new() { Key = "NaturalGasReplacement", Value = 0.7 },
                new() { Key = "HotBlast", Value = 0.028 },
                new() { Key = "OreFe", Value = 0.9 },
                new() { Key = "HotMetalSi", Value = 0.0 },
                new() { Key = "CokeAsh", Value = 0.0 },
                new() { Key = "M25", Value = 0.0 },
                new() { Key = "M10", Value = 0.0 },
                new() { Key = "Humidity", Value = 0.15 },
                new() { Key = "HotStrength", Value = 0.0 },
                new() { Key = "Reactivity", Value = 0.0 },
                new() { Key = "Fraction80", Value = 0.0 },
                new() { Key = "Reducibility", Value = 0.0 },
            ],
            Productivity =
            [
                new() { Key = "Quartzite", Value = 0.0 },
                new() { Key = "RawLimestone", Value = 0.0 },
                new() { Key = "HotBlast", Value = 0.028 },
                new() { Key = "OreFe", Value = 1.7 },
                new() { Key = "HotStrength", Value = 0.0 },
                new() { Key = "Reactivity", Value = 0.0 },
                new() { Key = "Reducibility", Value = 0.0 },
                new() { Key = "Fraction80", Value = 0.0 },
                new() { Key = "HotMetalSi", Value = 0.0 },
                new() { Key = "CokeAsh", Value = 0.0 },
                new() { Key = "M25", Value = 0.0 },
                new() { Key = "M10", Value = 0.0 },
                new() { Key = "Humidity", Value = 0.06 },
                new() { Key = "Oxygen", Value = 2.4 },
            ],
        },
        new DiagnosticLimitsV1
        {
            MinViscosity1450 = 2, NormalViscosity1450 = 4, MaxViscosity1450 = 8,
            MaxGradient7To25 = 0.5, MaxGradient1400To1500 = 8, DustFeOPct = 50
        }, ModelVersion, CoefficientCatalog());
}
