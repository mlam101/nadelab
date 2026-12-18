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

const LIMIT = Number(process.env.NADELAB_MATCHES_PER_USER || 10);

async function main() {
  if (!sb.enabled()) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  ingest.useStore(sb);

  const people = await sb.profiles();
  console.log(`${people.length} tracked players`);
  for (const p of people) {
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
    if (!process.env.STEAM_REFRESH_TOKEN && !process.env.STEAM_USERNAME) {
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
