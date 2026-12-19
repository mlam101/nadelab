'use strict';
/**
 * Effectiveness metrics per grenade type, and ranking of clusters.
 * Scores are shrunk toward the map/type average (empirical Bayes) so a spot
 * with 2 lucky throws doesn't outrank one with 80 solid ones.
 */
const METRICS = {
  flash: {
    enemiesFlashed: { label: 'Enemies flashed', fn: (s) => s.enemiesFlashed },
    blindTime: { label: 'Enemy blind time (s)', fn: (s) => s.enemyBlindSeconds },
    netFlash: { label: 'Net flash (enemies − teammates)', fn: (s) => s.enemiesFlashed - s.teammatesFlashed - (s.selfFlashed ? 0.5 : 0) },
    flashKills: { label: 'Kills on flashed enemies', fn: (s) => s.flashKills },
  },
  he: {
    damage: { label: 'Avg damage', fn: (s) => s.damage },
    netDamage: { label: 'Damage − team damage', fn: (s) => s.damage - s.teamDamage },
  },
  molotov: {
    damage: { label: 'Avg damage', fn: (s) => s.damage },
    enemiesHit: { label: 'Enemies burned', fn: (s) => s.enemiesHit },
  },
  smoke: {
    usage: { label: 'Times used', fn: () => 1, sumOnly: true },
  },
};

const DEFAULT_METRIC = { flash: 'netFlash', he: 'damage', molotov: 'damage', smoke: 'usage' };
const GRAY = '#8a929c';
const PRIOR_WEIGHT = 10; // ~10 throws before a spot is judged mostly on its own results

function metricFor(type, metric) {
  const m = METRICS[type] || {};
  const key = m[metric] ? metric : DEFAULT_METRIC[type];
  return { key, ...m[key] };
}

function mean(vals) { return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0; }

/** Hue 0 (red) → 60 (yellow) → 120 (green) from a 0..1 rank. */
function colorFor(p) {
  const hue = Math.round(120 * Math.max(0, Math.min(1, p)));
  return `hsl(${hue}, 80%, 50%)`;
}

function scoreGroup(members, m, prior) {
  const vals = members.map((n) => Number(m.fn(n.stats || {})) || 0);
  const raw = m.sumOnly ? vals.length : mean(vals);
  const n = vals.length;
  const shrunk = m.sumOnly ? raw : (n * raw + PRIOR_WEIGHT * prior) / (n + PRIOR_WEIGHT);
  return { raw: round2(raw), score: round2(shrunk), samples: n };
}

function rankClusters(clusters, allNades, type, metric) {
  const m = metricFor(type, metric);
  const prior = m.sumOnly ? 0 : mean(allNades.map((n) => Number(m.fn(n.stats || {})) || 0));
  for (const c of clusters) {
    Object.assign(c, scoreGroup(c.members, m, prior));
    for (const l of c.lineups) Object.assign(l, scoreGroup(l.members, m, prior));
  }
  clusters.sort((a, b) => b.score - a.score || b.samples - a.samples);
  const n = clusters.length;
  clusters.forEach((c, i) => {
    c.rank = i + 1;
    c.percentile = n > 1 ? 1 - i / (n - 1) : 1;
    c.color = m.sumOnly ? GRAY : colorFor(c.percentile);
  });
  // lineups get coloured against all lineups of this type on the map; one-off throws
  // (not part of any lineup) and types with no effectiveness measure (smokes) stay gray
  const allLineups = clusters.flatMap((c) => c.lineups).filter((l) => !l.misc).sort((a, b) => b.score - a.score);
  allLineups.forEach((l, i) => { l.color = m.sumOnly ? GRAY : colorFor(allLineups.length > 1 ? 1 - i / (allLineups.length - 1) : 1); });
  for (const c of clusters) for (const l of c.lineups) if (l.misc) l.color = GRAY;
  return { metric: m.key, label: m.label, prior: round2(prior), rated: !m.sumOnly, clusters };
}

const round2 = (v) => Math.round(v * 100) / 100;

module.exports = { GRAY, METRICS, DEFAULT_METRIC, rankClusters, colorFor, metricFor };
