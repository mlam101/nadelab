// Sign in with Steam (OpenID 2.0) for nadelab.
// GET /functions/v1/steam-auth           → redirects to Steam's login page
// GET /functions/v1/steam-auth?callback  → Steam sends the player back here; we verify the
//   assertion with Steam, find or create a Supabase user for that SteamID64, save it on the
//   profile, and redirect through a one-time sign-in link to the site.
// Deployed with verify_jwt = false (the browser navigates here directly).
import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const SITE = (Deno.env.get('SITE_URL') ?? 'https://mlam101.github.io/nadelab/').replace(/\/?$/, '/');
const STEAM = 'https://steamcommunity.com/openid/login';
const SELF = `${SUPABASE_URL}/functions/v1/steam-auth`;

const back = (msg: string) => Response.redirect(`${SITE}signin.html#steam_error=${encodeURIComponent(msg)}`, 302);

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const q = url.searchParams;

  if (!q.has('openid.mode')) {
    const p = new URLSearchParams({
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'checkid_setup',
      'openid.return_to': `${SELF}?callback=1`,
      'openid.realm': new URL(SELF).origin,
      'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
      'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
    });
    return Response.redirect(`${STEAM}?${p}`, 302);
  }

  if (q.get('openid.mode') !== 'id_res') return back('Steam sign-in was cancelled.');
  if (q.get('openid.op_endpoint') !== STEAM || !(q.get('openid.return_to') ?? '').startsWith(SELF)) return back('Unexpected Steam response.');

  // Ask Steam to confirm the signed assertion
  const check = new URLSearchParams(q);
  check.delete('callback');
  check.set('openid.mode', 'check_authentication');
  const verify = await fetch(STEAM, { method: 'POST', body: check, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  if (!/is_valid\s*:\s*true/.test(await verify.text())) return back('Steam could not verify the sign-in. Try again.');

  const m = (q.get('openid.claimed_id') ?? '').match(/^https:\/\/steamcommunity\.com\/openid\/id\/(7656\d{13})$/);
  if (!m) return back('Steam did not return a SteamID.');
  const steamid = m[1];

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `steam-${steamid}@users.nadelab.invalid`; // placeholder address; never emailed

  let name: string | undefined;
  const key = Deno.env.get('STEAM_API_KEY');
  if (key) {
    try {
      const r = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${key}&steamids=${steamid}`);
      name = (await r.json()).response?.players?.[0]?.personaname;
    } catch { /* name is optional */ }
  }

  const created = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { provider: 'steam', steamid, name } });
  if (created.error && !/already|exists|registered/i.test(created.error.message)) return back(created.error.message);

  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: `${SITE}map.html?account` } });
  if (link.error || !link.data?.properties?.action_link) return back(link.error?.message ?? 'Could not start a session.');

  // Remember the SteamID on the profile (keeps everything else the player saved)
  const uid = link.data.user.id;
  const { data: prof } = await admin.from('profiles').select('user_id').eq('user_id', uid).maybeSingle();
  if (prof) await admin.from('profiles').update({ steamid, updated_at: new Date().toISOString() }).eq('user_id', uid);
  else await admin.from('profiles').insert({ user_id: uid, steamid });

  return Response.redirect(link.data.properties.action_link, 302);
});
