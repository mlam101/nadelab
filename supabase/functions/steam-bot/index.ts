// Makes the Steam bot's refresh token from the site, so nobody has to run a token tool locally.
// Admin only (ADMINS secret: SteamID64s and/or emails, comma separated). The password is used
// for this one login and never stored; only the refresh token is saved, in bot_secrets.
//   POST {}                                   → { admin, bot: { account, expires, updated_at } | null }
//   POST { username, password, guardCode? }   → { saved: true, ... } or { needsCode: 'email' | 'app' }
//   POST { remove: true }                     → forgets the saved token
// Uses DoctorMcKay's steam-session, the same library steam-auth-server wraps, with platform
// SteamClient ("desktop"), which is the only kind of token steam-user can log the bot in with.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { LoginSession, EAuthTokenPlatformType, EAuthSessionGuardType } from 'npm:steam-session@1';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ADMINS = (Deno.env.get('ADMINS') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
// Only the verified email counts: Steam users get steam-<id>@users.nadelab.invalid from steam-auth,
// and user_metadata can be edited by the user, so it is never trusted here.
function isAdmin(email?: string) {
  const e = (email ?? '').toLowerCase();
  const sid = e.match(/^steam-(7656\d{13})@users\.nadelab\.invalid$/)?.[1];
  return ADMINS.includes(e) || (!!sid && ADMINS.includes(sid));
}

function tokenInfo(token: string) {
  try {
    const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return { expires: p.exp ? new Date(p.exp * 1000).toISOString() : null, steamid: p.sub ?? null };
  } catch { return { expires: null, steamid: null }; }
}

function steamLogin(accountName: string, password: string, steamGuardCode?: string): Promise<{ token?: string; needsCode?: string }> {
  const session = new LoginSession(EAuthTokenPlatformType.SteamClient);
  return new Promise((resolve, reject) => {
    const done = (f: () => void) => { clearTimeout(timer); try { session.cancelLoginAttempt(); } catch { /* already over */ } f(); };
    const timer = setTimeout(() => done(() => reject(new Error('Steam took too long to answer. Try again.'))), 45000);
    session.on('authenticated', () => done(() => resolve({ token: session.refreshToken })));
    session.on('error', (e: Error) => done(() => reject(e)));
    session.on('timeout', () => done(() => reject(new Error('The Steam login timed out. Try again.'))));
    session.startWithCredentials({ accountName, password, steamGuardCode: steamGuardCode || undefined })
      .then((r) => {
        if (!r.actionRequired) return; // 'authenticated' follows
        const types = (r.validActions ?? []).map((a) => a.type);
        const kind = types.includes(EAuthSessionGuardType.EmailCode) ? 'email' : 'app';
        done(() => resolve({ needsCode: kind }));
      })
      .catch((e: Error) => done(() => reject(e)));
  });
}

const friendly = (e: Error & { eresult?: number }) => {
  const m = e.message || String(e);
  if (/InvalidPassword/i.test(m)) return 'Steam says the username or password is wrong.';
  if (/RateLimit|TooManyAttempts/i.test(m)) return 'Steam is rate limiting logins. Wait 30 minutes and try again.';
  if (/TwoFactorCodeMismatch|InvalidLoginAuthCode|ExpiredLoginAuthCode/i.test(m)) return 'That Steam Guard code was wrong or expired. Use the newest one.';
  return `Steam login failed: ${m}`;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
  if (!user) return json({ error: 'sign in first' }, 401);
  if (!isAdmin(user.email)) return json({ admin: false });

  const body = await req.json().catch(() => ({}));

  if (body.remove) {
    await db.from('bot_secrets').delete().eq('name', 'steam_refresh_token');
    return json({ admin: true, bot: null });
  }

  if (body.username && body.password) {
    try {
      const r = await steamLogin(String(body.username).trim(), String(body.password), body.guardCode ? String(body.guardCode).trim() : undefined);
      if (r.needsCode) return json({ admin: true, needsCode: r.needsCode });
      const info = tokenInfo(r.token!);
      const meta = { account: String(body.username).trim(), steamid: info.steamid, expires: info.expires, saved_by: user.id };
      const { error } = await db.from('bot_secrets').upsert({ name: 'steam_refresh_token', value: r.token, meta, updated_at: new Date().toISOString() });
      if (error) return json({ admin: true, error: /bot_secrets/.test(error.message) ? 'Run supabase/schema.sql again first (it adds the bot_secrets table).' : error.message }, 500);
    } catch (e) {
      return json({ admin: true, error: friendly(e as Error) }, 400);
    }
  }

  const { data, error } = await db.from('bot_secrets').select('meta, updated_at').eq('name', 'steam_refresh_token').maybeSingle();
  if (error) return json({ admin: true, bot: null, error: /bot_secrets/.test(error.message) ? 'Run supabase/schema.sql again first (it adds the bot_secrets table).' : error.message });
  return json({ admin: true, bot: data ? { account: data.meta?.account ?? null, expires: data.meta?.expires ?? null, updated_at: data.updated_at } : null, saved: !!body.username });
});
