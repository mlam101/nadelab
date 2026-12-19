'use strict';
/**
 * Flat-file store: one JSON file per parsed match in data/matches/.
 * Simple and diffable; swap for SQLite once the dataset grows past ~10k matches.
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.NADELAB_DATA || path.join(__dirname, '..', '..', 'data');
const MATCH_DIR = path.join(DATA_DIR, 'matches');

function ensure() { fs.mkdirSync(MATCH_DIR, { recursive: true }); }
const fileFor = (id) => path.join(MATCH_DIR, `${String(id).replace(/[^\w.-]/g, '_')}.json`);

function hasMatch(id) { return fs.existsSync(fileFor(id)); }

function saveMatch(match) {
  ensure();
  fs.writeFileSync(fileFor(match.matchId), JSON.stringify(match));
}

let cache = null;
function loadAll({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  ensure();
  const matches = [];
  for (const f of fs.readdirSync(MATCH_DIR)) {
    if (!f.endsWith('.json')) continue;
    try { matches.push(JSON.parse(fs.readFileSync(path.join(MATCH_DIR, f), 'utf8'))); } catch (_) { /* skip corrupt */ }
  }
  cache = matches;
  return matches;
}

function allNades(filter = {}) {
  const out = [];
  for (const m of loadAll()) {
    if (filter.map && m.map !== filter.map) continue;
    if (filter.source && m.source !== filter.source) continue;
    for (const n of m.nades) {
      if (filter.type && n.type !== filter.type) continue;
      if (filter.side && n.side !== filter.side) continue;
      if (filter.player && n.steamid !== filter.player) continue;
      out.push({ ...n, source: n.source ?? m.source, playedAt: m.playedAt || m.parsedAt });
    }
  }
  return out;
}

function invalidate() { cache = null; }

module.exports = { saveMatch, hasMatch, loadAll, allNades, invalidate, DATA_DIR };
