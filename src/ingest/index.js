'use strict';
const path = require('path');
const crypto = require('crypto');
const { extractDemo } = require('../parse/extract');
const demofile = require('./demofile');
const faceit = require('./faceit');
const history = require('./valve/history');
const { decodeShareCode } = require('./valve/sharecode');

// Where parsed matches go: the flat-file store by default, Supabase in the worker.
let target = require('../store/store');
function useStore(s) { target = s; }

async function ingestBuffer(buf, meta) {
  const res = extractDemo(buf, meta);
  const match = {
    matchId: meta.matchId, source: meta.source, map: res.map, rounds: res.rounds,
    parsedAt: new Date().toISOString(), playedAt: meta.playedAt || null, nades: res.nades,
  };
  await target.saveMatch(match, meta.submittedBy || null);
  if (target.invalidate) target.invalidate();
  return match;
}

async function importLocal(dir, log = console.log) {
  for (const f of demofile.listDemos(dir)) {
    const buf = demofile.readLocal(f);
    const id = `local-${crypto.createHash('sha1').update(buf.subarray(0, 1 << 20)).digest('hex').slice(0, 16)}`;
    if (await target.hasMatch(id)) { log(`skip ${path.basename(f)} (already imported)`); continue; }
    const m = await ingestBuffer(buf, { matchId: id, source: 'local', playedAt: require('fs').statSync(f).mtime.toISOString() });
    log(`✓ ${path.basename(f)} → ${m.map}, ${m.nades.length} nades over ${m.rounds} rounds`);
  }
}

/** One demo a player uploaded from the site (gzipped, maybe split in parts). */
async function importUploaded(buf, { name, playedAt, submittedBy, log = console.log } = {}) {
  const dem = demofile.decompress(buf, '.gz');
  if (dem.subarray(0, 7).toString() !== 'PBDEMS2') throw new Error('Not a CS2 demo (.dem) file');
  const matchId = `local-${crypto.createHash('sha1').update(dem.subarray(0, 1 << 20)).digest('hex').slice(0, 16)}`;
  if (await target.hasMatch(matchId)) { log(`skip ${name} (already imported)`); return { matchId, skipped: true }; }
  const m = await ingestBuffer(dem, { matchId, source: 'local', playedAt, submittedBy });
  log(`✓ upload ${name} → ${m.map}, ${m.nades.length} nades`);
  return { matchId, map: m.map, nades: m.nades.length };
}

function faceitKeys() {
  const key = process.env.FACEIT_API_KEY;
  if (!key) throw new Error('Set FACEIT_API_KEY');
  return { key, dlKey: process.env.FACEIT_DOWNLOADS_KEY || key };
}

/** One FACEIT match by id. Returns the saved match, or null when skipped. */
async function importFaceitMatch(id, { submittedBy, log = console.log } = {}) {
  const { key, dlKey } = faceitKeys();
  const matchId = `faceit-${id}`;
  if (await target.hasMatch(matchId)) { log(`skip ${id}`); return null; }
  const d = await faceit.matchDetails(id, key);
  if (!d.demoUrls.length) throw new Error('FACEIT has no demo for this match (yet)');
  const signed = await faceit.signedDemoUrl(d.demoUrls[0], dlKey);
  const buf = demofile.decompress(await demofile.download(signed), d.demoUrls[0]);
  const playedAt = d.finishedAt ? new Date(d.finishedAt * 1000).toISOString() : null;
  const m = await ingestBuffer(buf, { matchId, source: 'faceit', submittedBy, playedAt });
  log(`✓ FACEIT ${id} → ${m.map}, ${m.nades.length} nades`);
  return m;
}

async function importFaceit(nickname, { limit = 20, submittedBy, log = console.log } = {}) {
  const { key } = faceitKeys();
  for (const id of await faceit.recentMatches(nickname, { key, limit })) {
    try { await importFaceitMatch(id, { submittedBy, log }); } catch (e) { log(`✗ FACEIT ${id}: ${e.message}`); }
  }
}

/** Share codes → GC replay URLs → parse. Needs a Steam bot login (see valve/gc.js). */
async function importShareCodes(codes, { submittedBy, log = console.log } = {}) {
  const results = [];
  const todo = [];
  for (const code of codes) {
    const matchId = `valve-${decodeShareCode(code).matchId}`;
    if (await target.hasMatch(matchId)) { results.push({ code, matchId, skipped: true }); continue; }
    todo.push(code);
  }
  if (!todo.length) return results;
  const { replayUrls } = require('./valve/gc');
  for (const r of await replayUrls(todo)) {
    const matchId = `valve-${r.matchId}`;
    if (!r.url) { results.push({ code: r.shareCode, matchId, error: r.error || 'Replay expired or unavailable' }); continue; }
    try {
      const buf = demofile.decompress(await demofile.download(r.url), r.url);
      const playedAt = r.matchtime ? new Date(r.matchtime * 1000).toISOString() : null;
      const m = await ingestBuffer(buf, { matchId, source: 'valve', submittedBy, playedAt });
      log(`✓ MM ${r.shareCode} → ${m.map}, ${m.nades.length} nades`);
      results.push({ code: r.shareCode, matchId });
    } catch (e) {
      results.push({ code: r.shareCode, matchId, error: e.message });
    }
  }
  return results;
}

async function importValve({ limit = 20, log = console.log } = {}) {
  const opts = {
    key: process.env.STEAM_API_KEY, steamid: process.env.STEAM_ID64,
    authCode: process.env.STEAM_AUTH_CODE, knownCode: process.env.STEAM_KNOWN_SHARECODE,
  };
  for (const [k, v] of Object.entries(opts)) if (!v) throw new Error(`Missing ${k} in .env (see .env.example)`);
  const codes = await history.walkShareCodes(opts, limit);
  log(`found ${codes.length} new share codes`);
  if (!codes.length) return;
  for (const r of await importShareCodes(codes, { log })) if (r.error) log(`✗ ${r.code}: ${r.error}`);
  log(`Tip: set STEAM_KNOWN_SHARECODE=${codes[codes.length - 1]} so next run starts from here.`);
}

module.exports = { useStore, ingestBuffer, importLocal, importUploaded, importFaceit, importFaceitMatch, importShareCodes, importValve };
