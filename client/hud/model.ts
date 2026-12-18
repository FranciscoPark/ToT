import { COLS, GARBAGE, GARBAGE_DANGER, suddenDeathStage, VISIBLE_ROWS, type PlayerId, type PlayerView, type RoundStanding, type TargetMode, type VisibleBoard } from '../../shared/index.ts';
import { rankPlayers } from '../lobby/rank.ts';
import type { Tally } from '../lobby/tally.ts';
import { graceLeftMs } from '../net/connection.ts';
import type { ClientState } from '../store/store.ts';

/*
 * Pure view models for the versus HUD: everything the components draw is computed here from a ClientState (and a
 * clock reading where time matters), so the tests feed fake states and the components stay thin.
 */

/** Opponents shown on the left rail; the rest (up to 3) go right. */
export const LEFT_SLOTS = 2;
export const RIGHT_SLOTS = 3;

export interface OpponentVM {
  id: PlayerId;
  name: string;
  wins: number;
  /** Number key (1-5) that targets this opponent; null for a spectator's view or past 5. */
  hotkey: number | null;
  cells: VisibleBoard | null;
  pending: number;
  connected: boolean;
  /** Final place this round when out, else null. */
  place: number | null;
  /** I am aiming at this one (thick outline). */
  isTarget: boolean;
  /** This one is aiming at me (small arrow). */
  targetsMe: boolean;
  /** Name of the player this one aims at (spectator labels). */
  aimsAt: string | null;
}

/** The slices of the store the rails read (components subscribe to just these, so a board update elsewhere or a
 * `local` publish never re-renders them). */
export type RailState = Pick<ClientState, 'room' | 'round' | 'me' | 'boards' | 'targets' | 'places'>;

/** Players taking part in the round, by seat (the room's seated players when no round is known yet). */
function participants(s: RailState): PlayerView[] {
  const players = [...(s.room?.players ?? [])].sort((a, b) => a.seat - b.seat);
  const inRound = s.round?.players;
  return inRound ? players.filter((p) => inRound.includes(p.id)) : players.filter((p) => !p.waiting);
}

export function isSpectator(s: Pick<ClientState, 'me'>): boolean {
  return s.me?.spectator ?? false;
}

/**
 * I have a seat but no part in the round on screen: I joined mid-round (I play from the next one), or I did not
 * press ready before the match started (I sit the match out). Such a player watches like a spectator. With no round
 * known yet only a waiting late joiner sits out (joined during a round result, when there is no snapshot): a round
 * player whose page just reloaded has no round until the resume lands and keeps its own field.
 */
export function sitsOut(s: Pick<ClientState, 'me' | 'round' | 'room'>): boolean {
  const me = s.me;
  if (!me || me.spectator) return false;
  if (!s.round) return meView(s)?.waiting ?? false;
  return !s.round.players.includes(me.id);
}

/** Why I sit out, for the note over the watch wall: 'nextRound' (late joiner) or 'match' (not ready at the start). */
export function sitOutReason(s: Pick<ClientState, 'me' | 'round' | 'room'>): 'nextRound' | 'match' | null {
  if (!sitsOut(s)) return null;
  return meView(s)?.waiting ? 'nextRound' : 'match';
}

/** Everyone but me (everyone for a spectator), in seat order, as the rails draw them. */
export function opponents(s: RailState): OpponentVM[] {
  const meId = s.me?.id;
  const names = new Map((s.room?.players ?? []).map((p) => [p.id, p.name]));
  const mine = meId ? s.targets[meId] ?? null : null;
  let key = 0;
  return participants(s)
    .filter((p) => p.id !== meId)
    .map((p) => {
      const board = s.boards[p.id];
      const aim = s.targets[p.id] ?? null;
      const place = s.places[p.id] ?? null;
      return {
        id: p.id,
        name: p.name,
        wins: p.wins,
        hotkey: !isSpectator(s) && !sitsOut(s) && ++key <= 5 ? key : null,
        cells: board?.cells ?? null,
        pending: board?.pending ?? 0,
        connected: p.connected,
        place,
        isTarget: mine === p.id && place === null,
        targetsMe: !!meId && aim === meId && place === null,
        aimsAt: aim ? names.get(aim) ?? null : null,
      };
    });
}

export function railOpponents(s: RailState, side: 'left' | 'right'): OpponentVM[] {
  if (isSpectator(s) || sitsOut(s)) return [];
  const all = opponents(s);
  return side === 'left' ? all.slice(0, LEFT_SLOTS) : all.slice(LEFT_SLOTS, LEFT_SLOTS + RIGHT_SLOTS);
}

/** SVG path data for the filled cells of a board (y = 0 is the bottom row; row runs are merged). */
export function boardPath(cells: VisibleBoard | null): string {
  if (!cells) return '';
  let d = '';
  for (let y = 0; y < VISIBLE_ROWS; y++) {
    const row = VISIBLE_ROWS - 1 - y;
    let x = 0;
    while (x < COLS) {
      if (!cells[y * COLS + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < COLS && cells[y * COLS + x]) x++;
      d += `M${start} ${row}h${x - start}v1h-${x - start}z`;
    }
  }
  return d;
}

/** Cell list for the coloured spectator board: [x, row from top, cell kind]. */
export function filledCells(cells: VisibleBoard | null): [number, number, number][] {
  const out: [number, number, number][] = [];
  if (!cells) return out;
  for (let y = 0; y < VISIBLE_ROWS; y++) for (let x = 0; x < COLS; x++) if (cells[y * COLS + x]) out.push([x, VISIBLE_ROWS - 1 - y, cells[y * COLS + x]]);
  return out;
}

export const isGarbageCell = (c: number) => c === GARBAGE;

// -- Mine ------------------------------------------------------------------------------------------------------

export function meView(s: Pick<ClientState, 'room' | 'me'>): PlayerView | null {
  return s.room?.players.find((p) => p.id === s.me?.id) ?? null;
}

/** My place when I am out this round (by the server's `dead` message, or my own board topping out). */
export function myPlace(s: Pick<ClientState, 'me' | 'places'>): number | null {
  const id = s.me?.id;
  if (!id) return null;
  return s.places[id] ?? null;
}

export type OutState = Pick<ClientState, 'me' | 'places'> & { local: { dead: boolean } };

export function iAmOut(s: OutState): boolean {
  return !isSpectator(s) && (s.local.dead || myPlace(s) !== null);
}

/** The link has been down past the grace: the badge's countdown (badgeOf) reads 0 s at this same moment. */
export function graceOver(c: ClientState['conn'], now: number): boolean {
  return graceLeftMs(c, now) === 0;
}

/**
 * Whether my own board stops taking input although it did not top out: the server counted me out (my place is
 * known), or the link has been down past the grace, so the server counts me out without hearing from me
 * (decision #25). `wasHeld` is the previous answer: once past the grace it holds through the reconnect (the link is
 * back before the server's verdict arrives) until a `resume` snapshot lists me alive (resumeKeepsMe), or a new
 * round starts. The server may notice the drop up to a heartbeat timeout later than I do, so its grace can still be
 * running when mine is over.
 */
export function heldOut(wasHeld: boolean, s: Pick<ClientState, 'conn' | 'me' | 'places'>, now: number): boolean {
  if (isSpectator(s)) return false;
  return myPlace(s) !== null || wasHeld || graceOver(s.conn, now);
}

/** A `resume` snapshot of this same round that still has me alive: the server's grace had not run out. A resume
 * without a round (the round is over) or of another round says nothing about this one. */
export function resumeKeepsMe(msg: { round: { round: number; alive: PlayerId[] } | null }, round: number, me: PlayerId): boolean {
  return !!msg.round && msg.round.round === round && msg.round.alive.includes(me);
}

/** After my elimination: how long the KO and my rank stay on my own (dead) board before the watching layout. */
export const KO_BEAT_MS = 1800;

/** True while my elimination should show (this round is on or its result is up); false for spectators. */
export function outThisRound(s: OutState & Pick<ClientState, 'room'>): boolean {
  const phase = s.room?.phase;
  return (phase === 'playing' || phase === 'roundEnd') && iAmOut(s);
}

/**
 * What leaving the room now costs me, for the leave dialog's wording. 'round': I am still in this round (countdown
 * or playing), so the server puts me out of it at once. 'match': I hold a seat but am not in a live round (out
 * already, waiting for the next round, or between rounds). 'watch': I am a spectator.
 */
export type LeaveKind = 'round' | 'match' | 'watch';

export function leaveKind(s: OutState & Pick<ClientState, 'room' | 'round'>): LeaveKind {
  if (isSpectator(s)) return 'watch';
  const phase = s.room?.phase;
  const inRound = !!s.me && !!s.round?.players.includes(s.me.id);
  return (phase === 'countdown' || phase === 'playing') && inRound && !iAmOut(s) ? 'round' : 'match';
}

/** The boards of a watching layout: live players first (seat order), then the eliminated, best place first. */
export function watchOrder<T extends { place: number | null }>(list: T[]): T[] {
  const live = list.filter((o) => o.place === null);
  const out = list.filter((o) => o.place !== null).sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
  return [...live, ...out];
}

export interface MeterVM {
  pending: number;
  danger: boolean;
  /** 0-1 of the meter height (it tops out at 20 queued lines). */
  fill: number;
}

export const METER_MAX = 20;

export function meterOf(pending: number): MeterVM {
  const n = Math.max(0, Math.floor(pending));
  return { pending: n, danger: n > GARBAGE_DANGER, fill: Math.min(n, METER_MAX) / METER_MAX };
}

// -- Top bar ---------------------------------------------------------------------------------------------------

/** 0:00 / 12:34 (a round is minutes long; never negative). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Elapsed ms of the round at local time `now`; frozen at the winner's survival time once the round has ended. */
export function elapsedMs(s: Pick<ClientState, 'room' | 'round' | 'roundEnd'>, now: number, toLocal: (serverMs: number) => number): number {
  const re = s.roundEnd;
  if (s.room?.phase === 'roundEnd' && re && re.round === s.round?.round) return Math.max(0, ...re.standings.map((x) => x.survivedMs));
  if (!s.round || s.room?.phase === 'countdown') return 0;
  return Math.max(0, now - toLocal(s.round.startAt));
}

export interface TopBarVM {
  code: string;
  round: number;
  clock: string;
  stage: number;
  /** Targeting modes I can pick from (empty when there is nothing to choose or I only watch). */
  modes: TargetMode[];
  mode: TargetMode | null;
}

export type TopState = Pick<ClientState, 'room' | 'round' | 'me' | 'places'> & { local: { dead: boolean } };

/** Sudden-death stage shown in the bar: only while a round is on (or just ended). */
export function stageFor(phase: string | undefined, elapsed: number): number {
  return phase === 'playing' || phase === 'roundEnd' ? suddenDeathStage(elapsed) : 0;
}

export function topBarOf(s: TopState, elapsed: number): TopBarVM {
  const me = meView(s);
  const allowed = s.round?.settings.allowedTargeting ?? s.room?.settings.allowedTargeting ?? [];
  const canPick = !!me && !isSpectator(s) && !sitsOut(s) && allowed.length > 1 && !iAmOut(s);
  return {
    code: s.room?.code ?? '',
    // The round of this match (room.round is an id that counts on across matches).
    round: s.room?.matchRound ?? s.room?.round ?? 0,
    clock: formatClock(elapsed),
    stage: stageFor(s.room?.phase, elapsed),
    modes: canPick ? allowed : [],
    mode: me?.targetMode ?? null,
  };
}

export type BadgeVM = { kind: 'ok'; rttMs: number; quality: 'good' | 'fair' | 'poor' } | { kind: 'connecting' } | { kind: 'reconnecting'; seconds: number } | { kind: 'lost' } | { kind: 'idle' };

export function badgeOf(s: Pick<ClientState, 'conn'>, now: number): BadgeVM {
  const c = s.conn;
  switch (c.status) {
    case 'connected':
      return { kind: 'ok', rttMs: c.rttMs, quality: c.rttMs < 100 ? 'good' : c.rttMs < 250 ? 'fair' : 'poor' };
    case 'reconnecting':
      return { kind: 'reconnecting', seconds: Math.ceil(graceLeftMs(c, now)! / 1000) };
    case 'lost':
      return { kind: 'lost' };
    case 'connecting':
      return { kind: 'connecting' };
    default:
      return { kind: 'idle' };
  }
}

// -- Overlays --------------------------------------------------------------------------------------------------

export type OverlayVM =
  | { kind: 'none' }
  | { kind: 'countdown'; n: number }
  | { kind: 'go' }
  | { kind: 'round'; rows: RankRow[]; winner: string | null; nextInSec: number | null; matchOver: boolean }
  | { kind: 'match'; winner: string; rows: RankRow[] };

export interface RankRow {
  id: PlayerId;
  /** null: not known any more (left the room before this client learnt the name); shown as "(left)". */
  name: string | null;
  place: number;
  sent: number;
  wins: number;
  me: boolean;
}

const GO_MS = 700;

/** A player's nickname: from the room view, else from the round they played (they may have left since). */
function nameIn(s: Pick<ClientState, 'room' | 'round'>, id: PlayerId): string | null {
  return s.room?.players.find((p) => p.id === id)?.name ?? s.round?.names?.[id] ?? null;
}

function rowsOf(s: Pick<ClientState, 'room' | 'me' | 'round'>, standings: RoundStanding[], wins: Record<PlayerId, number>): RankRow[] {
  return [...standings]
    .sort((a, b) => a.place - b.place)
    .map((r) => ({ id: r.player, name: nameIn(s, r.player), place: r.place, sent: r.sent, wins: wins[r.player] ?? 0, me: r.player === s.me?.id }));
}

/** Final match table: by wins, then average round placement, then lines sent (lobby/rank.ts). */
function matchRows(s: Pick<ClientState, 'room' | 'me'>, history: Tally, wins: Record<PlayerId, number>): RankRow[] {
  const players = [...(s.room?.players ?? [])].sort((a, b) => a.seat - b.seat);
  return rankPlayers(players.map((p) => ({ id: p.id, name: p.name, wins: wins[p.id] ?? 0, places: history.places[p.id] ?? [], sent: history.sent[p.id] ?? 0 }))).map((r) => ({
    id: r.id,
    name: r.name,
    place: r.rank,
    sent: r.sent,
    wins: r.wins,
    me: r.id === s.me?.id,
  }));
}

export function overlayOf(s: Pick<ClientState, 'room' | 'round' | 'me' | 'roundEnd' | 'matchEnd'>, now: number, toLocal: (serverMs: number) => number, history?: Tally): OverlayVM {
  const phase = s.room?.phase;
  const nameOf = (id: PlayerId) => nameIn(s, id) ?? '?';
  if (s.matchEnd && (phase === 'roundEnd' || phase === 'matchEnd')) {
    const re = s.roundEnd;
    return { kind: 'match', winner: nameOf(s.matchEnd.winner), rows: history && history.rounds > 0 ? matchRows(s, history, s.matchEnd.wins) : re ? rowsOf(s, re.standings, s.matchEnd.wins) : [] };
  }
  if (phase === 'countdown' && s.round) {
    const left = toLocal(s.round.startAt) - now;
    if (left > 0) return { kind: 'countdown', n: Math.max(1, Math.ceil(left / 1000)) };
  }
  if (phase === 'playing' && s.round) {
    const since = now - toLocal(s.round.startAt);
    if (since >= 0 && since < GO_MS && !s.round.resumed) return { kind: 'go' };
  }
  if (phase === 'roundEnd' && s.roundEnd && s.roundEnd.round === s.room?.round) {
    const re = s.roundEnd;
    return {
      kind: 'round',
      rows: rowsOf(s, re.standings, re.wins),
      winner: re.winner ? nameOf(re.winner) : null,
      nextInSec: re.nextAt ? Math.max(0, Math.ceil((toLocal(re.nextAt) - now) / 1000)) : null,
      matchOver: re.matchOver,
    };
  }
  return { kind: 'none' };
}
