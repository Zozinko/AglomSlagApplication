using System.Text.Json;
using AglomSlagServer.Errors;
using Microsoft.AspNetCore.Http.Features;

namespace AglomSlagServer.Scenarios;

public static class ScenarioImportEndpoints
{
    public static IServiceCollection AddScenarioImportServices(this IServiceCollection services) => services.AddScoped<ScenarioImportService>();
    public static IEndpointRouteBuilder MapScenarioImportEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapPost("/api/scenarios/import", PostAsync).RequireAuthorization();
        return routes;
    }
    private static async Task<IResult> PostAsync(HttpContext http, ScenarioImportService service)
    {
        try
        {
            const int limit = 32 * 1024 * 1024;
            var feature = http.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (feature is { IsReadOnly: false }) feature.MaxRequestBodySize = limit;
            if (!http.Request.HasJsonContentType()) return Results.Json(new { code = "VALIDATION_FAILED", message = "Требуется JSON." }, statusCode: 400);
            using var buffer = new MemoryStream();
            var bytes = new byte[81920];
            int count;
            while ((count = await http.Request.Body.ReadAsync(bytes, http.RequestAborted)) > 0)
            {
                if (buffer.Length + count > limit) return Results.StatusCode(413);
                await buffer.WriteAsync(bytes.AsMemory(0, count), http.RequestAborted);
            }
            using var json = JsonDocument.Parse(buffer.ToArray());
            var root = json.RootElement;
            if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 2 ||
                !root.TryGetProperty("bfId", out var bf) || bf.ValueKind != JsonValueKind.Number || !bf.TryGetInt32(out var id) || !root.TryGetProperty("document", out var document))
                return Results.Json(new { code = "VALIDATION_FAILED", message = "Передайте bfId и document." }, statusCode: 400);
            return Results.Ok(await service.ImportAsync(new(id, document), http.RequestAborted));
        }
        catch (ApiException e) { return Results.Json(new { code = e.Code, message = e.Message }, statusCode: e.Code == PublicErrorCodes.ReferenceNotFound ? 404 : 422); }
        catch (JsonException) { return Results.Json(new { code = "VALIDATION_FAILED", message = "Повреждённый JSON сценария." }, statusCode: 400); }
        catch (BadHttpRequestException e) when (e.StatusCode == 413) { return Results.StatusCode(413); }
        catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested) { throw; }
        catch (Exception e)
        {
            http.RequestServices.GetRequiredService<ILogger<ScenarioImportService>>().LogError("Scenario import failed; exception type {Type}; SQLSTATE {SqlState}", e.GetType().Name, SafeErrorDiagnostics.SqlState(e));
            return Results.Json(new { code = "SCENARIO_IMPORT_FAILED", message = "Не удалось восстановить набор. Частичные записи не сохранены." }, statusCode: 500);
        }
    }
}
