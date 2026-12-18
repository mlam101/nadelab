#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');

// tiny .env loader so there are no extra deps
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};

const HELP = `nadelab — CS2 utility tracker

  nadelab import <demo-or-folder>      parse local .dem / .dem.gz / .dem.zst / .dem.bz2
  nadelab faceit <nickname> [--limit 20]  pull recent FACEIT matches
  nadelab valve [--limit 20]            pull Premier/MM matches via share codes
  nadelab serve [--port 5173]           open the map viewer
  nadelab inspect <demo>                print raw parser columns (debugging)
  nadelab stats [--map de_dust2]        quick text summary
`;

(async () => {
  const ingest = () => require('./ingest');
  switch (cmd) {
    case 'import':
      if (!args[1]) throw new Error('Usage: nadelab import <demo-or-folder>');
      await ingest().importLocal(args[1]);
      break;
    case 'faceit':
      if (!args[1]) throw new Error('Usage: nadelab faceit <nickname>');
      await ingest().importFaceit(args[1], { limit: Number(flag('limit', 20)) });
      break;
    case 'valve':
      await ingest().importValve({ limit: Number(flag('limit', 20)) });
      break;
    case 'serve': {
      const port = Number(flag('port', process.env.PORT || 5173));
      require('./server').createServer().listen(port, () => console.log(`nadelab viewer → http://localhost:${port}`));
      break;
    }
    case 'inspect': {
      const parser = require('@laihoe/demoparser2');
      const buf = require('./ingest/demofile').readLocal(args[1]);
      console.log('header:', parser.parseHeader(buf));
      const g = parser.parseGrenades(buf) || [];
      console.log(`parseGrenades rows: ${g.length}; columns:`, Object.keys(g[0] || {}));
      for (const e of ['player_blind', 'flashbang_detonate', 'player_hurt']) {
        const rows = parser.parseEvent(buf, e, ['team_num']) || [];
        console.log(`${e}: ${rows.length} rows; columns:`, Object.keys(rows[0] || {}));
      }
      break;
    }
    case 'stats': {
      const store = require('./store/store');
      const nades = store.allNades({ map: flag('map') });
      const by = {};
      for (const n of nades) (by[`${n.map} ${n.type}`] ||= []).push(n);
      for (const [k, list] of Object.entries(by).sort()) console.log(`${k.padEnd(22)} ${String(list.length).padStart(6)}`);
      break;
    }
    default:
      console.log(HELP);
  }
})().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
