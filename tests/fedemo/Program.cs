using System.Text.Json;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

// Own random databases only; never migrate or edit the API/working databases.
string Required(string name) => Environment.GetEnvironmentVariable(name) ?? throw new InvalidOperationException(name + " required");
var connection = new NpgsqlConnectionStringBuilder
{
    Host = Required("DB_HOST"), Port = int.Parse(Required("DB_PORT")),
    Username = Required("DB_USER"), Password = Required("DB_PASSWORD"), Pooling = false
};
var databases = new[] { "FullDemoClean_" + Guid.NewGuid().ToString("N"), "FullDemoUpgrade_" + Guid.NewGuid().ToString("N") };
using var golden = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures/reference-golden.json")));
var reference = golden.RootElement.GetProperty("cases").EnumerateArray().Single(x => x.GetProperty("caseId").GetString() == "historical-json/unchanged");
var date = new DateTime(2026, 11, 8, 0, 0, 0, DateTimeKind.Utc);
const string input = """{"custom":true,"precise":0.12345678901234567890123456789,"nullable":null,"zero":0}""";
try
{
    foreach (var database in databases)
    {
        if (database == databases[1])
        {
            await using var old = Context(database);
            await old.GetService<IMigrator>().MigrateAsync("20261102135723_ImportHistoryAndCalculation");
            var root = Row("custom root"); old.Add(root); await old.SaveChangesAsync();
            Check(root.VariantId > 0, "Positive generated ID before upgrade");
            var child = Row("custom child", root.VariantId);
            var imported = Row("immutable imported original"); imported.IsImport = true;
            old.AddRange(child, imported); await old.SaveChangesAsync();
            root.VariantName = "custom root revision 2"; await old.SaveChangesAsync();
            foreach (var legacy in await old.CalcVariants.Where(x => x.VariantId < 0).ToListAsync())
            {
                legacy.VariantName = "user changed legacy " + legacy.VariantId;
                legacy.SnapshotJson = input;
            }
            await old.SaveChangesAsync();
            Check(await old.VariantHistories.CountAsync() == 3, "Existing history fixture");
        }
        string? previous = database == databases[1] ? await Snapshot(database, excludeDemos: true) : null;
        await using (var db = Context(database))
        {
            Check(!db.Database.HasPendingModelChanges(), "EF model differs from migration snapshot");
            await db.Database.MigrateAsync();
            Check((await db.Database.GetAppliedMigrationsAsync()).Last() == "20261108110000_SeedFullSlagModeDemo", "Latest migration missing");
            var rows = await db.CalcVariants.Where(x => x.VariantId <= -100).OrderByDescending(x => x.VariantId).ToListAsync();
            Check(rows.Count == 2 && rows[0].VariantId == -101 && rows[0].UserId == -1 && rows[1].VariantId == -102 && rows[1].UserId == -2, "Demo IDs/owners differ");
            foreach (var row in rows)
            {
                Check(row.SaveTime == date && row.CalcDate == date && row.SaveTime.Value.Kind == DateTimeKind.Utc, "Known demo UTC timestamps");
                Check(row.ParentId is null && !row.IsImport && row.Revision == 1 && row.CalculationJson is null, "Demo metadata differs");
                using var stored = JsonDocument.Parse(row.SnapshotJson!);
                var snapshot = stored.RootElement;
                CompareInput(reference.GetProperty("inputBase"), snapshot.GetProperty("baseline"));
                CompareInput(reference.GetProperty("limits"), snapshot.GetProperty("limits"));
                foreach (var group in new[] { "Coke", "Productivity" })
                {
                    var factors = snapshot.GetProperty("coefficients").GetProperty(group.ToLowerInvariant()).EnumerateArray().ToDictionary(x => x.GetProperty("key").GetString()!, x => x.GetProperty("value").GetDouble());
                    foreach (var factor in reference.GetProperty("coefficients").GetProperty(group).EnumerateObject())
                        Check(factors[factor.Name] == factor.Value.GetDouble(), "Historical coefficient " + factor.Name);
                    Check(factors.Count == reference.GetProperty("coefficients").GetProperty(group).EnumerateObject().Count(), "No duplicate/extra factors");
                }
                Check(snapshot.GetProperty("source").GetProperty("kind").GetString() == "manual", "Demo must not masquerade as import");
                foreach (var material in snapshot.GetProperty("baseline").GetProperty("ironOreMaterials").EnumerateArray().Concat(snapshot.GetProperty("baseline").GetProperty("fluxes").EnumerateArray()))
                    Check(material.GetProperty("componentGuideId").ValueKind == JsonValueKind.Null, "Demo linked to owner guide");
                Check(!await db.ComponentVariants.AnyAsync(x => x.VariantId == row.VariantId), "Snapshot materials unexpectedly linked to legacy components");
            }
        }
        if (previous != null) Check(previous == await Snapshot(database, excludeDemos: true), "Upgrade changed legacy, custom, imported or historical snapshots");
        await using (var db = Context(database))
        {
            var custom = Row("positive ID after seed"); db.Add(custom); await db.SaveChangesAsync();
            Check(custom.VariantId > 0, "Negative demo IDs disturbed identity");
            var demo = await db.CalcVariants.SingleAsync(x => x.VariantId == -101);
            demo.VariantName = "user changed new demo"; demo.SnapshotJson = input;
            await db.SaveChangesAsync();
        }
        var beforeRepeat = await Snapshot(database);
        // Fresh contexts model ordinary restart/repeated migrator startup.
        for (var repeat = 0; repeat < 2; repeat++)
        {
            await using var db = Context(database); await db.Database.MigrateAsync();
            Check(beforeRepeat == await Snapshot(database), "Repeat migration overwrote edits/history or created duplicates");
        }
        try { await Execute(database, """UPDATE "CalcVariants" SET "SnapshotJson"='{broken' WHERE "VariantId"=-102"""); throw new InvalidOperationException("Invalid JSON accepted"); }
        catch (PostgresException exception) when (exception.SqlState == "22P02") { }
        Check(beforeRepeat == await Snapshot(database), "Rejected JSON write changed data");
    }
    Console.WriteLine("FE-DEMO-01 storage passed: clean/upgrade migration, independent golden inputs/settings, timestamps, owners, legacy/custom/import/history preservation, positive IDs, repeat migration and JSON storage.");
}
finally
{
    foreach (var database in databases) await Execute("postgres", $"DROP DATABASE IF EXISTS \"{database}\" WITH (FORCE)");
}

SlagModeContext Context(string database) => new(new DbContextOptionsBuilder<SlagModeContext>().UseNpgsql(Connection(database)).Options);
string Connection(string database) => new NpgsqlConnectionStringBuilder(connection.ConnectionString) { Database = database }.ConnectionString;
CalcVariant Row(string name, int? parent = null) => new()
{
    VariantName = name, UserId = -1, BfId = -1, CalcDate = date, SaveTime = date, ParentId = parent,
    SnapshotJson = input, CalculationJson = """{"customResult":true}""", BlastFurnace = null!,
    ComponentVariants = [new() { ComponentId = -1, ComponentName = "independent saved composition", Consumption = 100, FeContent = 50 }]
};
async Task Execute(string database, string sql) { await using var db = new NpgsqlConnection(Connection(database)); await db.OpenAsync(); await using var command = new NpgsqlCommand(sql, db); await command.ExecuteNonQueryAsync(); }
async Task<string?> Snapshot(string database, bool excludeDemos = false)
{
    await using var db = new NpgsqlConnection(Connection(database)); await db.OpenAsync();
    await using var command = new NpgsqlCommand($"""
        SELECT jsonb_build_object(
        'variants',(SELECT jsonb_agg(to_jsonb(v) ORDER BY "VariantId") FROM "CalcVariants" v {(excludeDemos ? "WHERE \"VariantId\" NOT IN (-101,-102)" : "")}),
        'components',(SELECT jsonb_agg(to_jsonb(c) ORDER BY "VariantId","ComponentId") FROM "ComponentVariants" c),
        'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY "VariantId","Revision") FROM "VariantHistories" h),
        'guides',(SELECT jsonb_agg(to_jsonb(g) ORDER BY "ComponentId") FROM "ComponentsGuide" g))::text
        """, db);
    return (await command.ExecuteScalarAsync())?.ToString();
}
static void CompareInput(JsonElement expected, JsonElement actual)
{
    if (expected.ValueKind == JsonValueKind.Number) { Check(expected.GetDouble() == actual.GetDouble(), "Golden input numeric value changed"); return; }
    if (expected.ValueKind == JsonValueKind.Array)
    {
        Check(expected.GetArrayLength() == actual.GetArrayLength(), "Golden material count changed");
        for (var i = 0; i < expected.GetArrayLength(); i++) CompareInput(expected[i], actual[i]);
    }
    if (expected.ValueKind == JsonValueKind.Object)
        foreach (var property in expected.EnumerateObject())
        {
            if (property.Name == "Fe" && expected.TryGetProperty("Si", out _)) continue; // derived hot-metal Fe has no input DTO field
            var found = actual.EnumerateObject().Single(x => x.Name.Equals(property.Name, StringComparison.OrdinalIgnoreCase));
            CompareInput(property.Value, found.Value);
        }
}
static void Check(bool condition, string message) { if (!condition) throw new InvalidOperationException(message); }
