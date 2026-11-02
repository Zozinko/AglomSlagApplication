namespace DBStructure.Entities.SlagMode;

/// <summary>Immutable import identity and evidence, separate from the full physical snapshot.</summary>
public sealed class ImportedMonth
{
    public int VariantId { get; set; }
    public int UserId { get; set; }
    public int BfId { get; set; }
    public string SourceId { get; set; } = string.Empty;
    public DateOnly Month { get; set; }
    public Guid FirstBatchId { get; set; }
    public string RawMonthJson { get; set; } = string.Empty;
    public string CanonicalJson { get; set; } = string.Empty;
    public string CanonicalSha256 { get; set; } = string.Empty;
    public CalcVariant Variant { get; set; } = null!;
    public ImportBatch FirstBatch { get; set; } = null!;
}
