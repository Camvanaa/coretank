# CoreTank

CoreTank is a browser tank game based on diep.io. Choose a core, mount weapons in the hangar and enter Expedition. Fight monsters with a squad or face other players alone in the Colosseum.

Live: https://coretank.camvan.xyz · [中文](README.zh-CN.md)

![Gameplay](docs/screenshots/battle.png)

## Features

- 12 cores, each with an active and a passive skill
- Eight weapon rarities, crafting and a talent tree
- Loadouts saved to your account
- Nine cooperative zones and the Colosseum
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

Run `npm run build`. Start the account service with `node server/out/server.js` and the zones with `node server/out/server.js --expedition`. Use the same `CORETANK_DB` file for both. Set the zone supervisor's `PORT` to the main service's `EXPEDITION_PORT` (by default, the main port plus one).

Serve `client/out/` as static files. Proxy `/api/` and `/sandbox` to the main service. Route `/expedition/fields`, `/expedition/wastes`, `/expedition/ruins`, `/expedition/citadel`, `/expedition/colosseum`, `/expedition/stormheights`, `/expedition/frozensea`, `/expedition/firstforge`, `/expedition/anthill` and `/expedition/pyramid` to ten consecutive zone ports in that order.

Sandbox is for administrators only. Press Home, set the administrator password with `util_set_dev_password`, then run `sandbox` to create a room or `sandbox <code>` to join one. Use `sandbox leave` to return home.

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
