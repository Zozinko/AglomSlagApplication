using System.Reflection;
using AglomGraphQL.Api.Services;
using AglomSlagServer.Errors;
using AglomSlagServer.Types;
using AglomSlagServer.Types.Inputs.SlagMode;

var checks = 0;
void Equal(object? expected, object? actual)
{
    if (!Equals(expected, actual)) throw new Exception($"Expected {expected}; actual {actual}.");
    checks++;
}
object? Invoke(string method, params object?[] args) => typeof(AglomMaterialService)
    .GetMethod(method, BindingFlags.Static | BindingFlags.NonPublic)!.Invoke(null, args);
var now = new DateTimeOffset(2026, 12, 31, 23, 7, 0, TimeSpan.Zero);
Equal("Агломерат 01.01.2027 04:07", Invoke("DefaultName", now));
Equal("Агломерат 04.11.2026 15:43", Invoke("DefaultName", new DateTimeOffset(2026, 11, 4, 10, 43, 0, TimeSpan.Zero)));
AglomCalculationResult Valid() => new() { Components = [new() { ComponentName = "Итог", ReportFe = 50.837, ReportFeO = 11.125, ReportSiO2 = 8.291,
    ReportAl2O3 = 3.153, ReportCaO = 16.581, ReportMgO = 1.693, ReportS = .024, ReportMnO = .164, ReportTiO2 = .207 }] };
ComponentGuideInput Map(AglomCalculationResult result, string? name = null) => (ComponentGuideInput)Invoke("Map", result, name, now)!;
foreach (var name in new string?[] { null, "", " \t " }) Equal("Агломерат 01.01.2027 04:07", Map(Valid(), name).ComponentName);
Equal("  Имя  ", Map(Valid(), "  Имя  ").ComponentName);
var mapped = Map(Valid());
foreach (var (destination, source) in new[] { ("Fe", "Fe"), ("FeO", "FeO"), ("SiO2", "SiO2"), ("Al2O3", "Al2O3"),
    ("CaO", "CaO"), ("MgO", "MgO"), ("S", "S"), ("MnO", "MnO"), ("TiO2", "TiO2") })
    Equal((float)(double)typeof(AglomComponentResult).GetProperty("Report" + source)!.GetValue(Valid().Components[0])!,
        typeof(ComponentGuideInput).GetProperty(destination + "Content")!.GetValue(mapped));
void Invalid(AglomCalculationResult result)
{
    try { Map(result); throw new Exception("Invalid result accepted."); }
    catch (TargetInvocationException e) when (e.InnerException is ApiException) { checks++; }
}
Invalid(new() { Components = [] });
var duplicate = Valid(); duplicate.Components.Add(duplicate.Components[0]); Invalid(duplicate);
var absent = Valid(); absent.Components[0].ComponentName = "итог"; Invalid(absent);
var nullRows = Valid(); nullRows.Components = null!; Invalid(nullRows);
var nullRow = Valid(); nullRow.Components.Add(null!); Invalid(nullRow);
foreach (var property in new[] { "ReportFe", "ReportFeO", "ReportSiO2", "ReportAl2O3", "ReportCaO", "ReportMgO", "ReportS", "ReportMnO", "ReportTiO2" })
foreach (var bad in new[] { double.NaN, double.PositiveInfinity, double.NegativeInfinity, double.MaxValue, -double.MaxValue })
{
    var result = Valid(); typeof(AglomComponentResult).GetProperty(property)!.SetValue(result.Components[0], bad); Invalid(result);
}
var nonfiniteOther = Valid(); nonfiniteOther.TotalFe = double.NaN; Invalid(nonfiniteOther);
Console.WriteLine($"AGLO-04 material checks: {checks} passed.");
