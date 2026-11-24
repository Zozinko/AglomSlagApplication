using System.Text.Json;
using System.Text.Json.Serialization;
using AglomGraphQL.Api.Services;
using AglomSlagServer.Errors;
using AglomSlagServer.Types.Inputs;
using DBStructure.DbContexts;
using Microsoft.EntityFrameworkCore;
using Path = System.IO.Path;

namespace AglomSlagServer.Startup;

internal static class AgloChargeSeedBootstrap
{
    private const string SeedId = "aglo-charge-catalog-v1";
    private const string SeedFileSetting = "AGLO_CHARGE_SEED_FILE";
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        RespectRequiredConstructorParameters = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties = false
    };

    public static async Task<bool> RunAsync(IServiceProvider services, IConfiguration configuration,
        IHostEnvironment environment, ILogger logger)
    {
        try
        {
            var contexts = services.GetRequiredService<IDbContextFactory<AgloContext>>();
            await using var db = await contexts.CreateDbContextAsync();
            if (await db.AgloChargeSeedApplications.AnyAsync(x => x.Id == SeedId)) return true;

            var configuredPath = configuration[SeedFileSetting];
            var defaultPath = environment.IsDevelopment()
                ? Path.Combine(environment.ContentRootPath, "..", "..", "baseData", "aglo-charge", "catalog.json")
                : "/app/private/aglo-charge/catalog.json";
            var entries = await ReadAsync(configuredPath, defaultPath, environment.ContentRootPath);
            if (entries is null) return true;

            await using var transaction = await db.Database.BeginTransactionAsync();
            // The unique marker serializes simultaneous starts and rolls back with all catalogue rows.
            var claimed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "AgloChargeSeedApplications" ("Id") VALUES ({SeedId}) ON CONFLICT ("Id") DO NOTHING
                """);
            if (claimed == 0) return true;

            var existing = await db.AgloChargeComponents.AsNoTracking().ToListAsync();
            var existingEntries = existing.Select(AgloChargeCatalogService.Composition).ToHashSet();
            var added = entries.Where(x => !existingEntries.Contains(x))
                .Select(AgloChargeCatalogService.NewEntry).ToArray();
            db.AgloChargeComponents.AddRange(added);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            logger.LogInformation("Aglo charge catalogue seed applied; added {Count} components.", added.Length);
            return true;
        }
        catch (Exception exception) when (exception is JsonException or ApiException or InvalidDataException)
        {
            logger.LogError("Aglo charge catalogue seed is invalid. Verify its JSON and component fields.");
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            logger.LogError("Aglo charge catalogue seed cannot be read. Verify AGLO_CHARGE_SEED_FILE and file access.");
        }
        catch (Exception exception)
        {
            logger.LogError("Aglo charge catalogue seed failed; exception type {ExceptionType}; SQLSTATE {SqlState}",
                exception.GetType().Name, SafeErrorDiagnostics.SqlState(exception));
        }
        return false;
    }

    private static async Task<AgloChargeComponentInput[]?> ReadAsync(string? configuredPath, string defaultPath, string contentRoot)
    {
        var optional = string.IsNullOrEmpty(configuredPath);
        var path = Path.GetFullPath(optional ? defaultPath : configuredPath!, contentRoot);
        try
        {
            await using var file = File.OpenRead(path);
            var input = await JsonSerializer.DeserializeAsync<AgloChargeComponentInput[]>(file, JsonOptions);
            if (input is not { Length: > 0 }) throw new InvalidDataException();
            var entries = input.Select(AgloChargeCatalogService.Validate).ToArray();
            if (entries.Distinct().Count() != entries.Length) throw new InvalidDataException();
            return entries;
        }
        catch (Exception exception) when (optional && exception is (FileNotFoundException or DirectoryNotFoundException))
        {
            return null;
        }
    }
}
