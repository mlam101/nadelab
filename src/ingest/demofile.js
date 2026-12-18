'use strict';
/** Download and decompress demos (.dem, .dem.gz, .dem.zst, .dem.bz2). */
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function decompress(buf, hint = '') {
  const h = hint.toLowerCase();
  if (buf[0] === 0x1f && buf[1] === 0x8b) return zlib.gunzipSync(buf);
  if (buf.readUInt32LE(0) === 0xfd2fb528 || h.endsWith('.zst')) return Buffer.from(require('fzstd').decompress(buf));
  if (buf.slice(0, 3).toString() === 'BZh' || h.endsWith('.bz2')) return require('seek-bzip').decode(buf);
  return buf; // already a .dem ("PBDEMS2")
}

async function download(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Download failed ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function readLocal(file) {
  return decompress(fs.readFileSync(file), file);
}

function listDemos(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return [target];
  return fs.readdirSync(target)
    .filter((f) => /\.dem(\.(gz|zst|bz2))?$/i.test(f))
    .map((f) => path.join(target, f));
}

module.exports = { decompress, download, readLocal, listDemos };
