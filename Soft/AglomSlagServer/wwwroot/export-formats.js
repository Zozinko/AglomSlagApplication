// Pure browser/Node format helpers. No calculation, network or selection side effects.
export const portableFormat = 'aglom-scenario-set';
export function scenarioDocument(pairs, comment = '') {
  return { format: portableFormat, version: 1, comment, pairs: [...pairs] };
}
export function validateDocument(document) {
  if (!document || document.format !== portableFormat || document.version !== 1 || !Array.isArray(document.pairs))
    throw new Error('Требуется JSON aglom-scenario-set версии 1. Месячный отчёт импортируется отдельно.');
  if (document.pairs.length > 100) throw new Error('Допускается до 100 пар.');
  for (const pair of document.pairs) {
    const v = pair?.variant;
    if (!v || typeof v.snapshotJson !== 'string' || !JSON.parse(v.snapshotJson)?.schemaVersion)
      throw new Error('У каждой пары должен быть полный variant.snapshotJson.');
  }
  return document;
}
export function pairFromTab(tab, unsaved = false) {
  const saved = tab.serverVariant;
  if (!saved?.snapshotJson && !tab.draftSnapshot) throw new Error('Для старого варианта недоступен полный снимок.');
  const snapshotJson = unsaved ? JSON.stringify(tab.draftSnapshot) : saved.snapshotJson;
  // A portable unsaved document never claims that a previously saved result is current.
  const calculation = unsaved || tab.stale ? null : saved.calculation && {
    modelVersion: saved.calculation.modelVersion, inputHash: saved.calculation.inputHash, resultJson: saved.calculation.resultJson
  };
  return { state: unsaved ? 'unsaved-explicit' : 'saved', resultStatus: calculation ? 'available' : 'unavailable', variant: {
    variantName: tab.title || saved.variantName, variantId: saved.variantId, revision: saved.revision,
    userId: saved.userId, bfId: saved.bfId, parentId: saved.parentId, isImport: saved.isImport,
    calcDate: saved.calcDate, saveTime: saved.saveTime, snapshotJson, calculation
  }};
}
const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
export function csv(rows) {
  const field = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
  return '\uFEFF' + rows.map(row => row.map(field).join(';')).join('\r\n') + '\r\n';
}
const encoder = new TextEncoder();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let i=0;i<8;i++) crc = (crc>>>1) ^ ((crc&1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
export function zipStore(files) {
  const chunks=[], central=[]; let offset=0;
  const header = size => { const bytes=new Uint8Array(size); return [bytes,new DataView(bytes.buffer)]; };
  for (const [name, value] of Object.entries(files)) {
    const path=encoder.encode(name), data=typeof value==='string'?encoder.encode(value):value, crc=crc32(data);
    const [local,l]=header(30); l.setUint32(0,0x04034b50,true); l.setUint16(4,20,true); l.setUint16(6,0x800,true);
    l.setUint32(14,crc,true); l.setUint32(18,data.length,true); l.setUint32(22,data.length,true); l.setUint16(26,path.length,true);
    chunks.push(local,path,data);
    const [entry,c]=header(46); c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint16(8,0x800,true);
    c.setUint32(16,crc,true); c.setUint32(20,data.length,true); c.setUint32(24,data.length,true); c.setUint16(28,path.length,true); c.setUint32(42,offset,true);
    central.push(entry,path); offset+=30+path.length+data.length;
  }
  const centralSize=central.reduce((n,x)=>n+x.length,0), [end,e]=header(22);
  e.setUint32(0,0x06054b50,true); e.setUint16(8,Object.keys(files).length,true); e.setUint16(10,Object.keys(files).length,true);
  e.setUint32(12,centralSize,true); e.setUint32(16,offset,true);
  const all=[...chunks,...central,end], result=new Uint8Array(offset+centralSize+22); let at=0;
  for(const chunk of all){result.set(chunk,at);at+=chunk.length;} return result;
}
const column = index => { let name=''; for(let n=index+1;n;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name; return name; };
export function xlsx(rows) {
  const sheet='<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="22" customWidth="1"/><col min="2" max="2" width="68" customWidth="1"/><col min="3" max="8" width="24" customWidth="1"/></cols><sheetData>'+rows.map((row,i)=>`<row r="${i+1}">`+row.map((value,j)=>{
    const ref=column(j)+(i+1);
    if (typeof value==='number') { if(!Number.isFinite(value))throw new Error('Нечисловое значение отчёта.'); return `<c r="${ref}"><v>${value}</v></c>`; }
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  }).join('')+'</row>').join('')+'</sheetData></worksheet>';
  return zipStore({
    '[Content_Types].xml':'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':'<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Сценарий" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':sheet
  });
}
const camel = key => key[0].toLowerCase()+key.slice(1);
function normalize(value) { return Array.isArray(value)?value.map(normalize):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[camel(k),normalize(v)])):value; }
export function unitFor(path, snapshot) {
  const key=path.split('.').at(-1);
  const exact={viscosityGradient:'П/°C',maxGradient7To25:'П/°C',gradient1400To1500:'П',maxGradient1400To1500:'П',polythermB:'1/°C',pco:'атм',flowM3Min:'м³/мин'};
  if(exact[key])return exact[key];
  if (/temperature|tempAt|tempC|melting|meanProductsTemperature/i.test(key)) return '°C';
  if (/viscosity|^eta\d|etaAt/i.test(key)) return 'П';
  if (/KgPerTHm|^oreRate$|^slagMass$|^cokeRate$/.test(key)) return 'кг/т чугуна';
  if (/M3PerTHm/.test(key)) return 'м³/т чугуна';
  if (/productivity/i.test(key)) return 'т/сут';
  if (/pressureAti/.test(key)) return 'ати';
  if (/humidityGm3/.test(key)) return 'г/м³';
  if (/Pct$|reducibility|durabilityM25|abrasionM10|hotStrength|reactivity|fractionOver80/.test(key)) return '%';
  if (/\.(composition|ashComposition|hotMetal|slag|effectiveSlag|weightedOreComposition|startComposition|lowerComposition)\./.test(path)) return '%';
  if (key==='amount') return path.startsWith('projectInputs.ironOreMaterials') ? 'доля' : 'кг/т чугуна';
  if (/cohesiveZoneHeight/i.test(key)) return 'м';
  if (/basicity|degree|coefficient/i.test(key)) return '1';
  return '';
}
function flatten(value, path, emit) {
  if (value && typeof value==='object') for(const [key,v] of Object.entries(value)) flatten(v,path?`${path}.${key}`:key,emit);
  else emit(path,value);
}
export function reportRows(pair) {
  const v=pair.variant, snapshot=JSON.parse(v.snapshotJson), rows=[['Раздел','Поле / путь','Значение','Единица','База','Проект','Δ проект − база']];
  for(const key of ['variantName','variantId','revision','userId','bfId','parentId','isImport','calcDate','saveTime']) rows.push(['Метаданные',key,v[key]??null]);
  rows.push(['Статус','state',pair.state],['Статус','resultStatus',pair.resultStatus],['Легенда','Пропуск','Пустая ячейка означает отсутствие значения; Δ только одной размерности.']);
  flatten(snapshot,'',(path,value)=>rows.push(['Ввод',path,value,unitFor(path,snapshot)]));
  if(v.calculation){
    rows.push(['Модель','modelVersion',v.calculation.modelVersion],['Модель','inputHash',v.calculation.inputHash]);
    const result=normalize(JSON.parse(v.calculation.resultJson));
    flatten(result,'',(path,value)=>{if(!path.startsWith('inputSnapshot.')&&!path.startsWith('deltas.'))rows.push(['Результат',path,value,unitFor(path,snapshot)]);});
    for(const delta of result.deltas||[]) rows.push(['Сравнение',delta.path,null,delta.unit,delta.baseValue,delta.projectValue,delta.delta]);
  } else rows.push(['Предупреждение','Результат','Недоступен; расчёт не выполнялся при экспорте.']);
  return rows;
}
export function printHtml(rows) {
  return '<!doctype html><html lang="ru"><meta charset="utf-8"><title>Сравнение периодов</title><style>body{font:11px sans-serif}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:4px;overflow-wrap:anywhere}thead{display:table-header-group}tr{break-inside:avoid}@page{size:A4 landscape;margin:12mm}</style><h1>Сценарий и сравнение периодов</h1><table><thead><tr>'+rows[0].map(v=>`<th>${xml(v)}</th>`).join('')+'</tr></thead><tbody>'+rows.slice(1).map(row=>'<tr>'+Array.from({length:7},(_,i)=>`<td>${xml(row[i])}</td>`).join('')+'</tr>').join('')+'</tbody></table></html>';
}
