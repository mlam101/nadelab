// "Sync from Valve" button: walks the signed-in player's match history with the Steam Web API
// right now, queues every new share code, and asks GitHub to start the downloader.
//   POST {} → { found, queued, started, error? }
// Downloading and parsing the demos still happens in the ingest workflow (the bot logs in to CS2).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX = 60; // codes per click; the rest are picked up by the next click or the scheduled sync

let lastStatus = 0;
async function nextCode(key: string, steamid: string, auth: string, known: string): Promise<string | null> {
  const u = `https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1?key=${key}&steamid=${steamid}&steamidkey=${encodeURIComponent(auth)}&knowncode=${encodeURIComponent(known)}`;
  let res: Response | null = null;
  for (const wait of [0, 3000, 8000]) {
    if (wait) await sleep(wait);
    res = await fetch(u);
    if (res.status !== 429 && res.status < 500) break;
  }
  if (!res) throw new Error('Steam did not answer');
  lastStatus = res.status;
  if (res.status === 202) return null;
  if (res.status === 429) throw new Error('Steam is rate-limiting match history right now. Try again in a few minutes.');
  if (res.status === 403) throw new Error('Steam rejected the site\'s Web API key.');
  if (res.status === 412) throw new Error('Steam rejected your authentication code or share code. Re-check both.');
  if (!res.ok) throw new Error(`Steam ${res.status}`);
  const code = (await res.json()).result?.nextcode;
  return code && code !== 'n/a' ? code : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
  if (!user) return json({ error: 'Sign in first.' }, 401);

  const key = Deno.env.get('STEAM_API_KEY');
  if (!key) return json({ error: 'The site has no Steam Web API key yet.' });
  const { data: p } = await admin.from('profiles').select('*').eq('user_id', user.id).maybeSingle();
  const backfill = p?.valve_backfill_from?.trim();
  const start = backfill || p?.last_sharecode?.trim();
  if (!p?.steamid || !p?.steam_auth_code || !start) return json({ error: 'Save your SteamID64, authentication code and most recent match token first.' });

  const codes: string[] = backfill ? [backfill] : [];
  let cur = start, error: string | null = null;
  const t0 = Date.now();
  while (codes.length < MAX && Date.now() - t0 < 100000) {
    try {
      const next = await nextCode(key, p.steamid, p.steam_auth_code.trim(), cur);
      if (!next) break;
      codes.push(next); cur = next;
      await sleep(250);
    } catch (e) { error = (e as Error).message; break; }
  }

  let queued = 0;
  if (codes.length) {
    const { data, error: e } = await admin.from('submissions')
      .upsert(codes.map((value) => ({ user_id: user.id, kind: 'sharecode', value, source: 'auto' })), { onConflict: 'kind,value', ignoreDuplicates: true })
      .select('id');
    if (e) return json({ error: e.message });
    queued = data?.length ?? 0;
  }
  const patch: Record<string, unknown> = { valve_error: error, updated_at: new Date().toISOString() };
  if (codes.length) { patch.last_sharecode = codes[codes.length - 1]; patch.valve_backfill_from = null; }
  await admin.from('profiles').update(patch).eq('user_id', user.id);

  // start the downloader now if we can (same as kick-sync)
  let started = false;
  const token = Deno.env.get('GH_DISPATCH_TOKEN');
  if (token) {
    const r = await fetch(`https://api.github.com/repos/${Deno.env.get('GH_REPO') ?? 'mlam101/nadelab'}/actions/workflows/ingest.yml/dispatches`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'nadelab' },
      body: JSON.stringify({ ref: 'main' }),
    });
    started = r.status === 204;
  }
  // steam: 202 = Steam hasn't published the next match yet; 200 = no newer match in Steam's history
  return json({ found: codes.length, queued, started, more: codes.length >= MAX, error, steam: lastStatus, from: start });
});
