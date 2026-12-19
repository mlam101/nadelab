// Starts the ingest workflow right away when a signed-in player queues matches,
// instead of waiting for the next scheduled run. Needs the GH_DISPATCH_TOKEN secret:
// a fine-grained GitHub token for this repo with "Actions: read and write".
// GitHub keeps at most one waiting run per concurrency group, so repeated kicks are harmless.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
  if (!user) return json({ error: 'sign in first' }, 401);

  const token = Deno.env.get('GH_DISPATCH_TOKEN');
  const repo = Deno.env.get('GH_REPO') ?? 'mlam101/nadelab';
  if (!token) return json({ started: false, reason: 'no GH_DISPATCH_TOKEN; the scheduled sync will pick it up' });

  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/ingest.yml/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'nadelab' },
    body: JSON.stringify({ ref: 'main' }),
  });
  return json({ started: r.status === 204, status: r.status });
});
