# sim: headless bots, simulation harness, balance report

Everything here runs on the shared engine and the wire protocol only (no DOM). `npm run sim -- help` lists the commands.

| Command | What it does |
| --- | --- |
| `npm run bots -- --room ABCD --count 5 --skill mid` | Fill seats of a room on a running server with bots (they ready up, play, rematch). Add `--host 192.168.0.5:5173`, `--faults lag`, or `--create` to make the room and print its code. |
| `npm run sim -- run --seeds 100 --jobs 4` | Balance report over 100 seeded matches in process on a virtual clock (a 15-minute match takes about a second). Exit code 1 on any invariant violation. |
| `npm run sim -- run --seeds 100 --shard 2/4 --out s2.json` | One shard; `npm run sim -- merge s1.json s2.json ...` merges them into the same summary. |
| `npm run sim -- run --faults brutal` | Same, with latency, jitter, reordering, loss and disconnects (`none lag lossy flaky brutal longcut`). |
| `npm run sim -- play --url ws://localhost:5173/ws --players 3` | One match over real WebSockets in real time with the same checks. |
| `npm run sim -- soak --url ws://localhost:5173/ws --rooms 4 --minutes 10 --faults flaky` | Several rooms of bots play back to back over real WebSockets for the given minutes; every match is checked. |

Skills: `low`, `mid`, `high` or `pps:mistake` (for example `2:0.05`).

Invariants checked after every run (`invariants.ts`): every attack a bot sent reached the room exactly once and every garbage message the server sent reached its bot exactly once; no duplicate garbage; one set of standings per round that every bot agrees on, at most one winner (a draw is counted, not failed); the match ends and its winner reached the win target first.

Layout: `bot.ts` placement search and skill, `botClient.ts` the protocol player (uses the browser `Connection`), `harness.ts` one match in process or against a URL, `faults.ts` fault plans, `vclock.ts` virtual clock, `report.ts` line-ups, shards and the summary, `cli.ts` commands, `mockRooms.ts` a simplified stand-in room service, used only with `--server mock` (the default is the real `server/rooms`, which takes a `Clock`). `balance-runs.sh` and `variant-runs.sh` are the runs behind `docs/BALANCE.md`.
