'use strict';
/**
 * FACEIT ingestion.
 *  - Data API v4 (FACEIT_API_KEY, server-side key from developers.faceit.com):
 *    nickname → player id → match history → match details (demo_url).
 *  - Downloads API (FACEIT_DOWNLOADS_KEY, needs approved access on the developer
 *    portal): exchanges the demo resource URL for a signed download URL.
 */
const DATA = 'https://open.faceit.com/data/v4';
const DOWNLOADS = 'https://open.faceit.com/download/v2/demos/download-url';

async function api(pathname, key) {
  const res = await fetch(`${DATA}${pathname}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`FACEIT ${res.status} on ${pathname}: ${await res.text()}`);
  return res.json();
}

async function playerId(nickname, key) {
  const p = await api(`/players?nickname=${encodeURIComponent(nickname)}&game=cs2`, key);
  return p.player_id;
}

async function recentMatches(nickname, { key, limit = 20 } = {}) {
  const id = await playerId(nickname, key);
  const hist = await api(`/players/${id}/history?game=cs2&offset=0&limit=${Math.min(limit, 100)}`, key);
  return (hist.items || []).map((m) => m.match_id);
}

async function matchDetails(matchId, key) {
  const m = await api(`/matches/${matchId}`, key);
  return {
    matchId,
    map: m.voting?.map?.pick?.[0] || null,
    demoUrls: m.demo_url || [],
    finishedAt: m.finished_at || null,
  };
}

async function signedDemoUrl(resourceUrl, key) {
  const res = await fetch(DOWNLOADS, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ resource_url: resourceUrl }),
  });
  if (!res.ok) throw new Error(`FACEIT downloads ${res.status}: ${await res.text()}`);
  const body = await res.json();
  return body.payload?.download_url || body.download_url;
}

module.exports = { recentMatches, matchDetails, signedDemoUrl };
