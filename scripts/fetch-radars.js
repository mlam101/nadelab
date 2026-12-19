#!/usr/bin/env node
/* Downloads radar images (and lower-level radars) for every map in config/maps.json
   from https://github.com/2mlml/cs2-radar-images into web/radars/. Skips files already there. */
const fs = require('fs');
const path = require('path');
const MAPS = require('../config/maps.json');
const BASE = 'https://raw.githubusercontent.com/2mlml/cs2-radar-images/master/';
const OUT = path.join(__dirname, '..', 'web', 'radars');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let got = 0, missing = [];
  for (const [id, cfg] of Object.entries(MAPS)) {
    if (id.startsWith('_')) continue;
    const files = [`${id}.png`, ...(cfg.lower_below_z != null ? [`${id}_lower.png`] : [])];
    for (const f of files) {
      const dest = path.join(OUT, f);
      if (fs.existsSync(dest) && !process.argv.includes('--force')) continue;
      const res = await fetch(BASE + f);
      if (!res.ok) { missing.push(`${f} (${res.status})`); continue; }
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      got++;
    }
  }
  console.log(`radars: downloaded ${got}${missing.length ? `, missing: ${missing.join(', ')}` : ''}`);
  if (missing.length) process.exitCode = 1;
})();
