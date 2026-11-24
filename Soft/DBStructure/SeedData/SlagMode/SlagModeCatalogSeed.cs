using System.Text.Json;
using DBStructure.Entities.SlagMode;

namespace DBStructure.SeedData.SlagMode;

// Frozen migration inputs. Add another version and migration for later changes.
internal static class SlagModeCatalogSeed
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    internal static ComponentGuide[] V1() => Read("V1");
    internal static ComponentGuide[] V2() => Read("V2");

    private static ComponentGuide[] Read(string version)
    {
        var resource = $"DBStructure.SeedData.SlagMode.Catalog.{version}.component-guide.json";
        using var stream = typeof(SlagModeCatalogSeed).Assembly.GetManifestResourceStream(resource)
            ?? throw new InvalidOperationException($"Missing SlagMode catalog seed resource: {resource}.");
        return JsonSerializer.Deserialize<ComponentGuide[]>(stream, Json)
            ?? throw new InvalidOperationException($"Empty SlagMode catalog seed resource: {resource}.");
    }
}
