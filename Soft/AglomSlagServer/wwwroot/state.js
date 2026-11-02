export const clone = value => structuredClone(value);
export const get = (object, path) => path.split('.').reduce((v, k) => v?.[k], object);
export const getKnownField = (object,path) => path.split('.').reduce((value,key)=>{
  if(value==null||typeof value!=='object')return undefined;
  const actual=Object.keys(value).find(candidate=>candidate.toLowerCase()===key.toLowerCase());
  return actual===undefined?undefined:value[actual];
},object);
export function setKnownField(object,path,value) {
  const keys=path.split('.');let target=object;
  keys.forEach((key,index)=>{const actual=Object.keys(target).find(candidate=>candidate.toLowerCase()===key.toLowerCase())??key;
    if(index===keys.length-1)target[actual]=value;else target=target[actual]??={};});
}
export function set(object, path, value) {
  const keys = path.split('.'); const last = keys.pop();
  const target = keys.reduce((v, k) => v[k] ??= {}, object); target[last] = value;
}
export function numberInput(value) {
  if (!value.trim()) return null;
  const decimal=value.trim().replace(',', '.');
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(decimal))throw new Error('Введите десятичное число или оставьте поле пустым.');
  const n = Number(decimal);
  if (!Number.isFinite(n)) throw new Error('Введите конечное число или оставьте поле пустым.');
  return n;
}
export const isProject = snapshot => String(snapshot?.periodKind).toLowerCase() === 'project' || snapshot?.periodKind === 1;
export function displayObject(value) {
  if(Array.isArray(value))return value.map(displayObject);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[/^CO2?$/.test(key)?key.toLowerCase():key[0].toLowerCase()+key.slice(1),displayObject(item)]));
  return value;
}
export function parseCalculation(calculation) {
  if (!calculation) return null;
  if (calculation.base) return calculation;
  try {
    const raw = JSON.parse(calculation.resultJson);
    return {...displayObject(raw), ...calculation};
  } catch { return null; }
}
export function openTab(variant, key = crypto.randomUUID()) {
  let snapshot = variant.snapshotJson ? JSON.parse(variant.snapshotJson) : clone(variant.snapshot);
  return {key,title:variant.variantName,variantId:variant.variantId,revision:variant.revision,
    serverVariant:clone(variant),draftSnapshot:snapshot,calculation:parseCalculation(variant.calculation),
    dirty:false,stale:false,readOnly:variant.isImport || !snapshot,historyRevision:null,invalidFields:{},editSequence:0,physicalRevision:0};
}
export function markEdited(tab, physical = true) { tab.dirty = true; tab.editSequence=(tab.editSequence||0)+1;if(physical)tab.physicalRevision=(tab.physicalRevision||0)+1;if (physical && tab.calculation) tab.stale = true; }
export function removeDraftRow(tab, path, index) {
  get(tab.draftSnapshot,path).splice(index,1);
  const prefix=path+'.';const invalid={};
  for(const [key,value] of Object.entries(tab.invalidFields||{})) {
    if(!key.startsWith(prefix)){invalid[key]=value;continue;}
    const suffix=key.slice(prefix.length),dot=suffix.indexOf('.'),row=Number(suffix.slice(0,dot));
    if(row===index)continue;
    invalid[prefix+(row>index?row-1:row)+suffix.slice(dot)]=value;
  }
  tab.invalidFields=invalid;
}
export function calculationIsCurrent(tab, modelVersion) {
  return !!tab.calculation && !tab.stale && (!modelVersion || tab.calculation.modelVersion === modelVersion);
}
export const captureOperation = tab => ({key:tab.key,sequence:tab.editSequence,physicalRevision:tab.physicalRevision,snapshot:clone(tab.draftSnapshot)});
export function applySaveResponse(tab,variant,operation) {
  const updated=openTab(variant,tab.key);
  if(tab.editSequence===operation.sequence)Object.assign(tab,updated);
  else {tab.serverVariant=updated.serverVariant;tab.revision=updated.revision;tab.dirty=true;}
  return tab;
}
export function applyCalculationResponse(tab,result,operation) {
  tab.calculation=parseCalculation(result);tab.stale=tab.physicalRevision!==operation.physicalRevision;
  if(!tab.readOnly)tab.dirty=true;
}
export function resetWorkspaceState(state) {
  state.tabs=[];state.activeKey=null;state.import=null;state.page=null;state.preset=null;state.mode='workspace';
}
export function bounds(series) {
  const points = series.flatMap(s => s.points || []).filter(p => Number.isFinite(p.temperatureC) && Number.isFinite(p.viscosityPoise));
  if (!points.length) return null;
  const xs = points.map(p => p.temperatureC), ys = points.map(p => p.viscosityPoise);
  let x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(0,...ys),y1=Math.max(...ys);
  const dx=(x1-x0)||20,dy=(y1-y0)||1;
  return {x0:x0-dx*.03,x1:x1+dx*.03,y0:y0-dy*.03,y1:y1+dy*.08};
}
export function fmt(value) { return value == null ? '—' : typeof value === 'number' ? new Intl.NumberFormat('ru-RU',{maximumFractionDigits:6}).format(value) : String(value); }
export const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const unitLabel = unit => ({'t/day':'т/сут','kg/t hot metal':'кг/т чугуна','m3/min':'м³/мин','m3/t hot metal':'м³/т чугуна','g/m3':'г/м³','C':'°C','mass %':'мас. %','volume %':'об. %','atm (basis unconfirmed)':'атм · основа не подтверждена'}[unit]||unit||'');
