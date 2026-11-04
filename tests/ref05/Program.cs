using System.Text.Json;
using ReportImport;
using SlagModeSolver;
using SlagModeSolver.DTOs.Periods;

var json = new JsonSerializerOptions(JsonSerializerDefaults.Web) { PropertyNameCaseInsensitive = true };
using var golden = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory,"fixtures/reference-golden.json")));
var passed=0;var failures=new List<string>();
void Check(bool condition,string message){if(condition)passed++;else failures.Add(message);}
void Close(double actual,double expected,string path){Check(double.IsFinite(actual)&&Math.Abs(actual-expected)<=1e-10*Math.Max(1,Math.Abs(expected)),$"{path}: expected {expected:R}, got {actual:R}");}
void Reject(Action action,string code,string fragment){try{action();Check(false,"expected rejection "+fragment);}catch(ReferenceCalculationException ex){Check(ex.Code==code&&ex.Message.Contains(fragment,StringComparison.OrdinalIgnoreCase),$"{code} {fragment}: {ex.Code} {ex.Message}");}}
T Copy<T>(T value)=>JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(value,json),json)!;
ProjectInputsV1 ProjectInputs(PeriodDataV1 p)=>new(){DustKgPerTHm=p.DustKgPerTHm,HotMetalTemperatureC=p.HotMetalTemperatureC,
    Blast=new(){PressureAti=p.Blast.PressureAti,TemperatureC=p.Blast.TemperatureC,HumidityGm3=p.Blast.HumidityGm3,OxygenPct=p.Blast.OxygenPct,NaturalGasM3PerTHm=p.Blast.NaturalGasM3PerTHm},
    HotMetal=new(){Si=p.HotMetal.Si,Mn=p.HotMetal.Mn,C=p.HotMetal.C,P=p.HotMetal.P,Ti=p.HotMetal.Ti,Cr=p.HotMetal.Cr},
    Coke=new(){AshPct=p.Coke.AshPct,SulfurPct=p.Coke.SulfurPct,VolatilesPct=p.Coke.VolatilesPct,DurabilityM25=p.Coke.DurabilityM25,AbrasionM10=p.Coke.AbrasionM10,HotStrength=p.Coke.HotStrength,Reactivity=p.Coke.Reactivity,FractionOver80=p.Coke.FractionOver80,AshComposition=Copy(p.Coke.AshComposition)},
    IronOreMaterials=Copy(p.IronOreMaterials),Fluxes=Copy(p.Fluxes)};
ScenarioSnapshotV1 Snapshot(JsonElement c){
    var b=c.GetProperty("inputBase").Deserialize<PeriodDataV1>(json)!;
    var p=c.GetProperty("inputProject").Deserialize<PeriodDataV1>(json)!;
    var coefficients=c.GetProperty("coefficients");
    List<FactorCoefficientV1> Coeff(string key)=>coefficients.GetProperty(key).EnumerateObject().Select(x=>new FactorCoefficientV1{Key=x.Name,Value=x.Value.GetDouble()}).ToList();
    var result=new ScenarioSnapshotV1{PeriodKind=PeriodKind.Project,OreAmountMode=OreAmountMode.Fraction,Baseline=b,ProjectInputs=ProjectInputs(p),
        Coefficients=new(){Version="historical-control",Coke=Coeff("Coke"),Productivity=Coeff("Productivity")},Limits=c.GetProperty("limits").Deserialize<DiagnosticLimitsV1>(json)!};
    foreach(var list in new[]{b.IronOreMaterials,b.Fluxes,result.ProjectInputs.IronOreMaterials,result.ProjectInputs.Fluxes})
        for(var i=0;i<list.Count;i++){list[i].RowId="row-"+i;list[i].ComponentGuideId=i+1;}
    return result;
}
JsonElement Find(JsonElement actual,string name){
    var alias=name switch{"Item1"=>"temperatureC","Item2"=>"viscosityPoise",_=>name};
    foreach(var property in actual.EnumerateObject())if(string.Equals(property.Name,alias,StringComparison.OrdinalIgnoreCase))return property.Value;
    Check(false,"missing result property "+alias);return default;
}
void CompareNumbers(JsonElement expected,JsonElement actual,string path){
    if(expected.ValueKind==JsonValueKind.Number){if(actual.ValueKind!=JsonValueKind.Number){Check(false,path+" must be numeric");return;}Close(actual.GetDouble(),expected.GetDouble(),path);return;}
    if(expected.ValueKind==JsonValueKind.Object){if(actual.ValueKind!=JsonValueKind.Object){Check(false,path+" object missing");return;}foreach(var p in expected.EnumerateObject())CompareNumbers(p.Value,Find(actual,p.Name),path+"."+p.Name);return;}
    if(expected.ValueKind==JsonValueKind.Array){if(actual.ValueKind!=JsonValueKind.Array){Check(false,path+" array missing");return;}var a=actual.EnumerateArray().ToArray();var e=expected.EnumerateArray().ToArray();Check(a.Length==e.Length,path+" complete array length");for(var i=0;i<Math.Min(a.Length,e.Length);i++)CompareNumbers(e[i],a[i],path+"["+i+"]");}
}
var cases=golden.RootElement.GetProperty("cases").EnumerateArray().ToArray();
Check(cases.Length==8,"eight independent original reference cases");
Check(golden.RootElement.GetProperty("referenceAcceptedByUser").GetString()=="2026-11-02","reference accepted by user");
foreach(var c in cases){
    var name=c.GetProperty("caseId").GetString()!;
    try{
        var input=Snapshot(c);var before=JsonSerializer.Serialize(input,json);var r=ReferencePeriodCalculator.Calculate(input);
        CompareNumbers(c.GetProperty("baseResult"),JsonSerializer.SerializeToElement(r.Base,json),name+".base");
        CompareNumbers(c.GetProperty("projectResult"),JsonSerializer.SerializeToElement(r.Project,json),name+".project");
        var calculated=c.GetProperty("calculatedProject");
        Close(r.CalculatedProject!.Coke.RateKgPerTHm!.Value,calculated.GetProperty("Coke").GetProperty("RateKgPerTHm").GetDouble(),name+".coke");
        Close(r.CalculatedProject.ProductivityTDay!.Value,calculated.GetProperty("ProductivityTDay").GetDouble(),name+".productivity");
        Close(r.CalculatedProject.Blast.FlowM3Min!.Value,calculated.GetProperty("Blast").GetProperty("FlowM3Min").GetDouble(),name+".blast");
        CompareNumbers(calculated.GetProperty("TopGas"),JsonSerializer.SerializeToElement(r.CalculatedProject.TopGas,json),name+".gas");
        Close(r.CalculatedProject.HotMetal.S!.Value,calculated.GetProperty("HotMetal").GetProperty("S").GetDouble(),name+".S");
        Close(r.CalculatedProject.HotMetal.Ti!.Value,calculated.GetProperty("HotMetal").GetProperty("Ti").GetDouble(),name+".Ti");
        Close(r.CalculatedProjectHotMetalFe!.Value,calculated.GetProperty("HotMetal").GetProperty("Fe").GetDouble(),name+".Fe");
        Check(JsonSerializer.Serialize(input,json)==before,name+" input immutability");
        Check(r.ResultJson.Length>1000,name+" explicit canonical result JSON");
        ReferencePeriodCalculator.ValidateCalculation(input,r.ModelVersion,r.InputHash,r.ResultJson);Check(true,name+" canonical save contract");
        var repeat=ReferencePeriodCalculator.Calculate(input);Check(repeat.ResultJson==r.ResultJson,name+" deterministic repeated result");
        Check(r.CalculatedProject.IronOreMaterials[0].RowId==input.ProjectInputs!.IronOreMaterials[0].RowId && r.CalculatedProject.IronOreMaterials[0].ComponentGuideId==input.ProjectInputs.IronOreMaterials[0].ComponentGuideId,name+" calculated row identity");
        Check(r.Diagnostics.Any(x=>x.Code=="REFERENCE_PHASE_CHECK_UNAVAILABLE"),name+" no invented phase gate");
        Console.WriteLine("PASS golden "+name+": complete balance/final/primary/polytherms, immutable input, canonical save");
    }catch(Exception ex){Check(false,name+": "+ex.GetType().Name+" "+ex.Message);Console.WriteLine("FAIL golden "+name+": "+ex.Message);}
}
var unchanged=Snapshot(cases[0]);var changed=Snapshot(cases[1]);
foreach(var kind in new[]{PeriodKind.Base,PeriodKind.Project}){
    var overflow=Copy(unchanged);
    if(kind==PeriodKind.Base){overflow.PeriodKind=kind;overflow.OreAmountMode=OreAmountMode.KgPerTHm;overflow.ProjectInputs=null;}
    var active=overflow.Baseline.IronOreMaterials.Where(x=>x.Amount>0).Take(2).ToArray();
    Check(active.Length==2,"overflow fixture needs two fully specified active materials");
    foreach(var row in active)row.Amount=double.MaxValue;
    Reject(()=>ReferencePeriodCalculator.Calculate(overflow),"VALIDATION_FAILED","baseline.ironOreMaterials");
    var lowTemperature=Copy(unchanged);
    lowTemperature.Baseline.HotMetalTemperatureC=1300;
    if(kind==PeriodKind.Base){lowTemperature.PeriodKind=kind;lowTemperature.OreAmountMode=OreAmountMode.KgPerTHm;lowTemperature.ProjectInputs=null;}
    else lowTemperature.ProjectInputs!.HotMetalTemperatureC=1300;
    var lowResult=ReferencePeriodCalculator.Calculate(lowTemperature);
    Check(lowResult.Diagnostics.Count(x=>x.Code=="REFERENCE_PHASE_CHECK_UNAVAILABLE"&&x.Severity=="Info"&&x.Path=="slag"&&x.Message=="В принятом эталоне нет отдельной проверки liquidus/solidus. T25 — условный показатель вязкости; новый фазовый запрет не применяется.")==1,kind+" exact reference phase limitation");
    Check(lowResult.Base.FinalSlag.SlagTemperature<lowResult.Base.FinalSlag.TempAt25Poise,kind+" base T25 is not a phase refusal");
    if(lowResult.Project is not null)Check(lowResult.Project.FinalSlag.SlagTemperature<lowResult.Project.FinalSlag.TempAt25Poise,"project T25 is not a phase refusal");
}
var legalZero=Copy(unchanged);
var zeroRow=Copy(legalZero.Baseline.IronOreMaterials.First(x=>x.Amount>0));zeroRow.RowId="bug08-legal-zero";zeroRow.Amount=0;
legalZero.Baseline.IronOreMaterials.Add(zeroRow);
Check(ReferencePeriodCalculator.Calculate(legalZero).Base is not null,"individual zero baseline ore remains legal with a positive finite total");
var baseResult=ReferencePeriodCalculator.Calculate(unchanged);
Check(baseResult.Deltas.All(x=>Math.Abs(x.Delta)<1e-9),"unchanged project zero deltas across like units");
var tiOnly=Copy(unchanged);tiOnly.ProjectInputs!.HotMetal.Ti+=0.5;
var tiResult=ReferencePeriodCalculator.Calculate(tiOnly);
Close(tiResult.CalculatedProject!.HotMetal.Ti!.Value,unchanged.Baseline.HotMetal.Ti!.Value,"Ti-only reference unchanged branch uses baseline Ti");
Close(tiResult.CalculatedProjectHotMetalFe!.Value,100-(tiResult.CalculatedProject.HotMetal.Si!.Value+tiResult.CalculatedProject.HotMetal.S!.Value+tiResult.CalculatedProject.HotMetal.Mn!.Value+tiResult.CalculatedProject.HotMetal.C!.Value+tiResult.CalculatedProject.HotMetal.P!.Value+tiResult.CalculatedProject.HotMetal.Ti!.Value),"calculated Fe uses returned Ti");
var originalHash=ReferencePeriodCalculator.ComputeInputHash(unchanged);var metadata=Copy(unchanged);
metadata.Source.FileName="different.xlsx";metadata.Source.SourceVariantId=123;metadata.Source.ComparisonBaseVariantId=456;metadata.UserComment="different";metadata.Baseline.Name="different period";
metadata.Values=[new(){Path="baseline",Origin=ValueOrigin.LegacyUnknown,Reason="other provenance"}];metadata.ExtensionData=new(){["unknown"]=JsonSerializer.SerializeToElement(new{key="value"})};
metadata.Baseline.IronOreMaterials[0].RowId="different-row";metadata.Baseline.IronOreMaterials[0].ComponentGuideId=987;metadata.Coefficients.Version="other label";
Check(ReferencePeriodCalculator.ComputeInputHash(metadata)==originalHash,"metadata/provenance/extensions/row IDs do not affect physical hash");
var coefficientOrder=Copy(unchanged);coefficientOrder.Coefficients.Coke.Reverse();coefficientOrder.Coefficients.Productivity.Reverse();foreach(var c in coefficientOrder.Coefficients.Coke)c.Key=c.Key.ToLowerInvariant();
Check(ReferencePeriodCalculator.ComputeInputHash(coefficientOrder)==originalHash,"coefficient order/case do not affect hash");
foreach(var mutation in new Action<ScenarioSnapshotV1>[] {x=>x.ProjectInputs!.Blast.NaturalGasM3PerTHm+=1,x=>x.Coefficients.Coke[0].Value+=.01,x=>x.Limits.DustFeOPct+=1}){var x=Copy(unchanged);mutation(x);Check(ReferencePeriodCalculator.ComputeInputHash(x)!=originalHash,"physical/settings change invalidates hash");Reject(()=>ReferencePeriodCalculator.ValidateCalculation(x,baseResult.ModelVersion,baseResult.InputHash,baseResult.ResultJson),"VALIDATION_FAILED","не соответствует");}
var compositionChanged=Copy(unchanged);compositionChanged.ProjectInputs!.IronOreMaterials.First(x=>x.Amount>0).Composition.CaO+=.2;
Check(Math.Abs(ReferencePeriodCalculator.Calculate(compositionChanged).Project!.Balance.Slag.CaO!.Value-baseResult.Project!.Balance.Slag.CaO!.Value)>1e-6,"composition changes project balance");
var coeffChanged=Copy(changed);coeffChanged.Coefficients.Coke.Single(x=>x.Key=="NaturalGasReplacement").Value+=.1;
Close(ReferencePeriodCalculator.Calculate(coeffChanged).CalculatedProject!.Coke.RateKgPerTHm!.Value,ReferencePeriodCalculator.Calculate(changed).CalculatedProject!.Coke.RateKgPerTHm!.Value-1,"explicit gas coefficient changes coke by one kg/t for gas+10");
var missing=Copy(unchanged);missing.Baseline.IronOreMaterials.First(x=>x.Amount>0).Composition.Fe=null;
Reject(()=>ReferencePeriodCalculator.Calculate(missing),"VALIDATION_FAILED","composition.fe");
missing=Copy(unchanged);missing.Coefficients.Coke.Clear();Reject(()=>ReferencePeriodCalculator.Calculate(missing),"VALIDATION_FAILED","coefficients.coke");
missing=Copy(unchanged);missing.Baseline.IronOreMaterials.First(x=>x.Amount>0).Reducibility=null;Reject(()=>ReferencePeriodCalculator.Calculate(missing),"VALIDATION_FAILED","reducibility");
var unused=Copy(unchanged);foreach(var p in new[]{unused.Baseline.IronOreMaterials,unused.ProjectInputs!.IronOreMaterials})foreach(var row in p.Where(x=>x.Amount==0)){row.Composition=new();row.Reducibility=null;row.MoisturePct=null;}
foreach(var row in unused.Baseline.Fluxes.Concat(unused.ProjectInputs.Fluxes)){row.Composition.Fe=null;row.Composition.FeO=null;row.Composition.Cr=null;}
unused.ProjectInputs.HotMetal.Cr=.123;
var unusedResult=ReferencePeriodCalculator.Calculate(unused);Close(unusedResult.Project!.FinalSlag.Eta1450,baseResult.Project!.FinalSlag.Eta1450,"inactive/null unused inputs do not change final viscosity");
Check(unusedResult.CalculatedProject!.HotMetal.Cr==.123,"unused Cr preserved in calculated input view");
var gasFallback=Copy(unchanged);gasFallback.Baseline.TopGas.CO=null;gasFallback.Baseline.Blast.FlowM3Min=null;
Check(ReferencePeriodCalculator.Calculate(gasFallback).Diagnostics.Any(x=>x.Code=="REFERENCE_DIRECT_REDUCTION_FALLBACK"),"missing gas uses explicit existing fallback");
var invalidOutput=Copy(unchanged);invalidOutput.Baseline.HotMetal.S=0;Reject(()=>ReferencePeriodCalculator.Calculate(invalidOutput),"CALCULATION_FAILED","результат");
Reject(()=>ReferencePeriodCalculator.ValidateCalculation(unchanged,baseResult.ModelVersion,baseResult.InputHash,"{}"),"VALIDATION_FAILED","JSON");
var invalidUnused=Copy(unchanged);invalidUnused.ProjectInputs!.HotMetal.Cr=101;Reject(()=>ReferencePeriodCalculator.Calculate(invalidUnused),"VALIDATION_FAILED","Cr");
var baseOnly=Copy(unchanged);baseOnly.PeriodKind=PeriodKind.Base;baseOnly.OreAmountMode=OreAmountMode.KgPerTHm;baseOnly.ProjectInputs=null;baseOnly.Baseline.Blast.TemperatureC=null;
baseOnly.Baseline.Coke.DurabilityM25=null;baseOnly.Baseline.Coke.AbrasionM10=null;baseOnly.Baseline.Coke.HotStrength=null;baseOnly.Baseline.Coke.Reactivity=null;foreach(var row in baseOnly.Baseline.IronOreMaterials)row.Reducibility=null;
var onlyBaseResult=ReferencePeriodCalculator.Calculate(baseOnly);CompareNumbers(cases[0].GetProperty("baseResult"),JsonSerializer.SerializeToElement(onlyBaseResult.Base,json),"base-only-unused-tech-fields");Check(onlyBaseResult.Project is null && onlyBaseResult.CalculatedProject is null && onlyBaseResult.Deltas.Count==0,"base-only result does not invent project outputs");
var disabledBlast=Copy(unchanged);disabledBlast.Coefficients.Coke.Single(x=>x.Key=="HotBlast").Value=0;disabledBlast.Coefficients.Productivity.Single(x=>x.Key=="HotBlast").Value=0;disabledBlast.Baseline.Blast.TemperatureC=null;disabledBlast.ProjectInputs!.Blast.TemperatureC=null;Check(ReferencePeriodCalculator.Calculate(disabledBlast).Project is not null,"disabled HotBlast factor allows unknown unused temperature");
var defaults=ReferencePeriodCalculator.ReferenceDefaultSettings();Check(defaults.ModelVersion==ReferencePeriodCalculator.ModelVersion,"preset exposes current model version");Check(defaults.CoefficientCatalog.Count==28,"coefficient catalog covers both complete groups");foreach(var row in defaults.CoefficientCatalog)Check(!string.IsNullOrWhiteSpace(row.Unit)&&!string.IsNullOrWhiteSpace(row.Description)&&!string.IsNullOrWhiteSpace(row.Label),"catalog units and meaning "+row.Group+"/"+row.Key);Close(defaults.Coefficients.Coke.Single(x=>x.Key=="NaturalGasReplacement").Value!.Value,.7,"explicit reference default gas replacement");Close(unchanged.Coefficients.Coke.Single(x=>x.Key=="NaturalGasReplacement").Value!.Value,.8,"historical control settings remain distinct");
foreach(var date in new[]{(2008,1),(2025,11),(2026,6)}){
    using var stream=File.OpenRead(Path.Combine(AppContext.BaseDirectory,"fixtures/monthly-control.xlsx"));
    var report=MonthlyExcelReportReader.Read(stream,"monthly-control.xlsx",date.Item1,date.Item2,new(true));
    var b=report.BasePeriod;var p=ProjectInputs(b);var total=p.IronOreMaterials.Sum(x=>x.Amount!.Value);foreach(var row in p.IronOreMaterials)row.Amount/=total;
    var input=new ScenarioSnapshotV1{PeriodKind=PeriodKind.Project,OreAmountMode=OreAmountMode.Fraction,Baseline=b,ProjectInputs=p,Coefficients=Copy(defaults.Coefficients),Limits=Copy(defaults.Limits)};
    try{var result=ReferencePeriodCalculator.Calculate(input);Check(result.Project is not null,"nullable monthly import "+report.Period+" calculates with explicitly chosen default preset");Check(result.Diagnostics.Any(x=>x.Code=="REFERENCE_REDUCIBILITY_ZERO"),"nullable monthly missing reducibility explicit disabled-factor rule "+report.Period);Console.WriteLine("PASS nullable monthly "+report.Period);}
    catch(Exception ex){Check(false,"nullable month "+report.Period+": "+ex.Message);Console.WriteLine("FAIL nullable month "+report.Period+": "+ex.Message);}
}
Console.WriteLine($"Reference checks: {passed} PASS, {failures.Count} FAIL.");foreach(var failure in failures)Console.WriteLine("FAIL "+failure);
return failures.Count==0?0:1;
