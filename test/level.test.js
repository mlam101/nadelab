const test = require('node:test');
const assert = require('node:assert');
const { filterNades } = require('../src/analysis/payload');

test('level filter splits multi-level maps by landing height', () => {
  const nades = [{ type: 'flash', land: { z: -600 } }, { type: 'flash', land: { z: -300 } }];
  assert.equal(filterNades(nades, { type: 'flash', level: 'lower', split: -495 }).length, 1);
  assert.equal(filterNades(nades, { type: 'flash', level: 'upper', split: -495 })[0].land.z, -300);
  assert.equal(filterNades(nades, { type: 'flash', level: 'upper', split: null }).length, 2);
});

test('date filter keeps matches inside the range', () => {
  const nades = [{ type: 'he', playedAt: '2026-11-01T10:00:00Z' }, { type: 'he', playedAt: '2026-12-10T10:00:00Z' }, { type: 'he' }];
  assert.equal(filterNades(nades, { type: 'he', from: '2026-12-01' }).length, 1);
  assert.equal(filterNades(nades, { type: 'he', to: '2026-11-30' }).length, 1);
  assert.equal(filterNades(nades, { type: 'he' }).length, 3);
});
