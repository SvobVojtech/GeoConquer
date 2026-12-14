# GeoConquer

[![Tests](https://github.com/SvobVojtech/GeoConquer/actions/workflows/test.yml/badge.svg)](https://github.com/SvobVojtech/GeoConquer/actions/workflows/test.yml)

<img align="right" src=".github/images/patrol.webp" width="218" alt="A simulated patrol in Valencia with 12 green cells around Plaça de l’Ajuntament, covering 30,000 square metres">

GeoConquer turns a walk into a territory game. Start a patrol and walk into a **50 × 50 metre** square to claim it. Each new square adds 2,500 m² to your map. Zooming or panning leaves the grid in place.

**Solo · Android and web**

Earn 10 XP per new cell and level up every 100 XP. Collect 19 badges by building lines, blocks, rings and connected territories. To complete *Neighbourhood Explorer*, claim a centre cell and its four neighbours to the north, south, east and west.

**Arena · Web only**

Invite up to seven friends to a room. A new claim is protected for 30 seconds. After that, a rival can walk into the cell to take it. Each cell you hold scores 10 points, plus 5 if you captured it from another player.

## About the project

**Vojtěch Svoboda** and **Esther Gouyric-Laouenan** developed GeoConquer at the **Universitat Politècnica de València (UPV)** for *Aplicaciones Geoespaciales en Dispositivos Móviles* (Geospatial Applications on Mobile Devices), 2026–2027.

The first prototype placed a GPS marker on a Leaflet map of Valencia and saved visited cells on the device. Over eight weeks, the team added GPS quality checks, progression and spatial challenges. The Android app packages the solo game with Apache Cordova. A separate browser experiment, Arena, uses the same grid to let players compete over territory.

<br clear="right">

## Run locally

With Git and Node.js 22 installed, run the following commands. The web server uses only built-in Node.js modules.

```sh
git clone https://github.com/SvobVojtech/GeoConquer.git
cd GeoConquer
npm start
```

Open [localhost:8080](http://localhost:8080/), tap **Start patrol** and allow precise location. Keep the game in the foreground. Street maps need an internet connection, but the grid and solo claims still work if map tiles fail to load.

### Try it outside Valencia

The game accepts positions between 6°W (inclusive) and 0° (exclusive), from the equator to 84°N. To test from elsewhere, use a fresh browser profile and override geolocation in the browser's developer tools. In Chromium, open **More tools → Sensors** and choose a custom location. Use these coordinates in order, with reported accuracy of 50 m or better.

| Step | Latitude | Longitude | Expected result |
| --- | ---: | ---: | --- |
| Start a patrol | 39.470039 | -0.376535 | Claim the first cell and earn 10 XP |
| Move one cell east | 39.470026 | -0.375955 | Reach 20 XP and 5,000 m² |
| Return to the first cell | 39.470039 | -0.376535 | Stay at 20 XP |

Stop the patrol and clear the location override when done. Solo progress stays in local storage on that browser origin or Android installation.

### Play Arena with two browsers

1. Open the game in two separate browser profiles on the same server.
2. In the first profile, open **Arena**, enter a name and select **Create room**. Join with the room code in the second profile.
3. Start a patrol in each profile. Claim a cell in one profile, then enter it with the other after the protection period ends. Check **Standings** to see the score change.

For separate devices, serve the web app and API together over HTTPS so the browsers can request location access. Use one server process per state file.

| Server setting | Default | Purpose |
| --- | --- | --- |
| `GEOCONQUER_HOST` | `127.0.0.1` | Address to listen on |
| `GEOCONQUER_PORT` | `8080` | HTTP port |
| `GEOCONQUER_STATE_FILE` | `.geoconquer/arena.json` | Saved rooms, player names, session tokens and claims |

**Location privacy.** Arena sends cell IDs to the server. Room members can see claimed territory even with live sharing off. If you opt in to live sharing, your current cell is visible to the room and expires 12 seconds after the last update. Keep the state file private and outside `www/`. Arena is a prototype for trusted groups.

## How a location becomes a claim

1. The app checks the GPS fix. It must fall within the play area, be at most 30 seconds old and report accuracy of 50 m or better.
2. Proj4js converts longitude and latitude from WGS84 (EPSG:4326) to metres in ETRS89 / UTM zone 30N (EPSG:25830).
3. The grid divides easting and northing by 50 and rounds each down. The first example above falls in cell `14513_87444`. A second fix in that cell earns no extra solo XP.
4. The app converts the four corners back to geographic coordinates and draws the polygon over OpenStreetMap with Leaflet. The reward rules work directly with the cell IDs.

## Repository guide

| Path | What to look for |
| --- | --- |
| [www/index.html](www/index.html), [css/](www/css/), [assets/](www/assets/) | Shared interface, map styles and app icons |
| [app.js](www/js/app.js) | Patrol controls, GPS handling, map rendering and solo saves |
| [grid.js](www/js/grid.js) and [rewards.js](www/js/rewards.js) | Coordinate conversion, cell geometry, missions and badges |
| [www/js/arena.js](www/js/arena.js) | Browser client for rooms, claims, standings and live markers |
| [scripts/](scripts/) | Local HTTP server and Arena rules, scoring and persistence |
| [config.xml](config.xml) and [package.json](package.json) | Cordova settings, Android dependencies and npm commands |
| [tests/](tests/) and [GitHub Actions](.github/workflows/test.yml) | Node.js tests, browser scenarios and continuous integration |
| [licenses/](licenses/README.md) | Third-party licences, notices and map attribution |

## Build for Android

Use Node.js 22, JDK 17, Gradle, Android SDK Platform 35 and Build Tools 35.0.0. Set `JAVA_HOME` and `ANDROID_HOME` and put Gradle on your `PATH`. See the [Cordova Android guide](https://cordova.apache.org/docs/en/latest/guide/platforms/android/) for environment setup.

```sh
npm install -g cordova@12.0.0
npm ci
cordova prepare android --no-telemetry
cordova build android --debug --no-telemetry -- --packageType=apk
```

To install the debug build on a connected Android 7+ device with USB debugging enabled, run

```sh
adb install -r platforms/android/app/build/outputs/apk/debug/app-debug.apk
```

Edit the shared sources in `www/` and rebuild to update the Android app. On Windows, use `npm.cmd` and `cordova.cmd` if PowerShell blocks scripts.

## Tests

Run `npm test` to check grid geometry, missions, badges and Arena rules. GitHub Actions runs `npm ci` and `npm test` on pushes and pull requests.

For browser tests with simulated GPS, keep `npm start` running and open another terminal in the project root. Use a fresh server state for testing as the Arena scenario creates a room.

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/browser_test.py
python tests/arena_browser_test.py
```

## Licences and attribution

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). See [third-party licences and notices](licenses/README.md) for bundled components. The authors have not selected a licence for the original GeoConquer code.
