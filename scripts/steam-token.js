#!/usr/bin/env node
/* Logs a (spare) Steam account in once and prints a refresh token for the STEAM_REFRESH_TOKEN secret.
   Usage: npm install steam-user && node scripts/steam-token.js <username>
   It asks for the password and Steam Guard code in this terminal; nothing is saved. */
const readline = require('readline');
const SteamUser = require('steam-user');
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((r) => rl.question(q, r));
(async () => {
  const accountName = process.argv[2] || await ask('Steam username: ');
  const password = await ask('Password: ');
  const user = new SteamUser();
  user.on('steamGuard', async (domain, cb) => cb(await ask(`Steam Guard code${domain ? ` (email ${domain})` : ''}: `)));
  user.on('refreshToken', (t) => { console.log(`\nSTEAM_REFRESH_TOKEN=${t}\n\nAdd it as a GitHub Actions secret. It lasts about 200 days.`); user.logOff(); rl.close(); });
  user.on('error', (e) => { console.error(e.message); process.exit(1); });
  user.logOn({ accountName, password, renewRefreshTokens: true });
})();
