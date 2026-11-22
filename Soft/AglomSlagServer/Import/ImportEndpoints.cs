using System.Globalization;
using System.Text.Json;
using AglomSlagServer.Auth;
using AglomSlagServer.Errors;
using Microsoft.AspNetCore.Http.Features;
using ReportImport;

namespace AglomSlagServer.Import;

public static class ImportEndpoints
{
    public static IServiceCollection AddImportServices(this IServiceCollection services)
        => services.AddScoped<ImportService>();

    public static IEndpointRouteBuilder MapImportEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/api/imports/specification", () => Results.Content(PreviewSpecification.GetPreviewSpecificationJson(), "application/json")).RequireAuthorization();
        routes.MapPost("/api/imports", PostAsync).RequireAuthorization().DisableAntiforgery();
        routes.MapGet("/api/imports/{batchId:guid}", GetAsync).RequireAuthorization();
        return routes;
    }

    private static async Task<IResult> PostAsync(HttpContext http, ImportService service)
    {
        try
        {
            var bodySize = http.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (bodySize is { IsReadOnly: false }) bodySize.MaxRequestBodySize = ImportLimits.MaxFileBytes + 1024 * 1024;
            if (!http.Request.HasFormContentType || !http.Request.ContentType!.StartsWith("multipart/form-data", StringComparison.OrdinalIgnoreCase))
                throw BadRequest("Требуется multipart/form-data с исходным файлом.");
            var form = await http.Request.ReadFormAsync(new FormOptions
            {
                MultipartBodyLengthLimit = ImportLimits.MaxFileBytes,
                ValueLengthLimit = 64 * 1024
            }, http.RequestAborted);
            if (form.Files.Count != 1 || form.Files[0].Name != "file")
                throw BadRequest("Передайте один исходный файл в поле file.");
            var file = form.Files[0];
            if (file.Length <= 0 || file.Length > ImportLimits.MaxFileBytes)
                throw new ImportRequestException(413, "IMPORT_FILE_LIMIT", "Исходный файл пуст или превышает 32 МиБ.");
            var allowed = new HashSet<string>(["bfId", "periods", "useAgglomerateScreeningsProxy", "corrections"], StringComparer.Ordinal);
            if (form.Keys.Any(key => !allowed.Contains(key)))
                throw BadRequest("Неизвестные поля запроса. Владельца, источник и признак импорта назначает сервер.");
            string Field(string key) => form.TryGetValue(key, out var values) && values.Count == 1 && !string.IsNullOrWhiteSpace(values[0])
                ? values[0]! : throw BadRequest($"Требуется одно значение поля {key}.");
            if (!int.TryParse(Field("bfId"), NumberStyles.Integer, CultureInfo.InvariantCulture, out var bfId))
                throw BadRequest("bfId должен быть целым идентификатором существующей печи.");
            if (!bool.TryParse(Field("useAgglomerateScreeningsProxy"), out var proxy))
                throw BadRequest("Явно задайте useAgglomerateScreeningsProxy=true или false.");
            var periods = JsonSerializer.Deserialize<List<string>>(Field("periods"))
                ?? throw BadRequest("periods должен быть JSON-массивом месяцев ГГГГ-ММ.");
            IReadOnlyList<ImportCorrection> corrections = [];
            if (form.ContainsKey("corrections"))
            {
                try { corrections = ImportCorrections.ParseRequest(Field("corrections")); }
                catch (Exception ex) when (ex is JsonException or InvalidDataException)
                { throw BadRequest("corrections: ожидается массив {period,field,rowId?,value,reason?} с допустимыми числовыми исправлениями."); }
            }
            await using var input = file.OpenReadStream();
            await using var output = new MemoryStream();
            byte[] buffer = new byte[81920];
            int count;
            while ((count = await input.ReadAsync(buffer, http.RequestAborted)) != 0)
            {
                if (output.Length + count > ImportLimits.MaxFileBytes)
                    throw new ImportRequestException(413, "IMPORT_FILE_LIMIT", "Исходный файл превышает 32 МиБ.");
                await output.WriteAsync(buffer.AsMemory(0, count), http.RequestAborted);
            }
            var receipt = await service.ImportAsync(output.ToArray(), file.FileName, bfId, periods, proxy, http.RequestAborted, corrections);
            return Results.Ok(receipt);
        }
        catch (ImportRequestException ex) { return Results.Json(ex.Failure, statusCode: ex.Status); }
        catch (ApiException ex) { return ApiFailure(ex); }
        catch (JsonException) { return Results.Json(new ImportFailure("IMPORT_REQUEST_INVALID", "periods должен быть JSON-массивом месяцев.", []), statusCode: 400); }
        catch (InvalidDataException) { return Results.Json(new ImportFailure("IMPORT_REQUEST_INVALID", "Некорректный multipart-запрос или превышен лимит поля/файла.", []), statusCode: 400); }
        catch (BadHttpRequestException ex) when (ex.StatusCode == 413)
        { return Results.Json(new ImportFailure("IMPORT_FILE_LIMIT", "Запрос превышает допустимый размер.", []), statusCode: 413); }
        catch (BadHttpRequestException)
        { return Results.Json(new ImportFailure("IMPORT_REQUEST_INVALID", "Не удалось прочитать исходный multipart-запрос.", []), statusCode: 400); }
        catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested) { throw; }
        catch (Exception ex) { return InternalFailure(http, ex); }
    }

    private static async Task<IResult> GetAsync(Guid batchId, HttpContext http, ImportService service)
    {
        try { return Results.Ok(await service.ReadAsync(batchId, http.RequestAborted)); }
        catch (ImportRequestException ex) { return Results.Json(ex.Failure, statusCode: ex.Status); }
        catch (ApiException ex) { return ApiFailure(ex); }
        catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested) { throw; }
        catch (Exception ex) { return InternalFailure(http, ex); }
    }

    private static IResult InternalFailure(HttpContext http, Exception error)
    {
        http.RequestServices.GetRequiredService<ILogger<ImportService>>().LogError(
            "Import request failed; exception type {ExceptionType}; SQLSTATE {SqlState}", error.GetType().Name, SafeErrorDiagnostics.SqlState(error));
        return Results.Json(new ImportFailure("IMPORT_FAILED", "Не удалось выполнить импорт. Выбранный набор не был частично записан.", []), statusCode: 500);
    }

    private static IResult ApiFailure(ApiException error) => Results.Json(new ImportFailure(error.Code, error.Message, []),
        statusCode: error.Code == "AUTH_NOT_AUTHENTICATED" ? 401 : error.Code == PublicErrorCodes.Forbidden ? 403 : 422);
    private static ImportRequestException BadRequest(string message) => new(400, "IMPORT_REQUEST_INVALID", message);
}
