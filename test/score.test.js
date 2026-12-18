const test = require('node:test');
const assert = require('node:assert');
const { rankClusters, colorFor } = require('../src/analysis/score');

const mk = (n, enemies) => Array.from({ length: n }, () => ({ stats: { enemiesFlashed: enemies, teammatesFlashed: 0, selfFlashed: false } }));

test('shrinkage keeps a 2-sample lucky spot below a big consistent one', () => {
  const lucky = { members: mk(2, 3), lineups: [] };
  const solid = { members: mk(80, 2), lineups: [] };
  const weak = { members: mk(30, 0), lineups: [] };
  const all = [...lucky.members, ...solid.members, ...weak.members];
  const { clusters } = rankClusters([lucky, solid, weak], all, 'flash', 'netFlash');
  assert.equal(clusters[0], solid);
  assert.equal(clusters[2], weak);
  assert.equal(weak.color, 'hsl(0, 80%, 50%)');
  assert.equal(solid.color, 'hsl(120, 80%, 50%)');
});

test('colour scale endpoints', () => {
  assert.equal(colorFor(0), 'hsl(0, 80%, 50%)');
  assert.equal(colorFor(0.5), 'hsl(60, 80%, 50%)');
});
