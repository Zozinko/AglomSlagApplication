import {bounds,esc,fmt} from './state.js';
const colors=['#126e69','#d18432','#537ac4','#9c59a6','#9e4a4a','#658542'];
export function chartSeries(tabs,kind='finalSlag') {
  return tabs.filter(t=>t.calculation&&!t.stale).flatMap(t=>['base','project'].flatMap(role=>{
    const r=t.calculation[role]?.[kind];if(!r)return [];
    const work=kind==='finalSlag'?{temperatureC:r.slagTemperature,viscosityPoise:r.etaAtSlagTemperature}: {temperatureC:r.startMeltingTemperature,viscosityPoise:r.viscosityAtStart};
    return [{id:t.key+role,label:`${t.title} · ${role==='base'?'база':'проект'}`,points:r.polytherm||[],work,t7:r.tempAt7Poise,t25:r.tempAt25Poise}];
  }));
}
export function renderCharts(container,tabs) {
  container.innerHTML='<h3>Политермы вязкости</h3><p class="note">Показаны только рассчитанные актуальные результаты открытых вкладок. Кривые строятся по возвращённым точкам; °C по горизонтали, пуаз по вертикали.</p><div class="chart-controls"><label>Шлак<select id="chart-kind"><option value="finalSlag">Конечный</option><option value="primarySlag">Первичный</option></select></label><button id="autoscale">Автомасштаб</button><label>От, °C <input id="xmin" type="number"></label><label>До, °C <input id="xmax" type="number"></label><label>Макс., пуаз <input id="ymax" type="number"></label><button id="zoom-apply">Приблизить</button></div><div class="legend"></div><div class="plot"></div><div class="chart-values"></div>';
  let series=[],range,hidden=new Set();const kind=container.querySelector('#chart-kind');
  function draw(reset=false) {
    series=chartSeries(tabs,kind.value);const visible=series.filter(s=>!hidden.has(s.id));
    if(reset||!range)range=bounds(visible.flatMap(s=>[{...s,points:[...s.points,s.work].filter(Boolean)}]));
    container.querySelector('.legend').innerHTML=series.map((s,i)=>`<label><input type="checkbox" data-id="${esc(s.id)}" ${hidden.has(s.id)?'':'checked'}><span class="swatch" style="background:${colors[i%colors.length]}"></span>${esc(s.label)}</label>`).join('');
    container.querySelectorAll('.legend input').forEach(i=>i.onchange=()=>{i.checked?hidden.delete(i.dataset.id):hidden.add(i.dataset.id);range=null;draw(true);});
    const plot=container.querySelector('.plot');if(!range){plot.innerHTML='<div class="empty"><p>Нет конечных точек политермы. Выполните расчёт с полным вводом и настройками.</p></div>';return;}
    container.querySelector('#xmin').value=range.x0;container.querySelector('#xmax').value=range.x1;container.querySelector('#ymax').value=range.y1;
    const w=900,h=390,l=65,r=20,t=20,b=50,x=v=>l+(v-range.x0)/(range.x1-range.x0)*(w-l-r),y=v=>h-b-(v-range.y0)/(range.y1-range.y0)*(h-t-b);
    let svg=`<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Политерма вязкости ${kind.value==='finalSlag'?'конечного':'первичного'} шлака"><defs><clipPath id="plot-clip"><rect x="${l}" y="${t}" width="${w-l-r}" height="${h-t-b}"/></clipPath></defs>`;
    for(let i=0;i<=5;i++){const vx=range.x0+(range.x1-range.x0)*i/5,vy=range.y0+(range.y1-range.y0)*i/5;svg+=`<path d="M${l},${y(vy)}H${w-r} M${x(vx)},${t}V${h-b}" stroke="#e2e9ed"/><text x="${l-10}" y="${y(vy)+4}" text-anchor="end">${fmt(vy)}</text><text x="${x(vx)}" y="${h-b+20}" text-anchor="middle">${fmt(vx)}</text>`;}
    svg+=`<text x="${w/2}" y="${h-4}">Температура, °C</text><text x="10" y="12">η, пуаз</text><g clip-path="url(#plot-clip)">`;
    for(const threshold of [7,25])svg+=`<path d="M${l},${y(threshold)}H${w-r}" stroke="#a5b3bd" stroke-dasharray="5 5"/><text x="${l+5}" y="${y(threshold)-5}">${threshold} пуаз</text>`;
    series.forEach((s,i)=>{if(hidden.has(s.id))return;const color=colors[i%colors.length];let d='',pen=false;for(const p of s.points){if(Number.isFinite(p.temperatureC)&&Number.isFinite(p.viscosityPoise)){d+=`${pen?'L':'M'}${x(p.temperatureC)},${y(p.viscosityPoise)} `;pen=true;}else pen=false;}svg+=`<path d="${d}" fill="none" stroke="${color}" stroke-width="2.5"/>`;if(Number.isFinite(s.work?.temperatureC)&&Number.isFinite(s.work?.viscosityPoise))svg+=`<circle cx="${x(s.work.temperatureC)}" cy="${y(s.work.viscosityPoise)}" r="5" fill="${color}" stroke="white"><title>${esc(s.label)}: ${fmt(s.work.temperatureC)} °C; ${fmt(s.work.viscosityPoise)} пуаз</title></circle>`;for(const [temp,eta] of [[s.t7,7],[s.t25,25]])if(Number.isFinite(temp))svg+=`<path d="M${x(temp)-4},${y(eta)-4}l8,8m-8,0l8,-8" stroke="${color}" stroke-width="2"/>`;});
    plot.innerHTML=svg+'</g></svg>';
    container.querySelector('.chart-values').innerHTML=`<div class="table-scroll"><table><thead><tr><th>Кривая</th><th>T₇, °C</th><th>T₂₅, °C</th><th>Рабочая T, °C</th><th>Рабочая η, пуаз</th></tr></thead><tbody>${visible.map(s=>`<tr><td>${esc(s.label)}</td><td>${fmt(s.t7)}</td><td>${fmt(s.t25)}</td><td>${fmt(s.work?.temperatureC)}</td><td>${fmt(s.work?.viscosityPoise)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  kind.onchange=()=>{range=null;draw(true);};container.querySelector('#autoscale').onclick=()=>draw(true);
  container.querySelector('#zoom-apply').onclick=()=>{const x0=Number(container.querySelector('#xmin').value),x1=Number(container.querySelector('#xmax').value),y1=Number(container.querySelector('#ymax').value);if([x0,x1,y1].every(Number.isFinite)&&x1>x0&&y1>0){range={x0,x1,y0:0,y1};draw();}};draw(true);
}
