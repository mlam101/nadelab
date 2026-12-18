#!/usr/bin/env node
'use strict';
/**
 * Supabase worker, run by .github/workflows/ingest.yml.
 *  1. every signed-up user with a FACEIT nickname: pull their recent matches
 *  2. the submissions queue: single FACEIT matches and Valve share codes
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, FACEIT_API_KEY [, FACEIT_DOWNLOADS_KEY, STEAM_* for share codes]
 */
const sb = require('./store/supabase');
const ingest = require('./ingest');
const faceit = require('./ingest/faceit');
const { isShareCode } = require('./ingest/valve/sharecode');
const history = require('./ingest/valve/history');
const hasSteamBot = () => !!(process.env.STEAM_REFRESH_TOKEN || process.env.STEAM_USERNAME);

const LIMIT = Number(process.env.NADELAB_MATCHES_PER_USER || 10);

async function main() {
  if (!sb.enabled()) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  ingest.useStore(sb);

  const people = await sb.profiles();
  console.log(`${people.length} tracked players`);
  for (const p of people) {
    if (!p.faceit_nickname) continue;
    try {
      if (!p.steamid) {
        const info = await faceit.player(p.faceit_nickname, process.env.FACEIT_API_KEY);
        if (info.steamid) await sb.setProfileSteamId(p.user_id, info.steamid);
      }
      await ingest.importFaceit(p.faceit_nickname, { limit: LIMIT, submittedBy: p.user_id });
    } catch (e) {
      console.log(`✗ ${p.faceit_nickname}: ${e.message}`);
    }
  }

  // Valve auto-pull: walk each player's share-code history from where we last stopped
  const valvePeople = people.filter((p) => p.steamid && p.steam_auth_code && p.last_sharecode);
  if (valvePeople.length && (!process.env.STEAM_API_KEY || !hasSteamBot())) {
    console.log('Valve auto-pull configured by players, but STEAM_API_KEY or the Steam bot login is missing');
  } else {
    for (const p of valvePeople) {
      try {
        const codes = await history.walkShareCodes({
          key: process.env.STEAM_API_KEY, steamid: p.steamid, authCode: p.steam_auth_code.trim(), knownCode: p.last_sharecode.trim(),
        }, LIMIT);
        console.log(`${p.steamid}: ${codes.length} new share codes`);
        if (!codes.length) { await sb.updateProfile(p.user_id, { valve_error: null }); continue; }
        const results = await ingest.importShareCodes(codes, { submittedBy: p.user_id });
        const failed = results.filter((r) => r.error);
        // advance past expired/broken replays too, or they'd be retried forever
        await sb.updateProfile(p.user_id, {
          last_sharecode: codes[codes.length - 1],
          valve_error: failed.length ? `${failed.length} of ${codes.length} matches failed: ${failed[0].error}`.slice(0, 300) : null,
        });
      } catch (e) {
        console.log(`✗ Valve ${p.steamid}: ${e.message}`);
        await sb.updateProfile(p.user_id, { valve_error: e.message.slice(0, 300) }).catch(() => {});
      }
    }
  }

  const subs = await sb.pendingSubmissions();
  console.log(`${subs.length} pending submissions`);
  const codes = [];
  for (const s of subs) {
    if (s.kind === 'faceit_match') {
      const id = faceit.parseMatchId(s.value);
      if (!id) { await sb.finishSubmission(s.id, { status: 'error', error: 'Not a FACEIT match id or link' }); continue; }
      try {
        await ingest.importFaceitMatch(id, { submittedBy: s.user_id });
        await sb.finishSubmission(s.id, { status: 'done', match_id: `faceit-${id}` });
      } catch (e) {
        await sb.finishSubmission(s.id, { status: 'error', error: e.message.slice(0, 300) });
      }
    } else if (s.kind === 'sharecode') {
      if (!isShareCode(s.value.trim())) { await sb.finishSubmission(s.id, { status: 'error', error: 'Not a valid share code' }); continue; }
      codes.push(s);
    }
  }
  if (codes.length) {
    if (!hasSteamBot()) {
      console.log('Share codes waiting: no Steam bot login configured, leaving them pending');
    } else {
      const results = await ingest.importShareCodes(codes.map((s) => s.value.trim()));
      for (const s of codes) {
        const r = results.find((x) => x.code === s.value.trim()) || {};
        await sb.finishSubmission(s.id, r.error ? { status: 'error', error: r.error.slice(0, 300) } : { status: 'done', match_id: r.matchId });
      }
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
