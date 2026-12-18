const test = require('node:test');
const assert = require('node:assert');
const { buildTrajectories, grenadeType } = require('../src/parse/extract');

test('grenade type names normalize', () => {
  assert.equal(grenadeType('weapon_flashbang'), 'flash');
  assert.equal(grenadeType('Molotov'), 'molotov');
  assert.equal(grenadeType('weapon_incgrenade'), 'molotov');
  assert.equal(grenadeType('HE Grenade'), 'he');
  assert.equal(grenadeType('weapon_hegrenade'), 'he');
  assert.equal(grenadeType('Smoke Grenade'), 'smoke');
});

test('reused entity ids split into separate throws', () => {
  const rows = [];
  for (let t = 0; t < 10; t++) rows.push({ grenade_entity_id: 7, grenade_type: 'Flashbang', x: t, y: t, z: 0, tick: 100 + t, steamid: 1, name: 'a' });
  for (let t = 0; t < 10; t++) rows.push({ grenade_entity_id: 7, grenade_type: 'Flashbang', x: 500 + t, y: 0, z: 0, tick: 5000 + t, steamid: 1, name: 'a' });
  const out = buildTrajectories(rows);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].land, { x: 9, y: 9, z: 0 });
  assert.equal(out[1].throwTick, 5000);
});
