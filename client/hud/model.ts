import { COLS, GARBAGE, GARBAGE_DANGER, suddenDeathStage, VISIBLE_ROWS, type PlayerId, type PlayerView, type RoundStanding, type TargetMode, type VisibleBoard } from '../../shared/index.ts';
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
  key: number | null;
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

/** Players taking part in the round, by seat (the room's seated players when no round is known yet). */
function participants(s: ClientState): PlayerView[] {
  const players = [...(s.room?.players ?? [])].sort((a, b) => a.seat - b.seat);
  const inRound = s.round?.players;
  return inRound ? players.filter((p) => inRound.includes(p.id)) : players.filter((p) => !p.waiting);
}

export function isSpectator(s: ClientState): boolean {
  return s.me?.spectator ?? false;
}

/** Everyone but me (everyone for a spectator), in seat order, as the rails draw them. */
export function opponents(s: ClientState): OpponentVM[] {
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
        key: !isSpectator(s) && ++key <= 5 ? key : null,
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

export function railOpponents(s: ClientState, side: 'left' | 'right'): OpponentVM[] {
  if (isSpectator(s)) return [];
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

export function meView(s: ClientState): PlayerView | null {
  return s.room?.players.find((p) => p.id === s.me?.id) ?? null;
}

/** My place when I am out this round (by the server's `dead` message, or my own board topping out). */
export function myPlace(s: ClientState): number | null {
  const id = s.me?.id;
  if (!id) return null;
  return s.places[id] ?? null;
}

export function iAmOut(s: ClientState): boolean {
  return !isSpectator(s) && (s.local.dead || myPlace(s) !== null);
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
export function elapsedMs(s: ClientState, now: number, toLocal: (serverMs: number) => number): number {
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

export function topBarOf(s: ClientState, elapsed: number): TopBarVM {
  const me = meView(s);
  const allowed = s.round?.settings.allowedTargeting ?? s.room?.settings.allowedTargeting ?? [];
  const canPick = !!me && !isSpectator(s) && allowed.length > 1 && !iAmOut(s);
  return {
    code: s.room?.code ?? '',
    round: s.room?.round ?? 0,
    clock: formatClock(elapsed),
    stage: s.room?.phase === 'playing' || s.room?.phase === 'roundEnd' ? suddenDeathStage(elapsed) : 0,
    modes: canPick ? allowed : [],
    mode: me?.targetMode ?? null,
  };
}

export type BadgeVM = { kind: 'ok'; rttMs: number; quality: 'good' | 'fair' | 'poor' } | { kind: 'connecting' } | { kind: 'reconnecting'; seconds: number } | { kind: 'lost' } | { kind: 'idle' };

export function badgeOf(s: ClientState, now: number): BadgeVM {
  const c = s.conn;
  switch (c.status) {
    case 'connected':
      return { kind: 'ok', rttMs: c.rttMs, quality: c.rttMs < 100 ? 'good' : c.rttMs < 250 ? 'fair' : 'poor' };
    case 'reconnecting':
      return { kind: 'reconnecting', seconds: Math.max(0, Math.ceil(((c.deadline ?? now) - now) / 1000)) };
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
  name: string;
  place: number;
  sent: number;
  wins: number;
  me: boolean;
}

const GO_MS = 700;

function rowsOf(s: ClientState, standings: RoundStanding[], wins: Record<PlayerId, number>): RankRow[] {
  const names = new Map((s.room?.players ?? []).map((p) => [p.id, p.name]));
  return [...standings]
    .sort((a, b) => a.place - b.place)
    .map((r) => ({ id: r.player, name: names.get(r.player) ?? '?', place: r.place, sent: r.sent, wins: wins[r.player] ?? 0, me: r.player === s.me?.id }));
}

export function overlayOf(s: ClientState, now: number, toLocal: (serverMs: number) => number): OverlayVM {
  const phase = s.room?.phase;
  const nameOf = (id: PlayerId) => s.room?.players.find((p) => p.id === id)?.name ?? '?';
  if (s.matchEnd && (phase === 'roundEnd' || phase === 'matchEnd')) {
    const re = s.roundEnd;
    return { kind: 'match', winner: nameOf(s.matchEnd.winner), rows: re ? rowsOf(s, re.standings, s.matchEnd.wins) : [] };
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
