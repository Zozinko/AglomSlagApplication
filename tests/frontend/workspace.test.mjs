import test from 'node:test';
import assert from 'node:assert/strict';
import {openTab,numberInput,markEdited,removeDraftRow,captureOperation,applySaveResponse,applyCalculationResponse,resetWorkspaceState,bounds,calculationIsCurrent,displayObject,getKnownField,setKnownField,fmt} from '../../Soft/AglomSlagServer/wwwroot/state.js';
import {chartSeries} from '../../Soft/AglomSlagServer/wwwroot/charts.js';
import {numericFieldHtml,fields,resultFields} from '../../Soft/AglomSlagServer/wwwroot/editor.js';
import {unitFor} from '../../Soft/AglomSlagServer/wwwroot/export-formats.js';

const snapshot=()=>({periodKind:'Project',baseline:{coke:{rateKgPerTHm:0},ironOreMaterials:[{rowId:'base',amount:12,composition:{fe:null}}]},projectInputs:{ironOreMaterials:[{rowId:'a',amount:.4},{rowId:'b',amount:.6}]},coefficients:{coke:[]},limits:{},source:{},values:[]});
const result=()=>({modelVersion:'m1',inputHash:'hash',base:{finalSlag:{polytherm:[{temperatureC:1200,viscosityPoise:240},{temperatureC:1500,viscosityPoise:2}],slagTemperature:1400,etaAtSlagTemperature:7}},project:null});
const variant=(s=snapshot(),revision=1)=>({variantId:17,revision,variantName:'Проект',userId:1,bfId:-1,isImport:false,snapshotJson:JSON.stringify(s),calculation:{modelVersion:'m1',inputHash:'hash',resultJson:JSON.stringify(result())}});
const defer=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};

test('decimal engineering input: null and zero distinct, comma/exponent exact, hex/binary/nonfinite rejected',()=>{
  assert.equal(numberInput('  '),null);assert.equal(numberInput('0'),0);assert.equal(numberInput('-0'),-0);assert.equal(numberInput('1,23456789012345'),1.23456789012345);assert.equal(numberInput(' -.5e+2 '),-50);assert.equal(numberInput('2,5e-3'),.0025);
  for(const invalid of ['0x10','0b10','0o7','Infinity','NaN','1e309','1,2,3','2 000','3px'])assert.throws(()=>numberInput(invalid));
});
test('opening two tabs never shares nested draft/calculation arrays; saved exact JSON remains unchanged',()=>{
  const v=variant(),a=openTab(v,'a'),b=openTab(v,'b');a.draftSnapshot.baseline.ironOreMaterials[0].composition.fe=63;a.calculation.base.finalSlag.polytherm[0].viscosityPoise=300;
  assert.equal(b.draftSnapshot.baseline.ironOreMaterials[0].composition.fe,null);assert.equal(b.draftSnapshot.baseline.coke.rateKgPerTHm,0);assert.equal(b.calculation.base.finalSlag.polytherm[0].viscosityPoise,240);assert.equal(a.serverVariant.snapshotJson,v.snapshotJson);assert.equal(JSON.parse(v.snapshotJson).baseline.ironOreMaterials[0].composition.fe,null);
});
test('metadata retains result, physics marks stale, invalid row text survives row deletion/remapping',()=>{
  const tab=openTab(variant(),'a');markEdited(tab,false);assert.equal(tab.stale,false);assert.equal(tab.editSequence,1);assert.equal(tab.physicalRevision,0);markEdited(tab,true);assert.equal(tab.stale,true);assert.equal(calculationIsCurrent(tab,'m1'),false);
  tab.invalidFields={'projectInputs.ironOreMaterials.0.amount':'not a number','projectInputs.ironOreMaterials.1.amount':'bad','limits.maxViscosity1450':'?'};
  removeDraftRow(tab,'projectInputs.ironOreMaterials',0);assert.equal(tab.draftSnapshot.projectInputs.ironOreMaterials[0].rowId,'b');assert.deepEqual(tab.invalidFields,{'projectInputs.ironOreMaterials.0.amount':'bad','limits.maxViscosity1450':'?'});
});
test('late successful save adopts version but preserves newer local input and invalid raw text',async()=>{
  const tab=openTab(variant(),'a');markEdited(tab);const operation=captureOperation(tab),pending=defer();const apply=pending.promise.then(v=>applySaveResponse(tab,v,operation));
  tab.draftSnapshot.projectInputs.ironOreMaterials[0].amount=.3;tab.invalidFields={'limits.maxViscosity1450':'?'};markEdited(tab);pending.resolve(variant(operation.snapshot,2));await apply;
  assert.equal(tab.revision,2);assert.equal(tab.dirty,true);assert.equal(tab.draftSnapshot.projectInputs.ironOreMaterials[0].amount,.3);assert.equal(tab.invalidFields['limits.maxViscosity1450'],'?');assert.equal(JSON.parse(tab.serverVariant.snapshotJson).projectInputs.ironOreMaterials[0].amount,.4);
});
test('successful save with unchanged draft resets dirty and exact result; rejected conflict never overwrites draft',async()=>{
  const tab=openTab(variant(),'a');markEdited(tab);const operation=captureOperation(tab);applySaveResponse(tab,variant(operation.snapshot,2),operation);assert.equal(tab.dirty,false);assert.equal(tab.revision,2);
  tab.draftSnapshot.projectInputs.ironOreMaterials[0].amount=.2;markEdited(tab);const pending=defer(),failed=pending.promise.then(v=>applySaveResponse(tab,v,captureOperation(tab)));pending.reject(Object.assign(new Error('Conflict'),{code:'VERSION_CONFLICT'}));await assert.rejects(failed,{code:'VERSION_CONFLICT'});assert.equal(tab.revision,2);assert.equal(tab.draftSnapshot.projectInputs.ironOreMaterials[0].amount,.2);assert.equal(tab.dirty,true);
});
test('late calculate result is stale only after physics changed, not after metadata edit',async()=>{
  const tab=openTab(variant(),'a'),operation=captureOperation(tab),pending=defer();const response=pending.promise.then(r=>applyCalculationResponse(tab,{...r,resultJson:JSON.stringify(r)},operation));markEdited(tab,false);pending.resolve(result());await response;assert.equal(tab.stale,false);
  const physics=captureOperation(tab);markEdited(tab,true);applyCalculationResponse(tab,{...result(),resultJson:JSON.stringify(result())},physics);assert.equal(tab.stale,true);assert.equal(tab.dirty,true);
});
test('account reset drops all private tabs, imported file and confirmation; late target no longer exists',async()=>{
  const tab=openTab(variant(),'a'),state={tabs:[tab],activeKey:'a',import:{file:new Blob(['private']),confirmed:true},page:{items:[variant()]},preset:{secret:'private'},mode:'import'};const operation=captureOperation(tab),pending=defer();const response=pending.promise.then(r=>{const target=state.tabs.find(t=>t.key===operation.key);if(target)applyCalculationResponse(target,r,operation);});resetWorkspaceState(state);pending.resolve(result());await response;
  assert.deepEqual(state,{tabs:[],activeKey:null,import:null,page:null,preset:null,mode:'workspace'});
});
test('range includes every finite point above 90; stale/missing series omitted; final and primary independent',()=>{
  const a=openTab(variant(),'a'),b=openTab(variant(),'b');b.stale=true;a.calculation.base.primarySlag={polytherm:[{temperatureC:1000,viscosityPoise:900}],startMeltingTemperature:1100,viscosityAtStart:400};
  const final=chartSeries([a,b,{key:'empty',calculation:null}]);assert.equal(final.length,1);assert.ok(bounds(final).y1>240);assert.ok(bounds(final).x0<1200);assert.ok(bounds(final).x1>1500);
  const primary=chartSeries([a,b],'primarySlag');assert.equal(primary.length,1);assert.equal(primary[0].points[0].viscosityPoise,900);assert.ok(bounds(primary).y1>900);assert.equal(bounds([]),null);assert.equal(bounds([{points:[{temperatureC:Infinity,viscosityPoise:1},{temperatureC:1,viscosityPoise:NaN}]}]),null);
});
test('raw PascalCase import reports normalize for display without mutating exact server evidence',()=>{
  const raw={Issues:[{Code:'MissingValue',Source:'Шлак!E8'}],CellSources:[{Cells:[{Address:'E8',RawValue:null}]}],BasePeriod:{TopGas:{CO:1,CO2:2,H2:3}}};const display=displayObject(raw);assert.equal(display.issues[0].source,'Шлак!E8');assert.equal(display.cellSources[0].cells[0].rawValue,null);assert.deepEqual(display.basePeriod.topGas,{co:1,co2:2,h2:3});assert.ok(raw.Issues&&!raw.issues);
});
test('preview scalar display resolves CO and CO2 map paths to actual numeric values',()=>{
  const data={topGas:{co:22.7,co2:19.4,h2:6.1}};
  assert.equal(getKnownField(data,'TopGas.CO'),22.7);assert.equal(getKnownField(data,'TopGas.CO2'),19.4);assert.equal(getKnownField(data,'TopGas.H2'),6.1);assert.notEqual(fmt(getKnownField(data,'TopGas.CO')),'—');assert.notEqual(fmt(getKnownField(data,'TopGas.CO2')),'—');
});
test('canonical API cO/cO2 fields display and edit in place, preserving unknown JSON extensions',()=>{
  const raw=JSON.stringify({baseline:{topGas:{cO:23.4,cO2:19.2,h2:5.5,VendorGas:{CO:99}}},UnknownExtension:{CO:123}}),tab=openTab({...variant(),snapshotJson:raw},'gas');
  assert.equal(getKnownField(tab.draftSnapshot,'baseline.topGas.co'),23.4);assert.equal(getKnownField(tab.draftSnapshot,'baseline.topGas.co2'),19.2);
  assert.match(numericFieldHtml(tab.draftSnapshot,'baseline.topGas.co',false),/value="23\.4"/);assert.match(numericFieldHtml(tab.draftSnapshot,'baseline.topGas.co2',false),/value="19\.2"/);
  setKnownField(tab.draftSnapshot,'baseline.topGas.co',24.1);setKnownField(tab.draftSnapshot,'baseline.topGas.co2',20.1);
  assert.deepEqual(Object.keys(tab.draftSnapshot.baseline.topGas),['cO','cO2','h2','VendorGas']);assert.equal(tab.draftSnapshot.baseline.topGas.cO,24.1);assert.equal(tab.draftSnapshot.baseline.topGas.cO2,20.1);assert.equal(tab.draftSnapshot.baseline.topGas.VendorGas.CO,99);assert.equal(tab.draftSnapshot.UnknownExtension.CO,123);assert.equal(tab.serverVariant.snapshotJson,raw);
});
test('1400–1500 difference and diagnostic limit use poise while 7–25 gradient keeps poise per degree',()=>{
  const row=resultFields.find(([path])=>path==='finalSlag.gradient1400To1500');
  assert.equal(row[2],'пуаз');assert.match(row[1],/Разность вязкостей/);assert.match(row[1],/η\(1400 °C\) − η\(1500 °C\)/);
  assert.equal(fields.maxGradient1400To1500[1],'пуаз');assert.match(fields.maxGradient1400To1500[2],/разности η\(1400 °C\) − η\(1500 °C\)/);
  const html=numericFieldHtml({limits:{maxGradient1400To1500:8}},'limits.maxGradient1400To1500',false);assert.match(html,/>пуаз</);assert.match(html,/Предел разности/);assert.doesNotMatch(html,/пуаз\/°C/);
  assert.equal(resultFields.find(([path])=>path==='finalSlag.viscosityGradient')[2],'пуаз/°C');assert.equal(fields.maxGradient7To25[1],'пуаз/°C');
  assert.equal(unitFor('base.finalSlag.gradient1400To1500',{}),'П');assert.equal(unitFor('limits.maxGradient1400To1500',{}),'П');
});
