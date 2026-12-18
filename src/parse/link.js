'use strict';
/**
 * Attaches outcomes to each grenade trajectory using game events.
 * Pure function of (trajectories, events) so it is unit-testable without a demo.
 */
const sid = (v) => (v === undefined || v === null ? null : String(v));
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + ((a.z || 0) - (b.z || 0)) ** 2;

const DETONATE_EVENT = {
  flash: 'flashbang_detonate',
  he: 'hegrenade_detonate',
  smoke: 'smokegrenade_detonate',
  molotov: 'inferno_startburn',
};

const FIRE_WEAPONS = new Set(['inferno', 'molotov', 'incgrenade']);
const MIN_REAL_BLIND = 1.1; // seconds; shorter is a "peripheral" flash
const BURN_SECONDS = 7;

function findDetonation(t, list, tickrate) {
  let best = null, bestScore = Infinity;
  for (const d of list || []) {
    const dt = d.tick - t.landTick;
    if (dt < -tickrate || dt > tickrate * 2) continue;
    const sameEnt = d.entityid !== undefined && String(d.entityid) === String(t.entityId);
    const sameThrower = d.user_steamid !== undefined && sid(d.user_steamid) === t.steamid;
    const p = { x: d.x, y: d.y, z: d.z };
    const score = (sameEnt ? 0 : 1e6) + (sameThrower ? 0 : 1e5) + (p.x !== undefined ? dist2(p, t.land) : 0) + Math.abs(dt);
    if (score < bestScore) { best = d; bestScore = score; }
  }
  return best;
}

function linkOutcomes(trajectories, ev, tickrate = 64) {
  const blinds = ev.player_blind || [];
  const hurts = ev.player_hurt || [];
  const deaths = ev.player_death || [];

  return trajectories.map((t) => {
    const det = findDetonation(t, ev[DETONATE_EVENT[t.type]], tickrate);
    const detTick = det ? det.tick : t.landTick;
    const detPos = det && det.x !== undefined ? { x: det.x, y: det.y, z: det.z } : t.land;
    const out = {
      type: t.type,
      steamid: t.steamid,
      name: t.name,
      team: t.team,
      throwTick: t.throwTick,
      detonateTick: detTick,
      throwFrom: t.throwFrom,
      land: detPos,
      path: t.path,
      stats: {},
    };

    if (t.type === 'flash') {
      const hit = blinds.filter((b) => {
        if (Math.abs(b.tick - detTick) > 8) return false;
        if (b.entityid !== undefined && det && det.entityid !== undefined) return String(b.entityid) === String(det.entityid);
        return sid(b.attacker_steamid) === t.steamid;
      });
      let enemies = 0, teammates = 0, enemyBlind = 0, teamBlind = 0, self = false;
      const blindedEnemies = [];
      for (const b of hit) {
        const dur = Number(b.blind_duration) || 0;
        const victim = sid(b.user_steamid);
        if (victim === t.steamid) { self = true; continue; }
        const sameTeam = b.user_team_num !== undefined && t.team !== null && b.user_team_num === t.team;
        if (sameTeam) { if (dur >= MIN_REAL_BLIND) teammates++; teamBlind += dur; }
        else { if (dur >= MIN_REAL_BLIND) enemies++; enemyBlind += dur; blindedEnemies.push({ victim, until: b.tick + dur * tickrate }); }
      }
      // kills by the thrower's team on an enemy while still blind from this flash
      let flashKills = 0, assisted = 0;
      for (const d of deaths) {
        if (d.tick < detTick || d.tick > detTick + 5 * tickrate) continue;
        const v = blindedEnemies.find((e) => e.victim === sid(d.user_steamid) && d.tick <= e.until);
        if (v && d.attacker_team_num !== undefined && d.attacker_team_num === t.team) flashKills++;
        if (d.assistedflash && sid(d.assister_steamid) === t.steamid) assisted++;
      }
      out.stats = {
        enemiesFlashed: enemies,
        teammatesFlashed: teammates,
        enemyBlindSeconds: round2(enemyBlind),
        teamBlindSeconds: round2(teamBlind),
        selfFlashed: self,
        flashKills,
        flashAssists: assisted,
      };
    } else if (t.type === 'he') {
      let dmg = 0, teamDmg = 0, victims = 0;
      for (const h of hurts) {
        if (Math.abs(h.tick - detTick) > 8) continue;
        if (!/hegrenade/.test(h.weapon || '') || sid(h.attacker_steamid) !== t.steamid) continue;
        const d = Number(h.dmg_health) || 0;
        if (h.user_team_num !== undefined && h.user_team_num === t.team) teamDmg += d; else { dmg += d; victims++; }
      }
      out.stats = { damage: dmg, teamDamage: teamDmg, enemiesHit: victims };
    } else if (t.type === 'molotov') {
      let dmg = 0, teamDmg = 0;
      const hitIds = new Set();
      const end = detTick + BURN_SECONDS * tickrate;
      for (const h of hurts) {
        if (h.tick < detTick || h.tick > end) continue;
        if (!FIRE_WEAPONS.has(h.weapon) || sid(h.attacker_steamid) !== t.steamid) continue;
        const d = Number(h.dmg_health) || 0;
        if (h.user_team_num !== undefined && h.user_team_num === t.team) teamDmg += d;
        else { dmg += d; hitIds.add(sid(h.user_steamid)); }
      }
      out.stats = { damage: dmg, teamDamage: teamDmg, enemiesHit: hitIds.size };
    } else if (t.type === 'smoke') {
      out.stats = { landed: !!det };
    }
    return out;
  });
}

const round2 = (v) => Math.round(v * 100) / 100;

module.exports = { linkOutcomes, MIN_REAL_BLIND };
