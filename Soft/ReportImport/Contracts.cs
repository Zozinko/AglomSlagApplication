using SlagModeSolver.DTOs.Periods;
using System.Text.Json.Serialization;

namespace ReportImport;

public sealed record ImportOptions(bool UseAgglomerateScreeningsProxy = false);

// Request-only authority: never accepted from an uploaded monthly document.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ImportCorrection(string Period, string Field, string? RowId, double Value, string? Reason = null);

public sealed record AppliedImportCorrection(string Period, string Field, string? RowId, double Value,
    string? Reason, double? OriginalValue);

// The limits apply to the file, archive metadata and actual decompressed reads.
public static class ImportLimits
{
    public const long MaxFileBytes = 32L * 1024 * 1024;
    public const int MaxEntries = 4096;
    public const long MaxExpandedBytes = 128L * 1024 * 1024;
    public const long MaxXmlBytes = 32L * 1024 * 1024;
}

public sealed class MonthImportResult : ExtensibleDataV1
{
    public string SchemaVersion { get; set; } = MonthlyReportJson.Schema;
    public string Period { get; set; } = string.Empty;
    public string DatePrecision { get; set; } = "month";
    public string Furnace { get; set; } = "ДП-1 ММК";
    public string SourceWorkbook { get; set; } = string.Empty;
    public string SourceSheet { get; set; } = "Шлак";
    public string? WorkbookSha256 { get; set; }
    public string TemplateVersion { get; set; } = "mmk-dp1-report.v1";
    public string UserComment { get; set; } = string.Empty;
    public PeriodDataV1 BasePeriod { get; set; } = new();
    // Legacy address strings remain readable and survive monthly JSON exchange.
    public Dictionary<string, string> Provenance { get; set; } = [];
    public List<FieldSource> CellSources { get; set; } = [];
    public List<ReportImportIssue> Issues { get; set; } = [];
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<AppliedImportCorrection>? Corrections { get; set; }
    [JsonIgnore]
    public bool HasBlockingIssues => Issues.Any(i => i.Severity == "Blocking");
}

public sealed class FieldSource : ExtensibleDataV1
{
    public string Field { get; set; } = string.Empty;
    public string? RowId { get; set; }
    public string Origin { get; set; } = "source";
    public string? RuleId { get; set; }
    public string Unit { get; set; } = string.Empty;
    public List<SourceCell> Cells { get; set; } = [];
}

public sealed class SourceCell : ExtensibleDataV1
{
    public string Sheet { get; set; } = string.Empty;
    public string Address { get; set; } = string.Empty;
    public string? RawValue { get; set; }
    public string? Formula { get; set; }
    public bool HasFormula { get; set; }
    // number / blank / missingFormulaCache / excelError / invalidNumber
    public string Status { get; set; } = "blank";
}

public sealed class ReportImportIssue : ExtensibleDataV1
{
    public string Severity { get; set; } = "Warning";
    public string Code { get; set; } = string.Empty;
    public string? RowId { get; set; }
    public string MaterialName { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string Source { get; set; } = string.Empty;
    public List<string> MissingFields { get; set; } = [];
}
