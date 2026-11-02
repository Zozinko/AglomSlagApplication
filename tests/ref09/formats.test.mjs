import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {scenarioDocument,validateDocument,pairFromTab,reportRows,csv,xlsx,printHtml} from '../../Soft/AglomSlagServer/wwwroot/export-formats.js';
const tab=()=>({title:'Русский «проект»',stale:false,draftSnapshot:{schemaVersion:1,baseline:{name:'изменённый'}},serverVariant:{variantId:900,userId:77,bfId:-1,revision:8,calcDate:'2026-11-02T00:00:00Z',snapshotJson:JSON.stringify({schemaVersion:1,baseline:{name:'Руда; "А"',extra:{доля:.12345678901234567}},unknown:{a:[1,null]}}),calculation:{modelVersion:'v1',inputHash:'abc',resultJson:'{"base":{"finalSlag":{"eta1450":4.25}},"deltas":[{"path":"slag.eta","unit":"poise","baseValue":4.25,"projectValue":5.5,"delta":1.25}],"diagnostics":[{"message":"<script>Русский & текст</script>"}]}'}}});

test('portable JSON keeps exact raw snapshots/results, independent 0/1/multiple pairs and extensions',()=>{
  const source=tab(),pair=pairFromTab(source),document=scenarioDocument([pair], 'Комментарий');
  const parsed=validateDocument(JSON.parse(JSON.stringify(document)));
  assert.equal(parsed.pairs[0].variant.snapshotJson,source.serverVariant.snapshotJson);
  assert.equal(parsed.pairs[0].variant.calculation.resultJson,source.serverVariant.calculation.resultJson);
  assert.equal(JSON.parse(parsed.pairs[0].variant.snapshotJson).unknown.a[1],null);
  assert.deepEqual(validateDocument(scenarioDocument([])).pairs,[]);
  assert.equal(validateDocument(scenarioDocument([pair,pairFromTab(tab())])).pairs.length,2);
  const clone=JSON.parse(JSON.stringify(parsed));clone.pairs[0].variant.variantName='Другая';
  assert.equal(parsed.pairs[0].variant.variantName,'Русский «проект»');
  assert.throws(()=>validateDocument({...document,version:2}));assert.throws(()=>validateDocument({format:'monthly-report',version:1,pairs:[]}));
  assert.throws(()=>validateDocument(scenarioDocument([{variant:{snapshotJson:'{broken'}}])));
});
test('dirty explicit export and stale model never expose previous result as current',()=>{
  const source=tab();source.dirty=true;
  const pair=pairFromTab(source,true);assert.equal(pair.state,'unsaved-explicit');assert.equal(pair.resultStatus,'unavailable');assert.equal(pair.variant.calculation,null);
  assert.equal(JSON.parse(pair.variant.snapshotJson).baseline.name,'изменённый');
  source.stale=true;assert.equal(pairFromTab(source).variant.calculation,null);
});
test('CSV BOM semicolon and proper quotes roundtrip Cyrillic, fractional numbers, newline and empty cells',()=>{
  const rows=[['Имя','Доля','Описание','Пусто'],['Руда; "А"',.12345678901234567,'строка\nдва',null]];
  const output=csv(rows);assert.equal(output.charCodeAt(0),0xfeff);
  const parsed=JSON.parse(execFileSync('python3',['-c','import csv,io,json,sys; print(json.dumps(list(csv.reader(io.StringIO(sys.stdin.read().lstrip("\\ufeff")),delimiter=";")),ensure_ascii=False))'],{input:output,encoding:'utf8'}));
  assert.deepEqual(parsed,[['Имя','Доля','Описание','Пусто'],['Руда; "А"',String(rows[1][1]),'строка\nдва','']]);
});
test('XLSX independently reopens as ZIP/XML with numeric precision, inline text and no formulas',()=>{
  const bytes=xlsx([['Имя','Доля'],['Руда & <А>',.12345678901234567],['=HYPERLINK("bad")',0],['+2',null]]);
  const parsed=JSON.parse(execFileSync('python3',['-c',`import sys,zipfile,io,xml.etree.ElementTree as E,json
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None
for p in z.namelist(): E.fromstring(z.read(p))
r=E.fromstring(z.read('xl/worksheets/sheet1.xml')); n={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
assert not r.findall('.//m:f',n)
cells={c.attrib['r']:{'type':c.get('t'), 'v':c.findtext('m:v',namespaces=n),'text':c.findtext('m:is/m:t',namespaces=n)} for c in r.findall('.//m:c',n)}
print(json.dumps(cells,ensure_ascii=False))`],{input:bytes,encoding:'utf8'}));
  assert.equal(parsed.A2.text,'Руда & <А>');assert.equal(parsed.B2.type,null);assert.equal(Number(parsed.B2.v),.12345678901234567);
  assert.equal(parsed.A3.type,'inlineStr');assert.equal(parsed.A3.text,'=HYPERLINK("bad")');assert.equal(parsed.B3.v,'0');assert.equal(parsed.B4.text,'');
});
test('report carries metadata, units and server comparison; print escapes all source text',()=>{
  const rows=reportRows(pairFromTab(tab()));
  assert.ok(rows.some(r=>r[0]==='Метаданные'&&r[1]==='userId'&&r[2]===77));
  assert.ok(rows.some(r=>r[0]==='Сравнение'&&r[3]==='poise'&&r[6]===1.25));
  const html=printHtml(rows);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('<thead>'));assert.ok(html.includes('Δ проект − база'));
});
test('empty set action never reads selection and cancelled actions make no download',async()=>{
  const {initExports}=await import('../../Soft/AglomSlagServer/wwwroot/exports.js');
  const actions=[],downloads=[];const oldDocument=globalThis.document,oldURL=globalThis.URL;
  globalThis.URL={createObjectURL:blob=>{downloads.push(blob);return 'blob:test';},revokeObjectURL(){}};
  globalThis.document={createElement:()=>({click(){},set href(v){},set download(v){}})};
  try{
    initExports({getActiveTab:()=>{throw Error('selected getter read');},getTabs:()=>[],notify:()=>{},addToolbarAction:a=>actions.push(a),resolveUnsaved:()=>null,api:{onReset:()=>()=>{}},getActor:()=>({userId:1})});
    await actions.find(a=>a.id==='export-json-set').onClick();assert.equal(downloads.length,1);
    assert.deepEqual(JSON.parse(await downloads[0].text()).pairs,[]);
  }finally{globalThis.document=oldDocument;globalThis.URL=oldURL;}
});
test('account reset while reading selected JSON prevents import under the next session',async()=>{
  const {initExports}=await import('../../Soft/AglomSlagServer/wwwroot/exports.js');
  const actions=[],errors=[],resets=[];let user={userId:1},posts=0;const oldDocument=globalThis.document;
  globalThis.document={createElement:()=>{
    const listeners={};return{files:[{size:100,async text(){user={userId:2};resets.forEach(fn=>fn());return JSON.stringify(scenarioDocument([]));}}],addEventListener:(name,fn)=>listeners[name]=fn,click:()=>listeners.change()};
  }};
  try{
    initExports({getActiveTab:()=>null,getTabs:()=>[],getActor:()=>user,notify:message=>errors.push(message),addToolbarAction:a=>actions.push(a),resolveUnsaved:()=>null,api:{onReset:fn=>{resets.push(fn);return()=>{};},importScenarios:()=>posts++}});
    await actions.find(a=>a.id==='import-json').onClick();assert.equal(posts,0);assert.match(errors.join(' '),/Аккаунт изменился/);
  }finally{globalThis.document=oldDocument;}
});
test('unsaved resolver cancellation never exports a saved or changed snapshot',async()=>{
  const {initExports}=await import('../../Soft/AglomSlagServer/wwwroot/exports.js');
  const actions=[],source=tab();source.dirty=true;let decisions=0;
  initExports({getActiveTab:()=>source,getTabs:()=>[source],getActor:()=>({userId:1}),notify:message=>assert.fail(message),addToolbarAction:a=>actions.push(a),resolveUnsaved:async()=>{decisions++;return null;},api:{onReset:()=>()=>{}}});
  await actions.find(a=>a.id==='export-xlsx').onClick();await actions.find(a=>a.id==='export-json-set').onClick();assert.equal(decisions,2);
});
