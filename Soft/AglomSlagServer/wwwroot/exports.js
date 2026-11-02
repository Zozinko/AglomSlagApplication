import {scenarioDocument, validateDocument, pairFromTab, reportRows, csv, xlsx, printHtml} from './export-formats.js';

function download(contents, name, type) {
  const url=URL.createObjectURL(new Blob([contents],{type})), link=document.createElement('a');
  link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function pickFile() {
  return new Promise(resolve=>{
    const input=document.createElement('input');input.type='file';input.accept='.json,application/json';
    input.addEventListener('change',()=>resolve(input.files[0]||null),{once:true});
    input.addEventListener('cancel',()=>resolve(null),{once:true});input.click();
  });
}
async function chooseFurnace(api) {
  const furnaces=await api.furnaces();
  if(!furnaces.length)throw new Error('Нет доступных печей.');
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog'), title=document.createElement('h2'), label=document.createElement('label');
    title.textContent='Восстановить сценарии';label.textContent='Печь для новых ручных вариантов';
    const select=document.createElement('select');select.required=true;
    const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Выберите печь';select.append(placeholder);
    for(const furnace of furnaces){const option=document.createElement('option');option.value=String(furnace.bfId);option.textContent=furnace.bfName;select.append(option);}
    label.append(select);
    const notice=document.createElement('p');notice.textContent='Создаются новые ручные варианты текущего пользователя. Исходные идентификаторы остаются историческими сведениями.';
    const ok=document.createElement('button');ok.textContent='Восстановить';ok.disabled=true;
    const cancel=document.createElement('button');cancel.textContent='Отмена';
    let finished=false;
    const finish=value=>{if(finished)return;finished=true;unsubscribe?.();dialog.close();dialog.remove();resolve(value);};
    const unsubscribe=api.onReset?.(()=>finish(null));
    select.onchange=()=>{ok.disabled=select.value==='';};ok.onclick=()=>finish(Number(select.value));cancel.onclick=()=>finish(null);
    dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);},{once:true});
    dialog.append(title,label,notice,ok,cancel);document.body.append(dialog);dialog.showModal();
  });
}
export function initExports(adapter) {
  const {getActiveTab,getTabs,getActor,notify,addToolbarAction,resolveUnsaved,api,refresh,openVariants}=adapter;
  let generation=0;
  api.onReset?.(()=>{generation++;});
  function sessionGuard() {
    const start=generation, userId=getActor()?.userId;
    return ()=>{if(generation!==start||userId==null||getActor()?.userId!==userId)throw new Error('Аккаунт изменился. Выберите файл заново.');};
  }
  const guarded=handler=>async()=>{try{await handler();}catch(error){notify(error.message||'Не удалось выполнить действие.',{kind:'error'});}};
  async function resolve(tab,purpose) {
    if(!tab)throw new Error('Откройте сохранённый вариант.');
    // The workspace owns the explicit save/discard/export-unsaved choice.
    const selected=(tab.dirty||tab.stale)?await resolveUnsaved(tab,{purpose}):{tab,unsaved:false};
    return selected?pairFromTab(selected.tab,selected.unsaved):null;
  }
  async function exportOne(kind) {
    const pair=await resolve(getActiveTab(),'export');if(!pair)return;
    const suffix=pair.state==='unsaved-explicit'?'-несохранённый':'';
    if(kind==='json')download(JSON.stringify(scenarioDocument([pair]),null,2),`сценарий${suffix}.json`,'application/json');
    else {const rows=reportRows(pair);
      if(kind==='xlsx')download(xlsx(rows),`сценарий${suffix}.xlsx`,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else if(kind==='csv')download(csv(rows),`сценарий${suffix}.csv`,'text/csv;charset=utf-8');
      else {
        const popup=window.open('','_blank');if(!popup)throw new Error('Разрешите открытие окна для печати.');
        popup.document.open();popup.document.write(printHtml(rows));popup.document.close();popup.focus();popup.print();
      }
    }
  }
  for(const [id,label,kind] of [['export-xlsx','XLSX','xlsx'],['export-csv','CSV','csv'],['export-json','JSON сценария','json'],['export-print','Печать','print']])
    addToolbarAction({id,label,onClick:guarded(()=>exportOne(kind))});
  addToolbarAction({id:'export-json-set',label:'JSON всех вкладок',onClick:guarded(async()=>{
    const pairs=[];
    // Empty collection is a valid document and never accesses a selected tab.
    for(const tab of getTabs()){const pair=await resolve(tab,'export-set');if(!pair)return;pairs.push(pair);}
    download(JSON.stringify(scenarioDocument(pairs),null,2),'набор-сценариев.json','application/json');
  })});
  addToolbarAction({id:'import-json',label:'Восстановить JSON',onClick:guarded(async()=>{
    const checkSession=sessionGuard();
    const file=await pickFile();if(!file)return;checkSession();
    if(file.size>32*1024*1024)throw new Error('Размер JSON превышает 32 МиБ.');
    const document=validateDocument(JSON.parse(await file.text()));checkSession();
    const bfId=await chooseFurnace(api);if(bfId===null)return;checkSession();
    const receipt=await api.importScenarios(document,bfId);checkSession();
    await refresh();
    const ids=receipt.pairs.map(pair=>pair.projectId??pair.baselineId);
    if(ids.length&&openVariants)await openVariants(ids);
    notify(`Восстановлено сценариев: ${receipt.pairs.length}.`,{kind:'success'});
  })});
}
