# ToT

[한국어](README.md) | English

**What:** a 2-6 player falling-block puzzle battle for friends who gather in one room with a room code (PC browser and keyboard, no accounts or outside services).
**Host:** one person runs `npm install`, then `npm run host`, opens the printed `Same Wi-Fi` address in a browser and creates a room.
**Friends:** friends on the same Wi-Fi open the invite link the host sends (or that address plus the 4-character room code) and type a nickname.

![A ToT versus match with six players: my board in the middle, five opponents' boards around it, and the incoming-garbage meter at the lower left](docs/screenshots/readme/game-en.png)

Docs: [Rules (RULES)](docs/RULES.en.md) · [Implementation plan (PLAN, Korean)](docs/PLAN.md) · [Balance (BALANCE)](docs/BALANCE.md) · [Review notes (REVIEW)](docs/REVIEW.md) · [Decision log (decision_needed, Korean)](decision_needed.md)

In ToT (working title) clearing lines sends garbage lines to your opponents, and the last player standing wins the round. Everything runs on your own computer, and it runs the same way on Windows, macOS and Linux.

## Screenshots

All pictures are the real game, taken mid-match against bots (`npm run shots` retakes them). The Korean README has the Korean-language versions.

![The waiting room: invite link, six seats and the match settings](docs/screenshots/readme/room-en.png)

**Waiting room.** Room code and invite link, each seat's ready state and send/receive handicaps, wins needed and how attacks pick a target, all on one screen.

![The home screen: nickname, create a room, join with a room code](docs/screenshots/readme/home.png)

**Home.** Type a nickname and create a room, or join with a code a friend sent. The language switch (한국어 / English) is at the lower right; the home screen above is shown in Korean.

![The same game screen in three themes, night, paper and neon, side by side](docs/screenshots/readme/themes.png)

**Three themes.** Night, paper and neon, chosen in Settings.

![The watching view after being knocked out: the other five boards, large](docs/screenshots/readme/watching.png)

**After a knock-out.** You keep watching the remaining boards at a larger size until the match ends.

![The round result table with rank, lines sent and wins](docs/screenshots/readme/result.png)

**Result.** Rank, lines sent and wins when a round ends.

<img src="docs/screenshots/readme/phone.png" alt="The game on a phone in portrait (390x844): five opponents on top, my board in the middle, touch buttons below" width="260">

**Phone.** On a phone on the same Wi-Fi the on-screen buttons do the controls.

## Quick start

**You need**

- [Node.js](https://nodejs.org/) **22.18 or newer** (24 LTS recommended). Check with `node -v` in a terminal (PowerShell or Command Prompt on Windows). The server runs TypeScript source directly with Node's type stripping, which is not on by default below 22.18. If your Node is too old, `npm install` tells you first.
- Git (or use **Code > Download ZIP** on the GitHub page and unzip it).
- A browser: current Chrome, Edge, Firefox or Safari. Phones and tablets play with on-screen buttons (step 5 under "Playing from a phone on the same Wi-Fi" below).

**Steps**

```sh
git clone https://github.com/FranciscoPark/ToT.git
cd ToT
npm install
npm run host
```

1. `npm install` takes a minute or two. Warnings such as `npm warn install-scripts ... fsevents` can be ignored.
2. `npm run host` builds the page, starts the server and prints addresses like these. Keep this window open while you play (`Ctrl+C` stops it).

   ```
   ToT is hosting.

     This computer:   http://localhost:5173
     Same Wi-Fi:      http://192.168.0.10:5173
   ```

3. In a browser on the host computer open the `This computer` address, type a nickname and click **Create room**. You get a 4-character room code and an invite link.
4. You need at least one more player to start. With no friends around, fill the seats with the **Computer players (bots)** below, or use `/practice` (the **Practice** button on the home screen) to play alone.

If the port is already taken, start on another one. This works the same in every shell:

```sh
npm run host -- --port 8080
```

## Playing with friends

### On the same network

1. Start the host as above. The first time, the operating system may ask whether node may accept incoming connections: **allow** it (see Troubleshooting).
2. Even if the host opens the `This computer` address, the invite link uses the Same Wi-Fi (LAN) address automatically. Click **Copy link** and send it to friends.
3. Friends open the link, or open the `Same Wi-Fi` address, enter the room code and a nickname. Nicknames must be unique within a room. Opening another browser profile or a private window lets you try two players alone.
4. In the lobby everyone clicks **Ready**. When at least 2 players are ready, the host clicks **Start**. After a 3-second countdown everyone starts at the same moment.
5. When a round ends the standings are shown and the next round follows. The first to reach the win count (3 by default) wins the match, and **Play again** starts a new one.

Rooms live only in the server's memory. When you stop `npm run host`, the rooms are gone. To play with friends over the internet you need a tunnel such as `cloudflared`. This project does not install or set up a tunnel.

### Computer players (bots)

Leave the host window running, open a **new terminal** in the project folder and run, with the room code:

```sh
npm run bots -- --room ROOMCODE --count 5 --skill mid
```

Bots join the room, ready up by themselves, play, and even press "play again". People just click **Ready** in the lobby and the host clicks **Start**. `--skill` is `low`, `mid`, `high` (or `pps:mistake-rate`, e.g. `2:0.05`) and `--count` is 1-5 (a room holds 6). If you run them on another computer or changed the port, add `--host 192.168.0.10:8080`. With `--create` the bots create the room first and print its code. `Ctrl+C` makes all bots leave. More commands (balance simulations and so on) are in [sim/README.md](sim/README.md).

| Option | Meaning |
| --- | --- |
| `--room ABCD` | The room code to join (the 4 characters shown in the waiting room) |
| `--count 5` | Number of bots. A room has 6 seats, so at most 5 next to you |
| `--skill low\|mid\|high` | Strength. `low` places 0.8 pieces per second with 25% mistakes, `mid` 1.6 with 10%, `high` 2.8 with 3%. You can also give `2:0.05` (pieces per second : mistake rate) |
| `--host 192.168.0.5:5173` | Server address (default `localhost:5173`); it can be another computer |
| `--create` | Create the room yourself and print its code (for bot-only tests) |
| `--faults lag` | Add latency, loss and disconnects on purpose (`lag lossy flaky brutal longcut`) |

### If the connection drops

A dropped connection does not end the game. The screen shows a reconnecting notice and reconnects by itself. If you return within 10 seconds you continue in the same seat on the same board. Reloading the page returns you to the same room and seat. After 10 seconds you are out for that round and rejoin from the next round.

## Playing from a phone on the same Wi-Fi

1. The host runs `npm run host` on a computer.
2. Friends open the printed `Same Wi-Fi` address (`http://192.168.x.x:5173`) in their phone browser, or open the invite link.
3. The phone and the computer must be on the same Wi-Fi, with no VPN, and the computer's firewall must allow the port. Some guest or office Wi-Fi isolates devices.
4. Plain http is fine. Wake Lock (keeping the screen on) may need https in some browsers; if so it is skipped silently and nothing breaks. Adding the page to the home screen is not required.
5. Touch buttons appear automatically on phones, tablets and narrow windows. Landscape gives a wider view of the opponents, portrait a taller own board. The controls are in **How to play** on the home screen.

## Troubleshooting

**The firewall asks on first start.** It is normal for the operating system to ask whether node may accept incoming connections. Friends can only join if you **allow** it.

- Windows: in the "Windows Defender Firewall has blocked some features of this app" window tick **Private networks** and click **Allow access**. If you missed it: Settings > Privacy & security > Windows Security > Firewall & network protection > Allow an app through firewall, and turn on Private for Node.js JavaScript Runtime.
- macOS: click **Allow** in the prompt. If you missed it: System Settings > Network > Firewall > Options, set node to allow.
- Linux: if a firewall such as `ufw` is on, open the port (for example `sudo ufw allow 5173/tcp`).

**Several `Same Wi-Fi` addresses, or none that fits.** Virtual adapters (VPN, VirtualBox, VMware, Docker, WSL) and link-local addresses are filtered out, and the rest are listed as `192.168.x.x`, then `10.x.x.x`, then `172.16-31.x.x`. Invite links use the first one. If friends cannot open it, send them another address from the list. If nothing is printed, check that you are on Wi-Fi or wired Ethernet. With a VPN on, turn it off and run `npm run host` again.

**A friend cannot open the address.** Check that they are on the same Wi-Fi (same router) and that you allowed the firewall prompt. Guest Wi-Fi, company, school and some public networks block traffic between devices. Try connecting everyone to the host's phone hotspot.

**`Port 5173 is busy`.** Something else (maybe another ToT) uses that port. Pick another one, for example `npm run host -- --port 5174`, and give friends the new address. With an environment variable instead: `PORT=5174 npm run host` on macOS/Linux, `$env:PORT=5174; npm run host` in PowerShell, `set PORT=5174&& npm run host` in Command Prompt.

**`npm install` says Node is too old.** Install 24 LTS from https://nodejs.org/ and open a new terminal. With nvm or fnm: `nvm install 24` (or `fnm install 24`), then `nvm use 24`.

**A blank or old page.** `npm run host` rebuilds every time you run it. Hard-reload the browser (`Ctrl+Shift+R`, `Cmd+Shift+R` on macOS).

**Supported browsers.** Current Chrome, Edge, Firefox and Safari (the CSS needs `:has()` and container queries: Chrome 105+, Firefox 121+, Safari 16+). Older browsers may break the layout.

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

On phones and tablets you play with on-screen buttons. The left thumb has ◀ ▶ (hold to repeat) and ▼; the right thumb has the two rotations, hold and drop. Drop acts when you lift your finger on the button. Tap an opponent's board to aim at them, and use the button in the top bar to switch between random and retaliate.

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
| `npm install` | Install (also checks the Node version) |
| `npm run dev` | Game server (port 5174, restarts on change) and Vite dev server (port 5173, `/ws` proxied to the game server) together. Open http://localhost:5173. To change ports use the environment variables `PORT` (page) and `TOT_SERVER_PORT` (server) |
| `npm run host` | Build, then serve the page and the server together on one port (5173). Friends use the printed Same Wi-Fi address. Port: `npm run host -- --port 8080` |
| `npm run serve` | Start the server without building (when `dist/` already exists) |
| `npm run typecheck` (= `npm run lint`) | Type-check with the three tsconfigs: shared, client, server |
| `npm test` | All unit tests (Vitest) |
| `npm run test:shared` / `test:server` / `test:client` / `test:sim` | Unit tests per folder |
| `npm run build` | Type-check, then bundle to `dist/` |
| `npm run e2e` | Browser checks in Google Chrome for every `e2e/*.e2e.mjs`, each file in its own process and port, in parallel. `E2E_ONLY=smoke` runs a subset, `E2E_SHARD=1/3` splits the files, `E2E_NO_BUILD=1` skips the build |
| `npm run sim -- run --seeds 100 --jobs 4` | Bot-vs-bot simulation and balance report (see [sim/README.md](sim/README.md)) |
| `npm run bots -- --room ABCD --count 5` | Fill a room on a running server with bots |

### Project layout

```
shared/    rules engine, rng, attack math, board snapshots, protocol and validators, reliable channel, transport (used by browser and server)
server/    Node server: connection hub, app, rooms
client/    React app: networking, store, screens, theme, settings, text (i18n)
sim/       bots and simulation (balance report, fill a room with bots)
e2e/       browser checks with Chrome
docs/      PLAN.md (implementation plan and lane map), RULES.md / RULES.en.md (rules), DESIGN.md (design standards), BALANCE.md (balance), REVIEW.md (review notes)
```

The implementation plan, message protocol and lane map are in [docs/PLAN.md](docs/PLAN.md) (Korean). Design standards are in [docs/DESIGN.md](docs/DESIGN.md). Anything decided differently from the original plan is recorded one item at a time in [decision_needed.md](decision_needed.md).

## License

[MIT](LICENSE)
