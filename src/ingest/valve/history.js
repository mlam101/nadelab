'use strict';
/**
 * Walks your Premier / competitive match history with the Steam Web API.
 * Needs: STEAM_API_KEY, your SteamID64, your game authentication code
 * (help.steampowered.com → CS2 → "Access to your match history"), and one known
 * share code to start from (the oldest one you want).
 */
const URL_BASE = 'https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1';

async function nextCode({ key, steamid, authCode, knownCode }) {
  const u = `${URL_BASE}?key=${key}&steamid=${steamid}&steamidkey=${encodeURIComponent(authCode)}&knowncode=${encodeURIComponent(knownCode)}`;
  const res = await fetch(u);
  if (res.status === 202) return null; // newest code not available yet
  if (!res.ok) throw new Error(`Steam ${res.status}: ${await res.text()}`);
  const body = await res.json();
  const code = body.result?.nextcode;
  return code && code !== 'n/a' ? code : null;
}

/** Returns share codes newer than knownCode, oldest first. */
async function walkShareCodes(opts, limit = 50) {
  const codes = [];
  let cur = opts.knownCode;
  while (codes.length < limit) {
    const next = await nextCode({ ...opts, knownCode: cur });
    if (!next) break;
    codes.push(next);
    cur = next;
  }
  return codes;
}

module.exports = { walkShareCodes, nextCode };
