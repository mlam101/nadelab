/* nadelab sign-in page: email + password (Supabase Auth) */
const $ = (s) => document.querySelector(s);
const CFG = window.NADELAB_CONFIG || {};
const SB = CFG.supabaseUrl && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
const HOME = new URL('map.html', location.href).href;
const HERE = location.href.split(/[?#]/)[0];
let mode = 'signin'; // signin | signup | reset (set a new password after the email link)

const msg = (t, err) => { $('#auth-msg').textContent = t; $('#auth-msg').classList.toggle('err', !!err); };

function setMode(m) {
  mode = m;
  document.querySelectorAll('#auth-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('#auth-tabs').hidden = m === 'reset';
  $('#auth-title').textContent = { signin: 'Sign in', signup: 'Create account', reset: 'Set a new password' }[m];
  $('#auth-submit').textContent = { signin: 'Sign in', signup: 'Create account', reset: 'Save password' }[m];
  $('#email-wrap').hidden = m === 'reset';
  $('#email').required = m !== 'reset';
  $('#pw2-wrap').hidden = m === 'signin';
  $('#password').autocomplete = m === 'signin' ? 'current-password' : 'new-password';
  $('#forgot').hidden = m !== 'signin';
  $('#password2').required = m !== 'signin';
  if (m === 'signin') $('#password2').value = '';
  msg('');
}

async function submit(e) {
  e.preventDefault();
  const email = $('#email').value.trim(), pw = $('#password').value;
  if (mode !== 'signin' && pw !== $('#password2').value) return msg('Passwords don\'t match.', true);
  $('#auth-submit').disabled = true;
  try {
    if (mode === 'signin') {
      const { error } = await SB.auth.signInWithPassword({ email, password: pw });
      if (error) return msg(error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message, true);
      location.href = HOME;
    } else if (mode === 'signup') {
      const { data, error } = await SB.auth.signUp({ email, password: pw, options: { emailRedirectTo: HOME } });
      if (error) return msg(error.message, true);
      if (data.session) location.href = HOME;
      else msg('Check your inbox to confirm your email, then sign in.');
    } else {
      const { error } = await SB.auth.updateUser({ password: pw });
      if (error) return msg(error.message, true);
      msg('Password saved. Taking you to the map…');
      setTimeout(() => (location.href = HOME), 1200);
    }
  } finally { $('#auth-submit').disabled = false; }
}

async function forgot() {
  const email = $('#email').value.trim();
  if (!email) return msg('Type your email first.', true);
  const { error } = await SB.auth.resetPasswordForEmail(email, { redirectTo: HERE });
  msg(error ? error.message : 'If that email has an account, a reset link is on its way.', !!error);
}

if (!SB) {
  msg('Accounts aren\'t set up on this copy of nadelab.', true);
  $('#auth-form').hidden = true; $('#forgot').hidden = true; $('#auth-tabs').hidden = true; $('#steam-btn').hidden = true;
} else {
  document.querySelectorAll('#auth-tabs button').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  $('#steam-btn').href = `${CFG.supabaseUrl.replace(/\/$/, '')}/functions/v1/steam-auth`;
  const steamErr = location.hash.match(/steam_error=([^&]+)/);
  if (steamErr) msg(decodeURIComponent(steamErr[1]), true);
  $('#auth-form').onsubmit = submit;
  Drafts.bind($('#auth-form'), 'signin');
  $('#forgot').onclick = forgot;
  SB.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') setMode('reset'); });
  if (/type=recovery/.test(location.hash)) setMode('reset');
  else SB.auth.getSession().then(({ data: { session } }) => { if (session) msg(`Signed in as ${session.user.email}. `); });
}
