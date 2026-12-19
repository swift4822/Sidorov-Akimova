"use strict";
const $ = id => document.getElementById(id);
const db = JSON.parse($('data').textContent);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const last = xs => xs[xs.length-1];
const byDate = date => date ? date.split('-').reverse().join('.') : '—';
const yearBack = (date,k=1) => (Number(date.slice(0,4))-k) + date.slice(4);
const fmt = (n, decimals=2) => n.toLocaleString('ru-RU',{maximumFractionDigits:decimals}).replace('-', '−');
const signed = (n, decimals=2) => (n>0?'+':'')+fmt(n,decimals);
const pct = n => n==null ? '—' : signed(n)+' %';
const tone = n => n>0 ? 'pos' : n<0 ? 'neg' : '';
const unique = xs => [...new Set(xs)];
const colors = ['#3358d5','#008575','#9652be','#a65324','#a2416a'];
const qualifiers = {over:'более',nearly:'почти',approximately:'около',exact:''};
const labels = {
  RevenueFromContractWithCustomerExcludingAssessedTax:'Выручка',
  net_bookings:'Net Bookings',
  NetIncomeLoss:'Чистая прибыль / убыток',
  OperatingIncomeLoss:'Операционная прибыль / убыток',
  EarningsPerShareDiluted:'Разводнённая прибыль на акцию',
  CashAndCashEquivalentsAtCarryingValue:'Деньги и их эквиваленты',
  ContractWithCustomerLiabilityCurrent:'Краткосрочные обязательства по договорам',
  day_one_retail_sales:'Розничные продажи за первый день',
  first_three_days_retail_sales:'Розничные продажи за первые три дня',
  pre_release_units:'Продано до релиза',
  units_sold_cumulative:'Продажи за всё время',
  units_sold_in_cumulative:'Поставки за всё время'
};
const names = {
  'Coastline series':'Серия Coastline',
  'Grand Theft Auto series':'Серия Grand Theft Auto',
  'Red Dead Redemption series':'Серия Red Dead Redemption'
};
const kinds = {quarter:'Квартал',annual:'Финансовый год',ytd6:'6 месяцев',ytd9:'9 месяцев',instant:'На дату'};
const nameOf = key => Object.hasOwn(names,key) ? names[key] : key;
const metricName = key => Object.hasOwn(labels,key) ? labels[key] : key;
const qualify = r => (Object.hasOwn(qualifiers,r.qualifier) ? qualifiers[r.qualifier] : esc(r.qualifier)) || '';
const marker = i => `<i class="marker ${i%2?'diamond':''}" style="--color:${colors[i%colors.length]}" aria-hidden="true"></i>`;
function display(r, brief=false) {
  const scale = r.unit==='USD/shares' ? 1 : brief && Math.abs(r.value)>=1e9 ? 1e9 : 1e6;
  const unit = r.unit==='USD/shares' ? '$/акц.' : (scale===1e9?'млрд':'млн')+(r.unit==='USD'?' $':'');
  const prefix=qualify(r);
  return `${prefix ? '<span>'+prefix+'</span> ' : ''}${fmt(r.value/scale, brief?3:6)} <span>${unit}</span>`;
}
function periodText(r) {
  if (r.period==='instant') return byDate(r.end);
  const endYear=Number(r.end.slice(0,4)), m=Number(r.end.slice(5,7));
  const fiscalYear=endYear+(m>3?1:0), q=({3:4,6:1,9:2,12:3})[m];
  if (r.period==='quarter') return `${q} кв. ФГ ${fiscalYear}`;
  if (r.period==='annual') return 'ФГ '+fiscalYear;
  return kinds[r.period]+' · ФГ '+fiscalYear;
}
function options(id, entries, preferred) {
  $(id).replaceChildren(...entries.map(([key,label])=>new Option(label,key)));
  if(entries.some(([key])=>key===preferred)) $(id).value=preferred;
}
if (db.demo) {
  $('demo').hidden = false;
  document.querySelector('footer').textContent =
    'Учебный пример. Все названия игр, номера публикаций, даты и суммы вымышлены.';
}
const games=db.rows.filter(r=>r.period==='cumulative');
const launches=db.rows.filter(r=>r.period==='launch');
const finance=db.rows.filter(r=>r.section==='finance' && r.period!=='unclassified');
const soldIn='units_sold_in_cumulative';
const onlyGames=r=>r.metric===soldIn && !r.entity.endsWith(' series');
const series=r=>r.metric===soldIn && r.entity.endsWith(' series');
const groupList=[['Все игры',onlyGames],['Поставки всех серий',series]].filter(([,test])=>games.some(test));
for (const entity of unique(games.map(r=>r.entity))) {
  for (const metric of unique(games.filter(r=>r.entity===entity).map(r=>r.metric))) {
    const suffix=metric===soldIn?'':' · продажи';
    groupList.push([nameOf(entity)+suffix, r=>r.entity===entity && r.metric===metric]);
  }
}
options('group',groupList.map(([n],i)=>[String(i),n]));
const metrics=unique([...Object.keys(labels),...finance.map(r=>r.metric)]).filter(m=>finance.some(r=>r.metric===m));
options('metric',metrics.map(m=>[m,metricName(m)]));
function refreshPeriods() {
  const available=finance.filter(r=>r.metric===$('metric').value);
  const keys=Object.keys(kinds).filter(k=>available.some(r=>r.period===k));
  options('period',keys.map(k=>[k,kinds[k]]),$('period').value);
  $('period').disabled=keys.length===1;
}
refreshPeriods();
let tab='games', current=[], entities=[], page=0;
const ranges={games:'0',finance:'5'};
const pageSize=10;
const downloadIcon='<svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" viewBox="0 0 20 20"><path d="M10 2v10m-4-4 4 4 4-4M3 12v5h14v-5"/></svg>';
function source(r) {
  const id=r.accession || r.source_document_id;
  if (r.source_url || r.url) {
    const url=r.source_url || r.url;
    if(/^https:\/\/www\.sec\.gov\/Archives\/[a-zA-Z0-9._/-]+$/.test(url))
      return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(id)} ↗</a>`;
  }
  return `<span class="source">${esc(id)}</span>`;
}
function startPanel(){
  const target=last(launches.filter(r=>r.metric==='day_one_retail_sales'));
  const box=$('side');
  box.className='panel hero';
  if(!target){box.innerHTML='<h2>Нет данных о запуске</h2>';return;}
  const presales=last(launches.filter(r=>r.metric==='pre_release_units' && r.entity===target.entity));
  box.innerHTML=`
  <svg class="art" viewBox="0 0 350 122" preserveAspectRatio="none" aria-hidden="true">
   <defs>
    <linearGradient id="sun" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#ffbc86"/><stop offset="1" stop-color="#e3609e"/></linearGradient>
    <linearGradient id="sky" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#614897" stop-opacity="0"/><stop offset="1" stop-color="#8653b4" stop-opacity=".85"/></linearGradient>
    <pattern id="window" width="6" height="7" patternUnits="userSpaceOnUse"><rect width="2.1" height="2.2" fill="#929ddf"/></pattern>
   </defs>
   <path d="M0 10H350V122H0Z" fill="url(#sky)"/>
   <circle cx="269" cy="68" r="52" fill="url(#sun)"/>
   <path d="M208 47H332M206 54H336M207 62H334M210 71H330M211 81H329" stroke="#674687" stroke-width="2.5"/>
   <path fill="#55468a" d="M0 100V82H23V70H31V75H45V93H61V55H77V86H97V66H109V59H117V78H128V49H142V90H153V69H163V75H182V45H197V54H202V99H221V71H232V87H243V74H275V62H294V85H333V47H350V122H0Z"/>
   <path fill="#2f3167" d="M0 104H36V91H54V97H72V74H84V48H88V42H96V49H101V89H133V76H146V84H165V64H192V96H210V53H213V36H216V32H224V38H229V81H248V69H256V94H280V75H301V59H318V99H333V72H350V122H0Z"/>
   <path fill="url(#window)" d="M87 52H98V78H87ZM212 51H225V80H212ZM168 67H189V88H168ZM306 65H313V92H306Z"/>
   <path fill="#141f43" d="M0 122V99H28V86H46V103H80V89H118V96H127V91H132V87H161V99H178V88H193V92H201V98H233V86H245V101H270V91H296V70H307V83H324V77H339V59H350V122Z"/>
   <path fill="#5965a5" d="M0 111H204L86 113H0ZM136 117H332L267 119H144Z"/>
  </svg>
  <div class="eyebrow">На старте · ${byDate(target.start||target.date)}</div>
  <h2>${esc(nameOf(target.entity))}</h2>
  <div class="launchitem"><div class="big">${display(target,true)}</div><p class="small">Розничные продажи в первый день</p></div>
  ${presales?`<div class="launchitem"><div class="big">${display(presales,true)} <span>копий</span></div><p class="small">Продано до релиза</p></div>`:''}
  <p class="info">${presales?'В источнике не указано, учтены ли предзаказы в сумме первого дня.':'Оценка компании из данных архива.'}</p>
  <button id="toLaunch">К релизам <span aria-hidden="true">→</span></button>`;
  $('toLaunch').onclick=()=>switchTab('launch');
}
function comparison(r) {
  const box=$('side');
  box.className='panel comparison';
  const unit=r.unit==='USD/shares'?'$ на акцию':'млн $';
  const scale=r.unit==='USD/shares'?1:1e6;
  const explanation=r.metric==='net_bookings'?'Net Bookings относится ко всей компании. Это отдельный операционный показатель.':
    r.period==='instant'?'Сравниваются остатки на одну и ту же дату в двух годах.':'Сравниваются периоды с одинаковыми датами начала и окончания в двух соседних годах.';
  let body=`<div class="eyebrow">Год к году</div><h2>${esc(periodText(r))}</h2><hr>`;
  if(r.prior_value==null){
    body+='<p>В архиве нет сопоставимой суммы за прошлый год.</p>';
  } else {
    const lo=Math.min(0,r.prior_value,r.value), hi=Math.max(0,r.prior_value,r.value);
    const span=hi-lo||1;
    const track=(date,value,c)=>`
      <div class="titleline"><span class="small">${byDate(date)}</span><b>${fmt(value/scale,6)} ${unit}</b></div>
      <div class="track"><i style="left:${100*(Math.min(0,value)-lo)/span}%;width:${100*Math.abs(value)/span}%;background:${c}"></i></div>`;
    body+=track(yearBack(r.end),r.prior_value,'#aab9d7')+track(r.end,r.value,colors[0]);
    body+=`<hr><div class="change ${tone(r.change)}">${signed(r.change/scale,6)} ${unit}</div>
    <p class="small">${r.yoy_pct==null?'В прошлом году значение было нулевым или отрицательным. Процент не рассчитан.':'Изменение за год составило '+pct(r.yoy_pct)+'.'}</p>`;
  }
  box.innerHTML=body+`<p class="small">${explanation}</p>`;
}
function render(){
  const game=tab==='games', release=tab==='launch';
  for(const btn of document.querySelectorAll('nav button')) btn.setAttribute('aria-pressed',String(btn.dataset.tab===tab));
  $('mainChart').hidden=$('filters').hidden=release;
  $('group').hidden=!game;
  $('metric').hidden=$('period').hidden=game;
  page=0;
  if(release){
    $('heading').textContent='Запуски и даты релизов';
    $('subtitle').textContent='Показатели на старте и статусы из публикаций компании';
    renderReleases();return;
  }
  $('range').value=ranges[tab];
  const rows=game?games.filter(groupList[Number($('group').value)]?.[1] || (()=>false)):
    finance.filter(r=>r.metric===$('metric').value && r.period===$('period').value);
  if(!rows.length){
    $('heading').textContent = game ? 'Игры и серии' : 'Финансы Take-Two';
    $('subtitle').textContent = '';
    $('mainChart').hidden = true;
    $('tables').textContent = 'Нет данных для выбранного фильтра.';
    return;
  }
  const years=Number(ranges[tab]);
  current=years?rows.filter(r=>r.date>yearBack(last(rows).date,years)):rows;
  entities=unique(current.map(r=>r.entity)).sort();
  const recent=last(current);
  if(game) {
    const sales=recent.metric!==soldIn;
    $('heading').textContent=sales?'Продажи серии':'Поставки игр';
    $('subtitle').textContent=sales?'Продано с начала продаж серии, млн копий':'Отгрузки продавцам с начала продаж, млн копий';
    $('legend').innerHTML=entities.map((entity,i)=>{
      const r=last(current.filter(r=>r.entity===entity));
      return `<div class="stat"><div class="statname">${marker(i)}${esc(nameOf(entity))}</div>
      <div class="big">${display(r)}</div><div class="small">${byDate(r.date)}</div></div>`;
    }).join('');
    $('caption').textContent=sales?'Здесь указаны проданные копии. Поставки серии учитываются отдельно.':
      'Точки показывают накопленные поставки на дату публикации. Точную формулировку смотрите в таблице.';
    startPanel();
  } else {
    $('heading').textContent='Финансы Take-Two';
    $('subtitle').textContent='Консолидированные показатели компании';
    $('legend').innerHTML=`<div class="stat"><div class="statname">${esc(metricName(recent.metric))}</div>
      <div class="big">${display(recent)}</div><div class="small">${periodText(recent)}${recent.start?' · '+byDate(recent.start)+' — '+byDate(recent.end):''}</div></div>
      <div class="stat"><div class="statname">Изменение за год</div>
      <div class="big ${tone(recent.change)}">${recent.yoy_pct==null && recent.change!=null?signed(recent.change/(recent.unit==='USD'?1e6:1))+' <span>'+(recent.unit==='USD'?'млн $':'$/акц.')+'</span>':pct(recent.yoy_pct)}</div>
      <div class="small">${recent.prior_value==null?'Нет базы для сравнения':'Годом ранее '+display({...recent,value:recent.prior_value})}</div></div>`;
    comparison(recent);
  }
  drawChart();
  renderTable();
}
function switchTab(key){tab=key;render();}
