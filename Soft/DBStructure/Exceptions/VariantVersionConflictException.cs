namespace DBStructure.Exceptions;

public sealed class VariantVersionConflictException : InvalidOperationException
{
    public const string PublicCode = "VERSION_CONFLICT";
    public VariantVersionConflictException() : base("Вариант уже изменён или удалён. Загрузите актуальную версию и повторите действие.") { }
}

public sealed class VariantHistoryReadOnlyException : InvalidOperationException
{
    public const string PublicCode = "HISTORY_READ_ONLY";
    public VariantHistoryReadOnlyException() : base("История вариантов доступна только для чтения.") { }
}
