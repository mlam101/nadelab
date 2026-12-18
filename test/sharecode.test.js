const test = require('node:test');
const assert = require('node:assert');
const { decodeShareCode, isShareCode } = require('../src/ingest/valve/sharecode');

test('decodes a known share code', () => {
  assert.deepEqual(decodeShareCode('CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK'), {
    matchId: '3230642215713767580', reservationId: '3230647599455273103', tvPort: 55788,
  });
});
test('rejects junk', () => { assert.equal(isShareCode('CSGO-12345'), false); });
