'use strict';
/**
 * Pure view-model builders shared by the Node server and the static (GitHub Pages)
 * build, where they run in the browser. No Node APIs in here.
 */
const { clusterNades } = require('./cluster');
const { rankClusters, METRICS } = require('./score');

const slim = (n) => ({ type: n.type, side: n.side, name: n.name, steamid: n.steamid, matchId: n.matchId, round: n.round, t: n.secondsIntoRound, from: n.throwFrom, land: n.land, path: n.path, stats: n.stats });

/** Flash rate: share of flashes that blind at least one enemy. Flash assist rate: share where the
 *  thrower's team kills an enemy while still blind from it. Null for other grenade types. */
function flashSummary(nades) {
  const f = nades.filter((n) => n.type === 'flash' && n.stats);
  if (!f.length) return null;
  const share = (pred) => f.filter(pred).length / f.length;
  return {
    flashes: f.length,
    flashRate: share((n) => n.stats.enemiesFlashed > 0),
    assistRate: share((n) => n.stats.flashKills > 0),
    enemiesPerFlash: f.reduce((a, n) => a + (n.stats.enemiesFlashed || 0), 0) / f.length,
  };
}

const day = (v) => (v ? String(v).slice(0, 10) : '');
function filterNades(nades, f) {
  return nades.filter((n) =>
    (!f.from || (day(n.playedAt) && day(n.playedAt) >= f.from)) && (!f.to || (day(n.playedAt) && day(n.playedAt) <= f.to)) &&
    (!f.type || n.type === f.type) && (!f.side || n.side === f.side) &&
    (!f.player || n.steamid === f.player) && (!f.source || n.source === f.source) &&
    (!f.level || f.split == null || isNaN(f.split) || ((n.land?.z ?? Infinity) < f.split) === (f.level === 'lower')));
}

/** @param q URLSearchParams-like with get() */
function clustersPayload(mapNades, q) {
  const type = q.get('type') || 'flash';
  const nades = filterNades(mapNades, { type, side: q.get('side'), player: q.get('player'), source: q.get('source'),
    from: q.get('from') || '', to: q.get('to') || '', level: q.get('level'), split: q.get('split') === null || q.get('split') === '' ? null : Number(q.get('split')) });
  const clusters = clusterNades(nades, type, { minPts: Number(q.get('min') || 3), size: Math.min(3, Math.max(0.2, Number(q.get('size') || 100) / 100)) });
  const ranked = rankClusters(clusters, nades, type, q.get('metric'));
  return {
    map: q.get('map'), type, total: nades.length, flash: flashSummary(nades),
    sides: { CT: nades.filter((n) => n.side === 'CT').length, T: nades.filter((n) => n.side === 'T').length },
    nades: q.get('view') === 'all' ? nades.map(slim) : undefined, metric: ranked.metric, metricLabel: ranked.label, rated: ranked.rated, mapAverage: ranked.prior,
    clusters: ranked.clusters.map((c) => ({
      id: c.id, rank: c.rank, color: c.color, score: c.score, raw: c.raw, samples: c.samples, land: c.land,
      flash: flashSummary(c.members || c.lineups.flatMap((l) => l.members)),
      lineups: c.lineups.map((l) => ({ id: l.id, from: l.from, land: l.land, score: l.score, raw: l.raw, samples: l.samples, color: l.color, misc: l.misc, nades: l.members.map(slim) })),
    })),
  };
}

function playersPayload(mapNades) {
  const seen = new Map();
  for (const n of mapNades) {
    const p = seen.get(n.steamid) || { steamid: n.steamid, name: n.name, nades: 0 };
    p.nades++; p.name = n.name || p.name;
    seen.set(n.steamid, p);
  }
  return [...seen.values()].sort((a, b) => b.nades - a.nades);
}

function metricsPayload() {
  return Object.fromEntries(Object.entries(METRICS).map(([t, m]) => [t, Object.entries(m).map(([k, v]) => ({ key: k, label: v.label }))]));
}

module.exports = { flashSummary, clustersPayload, playersPayload, metricsPayload, filterNades };
