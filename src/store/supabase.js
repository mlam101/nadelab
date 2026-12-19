'use strict';
/**
 * Supabase store for the worker (service role key; bypasses RLS).
 * Talks to PostgREST directly so the Node side needs no extra dependency.
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 */
const URL_ = () => process.env.SUPABASE_URL.replace(/\/$/, '');
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;

async function rest(path, { method = 'GET', body, prefer, headers = {} } = {}) {
  const res = await fetch(`${URL_()}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: KEY(), Authorization: `Bearer ${KEY()}`, 'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}), ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Supabase ${method} ${path.split('?')[0]} ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const enabled = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

async function hasMatch(id) {
  const rows = await rest(`matches?select=id&id=eq.${encodeURIComponent(id)}`);
  return rows.length > 0;
}

function toRow(n, match) {
  return {
    match_id: match.matchId, map: match.map, type: n.type, source: match.source, side: n.side,
    steamid: n.steamid, name: n.name, round: n.round, t: n.secondsIntoRound,
    from_x: n.throwFrom?.x, from_y: n.throwFrom?.y, from_z: n.throwFrom?.z,
    land_x: n.land?.x, land_y: n.land?.y, land_z: n.land?.z,
    path: (n.path || []).map((p) => p.map((v) => Math.round(v))), stats: n.stats,
    played_at: match.playedAt || match.parsedAt,
  };
}

async function saveMatch(match, submittedBy = null) {
  await rest('matches?on_conflict=id', {
    method: 'POST', prefer: 'resolution=merge-duplicates',
    body: [{ id: match.matchId, source: match.source, map: match.map, rounds: match.rounds, parsed_at: match.parsedAt, played_at: match.playedAt || match.parsedAt, submitted_by: submittedBy }],
  });
  await rest(`nades?match_id=eq.${encodeURIComponent(match.matchId)}`, { method: 'DELETE' });
  const rows = match.nades.map((n) => toRow(n, match));
  for (let i = 0; i < rows.length; i += 500) await rest('nades', { method: 'POST', body: rows.slice(i, i + 500) });
}

const profiles = () => rest('profiles?select=*&track=eq.true');
const updateProfile = (userId, patch) => rest(`profiles?user_id=eq.${userId}`, { method: 'PATCH', body: patch });
const setProfileSteamId = (userId, steamid) => updateProfile(userId, { steamid });
const pendingSubmissions = (limit = 50) => rest(`submissions?select=*&status=eq.pending&order=created_at.asc&limit=${limit}`);
/** Queue share codes for a user; codes already queued are left alone. */
const queueShareCodes = (userId, codes) => codes.length && rest('submissions?on_conflict=kind,value', {
  method: 'POST', prefer: 'resolution=ignore-duplicates',
  body: codes.map((value) => ({ user_id: userId, kind: 'sharecode', value, source: 'auto' })),
});
const finishSubmission = (id, patch) => rest(`submissions?id=eq.${id}`, { method: 'PATCH', body: patch });

/** Uploaded demo parts in the private "demos" bucket. */
async function storage(path, method = 'GET', body) {
  const res = await fetch(`${URL_()}/storage/v1/object/${path}`, {
    method, headers: { apikey: KEY(), Authorization: `Bearer ${KEY()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Storage ${method} ${path.split('/')[0]} ${res.status}: ${await res.text()}`);
  return method === 'GET' ? Buffer.from(await res.arrayBuffer()) : null;
}
const downloadUpload = (name) => storage(`demos/${name}`);
const deleteUploads = (names) => storage('demos', 'DELETE', { prefixes: names });

/** Private bot settings (table bot_secrets; only the service role can read it). */
async function getBotSecret(name) {
  try {
    const rows = await rest(`bot_secrets?select=value,meta&name=eq.${encodeURIComponent(name)}`);
    return rows[0] || null;
  } catch (e) {
    if (/bot_secrets/.test(e.message) && /404|42P01|PGRST205/.test(e.message)) return null; // schema not re-run yet
    throw e;
  }
}

async function setBotSecret(name, value, meta = {}) {
  await rest('bot_secrets?on_conflict=name', {
    method: 'POST', prefer: 'resolution=merge-duplicates',
    body: [{ name, value, meta, updated_at: new Date().toISOString() }],
  });
}

module.exports = { downloadUpload, deleteUploads, getBotSecret, setBotSecret, enabled, hasMatch, saveMatch, profiles, updateProfile, setProfileSteamId, pendingSubmissions, queueShareCodes, finishSubmission, toRow };
