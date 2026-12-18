'use strict';
/**
 * Anti-strat (early): what a given team or set of players tends to throw,
 * by side and by round phase, built on the same utility clusters.
 * See ROADMAP in the README for where this is headed.
 */
const { clusterNades } = require('../analysis/cluster');

const PHASES = [
  ['opening', 0, 25],   // default / early info util
  ['mid', 25, 60],
  ['execute', 60, 200], // late-round takes and retakes
];
const phaseOf = (s) => (PHASES.find(([, a, b]) => s >= a && s < b) || ['unknown'])[0];

/**
 * @param {object[]} nades nades from store.allNades({ map })
 * @param {string[]} steamids the opponent roster
 */
function tendencies(nades, steamids, { side } = {}) {
  const roster = new Set(steamids.map(String));
  const theirs = nades.filter((n) => roster.has(n.steamid) && (!side || n.side === side));
  const rounds = new Set(theirs.map((n) => `${n.matchId}:${n.round}`)).size || 1;
  const byType = {};
  for (const type of ['smoke', 'flash', 'molotov', 'he']) {
    const list = theirs.filter((n) => n.type === type);
    byType[type] = clusterNades(list, type, { minPts: 2 }).map((c) => {
      const phases = {};
      for (const m of c.members) phases[phaseOf(m.secondsIntoRound ?? -1)] = (phases[phaseOf(m.secondsIntoRound ?? -1)] || 0) + 1;
      return {
        id: c.id,
        land: c.land,
        perRound: Math.round((c.members.length / rounds) * 100) / 100,
        throwers: [...new Set(c.members.map((m) => m.name || m.steamid))],
        avgTime: Math.round(c.members.reduce((a, m) => a + (m.secondsIntoRound || 0), 0) / c.members.length),
        phases,
      };
    }).sort((a, b) => b.perRound - a.perRound);
  }
  return { rounds, byType };
}

module.exports = { tendencies, phaseOf };
