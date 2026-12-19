#!/usr/bin/env node
/* Writes a synthetic de_dust2 match so you can try the viewer before importing real demos.
   Delete data/matches/sample-*.json to remove it. */
const store = require('../src/store/store');
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const jitter = (v, s) => v + (rnd() - 0.5) * 2 * s;

// [type, from{x,y}, land{x,y}, side, quality 0..1]
const SPOTS = [
  ['flash', { x: 380, y: 520 }, { x: 1250, y: 1300 }, 'T', 0.8],   // long A pop
  ['flash', { x: -1650, y: 1250 }, { x: -1500, y: 2300 }, 'T', 0.6], // B tunnels exit
  ['flash', { x: -500, y: 900 }, { x: -450, y: 1900 }, 'T', 0.2],  // mid doors (often team-flashes)
  ['flash', { x: 300, y: 2400 }, { x: 600, y: 1200 }, 'CT', 0.5],  // CT long retake
  ['smoke', { x: -300, y: -700 }, { x: -280, y: 1450 }, 'T', 1],   // xbox
  ['smoke', { x: 1100, y: 600 }, { x: 250, y: 2300 }, 'T', 1],     // CT cross
  ['smoke', { x: -1900, y: 1300 }, { x: -1200, y: 2600 }, 'T', 1], // B door
  ['he', { x: -1700, y: 1100 }, { x: -1500, y: 2650 }, 'T', 0.7],  // B site HE
  ['he', { x: 500, y: 2200 }, { x: 1300, y: 900 }, 'CT', 0.3],     // long corner HE
  ['molotov', { x: 1200, y: 2300 }, { x: 1250, y: 1000 }, 'CT', 0.6], // long corner molly
  ['molotov', { x: -1600, y: 1200 }, { x: -1900, y: 2650 }, 'T', 0.4], // B back plat
];
const players = ['76561190000000001', '76561190000000002', '76561190000000003', '76561190000000004', '76561190000000005'];
const names = ['mike', 'evan', 'nova', 'kruz', 'tobi'];

function stats(type, q) {
  if (type === 'flash') {
    const e = Math.max(0, Math.round(jitter(q * 2.4, 1.2)));
    const tm = rnd() < (1 - q) * 0.5 ? 1 : 0;
    return { enemiesFlashed: e, teammatesFlashed: tm, enemyBlindSeconds: +(e * jitter(2.2, 0.8)).toFixed(2), teamBlindSeconds: tm * 1.5, selfFlashed: false, flashKills: rnd() < q * 0.4 ? 1 : 0, flashAssists: 0 };
  }
  if (type === 'he' || type === 'molotov') { const d = Math.max(0, Math.round(jitter(q * 60, 30))); return { damage: d, teamDamage: 0, enemiesHit: d ? 1 + (rnd() < 0.3 ? 1 : 0) : 0 }; }
  return { landed: true };
}

for (let m = 0; m < 6; m++) {
  const nades = [];
  for (let round = 1; round <= 22; round++) for (const [type, from, land, side, q] of SPOTS) {
    if (rnd() < 0.45) continue;
    const p = Math.floor(rnd() * 5);
    const f = { x: jitter(from.x, 40), y: jitter(from.y, 40), z: 0 }, l = { x: jitter(land.x, 70), y: jitter(land.y, 70), z: 0 };
    nades.push({ type, steamid: players[p], name: names[p], team: side === 'T' ? 2 : 3, side, round, secondsIntoRound: Math.round(jitter(30, 25)), throwFrom: f, land: l, path: [[f.x, f.y, 0], [l.x, l.y, 0]], map: 'de_dust2', matchId: `sample-${m}`, source: 'local', stats: stats(type, q) });
  }
  store.saveMatch({ matchId: `sample-${m}`, source: 'local', map: 'de_dust2', rounds: 22, parsedAt: new Date().toISOString(), playedAt: new Date(Date.UTC(2026, 10, 1 + m * 6)).toISOString(), nades, synthetic: true });
}
console.log('Wrote 6 synthetic de_dust2 matches. Run: npm run serve');
