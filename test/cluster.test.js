const test = require('node:test');
const assert = require('node:assert');
const { dbscan, clusterNades } = require('../src/analysis/cluster');

const nade = (lx, ly, fx, fy, stats = {}) => ({ type: 'flash', land: { x: lx, y: ly }, throwFrom: { x: fx, y: fy }, stats });

test('dbscan finds two blobs and noise', () => {
  const pts = [[0, 0], [10, 5], [5, 10], [1000, 1000], [1010, 1005], [1005, 990], [5000, 5000]];
  const { labels, count } = dbscan(pts, 50, 3);
  assert.equal(count, 2);
  assert.equal(labels[6], -1);
  assert.equal(labels[0], labels[1]);
  assert.notEqual(labels[0], labels[3]);
});

test('clusterNades splits a spot into lineups by throw position', () => {
  const list = [
    nade(0, 0, 500, 500), nade(20, 10, 510, 505), nade(10, 20, 495, 498),
    nade(5, 5, -800, 300), nade(15, -5, -790, 310), nade(-5, 15, -805, 295),
  ];
  const [spot] = clusterNades(list, 'flash');
  assert.equal(spot.members.length, 6);
  assert.equal(spot.lineups.filter((l) => !l.misc).length, 2);
});
