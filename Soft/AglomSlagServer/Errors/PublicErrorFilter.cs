using DBStructure.Exceptions;
using HotChocolate.Execution;
using Npgsql;

namespace AglomSlagServer.Errors;

public sealed class PublicErrorFilter(ILogger<PublicErrorFilter> logger, IHostEnvironment environment) : IErrorFilter
{
    public IError OnError(IError error)
    {
        if (error.Exception is not { } exception) return error;
        var expected = SafeErrorDiagnostics.Find<ApiException>(exception);
        var imported = SafeErrorDiagnostics.Find<ImportedDataWriteException>(exception);
        var version = SafeErrorDiagnostics.Find<VariantVersionConflictException>(exception);
        var concurrency = SafeErrorDiagnostics.Find<Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException>(exception);
        var history = SafeErrorDiagnostics.Find<VariantHistoryReadOnlyException>(exception);
        var postgres = SafeErrorDiagnostics.Find<PostgresException>(exception);
        var (code, message) = expected is not null
            ? (expected.Code, expected.Message)
            : imported is not null
                ? (imported.Code, imported.Message)
            : version is not null || concurrency is not null
                ? (VariantVersionConflictException.PublicCode, "Вариант уже изменён или удалён. Загрузите актуальную версию и повторите действие.")
            : history is not null
                ? (VariantHistoryReadOnlyException.PublicCode, history.Message)
            : postgres?.SqlState is PostgresErrorCodes.ForeignKeyViolation or PostgresErrorCodes.UniqueViolation
                ? (PublicErrorCodes.ReferenceConflict, "Операция конфликтует со связанными данными.")
                : (PublicErrorCodes.InternalError, "Внутренняя ошибка сервера.");

        logger.LogWarning("GraphQL request failed: {Code}; exception type {ExceptionType}; SQLSTATE {SqlState}",
            code, exception.GetType().Name, SafeErrorDiagnostics.SqlState(exception));

        // Build afresh: Development diagnostics must not copy raw messages or stack traces.
        var result = ErrorBuilder.New().SetMessage(message).SetCode(code);
        if (error.Path is not null) result.SetPath(error.Path);
        if (error.Locations is not null)
            foreach (var location in error.Locations) result.AddLocation(location);
        if (environment.IsDevelopment())
        {
            result.SetExtension("exceptionType", exception.GetType().Name);
            result.SetExtension("sqlState", SafeErrorDiagnostics.SqlState(exception));
        }
        return result.Build();
    }
}

