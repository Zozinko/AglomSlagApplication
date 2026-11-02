namespace DBStructure.Entities.SlagMode;

/// <summary>One accepted upload. Original bytes are never returned by the report API.</summary>
public sealed class ImportBatch
{
    public Guid BatchId { get; set; }
    public int UserId { get; set; }
    public int BfId { get; set; }
    public string SourceId { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
    public string FileName { get; set; } = string.Empty;
    public string FileFormat { get; set; } = string.Empty;
    public string FileSha256 { get; set; } = string.Empty;
    public byte[] OriginalBytes { get; set; } = [];
    public bool UseAgglomerateScreeningsProxy { get; set; }
    public BlastFurnace BlastFurnace { get; set; } = null!;
    public List<ImportBatchItem> Items { get; set; } = [];
}
