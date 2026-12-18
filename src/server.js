'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./store/store');
const { clusterNades } = require('./analysis/cluster');
const { rankClusters, METRICS, colorFor } = require('./analysis/score');
const { tendencies } = require('./antistrat');
const MAPS = require('../config/maps.json');

const WEB = path.join(__dirname, '..', 'web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };

const slim = (n) => ({ type: n.type, side: n.side, name: n.name, steamid: n.steamid, matchId: n.matchId, round: n.round, t: n.secondsIntoRound, from: n.throwFrom, land: n.land, path: n.path, stats: n.stats });

function clustersPayload(q) {
  const type = q.get('type') || 'flash';
  const filter = { map: q.get('map'), type, side: q.get('side') || undefined, player: q.get('player') || undefined, source: q.get('source') || undefined };
  const nades = store.allNades(filter);
  const minPts = Number(q.get('min') || 3);
  const clusters = clusterNades(nades, type, { minPts });
  const ranked = rankClusters(clusters, nades, type, q.get('metric'));
  return {
    map: filter.map, type, total: nades.length, metric: ranked.metric, metricLabel: ranked.label, mapAverage: ranked.prior,
    clusters: ranked.clusters.map((c) => ({
      id: c.id, rank: c.rank, color: c.color, score: c.score, raw: c.raw, samples: c.samples, land: c.land,
      lineups: c.lineups.map((l) => ({ id: l.id, from: l.from, land: l.land, score: l.score, raw: l.raw, samples: l.samples, color: l.color, misc: l.misc, nades: l.members.map(slim) })),
    })),
  };
}

function mapsPayload() {
  const counts = {};
  for (const m of store.loadAll()) {
    counts[m.map] ||= { matches: 0, nades: 0 };
    counts[m.map].matches++;
    counts[m.map].nades += m.nades.length;
  }
  return Object.entries(MAPS).filter(([k]) => !k.startsWith('_')).map(([id, cfg]) => ({
    id, ...cfg, ...(counts[id] || { matches: 0, nades: 0 }),
    hasRadar: fs.existsSync(path.join(WEB, 'radars', `${id}.png`)),
  }));
}

function playersPayload(map) {
  const seen = new Map();
  for (const n of store.allNades({ map })) {
    const p = seen.get(n.steamid) || { steamid: n.steamid, name: n.name, nades: 0 };
    p.nades++; p.name = n.name || p.name;
    seen.set(n.steamid, p);
  }
  return [...seen.values()].sort((a, b) => b.nades - a.nades);
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const q = url.searchParams;
    try {
      if (url.pathname === '/api/maps') return send(res, 200, mapsPayload());
      if (url.pathname === '/api/metrics') return send(res, 200, Object.fromEntries(Object.entries(METRICS).map(([t, m]) => [t, Object.entries(m).map(([k, v]) => ({ key: k, label: v.label }))])));
      if (url.pathname === '/api/players') return send(res, 200, playersPayload(q.get('map')));
      if (url.pathname === '/api/clusters') return send(res, 200, clustersPayload(q));
      if (url.pathname === '/api/antistrat') {
        const ids = (q.get('steamids') || '').split(',').filter(Boolean);
        return send(res, 200, tendencies(store.allNades({ map: q.get('map') }), ids, { side: q.get('side') || undefined }));
      }
      if (url.pathname === '/api/reload') { store.invalidate(); return send(res, 200, { ok: true }); }
      if (url.pathname === '/api/color') return send(res, 200, { color: colorFor(Number(q.get('p'))) });

      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.normalize(path.join(WEB, rel));
      if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
      return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
    } catch (e) {
      return send(res, 500, { error: e.message });
    }
  });
}

module.exports = { createServer, clustersPayload };
