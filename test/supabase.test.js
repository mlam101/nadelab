const test = require('node:test');
const assert = require('node:assert');
const { toRow } = require('../src/store/supabase');

test('nade flattens into a Supabase row', () => {
  const row = toRow({ type: 'flash', side: 'T', steamid: '1', name: 'mike', round: 3, secondsIntoRound: 12.5, throwFrom: { x: 1, y: 2, z: 3 }, land: { x: 4, y: 5, z: 6 }, path: [[1.4, 2.6, 3]], stats: { enemiesFlashed: 2 } }, { matchId: 'faceit-x', map: 'de_dust2', source: 'faceit', playedAt: '2026-12-01T00:00:00Z' });
  assert.deepEqual(row, { match_id: 'faceit-x', map: 'de_dust2', type: 'flash', source: 'faceit', side: 'T', steamid: '1', name: 'mike', round: 3, t: 12.5, from_x: 1, from_y: 2, from_z: 3, land_x: 4, land_y: 5, land_z: 6, path: [[1, 3, 3]], stats: { enemiesFlashed: 2 }, played_at: '2026-12-01T00:00:00Z' });
});
