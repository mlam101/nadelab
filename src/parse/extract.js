'use strict';
/**
 * Turns one CS2 demo into a list of grenade records with their outcome:
 * where it was thrown from, where it landed, and what it did
 * (enemies/teammates flashed, blind time, damage, follow-up kills).
 *
 * Uses @laihoe/demoparser2. Output field names from the parser are normalized
 * defensively because they have shifted between parser versions; run
 * `nadelab inspect <demo>` to see the raw columns your version emits.
 */
let _parser;
const parserLib = () => (_parser ||= require('@laihoe/demoparser2')); // lazy: tests run without the native binary
const { linkOutcomes } = require('./link');

const TICKRATE = 64;

const TYPE_FROM_NAME = [
  [/flash/i, 'flash'],
  [/smoke/i, 'smoke'],
  [/(he|high.?explosive)/i, 'he'],
  [/(molotov|incendiary|incgrenade|inferno|fire)/i, 'molotov'],
  [/decoy/i, 'decoy'],
];

function grenadeType(name) {
  if (!name) return null;
  const s = String(name);
  for (const [re, t] of TYPE_FROM_NAME) if (re.test(s)) return t;
  return null;
}

const pick = (row, ...keys) => {
  for (const k of keys) if (row[k] !== undefined && row[k] !== null) return row[k];
  return undefined;
};
const sid = (v) => (v === undefined || v === null ? null : String(v));

/** Group per-tick projectile rows into one trajectory per thrown grenade. */
function buildTrajectories(rows) {
  const byEnt = new Map();
  for (const r of rows) {
    const ent = pick(r, 'grenade_entity_id', 'entity_id', 'entityid');
    const type = grenadeType(pick(r, 'grenade_type', 'type', 'name_grenade'));
    const x = pick(r, 'x', 'X'), y = pick(r, 'y', 'Y'), z = pick(r, 'z', 'Z');
    if (ent === undefined || !type || x === undefined || x === null || Number.isNaN(x)) continue;
    const key = `${ent}`;
    if (!byEnt.has(key)) byEnt.set(key, []);
    byEnt.get(key).push({
      tick: pick(r, 'tick'), x, y, z, type,
      steamid: sid(pick(r, 'thrower_steamid', 'steamid')),
      name: pick(r, 'thrower_name', 'name'),
      ent,
    });
  }
  const out = [];
  for (const pts of byEnt.values()) {
    pts.sort((a, b) => a.tick - b.tick);
    // entity ids get reused; split when the trajectory jumps in time
    let cur = [];
    for (const p of pts) {
      if (cur.length && p.tick - cur[cur.length - 1].tick > TICKRATE) { out.push(cur); cur = []; }
      cur.push(p);
    }
    if (cur.length) out.push(cur);
  }
  return out
    .filter((t) => t.length >= 2)
    .map((t) => {
      const first = t[0], last = t[t.length - 1];
      return {
        entityId: first.ent,
        type: first.type,
        steamid: first.steamid,
        name: first.name,
        throwTick: first.tick,
        landTick: last.tick,
        projStart: { x: first.x, y: first.y, z: first.z },
        land: { x: last.x, y: last.y, z: last.z },
        path: downsample(t, 24).map((p) => [round1(p.x), round1(p.y), round1(p.z)]),
      };
    });
}

function downsample(arr, n) {
  if (arr.length <= n) return arr;
  const step = (arr.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => arr[Math.round(i * step)]);
}
const round1 = (v) => Math.round(v * 10) / 10;

function safeEvents(demo, names, playerExtra) {
  try {
    return parserLib().parseEvents(demo, names, playerExtra) || [];
  } catch (e) {
    // fall back one by one so a missing event name doesn't kill the parse
    const all = [];
    for (const n of names) {
      try { all.push(...(parserLib().parseEvent(demo, n, playerExtra) || []).map((r) => ({ event_name: n, ...r }))); } catch (_) { /* event absent */ }
    }
    return all;
  }
}

/**
 * @param {string|Buffer} demo path or buffer of an uncompressed .dem
 * @param {{matchId?:string, source?:string}} meta
 */
function extractDemo(demo, meta = {}) {
  const header = parserLib().parseHeader(demo) || {};
  const map = header.map_name || header.mapName || 'unknown';

  const events = safeEvents(demo, [
    'weapon_fire', 'round_freeze_end', 'round_end',
    'flashbang_detonate', 'hegrenade_detonate', 'smokegrenade_detonate',
    'inferno_startburn', 'inferno_expire', 'decoy_started',
    'player_blind', 'player_hurt', 'player_death',
  ], ['X', 'Y', 'Z', 'pitch', 'yaw', 'team_num']);

  const ev = {};
  for (const e of events) (ev[e.event_name] ||= []).push(e);
  for (const k of Object.keys(ev)) ev[k].sort((a, b) => a.tick - b.tick);

  const roundStarts = (ev.round_freeze_end || []).map((e) => e.tick);
  const roundOf = (tick) => {
    let r = 0;
    for (const t of roundStarts) { if (t <= tick) r++; else break; }
    return r; // 0 = warmup / before first freeze end
  };

  const projectileRows = parserLib().parseGrenades(demo) || [];
  const trajectories = buildTrajectories(projectileRows).filter((t) => t.type !== 'decoy');

  // throw origin = the thrower's eye position at the matching weapon_fire
  const fires = (ev.weapon_fire || []).filter((f) => grenadeType(f.weapon));
  for (const t of trajectories) {
    let best = null;
    for (const f of fires) {
      if (sid(f.user_steamid) !== t.steamid || grenadeType(f.weapon) !== t.type) continue;
      const dt = t.throwTick - f.tick;
      if (dt < -4 || dt > 32) continue;
      if (!best || Math.abs(dt) < Math.abs(t.throwTick - best.tick)) best = f;
    }
    t.throwFrom = best
      ? { x: best.user_X, y: best.user_Y, z: best.user_Z, pitch: best.user_pitch, yaw: best.user_yaw }
      : { ...t.projStart };
    t.team = best ? best.user_team_num : null; // 2 = T, 3 = CT
  }

  const nades = linkOutcomes(trajectories, ev, TICKRATE)
    .map((n) => {
      const round = roundOf(n.throwTick);
      const roundStart = roundStarts[round - 1];
      return {
        ...n,
        map,
        matchId: meta.matchId || null,
        source: meta.source || 'local',
        round,
        secondsIntoRound: roundStart !== undefined ? round1((n.throwTick - roundStart) / TICKRATE) : null,
        side: n.team === 2 ? 'T' : n.team === 3 ? 'CT' : null,
      };
    })
    .filter((n) => n.round > 0);

  return { map, header, rounds: roundStarts.length, nades };
}

module.exports = { extractDemo, buildTrajectories, grenadeType, TICKRATE };
