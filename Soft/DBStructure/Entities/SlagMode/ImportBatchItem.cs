namespace DBStructure.Entities.SlagMode;

public sealed class ImportBatchItem
{
    public Guid BatchId { get; set; }
    public DateOnly Month { get; set; }
    public int VariantId { get; set; }
    public bool Repeated { get; set; }
    public ImportBatch Batch { get; set; } = null!;
    public ImportedMonth ImportedMonth { get; set; } = null!;
}
