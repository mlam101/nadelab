/* nadelab landing page: map tiles with live counts, auth-aware buttons */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CFG = window.NADELAB_CONFIG || {};
const SB = CFG.supabaseUrl && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;

async function maps() {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };
  let list = await get('data/maps.json').catch(() => get('/api/maps'));
  if (SB) {
    const { data } = await SB.from('map_counts').select('*');
    const c = Object.fromEntries((data || []).map((r) => [r.map, r]));
    list = list.map((m) => ({ ...m, matches: c[m.id]?.matches || 0, nades: c[m.id]?.nades || 0 }));
  }
  return list;
}

(async () => {
  if (SB) {
    const { data: { session } } = await SB.auth.getSession();
    if (session) {
      $('#auth-link').textContent = 'My account'; $('#auth-link').href = 'map.html?account';
      $('#cta-account').textContent = 'Link your matches'; $('#cta-account').href = 'map.html?account';
    }
  } else {
    $('#auth-link').hidden = true; $('#cta-account').hidden = true;
  }
  const list = await maps().catch(() => []);
  const nades = list.reduce((a, m) => a + (m.nades || 0), 0), matches = list.reduce((a, m) => a + (m.matches || 0), 0);
  if (nades) $('#stats').textContent = `${nades.toLocaleString()} grenades from ${matches.toLocaleString()} matches so far.`;
  $('#map-grid').innerHTML = list.map((m) => `
    <a class="map-tile" href="map.html#${esc(m.id)}">
      ${m.hasRadar ? `<img src="radars/${esc(m.id)}.png" alt="" loading="lazy" />` : '<div class="no-radar"></div>'}
      <span><b>${esc(m.name)}</b><small>${m.nades ? `${m.nades.toLocaleString()} nades` : 'No data yet'}</small></span>
    </a>`).join('');
})();
