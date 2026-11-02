namespace SlagModeSolver.DTOs.Periods;

// Explicit result supplied by calculatePeriodPair; saving never recalculates it.
public sealed class CalculationSnapshotV1
{
    public string ModelVersion { get; set; } = string.Empty;
    public string InputHash { get; set; } = string.Empty;
    public string ResultJson { get; set; } = string.Empty;
}
