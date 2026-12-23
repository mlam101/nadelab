/* nadelab account page: linked accounts, Valve sync, demo uploads, Steam bot (admins) */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CFG = window.NADELAB_CONFIG || {};
const SB = CFG.supabaseUrl && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;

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
  if (counts.pending) progressTimer = setTimeout(() => renderProgress(uid), 30000);
}

const STEAM_CODES_URL = 'https://help.steampowered.com/en/wizard/HelpWithGameIssue/?appid=730&issueid=128';
const STEAM_ACCOUNT_URL = 'https://store.steampowered.com/account/';

async function renderAccount() {
  const { data: { session } } = await SB.auth.getSession();
  const body = $('#account-body');
  if (!session) { location.replace('signin.html'); return; }
  const uid = session.user.id;
  const { data: prof } = await SB.from('profiles').select('*').eq('user_id', uid).maybeSingle();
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
  $('#sign-out').onclick = async () => { Drafts.clear(scope); await SB.auth.signOut(); location.href = './'; };
}

// When and where the newest Valve match we pulled for this player was, e.g. "Dust II match (Dec 22, 12:15 PM)"
async function lastValveMatch(uid) {
  const { data: subs } = await SB.from('submissions').select('match_id').eq('user_id', uid).eq('kind', 'sharecode').not('match_id', 'is', null).limit(200);
  const ids = (subs || []).map((x) => x.match_id);
  if (!ids.length) return null;
  const { data } = await SB.from('matches').select('map,played_at').in('id', ids).order('played_at', { ascending: false }).limit(1);
  const m = data?.[0];
  if (!m?.played_at) return null;
  const when = new Date(m.played_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `${m.map.replace(/^de_/, '').replace(/^./, (c) => c.toUpperCase())} match (${when})`;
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
    let t;
    if (data.found) t = `Found ${data.found} new match${data.found === 1 ? '' : 'es'}${n !== data.found ? ` (${n} new to the queue)` : ''}.`;
    else {
      const last = await lastValveMatch(uid);
      t = `Steam lists no Premier or Competitive matches after ${last ? `your ${last}` : 'the last share code we have'}.`;
      t += data.steam === 202 ? ' Steam says the next one isn\'t published yet; try again in a bit.' : ' Steam\'s match history only covers Premier, Competitive and Wingman (not FACEIT, Casual or Deathmatch). If you played one of those after that, paste its share code under Add match.';
    }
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


if (!SB) { $('#account-body').innerHTML = '<p class="muted">Accounts need the hosted site (Supabase isn\'t configured here).</p>'; }
else {
  SB.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') location.replace('signin.html'); });
  renderAccount();
}
