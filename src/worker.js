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
const PER_RUN = Number(process.env.NADELAB_SUBMISSIONS_PER_RUN || 30); // demos downloaded per run
const MAX_BACKFILL = 1000;

/** The bot token saved from the site (steam-bot function) wins over the STEAM_REFRESH_TOKEN secret. */
async function loadSteamBot() {
  const saved = await sb.getBotSecret('steam_refresh_token');
  if (saved?.value) {
    process.env.STEAM_REFRESH_TOKEN = saved.value;
    console.log(`Steam bot: token saved from the site${saved.meta?.account ? ` (${saved.meta.account})` : ''}`);
  } else if (process.env.STEAM_REFRESH_TOKEN) {
    console.log('Steam bot: STEAM_REFRESH_TOKEN secret');
  }
  if (process.env.STEAM_REFRESH_TOKEN) {
    require('./ingest/valve/gc').onRefreshToken((t) => sb.setBotSecret('steam_refresh_token', t, { ...(saved?.meta || {}), renewed_at: new Date().toISOString() }));
  }
}

async function main() {
  if (!sb.enabled()) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  ingest.useStore(sb);
  await loadSteamBot();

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

  // Valve: walk each player's share-code history and queue every new match as a submission.
  // "Import all" (valve_backfill_from) starts from the oldest code the player gave us; otherwise
  // we continue from where the last walk stopped. The queue below does the downloading.
  const valvePeople = people.filter((p) => p.steamid && p.steam_auth_code && (p.valve_backfill_from || p.last_sharecode));
  if (valvePeople.length && !process.env.STEAM_API_KEY) {
    console.log('Players set up Valve auto-pull, but STEAM_API_KEY is missing');
  } else {
    for (const p of valvePeople) {
      const backfill = p.valve_backfill_from?.trim();
      try {
        const start = backfill || p.last_sharecode.trim();
        const walked = await history.walkShareCodes({
          key: process.env.STEAM_API_KEY, steamid: p.steamid, authCode: p.steam_auth_code.trim(), knownCode: start,
        }, backfill ? MAX_BACKFILL : 200);
        const codes = backfill ? [backfill, ...walked] : walked;
        console.log(`${p.steamid}: ${codes.length} share codes to queue${backfill ? ' (import all)' : ''}`);
        await sb.queueShareCodes(p.user_id, codes);
        const patch = { valve_error: walked.error ? walked.error.message.slice(0, 300) : null, valve_backfill_from: null };
        if (codes.length) patch.last_sharecode = codes[codes.length - 1];
        if (walked.error) console.log(`… ${p.steamid}: stopped early (${walked.error.message}); continuing next sync`);
        await sb.updateProfile(p.user_id, patch);
      } catch (e) {
        console.log(`✗ Valve ${p.steamid}: ${e.message}`);
        // keep valve_backfill_from so "Import all" resumes on the next sync
        await sb.updateProfile(p.user_id, { valve_error: e.message.slice(0, 300) }).catch(() => {});
      }
    }
  }

  const subs = await sb.pendingSubmissions(PER_RUN);
  console.log(`${subs.length} pending submissions`);
  const codes = [];
  for (const s of subs) {
    if (s.kind === 'upload') {
      // value: "<user id>/<file>.dem.gz?parts=N&mtime=ISO"
      const [base, qs] = s.value.split('?');
      const q = new URLSearchParams(qs || '');
      const parts = Math.max(1, Number(q.get('parts')) || 1);
      const names = Array.from({ length: parts }, (_, i) => (parts > 1 ? `${base}.part${i}` : base));
      if (!base.startsWith(`${s.user_id}/`)) { await sb.finishSubmission(s.id, { status: 'error', error: 'Upload is not in your folder' }); continue; }
      try {
        const buf = Buffer.concat(await Promise.all(names.map((n) => sb.downloadUpload(n))));
        const r = await ingest.importUploaded(buf, { name: base.split('/').pop(), playedAt: q.get('mtime') || null, submittedBy: s.user_id });
        await sb.finishSubmission(s.id, { status: 'done', match_id: r.matchId, updated_at: new Date().toISOString() });
      } catch (e) {
        console.log(`✗ upload ${s.id} (${base}): ${e.message}`);
        await sb.finishSubmission(s.id, { status: 'error', error: e.message.slice(0, 300), updated_at: new Date().toISOString() });
      }
      await sb.deleteUploads(names).catch((e) => console.log(`could not delete ${base}: ${e.message}`));
      continue;
    }
    if (s.kind === 'faceit_match') {
      const id = faceit.parseMatchId(s.value);
      if (!id) { await sb.finishSubmission(s.id, { status: 'error', error: 'Not a FACEIT match id or link' }); continue; }
      try {
        await ingest.importFaceitMatch(id, { submittedBy: s.user_id });
        await sb.finishSubmission(s.id, { status: 'done', match_id: `faceit-${id}` });
      } catch (e) {
        console.log(`✗ submission ${s.id} (${s.value}): ${e.message}`);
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
        await sb.finishSubmission(s.id, r.error ? { status: 'error', error: r.error.slice(0, 300), updated_at: new Date().toISOString() } : { status: 'done', match_id: r.matchId, updated_at: new Date().toISOString() });
      }
    }
  }
}

main().catch((e) => {
  console.error(e.message);
  if (/42703|does not exist/.test(e.message)) console.error('::error::The database is missing a column. Run supabase/schema.sql again in the Supabase SQL editor.');
  process.exit(1);
});
