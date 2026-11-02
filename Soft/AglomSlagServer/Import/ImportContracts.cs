using System.Text.Json;
using ReportImport;

namespace AglomSlagServer.Import;

public sealed record ImportError(string Code, string Message, string? Period = null,
    string? Source = null, string? RowId = null, IReadOnlyList<string>? MissingFields = null);
public sealed record ImportFailure(string Code, string Message, IReadOnlyList<ImportError> Errors);
public sealed class ImportRequestException(int status, string code, string message, IReadOnlyList<ImportError>? errors = null)
    : Exception(message)
{
    public int Status { get; } = status;
    public ImportFailure Failure { get; } = new(code, message, errors ?? []);
}
public sealed record ImportSourceMetadata(string SourceId, int BfId, string FileName, string FileFormat,
    string FileSha256, long FileBytes, bool UseAgglomerateScreeningsProxy);
public sealed record ImportMonthReceipt(string Period, string DatePrecision, int VariantId, bool Repeated,
    Guid OriginalBatchId, JsonElement Report);
public sealed record ImportReceipt(Guid BatchId, DateTime CreatedAt, ImportSourceMetadata Source,
    IReadOnlyList<ImportMonthReceipt> Months);

internal sealed record ParsedMonth(DateOnly Month, MonthImportResult Report, string RawJson, string CanonicalJson, string CanonicalSha256);
