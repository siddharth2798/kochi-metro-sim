# Kochi Metro Blue Line Simulator

Metro Driving Experience is a free, unofficial Kochi Metro game: a train driving simulator that runs in a web browser. It covers the whole Blue Line between Aluva and Thrippunithura Terminal (~27.9 km, 25 stations), the Pink Line that is being built, and a proposed airport line. Built with TypeScript, Vite, Three.js (WebGL2), Tailwind CSS, and the Web Audio API.

**Play it at [metrodriving.in](https://metrodriving.in).** Free, with no account.

> Unofficial fan prototype for entertainment only. Not affiliated with Kochi Metro Rail Limited (KMRL) or any building or brand owner shown. No official KMRL logos, Tata Elxsi station murals, or copyrighted KMRL audio recordings are included.

![Home page: choose where from, where to and the weather, with a train on the viaduct behind](docs/screenshots/launch.webp)

## Screenshots

| | |
| --- | --- |
| ![Cab view approaching Edappally and LuLu Mall](docs/screenshots/cab-edappally.webp)<br>Cab view approaching Edappally | ![Night cab view approaching Maharaja's College](docs/screenshots/night-cab.webp)<br>Night cab view approaching Maharaja's College |
| ![Edappally station, skywalk, LuLu Mall, and Kochi Marriott](docs/screenshots/edappally-lulu.webp)<br>Edappally station, skywalk, and LuLu Mall | ![Train crossing the steel truss bridge before Thrippunithura](docs/screenshots/truss-bridge.webp)<br>Steel truss bridge before Thrippunithura |
| ![Muttom Yard train washer and depot sheds](docs/screenshots/muttom-yard.webp)<br>Muttom Yard spur and train washer | ![Aluva dead-end spur and glazed footbridge](docs/screenshots/aluva.webp)<br>Aluva dead end and highway footbridge |
| ![NH 544 crossing the Periyar on the Marthanda Varma bridges](docs/screenshots/river-bridge.jpg)<br>Marthanda Varma bridges over the Periyar | ![Cab view in the monsoon, with the wipers going](docs/screenshots/monsoon-cab.webp)<br>Monsoon cab view |

<img src="docs/screenshots/map.jpg" width="480" alt="Satellite map in the game: the Blue Line, the Pink Line and the proposed airport link, with their stations">

## Features

### Lines

| Line | Route | Stations | Status of the real line |
| --- | --- | --- | --- |
| Blue Line | Aluva to Thrippunithura Terminal | 25 | Open |
| Pink Line | JLN Stadium to Infopark | 11 | Under construction |
| Airport Line | Aluva to the airport | 9 | Proposed, not approved |

Trips run between any two stations on the same line, in either direction. Depot runs go between Muttom and Muttom Yard only. The Pink Line follows public documents, with estimates where they are silent ([sources](#pink-line-sources)). The Airport Line has no published alignment, so its route here is our own.

### Driving

- Manual control with three power notches, three brake notches and an emergency brake, or ATO.
- 1D train physics at a fixed 60 Hz, with gradients, curve speed limits and weaker traction and braking in rain.
- CBTC/ATP speed supervision with braking curves. The train brakes itself if you go too fast. It will not take power until the doors are shut and the starter signal is green.
- Points at Aluva, Muttom, Pathadipalam, Palarivattom and Thrippunithura, with extra signals ahead of them at Pathadipalam and Palarivattom.
- On ordinary trips with stops a signal is sometimes red, by chance. Non-stop runs are left alone. Reds are short and cost no points. The odds are in [randomReds.ts](src/sim/randomReds.ts).
- Each stop is scored out of 100, split evenly between stopping accuracy, punctuality, comfort and safety.
- A clickable 3D cab with TCMS, speedometer and platform camera screens, plus chase and trackside views.
- 2x and 3x speed between stops on ordinary trips.

### Progression

- A short guided first drive, from Cochin University to Edappally.
- Five levels that open the lines in stages. Points come from stops, goals and challenge medals. The rules are in [levels.ts](src/progress/levels.ts) and [store.ts](src/progress/store.ts).
- Ten challenges: Diwali Sky, Catch the Boat, The Chaya Test, First Train Out, No Power, Coach 2 Calling, Edavapathi, Rescue from CUSAT, Green Corridor and Grey Morning. They are defined in [registry.ts](src/challenges/registry.ts).
- Progress is stored in the browser. There are no accounts.

Night Race and two-player races are in the code but switched off for now.

### World

- Buildings, roads, water and terrain come from open map data. Landmarks such as LuLu Mall, Edappally Junction with its flyover, JLN Stadium and Vyttila Mobility Hub are modelled in code.
- The first row of buildings along the track follows notes made by eye, in [docs/front-row.md](docs/front-row.md). Ordinary shops have invented names.
- Day or night, with or without rain. Unless you choose the weather yourself, it follows live conditions in Kochi from Open-Meteo.
- Announcements in Malayalam and English. The settings (Esc) also offer Malayalam only, or Hindi as well.
- An offline Sentinel-2 satellite map with the lines, stations and your train.

The game runs on laptops, desktops and tablets. Phones get a page that describes the game and sends its link to a laptop.

## Run locally

```bash
npm install
npm test      # Vitest suite (100 files, 752 tests)
npm run build # TypeScript check + production bundle
npm run dev   # Local dev server
```

### URL parameters

| Parameter | Effect |
| --- | --- |
| `?start=1&from=ALVA&to=EDAP` | Starts that trip at once. Add `nonstop=1` to skip the stops between. Ignored for new players and for routes that are still locked. |
| `?try=pink` | One free trip on a line that may still be locked: `blue`, `pink` or `airport` ([freeTrip.ts](src/progress/freeTrip.ts)). The guide pages link to it. It begins on autopilot, brings no points, opens nothing, and works once in each browser. After that it leads to the home page. |
| `?weather=night-rain` | Sets the weather: `day`, `night`, `day-rain` or `night-rain`. |
| `?unlock=1` | Opens every route and challenge. Dev server only. |

## Deploy

Every merge into `main` goes live at [metrodriving.in](https://metrodriving.in) within a few minutes: Cloudflare builds the branch and publishes it. Each pull request gets a preview at an address of its own, which Cloudflare posts as a comment. GitHub lets a pull request into `main` only once the `Checks` of [ci.yml](.github/workflows/ci.yml) have passed.

To publish by hand, which should seldom be needed (the build on your computer needs the ids under [Visitor counts](#visitor-counts)):

```bash
npm run build && npx wrangler deploy
```

A small Worker ([worker/index.ts](worker/index.ts)) passes messages between two friends in a race, with one Durable Object for each room. It knows players only by a random number and forgets the room two minutes after both have left. Everything else is served as plain files.

Multiplayer is closed for now. `MULTIPLAYER_OPEN` in [raceTalk.ts](src/net/raceTalk.ts) turns it on or off in the game and on the server together. Before opening it again, stop [room.ts](worker/room.ts) from saving messages that a player is ready when nothing has changed: anyone can open rooms, and one connection may send 40 messages a second.

[public/_headers](public/_headers) sends the security headers with every file. They also stop other sites from showing the game in a frame.

### The daily limit

On the free plan all Workers of the account share 100,000 requests a day, and once they are used up the home page no longer opens. Files in the folders that `run_worker_first` in `wrangler.jsonc` leaves out do not count. For the rest, a rate limiting rule in Cloudflare (metrodriving.in, Security, Security rules) blocks an address for 10 seconds. It is set to 20 requests in 10 seconds, and in a test on the live site the 20th was the first to be blocked. It names the same folders, so a folder added in one place has to be added in the other. It does not cover the `workers.dev` addresses, which count towards the same limit.

### The old address

The game moved from `kochi-metro.siddharthshiv2798.workers.dev` to [metrodriving.in](https://metrodriving.in). Browsers keep saved progress by address, so the same Worker hands it over ([oldAddress.ts](worker/oldAddress.ts)):

- The old home page is now a tiny page that puts what is saved behind the `#` of the link to the new address and goes there. That part of a link is not sent to any server. The query, such as `?start=1&from=ALVA&to=EDAP`, and the code of a race room come along.
- Other pages get a 301 to the same path. Files are still served there, for games that were open during the move.
- The new address checks what arrives, as anyone can make such a link, and keeps the better of the two if there is progress already ([carry.ts](src/carry.ts)). Before anything of the player's is replaced, the browser asks them. Opening the old address again later changes nothing that is newer. A No to cookies comes along; a Yes is asked for again.

A new thing saved in the browser must be added to `carry.ts` only if it should follow players from the old address. This applies to that exact host name only, not to previews or the copy with everything open. For it, the Worker runs on every path except the folders named in `run_worker_first` in `wrangler.jsonc`. A new folder of large or many files should be added there and to the rule under [The daily limit](#the-daily-limit).

To try a race on one computer, set `MULTIPLAYER_OPEN` to true, run the Worker beside the game and open two windows:

```bash
npx wrangler dev --port 8787 --compatibility-date 2026-10-19
```

```bash
npm run dev
```

### Search engines and links

The page that phones get is in [index.html](index.html) itself, so search engines can read it without running scripts. Its style is [src/page.css](src/page.css), which [404.html](404.html) uses too. A new page to read goes in `PAGES` in [vite.config.ts](vite.config.ts) and in [public/sitemap.xml](public/sitemap.xml), with its own title, description and canonical link. The six guides in `guide/` are such pages, served at `/guide/blue-line` and so on. They are plain files with [src/guide.css](src/guide.css) on top; [guides.test.ts](src/__tests__/guides.test.ts) fails when a station, distance, train, challenge, key or level in them no longer matches the game. What they say about the real Pink Line and airport proposal carries the date it was checked, and needs a look now and then. After a change, set the date under the heading and the page's `<lastmod>` in the sitemap to the same day. The front page has its date at the foot and in its structured data. The copy with everything open goes without them. `tools/share-card/make.sh` makes the picture that links show. The copy with everything open names no public address and asks not to be indexed.

### Visitor counts

The public build loads Google Analytics and Microsoft Clarity ([analytics.ts](src/analytics.ts)). Their ids are not in the repository. Put them in `.env.production`, which git ignores, or set them as build variables where the game is built:

```bash
VITE_GOOGLE_ID=G-XXXXXXXXXX
VITE_CLARITY_ID=xxxxxxxxxx
```

A service without an id is left out, and the build says so. The copy with everything open has neither, and nothing is counted on `localhost`.

Neither service is loaded before the player presses Allow in a small notice ([cookieNotice.ts](src/ui/cookieNotice.ts)). It comes before the story on a first visit, above the last line of the home page for players who are not new, and on the page that phones get. **Cookie choices**, in the last line of the home page, asks again; No thanks then also removes the cookies.

### A copy with everything open

For yourself: every route and challenge is open from the start, the first day does not play, and phones get the touch controls instead of a page to read. The public game is not changed.

```bash
npm run dev:unlocked   # http://localhost:5174
```

`npm run build:unlocked` puts the same thing as plain files in `dist-unlocked/`, apart from the public build in `dist/`. To host it as a second Worker, with its own address:

```bash
npm run build:unlocked && npx wrangler deploy --name kochi-metro-unlocked --assets dist-unlocked
```

Anyone with that address can open it, unless you put Cloudflare Access in front.

## Controls

| Key | Action |
| --- | --- |
| `K` | Turn the key (rides from Muttom Yard start switched off) |
| `W` / `↑` | Power up |
| `S` / `↓` | Brake |
| `X` | Coast (neutral) |
| `R` | Reverse / set-back (when stopped) |
| `Space` | Emergency brake |
| `E` | Open / close doors |
| `A` | Toggle ATO autopilot |
| `C` | Cycle camera (`Cab` / `Chase` / `Trackside`) |
| `←` / `→` | Look around in cab |
| `V` | Look down at the desk, or ahead again |
| `1` / `2` | At JLN Stadium: Blue Line to Aluva / Pink Line to Infopark |
| `H` | Horn (hold) |
| `M` | Mute audio |
| `G` | Open / close the offline satellite map (regular runs) |
| `Esc` | Pause / resume |

## Data pipeline

- `scripts/build-track-data.ts` (`npm run build-data`) — cleans OSM GeoJSON and merges DPR curves and grades.
- `scripts/fetch-osm-corridor.py` — fetches OSM buildings, roads, waterways, and parks along the corridor.
- `scripts/fetch-osm-yard.py` — pulls Muttom Yard track centrelines from OSM.
- `scripts/build-aluva-north.py` — builds the highway, bridges, and Periyar north of Aluva from OSM.
- `scripts/build-nh544.py` — builds the course of NH 544 between Aluva and Kalamassery from OSM.
- `scripts/build-railway-data.py` — builds Indian Railways lines, platforms, and stations from OSM.
- `scripts/fetch-geo-layers.py` — bakes Copernicus GLO-30 DEM, ESA WorldCover 10 m, and Microsoft ML building footprints into `public/data/`.
- `tools/people/latha.py` — renders the stills of Latha for the first day and the result screen (Blender 5).
- `scripts/build-satellite-map.sh` — color-composites Sentinel-2 imagery into an offline Web Mercator tile pyramid (requires GDAL).
- `tools/people/run.sh` — rebuilds the passenger and guard meshes, and the finer heads for close-ups (requires Blender 5).
- `tools/share-card/make.sh` — makes the picture for links to the game (needs Google Chrome and ffmpeg).
- `scripts/build-platform-pa.py` — makes the home page's chime and platform announcements (needs numpy, ffmpeg and `uvx edge-tts`).

## Data & licenses

Bundled open datasets in `public/data/`:

- OpenStreetMap (`relation/7752157`: 3,762 buildings, 1,744 roads, 13 waterways, 32 parks; plus railway and yard tracks)
- © OpenStreetMap contributors, ODbL: surroundings of the Pink Line (`public/data/pink_corridor.json`: 1,861 buildings, 1,192 road pieces, 17 waters, 61 green areas, made by `scripts/build-pink-corridor.ts`)
- Microsoft Global ML Building Footprints (337 deduplicated footprints)
- Copernicus GLO-30 DEM (`-2 m` to `79 m`)
- ESA WorldCover 10 m 2021 v200
- Sentinel-2C true-color offline tile pyramid of the Kochi region (acquired 2026-11-23; `public/data/kochimetro_satellite_tiles/`)
- Live weather from [Open-Meteo.com](https://open-meteo.com/)

### Pink Line sources

Station names, distances, curves, gradients, and structures follow public documents:

- Kochi Metro Rail Limited, [Detailed Project Report (Revised), February 2018](https://kochimetro.org/wp-content/uploads/2026/06/DPR&AAR-Kochi_Metro_Phase_II_Corridor-%20JLN_Stadium%20_to_Infopark_via_Kakkanad.pdf)
- [EIA Due Diligence Report, January 2024](https://www.aiib.org/en/projects/details/2023/_download/India/EDDR-Final-R1-31-01-24.pdf) and [tender notice KBC-3, September 2023](https://www.aiib.org/en/opportunities/business/project-procurement/_download/India/1.SPN-01.09.2023-NIT.pdf), published by AIIB
- JLN Stadium platforms, tracks, and flyover: [Metro Rail News](https://metrorailnews.in/kochi-metro-jln-stadium-interchange-pink-line/), [Swarajya](https://swarajyamag.com/news-brief/jln-stadium-confirmed-as-key-transfer-point-between-kochi-metros-blue-and-pink-lines-from-august-2027), [Urban Acres](https://urbanacres.in/kochi-metro-pink-line-to-make-jln-stadium-a-key-interchange-ua74fa4103bf7d7bfb/)
- Structures: Swarajya on the [steel span at Palarivattom](https://swarajyamag.com/news-brief/kochis-palarivattom-flyover-to-soar-over-metro-viaduct-in-edappallyaroor-highway-upgrade-nhai-revises-plan) and the [U-girders](https://swarajyamag.com/news-brief/kochi-metro-begins-girder-installation-on-palarivattomkakkanad-extension)

The centreline, turn directions, levels at JLN Stadium and Alinchuvadu, and the 18.5 minute trip are estimates made for this game. They are not from KMRL. Trains keep to the left, as on the real line.

### JLN Stadium sources

The stadium's outline is from OpenStreetMap. Its look, the shops, the arch, and the football are drawn in code after a [short film of Stadium Road](https://www.instagram.com/p/DTcRHNjEgaQ/), Google Maps and Street View, and published aerial photos; none of those pictures are in the game. Heights and sizes are judged by eye, and shop positions are approximate. Shop and club names belong to their owners, who have no link to this project.

### Challenge sources

The challenges are inspired by reported events, retold with invented people, times and numbers. The articles they draw on are listed under Sources on the challenges page (in [registry.ts](src/challenges/registry.ts)). The Water Metro boats are drawn in code after photos, without logos; none of the photos are in the game.

Original code, shaders, procedural 3D geometry, textures, and docs are licensed under **GPL-3.0-or-later** — see [LICENSE](LICENSE). Third-party data, npm dependencies, trademark notes, and TTS audio notices are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
