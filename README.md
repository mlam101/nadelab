# nadelab

Every grenade from your tracked CS2 matches (FACEIT and Valve Premier/competitive) on the radar, in the spirit of Leetify's map flash tool. Throws are clustered into **spots** (where they land) and **lineups** (where they're thrown from), then ranked and coloured red → yellow → green by how effective they are.

Anti-strat is next: the same clusters, filtered to an opponent's roster, become "what this team throws, when, and how often".

## Quick start

```bash
npm install
npm run sample          # 6 synthetic Dust II matches so you can see the viewer
npm run serve           # http://localhost:5173
```

Then bring real data:

```bash
node src/cli.js import "C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo/replays"
node src/cli.js faceit <your-faceit-nickname> --limit 30
node src/cli.js valve --limit 20
```

Copy `.env.example` to `.env` and fill in the keys for FACEIT / Steam.

### Radar images
Valve's radar art isn't redistributed here. Export `de_<map>_radar_psd.png` (1024×1024) from `pak01_dir.vpk` → `panorama/images/overviews/` with Source 2 Viewer, and save it as `web/radars/de_<map>.png`. Without it the viewer draws a grid.

## Free hosting (GitHub Pages)

The viewer also builds as a static site: `npm run build` writes `dist/` with the match data and the clustering bundled to run in the browser. `.github/workflows/pages.yml` rebuilds and deploys on every push to `main`, and once a day pulls new FACEIT matches and commits them to `data/matches/`.

One-time setup:
1. **Settings → Pages → Source: GitHub Actions.**
2. Optional, for the daily FACEIT pull: **Settings → Secrets and variables → Actions**. Add the secret `FACEIT_API_KEY` (and `FACEIT_DOWNLOADS_KEY` if it's a separate key), and the variable `FACEIT_NICKNAMES` (comma-separated).
3. Local and Valve demos: run `import` / `valve` on your PC, then commit `data/matches/` and push.

Until real matches exist, the site shows synthetic sample data with a banner. The site is public, so anything in `data/matches/` is public too.

## How it works

| Stage | File | What it does |
|---|---|---|
| Ingest | `src/ingest/` | Local folders, FACEIT Data + Downloads API, Steam share-code history → GC replay URL. Handles `.dem`, `.gz`, `.zst`, `.bz2`. |
| Parse | `src/parse/extract.js` | demoparser2 `parseGrenades` trajectories + `weapon_fire` for the thrower's eye position and view angles. |
| Outcomes | `src/parse/link.js` | Links each grenade to its detonation and to `player_blind` / `player_hurt` / `player_death`. |
| Cluster | `src/analysis/cluster.js` | Grid-indexed DBSCAN on landing points (spots), then on throw positions inside each spot (lineups). |
| Rank | `src/analysis/score.js` | Per-type metrics, shrunk toward the map average so small samples don't top the board; percentile → colour. |
| Viewer | `src/server.js`, `web/` | Zero-dependency Node server + canvas radar. |

### Metrics

| Type | Metrics (default first) |
|---|---|
| Flash | Net flash (enemies ≥1.1s blind − teammates − 0.5 self), enemies flashed, enemy blind time, kills on flashed enemies |
| HE | Avg enemy damage, damage − team damage |
| Molotov | Avg burn damage (7 s window), enemies burned |
| Smoke | Usage (effectiveness TBD, see roadmap) |

Score = `(n·mean + 10·mapAvg) / (n + 10)`.

### API

`GET /api/clusters?map=de_dust2&type=flash&side=T&metric=netFlash&player=<steamid>&source=faceit&min=3`
`GET /api/antistrat?map=de_mirage&steamids=7656...,7656...&side=CT`
`GET /api/maps`, `/api/players?map=`, `/api/metrics`, `/api/reload`

## Data sources, honestly

- **FACEIT**: match history works with a free Data API key. Demo files need the **Downloads API**, which FACEIT grants on request.
- **Valve MM**: share-code history needs your match-history auth code. Turning a code into a demo URL goes through the CS2 Game Coordinator (`steam-user` + `globaloffensive`, a Steam login, ideally a spare account). This path is **experimental**. The no-bot alternative: download matches in-game (Watch → Your Matches) and `import` the replays folder. Valve expires replays after about a month.
- Parser column names have shifted between demoparser2 versions. If a real demo parses to zero nades, run `node src/cli.js inspect <demo>` and adjust the field names in `extract.js`.

## Roadmap

- [ ] Verify extraction against a batch of real FACEIT + MM demos
- [ ] Smoke effectiveness: line-of-sight blocked, kills through smoke, time held
- [ ] Molotov area denial: seconds of enemy movement prevented
- [ ] Per-lineup view-angle overlay (pitch/yaw + jump/run throw detection)
- [ ] Multi-level radars (Nuke, Vertigo)
- [ ] SQLite store once data passes ~10k matches
- [ ] **Anti-strat**: team roster import from FACEIT, opening-util timings, default vs execute patterns, round-by-round util timeline, heatmap diff vs map average
- [ ] Share links / export lineups to in-game `setpos`/`setang` commands
