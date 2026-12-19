// На оси времени сохраняются расстояния между публикациями и пропуски кварталов.
function drawChart(){
  if(tab==='launch'||!current.length||$('mainChart').hidden) return;
  const host=$('plot');
  const w=host.clientWidth,h=host.clientHeight;
  if(!w) return;
  const game=tab==='games', recent=last(current);
  const scale=recent.unit==='USD/shares'?1:1e6;
  const values=current.map(r=>r.value/scale);
  let min=Math.min(...values),max=Math.max(...values);
  if(game && max!==min) min=Math.max(0,min-(max-min)*.09);
  else min=Math.min(min,0);
  max=Math.max(0,max);
  if(min===max) max=min+1;
  const raw=(max-min)/4.5;
  const pow=10**Math.floor(Math.log10(raw));
  const step=[1,2,2.5,5,10].find(n=>n*pow>=raw)*pow;
  min=Math.floor(min/step)*step;
  max=Math.ceil(max/step)*step;
  const ticks=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>min+i*step);
  const tickLabel=n=>fmt(Math.abs(n)<1e-8?0:n,4);
  const left=10+Math.max(...ticks.map(t=>tickLabel(t).length))*7.5;
  const right=w-11,top=12,bottom=h-32,inner=right-left;
  const y=v=>bottom-(v-min)/(max-min)*(bottom-top);
  const day=iso=>Date.parse(iso+'T00:00:00Z')/86400000;
  const month=iso=>Number(iso.slice(0,4))*12+Number(iso.slice(5,7))-1;
  const monthText=idx=>String(Math.floor(idx/12))+'-'+String(idx%12+1).padStart(2,'0');
  const start=day(current[0].date), end=day(recent.date);
  const firstMonth=month(current[0].date),lastMonth=month(recent.date);
  const stride=['quarter','instant'].includes(recent.period)?3:12;
  const count=(lastMonth-firstMonth)/stride+1;
  const slot=inner/count;
  const xMonth=m=>left+((m-firstMonth)/stride+.5)*slot;
  const x=iso=>game ? left+(end===start ? .5 : (day(iso)-start)/(end-start))*inner : xMonth(month(iso));
  const text=(x,y,s,anchor='middle')=>`<text x="${x}" y="${y}" fill="#62728a" text-anchor="${anchor}" font-size="12">${esc(s)}</text>`;
  let svg='';
  for(const t of ticks) {
    svg+=text(left-10,y(t)+4,tickLabel(t),'end');
    svg+=`<path d="M${left} ${y(t)}H${right}" stroke="${Math.abs(t)<1e-8?'#bec9d8':'#e6ebf2'}" />`;
  }
  const shortDate=iso=>iso.slice(5,7)+'.'+iso.slice(0,4);
  const maxTicks=Math.max(2,Math.floor(inner/83)+1);
  function axis(candidates) {
    let prev=-Infinity;
    candidates.forEach(([px,label],i)=>{
      const x=Math.max(left+10,Math.min(right-16,px));
      if(x-prev<58 || (i<candidates.length-1 && right-16-x<57)) return;
      svg+=text(x,bottom+24,label);
      prev=x;
    });
  }
  if(game){
    const labels=[[x(current[0].date),shortDate(current[0].date)]];
    let lastTick=labels[0][0];
    for(const r of current.slice(1,-1)){
      const px=x(r.date);
      if(px-lastTick>=inner/(maxTicks+1) && right-px>=65){
        labels.push([px,shortDate(r.date)]);lastTick=px;
      }
    }
    if(start!==end)labels.push([right,shortDate(recent.date)]);
    axis(labels);
    for(const [i,entity] of entities.entries()){
      const pts=current.filter(r=>r.entity===entity);
      const c=colors[i%colors.length];
      const coords=pts.map(r=>[x(r.date),y(r.value/scale)]);
      if(coords.length>1){
        const line='M'+coords.map(a=>a.join(' ')).join('L');
        svg+=`<path d="${line}" fill="none" stroke="${c}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`;
      }
      coords.forEach(([u,v],j)=>{
        const radius=j===coords.length-1?5:3.7;
        if(j===coords.length-1)svg+=`<circle cx="${u}" cy="${v}" r="9" fill="${c}" opacity=".13"/>`;
        svg+=i%2 ?
          `<rect x="${u-radius*.84}" y="${v-radius*.84}" width="${radius*1.68}" height="${radius*1.68}" rx="1.5" transform="rotate(45 ${u} ${v})" fill="${c}" stroke="white" stroke-width="1.2"/>`:
          `<circle cx="${u}" cy="${v}" r="${radius}" fill="${c}" stroke="white" stroke-width="1.2"/>`;
      });
    }
  } else {
    const months=unique(current.map(r=>month(r.date)));
    const regular=months.every(m=>(m-firstMonth)%stride===0);
    const allMonths=regular?Array.from({length:count},(_,i)=>firstMonth+i*stride):months;
    const nth=Math.max(1,Math.ceil((allMonths.length-1)/(maxTicks-1)));
    axis(allMonths.filter((m,i)=>i%nth===0||m===lastMonth).map(m=>[xMonth(m),shortDate(monthText(m))]));
    const barWidth=Math.min(64,slot*.62);
    const gaps=allMonths.filter(m=>!months.includes(m));
    for(const m of gaps)svg+=text(xMonth(m),y(0)-6,'·');
    for(const r of current){
      // Редкие внеочередные срезы на дату могут быть в соседних месяцах.
      const distance=Math.min(stride,...months.filter(m=>m!==month(r.date)).map(m=>Math.abs(m-month(r.date))));
      const localWidth=Math.min(barWidth,.86*slot*distance/stride);
      const color=r.value<0?'#c96371':r===recent?'#2445ae':'#6284e8';
      const py=y(r.value/scale);
      const bh=Math.abs(py-y(0));
      svg+=`<rect x="${x(r.date)-localWidth/2}" y="${Math.min(y(0),py)}" width="${localWidth}" height="${Math.max(bh,1)}" rx="${Math.min(3,bh/2,localWidth/4)}" fill="${color}"/>`;
    }
    $('caption').textContent=(scale===1?'Доллары США на акцию. ':'Млн долларов США. ')+
      (recent.period==='instant'?'Остатки на отчётные даты. ':'Ось времени показывает конец периода. ')+
      (gaps.length?'Точки вместо столбцов обозначают пропуски в архиве.':'');
  }
  host.innerHTML=`<svg role="img" aria-label="${esc($('heading').textContent)}. Значения приведены в таблице ниже." width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${svg}<line id="guide" stroke="#64758a" stroke-dasharray="3 4" y1="${top}" y2="${bottom}" visibility="hidden"/></svg><div id="tip" hidden></div>`;
  const tip=$('tip'),guide=$('guide');
  host.onpointermove=host.onpointerdown=event=>{
    const rect=host.getBoundingClientRect();
    const mx=event.clientX-rect.left,my=event.clientY-rect.top;
    const distance=r=>Math.abs(x(r.date)-mx)+(game ? .11*Math.abs(y(r.value/scale)-my):0);
    const item=current.reduce((a,b)=>distance(a)<distance(b)?a:b);
    const px=x(item.date);
    if(!game && Math.abs(px-mx)>slot/2){host.onpointerleave();return;}
    guide.setAttribute('x1',px);guide.setAttribute('x2',px);guide.setAttribute('visibility','visible');
    const info=game?nameOf(item.entity):item.period==='instant'?metricName(item.metric):periodText(item);
    tip.innerHTML=`${esc(info)}<strong>${display(item)}${game?' копий':''}</strong>${byDate(item.date)}`;
    tip.hidden=false;
    tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,px+tip.offsetWidth+15>w?px-tip.offsetWidth-12:px+12))+'px';
    tip.style.top=Math.max(0,Math.min(h-tip.offsetHeight,my-tip.offsetHeight/2))+'px';
  };
  host.onpointerleave=()=>{tip.hidden=true;guide.setAttribute('visibility','hidden');};
}
