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
var clean = "FullDemoClean_" + Guid.NewGuid().ToString("N");
var upgrade = "FullDemoUpgrade_" + Guid.NewGuid().ToString("N");
var orphan = "FullDemoOrphan_" + Guid.NewGuid().ToString("N");
var editedCatalog = "EditedCatalog_" + Guid.NewGuid().ToString("N");
var databases = new[] { clean, upgrade, orphan };
var publishedCatalog = CatalogSeedChecks.ReadExpectedRows();
using var golden = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures/reference-golden.json")));
var reference = golden.RootElement.GetProperty("cases").EnumerateArray().Single(x => x.GetProperty("caseId").GetString() == "historical-json/unchanged");
var date = new DateTime(2026, 11, 8, 0, 0, 0, DateTimeKind.Utc);
const string input = """{"custom":true,"precise":0.12345678901234567890123456789,"nullable":null,"zero":0}""";
try
{
    foreach (var database in databases)
    {
        if (database != clean)
        {
            await using var old = Context(database);
            var legacyMigration = database == upgrade
                ? "20261102135723_ImportHistoryAndCalculation"
                : "20261108110000_SeedFullSlagModeDemo";
            await old.GetService<IMigrator>().MigrateAsync(legacyMigration);
            var root = Row("custom root"); old.Add(root); await old.SaveChangesAsync();
            Check(root.VariantId > 0, "Positive generated ID before upgrade");
            var child = Row("custom child", root.VariantId);
            var imported = Row("immutable imported original"); imported.IsImport = true;
            old.AddRange(child, imported); await old.SaveChangesAsync();
            root.VariantName = "custom root revision 2"; await old.SaveChangesAsync();
            foreach (var legacy in await old.CalcVariants.Where(x => x.VariantId == -1 || x.VariantId == -2).ToListAsync())
            {
                legacy.VariantName = "user changed legacy " + legacy.VariantId;
                legacy.SnapshotJson = input;
            }
            await old.SaveChangesAsync();
            Check(await old.VariantHistories.CountAsync() == 3, "Existing history fixture");
            Check(await old.ComponentVariants.CountAsync(x => x.VariantId == -1) == 6, "Legacy demo component fixture");
            if (database == upgrade)
            {
                var legacyChild = Row("direct child of the retired demo", -1);
                old.Add(legacyChild); await old.SaveChangesAsync();
                old.Add(Row("grandchild of the retired demo", legacyChild.VariantId));
                await old.SaveChangesAsync();
                legacyChild.VariantName = "direct child revision 2";
                await old.SaveChangesAsync();
                Check(await old.VariantHistories.AnyAsync(x => x.VariantId == legacyChild.VariantId), "Retained descendant history fixture");
            }
            else
            {
                old.Remove(await old.CalcVariants.SingleAsync(x => x.VariantId == -1));
                await old.SaveChangesAsync();
                Check(!await old.CalcVariants.AnyAsync(x => x.VariantId == -1) &&
                    await old.VariantHistories.CountAsync(x => x.VariantId == -1) == 2, "Orphan legacy history fixture");
                Check(await old.ComponentsGuide.Where(x => x.ComponentId == -8).ExecuteDeleteAsync() == 1,
                    "Deleted eligible catalog row fixture");
            }
        }
        var expected = database == clean ? null
            : await Snapshot(database, retainedOnly: true, detachRetiredParent: true, includeCatalog: false);
        await using (var db = Context(database))
        {
            Check(!db.Database.HasPendingModelChanges(), "EF model differs from migration snapshot");
            await db.Database.MigrateAsync();
            Check((await db.Database.GetAppliedMigrationsAsync()).Last() == CatalogSeedChecks.LatestMigration, "Latest migration missing");
            var expectedCatalog = new Dictionary<int, CatalogSeedChecks.GuideRow>(publishedCatalog);
            if (database == orphan)
                expectedCatalog.Remove(-8);
            await CatalogSeedChecks.AssertRows(db, expectedCatalog, "Clean or legacy catalog");
            Check(!await db.CalcVariants.AnyAsync(x => x.VariantId == -1 || x.ParentId == -1), "Legacy demo or parent link survived migration");
            Check(!await db.ComponentVariants.AnyAsync(x => x.VariantId == -1), "Retired demo components survived migration");
            Check(!await db.VariantHistories.AnyAsync(x => x.VariantId == -1), "Retired demo history survived migration");
            Check(await db.CalcVariants.AnyAsync(x => x.VariantId == -2 && x.UserId == -2), "Other legacy demo was lost");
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
        if (expected != null)
            Check(expected == await Snapshot(database, retainedOnly: true, includeCatalog: false),
                "Upgrade changed retained rows, snapshots, components, history or descendant links");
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
    await CheckEditedCatalog(editedCatalog);
    Console.WriteLine("FE-DEMO-01 / BE-LEGACY-DEMO-01 storage passed: clean/upgrade migration, legacy demo and orphan history removal, retained descendants and history, independent golden inputs/settings, timestamps, owners, positive IDs, repeat migration and JSON storage.");
    Console.WriteLine("BE-SLAG-CATALOG-EXCEL-01 storage passed: complete XLSX source parity, eight clean guide rows, preserved edits/deletion/replacement, retained snapshots, component links and history, repeat migration.");
}
finally
{
    foreach (var database in databases.Append(editedCatalog)) await Execute("postgres", $"DROP DATABASE IF EXISTS \"{database}\" WITH (FORCE)");
}

async Task CheckEditedCatalog(string database)
{
    Dictionary<int, CatalogSeedChecks.GuideRow> before;
    await using (var old = Context(database))
    {
        await old.GetService<IMigrator>().MigrateAsync(CatalogSeedChecks.PreviousMigration);
        var seeds = await old.ComponentsGuide.ToDictionaryAsync(row => row.ComponentId);
        Check(seeds.Count == 8 && seeds.Values.All(row => row.FeOContent is null), "V1 catalog upgrade fixture");
        seeds[-2].ComponentName += " — имя изменено";
        seeds[-4].FeOContent = 0;
        seeds[-6].FeContent = MathF.BitIncrement(seeds[-6].FeContent);
        var reusedId = seeds[-8];
        old.ComponentsGuide.Remove(reusedId);
        await old.SaveChangesAsync();

        // The same ID and chemistry are reused for another owner.
        reusedId.UserId = 701;
        var userMaterial = new ComponentGuide { ComponentName = "user guide row", UserId = 701, FeContent = 52, FeOContent = 6 };
        old.AddRange(reusedId, userMaterial);
        var root = Row("working snapshot referencing catalog seed");
        old.Add(root);
        await old.SaveChangesAsync();
        root.VariantName = "working snapshot revision 2";
        await old.SaveChangesAsync();
        Check(userMaterial.ComponentId > 0 && await old.ComponentVariants.AnyAsync(row => row.VariantId == root.VariantId && row.ComponentId == -1)
            && await old.VariantHistories.AnyAsync(row => row.VariantId == root.VariantId), "Retained catalog upgrade fixtures");
        before = await CatalogSeedChecks.ReadRows(old);
    }

    var snapshots = await Snapshot(database, includeCatalog: false);
    var expected = new Dictionary<int, CatalogSeedChecks.GuideRow>(before) { [-1] = publishedCatalog[-1] };
    var restored = before[-1];
    Check(restored != expected[-1], "Untouched seed must actually change during the upgrade");
    await using (var db = Context(database))
    {
        var migrator = db.GetService<IMigrator>();
        await db.Database.MigrateAsync();
        await CatalogSeedChecks.AssertRows(db, expected, "Upgrade with catalog edits");
        Check(snapshots == await Snapshot(database, includeCatalog: false),
            "Catalog migration changed stored snapshots, component links, or history");
        await migrator.MigrateAsync(CatalogSeedChecks.PreviousMigration);
        await CatalogSeedChecks.AssertRows(db, before, "Rollback with catalog edits");
        Check(snapshots == await Snapshot(database, includeCatalog: false),
            "Catalog rollback changed stored snapshots, component links, or history");
        await db.Database.MigrateAsync();
        await CatalogSeedChecks.AssertRows(db, expected, "Reapply with catalog edits");
    }
    var beforeRepeat = await Snapshot(database);
    await using var repeat = Context(database);
    await repeat.Database.MigrateAsync();
    Check(beforeRepeat == await Snapshot(database), "Repeated migration changed an edited catalog or its dependants");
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
async Task<string?> Snapshot(string database, bool retainedOnly = false, bool detachRetiredParent = false, bool includeCatalog = true)
{
    await using var db = new NpgsqlConnection(Connection(database)); await db.OpenAsync();
    var variant = detachRetiredParent
        ? """CASE WHEN v."ParentId" = -1 THEN to_jsonb(v) || '{"ParentId":null}'::jsonb ELSE to_jsonb(v) END"""
        : "to_jsonb(v)";
    var catalog = includeCatalog
        ? """, 'guides', (SELECT jsonb_agg(to_jsonb(g) ORDER BY "ComponentId") FROM "ComponentsGuide" g)"""
        : "";
    await using var command = new NpgsqlCommand($"""
        SELECT jsonb_build_object(
        'variants',(SELECT jsonb_agg({variant} ORDER BY "VariantId") FROM "CalcVariants" v {(retainedOnly ? "WHERE \"VariantId\" NOT IN (-1,-101,-102)" : "")}),
        'components',(SELECT jsonb_agg(to_jsonb(c) ORDER BY "VariantId","ComponentId") FROM "ComponentVariants" c {(retainedOnly ? "WHERE \"VariantId\" <> -1" : "")}),
        'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY "VariantId","Revision") FROM "VariantHistories" h {(retainedOnly ? "WHERE \"VariantId\" <> -1" : "")})
        {catalog})::text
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
