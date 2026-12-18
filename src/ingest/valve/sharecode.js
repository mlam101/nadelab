'use strict';
/** Decode a CS2/CS:GO match share code (CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx). */
const DICT = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789';
const BASE = BigInt(DICT.length);
const RE = /^CSGO(-[ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789]{5}){5}$/;

function isShareCode(code) { return RE.test(code); }

function decodeShareCode(code) {
  if (!isShareCode(code)) throw new Error(`Invalid share code: ${code}`);
  const chars = code.replace(/CSGO|-/g, '').split('').reverse();
  let big = 0n;
  for (const c of chars) big = big * BASE + BigInt(DICT.indexOf(c));
  // 18 bytes big-endian: matchId(8) | reservationId(8) | tvPort(2), each little-endian
  const bytes = [];
  for (let i = 0; i < 18; i++) { bytes.unshift(Number(big & 0xffn)); big >>= 8n; }
  const le = (arr) => arr.reduceRight((acc, b) => (acc << 8n) | BigInt(b), 0n);
  return {
    matchId: le(bytes.slice(0, 8)).toString(),
    reservationId: le(bytes.slice(8, 16)).toString(),
    tvPort: Number(le(bytes.slice(16, 18))),
  };
}

module.exports = { decodeShareCode, isShareCode };
