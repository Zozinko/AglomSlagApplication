using System.Text.Json;
using UBFBaseLibrary;
using UBFBaseLibrary.Enums;
using UBFCalculationLibrary;

// Public API observations only. These checks do not certify the physical model.
// All inputs come from the local attributed fixtures, never the neighbouring reference.
using var historical = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures/historical-base.json")));
using var workbook = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures/calculation-method-cells.json")));
var b = historical.RootElement.GetProperty("Base");
var cells = workbook.RootElement.GetProperty("months").GetProperty("2008-01");
var failures = new List<string>();
void Check(bool condition, string message) { if (!condition) failures.Add(message); Console.WriteLine($"{(condition ? "PASS" : "FAIL")} {message}"); }
void Close(double actual, double expected, string message, double tolerance = 1e-9)
    => Check(double.IsFinite(actual) && Math.Abs(actual - expected) <= tolerance, $"{message}: {actual:R}, expected {expected:R}");
double N(JsonElement e, string name) => e.GetProperty(name).GetDouble();
double Cell(int row) => N(cells.GetProperty(row.ToString()), "value");
UBF_ShihtaComponent Material(JsonElement e, bool flux) {
    var c = e.GetProperty("Composition");
    return new() {Name=e.GetProperty("Name").GetString()!,Type=flux?UBF_ShihtaComponentType.Flux:UBF_ShihtaComponentType.Aglomerat,
        Rashod=N(e,"Amount"),Fe=N(c,"Fe"),FeO=N(c,"FeO"),CaO=N(c,"CaO"),SiO2=N(c,"SiO2"),Al2O3=N(c,"Al2O3"),MgO=N(c,"MgO"),S=N(c,"S"),TiO2=N(c,"TiO2"),MnO=N(c,"MnO"),P=N(c,"P")};
}
UBF_KoksComponent Coke() {
    var c=b.GetProperty("Coke"); var a=c.GetProperty("AshComposition");
    return new(){Rashod=N(c,"RateKgPerTHm"),Zola=N(c,"AshPct"),Sera=N(c,"SulfurPct"),ZolaFe=N(a,"Fe"),ZolaCaO=N(a,"CaO"),ZolaSiO2=N(a,"SiO2"),ZolaAl2O3=N(a,"Al2O3"),ZolaMgO=N(a,"MgO")};
}
SlagMode Model(bool includePhosphorus=true) {
    var h=b.GetProperty("HotMetal"); var s=b.GetProperty("Slag");
    var m=new SlagMode(){BaseChugun=new(){Si=N(h,"Si"),S=N(h,"S"),Mn=N(h,"Mn"),C=N(h,"C"),P=includePhosphorus?N(h,"P"):0,Ti=N(h,"Ti"),Temp=N(b,"HotMetalTemperatureC")},
        BaseSlag=new(){CaO=N(s,"CaO"),SiO2=N(s,"SiO2"),Al2O3=N(s,"Al2O3"),MgO=N(s,"MgO"),TiO2=N(s,"TiO2"),S=N(s,"S")},BaseKoks=Coke(),ProjectKoks=Coke()};
    m.BaseShihta=b.GetProperty("IronOreMaterials").EnumerateArray().Select(e=>Material(e,false)).Concat(b.GetProperty("Fluxes").EnumerateArray().Select(e=>Material(e,true))).ToList();
    m.SetPartOfZhRM(m.BaseShihta);
    m.ProjectShihta=b.GetProperty("IronOreMaterials").EnumerateArray().Select(e=>Material(e,false)).Concat(b.GetProperty("Fluxes").EnumerateArray().Select(e=>Material(e,true))).ToList();
    for(var i=0;i<m.ProjectShihta.Count;i++) m.ProjectShihta[i].PartOf=m.BaseShihta[i].PartOf;
    return m;
}
var model=Model();
Close(model.BaseShihta.Sum(x=>x.PartOf),1,"DLL normalizes the entire supplied mixed list");
var total=model.BaseShihta.Sum(x=>x.Rashod);
var positiveFlux=model.BaseShihta.First(x=>x.Type==UBF_ShihtaComponentType.Flux && x.Rashod>0);
Close(positiveFlux.PartOf,positiveFlux.Rashod/total,"Flux is included in SetPartOfZhRM normalization");
Check(positiveFlux.PartOf!=positiveFlux.Rashod,"Flux kg/t cannot be passed directly as PartOf");
Close(model.ProjectRashodRudMat,model.RashodRudMat,"unchanged project balanced rate");
Close(model.ProjectRashodRudMatReal,total,"unchanged project restores entered mixed-list consumption");
Close(model.ProjectMassSlagSum,model.MassOfOxSlagSum,"unchanged project mass of slag-forming constituents");
var slag=b.GetProperty("Slag");
foreach(var oxide in new[]{"CaO","SiO2","Al2O3","MgO"}) {
    var result=(double)typeof(SlagMode).GetProperty("FinalProcSlag"+oxide)!.GetValue(model)!;
    Close(result,N(slag,oxide),"unchanged project "+oxide+" follows actual base");
}
Check(N(slag,"TiO2")>0 && N(slag,"S")>0,"fixture has measured nonzero TiO2 and S");
// Characterize a limitation rather than assert that a zero is physically correct.
Close(model.FinalProcSlagTiO2,0,"observed DLL limitation: FinalProcSlagTiO2 does not reproduce actual base");
Close(model.FinalProcSlagS,0,"observed DLL limitation: FinalProcSlagS does not reproduce actual base");
Close(model.GetActivity_S,Cell(611),"DLL sulfur activity agrees with workbook including P");
Check(Math.Abs(Model(false).GetActivity_S-Cell(611))>0.01,"omitting P (current DTO limitation) changes sulfur activity");
Check(Math.Abs(model.RashodRudMat-Cell(626))>1,"DLL mixed-list ore balance differs from workbook separate-ore balance");
Check(Math.Abs(model.MassOfOxSlagSum-Cell(654))>0.01,"DLL slag balance differs from workbook: not numerical tolerance noise");
var wronglyMapped=Model();
var oreTotal=b.GetProperty("IronOreMaterials").EnumerateArray().Sum(x=>N(x,"Amount"));
for(var i=0;i<wronglyMapped.ProjectShihta.Count;i++) {
    var x=wronglyMapped.ProjectShihta[i]; x.PartOf=x.Type==UBF_ShihtaComponentType.Flux?x.Rashod:x.Rashod/oreTotal;
}
Check(wronglyMapped.ProjectMassSlagSum>10000,"regression: mixing ore fractions with flux kg/t produces a false result");
var cokeChanged=Model(); cokeChanged.ProjectKoks.Rashod-=8;
Check(double.IsFinite(cokeChanged.ProjectMassSlagSum) && cokeChanged.ProjectMassSlagSum<model.ProjectMassSlagSum,"public project balance responds to a lower entered coke rate");
Close(model.BaseKoks.Rashod,N(b.GetProperty("Coke"),"RateKgPerTHm"),"independent project input does not alter base coke");
Console.WriteLine($"DLL API checks: {failures.Count} failure(s). Reference Core is the user-accepted target; these checks characterize DLL behavior.");
return failures.Count==0?0:1;
