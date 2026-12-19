'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./store/store');
const { colorFor } = require('./analysis/score');
const { tendencies } = require('./antistrat');
const MAPS = require('../config/maps.json');

const WEB = path.join(__dirname, '..', 'web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };

const payload = require('./analysis/payload');
const clustersPayload = (q) => payload.clustersPayload(store.allNades({ map: q.get('map') }), q);
const playersPayload = (map) => payload.playersPayload(store.allNades({ map }));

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
    hasLower: fs.existsSync(path.join(WEB, 'radars', `${id}_lower.png`)),
  }));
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
      if (url.pathname === '/api/metrics') return send(res, 200, payload.metricsPayload());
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
