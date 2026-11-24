using DBStructure.DbContexts;
using DBStructure.Entities.Aglo;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

// Isolated databases on the runner's PostgreSQL only. Never modify application data.
var connection = new NpgsqlConnectionStringBuilder
{
    Host = Environment.GetEnvironmentVariable("DB_HOST") ?? throw new InvalidOperationException("DB_HOST required"),
    Port = int.Parse(Environment.GetEnvironmentVariable("DB_PORT") ?? "5432"),
    Username = Environment.GetEnvironmentVariable("DB_USER") ?? throw new InvalidOperationException("DB_USER required"),
    Password = Environment.GetEnvironmentVariable("DB_PASSWORD") ?? throw new InvalidOperationException("DB_PASSWORD required"),
    Pooling = false
};
var databases = new[] { "AgloStorageClean_" + Guid.NewGuid().ToString("N"), "AgloStorageExisting_" + Guid.NewGuid().ToString("N") };
const string input = """{"precise":0.12345678901234567890123456789,"large":9007199254740993,"unicode":"шихта","array":[1,2,null]}""";
const string result = """{"Total":123.4567890123456789,"Components":[{"ComponentName":"Итог"}]}""";
var created = new DateTime(2026, 11, 4, 12, 34, 56, 123, DateTimeKind.Utc);

try
{
    foreach (var database in databases)
    {
        if (database == databases[1])
        {
            // A filled database with unrelated existing data must also migrate safely.
            await Execute("postgres", $"CREATE DATABASE \"{database}\"");
            await Execute(database, "CREATE TABLE existing_data (value text NOT NULL); INSERT INTO existing_data VALUES ('preserve-me')");
        }
        await using (var context = Context(database))
        {
            Check(!context.Database.HasPendingModelChanges(), "Aglo migration snapshot differs from its EF model");
            if (database == databases[1])
            {
                await context.GetService<IMigrator>().MigrateAsync("20261104120000_InitialAglo");
                Check(!await context.AglomCalculations.AnyAsync(), "InitialAglo unexpectedly contains demo data");
                var previousRoot = Row("before seed root");
                context.Add(previousRoot); await context.SaveChangesAsync();
                context.Add(Row("before seed child", previousRoot.Id)); await context.SaveChangesAsync();
                var previous = await Scalar(database, "SELECT jsonb_agg(to_jsonb(c) ORDER BY \"Id\")::text FROM \"AglomCalculations\" c");
                await context.GetService<IMigrator>().MigrateAsync("20261104130000_SeedAgloDemoCalculations");
                var beforeCatalog = await Scalar(database, "SELECT jsonb_agg(to_jsonb(c) ORDER BY \"Id\")::text FROM \"AglomCalculations\" c");
                await context.Database.MigrateAsync();
                Check(previous == await Scalar(database, "SELECT jsonb_agg(to_jsonb(c) ORDER BY \"Id\")::text FROM \"AglomCalculations\" c WHERE \"Id\">0"), "Seed upgrade changed existing user tree");
                Check(beforeCatalog == await Scalar(database, "SELECT jsonb_agg(to_jsonb(c) ORDER BY \"Id\")::text FROM \"AglomCalculations\" c"), "Charge catalogue migration changed existing calculations");
                // Existing user tree has served its upgrade check; preserve it for repeat checks below.
            }
            else await context.Database.MigrateAsync(); // Also creates the absent clean database.
            Check((await context.Database.GetAppliedMigrationsAsync()).SequenceEqual(
                ["20261104120000_InitialAglo", "20261104130000_SeedAgloDemoCalculations", "20261124034753_AddAgloChargeCatalog"]),
                "Unexpected Aglo migrations");
            Check(!await context.AgloChargeComponents.AnyAsync(), "Charge catalogue unexpectedly seeded by migration");
            Check(!await context.AgloChargeSeedApplications.AnyAsync(), "Charge seed marker unexpectedly set by migration");
            var demos = await context.AglomCalculations.Where(x => x.Id < 0).OrderByDescending(x => x.Id).ToListAsync();
            Check(demos.Count == 2 && demos[0].UserId == -1 && demos[1].UserId == -2 && demos.All(x => x.ParentId is null), "Demo roots/owners differ");
            Check(demos.All(x => x.CreatedAt == new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc)), "Demo UTC date differs");
            demos[0].Name = "renamed demo before repeated migration";
            await context.SaveChangesAsync();
        }

        int a, b, c, d;
        await using (var context = Context(database))
        {
            var root = Row("A");
            context.AglomCalculations.Add(root);
            await context.SaveChangesAsync();
            a = root.Id;
            Check(a > 0, "Database did not generate an ID");
            var childB = Row("B", a); var childC = Row("C", a);
            context.AddRange(childB, childC);
            await context.SaveChangesAsync();
            b = childB.Id; c = childC.Id;
            var grandchild = Row("D", b);
            context.Add(grandchild); await context.SaveChangesAsync(); d = grandchild.Id;
        }
        await using (var context = Context(database))
        {
            var root = await context.AglomCalculations.Include(x => x.Children).SingleAsync(x => x.Id == a);
            Check(root.Children.Select(x => x.Id).Order().SequenceEqual(new[] { b, c }.Order()), "Root branches differ");
            Check(root.ParentId is null && root.CreatedAt == created && root.CreatedAt.Kind == DateTimeKind.Utc, "Root metadata or UTC changed");
            var grandchild = await context.AglomCalculations.Include(x => x.Parent).SingleAsync(x => x.Id == d);
            Check(grandchild.ParentId == b && grandchild.Parent?.ParentId == a, "Immediate parent was lost");
            root.Name = "A renamed";
            await context.SaveChangesAsync();
        }
        Check(await Scalar(database, $"SELECT \"InputJson\"->>'precise' FROM \"AglomCalculations\" WHERE \"Id\"={a}") == "0.12345678901234567890123456789", "JSON decimal precision lost");
        Check(await Scalar(database, $"SELECT \"InputJson\"->>'large' FROM \"AglomCalculations\" WHERE \"Id\"={a}") == "9007199254740993", "JSON integer precision lost");
        Check(await Scalar(database, $"SELECT \"ResultJson\"->>'Total' FROM \"AglomCalculations\" WHERE \"Id\"={a}") == "123.4567890123456789", "Result precision lost");

        await RejectInsert(database, Row("Unknown parent", int.MaxValue), "23503");
        await RejectInsert(database, Row("Foreign parent", a, owner: -2), "23503");
        await RejectSql(database, """INSERT INTO "AglomCalculations" ("Id","UserId","Name","ParentId","InputJson","ResultJson") VALUES (1000000,-1,'Self',1000000,'{}','{}')""", "23514");
        await RejectSql(database, """INSERT INTO "AglomCalculations" ("Id","UserId","Name","ParentId","InputJson","ResultJson") VALUES (1000001,-1,'CycleA',1000002,'{}','{}'), (1000002,-1,'CycleB',1000001,'{}','{}')""", "23503");
        foreach (var assignment in new[]
        {
            "\"InputJson\"='{}'::jsonb", "\"ResultJson\"='{}'::jsonb", $"\"ParentId\"={d}",
            "\"CreatedAt\"=CURRENT_TIMESTAMP", "\"UserId\"=-2", "\"Id\"=2000000"
        })
            await RejectSql(database, $"UPDATE \"AglomCalculations\" SET {assignment} WHERE \"Id\"={a}", "23514");
        await RejectSql(database, $"DELETE FROM \"AglomCalculations\" WHERE \"Id\"={a}", "23503");
        await RejectSql(database, """INSERT INTO "AglomCalculations" ("UserId","Name","InputJson","ResultJson") VALUES (-1,'Invalid JSON','{broken','{}')""", "22P02");

        // Repeat the migration with a populated version tree and reopen fresh contexts.
        var before = await Scalar(database, "SELECT jsonb_agg(to_jsonb(c) ORDER BY \"Id\")::text FROM \"AglomCalculations\" c");
        await using (var context = Context(database)) await context.Database.MigrateAsync();
        Check(before == await Scalar(database, "SELECT jsonb_agg(to_jsonb(c) ORDER BY \"Id\")::text FROM \"AglomCalculations\" c"), "Repeat migration changed snapshots");
        Check(await Scalar(database, "SELECT count(*)::text FROM \"AglomCalculations\"") == (database == databases[1] ? "8" : "6"), "Rejected writes left partial rows");
        if (database == databases[1]) Check(await Scalar(database, "SELECT value FROM existing_data") == "preserve-me", "Existing data lost during migration");

        await using (var context = Context(database))
        {
            context.Remove(await context.AglomCalculations.SingleAsync(x => x.Id == d)); await context.SaveChangesAsync();
            context.RemoveRange(await context.AglomCalculations.Where(x => x.Id == b || x.Id == c).ToListAsync()); await context.SaveChangesAsync();
            context.Remove(await context.AglomCalculations.SingleAsync(x => x.Id == a)); await context.SaveChangesAsync();
            Check(await context.AglomCalculations.CountAsync() == (database == databases[1] ? 4 : 2), "Leaf deletion failed");
        }
    }
    Console.WriteLine("AGLO-01/05 storage checks passed: seed migration upgrade, fixed demo roots, demo rename preservation, clean/existing migration, model snapshot, branching, immutable metadata/snapshots, owner FK, precision, repeat migration and restricted deletion.");
}
finally
{
    foreach (var database in databases)
        await Execute("postgres", $"DROP DATABASE IF EXISTS \"{database}\" WITH (FORCE)");
}

AgloContext Context(string database) => new(new DbContextOptionsBuilder<AgloContext>().UseNpgsql(Connection(database)).Options);
string Connection(string database) { var copy = new NpgsqlConnectionStringBuilder(connection.ConnectionString) { Database = database }; return copy.ConnectionString; }
AglomCalculation Row(string name, int? parent = null, int owner = -1) => new() { UserId = owner, Name = name, ParentId = parent, InputJson = input, ResultJson = result, CreatedAt = created };
async Task Execute(string database, string sql) { await using var db = new NpgsqlConnection(Connection(database)); await db.OpenAsync(); await using var command = new NpgsqlCommand(sql, db); await command.ExecuteNonQueryAsync(); }
async Task<string?> Scalar(string database, string sql) { await using var db = new NpgsqlConnection(Connection(database)); await db.OpenAsync(); await using var command = new NpgsqlCommand(sql, db); return (await command.ExecuteScalarAsync())?.ToString(); }
async Task RejectInsert(string database, AglomCalculation row, string state)
{
    await using var context = Context(database); context.Add(row);
    try { await context.SaveChangesAsync(); }
    catch (DbUpdateException exception) when (exception.InnerException is PostgresException postgres && postgres.SqlState == state) { return; }
    throw new InvalidOperationException($"Invalid insert was not rejected with SQLSTATE {state}");
}
async Task RejectSql(string database, string sql, string state)
{
    try { await Execute(database, sql); }
    catch (PostgresException exception) when (exception.SqlState == state) { return; }
    throw new InvalidOperationException($"Invalid SQL write was not rejected with SQLSTATE {state}");
}
static void Check(bool condition, string message) { if (!condition) throw new InvalidOperationException(message); }
