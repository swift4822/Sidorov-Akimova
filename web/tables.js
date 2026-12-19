// Скачивается весь срез, а не только видимые строки.
function exportCSV(rows, filename){
  function quote(v){
    let s=typeof v==='number'?String(v).replace('.',','):String(v??'');
    if(typeof v==='string' && /^\s*[=+@-]/.test(s))s="'"+s;
    return '"'+s.replace(/"/g,'""')+'"';
  }
  const header=Object.keys(rows[0]);
  const content=[header,...rows.map(r=>header.map(key=>r[key]))].map(row=>row.map(quote).join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download=filename+'.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function table(title,rows,keys,renderRow,filename,foot='',paged=false){
  const first=paged?page*pageSize:0;
  const visible=paged?rows.slice(first,first+pageSize):rows;
  const th=keys.map(label=>label.startsWith('#')?`<th class="numeric">${label.slice(1)}</th>`:`<th>${label}</th>`).join('');
  const panel=document.createElement('section');
  panel.className='panel tablepanel';
  panel.innerHTML=`<div class="tablehead"><h2>${title}<span class="count">${rows.length}</span></h2>
  <button class="export" ${rows.length?'':'disabled'}>${downloadIcon}Скачать CSV</button></div>
  <div class="tablewrap"><table aria-label="${title}"><thead><tr>${th}</tr></thead>
  <tbody>${visible.map(r=>'<tr>'+renderRow(r)+'</tr>').join('')}</tbody></table></div>
  ${foot?'<p class="note">'+foot+'</p>':''}`;
  panel.querySelector('.export').onclick=()=>exportCSV(rows,filename);
  if(paged && rows.length>pageSize){
    panel.insertAdjacentHTML('beforeend',`<div class="pager closing"><span class="small" aria-live="polite">${first+1}–${first+visible.length} из ${rows.length}</span>
      <div class="flex"><button id="prev" class="page" ${page?'':'disabled'}>← Назад</button>
      <button id="next" class="page" ${first+pageSize>=rows.length?'disabled':''}>Далее →</button></div></div>`);
    function move(step){
      page+=step;renderTable();
      if($('tables').getBoundingClientRect().top<0) $('tables').scrollIntoView({block:'start'});
    }
    panel.querySelector('#prev').onclick=()=>move(-1);
    panel.querySelector('#next').onclick=()=>move(1);
  }
  $('tables').append(panel);
}
function renderTable(){
  $('tables').replaceChildren();
  const rows=current.slice().reverse();
  if(tab==='games'){
    table('Публикации',rows,['Дата публикации','Игра или серия','#Млн копий','Показатель',db.demo?'Пример документа':'Документ в SEC'],
      r=>`<td>${byDate(r.filed)}${r.as_of?'<small>По состоянию на '+byDate(r.as_of)+'</small>':''}</td>
      <td class="cell">${marker(entities.indexOf(r.entity))}${esc(nameOf(r.entity))}</td>
      <td class="numeric">${qualify(r)} ${fmt(r.value/1e6,6)}</td>
      <td>${r.metric===soldIn?'Поставки':'Продажи'}</td><td>${source(r)}</td>`,'games','',true);
  } else {
    const unit=rows[0].unit==='USD/shares'?'$ на акцию':'млн $',scale=unit==='млн $'?1e6:1;
    table('По периодам',rows,[rows[0].period==='instant'?'Показатель':'Период',rows[0].period==='instant'?'Дата':'Конец периода','#Сумма, '+unit,'#Годом ранее','#Разница','#Год к году',db.demo?'Пример документа':'Документ в SEC'],
      r=>`<td class="wrap">${r.period==='instant'?esc(metricName(r.metric)):periodText(r)}</td><td>${byDate(r.end)}</td>
      <td class="numeric">${qualify(r)} ${fmt(r.value/scale,6)}</td>
      <td class="numeric">${r.prior_value==null?'—':fmt(r.prior_value/scale,6)}</td>
      <td class="numeric ${tone(r.change)}">${r.change==null?'—':signed(r.change/scale,6)}</td>
      <td class="numeric ${tone(r.yoy_pct)}">${pct(r.yoy_pct)}</td><td>${source(r)}</td>`,
      'finance_'+$('metric').value+'_'+$('period').value,
      'Прочерк означает, что сравнение недоступно. Для нулевой или отрицательной базы показана только изменение в единицах показателя.',true);
  }
}
function renderReleases(){
  $('tables').replaceChildren();
  table('Показатели на старте',launches.slice().reverse(),['Игра','Показатель','#Значение','Охват','Публикация'],
    r=>{
      let scope=r.scope==='worldwide'?'Весь мир':esc(r.scope)||'Не указан';
      if(r.exclusion) scope+=/Japan and Brazil/.test(r.exclusion)?', кроме Японии и Бразилии':', '+esc(r.exclusion);
      return `<td><b>${esc(nameOf(r.entity))}</b></td><td class="wrap">${esc(metricName(r.metric))}${r.basis.toLowerCase().includes('estimates')?'<small>Оценка компании</small>':''}</td>
        <td class="numeric">${display(r,true)}${r.unit==='units'?' копий':''}</td><td class="wrap">${scope}</td>
        <td>${byDate(r.filed)}<small>${source(r)}</small></td>`;
    },'launch','При сравнении учитывайте охват и длительность периода. Суммы даны без поправки на инфляцию. Дорелизный тираж и продажи в день запуска показаны отдельно.');
  table('Даты релизов',db.releases.slice().sort((a,b)=>b.release_date.localeCompare(a.release_date)),
    ['Игра','Платформа','Дата релиза','Статус в документе','Публикация'],r=>{
      const status=r.date_status.startsWith('scheduled')?'Запланирован':r.date_status.startsWith('launched')?'Состоялся':esc(r.date_status);
      return `<td><b>${esc(nameOf(r.title))}</b></td><td>${esc(r.platform)||'Не указана'}</td>
        <td>${byDate(r.release_date)}</td><td>${status}</td><td>${byDate(r.source_date)}<small>${source(r)}</small></td>`;
    },'release_dates','Статус относится к дате документа. Повторные упоминания одной даты в разных документах сохранены.');
}
$('summary').textContent=`В архиве ${fmt(db.counts.gta_reported_figures)} записей об играх и Net Bookings, ${fmt(db.counts.taketwo_reported_financial_facts)} финансовых записей и ${db.releases.length} строк с датами релизов. Для анализа отобрано ${db.selected} финансовых записей. Это данные архива без независимой проверки. Формы в SEC указаны по их регистрационным номерам.`;
if (db.demo) {
  $('summary').textContent = 'Синтетический пример из папки demo. Все цифры и документы вымышлены.';
}
const skipped=db.rows.filter(r=>r.period==='unclassified').length;
$('unknown').textContent=skipped?`Записей с нестандартными интервалами — ${skipped}. Они доступны в analysis.csv и SQLite с меткой unclassified и исключены из графиков.`:'';
$('about').onclick=()=>$('method').showModal();
$('close').onclick=()=>$('method').close();
document.querySelectorAll('nav button').forEach(btn=>btn.onclick=()=>switchTab(btn.dataset.tab));
$('metric').onchange=()=>{refreshPeriods();render();};
$('period').onchange=$('group').onchange=render;
$('range').onchange=()=>{ranges[tab]=$('range').value;render();};
window.addEventListener('resize',drawChart);
render();
