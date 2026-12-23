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
  $('.date-presets').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const iso = (d) => d.toISOString().slice(0, 10);
    $('#date-to').value = '';
    $('#date-from').value = b.dataset.days ? iso(new Date(Date.now() - b.dataset.days * 864e5)) : '';
    load();
  };
  Drafts.bind($('#controls'), 'filters');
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
  const q = new URLSearchParams({ view: view(), map: state.map, type: state.type, side: $('#side').value, level: split === '' ? '' : $('#level').value, split, metric: $('#metric').value, player: $('#player').value, source: $('#source').value, from: $('#date-from').value, to: $('#date-to').value, min: $('#min').value });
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

// ---------- accounts (Supabase only) ----------
async function initAccount() {
  $('#account-btn').hidden = false;
  $('#account-btn').onclick = async (e) => {
    const { data: { session } } = await SB.auth.getSession();
    if (!session) return; // plain link to signin.html
    e.preventDefault();
    $('#account').hidden = !$('#account').hidden;
  };
  $('#account-close').onclick = () => { $('#account').hidden = true; };
  SB.auth.onAuthStateChange(() => renderAccount());
  renderAccount();
}

// Ask the backend to start a sync now instead of waiting for the schedule (best effort)
function kickSync() { SB.functions.invoke('kick-sync', { body: {} }).catch(() => {}); }

let progressTimer = null;
async function renderProgress(uid) {
  clearTimeout(progressTimer);
  const el = $('#progress'); if (!el) return;
  const counts = {};
  for (const status of ['pending', 'done', 'error']) {
    const { count } = await SB.from('submissions').select('id', { count: 'exact', head: true }).eq('user_id', uid).eq('status', status);
    counts[status] = count || 0;
  }
  const total = counts.pending + counts.done + counts.error;
  if (!total) { el.innerHTML = ''; return; }
  const pct = Math.round(((counts.done + counts.error) / total) * 100);
  el.innerHTML = `<div class="progress-head"><b>Match uploads</b><span>${counts.done + counts.error} of ${total} · ${pct}%</span></div>
    <div class="bar"><i class="ok" style="width:${(counts.done / total) * 100}%"></i><i class="bad" style="width:${(counts.error / total) * 100}%"></i></div>
    <small>${counts.done} imported · ${counts.error} failed or expired · ${counts.pending} waiting</small>`;
  if (counts.pending && !$('#account').hidden) progressTimer = setTimeout(() => renderProgress(uid), 30000);
}

const STEAM_CODES_URL = 'https://help.steampowered.com/en/wizard/HelpWithGameIssue/?appid=730&issueid=128';
const STEAM_ACCOUNT_URL = 'https://store.steampowered.com/account/';

async function renderAccount() {
  const { data: { session } } = await SB.auth.getSession();
  const body = $('#account-body');
  if (!session && state.me) { state.me = null; if (!state.playerTouched) { $('#player').value = ''; load(); } }
  $('#account-btn').textContent = session ? 'My account' : 'Sign in';
  if (!session) { $('#account').hidden = true; body.innerHTML = ''; return; }
  const uid = session.user.id;
  const { data: prof } = await SB.from('profiles').select('*').eq('user_id', uid).maybeSingle();
  setMe(prof?.steamid || session.user.user_metadata?.steamid);
  const { data: subs } = await SB.from('submissions').select('*').order('created_at', { ascending: false }).limit(20);
  const meta = session.user.user_metadata || {};
  const who = meta.provider === 'steam' ? `Steam${meta.name ? `: ${esc(meta.name)}` : ''} (${esc(meta.steamid)})` : esc(session.user.email);
  body.innerHTML = `<p class="muted">Signed in as ${who}</p>
    <label>FACEIT nickname (your matches get pulled automatically)
      <input id="faceit-nick" value="${esc(prof?.faceit_nickname)}" placeholder="nickname" /></label>
    <button id="save-nick">Save</button>
    <details ${prof?.steam_auth_code ? '' : 'open'}><summary>Premier / competitive auto-pull</summary>
      <p class="muted">Both codes are on <a href="${STEAM_CODES_URL}" target="_blank" rel="noopener">Steam's CS2 match history page</a>. Click "Create Authentication Code" if none shows, then copy it and "Your most recently completed match token".</p>
      <label>SteamID64 <input id="steamid" value="${esc(prof?.steamid)}" placeholder="7656119…" />
        <small>Shown at the top of your <a href="${STEAM_ACCOUNT_URL}" target="_blank" rel="noopener">Steam account page</a></small></label>
      <label>Authentication code
        <input id="authcode" value="${esc(prof?.steam_auth_code)}" placeholder="XXXX-XXXXX-XXXX" /></label>
      <label>Most recently completed match token (we pull everything after it)
        <input id="lastcode" value="${esc(prof?.last_sharecode)}" placeholder="CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx" /></label>
      <button id="save-valve">Save Valve settings</button>
      <div class="import-all">
        <b>Import all my Valve matches</b>
        <small>Paste the <b>oldest</b> share code you have (CS2 → Watch → Your Matches, bottom of the list). We queue every match from there to now. Valve deletes replays after about a month, so older ones will show as expired.</small>
        <input id="backfill-code" placeholder="CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx" />
        <button id="import-all" ${prof?.valve_backfill_from ? 'disabled' : ''}>${prof?.valve_backfill_from ? 'Import queued: starts within 30 min' : 'Import all'}</button>
      </div>
      ${prof?.valve_error ? `<small class="err">${esc(prof.valve_error)}</small>` : ''}
    </details>
    <button id="valve-sync" ${prof?.steamid && prof?.steam_auth_code && (prof?.last_sharecode || prof?.valve_backfill_from) ? '' : 'disabled title="Set up Premier / competitive auto-pull first"'}>Sync from Valve</button>
    ${prof?.steamid ? `<button id="mine">Show only my throws</button>` : ''}
    <label>Add a match: FACEIT room link or a Premier share code
      <input id="sub-val" placeholder="https://www.faceit.com/.../room/1-... or CSGO-xxxxx-..." /></label>
    <button id="submit-match">Add match</button>
    <div class="upload">
      <b>Upload demos (.dem)</b>
      <small>Old matches you downloaded in CS2 are in <code>Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\replays</code>. Pick one or many; they're compressed in your browser first. Files are deleted once parsed.</small>
      <button id="sync-folder">Sync replays folder</button>
      <small>Uploads only the demos in that folder that haven't been uploaded yet. Chrome and Edge remember the folder, so next time it's one click.</small>
      <input id="folder-files" type="file" webkitdirectory multiple hidden data-no-draft />
      <small>Or pick files yourself:</small>
      <input id="demo-files" type="file" accept=".dem" multiple data-no-draft />
      <button id="upload-demos">Upload</button>
    </div>
    <p id="acct-msg" class="muted"></p>
    <div id="progress"></div>
    <ul class="subs">${(subs || []).map((x) => `<li><span>${esc(x.kind === 'upload' ? `Upload: ${x.value.split('?')[0].split('/').pop().replace(/^\d+-/, '').replace(/\.gz$/, '')}` : x.value).slice(0, 42)}</span><b class="st-${esc(x.status)}">${esc(x.status)}</b>${x.error ? `<small>${esc(x.error)}</small>` : ''}</li>`).join('')}</ul>
    <div id="bot-admin"></div>
    <button id="sign-out" class="ghost">Sign out</button>`;
  const scope = `account:${uid}`;
  Drafts.bind(body, scope);
  if (location.search.includes('account')) $('#account').hidden = false;
  $('#save-nick').onclick = async () => {
    const { error } = await SB.from('profiles').upsert({ user_id: uid, faceit_nickname: $('#faceit-nick').value.trim() || null, updated_at: new Date().toISOString() });
    $('#acct-msg').textContent = error ? error.message : 'Saved. New matches show up after the next sync (every 30 minutes).';
    if (!error) Drafts.clear(scope, ['faceit-nick']);
  };
  $('#save-valve').onclick = async () => {
    const steamid = $('#steamid').value.trim(), code = $('#lastcode').value.trim(), auth = $('#authcode').value.trim();
    if (steamid && !/^7656\d{13}$/.test(steamid)) { $('#acct-msg').textContent = 'SteamID64 should be 17 digits starting with 7656.'; return; }
    if (code && !/^CSGO(-[A-Za-z0-9]{5}){5}$/.test(code)) { $('#acct-msg').textContent = 'That share code doesn\'t look right.'; return; }
    const { error } = await SB.from('profiles').upsert({ user_id: uid, steamid: steamid || null, steam_auth_code: auth || null, last_sharecode: code || null, updated_at: new Date().toISOString() });
    $('#acct-msg').textContent = error ? error.message : 'Saved. New Premier matches get pulled every 30 minutes.';
    if (!error) Drafts.clear(scope, ['steamid', 'authcode', 'lastcode']);
  };
  $('#import-all').onclick = async () => {
    const code = $('#backfill-code').value.trim();
    if (!/^CSGO(-[A-Za-z0-9]{5}){5}$/.test(code)) { $('#acct-msg').textContent = 'Paste a share code like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx.'; return; }
    if (!$('#steamid').value.trim() || !$('#authcode').value.trim()) { $('#acct-msg').textContent = 'Save your SteamID64 and authentication code first.'; return; }
    const { error } = await SB.from('profiles').upsert({ user_id: uid, steamid: $('#steamid').value.trim(), steam_auth_code: $('#authcode').value.trim(), valve_backfill_from: code, updated_at: new Date().toISOString() });
    $('#acct-msg').textContent = error ? error.message : 'Queued. The next sync lists all your matches, then downloads them 30 at a time.';
    if (!error) { Drafts.clear(scope, ['backfill-code']); kickSync(); renderAccount(); }
  };
  $('#valve-sync').onclick = () => valveSync(uid);
  renderProgress(uid);
  renderBotAdmin();
  $('#submit-match').onclick = async () => {
    const v = $('#sub-val').value.trim();
    const kind = /^CSGO-/.test(v) ? 'sharecode' : 'faceit_match';
    const { error } = await SB.from('submissions').insert({ kind, value: v });
    $('#acct-msg').textContent = error ? (error.code === '23505' ? 'That match is already queued.' : error.message) : 'Queued.';
    if (!error) { Drafts.clear(scope, ['sub-val']); kickSync(); renderAccount(); }
  };
  $('#upload-demos').onclick = () => uploadDemos(uid, [...$('#demo-files').files]);
  $('#sync-folder').onclick = () => syncFolder(uid);
  $('#folder-files').onchange = () => uploadNew(uid, [...$('#folder-files').files]);
  if ($('#mine')) $('#mine').onclick = () => { $('#player').value = prof.steamid; load(); $('#account').hidden = true; };
  $('#sign-out').onclick = () => { Drafts.clear(scope); SB.auth.signOut(); };
}

// "Sync from Valve": checks Steam for new matches now and queues them for download
async function valveSync(uid) {
  const btn = $('#valve-sync'), msg = (t) => ($('#acct-msg').textContent = t);
  btn.disabled = true; btn.textContent = 'Checking Steam…';
  msg('Looking for new Valve matches…');
  try {
    const { data, error } = await SB.functions.invoke('valve-sync', { body: {} });
    if (error) throw new Error(/not found|404/i.test(error.message) ? 'Sync from Valve isn\'t deployed yet.' : error.message);
    if (data?.error && !data.found) throw new Error(data.error);
    const n = data.queued;
    let t = data.found ? `Found ${data.found} new match${data.found === 1 ? '' : 'es'}${n !== data.found ? ` (${n} new to the queue)` : ''}.` : 'No new matches since your last sync.';
    if (data.found) t += data.started ? ' Downloading now; they show up in a few minutes.' : ' They download on the next scheduled sync.';
    if (data.more) t += ' There are more; click again to keep going.';
    if (data.error) t += ` Stopped early: ${data.error}`;
    msg(t);
    if (data.found) renderProgress(uid);
  } catch (e) {
    msg(e.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Sync from Valve';
  }
}

// ---------- demo uploads: gzip in the browser, upload in parts under the 50 MB free-tier file limit ----------
const PART = 45 * 1024 * 1024;
async function uploadDemos(uid, files) {
  const msg = (t) => ($('#acct-msg').textContent = t);
  if (!files.length) { msg('Pick one or more .dem files first.'); return; }
  if (typeof CompressionStream === 'undefined') { msg('This browser can\'t compress files. Try Chrome, Edge or Firefox.'); return; }
  $('#upload-demos').disabled = true;
  let ok = 0;
  for (const [i, f] of files.entries()) {
    const label = `${i + 1}/${files.length} ${f.name}`;
    try {
      if (!/\.dem$/i.test(f.name)) throw new Error('not a .dem file');
      msg(`Compressing ${label}…`);
      const gz = await new Response(f.stream().pipeThrough(new CompressionStream('gzip'))).blob();
      const base = `${uid}/${Date.now()}-${safeName(f.name)}.gz`;
      const parts = Math.max(1, Math.ceil(gz.size / PART));
      for (let p = 0; p < parts; p++) {
        msg(`Uploading ${label} (${Math.round((gz.size / 1048576) * ((p + 1) / parts))} of ${Math.round(gz.size / 1048576)} MB)…`);
        const name = parts > 1 ? `${base}.part${p}` : base;
        const { error } = await SB.storage.from('demos').upload(name, gz.slice(p * PART, (p + 1) * PART), { contentType: 'application/gzip', upsert: false });
        if (error) throw new Error(/bucket/i.test(error.message) ? 'uploads need supabase/schema.sql re-run' : error.message);
      }
      const value = `${base}?parts=${parts}&mtime=${encodeURIComponent(new Date(f.lastModified).toISOString())}`;
      const { error } = await SB.from('submissions').insert({ kind: 'upload', value });
      if (error) throw new Error(/check constraint/i.test(error.message) ? 'uploads need supabase/schema.sql re-run' : error.message);
      ok++;
    } catch (e) {
      msg(`${label}: ${e.message}`);
      $('#upload-demos').disabled = false;
      if (ok) { kickSync(); renderProgress(uid); }
      return;
    }
  }
  $('#upload-demos').disabled = false;
  msg(`Uploaded ${ok} demo${ok === 1 ? '' : 's'}. They're parsed on the next sync.`);
  kickSync();
  renderAccount();
}

// ---------- "Sync replays folder": upload only demos that aren't uploaded yet ----------
const safeName = (n) => n.replace(/[^\w.-]+/g, '_');
const demoKey = (name, mtime) => `${safeName(name)}|${new Date(mtime).toISOString()}`;

// Remember the picked folder between visits (File System Access API, Chrome/Edge)
function idb(op, value) {
  return new Promise((resolve) => {
    const req = indexedDB.open('nadelab', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', op === 'get' ? 'readonly' : 'readwrite');
      const r = op === 'get' ? tx.objectStore('kv').get('replays') : tx.objectStore('kv').put(value, 'replays');
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror = () => resolve(null);
    };
  });
}

async function syncFolder(uid) {
  const msg = (t) => ($('#acct-msg').textContent = t);
  if (!window.showDirectoryPicker) { $('#folder-files').click(); return; } // Firefox/Safari: plain folder picker
  try {
    let dir = await idb('get');
    if (dir && (await dir.queryPermission({ mode: 'read' })) !== 'granted' && (await dir.requestPermission({ mode: 'read' })) !== 'granted') dir = null;
    if (!dir) { dir = await window.showDirectoryPicker({ id: 'cs2-replays', mode: 'read' }); await idb('put', dir); }
    msg(`Reading ${dir.name}…`);
    const files = [];
    for await (const entry of dir.values()) if (entry.kind === 'file' && /\.dem$/i.test(entry.name)) files.push(await entry.getFile());
    await uploadNew(uid, files);
  } catch (e) {
    if (e.name !== 'AbortError') msg(e.message);
  }
}

async function uploadNew(uid, files) {
  const msg = (t) => ($('#acct-msg').textContent = t);
  const dems = files.filter((f) => /\.dem$/i.test(f.name));
  if (!dems.length) { msg('No .dem files in that folder. CS2 keeps them in game\\csgo\\replays.'); return; }
  const done = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await SB.from('submissions').select('value,status').eq('kind', 'upload').range(from, from + 999);
    if (error) { msg(error.message); return; }
    for (const s of data) {
      if (s.status === 'error') continue; // failed ones get another try
      const [base, qs] = s.value.split('?');
      const name = base.split('/').pop().replace(/^\d+-/, '').replace(/\.gz$/, '');
      const mtime = new URLSearchParams(qs || '').get('mtime');
      if (mtime) done.add(`${name}|${mtime}`);
    }
    if (data.length < 1000) break;
  }
  const todo = dems.filter((f) => !done.has(demoKey(f.name, f.lastModified)));
  if (!todo.length) { msg(`All ${dems.length} demos in that folder are already uploaded.`); return; }
  msg(`${todo.length} new of ${dems.length} demos. Uploading…`);
  await uploadDemos(uid, todo);
}

// ---------- Steam bot (admins only; the steam-bot function decides who that is) ----------
async function renderBotAdmin(state) {
  const box = $('#bot-admin');
  if (!box) return;
  if (!state) {
    const { data, error } = await SB.functions.invoke('steam-bot', { body: {} });
    if (error || !data?.admin) { box.innerHTML = ''; return; }
    state = data;
  }
  const bot = state.bot;
  const until = bot?.expires ? new Date(bot.expires).toLocaleDateString() : null;
  box.innerHTML = `<details ${bot ? '' : 'open'}><summary>Steam bot (admin)</summary>
    <p class="muted">A spare Steam account with CS2 in its library downloads Premier replays. Don't use your main account: the bot would kick it out of games. The password is only used for this login and is never saved.</p>
    ${bot ? `<p>Bot: <b>${esc(bot.account || 'set')}</b>${until ? `, token good until ${esc(until)}` : ''}. <button id="bot-remove" class="ghost">Remove</button></p>` : '<p class="muted">No bot yet, so Premier matches stay pending.</p>'}
    <label>Steam username <input id="bot-user" autocomplete="off" /></label>
    <label>Password <input id="bot-pass" type="password" autocomplete="new-password" /></label>
    <label ${state.needsCode ? '' : 'hidden'} id="bot-code-row">${state.needsCode === 'email' ? 'Code Steam just emailed you' : 'Steam Guard code from the Steam app'}
      <input id="bot-code" autocomplete="one-time-code" /></label>
    <button id="bot-save">${bot ? 'Replace bot' : 'Set up bot'}</button>
    <small id="bot-msg" class="${state.error ? 'err' : 'muted'}">${esc(state.error || (state.saved ? 'Saved. The next sync downloads your queued Premier matches.' : ''))}</small>
  </details>`;
  if ($('#bot-remove')) $('#bot-remove').onclick = async () => {
    const { data } = await SB.functions.invoke('steam-bot', { body: { remove: true } });
    renderBotAdmin(data);
  };
  $('#bot-save').onclick = async () => {
    const username = $('#bot-user').value.trim(), password = $('#bot-pass').value, guardCode = $('#bot-code').value.trim();
    if (!username || !password) { $('#bot-msg').textContent = 'Enter the username and password.'; return; }
    $('#bot-save').disabled = true;
    $('#bot-msg').className = 'muted';
    $('#bot-msg').textContent = 'Logging in to Steam…';
    const { data, error } = await SB.functions.invoke('steam-bot', { body: { username, password, guardCode } });
    let res = data;
    if (error) { try { res = await error.context.json(); } catch { res = { admin: true, bot: state.bot, error: error.message }; } }
    if (res?.needsCode) {
      $('#bot-save').disabled = false;
      $('#bot-code-row').hidden = false;
      $('#bot-code-row').firstChild.textContent = res.needsCode === 'email' ? 'Code Steam just emailed you ' : 'Steam Guard code from the Steam app ';
      $('#bot-msg').textContent = res.needsCode === 'email' ? 'Steam emailed a code. Enter it and press the button again.' : 'Enter the code from the Steam app and press the button again.';
      $('#bot-code').focus();
      return;
    }
    renderBotAdmin({ ...res, bot: res?.bot ?? state.bot });
    if (res?.saved) kickSync();
  };
}

init().catch((e) => { $('#summary').textContent = e.message; });
