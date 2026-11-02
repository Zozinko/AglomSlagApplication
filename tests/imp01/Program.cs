using System.Text.Json;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using DBStructure.Exceptions;
using Microsoft.EntityFrameworkCore;
using Npgsql;

// This harness only creates/drops its own uniquely named database. It never
// migrates, cleans or changes the database used by the API/working application.
string Required(string key) => Environment.GetEnvironmentVariable(key)
    ?? throw new InvalidOperationException($"Missing test setting {key}.");
var adminConnection = new NpgsqlConnectionStringBuilder {
    Host=Required("DB_HOST"),Port=int.Parse(Required("DB_PORT")),Username=Required("DB_USER"),
    Password=Required("DB_PASSWORD"),Database="postgres",Pooling=false
};
var databaseName = "ImportGuardChecks_" + Guid.NewGuid().ToString("N");
var testConnection = new NpgsqlConnectionStringBuilder(adminConnection.ConnectionString){Database=databaseName};
var options = new DbContextOptionsBuilder<SlagModeContext>().UseNpgsql(testConnection.ConnectionString).Options;
SlagModeContext Context() => new(options);
var failures = new List<string>(); var passed = 0;
void Check(bool value, string label) { if(value){passed++;Console.WriteLine("PASS "+label);}else{failures.Add(label);Console.WriteLine("FAIL "+label);} }
async Task<string> Snapshot() {
    await using var connection = new NpgsqlConnection(testConnection.ConnectionString); await connection.OpenAsync();
    await using var command=new NpgsqlCommand("""
        SELECT jsonb_build_object(
          'variants',(SELECT jsonb_agg(to_jsonb(v) ORDER BY "VariantId") FROM "CalcVariants" v),
          'components',(SELECT jsonb_agg(to_jsonb(c) ORDER BY "VariantId","ComponentId") FROM "ComponentVariants" c),
          'guides',(SELECT jsonb_agg(to_jsonb(g) ORDER BY "ComponentId") FROM "ComponentsGuide" g))::text
        """,connection);
    return (string)(await command.ExecuteScalarAsync())!;
}
ComponentVariant Component(int componentId) => new(){ComponentId=componentId,ComponentName="Import guard material",Consumption=1,FeContent=50,SiO2Content=10};
CalcVariant Variant(bool imported, int? parentId=null) => new(){UserId=-1,BfId=-1,BlastFurnace=null!,CalcDate=DateTime.UtcNow,SaveTime=DateTime.UtcNow,
    VariantName="Import guard original",IsImport=imported,SnapshotJson="{\"fixture\":\"original\"}",ParentId=parentId,ComponentVariants=[Component(-1)]};
async Task Save(SlagModeContext db,string mode) {
    switch(mode) {
        case "sync":db.SaveChanges();break;
        case "sync-true":db.SaveChanges(true);break;
        case "sync-false":db.SaveChanges(false);break;
        case "async":await db.SaveChangesAsync();break;
        case "async-true":await db.SaveChangesAsync(true,CancellationToken.None);break;
        case "async-false":await db.SaveChangesAsync(false,CancellationToken.None);break;
        default:throw new InvalidOperationException("Unknown mode");
    }
}
var modes = new[]{"sync","sync-true","sync-false","async","async-true","async-false"};
var created=false;
try {
    await using(var admin=new NpgsqlConnection(adminConnection.ConnectionString)) {
        await admin.OpenAsync(); await using var create=new NpgsqlCommand($"CREATE DATABASE \"{databaseName}\"",admin);
        await create.ExecuteNonQueryAsync(); created=true;
    }
    int originalId,manualId;
    await using(var db=Context()) {
        await db.Database.MigrateAsync();
        var original=Variant(true);var manual=Variant(false);manual.VariantName="Canary manual";
        db.AddRange(original,manual);await db.SaveChangesAsync();originalId=original.VariantId;manualId=manual.VariantId;
        Check(originalId!=0 && originalId!=manualId,"new import with component and manual variant can be inserted");
        // Explicit id=0 is a legal persisted PostgreSQL identity value, while EF
        // uses a temporary tracked key for a new generated entity with CLR id=0.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "CalcVariants"
            SELECT (jsonb_populate_record(NULL::"CalcVariants", to_jsonb(v) || jsonb_build_object('VariantId',0,'VariantName','Import with id zero'))).*
            FROM "CalcVariants" v WHERE v."VariantId"={originalId}
            """);
    }
    foreach(var mode in modes) {
        var mutations = new (string Name, ImportedDataWriteReason Reason, Action<SlagModeContext,CalcVariant> Change)[]{
            ("scalar",ImportedDataWriteReason.ReadOnly,(db,v)=>v.VariantName="changed"),
            ("owner",ImportedDataWriteReason.ReadOnly,(db,v)=>v.UserId=-2),
            ("flag and forged original flag",ImportedDataWriteReason.ReadOnly,(db,v)=>{v.IsImport=false;db.Entry(v).Property(x=>x.IsImport).OriginalValue=false;v.VariantName="forged";}),
            ("snapshot",ImportedDataWriteReason.ReadOnly,(db,v)=>v.SnapshotJson="{\"fixture\":\"changed\"}"),
            ("component scalar",ImportedDataWriteReason.ReadOnly,(db,v)=>v.ComponentVariants[0].Consumption=2),
            ("component add",ImportedDataWriteReason.ReadOnly,(db,v)=>v.ComponentVariants.Add(Component(-2))),
            ("component delete",ImportedDataWriteReason.DeleteForbidden,(db,v)=>db.Remove(v.ComponentVariants[0])),
            ("component collection clear",ImportedDataWriteReason.DeleteForbidden,(db,v)=>v.ComponentVariants.Clear()),
            ("component replacement",ImportedDataWriteReason.DeleteForbidden,(db,v)=>{db.RemoveRange(v.ComponentVariants);v.ComponentVariants=[Component(-2)];}),
            ("root cascade with loaded components",ImportedDataWriteReason.DeleteForbidden,(db,v)=>db.Remove(v)),
            ("automatic detection disabled",ImportedDataWriteReason.ReadOnly,(db,v)=>{db.ChangeTracker.AutoDetectChangesEnabled=false;v.VariantName="changed";})
        };
        foreach(var mutation in mutations) {
            var before=await Snapshot();
            await using(var db=Context()) {
                var v=await db.CalcVariants.Include(x=>x.ComponentVariants).SingleAsync(x=>x.VariantId==originalId);
                var canary=await db.CalcVariants.SingleAsync(x=>x.VariantId==manualId);canary.VariantName="must not leak";
                db.ComponentsGuide.Add(new(){ComponentName="must not be inserted",UserId=-1});
                mutation.Change(db,v);
                try {await Save(db,mode);Check(false,$"{mode}: reject {mutation.Name}");}
                catch(ImportedDataWriteException ex) {Check(ex.Reason==mutation.Reason && ex.Code==(mutation.Reason==ImportedDataWriteReason.ReadOnly?"IMPORTED_DATA_READ_ONLY":"IMPORTED_DATA_DELETE_FORBIDDEN"),$"{mode}: reject {mutation.Name}");}
            }
            Check(before==await Snapshot(),$"{mode}: {mutation.Name} leaves complete write set unchanged");
        }
        foreach(var action in new[]{"detached forged import flag","unloaded root cascade","standalone component update","standalone component delete","standalone component add"}) {
            var before=await Snapshot();
            await using(var db=Context()) {
                var reason=ImportedDataWriteReason.ReadOnly;
                switch(action) {
                    case "detached forged import flag":
                        var stub=Variant(false);stub.VariantId=originalId;stub.ComponentVariants=[];db.Attach(stub);db.Entry(stub).Property(x=>x.IsImport).OriginalValue=false;db.Entry(stub).State=EntityState.Modified;break;
                    case "unloaded root cascade":
                        var root=await db.CalcVariants.SingleAsync(x=>x.VariantId==originalId);db.Remove(root);reason=ImportedDataWriteReason.DeleteForbidden;break;
                    case "standalone component update":
                        var edited=await db.ComponentVariants.SingleAsync(x=>x.VariantId==originalId);edited.Consumption=3;break;
                    case "standalone component delete":
                        var removed=await db.ComponentVariants.SingleAsync(x=>x.VariantId==originalId);db.Remove(removed);reason=ImportedDataWriteReason.DeleteForbidden;break;
                    case "standalone component add":
                        var added=Component(-2);added.VariantId=originalId;db.Add(added);break;
                }
                try {await Save(db,mode);Check(false,$"{mode}: reject {action}");}
                catch(ImportedDataWriteException ex){Check(ex.Reason==reason,$"{mode}: reject {action}");}
            }
            Check(before==await Snapshot(),$"{mode}: {action} preserves database snapshot");
        }
        // A navigation/key move is rejected by EF's immutable composite key before
        // any SQL write, independently of the supplied OriginalValue flag.
        var keyBefore=await Snapshot();
        await using(var db=Context()) {
            var c=await db.ComponentVariants.SingleAsync(x=>x.VariantId==originalId);c.VariantId=manualId;
            try{await Save(db,mode);Check(false,$"{mode}: reject component reparent key change");}
            catch(InvalidOperationException){Check(true,$"{mode}: reject component reparent key change");}
        }
        Check(keyBefore==await Snapshot(),$"{mode}: reparent key change preserves database snapshot");
        foreach(var imported in new[]{false,true}) {
            await using var db=Context();var next=Variant(imported);next.VariantName="temporary key regression";db.Add(next);
            Check(db.Entry(next).Property(x=>x.VariantId).IsTemporary && db.Entry(next.ComponentVariants[0]).Property(x=>x.VariantId).IsTemporary,$"{mode}: new principal and component have tracked temporary keys");
            await Save(db,mode);
            var savedId=db.Entry(next).Property(x=>x.VariantId).CurrentValue;
            await using var verify=Context();Check(savedId!=0 && await verify.CalcVariants.AnyAsync(x=>x.VariantId==savedId && x.IsImport==imported) && await verify.ComponentVariants.CountAsync(x=>x.VariantId==savedId)==1,$"{mode}: persisted import id=0 does not block new {(imported?"import":"manual")} with components");
        }
    }
    // Manual copies can be edited, have their complete component set replaced,
    // and be deleted with a DB cascade while their imported source stays intact.
    var originalSnapshot="";
    await using(var db=Context()) originalSnapshot=JsonSerializer.Serialize(await db.CalcVariants.AsNoTracking().Include(x=>x.ComponentVariants).Where(x=>x.VariantId==originalId).Select(x=>new{x.VariantId,x.IsImport,x.UserId,x.VariantName,x.SnapshotJson,Components=x.ComponentVariants.Select(c=>new{c.ComponentId,c.Consumption})}).SingleAsync());
    int copyId;
    await using(var db=Context()){var copy=Variant(false,originalId);db.Add(copy);await db.SaveChangesAsync();copyId=copy.VariantId;}
    await using(var db=Context()){var copy=await db.CalcVariants.Include(x=>x.ComponentVariants).SingleAsync(x=>x.VariantId==copyId);copy.SnapshotJson="{\"fixture\":\"manual\"}";copy.UserId=-2;db.RemoveRange(copy.ComponentVariants);copy.ComponentVariants=[Component(-2)];await db.SaveChangesAsync();}
    await using(var db=Context()){var copy=await db.CalcVariants.SingleAsync(x=>x.VariantId==copyId);db.Remove(copy);db.SaveChanges();}
    await using(var db=Context()){
        Check(!await db.CalcVariants.AnyAsync(x=>x.VariantId==copyId) && !await db.ComponentVariants.AnyAsync(x=>x.VariantId==copyId),"manual child supports edit/replace/delete and component cascade");
        var after=JsonSerializer.Serialize(await db.CalcVariants.AsNoTracking().Include(x=>x.ComponentVariants).Where(x=>x.VariantId==originalId).Select(x=>new{x.VariantId,x.IsImport,x.UserId,x.VariantName,x.SnapshotJson,Components=x.ComponentVariants.Select(c=>new{c.ComponentId,c.Consumption})}).SingleAsync());
        Check(after==originalSnapshot,"manual copy lifecycle preserves imported source");
    }
}
finally {
    if(created){await using var admin=new NpgsqlConnection(adminConnection.ConnectionString);await admin.OpenAsync();await using var drop=new NpgsqlCommand($"DROP DATABASE \"{databaseName}\" WITH (FORCE)",admin);await drop.ExecuteNonQueryAsync();}
}
Console.WriteLine($"Import guard checks: {passed} PASS, {failures.Count} FAIL.");
return failures.Count==0?0:1;
