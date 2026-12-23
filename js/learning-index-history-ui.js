const dateFormat = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Almaty"});
const monthFormat = new Intl.DateTimeFormat("ru-RU",{month:"short",timeZone:"UTC"});
const percent = new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1});
const weekMs = 7*86_400_000;
const series = [
  {key:"knowledge",label:"Индекс знаний",color:"#1769c1"},
  {key:"discipline",label:"Дисциплина",color:"#8350bd"},
];

export function renderLearningIndexHistory({team=false}={}) {
  const headingId = team ? "store-dynamics-heading" : "index-history-title";
  const heading = team ? "Динамика команды" : "Динамика развития";
  return `<section class="personal-learning-section learning-index-history${team ? " store-learning-history" : ""}" aria-labelledby="${headingId}">
    <div class="section-title"><h2 id="${headingId}">${heading}</h2>
      <div class="learning-history-period" role="group" aria-label="Период графика">
        <button type="button" class="small-btn" data-index-months="3" aria-pressed="false">3 мес.</button>
        <button type="button" class="small-btn" data-index-months="6" aria-pressed="true">6 мес.</button>
      </div></div>
    <p role="status" data-index-status></p>
    <div data-index-chart>
      <canvas role="img" aria-label="${team ? heading : "Динамика индекса знаний и дисциплины"}"></canvas>
      <p class="learning-history-legend"><span>Индекс знаний</span><span>Дисциплина</span></p>
    </div>
    <details data-personal-detail="history"><summary>${team ? "Значения по неделям" : "Динамика индексов обучения"}</summary><div data-index-results></div></details>
  </section>`;
}

function periodStart(today, months) {
  const end = new Date(today);
  const first = Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-months,1);
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth()+1,0);
  return first+(Math.min(end.getUTCDate(),next.getUTCDate())-1)*86_400_000;
}

function draw(canvas,data,from,to) {
  const {width,height} = canvas.getBoundingClientRect();
  if (width<=0 || height<=0) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width*scale);
  canvas.height = Math.round(height*scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale,scale);
  const left = 42, right = width-10, top = 12, bottom = height-26;
  const x = time => left+(time-from)/(to-from)*(right-left);
  const y = value => bottom-value/100*(bottom-top);
  ctx.font = "11px system-ui";
  ctx.fillStyle = getComputedStyle(canvas).getPropertyValue("--portal-muted").trim() || "#61565b";
  ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue("--portal-line").trim() || "#e7e3e6";
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  for (const value of [0,25,50,75,100]) {
    ctx.fillText(value+"%",left-6,y(value));
    ctx.beginPath();
    ctx.moveTo(left,y(value));
    ctx.lineTo(right,y(value));
    ctx.stroke();
  }
  let lastLabel = left-60;
  ctx.textAlign = "center";
  const label = new Date(from);
  label.setUTCDate(1);
  for (; +label<=to; label.setUTCMonth(label.getUTCMonth()+1)) {
    const position = Math.max(left,Math.min(right-14,x(+label)));
    if (position-lastLabel<43) continue;
    ctx.fillText(monthFormat.format(label),position,bottom+16);
    lastLabel = position;
  }
  for (const {key,color} of series) {
    ctx.strokeStyle = ctx.fillStyle = getComputedStyle(canvas).getPropertyValue(`--learning-history-${key}`).trim() || color;
    ctx.lineWidth = 2;
    let previous = null;
    for (const entry of data) {
      const value = entry[key].value;
      if (!Number.isFinite(value)) { previous = null; continue; }
      const point = {time:Date.parse(entry.weekStart),height:y(value)};
      if (previous && point.time-previous.time===weekMs) {
        ctx.beginPath();
        ctx.moveTo(x(previous.time),previous.height);
        ctx.lineTo(x(point.time),point.height);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x(point.time),point.height,3,0,2*Math.PI);
      ctx.fill();
      previous = point;
    }
  }
}

function indexCell(value,detail,escape) {
  return Number.isFinite(value) ? `<td><strong>${percent.format(value)}%</strong><small>${escape(detail)}</small></td>` : "<td>Нет данных</td>";
}

export function attachLearningIndexHistory(host,snapshots,weekStart,escape,{months=6,onPeriodChange}={}) {
  const chart = host.querySelector("[data-index-chart]");
  const canvas = chart.querySelector("canvas");
  const status = host.querySelector("[data-index-status]");
  const results = host.querySelector("[data-index-results]");
  const team = host.classList.contains("store-learning-history");
  const end = Date.parse(weekStart);
  let range, selected;
  function update() {
    range = periodStart(end,months);
    selected = snapshots.filter(row=>Date.parse(row.weekStart)>=range);
    const hasValues = selected.some(row=>series.some(({key})=>Number.isFinite(row[key].value)));
    chart.hidden = !hasValues;
    status.textContent = hasValues ? (team ? "Динамика по сохранённым снимкам сотрудников текущего состава магазина." :
      "Один снимок на учебную неделю. Пропуски на графике означают, что за неделю нет значения.")
      : "За этот период пока нет измеренных индексов.";
    for (const button of host.querySelectorAll("[data-index-months]")) {
      button.setAttribute("aria-pressed",String(Number(button.dataset.indexMonths)===months));
    }
    results.innerHTML = selected.length ? `<table aria-label="Динамика индексов обучения">
      <thead><tr><th scope="col">${team ? "Начало недели" : "Дата снимка"}</th><th scope="col">Индекс знаний</th><th scope="col">Индекс дисциплины</th></tr></thead>
      <tbody>${selected.map(({capturedAt,weekStart,knowledge,discipline})=>`<tr>
        <th scope="row"><time datetime="${escape(capturedAt ?? weekStart)}">${dateFormat.format(new Date(capturedAt ?? weekStart))}</time></th>
        ${indexCell(knowledge.value,team ? `Сотрудников с данными: ${knowledge.people}` : `Учебных целей: ${knowledge.total}`,escape)}
        ${indexCell(discipline.value,team ? `Сотрудников с данными: ${discipline.people}` : `${discipline.onTime} из ${discipline.blocks} в срок`,escape)}</tr>`).join("")}</tbody></table>`
      : "<p>Сохранённых снимков за этот период пока нет.</p>";
    paint();
  }
  const paint = ()=>{ if (!chart.hidden) draw(canvas,[...selected].reverse(),range,end); };
  const observer = new ResizeObserver(paint);
  update();
  observer.observe(canvas);
  host.addEventListener("click",event=>{
    const button = event.target.closest("[data-index-months]");
    if (!button || Number(button.dataset.indexMonths)===months) return;
    months = Number(button.dataset.indexMonths);
    onPeriodChange?.(months);
    update();
  });
  return ()=>observer.disconnect();
}
