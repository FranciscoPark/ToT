import { DEFAULT_SETTINGS } from '../shared/index.ts';
import type { BotClient } from './botClient.ts';
import type { MatchConfig, MatchResult } from './harness.ts';

/*
 * What must hold after every run, with or without faults:
 *   delivery   every attack a bot sent reached the room exactly once, every garbage message the server sent reached
 *              its bot exactly once (in process: counted at the room service; against a real server: no creation,
 *              no duplicates)
 *   rounds     each round has one set of standings agreed by every bot, one winner at most (a draw is allowed by
 *              the rules and counted, not failed), places 1..k without gaps
 *   match      it ends, with a winner who reached the win target first, and the wins add up
 */

/** Counts taken at the room service (in-process runs only). */
export interface DeliveryTap {
  attacksHandled: Map<string, { msgs: number; lines: number }>;
  garbageSent: Map<string, { msgs: number; lines: number }>;
}

export interface CheckInput {
  cfg: MatchConfig;
  bots: BotClient[];
  result: MatchResult;
  tap: DeliveryTap | null;
  graceMs: number;
  nameOf: (id: string | null | undefined) => string | null;
}

export function checkInvariants(x: CheckInput): string[] {
  const v: string[] = [];
  const { cfg, bots, result, tap } = x;
  const lost = (b: BotClient) => b.conn.state.status === 'lost';
  const outageMax = cfg.faults?.outageMs?.[1] ?? 0;
  const mayLose = !!cfg.faults?.disconnectMeanMs && outageMax >= x.graceMs;

  for (const b of bots) {
    if (lost(b) && !mayLose) v.push(`${b.name}: connection lost although outages stay under the grace period`);
    // `replaced` is the normal end of a socket that a reconnect superseded; with reordered frames a stale lobby
    // view can make the host start twice (`wrongPhase`), which the server rightly refuses.
    const bad = b.errors.filter((e) => e !== 'replaced' && !(cfg.faults?.reorder && e === 'wrongPhase'));
    if (bad.length) v.push(`${b.name}: server errors ${[...new Set(bad)].join(',')} [${b.errorNotes.slice(0, 3).join('; ')}]`);
  }
  const live = bots.filter((b) => !lost(b));

  if (!result.ended) v.push(`match did not end within ${Math.round(cfg.maxMatchMs ?? 0) / 1000 || 'the time limit'}s`);

  // --- delivery
  let dup = 0;
  let sentLines = 0;
  let receivedLines = 0;
  for (const b of bots) {
    for (const r of b.rounds.values()) {
      dup += r.duplicates;
      sentLines += r.attackSent;
      receivedLines += r.garbageReceived;
    }
  }
  if (dup > 0) v.push(`${dup} duplicate garbage message(s) delivered`);
  const slack = bots.length * Math.max(1, result.rounds.length);
  if (receivedLines > sentLines + slack) v.push(`garbage created from nothing: ${receivedLines} lines received, only ${sentLines} sent`);
  if (tap) {
    for (const b of live) {
      const id = b.me;
      if (!id) continue;
      const logs = [...b.rounds.values()];
      const attacks = { msgs: logs.reduce((a, r) => a + r.attacks, 0), lines: logs.reduce((a, r) => a + r.attackSent, 0) };
      const handled = tap.attacksHandled.get(id) ?? { msgs: 0, lines: 0 };
      if (handled.msgs !== attacks.msgs || handled.lines !== attacks.lines) {
        v.push(`${b.name}: sent ${attacks.msgs} attacks / ${attacks.lines} lines, server received ${handled.msgs} / ${handled.lines}`);
      }
      const got = { msgs: logs.reduce((a, r) => a + r.garbageMsgs, 0), lines: logs.reduce((a, r) => a + r.garbageReceived, 0) };
      const sent = tap.garbageSent.get(id) ?? { msgs: 0, lines: 0 };
      if (sent.msgs !== got.msgs || sent.lines !== got.lines) {
        v.push(`${b.name}: server sent ${sent.msgs} garbage messages / ${sent.lines} lines, received ${got.msgs} / ${got.lines}`);
      }
    }
  }

  // --- rounds
  const nums = result.rounds.map((r) => r.round);
  nums.forEach((n, i) => n !== i + 1 && i === nums.findIndex((m, j) => m !== j + 1) && v.push(`round numbers not contiguous: ${nums.join(',')}`));
  for (const r of result.rounds) {
    const firsts = r.standings.filter((s) => s.place === 1);
    if (firsts.length > 1) v.push(`round ${r.round}: ${firsts.length} winners`);
    if (r.winner && firsts[0]?.name !== r.winner) v.push(`round ${r.round}: winner ${r.winner} is not first in the standings`);
    if (!r.winner && firsts.length === 1) v.push(`round ${r.round}: standings have a first place but no winner`);
    const places = r.standings.map((s) => s.place).sort((a, b) => a - b);
    if (places.some((p, i) => p !== i + 1 && !(r.winner === null && i === 0 && p === 2))) v.push(`round ${r.round}: places ${places.join(',')} have a gap`);
    const views = live.map((b) => b.rounds.get(r.round)).filter((l) => l?.standings);
    const keys = new Set(views.map((l) => JSON.stringify([l!.winner, l!.standings])));
    if (keys.size > 1) v.push(`round ${r.round}: bots disagree on the result`);
  }

  // --- match
  const winsToMatch = cfg.settings?.winsToMatch ?? DEFAULT_SETTINGS.winsToMatch;
  const winners = new Set(live.map((b) => b.matchWinner).filter(Boolean));
  if (result.ended) {
    if (winners.size !== 1) v.push(`bots disagree on the match winner (${[...winners].join(',') || 'none'})`);
    const host = bots[0];
    const w = host.matchWinner;
    if (w && (host.wins[w] ?? 0) < winsToMatch) v.push(`match winner has ${host.wins[w]} wins, needs ${winsToMatch}`);
    const counted = new Map<string, number>();
    let reached: string | null = null;
    for (const r of result.rounds) {
      if (reached) v.push(`round ${r.round} was played after ${reached} had won the match`);
      if (r.winner) {
        const c = (counted.get(r.winner) ?? 0) + 1;
        counted.set(r.winner, c);
        if (c >= winsToMatch && !reached) reached = r.winner;
      }
    }
    for (const p of result.players) {
      const id = bots.find((b) => b.name === p.name)?.me;
      const reported = id ? (host.wins[id] ?? 0) : 0;
      if (reported !== (counted.get(p.name) ?? 0)) v.push(`${p.name}: ${counted.get(p.name) ?? 0} round wins in the results, server says ${reported}`);
    }
  }
  return v;
}
