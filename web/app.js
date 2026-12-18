/* nadelab viewer: radar + clustered utility, ranked and coloured by effectiveness */
const $ = (s) => document.querySelector(s);
const canvas = $('#map');
const ctx = canvas.getContext('2d');
const state = { maps: [], map: null, type: 'flash', data: null, selected: null, lineup: null, radar: null, metrics: {} };

const toPx = (cfg, p) => ({ x: (p.x - cfg.pos_x) / cfg.scale, y: (cfg.pos_y - p.y) / cfg.scale });
const cfg = () => state.maps.find((m) => m.id === state.map);
const fmt = (v) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2));

async function fetchJSON(u) { const r = await fetch(u); if (!r.ok) throw new Error(await r.text()); return r.json(); }

// Two backends: the local Node server (/api/*), or the static GitHub Pages build
// (data/*.json + window.NL, the analysis modules bundled for the browser).
const STATIC = typeof window.NL !== 'undefined';
const mapCache = {};
async function mapNades(map) { return (mapCache[map] ||= fetchJSON(`data/${map}.json`).catch(() => [])); }
async function getJSON(u) {
  if (!STATIC) return fetchJSON(u);
  const url = new URL(u, location.href), q = url.searchParams, p = NL.require('./payload');
  if (url.pathname.endsWith('/api/maps')) return fetchJSON('data/maps.json');
  if (url.pathname.endsWith('/api/metrics')) return p.metricsPayload();
  if (url.pathname.endsWith('/api/players')) return p.playersPayload(await mapNades(q.get('map')));
  if (url.pathname.endsWith('/api/clusters')) return p.clustersPayload(await mapNades(q.get('map')), q);
  throw new Error(`No static route for ${u}`);
}

async function init() {
  [state.maps, state.metrics] = await Promise.all([getJSON('/api/maps'), getJSON('/api/metrics')]);
  const withData = state.maps.filter((m) => m.nades > 0);
  state.map = (withData[0] || state.maps[0]).id;
  $('#maps').innerHTML = state.maps.map((m) => `<button data-map="${m.id}">${m.name}<small>${m.matches || ''}</small></button>`).join('');
  $('#maps').onclick = (e) => { const b = e.target.closest('button'); if (b) selectMap(b.dataset.map); };
  $('#types').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; state.type = b.dataset.type; fillMetrics(); load(); };
  for (const id of ['side', 'metric', 'player', 'source', 'min']) $(`#${id}`).onchange = load;
  $('#close').onclick = () => select(null);
  canvas.onclick = onClick;
  canvas.onmousemove = onHover;
  canvas.onmouseleave = () => ($('#tooltip').hidden = true);
  fillMetrics();
  if (STATIC) {
    const meta = await fetchJSON('data/meta.json').catch(() => ({}));
    if (meta.sample) $('#banner').hidden = false;
  }
  selectMap(state.map);
}

function fillMetrics() {
  document.querySelectorAll('#types button').forEach((b) => b.classList.toggle('on', b.dataset.type === state.type));
  $('#metric').innerHTML = (state.metrics[state.type] || []).map((m) => `<option value="${m.key}">${m.label}</option>`).join('');
}

async function selectMap(id) {
  state.map = id;
  document.querySelectorAll('#maps button').forEach((b) => b.classList.toggle('on', b.dataset.map === id));
  state.radar = null;
  if (cfg().hasRadar) {
    const img = new Image();
    img.onload = () => { state.radar = img; draw(); };
    img.src = `${STATIC ? '' : '/'}radars/${id}.png`;
  }
  const players = await getJSON(`/api/players?map=${id}`);
  $('#player').innerHTML = '<option value="">Everyone</option>' + players.map((p) => `<option value="${p.steamid}">${p.name || p.steamid} (${p.nades})</option>`).join('');
  load();
}

async function load() {
  const q = new URLSearchParams({ map: state.map, type: state.type, side: $('#side').value, metric: $('#metric').value, player: $('#player').value, source: $('#source').value, min: $('#min').value });
  state.data = await getJSON(`/api/clusters?${q}`);
  state.selected = null; state.lineup = null;
  $('#detail').hidden = true;
  renderRanking();
  draw();
}

function renderRanking() {
  const d = state.data;
  $('#summary').textContent = d.total
    ? `${d.total} ${state.type} throws · ${d.clusters.length} spots · map avg ${fmt(d.mapAverage)} (${d.metricLabel.toLowerCase()})`
    : 'No throws for this filter yet. Import some demos.';
  $('#ranking').innerHTML = d.clusters.map((c, i) =>
    `<li data-i="${i}"><span class="rank">#${c.rank}</span><span class="dot" style="background:${c.color}"></span><span>${c.samples} throws</span><span class="val">${fmt(c.score)}</span></li>`).join('');
  $('#ranking').onclick = (e) => { const li = e.target.closest('li'); if (li) select(state.data.clusters[+li.dataset.i]); };
}

function select(c) {
  state.selected = c; state.lineup = null;
  document.querySelectorAll('#ranking li').forEach((li) => li.classList.toggle('on', c && state.data.clusters[+li.dataset.i] === c));
  $('#detail').hidden = !c;
  if (c) renderDetail(c);
  draw();
}

function statLine(n) {
  const s = n.stats || {};
  if (n.type === 'flash') return `${s.enemiesFlashed} enemy · ${s.teammatesFlashed} team · ${s.enemyBlindSeconds}s blind${s.flashKills ? ` · ${s.flashKills} kill` : ''}`;
  if (n.type === 'he' || n.type === 'molotov') return `${s.damage} dmg${s.teamDamage ? ` · ${s.teamDamage} team` : ''}`;
  return '';
}

function renderDetail(c) {
  $('#detail-title').textContent = `Spot #${c.rank} · ${fmt(c.score)} ${state.data.metricLabel.toLowerCase()}`;
  $('#detail-body').innerHTML = `<p class="muted">${c.samples} throws, ${c.lineups.filter((l) => !l.misc).length} lineups. Raw avg ${fmt(c.raw)}.</p>` +
    c.lineups.map((l, i) => `
      <div class="lineup" data-i="${i}">
        <span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${l.color}"></span>
        ${l.misc ? 'One-off throws' : `Lineup ${i + 1}`} · <b>${fmt(l.score)}</b> · ${l.samples} throws
        <div class="throws">${l.nades.slice(0, 40).map((n) => `${n.name || n.steamid} · ${n.side || '?'} · R${n.round} ${n.t ?? ''}s — ${statLine(n)}`).join('<br>')}</div>
      </div>`).join('');
  $('#detail-body').onclick = (e) => {
    const el = e.target.closest('.lineup'); if (!el) return;
    state.lineup = c.lineups[+el.dataset.i];
    document.querySelectorAll('.lineup').forEach((x) => x.classList.toggle('on', x === el));
    draw();
  };
}

function drawGrid() {
  ctx.fillStyle = '#11161d'; ctx.fillRect(0, 0, 1024, 1024);
  ctx.strokeStyle = '#1d242d'; ctx.lineWidth = 1;
  for (let i = 0; i <= 1024; i += 64) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 1024); ctx.moveTo(0, i); ctx.lineTo(1024, i); ctx.stroke(); }
  ctx.fillStyle = '#3a4350'; ctx.font = '16px system-ui';
  ctx.fillText(`Drop ${state.map}.png into web/radars/ for the radar image`, 20, 1004);
}

function circle(p, r, fill, stroke) {
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function draw() {
  const m = cfg(); if (!m) return;
  ctx.clearRect(0, 0, 1024, 1024);
  if (state.radar) ctx.drawImage(state.radar, 0, 0, 1024, 1024); else drawGrid();
  if (!state.data) return;
  const max = Math.max(1, ...state.data.clusters.map((c) => c.samples));

  for (const c of state.data.clusters) {
    const p = toPx(m, c.land);
    const r = 7 + 14 * Math.sqrt(c.samples / max);
    const dim = state.selected && state.selected !== c;
    ctx.globalAlpha = dim ? 0.25 : 0.85;
    circle(p, r, c.color, '#000');
    ctx.globalAlpha = 1;
  }

  const c = state.selected; if (!c) return;
  const lineups = state.lineup ? [state.lineup] : c.lineups;
  for (const l of lineups) {
    for (const n of l.nades) {
      ctx.globalAlpha = state.lineup ? 0.7 : 0.25;
      ctx.strokeStyle = l.color; ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (n.path && n.path.length > 1) n.path.forEach(([x, y], i) => { const q = toPx(m, { x, y }); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
      else { const a = toPx(m, n.from), b = toPx(m, n.land); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
      ctx.stroke();
      circle(toPx(m, n.land), 2.5, l.color);
    }
    ctx.globalAlpha = 1;
    if (!l.misc) { circle(toPx(m, l.from), 7, '#fff', l.color); }
  }
  ctx.lineWidth = 2;
  circle(toPx(m, c.land), 22, null, '#fff');
  ctx.lineWidth = 1;
}

function hit(e) {
  const rect = canvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * 1024, y = ((e.clientY - rect.top) / rect.height) * 1024;
  const m = cfg();
  let best = null, bd = 26 * 26;
  for (const c of state.data?.clusters || []) {
    const p = toPx(m, c.land); const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bd) { best = c; bd = d; }
  }
  return best;
}
function onClick(e) { select(hit(e)); }
function onHover(e) {
  const c = hit(e), tip = $('#tooltip');
  if (!c) { tip.hidden = true; return; }
  tip.hidden = false;
  tip.style.left = `${e.offsetX + 14}px`; tip.style.top = `${e.offsetY + 14}px`;
  tip.textContent = `#${c.rank} · ${fmt(c.score)} · ${c.samples} throws`;
}

init().catch((e) => { $('#summary').textContent = e.message; });
