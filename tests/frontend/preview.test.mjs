import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {File} from 'node:buffer';
import {installXmlAdapter} from './dom-adapter.mjs';
import {readWorkbook,previewMonth,numericCell,unzipWorkbook} from '../../Soft/AglomSlagServer/wwwroot/xlsx-preview.js';
import {getKnownField,displayObject,fmt} from '../../Soft/AglomSlagServer/wwwroot/state.js';
import {zipStore} from '../../Soft/AglomSlagServer/wwwroot/export-formats.js';
installXmlAdapter();
assert.ok(process.env.FRONTEND_ORACLE_JSON,'Run python3 tests/frontend/run-checks.py; it generates an independent C# backend oracle.');
const oracle=JSON.parse(readFileSync(process.env.FRONTEND_ORACLE_JSON,'utf8'));
const spec=oracle.specification;

function knownValues(value,path='',output={}) {
  if(value!==null&&typeof value==='object')for(const [key,item]of Object.entries(value))knownValues(item,path?path+'.'+key:key,output);
  else output[path.toLowerCase()]=value;
  return output;
}
function issueSignature(issues) {
  return issues.map(raw=>{const i=displayObject(raw);return {code:i.code,severity:i.severity,source:i.source??'',rowId:i.rowId??null,missingFields:i.missingFields||[]};})
    .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
for(const item of oracle.cases) test(`browser parser logic matches C# reader: ${item.id}`,async()=>{
  const file=new File([readFileSync(item.path)],'monthly-control.xlsx');
  const parse=async()=>previewMonth(await readWorkbook(file,spec),item.period,spec,{useAgglomerateScreeningsProxy:item.proxy});
  if(item.error){await assert.rejects(parse,undefined,`C# rejected this case: ${item.error}`);return;}
  const actual=await parse(),expected=displayObject(item.report);
  // Every known property including all numeric/null analyses, list order, rowId,
  // ComponentGuideId and unrepresented fields; no cherry-picked cell comparison.
  assert.deepEqual(knownValues(actual.basePeriod),knownValues(expected.basePeriod));
  assert.deepEqual(issueSignature(actual.issues),issueSignature(expected.issues));
  assert.equal(actual.period,expected.period);assert.equal(actual.datePrecision,expected.datePrecision);
  assert.equal(actual.cellSources.length,expected.cellSources.length);
  const trace=sources=>sources.map(source=>({field:source.field,rowId:source.rowId??null,origin:source.origin,ruleId:source.ruleId??null,unit:source.unit,cells:source.cells.map(c=>({sheet:c.sheet,address:c.address,rawValue:c.rawValue??null,formula:c.formula??null,hasFormula:c.hasFormula,status:c.status}))})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assert.deepEqual(trace(actual.cellSources),trace(expected.cellSources));
  // The exact view lookup used by renderReports must show measured CO/CO2.
  for(const path of ['TopGas.CO','TopGas.CO2']){assert.equal(getKnownField(actual.basePeriod,path),getKnownField(expected.basePeriod,path));assert.notEqual(fmt(getKnownField(actual.basePeriod,path)),'—');}
});
test('numeric cache statuses reject strings/hex/empty errors, preserve measured zero and absent blank',()=>{
  const read=cell=>numericCell(cell,'Шлак','E1');assert.deepEqual(read(null).value,null);assert.equal(read({raw:'0'}).value,0);
  assert.equal(read({raw:'',hasFormula:true}).source.status,'missingFormulaCache');assert.equal(read({raw:'',type:'e'}).source.status,'excelError');assert.equal(read({raw:null,type:'inlineStr'}).source.status,'invalidNumber');assert.equal(read({raw:'0x10'}).source.status,'invalidNumber');assert.equal(read({raw:'3',type:'str'}).source.status,'invalidNumber');assert.equal(read({raw:' 2.5e1 '}).value,25);
});
test('local ZIP bounds reject invalid data, file limits and duplicate entries before XML work',async()=>{
  await assert.rejects(()=>unzipWorkbook(new File(['abc'],'bad.xlsx'),spec.limits),/каталог/);
  await assert.rejects(()=>unzipWorkbook(new File(['1234'],'big.xlsx'),{...spec.limits,maxFileBytes:3}),/размер/);
  const bytes=Buffer.from(zipStore({'a.xml':'a','b.xml':'b'})),end=bytes.length-22,start=bytes.readUInt32LE(end+16);const nameLength=bytes.readUInt16LE(start+28),first=bytes.subarray(start+46,start+46+nameLength);let cursor=start+46+nameLength+bytes.readUInt16LE(start+30)+bytes.readUInt16LE(start+32);
  // Rename a later central entry of equal byte length to create a real duplicate.
  let changed=false;while(cursor<end){const length=bytes.readUInt16LE(cursor+28);if(length===first.length){first.copy(bytes,cursor+46);changed=true;break;}cursor+=46+length+bytes.readUInt16LE(cursor+30)+bytes.readUInt16LE(cursor+32);}
  if(changed)await assert.rejects(()=>unzipWorkbook(new File([bytes],'duplicate.xlsx'),spec.limits),/повтор/);else assert.fail('Fixture must contain equal-length ZIP names for duplicate check');
});
