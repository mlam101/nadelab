'use strict';
/**
 * DBSCAN over 2D map coordinates (game units) with a uniform grid index,
 * so it stays fast with tens of thousands of grenades per map.
 */
function dbscan(points, eps, minPts, getXY = (p) => p) {
  const n = points.length;
  const labels = new Int32Array(n).fill(-2); // -2 unvisited, -1 noise, >=0 cluster
  const cell = eps;
  const grid = new Map();
  const xy = points.map(getXY);
  const key = (cx, cy) => cx * 100003 + cy;
  xy.forEach(([x, y], i) => {
    const k = key(Math.floor(x / cell), Math.floor(y / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  const eps2 = eps * eps;
  const neighbors = (i) => {
    const [x, y] = xy[i];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    const res = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const bucket = grid.get(key(cx + dx, cy + dy));
      if (!bucket) continue;
      for (const j of bucket) {
        const ddx = xy[j][0] - x, ddy = xy[j][1] - y;
        if (ddx * ddx + ddy * ddy <= eps2) res.push(j);
      }
    }
    return res;
  };

  let c = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] !== -2) continue;
    const nb = neighbors(i);
    if (nb.length < minPts) { labels[i] = -1; continue; }
    labels[i] = c;
    const queue = nb.filter((j) => j !== i);
    while (queue.length) {
      const j = queue.pop();
      if (labels[j] === -1) labels[j] = c;
      if (labels[j] !== -2) continue;
      labels[j] = c;
      const nb2 = neighbors(j);
      if (nb2.length >= minPts) for (const k of nb2) if (labels[k] < 0) queue.push(k);
    }
    c++;
  }
  return { labels: Array.from(labels), count: c };
}

function centroid(pts, getXY) {
  let sx = 0, sy = 0;
  for (const p of pts) { const [x, y] = getXY(p); sx += x; sy += y; }
  return { x: sx / pts.length, y: sy / pts.length };
}

/** Landing-point eps per grenade type, in game units (the "100%" spot size). */
const LAND_EPS = { flash: 100, he: 80, smoke: 60, molotov: 75 };
const THROW_EPS = 60;

/**
 * Two-level clustering: where nades land (the "spot"), then where they are
 * thrown from (the "lineup") inside each spot.
 */
function clusterNades(nades, type, opts = {}) {
  const minPts = opts.minPts ?? 3;
  // opts.size scales both radii: 1 = default, 0.5 = tighter spots, 2 = looser
  const size = opts.size > 0 ? opts.size : 1;
  const eps = opts.eps ?? (LAND_EPS[type] ?? 80) * size;
  const land = (n) => [n.land.x, n.land.y];
  const from = (n) => [n.throwFrom.x, n.throwFrom.y];
  const { labels } = dbscan(nades, eps, minPts, land);

  const spots = new Map();
  labels.forEach((l, i) => { if (l >= 0) { if (!spots.has(l)) spots.set(l, []); spots.get(l).push(nades[i]); } });

  const clusters = [];
  for (const [id, members] of spots) {
    const sub = dbscan(members, opts.throwEps ?? THROW_EPS * size, Math.max(2, Math.floor(minPts / 2)), from);
    const lineups = new Map();
    sub.labels.forEach((l, i) => {
      const k = l >= 0 ? l : 'misc';
      if (!lineups.has(k)) lineups.set(k, []);
      lineups.get(k).push(members[i]);
    });
    clusters.push({
      id: `${type}-${id}`,
      type,
      land: centroid(members, land),
      members,
      lineups: [...lineups.entries()]
        .map(([k, m]) => ({ id: `${type}-${id}-${k}`, from: centroid(m, from), land: centroid(m, land), members: m, misc: k === 'misc' }))
        .sort((a, b) => b.members.length - a.members.length),
    });
  }
  return clusters;
}

module.exports = { dbscan, clusterNades, centroid, LAND_EPS };
