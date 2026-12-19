const test = require('node:test');
const assert = require('node:assert');
const { filterNades } = require('../src/analysis/payload');

test('level filter splits multi-level maps by landing height', () => {
  const nades = [{ type: 'flash', land: { z: -600 } }, { type: 'flash', land: { z: -300 } }];
  assert.equal(filterNades(nades, { type: 'flash', level: 'lower', split: -495 }).length, 1);
  assert.equal(filterNades(nades, { type: 'flash', level: 'upper', split: -495 })[0].land.z, -300);
  assert.equal(filterNades(nades, { type: 'flash', level: 'upper', split: null }).length, 2);
});
