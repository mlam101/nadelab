'use strict';
process.env.NADELAB_STEAM_RETRY_MS = '1,1';
const test = require('node:test');
const assert = require('node:assert');
const history = require('../src/ingest/valve/history');

function mockFetch(replies) {
  let i = 0;
  global.fetch = async () => {
    const [status, body] = replies[Math.min(i++, replies.length - 1)];
    return { status, ok: status >= 200 && status < 300, statusText: '', json: async () => body, text: async () => JSON.stringify(body ?? '') };
  };
}
const opts = { key: 'k', steamid: '76561190000000000', authCode: 'AAAA-AAAAA-AAAA', knownCode: 'CSGO-start' };

test('retries 429 then continues the walk', async () => {
  mockFetch([[429], [200, { result: { nextcode: 'CSGO-a' } }], [200, { result: { nextcode: 'n/a' } }]]);
  assert.deepStrictEqual([...await history.walkShareCodes(opts, 10)], ['CSGO-a']);
});

test('keeps codes found before Steam keeps throttling', async () => {
  mockFetch([[200, { result: { nextcode: 'CSGO-a' } }], [429], [429], [429]]);
  const codes = await history.walkShareCodes(opts, 10);
  assert.deepStrictEqual([...codes], ['CSGO-a']);
  assert.match(codes.error.message, /rate-limiting/);
});

test('throws a clear error when the first lookup is throttled', async () => {
  mockFetch([[429]]);
  await assert.rejects(history.walkShareCodes(opts, 10), /rate-limiting/);
});

test('refresh token must be a desktop (client) token', () => {
  const { checkRefreshToken } = require('../src/ingest/valve/gc');
  const tok = (aud) => `x.${Buffer.from(JSON.stringify({ aud, exp: 4102444800 })).toString('base64url')}.y`;
  assert.doesNotThrow(() => checkRefreshToken(tok(['client', 'web'])));
  assert.throws(() => checkRefreshToken(tok(['web'])), /desktop/);
  assert.throws(() => checkRefreshToken('nope'), /not a Steam refresh token/);
});

test('flash rate and flash assist rate', () => {
  const { flashSummary } = require('../src/analysis/payload');
  const f = (e, k) => ({ type: 'flash', stats: { enemiesFlashed: e, flashKills: k } });
  const s = flashSummary([f(2, 1), f(1, 0), f(0, 0), f(0, 0)]);
  assert.equal(s.flashes, 4);
  assert.equal(s.flashRate, 0.5);
  assert.equal(s.assistRate, 0.25);
  assert.equal(flashSummary([{ type: 'he', stats: {} }]), null);
});

test('uploaded files must be CS2 demos', async () => {
  const zlib = require('zlib');
  const ingest = require('../src/ingest');
  ingest.useStore({ hasMatch: async () => false, saveMatch: async () => {} });
  await assert.rejects(ingest.importUploaded(zlib.gzipSync(Buffer.from('hello world')), { name: 'x.dem' }), /Not a CS2 demo/);
  ingest.useStore(require('../src/store/store'));
});

test('smokes and one-off throws are gray', () => {
  const { rankClusters, GRAY } = require('../src/analysis/score');
  const mk = (misc) => ({ members: [{ stats: { enemiesFlashed: 1 } }], lineups: [{ members: [{ stats: {} }], misc }] });
  const smoke = rankClusters([mk(false), mk(false)], [], 'smoke');
  assert.ok(smoke.clusters.every((c) => c.color === GRAY && c.lineups[0].color === GRAY));
  const flash = rankClusters([mk(true), mk(false)], [], 'flash');
  assert.ok(flash.clusters.every((c) => c.color !== GRAY));
  assert.equal(flash.clusters.flatMap((c) => c.lineups).filter((l) => l.misc)[0].color, GRAY);
});
