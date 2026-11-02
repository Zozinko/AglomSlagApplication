namespace DBStructure.Exceptions;

public enum ImportedDataWriteReason
{
    ReadOnly,
    DeleteForbidden
}

/// <summary>A persisted imported variant and its component snapshots are immutable.</summary>
public sealed class ImportedDataWriteException(ImportedDataWriteReason reason) : InvalidOperationException(
    reason == ImportedDataWriteReason.DeleteForbidden
        ? "Удаление импортированного оригинала или его компонентов запрещено."
        : "Импортированный оригинал и его компоненты доступны только для чтения.")
{
    public ImportedDataWriteReason Reason { get; } = reason;
    public string Code => Reason == ImportedDataWriteReason.DeleteForbidden
        ? "IMPORTED_DATA_DELETE_FORBIDDEN"
        : "IMPORTED_DATA_READ_ONLY";
}
