/* nadelab viewer: radar + clustered utility, ranked and coloured by effectiveness */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const canvas = $('#map');
const ctx = canvas.getContext('2d');
const state = { maps: [], map: null, type: 'flash', data: null, selected: null, lineup: null, nade: null, radar: null, metrics: {}, me: null, playerTouched: false };
const SIDE_COLOR = { CT: '#4ea3ff', T: '#f5c542' };
const sideColor = (side) => SIDE_COLOR[side] || '#c8ced6';
const pct = (v) => `${Math.round(v * 100)}%`;
const view = () => $('#view').value;

const toPx = (cfg, p) => ({ x: (p.x - cfg.pos_x) / cfg.scale, y: (cfg.pos_y - p.y) / cfg.scale });
const cfg = () => state.maps.find((m) => m.id === state.map);
const fmt = (v) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2));

async function fetchJSON(u) { const r = await fetch(u); if (!r.ok) throw new Error(await r.text()); return r.json(); }

// Three backends:
//  - local Node server (/api/*)
//  - static GitHub Pages build with data/*.json (window.NL = analysis bundled for the browser)
//  - static build + Supabase (window.NADELAB_CONFIG.supabaseUrl set): data and accounts live in Supabase
const STATIC = typeof window.NL !== 'undefined';
const CFG = window.NADELAB_CONFIG || {};
const SB = STATIC && CFG.supabaseUrl && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
const nadeCache = {};

const fromRow = (r) => ({
  type: r.type, side: r.side, name: r.name, steamid: r.steamid, matchId: r.match_id, source: r.source,
  round: r.round, secondsIntoRound: r.t, throwFrom: { x: r.from_x, y: r.from_y, z: r.from_z },
  land: { x: r.land_x, y: r.land_y, z: r.land_z }, path: r.path, stats: r.stats, playedAt: r.played_at,
});

async function sbNades(map, type) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await SB.from('nades').select('*').eq('map', map).eq('type', type).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...data.map(fromRow));
    if (data.length < 1000) return out;
  }
}

function loadNades(map, type) {
  const k = SB ? `${map}:${type}` : map;
  if (!nadeCache[k]) nadeCache[k] = SB ? sbNades(map, type) : fetchJSON(`data/${map}.json`).catch(() => []);
  return nadeCache[k];
}

async function staticMaps() {
  const maps = await fetchJSON('data/maps.json');
  if (!SB) return maps;
  const { data } = await SB.from('map_counts').select('*');
  const counts = Object.fromEntries((data || []).map((r) => [r.map, r]));
  return maps.map((m) => ({ ...m, matches: counts[m.id]?.matches || 0, nades: counts[m.id]?.nades || 0 }));
}

async function getJSON(u) {
  if (!STATIC) return fetchJSON(u);
  const url = new URL(u, location.href), q = url.searchParams, p = NL.require('./payload');
  if (url.pathname.endsWith('/api/maps')) return staticMaps();
  if (url.pathname.endsWith('/api/metrics')) return p.metricsPayload();
  if (url.pathname.endsWith('/api/players')) return p.playersPayload(await loadNades(q.get('map'), q.get('type') || state.type));
  if (url.pathname.endsWith('/api/clusters')) return p.clustersPayload(await loadNades(q.get('map'), q.get('type')), q);
  throw new Error(`No static route for ${u}`);
}

async function init() {
  [state.maps, state.metrics] = await Promise.all([getJSON('/api/maps'), getJSON('/api/metrics')]);
  const withData = state.maps.filter((m) => m.nades > 0);
  const fromHash = location.hash.slice(1);
  state.map = state.maps.some((m) => m.id === fromHash) ? fromHash : (withData[0] || state.maps[0]).id;
  $('#maps').innerHTML = state.maps.map((m) => `<button data-map="${m.id}">${m.name}<small>${m.matches || ''}</small></button>`).join('');
  $('#maps').onclick = (e) => { const b = e.target.closest('button'); if (b) selectMap(b.dataset.map); };
  $('#types').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; state.type = b.dataset.type; fillMetrics(); load(); };
  for (const id of ['side', 'metric', 'source', 'min', 'view']) $(`#${id}`).onchange = load;
  $('#player').onchange = () => { state.playerTouched = true; load(); };
  $('#level').onchange = () => { loadRadar(); load(); };
  for (const id of ['date-from', 'date-to']) $(`#${id}`).onchange = load;
  // spot size slider: label updates while dragging, clusters rebuild when released
  const sizeLabel = () => ($('#size-val').textContent = `${$('#size').value}%`);
  $('#size').oninput = sizeLabel;
  $('#size').onchange = () => { sizeLabel(); load(); };
  $('.date-presets').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const iso = (d) => d.toISOString().slice(0, 10);
    $('#date-to').value = '';
    $('#date-from').value = b.dataset.days ? iso(new Date(Date.now() - b.dataset.days * 864e5)) : '';
    load();
  };
  Drafts.bind($('#controls'), 'filters');
  sizeLabel();
  $('#close').onclick = () => (view() === 'all' ? selectNade(null) : select(null));
  canvas.onclick = onClick;
  canvas.onmousemove = onHover;
  canvas.onmouseleave = () => ($('#tooltip').hidden = true);
  fillMetrics();
  if (STATIC && !SB) {
    const meta = await fetchJSON('data/meta.json').catch(() => ({}));
    if (meta.sample) $('#banner').hidden = false;
  }
  if (SB) initAccount();
  selectMap(state.map);
}

function fillMetrics() {
  document.querySelectorAll('#types button').forEach((b) => b.classList.toggle('on', b.dataset.type === state.type));
  $('#metric').innerHTML = (state.metrics[state.type] || []).map((m) => `<option value="${m.key}">${m.label}</option>`).join('');
}

async function selectMap(id) {
  state.map = id;
  history.replaceState(null, '', `#${id}`);
  document.querySelectorAll('#maps button').forEach((b) => b.classList.toggle('on', b.dataset.map === id));
  const multi = cfg().lower_below_z != null;
  $('#level-wrap').hidden = !multi;
  if (!multi) $('#level').value = 'upper';
  loadRadar();
  const players = await getJSON(`/api/players?map=${id}&type=${state.type}`);
  fillPlayers(players);
  load();
}

// The player list; a signed-in player's own throws are the default until they pick someone else.
function fillPlayers(players) {
  const keep = state.playerTouched ? $('#player').value : (state.me || '');
  const list = [...players];
  if (state.me && !list.some((p) => p.steamid === state.me)) list.unshift({ steamid: state.me, name: null, nades: 0 });
  $('#player').innerHTML = '<option value="">Everyone</option>' + list.map((p) =>
    `<option value="${esc(p.steamid)}">${p.steamid === state.me ? 'Me' : esc(p.name || p.steamid)}${p.steamid === state.me && p.name ? ` (${esc(p.name)})` : ''} · ${p.nades}</option>`).join('');
  $('#player').value = keep;
  if ($('#player').value !== keep) $('#player').value = '';
}

async function setMe(steamid) {
  if (!steamid || state.me === steamid) return;
  state.me = steamid;
  if (!state.map) return;
  fillPlayers(await getJSON(`/api/players?map=${state.map}&type=${state.type}`));
  load();
}

function loadRadar() {
  const m = cfg(), lower = m.lower_below_z != null && $('#level').value === 'lower';
  state.radar = null;
  if (lower ? m.hasLower : m.hasRadar) {
    const img = new Image();
    img.onload = () => { state.radar = img; draw(); };
    img.src = `${STATIC ? '' : '/'}radars/${state.map}${lower ? '_lower' : ''}.png`;
  }
}

async function load() {
  const m = cfg(), split = m && m.lower_below_z != null ? m.lower_below_z : '';
  const q = new URLSearchParams({ view: view(), map: state.map, type: state.type, side: $('#side').value, level: split === '' ? '' : $('#level').value, split, metric: $('#metric').value, player: $('#player').value, source: $('#source').value, from: $('#date-from').value, to: $('#date-to').value, min: $('#min').value, size: $('#size').value });
  state.data = await getJSON(`/api/clusters?${q}`);
  state.selected = null; state.lineup = null; state.nade = null;
  $('#legend-spots').hidden = view() === 'all' || state.data.rated === false;
  $('#legend-sides').hidden = view() !== 'all';
  renderRanking();
  renderDetail(null);
  draw();
}

function ratesHtml(f) {
  if (!f) return '';
  return `<div class="rates"><div><b>${pct(f.flashRate)}</b><small>Flash rate (blinds an enemy)</small></div>
    <div><b>${pct(f.assistRate)}</b><small>Flash assist rate (flashed enemy killed)</small></div>
    <div><b>${f.enemiesPerFlash.toFixed(2)}</b><small>Enemies flashed per flash</small></div></div>`;
}

function renderRanking() {
  const d = state.data, all = view() === 'all';
  const sides = `<span class="side-CT">${d.sides.CT} CT</span> · <span class="side-T">${d.sides.T} T</span>`;
  $('#summary').innerHTML = d.total
    ? (all ? `${d.total} ${state.type} throws (${sides})` : `${d.total} ${state.type} throws (${sides}) · ${d.clusters.length} spots · map avg ${fmt(d.mapAverage)} (${esc(d.metricLabel.toLowerCase())})`) + ratesHtml(d.flash)
    : (state.me && $('#player').value === state.me ? 'None of your throws match this filter yet. Pick Everyone to see all players.' : 'No throws for this filter yet. Import some demos.');
  $('#ranking').hidden = all;
  $('#ranking').innerHTML = all ? '' : d.clusters.map((c, i) =>
    `<li data-i="${i}"><span class="rank">#${c.rank}</span><span class="dot" style="background:${c.color}"></span><span>${c.samples} throws</span><span class="val">${fmt(c.score)}</span></li>`).join('');
  $('#ranking').onclick = (e) => { const li = e.target.closest('li'); if (li) select(state.data.clusters[+li.dataset.i]); };
}

function select(c) {
  state.selected = c; state.lineup = null; state.nade = null;
  document.querySelectorAll('#ranking li').forEach((li) => li.classList.toggle('on', c && state.data.clusters[+li.dataset.i] === c));
  renderDetail(c);
  draw();
}

function selectNade(n) {
  state.nade = n; state.selected = null;
  $('#close').hidden = !n;
  if (!n) { renderDetail(null); draw(); return; }
  $('#detail-title').innerHTML = `<span class="side-${esc(n.side)}">${esc(n.side || '?')}</span> ${esc(state.type)} by ${esc(n.name || n.steamid)}`;
  $('#detail-body').innerHTML = `<p>Round ${n.round}${n.t != null ? `, ${n.t}s in` : ''}</p><p>${statLine(n)}</p>`;
  draw();
}

function statLine(n) {
  const s = n.stats || {};
  if (n.type === 'flash') return `${s.enemiesFlashed} enemy · ${s.teammatesFlashed} team · ${s.enemyBlindSeconds}s blind${s.flashKills ? ` · ${s.flashKills} kill` : ''}`;
  if (n.type === 'he' || n.type === 'molotov') return `${s.damage} dmg${s.teamDamage ? ` · ${s.teamDamage} team` : ''}`;
  return '';
}

function renderDetail(c) {
  $('#close').hidden = !c;
  if (!c) {
    $('#detail-title').textContent = view() === 'all' ? 'All throws' : 'Spot details';
    $('#detail-body').innerHTML = `<p class="empty">${view() === 'all' ? 'Click a throw to see its path.' : 'Click a spot on the map or in the list to see its lineups.'}</p>`;
    $('#detail-body').onclick = null;
    return;
  }
  $('#detail-title').textContent = `Spot #${c.rank} · ${fmt(c.score)} ${state.data.metricLabel.toLowerCase()}`;
  $('#detail-body').innerHTML = `<p class="muted">${c.samples} throws, ${c.lineups.filter((l) => !l.misc).length} lineups. Raw avg ${fmt(c.raw)}.</p>${ratesHtml(c.flash)}` +
    c.lineups.map((l, i) => `
      <div class="lineup" data-i="${i}">
        <span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${l.color}"></span>
        ${l.misc ? 'One-off throws' : `Lineup ${i + 1}`} · <b>${fmt(l.score)}</b> · ${l.samples} throws
        <div class="throws">${l.nades.slice(0, 40).map((n) => `${esc(n.name || n.steamid)} · <span class="side-${esc(n.side)}">${esc(n.side || '?')}</span> · R${n.round} ${n.t ?? ''}s — ${statLine(n)}`).join('<br>')}</div>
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
  ctx.fillText('Radar image missing. Run npm run radars', 20, 1004);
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
  if (view() === 'all') { drawAll(m); return; }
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
      circle(toPx(m, n.land), 3, sideColor(n.side));
    }
    ctx.globalAlpha = 1;
    if (!l.misc) { circle(toPx(m, l.from), 7, '#fff', l.color); }
  }
  ctx.lineWidth = 2;
  circle(toPx(m, c.land), 22, null, '#fff');
  ctx.lineWidth = 1;
}

function drawPath(m, n, color, alpha) {
  ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (n.path && n.path.length > 1) n.path.forEach(([x, y], i) => { const q = toPx(m, { x, y }); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
  else { const a = toPx(m, n.from), b = toPx(m, n.land); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// "All throws": every landing as a dot, CT blue and T yellow, no clustering
function drawAll(m) {
  const nades = state.data.nades || [];
  // every throw's flight path, faint so the landings stay readable; the picked one stands out
  const pathAlpha = state.nade ? 0.06 : Math.max(0.08, Math.min(0.35, 40 / Math.max(1, nades.length)));
  for (const n of nades) if (n !== state.nade) drawPath(m, n, sideColor(n.side), pathAlpha);
  for (const n of nades) {
    ctx.globalAlpha = state.nade && state.nade !== n ? 0.3 : 0.8;
    circle(toPx(m, n.land), 3.5, sideColor(n.side), 'rgba(0,0,0,.6)');
  }
  ctx.globalAlpha = 1;
  const n = state.nade; if (!n) return;
  drawPath(m, n, sideColor(n.side), 0.95);
  circle(toPx(m, n.from), 6, '#fff', sideColor(n.side));
  ctx.lineWidth = 2; circle(toPx(m, n.land), 8, null, '#fff'); ctx.lineWidth = 1;
}

function canvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: ((e.clientX - rect.left) / rect.width) * 1024, y: ((e.clientY - rect.top) / rect.height) * 1024 };
}

function hitNade(e) {
  const { x, y } = canvasPoint(e), m = cfg();
  let best = null, bd = 10 * 10;
  for (const n of state.data?.nades || []) {
    const p = toPx(m, n.land); const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bd) { best = n; bd = d; }
  }
  return best;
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
function onClick(e) {
  if (view() === 'all') { selectNade(hitNade(e)); return; }
  select(hit(e));
}
function onHover(e) {
  const tip = $('#tooltip');
  if (view() === 'all') {
    const n = hitNade(e);
    if (!n) { tip.hidden = true; return; }
    tip.hidden = false;
    tip.style.left = `${e.offsetX + 14}px`; tip.style.top = `${e.offsetY + 14}px`;
    tip.textContent = `${n.side || '?'} · ${n.name || n.steamid} · R${n.round} · ${statLine(n)}`;
    return;
  }
  const c = hit(e);
  if (!c) { tip.hidden = true; return; }
  tip.hidden = false;
  tip.style.left = `${e.offsetX + 14}px`; tip.style.top = `${e.offsetY + 14}px`;
  tip.textContent = `#${c.rank} · ${fmt(c.score)} · ${c.samples} throws`;
}

// ---------- accounts (Supabase only): the account itself lives on account.html ----------
async function initAccount() {
  if (location.search.includes('account')) { location.replace('account.html'); return; }
  const btn = $('#account-btn');
  btn.hidden = false;
  const refresh = async () => {
    const { data: { session } } = await SB.auth.getSession();
    btn.textContent = session ? 'My account' : 'Sign in';
    btn.href = session ? 'account.html' : 'signin.html';
    if (!session) {
      if (state.me) { state.me = null; if (!state.playerTouched) { $('#player').value = ''; load(); } }
      return;
    }
    const { data: prof } = await SB.from('profiles').select('steamid').eq('user_id', session.user.id).maybeSingle();
    setMe(prof?.steamid || session.user.user_metadata?.steamid);
  };
  SB.auth.onAuthStateChange(() => refresh());
  refresh();
}

init().catch((e) => { $('#summary').textContent = e.message; });
