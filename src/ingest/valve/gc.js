'use strict';
/**
 * EXPERIMENTAL: resolve a share code to its replay (.dem.bz2) URL through the
 * CS2 Game Coordinator. Requires the optional deps `steam-user` and
 * `globaloffensive`, and a Steam account (use a spare account, not your main).
 * Auth with STEAM_REFRESH_TOKEN (preferred) or STEAM_USERNAME/STEAM_PASSWORD.
 *
 * Valve keeps MM replays for roughly a month; older codes return no URL.
 * If you'd rather not log a bot in, open the match in CS2 (Watch → Your Matches)
 * so the client downloads it, then `nadelab import` the replays folder.
 */
const { decodeShareCode } = require('./sharecode');

function loadDeps() {
  try {
    return { SteamUser: require('steam-user'), GlobalOffensive: require('globaloffensive') };
  } catch (_) {
    throw new Error('Valve GC fetch needs optional deps: npm install steam-user globaloffensive');
  }
}

/** Throws a clear error when the refresh token was made for the wrong Steam platform. */
function checkRefreshToken(token) {
  let payload;
  try { payload = JSON.parse(Buffer.from(token.trim().split('.')[1], 'base64url').toString()); } catch { throw new Error('STEAM_REFRESH_TOKEN is not a Steam refresh token (expected a JWT starting with eyA...)'); }
  const aud = [].concat(payload.aud || []);
  if (!aud.includes('client')) throw new Error(`STEAM_REFRESH_TOKEN was made for "${aud.join(', ')}"; create it with platform "desktop"`);
  if (payload.exp && payload.exp * 1000 < Date.now()) throw new Error('STEAM_REFRESH_TOKEN has expired; create a new one');
}

let tokenSaver = null;
/** Steam hands out a fresh refresh token now and then; fn(token) stores it. */
function onRefreshToken(fn) { tokenSaver = fn; }

async function withGC(fn) {
  if (process.env.STEAM_REFRESH_TOKEN) checkRefreshToken(process.env.STEAM_REFRESH_TOKEN);
  const { SteamUser, GlobalOffensive } = loadDeps();
  const user = new SteamUser();
  const csgo = new GlobalOffensive(user);
  const ready = new Promise((resolve, reject) => {
    csgo.once('connectedToGC', resolve);
    user.once('error', reject);
    setTimeout(() => reject(new Error('Timed out connecting to the CS2 GC')), 60000);
  });
  if (process.env.STEAM_REFRESH_TOKEN) {
    user.on('refreshToken', (t) => {
      process.env.STEAM_REFRESH_TOKEN = t;
      if (tokenSaver) Promise.resolve(tokenSaver(t)).catch((e) => console.log(`Could not save the renewed Steam token: ${e.message}`));
    });
    user.logOn({ refreshToken: process.env.STEAM_REFRESH_TOKEN.trim(), renewRefreshTokens: true });
  }
  else user.logOn({ accountName: process.env.STEAM_USERNAME, password: process.env.STEAM_PASSWORD });
  user.once('loggedOn', () => user.gamesPlayed([730]));
  try {
    await ready;
    return await fn(csgo);
  } finally {
    user.logOff();
  }
}

function requestReplayUrl(csgo, shareCode) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No GC answer for ${shareCode}`)), 30000);
    csgo.once('matchList', (matches) => {
      clearTimeout(timer);
      const m = matches && matches[0];
      const stats = m && (m.roundstatsall || []);
      const last = stats[stats.length - 1];
      resolve(last && last.map ? { url: last.map, matchtime: m.matchtime } : null);
    });
    csgo.requestGame(shareCode);
  });
}

async function replayUrls(shareCodes) {
  return withGC(async (csgo) => {
    const out = [];
    for (const code of shareCodes) {
      try {
        const r = await requestReplayUrl(csgo, code);
        out.push({ shareCode: code, matchId: decodeShareCode(code).matchId, url: r?.url || null, matchtime: r?.matchtime || null });
      } catch (e) {
        out.push({ shareCode: code, matchId: decodeShareCode(code).matchId, url: null, error: e.message });
      }
    }
    return out;
  });
}

module.exports = { checkRefreshToken, onRefreshToken, replayUrls };
