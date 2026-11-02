// Local-only XLSX preview. No file bytes leave the browser from this module.
import {set,get} from './state.js';
const lower=key=>/^CO2?$/.test(key)?key.toLowerCase():key[0].toLowerCase()+key.slice(1);
const pathName=path=>path.split('.').map(lower).join('.');
const emptyComposition=()=>Object.fromEntries(['fe','feO','fe2O3','siO2','al2O3','caO','mgO','mnO','tiO2','p','s','zn','lossOnIgnition','h2O','cr'].map(k=>[k,null]));
export function columnName(value){let result='';while(value>0){value--;result=String.fromCharCode(65+value%26)+result;value=Math.floor(value/26);}return result;}
export function numericCell(cell,sheet,address){
  const source={sheet,address,rawValue:cell?.raw??null,formula:cell?.formula??null,hasFormula:cell?.hasFormula??false,status:'blank'};
  if(!cell)return {value:null,source};
  if(cell.type==='e'){source.status='excelError';return {value:null,source};}
  if(cell.hasFormula&&!cell.raw?.trim()){source.status='missingFormulaCache';return {value:null,source};}
  if(cell.type&&cell.type!=='n'){source.status='invalidNumber';return {value:null,source};}
  const raw=cell.raw?.trim();if(!raw)return {value:null,source};const value=Number(raw);
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)||!Number.isFinite(value)){source.status='invalidNumber';return {value:null,source};}
  source.status='number';return {value,source};
}
function parseXml(text,name){if(/<!DOCTYPE|<!ENTITY/i.test(text))throw new Error(`InvalidXlsx: DTD/ENTITY запрещены: ${name}`);const xml=new DOMParser().parseFromString(text,'application/xml');if(xml.querySelector('parsererror'))throw new Error(`InvalidXlsx: некорректный XML ${name}`);return xml;}
const nodes=(parent,name)=>Array.from(parent.getElementsByTagNameNS('*',name));
const direct=(parent,name)=>Array.from(parent.children).find(n=>n.localName===name);
export async function unzipWorkbook(file,limits){
  if(file.size<=0||file.size>limits.maxFileBytes)throw new Error('XlsxLimit: пустой файл или размер больше 32 МиБ.');
  const bytes=new Uint8Array(await file.arrayBuffer()),view=new DataView(bytes.buffer);let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(view.getUint32(i,true)===0x06054b50&&i+22+view.getUint16(i+20,true)===bytes.length){end=i;break;}
  if(end<0)throw new Error('InvalidXlsx: отсутствует центральный каталог ZIP.');
  const count=view.getUint16(end+10,true),start=view.getUint32(end+16,true),centralSize=view.getUint32(end+12,true);
  if(view.getUint16(end+4,true)!==0||view.getUint16(end+6,true)!==0||count===65535||count>limits.maxEntries||start+centralSize>end)throw new Error('XlsxLimit: многотомный/ZIP64 архив или превышен лимит записей.');
  const entries=new Map();let at=start,total=0;
  for(let i=0;i<count;i++){
    if(at+46>end||view.getUint32(at,true)!==0x02014b50)throw new Error('InvalidXlsx: повреждён каталог ZIP.');
    const flags=view.getUint16(at+8,true),method=view.getUint16(at+10,true),compressed=view.getUint32(at+20,true),expanded=view.getUint32(at+24,true),nameLength=view.getUint16(at+28,true),extra=view.getUint16(at+30,true),comment=view.getUint16(at+32,true),offset=view.getUint32(at+42,true);
    if(at+46+nameLength+extra+comment>end)throw new Error('InvalidXlsx: повреждена запись ZIP.');
    const name=new TextDecoder().decode(bytes.subarray(at+46,at+46+nameLength));
    total+=expanded;if(entries.has(name)||total>limits.maxExpandedBytes||flags&1||![0,8].includes(method))throw new Error('XlsxLimit: повтор записи, шифрование, метод сжатия или размер архива не поддерживаются.');
    entries.set(name,{method,compressed,expanded,offset});at+=46+nameLength+extra+comment;
  }
  let actualTotal=0;const cache=new Map();
  return async name=>{
    if(cache.has(name))return cache.get(name);const entry=entries.get(name);if(!entry)throw new Error(`InvalidXlsx: отсутствует ${name}`);
    if(entry.expanded>limits.maxXmlBytes)throw new Error(`XlsxLimit: слишком большой XML ${name}`);
    const o=entry.offset;if(o+30>start||view.getUint32(o,true)!==0x04034b50)throw new Error('InvalidXlsx: повреждён локальный заголовок ZIP.');
    const dataStart=o+30+view.getUint16(o+26,true)+view.getUint16(o+28,true);if(dataStart+entry.compressed>start)throw new Error('InvalidXlsx: неверный размер записи ZIP.');
    const packed=bytes.subarray(dataStart,dataStart+entry.compressed);let output;
    if(entry.method===0)output=packed;else {
      if(typeof DecompressionStream==='undefined')throw new Error('Браузер не поддерживает локальное чтение сжатого XLSX. Используйте современный Chromium.');
      const reader=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),chunks=[];let size=0;
      try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>entry.expanded||size>limits.maxXmlBytes||actualTotal+size>limits.maxExpandedBytes){await reader.cancel();throw new Error('XlsxLimit: превышен фактический размер распаковки.');}chunks.push(value);}}finally{reader.releaseLock();}
      output=new Uint8Array(size);let cursor=0;for(const chunk of chunks){output.set(chunk,cursor);cursor+=chunk.length;}
    }
    if(output.length!==entry.expanded)throw new Error('InvalidXlsx: размер распакованной записи отличается от каталога.');actualTotal+=output.length;if(actualTotal>limits.maxExpandedBytes)throw new Error('XlsxLimit: архив слишком велик.');
    const text=new TextDecoder('utf-8',{fatal:true}).decode(output);cache.set(name,text);return text;
  };
}
export async function readWorkbook(file,spec){
  const read=await unzipWorkbook(file,spec.limits),workbook=parseXml(await read('xl/workbook.xml'),'workbook'),relations=parseXml(await read('xl/_rels/workbook.xml.rels'),'relationships');
  const references=new Map(nodes(relations,'Relationship').map(n=>[n.getAttribute('Id'),n]));
  let strings=[];try{strings=nodes(parseXml(await read('xl/sharedStrings.xml'),'sharedStrings'),'si').map(n=>nodes(n,'t').map(t=>t.textContent).join(''));}catch(e){if(!e.message.includes('отсутствует xl/sharedStrings.xml'))throw e;}
  const sheets={};for(const expected of spec.sheets){
    const candidates=nodes(workbook,'sheet').filter(n=>n.getAttribute('name')===expected.name);if(candidates.length!==1)throw new Error(`TemplateMismatch: лист «${expected.name}» отсутствует или повторяется.`);
    const sheet=candidates[0],id=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id'),relationship=references.get(id);
    if(!relationship||relationship.getAttribute('TargetMode')==='External')throw new Error('InvalidXlsx: внешняя/неизвестная связь листа.');
    const url=new URL(relationship.getAttribute('Target'),'https://report.invalid/xl/workbook.xml'),path=decodeURIComponent(url.pathname.slice(1));
    if(url.origin!=='https://report.invalid'||!path.startsWith('xl/worksheets/')||!path.endsWith('.xml'))throw new Error('InvalidXlsx: недопустимый путь листа.');
    const document=parseXml(await read(path),path);if(document.documentElement.localName!=='worksheet')throw new Error('InvalidXlsx: неверный формат листа.');
    const cells=new Map();for(const node of nodes(document,'c')){
      const address=node.getAttribute('r');if(!address||cells.has(address))throw new Error(`InvalidXlsx: повтор или отсутствие адреса ячейки ${expected.name}.`);
      const type=node.getAttribute('t'),raw=direct(node,'v')?.textContent??null;let text=raw;
      if(type==='s'){const index=Number(raw);if(raw==null||!Number.isInteger(index)||index<0||index>=strings.length)throw new Error('InvalidXlsx: неверный индекс sharedStrings.');text=strings[index];}
      if(type==='inlineStr')text=nodes(node,'t').map(n=>n.textContent).join('');
      cells.set(address,{type,raw,text,hasFormula:!!direct(node,'f'),formula:direct(node,'f')?.textContent??null});
    }
    sheets[expected.name]={cells,...expected};
  }
  validateTemplate(sheets,spec);
  const periodSets=spec.sheets.map(s=>{const found=[];for(let c=s.firstMonthColumn;c<=s.lastMonthColumn;c++){const text=sheets[s.name].cells.get(columnName(c)+s.headerRow)?.text;if(/^\d{4}-\d{2}$/.test(text||''))found.push(text);}return found;});
  const periods=[...new Set(periodSets[0])].filter(p=>periodSets.every(list=>list.includes(p))).sort();if(!periods.length)throw new Error('MonthNotFound: общих отчётных месяцев в E:HR нет.');
  return {sheets,periods,fileName:file.name};
}
export function validateTemplate(sheets,spec){
  for(const row of spec.template){const cells=sheets[row.sheet]?.cells,label=cells?.get((row.labelColumn||'A')+row.row)?.text,unit=cells?.get((row.unitColumn||'D')+row.row)?.text;
    if(label?.trim()!==row.label.trim()||(row.unit!=null&&unit?.trim()!==row.unit.trim()))throw new Error(`TemplateMismatch: ${row.sheet}!A${row.row}; ожидается «${row.label}»${row.unit!=null?`, D${row.row}=«${row.unit}»`:''}.`);
  }
}
export function previewMonth(workbook,period,spec,{useAgglomerateScreeningsProxy=false}={}){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||Number(period.slice(0,4))<spec.constants.minYear||Number(period.slice(0,4))>spec.constants.maxYear)throw new Error('Укажите месяц ГГГГ-ММ в поддерживаемом диапазоне.');
  const result={schemaVersion:'aglocharge.monthly.v1',period,datePrecision:'month',sourceWorkbook:workbook.fileName,basePeriod:{name:`ДП-1 ММК, ${period.slice(5)}.${period.slice(0,4)}`,blast:{},topGas:{},hotMetal:{cr:null},slag:{},coke:{ashComposition:emptyComposition()},ironOreMaterials:[],fluxes:[]},cellSources:[],issues:[]};
  const columns={};for(const s of spec.sheets){const matches=[];for(let c=s.firstMonthColumn;c<=s.lastMonthColumn;c++)if(workbook.sheets[s.name].cells.get(columnName(c)+s.headerRow)?.text===period)matches.push(columnName(c));if(matches.length!==1)throw new Error(`MonthNotFound: ${s.name}, ${period} должен встречаться ровно один раз в E:HR.`);columns[s.name]=matches[0];}
  const issue=(code,message,source='',severity='Blocking',rowId=null,missingFields=[])=>result.issues.push({code,message,source,severity,rowId,missingFields});
  function read(sheet,row,field,unit,required=false,rowId=null){const address=columns[sheet]+row,{value,source}=numericCell(workbook.sheets[sheet].cells.get(address),sheet,address);result.cellSources.push({field,rowId,unit,origin:'source',cells:[source]});
    const code={missingFormulaCache:'MissingFormulaCache',excelError:'ExcelCellError',invalidNumber:'InvalidNumericCell'}[source.status]||(required&&source.status==='blank'?'MissingValue':null);if(code)issue(code,`${field}: ${source.status}; значение не подставлено.`,`${sheet}!${address}`,'Blocking',rowId,[field.endsWith('.Amount')?'Amount':field]);
    if(value!=null&&(value<0||(unit.endsWith('%')&&value>100)))issue('InvalidNumericRange',`Недопустимое число ${field}=${value}`,`${sheet}!${address}`,'Blocking',rowId);return value;
  }
  for(const f of spec.scalars)set(result.basePeriod,pathName(f.path),read(f.sheet,f.row,f.path,f.unit,f.required));
  for(const m of spec.materials){const kind=lower(m.path),material={rowId:m.rowId,name:m.name,amount:null,componentGuideId:null,moisturePct:null,reducibility:null,composition:emptyComposition()};const prefix=`${m.path}[${m.rowId}]`;
    material.amount=read(m.sheet,m.amountRow,prefix+'.Amount',m.amountUnit,true,m.rowId);
    if(m.rowId==='mmk.dp1.flux.limestone'&&result.cellSources.at(-1).cells[0].status==='blank'){
      const alternate=spec.references.find(r=>r.path==='Reference.LimestoneKgPerTHm');if(alternate){const value=read(alternate.sheet,alternate.row,alternate.path,alternate.unit);if(value===0){material.amount=0;result.issues=result.issues.filter(i=>!(i.code==='MissingValue'&&i.rowId===m.rowId));const trace=result.cellSources.find(s=>s.field===prefix+'.Amount');trace.origin='derived';trace.ruleId='explicit-zero-limestone-fallback.v1';trace.cells.push(result.cellSources.at(-1).cells[0]);}}
    }
    const missing=[];for(const f of m.composition){let value=read(m.sheet,f.row,prefix+'.Composition.'+f.field,f.unit,false,m.rowId);if(value==null)missing.push(f.field);const field=lower(f.targetField||f.field);if(f.field==='ZnO'){value=value==null?null:value*spec.constants.zincAtomicMass/(spec.constants.zincAtomicMass+spec.constants.oxygenAtomicMass);result.cellSources.push({field:prefix+'.Composition.Zn',rowId:m.rowId,origin:'derived',ruleId:'ZnO-to-Zn.v1',unit:f.unit,cells:[result.cellSources.at(-1).cells[0]]});}material.composition[field]=value;}
    if(material.amount>0&&missing.length)result.issues.push({severity:'Blocking',code:'MissingChemicalAnalysis',rowId:m.rowId,source:`${m.sheet}!${columns[m.sheet]}${m.composition[0].row}:${columns[m.sheet]}${m.composition.at(-1).row}`,missingFields:missing,message:`${m.name}: неполный химический анализ при положительном расходе (${missing.join(', ')}).`});result.basePeriod[kind].push(material);
  }
  for(const row of spec.constants.reservedRows){const cell=numericCell(workbook.sheets['Шлак'].cells.get(columns['Шлак']+row),'Шлак',columns['Шлак']+row);if(cell.source.status!=='blank')throw new Error(`UnsupportedReserve: Шлак!${columns['Шлак']}${row} заполнен, карты химанализа нет.`);}
  const references={};for(const f of spec.references){if(f.path==='Reference.LimestoneKgPerTHm'){const source=result.cellSources.find(s=>s.field===f.path)?.cells[0];if(source)references[f.path]=source.status==='number'?Number(source.rawValue):null;}else references[f.path]=read(f.sheet,f.row,f.path,f.unit);}
  const ores=result.basePeriod.ironOreMaterials,oreTotal=references['Reference.OreRateKgPerTHm'];if(oreTotal!=null&&ores.every(m=>m.amount!=null)&&Math.abs(ores.reduce((s,m)=>s+m.amount,0)-oreTotal)>spec.constants.oreRateTolerance)issue('OreRateMismatch','Сумма ЖРМ отличается от контрольной строки более чем на 0.15 кг/т.',`Шлак!${columns['Шлак']}552`);
  const otherTemp=references['Reference.HotMetalTemperatureC'];if(otherTemp!=null&&result.basePeriod.hotMetalTemperatureC!=null&&Math.abs(otherTemp-result.basePeriod.hotMetalTemperatureC)>spec.constants.temperatureTolerance)issue('HotMetalTemperatureConflict','Источники температуры чугуна различаются; использован лист «Шлак».',`Шлак!${columns['Шлак']}51; Отчетные данные!${columns['Отчетные данные']}14`,'Warning');
  issue('BlastPressureBasisCheck','Основа давления атм/ати не подтверждена; преобразование не выполнено.',`Шлак!${columns['Шлак']}10`,'Warning');issue('CokeBasisCheck','Соответствие расхода сухому коксу не подтверждено.',`Шлак!${columns['Шлак']}50`,'Warning');
  const slag=Object.values(result.basePeriod.slag);if(slag.every(v=>v!=null)&&slag.reduce((a,b)=>a+b,0)>spec.constants.slagAnalysisSumWarning)issue('SlagAnalysisSumCheck','Сумма компонентов шлака превышает 100.1%; анализ не нормирован.',`Шлак!${columns['Шлак']}20:${columns['Шлак']}25; Отчетные данные!${columns['Отчетные данные']}73:${columns['Отчетные данные']}74`,'Warning');
  if(useAgglomerateScreeningsProxy)applyProxy(result,spec,references);
  return result;
}
function applyProxy(result,spec,references){
  const ores=result.basePeriod.ironOreMaterials,target=ores.find(m=>m.rowId===spec.constants.screeningsRowId);if(!(target?.amount>0))return;
  const prefix=`IronOreMaterials[${target.rowId}].Composition.`,originals=result.cellSources.filter(s=>s.field.startsWith(prefix)&&s.origin==='source');
  if(originals.length!==15||originals.some(s=>s.cells.length!==1||s.cells[0].status!=='blank'))return;
  const sources=ores.filter(m=>spec.constants.proxySourceRowIds.includes(m.rowId)&&m.amount>0),keys=Object.keys(target.composition);
  if(!sources.length||sources.some(m=>!(m.composition.fe>0)||keys.some(k=>m.composition[k]==null||m.composition[k]<0||m.composition[k]>100)||result.issues.some(i=>i.rowId===m.rowId&&i.severity==='Blocking')))return;
  const total=sources.reduce((a,m)=>a+m.amount,0),recorded=references['Reference.AgglomerateRateKgPerTHm'];if(!Number.isFinite(total)||total<=0)return;
  if(recorded!=null&&Math.abs(total-recorded)>spec.constants.oreRateTolerance){const source=result.cellSources.find(s=>s.field==='Reference.AgglomerateRateKgPerTHm').cells[0];result.issues.push({severity:'Blocking',code:'AgglomerateRateMismatch',rowId:target.rowId,message:'Источники условного отсева не совпадают с итогом агломерата.',source:`${source.sheet}!${source.address}`,missingFields:[]});return;}
  for(const key of keys){target.composition[key]=sources.reduce((a,m)=>a+m.amount*m.composition[key],0)/total;const f=spec.materials.find(m=>m.rowId===target.rowId).composition.find(f=>lower(f.targetField||f.field)===key),field=prefix+(f.targetField||f.field);result.cellSources=result.cellSources.filter(s=>s.field!==field);const cells=[...originals.find(s=>s.field===prefix+f.field).cells];for(const m of sources){const p=`IronOreMaterials[${m.rowId}]`;cells.push(...result.cellSources.find(s=>s.field===p+'.Amount').cells,...result.cellSources.find(s=>s.field===p+'.Composition.'+(f.targetField||f.field)).cells);}result.cellSources.push({field,rowId:target.rowId,origin:'assumption',ruleId:'weighted-agglomerate-screenings.v1',unit:'mass %',cells});}
  result.issues=result.issues.filter(i=>!(i.code==='MissingChemicalAnalysis'&&i.rowId===target.rowId));result.issues.push({severity:'Warning',code:'AgglomerateScreeningsProxy',rowId:target.rowId,message:'Явно принято допущение: средневзвешенный состав расходуемых агломератов. Это условный состав, не измерение.',source:originals.map(s=>s.cells.map(c=>`${c.sheet}!${c.address}`).join('; ')).join('; '),missingFields:[]});
}
