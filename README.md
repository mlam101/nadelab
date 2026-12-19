# nadelab

Every grenade from your tracked CS2 matches (FACEIT and Valve Premier/competitive) on the radar, in the spirit of Leetify's map flash tool. Throws are clustered into **spots** (where they land) and **lineups** (where they're thrown from), then ranked and coloured red → yellow → green by how effective they are.

Anti-strat is next: the same clusters, filtered to an opponent's roster, become "what this team throws, when, and how often".

## Radar images

`npm run radars` downloads the radar PNGs (and the lower levels of Nuke and Vertigo) from [2mlml/cs2-radar-images](https://github.com/2mlml/cs2-radar-images) into `web/radars/`. The Pages build does this automatically. They're Valve art, so they stay out of git.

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

## Multi-user mode (Supabase)

With Supabase configured, the site gets **sign-in** (email + password, on its own page). Signed-in players can link their **FACEIT nickname**, so their matches are pulled automatically, or **add a match** (FACEIT room link or Premier share code). For **Premier auto-pull**, a player saves their SteamID64, match-history auth code, and latest share code. The worker then walks their history every run and pulls each new match's replay from Valve through the bot account. Replays Valve has already expired (about a month) are skipped, and the error shows on their account panel. **Import all** takes the oldest share code a player has, and the worker queues every match from there to now. Queued matches are downloaded 30 per run, and the account panel shows upload progress. The map has **date filters**: From/To, plus 7d/30d/90d presets. They use each match's played time from FACEIT `finished_at`, the Valve GC `matchtime`, or the file time for local demos. Everyone's utility lands in one shared database that anyone can browse. `.github/workflows/ingest.yml` runs `src/worker.js` every 30 minutes to parse new matches into Supabase.

Setup (free tier):
1. Create a project at supabase.com, then **SQL Editor →** paste `supabase/schema.sql` **→ Run**.
2. **Authentication → URL Configuration:** set Site URL to `https://<you>.github.io/nadelab/`.
3. In the GitHub repo, go to **Settings → Secrets and variables → Actions**:
   - Variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (Project Settings → API)
   - Secrets: `SUPABASE_SERVICE_ROLE_KEY`, `FACEIT_API_KEY` (+ `FACEIT_DOWNLOADS_KEY`)
   - For Valve matches: `STEAM_API_KEY` (steamcommunity.com/dev/apikey) and `STEAM_REFRESH_TOKEN` for a spare Steam account (`npm install steam-user && node scripts/steam-token.js <username>` prints one)
4. Re-run "Update data & deploy site", then run "Sync matches into Supabase" once by hand.

Security: the anon key is public by design. Row-level security lets anyone read matches/nades, lets users edit only their own profile and submissions, and leaves writes to parsed data to the worker's service-role key, which lives only in GitHub secrets.

## How it works

| Stage | File | What it does |
|---|---|---|
| Ingest | `src/ingest/` | Local folders, FACEIT Data + Downloads API, Steam share-code history → GC replay URL. Handles `.dem`, `.gz`, `.zst`, `.bz2`. |
| Parse | `src/parse/extract.js` | demoparser2 `parseGrenades` trajectories + `weapon_fire` for the thrower's eye position and view angles. |
| Outcomes | `src/parse/link.js` | Links each grenade to its detonation and to `player_blind` / `player_hurt` / `player_death`. |
| Cluster | `src/analysis/cluster.js` | Grid-indexed DBSCAN on landing points (spots), then on throw positions inside each spot (lineups). |
| Rank | `src/analysis/score.js` | Per-type metrics, shrunk toward the map average so small samples don't top the board; percentile → colour. |
| Viewer | `src/server.js`, `web/` | Zero-dependency Node server + canvas radar; same viewer runs static on Pages. |
| Multi-user | `supabase/schema.sql`, `src/store/supabase.js`, `src/worker.js` | Accounts, linked FACEIT names, match queue, shared nade table. |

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

## Supabase functions (Sign in with Steam, instant sync)

`supabase/functions/steam-auth` handles Steam's OpenID sign-in. It verifies the login with Steam, then creates (or finds) a Supabase user for that SteamID64 and fills in the profile's SteamID. `supabase/functions/kick-sync` starts the ingest workflow as soon as a player queues matches.

`.github/workflows/functions.yml` deploys both. It needs these:
- Secret `SUPABASE_ACCESS_TOKEN`: a personal access token from supabase.com/dashboard/account/tokens.
- Optional secret `NADELAB_DISPATCH_TOKEN`: a fine-grained GitHub token for this repo with **Actions: read and write**. Without it, `kick-sync` does nothing and the 30-minute schedule picks up queued matches.
- `STEAM_API_KEY` (already used by the worker), which shows Steam names.

## Steam bot token (STEAM_REFRESH_TOKEN)

Valve share codes are turned into replay downloads by a spare Steam account that talks to the CS2 game coordinator. It needs a **desktop** refresh token.

**Easiest: from the site.** Re-run `supabase/schema.sql` (adds the private `bot_secrets` table), sign in as an admin, open My account → Steam bot, and log the spare account in there. The `steam-bot` edge function makes the token with steam-session and saves it to `bot_secrets`; the worker uses it and saves renewed tokens. Admins are the `NADELAB_ADMINS` Actions variable (SteamID64s and/or sign-in emails, comma separated).

**Or locally,** with [steam-auth-server](https://github.com/Sadzurami/steam-auth-server), run on your own computer:

```bash
docker run --rm -p 3000:3000 ghcr.io/sadzurami/steam-auth-server:latest
curl -s -X POST http://localhost:3000/create/refresh-token \
  -H 'Content-Type: application/json' \
  -d '{"username":"SPARE_ACCOUNT","password":"PASSWORD","platform":"desktop","guardCode":"CODE"}'
```

The response is the token, starting with `eyA`. Save it as the `STEAM_REFRESH_TOKEN` Actions secret. It lasts about 200 days. Use a spare account that has CS2 in its library, not your main one: the bot logging in would kick your main account out of a game.

## Uploading demos from the site

My account → Upload demos takes `.dem` files (for example old matches from CS2's `game/csgo/replays` folder). The browser gzips each one and uploads it in 45 MB parts to the private `demos` bucket (the free tier caps files at 50 MB). The worker joins the parts, parses the demo as source `local`, and deletes the files. Needs `supabase/schema.sql` re-run (adds the bucket, its upload policy, and the `upload` submission kind).
