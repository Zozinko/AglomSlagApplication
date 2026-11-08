using System.Text.Json;
using DBStructure.Entities.SlagMode;

namespace DBStructure.SeedData.SlagMode;

// Frozen migration inputs. Add another version/migration instead of modifying V1.
internal static class SlagModeDemoV1
{
    internal static CalcVariant[] Rows() =>
    [
        Row(-101, -1, "Демонстрационный SlagMode V1 — базовый период"),
        Row(-102, -2, "Демонстрационный SlagMode V1 — базовый период администратора")
    ];

    private static CalcVariant Row(int id, int owner, string name)
    {
        using var stream = typeof(SlagModeDemoV1).Assembly.GetManifestResourceStream(
            "DBStructure.SeedData.SlagMode.V1.historical-base-input.json")
            ?? throw new InvalidOperationException("Missing SlagMode V1 demo input.");
        using var reader = new StreamReader(stream);
        var json = reader.ReadToEnd();
        using var document = JsonDocument.Parse(json);
        var baseline = document.RootElement.GetProperty("baseline");
        var coke = baseline.GetProperty("coke");
        var ash = coke.GetProperty("ashComposition");
        var slag = baseline.GetProperty("slag");
        var metal = baseline.GetProperty("hotMetal");
        return new CalcVariant
        {
            VariantId = id, UserId = owner, BfId = -1,
            VariantName = name, IsImport = false, Revision = 1,
            CalcDate = new DateTime(2026, 11, 8, 0, 0, 0, DateTimeKind.Utc),
            SnapshotJson = json, CalculationJson = null, ParentId = null,
            SaveTime = new DateTime(2026, 11, 8, 0, 0, 0, DateTimeKind.Utc),
            // Legacy columns are projections only. Full precision and independent
            // material rows remain in SnapshotJson, without links to any owner's guide.
            CokeConsumption = F(coke, "rateKgPerTHm"), CokeSContent = F(coke, "sulfurPct"),
            CokeAshAmount = F(coke, "ashPct"), CokeAshCaOContent = F(ash, "caO"),
            CokeAshSiO2Content = F(ash, "siO2"), CokeAshAl2O3Content = F(ash, "al2O3"),
            CokeAshMgOContent = F(ash, "mgO"),
            SlagSContent = F(slag, "s"), SlagCaOContent = F(slag, "caO"),
            SlagSiO2Content = F(slag, "siO2"), SlagTiO2Content = F(slag, "tiO2"),
            SlagAl2O3Content = F(slag, "al2O3"), SlagMgOContent = F(slag, "mgO"),
            CiTemperature = F(baseline, "hotMetalTemperatureC"), CiSiContent = F(metal, "si"),
            CiSContent = F(metal, "s"), CiMnContent = F(metal, "mn"), CiCContent = F(metal, "c"),
            CiTiContent = F(metal, "ti"), CiCrContent = F(metal, "cr"),
            BlastFurnace = null!, ComponentVariants = []
        };
    }

    private static float? F(JsonElement section, string name) =>
        section.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number
            ? value.GetSingle() : null;
}
