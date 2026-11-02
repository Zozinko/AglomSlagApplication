using SlagModeSolver.DTOs.Periods;

namespace AglomSlagServer.Types.Outputs;

public sealed class VariantHistoryOutput
{
    public int VariantId { get; set; }
    public int Revision { get; set; }
    public DateTime ChangedAt { get; set; }
    public string Operation { get; set; } = string.Empty;
    public string MetadataJson { get; set; } = string.Empty;
    public string? SnapshotJson { get; set; }
    public string ComponentsJson { get; set; } = string.Empty;
    public CalculationSnapshotV1? Calculation { get; set; }
}
