# ToT

[한국어](README.md) | English

ToT (working title) is a 2-6 player versus falling-block puzzle game for PC browsers with a keyboard. One person runs a small server on their own computer, and friends gather in a room with a 4-character code. Clearing lines sends garbage lines to your opponents, and the last player standing wins the round. No accounts or outside services are needed; everything runs on your computer.

> Status: draft in progress. The shared base (rules engine, networking, server skeleton, app shell), gameplay and solo practice, the HUD and the lobby (home, waiting room, results, settings) are in this repository. The server's room state machine (start, rounds, attack delivery) and the simulation (bots) are still being built by parallel lanes, so until they merge, pressing Start in the waiting room may not begin a game. Solo practice (`/practice`) works now without a server.

## Quick start

You need [Node.js](https://nodejs.org/) 22.18 or newer. Node 24 LTS is recommended. The server runs TypeScript source directly with Node's type stripping, which older versions do not have. Google Chrome is only needed to run `npm run e2e`.

```sh
git clone https://github.com/FranciscoPark/ToT.git
cd ToT
npm install
```

To play with friends, build the app and start the host.

```sh
npm run host
```

`npm run host` serves the game page and the server together on port 5173. To use another port, run `PORT=8080 npm run host`. For development use `npm run dev` and open http://localhost:5173 (see Development below).

## Playing with friends

### On the same network

1. Run `npm run host` on your computer. When the build finishes it prints the addresses to open.

   ```
   ToT is hosting.

     This computer:   http://localhost:5173
     Same Wi-Fi:      http://192.168.0.10:5173
   ```

2. The first time, macOS asks whether node may accept incoming network connections. Click **Allow**. If you denied it, you can allow it again in System Settings > Network > Firewall > Options.
3. Open the `This computer` address in your browser, enter a nickname and click **Create room**. You get a 4-character room code and an invite link. Even if you opened the page as `localhost`, the invite link uses your Same Wi-Fi (LAN) address automatically.
4. Friends open the invite link, or enter the room code on the home screen, and type a nickname. Nicknames must be unique within a room.
5. In the lobby everyone clicks **Ready**. When at least 2 players are ready, the host starts the game. After a 3-second countdown everyone starts at the same moment.

Rooms live only in the server's memory. When you stop `npm run host`, the rooms are gone.

Guest and company Wi-Fi often block traffic between devices. If a friend cannot open the address, that may be why. To play with friends over the internet you need a tunnel such as `cloudflared`. This project does not install or set up a tunnel.

### Computer players (bots)

Filling empty seats with bots is being built by the simulation lane and has not merged into this repository yet. When it does, this section and `npm run sim` will be updated.

### If the connection drops

A dropped connection does not end the game. The screen shows a reconnecting notice and reconnects by itself. If you return within 10 seconds you continue in the same seat on the same board. After 10 seconds you are out for that round and rejoin from the next round.

## Controls

| Key | Action |
|---|---|
| ← → | Move left and right |
| ↓ | Soft drop (fall faster) |
| Space | Hard drop (drop and lock at once) |
| ↑ or X | Rotate clockwise |
| Z | Rotate counter-clockwise |
| C | Hold |
| 1 - 5 | Pick a target directly (opponents in seat order, not counting you) |

Keys and DAS/ARR/SDF can be changed on the settings screen. The **How to play** button on the home screen and in the waiting room shows the controls and the attack table.

## Rules in short

- The board is 10 wide and 20 tall. The 7 piece kinds come in bags of 7, and the seed is shared, so every player gets the same sequence.
- Clearing lines sends garbage lines to opponents: 1 for a double, 2 for a triple, 4 for a four-line clear. Combos and back-to-back four-line clears add more.
- Garbage you receive waits in a queue. When you clear lines, the queue shrinks first.
- You choose targeting from random, counter-attack, or picking a target with the number keys.
- The last player standing wins the round. The first to reach 3 wins (the host sets 1-5) wins the match.
- After 2:00 in a round, the fall speed and the lines you send rise every 30 seconds.

Full rules and numbers are in [docs/RULES.en.md](docs/RULES.en.md) (English) and [docs/RULES.md](docs/RULES.md) (Korean).

## Development

### Commands

| Command | What it does |
|---|---|
| `npm install` | Install |
| `npm run dev` | Game server (port 5174, restarts on change) and Vite dev server (port 5173, `/ws` proxied to the game server) together. Open http://localhost:5173 |
| `npm run host` | Build, then serve the page and the server together on one port (5173). Friends use the printed Same Wi-Fi address |
| `npm run typecheck` (= `npm run lint`) | Type-check with the three tsconfigs: shared, client, server |
| `npm test` | All unit tests (Vitest) |
| `npm run test:shared` / `test:server` / `test:client` / `test:sim` | Unit tests per folder |
| `npm run build` | Type-check, then bundle to `dist/` |
| `npm run e2e` | Browser checks in Google Chrome for every `e2e/*.e2e.mjs`, each file in its own process and port, in parallel. `E2E_ONLY=smoke` runs a subset, `E2E_SHARD=1/3` splits the files, `E2E_NO_BUILD=1` skips the build |
| `npm run sim -- --shard 1/4` | Simulation (being built by the sim lane) |

### Project layout

```
shared/    rules engine, rng, attack math, board snapshots, protocol and validators, reliable channel, transport (used by browser and server)
server/    Node server: connection hub, app, rooms
client/    React app: networking, store, screens, theme, settings, text (i18n)
sim/       bot-vs-bot simulation (in progress)
e2e/       browser checks with Chrome
docs/      PLAN.md (implementation plan and lane map), RULES.md / RULES.en.md (rules), DESIGN.md (design standards, not written yet)
```

The implementation plan, message protocol and lane map are in [docs/PLAN.md](docs/PLAN.md) (Korean). Design standards (`docs/DESIGN.md`) are not written yet. Anything decided differently from the original plan is recorded one item at a time in [decision_needed.md](decision_needed.md).

## License

[MIT](LICENSE)
