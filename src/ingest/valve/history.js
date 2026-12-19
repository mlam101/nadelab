'use strict';
/**
 * Walks your Premier / competitive match history with the Steam Web API.
 * Needs: STEAM_API_KEY, your SteamID64, your game authentication code
 * (help.steampowered.com → CS2 → "Access to your match history"), and one known
 * share code to start from (the oldest one you want).
 */
const URL_BASE = 'https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_WAITS = (process.env.NADELAB_STEAM_RETRY_MS || '5000,20000,60000').split(',').map(Number);

async function nextCode({ key, steamid, authCode, knownCode }) {
  const u = `${URL_BASE}?key=${key}&steamid=${steamid}&steamidkey=${encodeURIComponent(authCode)}&knowncode=${encodeURIComponent(knownCode)}`;
  let res;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(u);
    // Steam answers 429/5xx when it's throttling (shared CI IPs get this a lot): back off and retry
    if ((res.status === 429 || res.status >= 500) && attempt < RETRY_WAITS.length) { await sleep(RETRY_WAITS[attempt]); continue; }
    break;
  }
  if (res.status === 202) return null; // newest code not available yet
  if (res.status === 429) { const e = new Error('Steam is rate-limiting match history lookups right now; the next sync will retry'); e.retryable = true; throw e; }
  if (res.status === 403) throw new Error('Steam rejected the Web API key (403). Check STEAM_API_KEY.');
  if (res.status === 412) throw new Error('Steam rejected the auth code or share code (412). Re-check both in your account settings.');
  if (!res.ok) throw new Error(`Steam ${res.status}: ${(await res.text()).trim() || res.statusText}`);
  const body = await res.json();
  const code = body.result?.nextcode;
  return code && code !== 'n/a' ? code : null;
}

/**
 * Returns share codes newer than knownCode, oldest first. If Steam fails partway, the codes
 * found so far are kept on the returned array and the error is attached as `codes.error`.
 */
async function walkShareCodes(opts, limit = 50) {
  const codes = [];
  let cur = opts.knownCode;
  while (codes.length < limit) {
    let next;
    try {
      next = await nextCode({ ...opts, knownCode: cur });
    } catch (e) {
      if (!codes.length) throw e;
      codes.error = e;
      break;
    }
    if (!next) break;
    codes.push(next);
    cur = next;
    await sleep(300);
  }
  return codes;
}

module.exports = { walkShareCodes, nextCode };
