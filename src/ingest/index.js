'use strict';
const path = require('path');
const crypto = require('crypto');
const { extractDemo } = require('../parse/extract');
const store = require('../store/store');
const demofile = require('./demofile');
const faceit = require('./faceit');
const history = require('./valve/history');

function ingestBuffer(buf, meta) {
  const res = extractDemo(buf, meta);
  const match = {
    matchId: meta.matchId,
    source: meta.source,
    map: res.map,
    rounds: res.rounds,
    parsedAt: new Date().toISOString(),
    nades: res.nades,
  };
  store.saveMatch(match);
  store.invalidate();
  return match;
}

async function importLocal(target, log = console.log) {
  const files = demofile.listDemos(target);
  for (const f of files) {
    const buf = demofile.readLocal(f);
    const id = `local-${crypto.createHash('sha1').update(buf.subarray(0, 1 << 20)).digest('hex').slice(0, 16)}`;
    if (store.hasMatch(id)) { log(`skip ${path.basename(f)} (already imported)`); continue; }
    const m = ingestBuffer(buf, { matchId: id, source: 'local' });
    log(`✓ ${path.basename(f)} → ${m.map}, ${m.nades.length} nades over ${m.rounds} rounds`);
  }
}

async function importFaceit(nickname, { limit = 20, log = console.log } = {}) {
  const key = process.env.FACEIT_API_KEY;
  const dlKey = process.env.FACEIT_DOWNLOADS_KEY || key;
  if (!key) throw new Error('Set FACEIT_API_KEY in .env');
  const ids = await faceit.recentMatches(nickname, { key, limit });
  for (const id of ids) {
    const matchId = `faceit-${id}`;
    if (store.hasMatch(matchId)) { log(`skip ${id}`); continue; }
    try {
      const d = await faceit.matchDetails(id, key);
      if (!d.demoUrls.length) { log(`no demo for ${id}`); continue; }
      const signed = await faceit.signedDemoUrl(d.demoUrls[0], dlKey);
      const buf = demofile.decompress(await demofile.download(signed), d.demoUrls[0]);
      const m = ingestBuffer(buf, { matchId, source: 'faceit' });
      log(`✓ FACEIT ${id} → ${m.map}, ${m.nades.length} nades`);
    } catch (e) {
      log(`✗ FACEIT ${id}: ${e.message}`);
    }
  }
}

async function importValve({ limit = 20, log = console.log } = {}) {
  const opts = {
    key: process.env.STEAM_API_KEY,
    steamid: process.env.STEAM_ID64,
    authCode: process.env.STEAM_AUTH_CODE,
    knownCode: process.env.STEAM_KNOWN_SHARECODE,
  };
  for (const [k, v] of Object.entries(opts)) if (!v) throw new Error(`Missing ${k} in .env (see .env.example)`);
  const codes = await history.walkShareCodes(opts, limit);
  log(`found ${codes.length} new share codes`);
  if (!codes.length) return;
  const { replayUrls } = require('./valve/gc');
  for (const r of await replayUrls(codes)) {
    const matchId = `valve-${r.matchId}`;
    if (store.hasMatch(matchId)) { log(`skip ${r.shareCode}`); continue; }
    if (!r.url) { log(`✗ ${r.shareCode}: ${r.error || 'replay expired or unavailable'}`); continue; }
    try {
      const buf = demofile.decompress(await demofile.download(r.url), r.url);
      const m = ingestBuffer(buf, { matchId, source: 'valve' });
      log(`✓ MM ${r.shareCode} → ${m.map}, ${m.nades.length} nades`);
    } catch (e) {
      log(`✗ ${r.shareCode}: ${e.message}`);
    }
  }
  log(`Tip: set STEAM_KNOWN_SHARECODE=${codes[codes.length - 1]} so next run starts from here.`);
}

module.exports = { importLocal, importFaceit, importValve, ingestBuffer };
