# ToT rules

[한국어](RULES.md) | English

> The numbers come from the code (`shared/constants.ts`). If this document and the code disagree, the code is right; update both together. A unit test checks the key numbers here against the code.

ToT is a falling-block puzzle for 2-6 friends who gather in one room with a room code. Clear lines to send garbage lines to your opponents; the last player standing wins the round.

## Board and pieces

The board is 10 cells wide and 20 cells tall. Above the visible rows there are 20 more hidden rows, and pieces appear there.

There are seven pieces: I, O, T, S, Z, J and L. They come in bags of seven (7-bag), shuffled; the same piece never appears twice within one bag. The server sends one seed per round, so every player gets the same piece order.

Pieces appear in columns 3-5 (I in 3-6, O in 4-5). Rotation is SRS with the standard wall-kick tables. There is no 180-degree rotation. The next 5 pieces are shown, and a ghost shows where the piece will land.

There is one hold slot, usable once per piece.

## Controls

| Key | Action |
|---|---|
| ← → | Move left / right |
| ↓ | Soft drop (gravity x 20, adjustable in settings) |
| Space | Hard drop |
| ↑ or X | Rotate clockwise |
| Z | Rotate counter-clockwise |
| C | Hold |
| 1 ~ 5 | Pick the opponent to attack (opponents other than you, in seat order) |
| 0 / 9 | Switch targeting to random / retaliate (only modes the room allows) |
| M | Mute sound |
| R or Enter | Restart in solo practice |

Key repeat defaults to DAS 167 ms and ARR 33 ms, adjustable in settings (DAS 50-400 ms, ARR 0-100 ms, soft drop 5-40x). With ARR 0 the piece goes straight to the wall. Movement, rotation and hold keys can be remapped in settings; keys 1-5 cannot.

### Touch controls (phones and tablets)

On a touch screen, or in a window narrower than 760 px, on-screen buttons appear under the board (portrait) or beside it (landscape). On a computer with a keyboard and a normal window nothing changes, and you can mix keyboard and touch.

| Button | Action |
|---|---|
| Left thumb: ◀ ▶ | Move left / right. Hold to repeat (same DAS/ARR as the keyboard, set on the settings screen) |
| Left thumb: ▼ | Soft drop (while held) |
| Right thumb: ↺ ↻ | Rotate counter-clockwise / clockwise |
| Right thumb: Hold | Hold |
| Right thumb: Drop (larger, set apart) | Hard drop |

- Hard drop never fires by accident: it fires when you lift your finger while still on the button after a short press (under about half a second). Sliding off the button, a long press or a cancelled touch does nothing. All other buttons act the moment you touch them.
- Multi-touch works: hold a direction with one thumb and tap rotate, hold or drop with the other.
- Choosing the target: tap an opponent's miniature board to aim at that player (same as keys 1-5; the host must allow manual targeting). The targeting button in the top bar shows the current mode (Random / Retaliate / Manual) and cycles Random, then Retaliate (only modes the room allows).
- During a round the page does not scroll, zoom or select text. The screen stays awake when the browser supports it (Wake Lock; some browsers need https, otherwise it is skipped silently). Sound starts after the first touch.
- If you switch apps or lock the phone, the game reconnects by itself and you continue in the same seat if you are back within the 10 seconds described in "If the connection drops". Rotating the phone loses nothing: in portrait the opponents' boards sit in a row above yours; in landscape they sit in the two top corners and the buttons in the bottom corners.

## Fall speed

At level 1 a piece falls one row per 1000 ms. It gets faster with level: level 2 is 793 ms, 3 is 618 ms, 4 is 473 ms, 5 is 355 ms, 6 is 262 ms, 8 is 135 ms, 10 is 64 ms. The maximum level is 15.

A piece that touches down locks after 500 ms. Moving or rotating on the ground restarts the 500 ms, up to 15 times per piece. Reaching a lower row resets that count.

All timing is measured from the start of the round. If a tab is in the background for a moment, the game catches up when you return.

## Attack

Clearing lines sends garbage lines to opponents.

| Lines cleared | Garbage lines sent |
|---|---|
| 1 | 0 |
| 2 | 1 |
| 3 | 2 |
| 4 | 4 |

**Combo.** On the n-th lock in a row that clears lines, you send +1 extra for n = 2-3, +2 for n = 4-5, and +3 for n = 6 or more.

**Back-to-back.** A four-line clear right after another four-line clear sends +1 extra. A 1-3 line clear breaks the chain; a lock that clears nothing does not.

**T-spin (room option, off by default).** When on, clearing lines by rotating a T piece into place counts as a T-spin. A T-spin single sends 2, double 4, triple 6. A mini T-spin sends 0 for one line and 1 for two. T-spins and minis also count for back-to-back. When off, they count as ordinary line clears.

**Order of calculation.** Base value plus combo plus back-to-back; if that is 1 or more, add the sudden-death stage (below). Then your own queue is reduced, and what is left is sent to the opponent.

## Receiving garbage

An attack is a number of lines and one empty column, chosen at random by the server.

Received attacks do not rise at once; they queue. The gauge on the left of the board shows the queue and turns red above 8 lines.

- Clearing lines reduces the queue from the front before anything is sent. This is your defence.
- If you lock a piece without clearing a line, up to 8 queued lines rise from the bottom, from the front of the queue. The rest keeps waiting.
- If rising garbage pushes blocks above the top of the board, you are out.

## Targeting

| Mode | Target |
|---|---|
| Random (default) | A random living opponent for each attack |
| Retaliate | The player who attacked you last; random if they are out or there is none |
| Pick | The opponent you chose with keys 1-5 (opponents other than you, in seat order) or, on touch, by tapping their board; random if they are out |

The host chooses which modes are allowed (all three by default). Each player picks among the allowed ones. With two players alive, you always attack each other. The opponent you target has a thick outline on their board, and opponents targeting you show a small arrow.

## Elimination and winning

You are out when the spot for the next piece is blocked. You are also out for the round if you stay disconnected for 10 seconds (your seat and wins stay).

The last player left wins the round. If the last two go out at the same moment and nobody remains, the round has no winner and no win is awarded. The first to reach 3 round wins (the host can set 1-5) wins the match.

## Sudden death

At 2:00 into a round, sudden death starts, and its stage goes up by one every 30 seconds (stage 2 at 2:30, stage 3 at 3:00).

- Fall speed: the level becomes 1 + the stage (at most 15).
- Garbage: every attack of 1 or more lines gets the stage number added. An attack of 0, like a single line clear, stays 0.

## Handicap

The host sets it per player. Sending and receiving are separate, each with three steps: off / 75% / 50% (50% alone overshoots, so a 75% step was added). Fractions are carried over per player, so at 50% two single-line attacks become 0 and 1 lines, and at 75% four single-line attacks become 0, 1, 1 and 1. The sender's multiplier is applied first, then the receiver's.

## Rooms and matches

1. The host enters a nickname and presses **Create room**, which gives a 4-character room code and an invite link. Codes have no 0, O, 1, I or L, so they are easy to read aloud. A nickname is 1-12 characters and must be unique in the room.
2. Friends open the link, or enter the code and pick a nickname. A room holds up to 6 players; if all seats are taken you join as a spectator.
3. In the waiting room everyone presses **Ready**. The host sets wins (1-5, default 3), the allowed targeting modes, the T-spin option and per-player handicap. When 2 or more players are ready, the host can press **Start**. Players who are not ready watch the whole match (only someone who joins mid-match plays from the next round).
4. After a 3-second countdown everyone starts at the same moment. When a round ends, the standings and lines sent are shown for 5 seconds, then the next round starts (same players, new seed).
5. When someone reaches the win count, the final results appear. Players who press **Play again** return as ready; when every seated player has, a new match starts at once. The host can start from the waiting room at any time.

## Spectators, late joiners and the host

- In the waiting room you can switch between watching and a seat (a seat only if one is free).
- If you join during a game, you watch the current round and play from the next one.
- When the host leaves, the next player in join order becomes host. If only spectators remain, the earliest spectator does.
- If everyone else leaves during a round, the player left wins it. If a match is down to one participant, the match ends and the room returns to the waiting room.
- When everyone has left and 10 seconds pass, the room is deleted. Rooms live only in the server's memory, so stopping the server removes them.

## If the connection drops

A dropped connection never ends the game. A notice shows that the game is reconnecting, and it reconnects by itself. Back within 10 seconds, you continue in the same seat on the same board. Reloading the page returns you to the same room and seat. Garbage sent and garbage received stay in step across drops and reconnects. After 10 seconds you are out for that round only. Your seat, nickname and wins are held until the match ends (2 minutes in the waiting room); the screen shows "out this round, reconnecting" and keeps reconnecting. When you are back you watch the current round from your seat and play from the next one with your wins intact. If you are still away when 2 rounds in a row end (counting the one you dropped in), the seat is released (so nobody piles up wins against an empty board) and you are offered to join again. If you closed the tab, open the invite link again and **Join** with the same nickname: you are back in the seat you dropped from (wins intact, the round in progress as above). It also means anyone on the room's network who types that nickname can take a disconnected seat. A connected player's nickname cannot be used. If you press **Leave** while the connection is down, the seat is not held: the leave reaches the server as soon as the link is back (also from the home screen or after a reload), and the seat and nickname are freed at that moment (mid-round, you are out of that round). Joining the same room again while that leave is still on its way waits for it (a few seconds at most), so you come back as a new player in a fresh seat. If the link does not come back within 10 minutes, the hold rules above apply. The host role moves on after 10 seconds. A link silent for 4 seconds is treated as dead and reconnected at once.
