using System.Text.Json;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using DBStructure.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

string Required(string key) => Environment.GetEnvironmentVariable(key) ?? throw new InvalidOperationException("Missing test setting " + key);
var admin = new NpgsqlConnectionStringBuilder { Host=Required("DB_HOST"),Port=int.Parse(Required("DB_PORT")),Username=Required("DB_USER"),Password=Required("DB_PASSWORD"),Database="postgres",Pooling=false };
var database = "VersionChecks_"+Guid.NewGuid().ToString("N");
var connection = new NpgsqlConnectionStringBuilder(admin.ConnectionString){Database=database};
var options = new DbContextOptionsBuilder<SlagModeContext>().UseNpgsql(connection.ConnectionString).Options;
SlagModeContext Db() => new(options);
var passed=0;var failures=new List<string>();
void Check(bool condition,string name){if(condition){passed++;Console.WriteLine("PASS "+name);}else{failures.Add(name);Console.WriteLine("FAIL "+name);}}
async Task<string> Sql(string command){await using var c=new NpgsqlConnection(connection.ConnectionString);await c.OpenAsync();await using var q=new NpgsqlCommand(command,c);return Convert.ToString(await q.ExecuteScalarAsync())??"";}
async Task<string> State(int id)=>await Sql($$"""
SELECT jsonb_build_object('root',(SELECT to_jsonb(v) FROM "CalcVariants" v WHERE "VariantId"={{id}}),
'components',(SELECT jsonb_agg(to_jsonb(c) ORDER BY "ComponentId") FROM "ComponentVariants" c WHERE "VariantId"={{id}}),
'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY "Revision") FROM "VariantHistories" h WHERE "VariantId"={{id}}))::text
""");
CalcVariant Variant(bool imported=false)=>new(){UserId=-1,BfId=-1,BlastFurnace=null!,CalcDate=DateTime.UtcNow,SaveTime=DateTime.UtcNow,
 VariantName="old name",IsImport=imported,SnapshotJson="{\"exact\":0.1234567890123456}",CalculationJson="{\"saved\":\"old result\"}",
 ComponentVariants=[new(){ComponentId=-1,ComponentName="archived composition",Consumption=100,FeContent=58.12345f}]};
async Task Save(SlagModeContext db,string mode){switch(mode){case "sync":db.SaveChanges();break;case "sync-true":db.SaveChanges(true);break;case "sync-false":db.SaveChanges(false);break;case "async":await db.SaveChangesAsync();break;case "async-true":await db.SaveChangesAsync(true);break;case "async-false":await db.SaveChangesAsync(false);break;}}
async Task<int> Create(bool imported=false){await using var db=Db();var row=Variant(imported);db.Add(row);await db.SaveChangesAsync();return row.VariantId;}
async Task<bool> TryRace(SlagModeContext db,bool asynchronous){try{if(asynchronous)await db.SaveChangesAsync();else db.SaveChanges();return true;}catch(VariantVersionConflictException){return false;}catch(DbUpdateConcurrencyException){return false;}}
var created=false;
try{
 await using(var c=new NpgsqlConnection(admin.ConnectionString)){await c.OpenAsync();await using var q=new NpgsqlCommand($"CREATE DATABASE \"{database}\"",c);await q.ExecuteNonQueryAsync();created=true;}
 await using(var db=Db())await db.GetService<IMigrator>().MigrateAsync("20261102135723_ImportHistoryAndCalculation");
 Check(await Sql("SELECT string_agg(\"Revision\"::text,',' ORDER BY \"VariantId\") FROM \"CalcVariants\" WHERE \"VariantId\" IN (-1,-2);")=="1,1","migration assigns revision 1 to both existing demo rows");
 await using(var db=Db())await db.Database.MigrateAsync();
 Check(await Sql("SELECT string_agg(\"Revision\"::text,',' ORDER BY \"VariantId\") FROM \"CalcVariants\" WHERE \"VariantId\" IN (-101,-102);")=="1,1","full demo rows start at revision 1");
 Check(await Sql("SELECT string_agg(\"VariantId\"::text,',' ORDER BY \"VariantId\") FROM \"CalcVariants\";")=="-102,-101,-2","clean migration contains exactly the retained legacy demo and the two full demos");
 foreach(var mode in new[]{"sync","sync-true","sync-false","async","async-true","async-false"}){
  int id;
  await using(var db=Db()){var row=Variant();row.Revision=999;db.Add(row);await Save(db,mode);id=db.Entry(row).Property(x=>x.VariantId).CurrentValue;}
  Check(await Sql($"SELECT \"Revision\" FROM \"CalcVariants\" WHERE \"VariantId\"={id};")=="1",mode+": server initializes new manual version");
  Check(await Sql($"SELECT count(*) FROM \"VariantHistories\" WHERE \"VariantId\"={id};")=="0",mode+": creation has no fictitious previous history");
  await using(var db=Db()){var row=await db.CalcVariants.SingleAsync(x=>x.VariantId==id);row.VariantName="new name";row.SnapshotJson="{\"new\":true}";row.CalculationJson=null;await Save(db,mode);}
  await using(var db=Db()){
   var row=await db.CalcVariants.AsNoTracking().SingleAsync(x=>x.VariantId==id);var old=await db.VariantHistories.SingleAsync(x=>x.VariantId==id);
   Check(row.Revision==2 && old.Revision==1 && old.OwnerUserId==-1 && old.Operation=="updated",mode+": update archives prior owner/version and increments token");
   Check(JsonDocument.Parse(old.MetadataJson).RootElement.GetProperty("VariantName").GetString()=="old name" && JsonDocument.Parse(old.MetadataJson).RootElement.GetProperty("Revision").GetInt32()==1,mode+": metadata is the old revision");
   Check(JsonDocument.Parse(old.SnapshotJson!).RootElement.GetProperty("exact").GetDouble()==0.1234567890123456 && old.CalculationJson!.Contains("old result"),mode+": exact full input and calculation preimage retained");
   Check(JsonDocument.Parse(old.ComponentsJson).RootElement[0].GetProperty("Consumption").GetSingle()==100,mode+": independent component preimage retained");
  }
  await using(var db=Db()){var c=await db.ComponentVariants.SingleAsync(x=>x.VariantId==id);c.Consumption=200;await Save(db,mode);}
  Check(await Sql($"SELECT \"Revision\" FROM \"CalcVariants\" WHERE \"VariantId\"={id};")=="3" && await Sql($"SELECT count(*) FROM \"VariantHistories\" WHERE \"VariantId\"={id};")=="2",mode+": unloaded principal advances on a component-only edit");
  await using(var db=Db()){var row=await db.CalcVariants.SingleAsync(x=>x.VariantId==id);db.Remove(row);await Save(db,mode);}
  Check(await Sql($"SELECT count(*) FROM \"CalcVariants\" WHERE \"VariantId\"={id};")=="0" && await Sql($"SELECT count(*) FROM \"VariantHistories\" WHERE \"VariantId\"={id};")=="3",mode+": deletion preserves all history without FK");
  var before=await State(id);
  foreach(var action in new[]{"edit","delete","insert"}){
   await using var db=Db();var old=await db.VariantHistories.FirstAsync(x=>x.VariantId==id);
   if(action=="edit")old.MetadataJson="{}";
   if(action=="delete")db.Remove(old);
   if(action=="insert")db.VariantHistories.Add(new(){VariantId=id,Revision=999,OwnerUserId=-1,ChangedAt=DateTime.UtcNow,Operation="forged",MetadataJson="{}",ComponentsJson="[]"});
   try{await Save(db,mode);Check(false,mode+": reject history "+action);}catch(VariantHistoryReadOnlyException){Check(true,mode+": reject history "+action);}
   Check(await State(id)==before,mode+": history "+action+" cannot write any state");
  }
 }
 // Fully loaded two-context snapshots give both operations the same original token.
 foreach(var asynchronous in new[]{false,true})foreach(var deleting in new[]{false,true}){
  var id=await Create();await using var a=Db();await using var b=Db();
  var left=await a.CalcVariants.SingleAsync(x=>x.VariantId==id);var right=await b.CalcVariants.SingleAsync(x=>x.VariantId==id);
  left.VariantName="race winner A";if(deleting)b.Remove(right);else right.VariantName="race winner B";
  var outcomes=await Task.WhenAll(Task.Run(()=>TryRace(a,asynchronous)),Task.Run(()=>TryRace(b,asynchronous)));
  Check(outcomes.Count(x=>x)==1,$"{(asynchronous?"async":"sync")} update/{(deleting?"delete":"update")}: exactly one writer wins");
  Check(await Sql($"SELECT count(*) FROM \"VariantHistories\" WHERE \"VariantId\"={id};")=="1","race persists only one exact previous revision");
  await using var verify=Db();var survivor=await verify.CalcVariants.SingleOrDefaultAsync(x=>x.VariantId==id);
  Check(survivor is null?deleting:survivor.Revision==2,"race leaves a valid winning state");
 }
 // Failed history and failed child SQL both roll back token, scalars, JSON and preimage.
 foreach(var table in new[]{"VariantHistories","ComponentVariants"}){
  var id=await Create();var before=await State(id);
  await Sql($$"""
CREATE FUNCTION ref08_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'isolated failure' USING ERRCODE='23514'; END $$;
CREATE TRIGGER ref08_failure AFTER INSERT OR UPDATE ON "{{table}}" FOR EACH ROW WHEN (NEW."VariantId"={{id}}) EXECUTE FUNCTION ref08_failure();
""");
  try{await using var db=Db();var row=await db.CalcVariants.Include(x=>x.ComponentVariants).SingleAsync(x=>x.VariantId==id);row.VariantName="must roll back";row.SnapshotJson="{}";row.CalculationJson=null;row.ComponentVariants[0].Consumption=400;
   try{await db.SaveChangesAsync();Check(false,"force "+table+" failure");}catch(DbUpdateException){Check(true,"force "+table+" failure");}
   Check(await State(id)==before,"failed "+table+" SQL rolls back complete write set including history/token");
  }finally{await Sql($"DROP TRIGGER ref08_failure ON \"{table}\"; DROP FUNCTION ref08_failure();");}
 }
 var imported=await Create(true);var importBefore=await State(imported);
 foreach(var mode in new[]{"sync","sync-true","sync-false","async","async-true","async-false"}){
  await using var db=Db();var row=await db.CalcVariants.SingleAsync(x=>x.VariantId==imported);row.IsImport=false;row.VariantName="must not change";
  try{await Save(db,mode);Check(false,mode+": import guard precedes history");}catch(ImportedDataWriteException){Check(true,mode+": import guard precedes history");}
  Check(await State(imported)==importBefore,mode+": imported refusal creates no history and changes no previous data");
 }
 var templateId=await Create();await Sql($$"""
INSERT INTO "CalcVariants" SELECT (jsonb_populate_record(NULL::"CalcVariants",to_jsonb(v)||'{"VariantId":0}'::jsonb)).* FROM "CalcVariants" v WHERE "VariantId"={{templateId}};
INSERT INTO "ComponentVariants" SELECT (jsonb_populate_record(NULL::"ComponentVariants",to_jsonb(c)||'{"VariantId":0}'::jsonb)).* FROM "ComponentVariants" c WHERE "VariantId"={{templateId}};
""");
 await using(var db=Db()){var c=await db.ComponentVariants.SingleAsync(x=>x.VariantId==0);c.Consumption=333;await db.SaveChangesAsync();}
 Check(await Sql("SELECT \"Revision\" FROM \"CalcVariants\" WHERE \"VariantId\"=0;")=="2" && await Sql("SELECT count(*) FROM \"VariantHistories\" WHERE \"VariantId\"=0;")=="1","persisted manual id zero advances via component-only write");
 foreach(var mode in new[]{"sync-false","async-false"}){
  var id=await Create();using var services=new ServiceCollection().AddPooledDbContextFactory<SlagModeContext>(x=>x.UseNpgsql(connection.ConnectionString),poolSize:1).BuildServiceProvider();
  var factory=services.GetRequiredService<IDbContextFactory<SlagModeContext>>();SlagModeContext? firstLease=null;VariantHistory? retained=null;
  await using(var db=await factory.CreateDbContextAsync()){firstLease=db;var row=await db.CalcVariants.SingleAsync(x=>x.VariantId==id);row.VariantName="saved without accept";await Save(db,mode);retained=db.ChangeTracker.Entries<VariantHistory>().Single().Entity;
   var committed=await State(id);retained.Operation="forged in same lease";
   try{await db.SaveChangesAsync();Check(false,mode+": committed history remains immutable before AcceptAllChanges");}catch(VariantHistoryReadOnlyException){Check(true,mode+": committed history remains immutable before AcceptAllChanges");}
   Check(await State(id)==committed,mode+": same-lease history tampering changes no stored data");}
  var before=await State(id);
  await using(var db=await factory.CreateDbContextAsync()){
   Check(ReferenceEquals(firstLease,db),mode+": pooled context actually reused");
   retained!.Revision=999;retained.Operation="forged after pooled reuse";db.VariantHistories.Add(retained);
   try{await db.SaveChangesAsync();Check(false,mode+": prior lease history cannot become authority");}catch(VariantHistoryReadOnlyException){Check(true,mode+": prior lease history cannot become authority");}
   Check(await State(id)==before,mode+": pooled refusal preserves original stored history");
  }
  await using(var db=await factory.CreateDbContextAsync()){var row=await db.CalcVariants.SingleAsync(x=>x.VariantId==id);row.VariantName="fresh lease save";await db.SaveChangesAsync();}
  Check(await Sql($"SELECT \"Revision\" FROM \"CalcVariants\" WHERE \"VariantId\"={id};")=="3" && await Sql($"SELECT count(*) FROM \"VariantHistories\" WHERE \"VariantId\"={id};")=="2",mode+": fresh lease has no carried pending history");
 }
}finally{if(created){await using var c=new NpgsqlConnection(admin.ConnectionString);await c.OpenAsync();await using var q=new NpgsqlCommand($"DROP DATABASE \"{database}\" WITH (FORCE)",c);await q.ExecuteNonQueryAsync();}}
Console.WriteLine($"Version/history checks: {passed} PASS, {failures.Count} FAIL.");
return failures.Count==0?0:1;
