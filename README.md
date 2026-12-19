# CoreTank

CoreTank is a browser tank game based on diep.io. Players choose a core, mount weapons within the core's firepower limit, and play in FFA, 3v3 or sandbox mode.

Live: https://coretank.camvan.xyz · [中文](README.zh-CN.md)

![Gameplay](docs/screenshots/battle.png)

## Features

- 12 cores, each with an active and a passive skill
- 17 weapons, each with 5 tiers
- Hangar for placing weapons and assigning stats; loadouts are stored in the browser and can be shared as codes
- FFA (up to 30 players), 3v3 team deathmatch and private sandbox rooms
- English and Chinese interface; touch controls on mobile devices

<p>
  <img src="docs/screenshots/home.png" alt="Home screen" width="49%">
  <img src="docs/screenshots/hangar.png" alt="Hangar" width="49%">
</p>

## Controls

| Key | Action |
|---|---|
| WASD or arrow keys | Move |
| Mouse | Aim |
| Left click or Space | Shoot |
| F | Active skill |
| R | Toggle auto-turret fire |
| B | Open the hangar |
| Enter | Spawn |

The full list is available in the game.

## Running locally

Requires Node.js 22 or later.

```bash
npm ci
npm run dev
```

Then open http://127.0.0.1:18080.

## Deployment

Run `npm run build`, then start the server with `node server/out/server.js`. Serve `client/out/` as static files, and proxy `/api/` and the WebSocket paths `/ffa`, `/3v3` and `/sandbox` (including `/sandbox/<room code>`) to the server.

| Variable | Default | Description |
|---|---|---|
| `HOST` | `127.0.0.1` | Listen address |
| `PORT` | `8080` | Listen port |
| `TRUST_PROXY` | not set | Set to `1` to take the client address from the `X-Real-IP` header |
| `MATCH_LOG_DIR` | not set | Directory for match logs |
| `DEV_PASSWORD_HASH` | not set | SHA-256 hex digest of the admin password |
| `CORETANK_SOURCE_URL` | this repository | Source link shown in the game, read at build time |

## Repository

This repository contains the source code of each release deployed at https://coretank.camvan.xyz. Each release is tagged. Development takes place in a private repository, so pull requests cannot be merged here. Please report bugs and suggestions as issues.

## License

CoreTank is licensed under the GNU Affero General Public License v3.0 only. See [LICENSE](LICENSE) and [NOTICE](NOTICE). If you run a modified version, set `CORETANK_SOURCE_URL` to the location of its source code.

The server is based on [DiepCustom](https://github.com/ABCxFF/diepcustom) and the client on [diepAI](https://github.com/Camvanaa/diepAI).
