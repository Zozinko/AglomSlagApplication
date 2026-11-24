using System.Globalization;
using System.IO.Compression;
using System.Text.Json;
using System.Xml.Linq;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;

internal static class CatalogSeedChecks
{
    internal const string PreviousMigration = "20261124044919_AddComponentGuideFeO";
    internal const string LatestMigration = "20261124050000_RefreshSlagModeCatalogSeed";

    internal static Dictionary<int, GuideRow> ReadExpectedRows()
    {
        var fixtures = Path.Combine(AppContext.BaseDirectory, "fixtures");
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(fixtures, "slag-catalog-manifest.json")));
        var origins = manifest.RootElement.GetProperty("rows").EnumerateArray()
            .ToDictionary(row => row.GetProperty("componentId").GetInt32());
        Check(origins.Count == 8, "Manifest must describe all eight catalog positions");

        // Read the XLSX independently of the generator and ReportImport. The fixture
        // maps worksheet "Шлак" to sheet5, with the selected analyses below.
        using var workbook = ZipFile.OpenRead(Path.Combine(fixtures, "monthly-control.xlsx"));
        using var sheet = workbook.GetEntry("xl/worksheets/sheet5.xml")!.Open();
        XNamespace ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        var cells = XDocument.Load(sheet).Descendants(ns + "c")
            .ToDictionary(cell => (string)cell.Attribute("r")!);

        AnalysisSource[] selections =
        [
            new(-1, "агломерат а/ф № 2 и 3", "af2", "2008-01", "E", 53, 5.146537),
            new(-2, "агломерат а/ф № 4", "af4", "2008-01", "E", 83, 4.188485),
            new(-4, "ЛебГОК", "lebedinsky-pellets", "2026-06", "HR", 173, 0.119119),
            new(-6, "МихГОК", "mikhailovsky-pellets", "2025-11", "HK", 203, 1.467254),
            new(-8, "Королёк", "korolek", "2008-01", "E", 233, 21.9957)
        ];
        (string Property, int Offset)[] fields =
        [
            ("feContent", 0), ("feOContent", 1), ("siO2Content", 3), ("al2O3Content", 4),
            ("caOContent", 5), ("mgOContent", 6), ("sContent", 8), ("mnOContent", 9), ("tiO2Content", 13)
        ];
        var expected = new Dictionary<int, GuideRow>();
        foreach (var selection in selections)
        {
            var source = origins[selection.Id].GetProperty("source");
            Check(source.GetProperty("rowId").GetString() == $"mmk.dp1.ore.{selection.Key}" &&
                  source.GetProperty("period").GetString() == selection.Period,
                  $"Selected worksheet analysis differs for {selection.Id}");
            Check(Math.Abs(origins[selection.Id].GetProperty("squaredDistance").GetDouble() - selection.Distance) < 1e-12,
                $"Source ranking score differs for {selection.Id}");
            var locations = source.GetProperty("cells");
            Check(locations.EnumerateObject().Count() == fields.Length, $"Expected nine source cells for {selection.Id}");
            var values = fields.Select(field =>
            {
                var address = selection.Column + (selection.FirstRow + field.Offset).ToString(CultureInfo.InvariantCulture);
                Check(locations.GetProperty(field.Property).GetString() == $"Шлак!{address}",
                    $"Wrong source cell for {selection.Id}/{field.Property}");
                var cell = cells[address];
                Check((string?)cell.Attribute("t") is null or "n", $"Source cell {address} is not numeric");
                return float.Parse(cell.Element(ns + "v")!.Value, CultureInfo.InvariantCulture);
            }).ToArray();
            expected.Add(selection.Id, new GuideRow(selection.Name, values[0], values[1], values[2], values[3],
                values[4], values[5], values[6], values[7], values[8]));
        }

        AddFallback(-3, "no-matching-material", new("окатыши ССГПО", 62.6f, null, 3.7f, 1.21f, 4.02f, .99f, .067f, .16f, .32f));
        AddFallback(-5, "all-candidate-analyses-zero", new("КачГОК", 60.4f, null, 4.36f, 2.59f, 1.28f, 2.9f, .02f, .23f, 2.66f));
        AddFallback(-7, "all-candidate-analyses-zero", new("Сварочный шлак", 69.8f, null, 4.3f, .74f, .25f, .39f, .02f, .84f, 0f));
        return expected;

        void AddFallback(int id, string reason, GuideRow row)
        {
            var origin = origins[id];
            Check(!origin.TryGetProperty("source", out _) && origin.GetProperty("fallbackReason").GetString() == reason,
                $"Wrong fallback reason for {id}");
            expected.Add(id, row);
        }
    }

    internal static async Task<Dictionary<int, GuideRow>> ReadRows(SlagModeContext db) =>
        (await db.ComponentsGuide.AsNoTracking().ToListAsync())
        .ToDictionary(row => row.ComponentId, GuideRow.From);

    internal static async Task AssertRows(SlagModeContext db, IReadOnlyDictionary<int, GuideRow> expected, string scenario)
    {
        var actual = await ReadRows(db);
        Check(actual.Count == expected.Count, $"{scenario}: expected {expected.Count} guide rows, got {actual.Count}");
        foreach (var (id, row) in expected)
            Check(actual.TryGetValue(id, out var stored) && stored == row,
                $"{scenario}: guide {id} expected {row}, got {stored}");
    }

    private static void Check(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }

    private sealed record AnalysisSource(int Id, string Name, string Key, string Period, string Column, int FirstRow, double Distance);

    internal sealed record GuideRow(string Name, float Fe, float? FeO, float SiO2, float Al2O3, float CaO,
        float MgO, float S, float MnO, float TiO2, int Owner = -1)
    {
        internal static GuideRow From(ComponentGuide row) => new(row.ComponentName, row.FeContent, row.FeOContent,
            row.SiO2Content, row.Al2O3Content, row.CaOContent, row.MgOContent, row.SContent, row.MnOContent,
            row.TiO2Content, row.UserId);
    }
}
