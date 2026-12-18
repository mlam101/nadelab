const test = require('node:test');
const assert = require('node:assert');
const { linkOutcomes } = require('../src/parse/link');

const traj = (type, extra = {}) => ({ entityId: 42, type, steamid: '1', name: 'mike', team: 2, throwTick: 1000, landTick: 1100, throwFrom: { x: 0, y: 0, z: 0 }, land: { x: 100, y: 100, z: 0 }, path: [], ...extra });

test('flash counts enemies vs teammates and follow-up kills', () => {
  const ev = {
    flashbang_detonate: [{ tick: 1101, entityid: 42, user_steamid: '1', x: 100, y: 100, z: 0 }],
    player_blind: [
      { tick: 1101, entityid: 42, user_steamid: '9', user_team_num: 3, attacker_steamid: '1', blind_duration: 2.5 },
      { tick: 1101, entityid: 42, user_steamid: '8', user_team_num: 3, attacker_steamid: '1', blind_duration: 0.4 },
      { tick: 1101, entityid: 42, user_steamid: '2', user_team_num: 2, attacker_steamid: '1', blind_duration: 1.8 },
    ],
    player_death: [{ tick: 1150, user_steamid: '9', attacker_steamid: '3', attacker_team_num: 2, assistedflash: true, assister_steamid: '1' }],
  };
  const [n] = linkOutcomes([traj('flash')], ev);
  assert.equal(n.stats.enemiesFlashed, 1);
  assert.equal(n.stats.teammatesFlashed, 1);
  assert.equal(n.stats.enemyBlindSeconds, 2.9);
  assert.equal(n.stats.flashKills, 1);
  assert.equal(n.stats.flashAssists, 1);
});

test('HE sums enemy damage and separates team damage', () => {
  const ev = {
    hegrenade_detonate: [{ tick: 1100, entityid: 42, user_steamid: '1', x: 100, y: 100, z: 0 }],
    player_hurt: [
      { tick: 1100, weapon: 'hegrenade', attacker_steamid: '1', user_steamid: '9', user_team_num: 3, dmg_health: 57 },
      { tick: 1101, weapon: 'hegrenade', attacker_steamid: '1', user_steamid: '8', user_team_num: 3, dmg_health: 23 },
      { tick: 1100, weapon: 'hegrenade', attacker_steamid: '1', user_steamid: '2', user_team_num: 2, dmg_health: 10 },
    ],
  };
  const [n] = linkOutcomes([traj('he')], ev);
  assert.deepEqual(n.stats, { damage: 80, teamDamage: 10, enemiesHit: 2 });
});

test('molotov collects burn damage over the burn window', () => {
  const ev = {
    inferno_startburn: [{ tick: 1105, entityid: 43, x: 100, y: 100, z: 0 }],
    player_hurt: [
      { tick: 1200, weapon: 'inferno', attacker_steamid: '1', user_steamid: '9', user_team_num: 3, dmg_health: 8 },
      { tick: 1300, weapon: 'inferno', attacker_steamid: '1', user_steamid: '9', user_team_num: 3, dmg_health: 8 },
      { tick: 2000, weapon: 'inferno', attacker_steamid: '1', user_steamid: '9', user_team_num: 3, dmg_health: 8 },
    ],
  };
  const [n] = linkOutcomes([traj('molotov')], ev);
  assert.equal(n.stats.damage, 16);
  assert.equal(n.stats.enemiesHit, 1);
});
