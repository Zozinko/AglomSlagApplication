namespace DBStructure.Entities.SlagMode;

// No FK to CalcVariant: deleting a manual variant preserves its private revisions.
public sealed class VariantHistory
{
    public int VariantId { get; set; }
    public int Revision { get; set; }
    public int OwnerUserId { get; set; }
    public DateTime ChangedAt { get; set; }
    public string Operation { get; set; } = string.Empty;
    public string MetadataJson { get; set; } = string.Empty;
    public string? SnapshotJson { get; set; }
    public string ComponentsJson { get; set; } = string.Empty;
    public string? CalculationJson { get; set; }
}
