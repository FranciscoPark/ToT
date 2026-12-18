import {
  cleanCode,
  cleanName,
  MAX_PLAYERS,
  MIN_PLAYERS_TO_START,
  NAME_MAX_LENGTH,
  type PlayerView,
  ROOM_CODE_LENGTH,
  type RoomView,
} from '../../shared/index.ts';

/*
 * Pure form logic for the lobby screens: what the nickname and code fields accept, which server error belongs to
 * which field, and the waiting room's gating (who is ready, may the host start). No React, no DOM: unit-tested.
 */

export type NameCheck = { ok: true; name: string } | { ok: false; reason: 'empty' | 'tooLong' | 'invalid' };

/** Mirror of the server's nickname rule (shared cleanName), with the reason when it fails. */
export function checkName(raw: string): NameCheck {
  const squeezed = raw.replace(/\s+/g, ' ').trim();
  if (squeezed.length === 0) return { ok: false, reason: 'empty' };
  if ([...squeezed].length > NAME_MAX_LENGTH) return { ok: false, reason: 'tooLong' };
  const name = cleanName(raw);
  return name ? { ok: true, name } : { ok: false, reason: 'invalid' };
}

/** What a code field holds while typing: upper case letters and digits, at most 4. A pasted invite link works too. */
export function normalizeCode(raw: string): string {
  const m = /\/r\/([A-Za-z0-9]+)/.exec(raw);
  const s = (m ? m[1] : raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.slice(0, ROOM_CODE_LENGTH);
}

export type CodeCheck = { ok: true; code: string } | { ok: false; reason: 'empty' | 'invalid' };

export function checkCode(raw: string): CodeCheck {
  const typed = normalizeCode(raw);
  if (typed.length === 0) return { ok: false, reason: 'empty' };
  const code = cleanCode(typed);
  return code ? { ok: true, code } : { ok: false, reason: 'invalid' };
}

/** Which input a server error code should be shown next to. */
export function errorField(code: string): 'name' | 'code' | 'form' {
  if (code === 'nameTaken' || code === 'nameInvalid') return 'name';
  if (code === 'roomNotFound') return 'code';
  return 'form';
}

/** Codes worth showing on the waiting room (anything else is noise from a stale click). */
export const ROOM_TOAST_ERRORS: readonly string[] = ['notHost', 'notEnoughPlayers', 'wrongPhase', 'rateLimited'];

// ------------------------------------------------------------------------------------------------------------
// Waiting room

export function readyPlayers(room: RoomView): PlayerView[] {
  return room.players.filter((p) => p.ready);
}

/** The host may start with enough ready players, only while in the lobby. */
export function canStart(room: RoomView, meId: string | undefined): boolean {
  return room.phase === 'lobby' && room.hostId === meId && readyPlayers(room).length >= MIN_PLAYERS_TO_START;
}

/** How many more ready players are needed (0 when enough). */
export function missingReady(room: RoomView): number {
  return Math.max(0, MIN_PLAYERS_TO_START - readyPlayers(room).length);
}

/** Players who asked for a rematch and are still connected: the server's `start` counts exactly these. */
export function rematchAsked(room: RoomView): number {
  return room.players.filter((p) => p.ready && p.connected).length;
}

/**
 * Players the host's "start now" will bring along: those who asked and are connected, plus the host who is seated
 * (pressing it counts as the host's own rematch).
 */
export function startNowCount(room: RoomView, meId: string | undefined): number {
  const me = room.players.find((p) => p.id === meId);
  return rematchAsked(room) + (me && !(me.ready && me.connected) && me.connected ? 1 : 0);
}

/** Seated players who are not ready: they sit out the whole match as watchers once the host starts. */
export function watcherCount(room: RoomView): number {
  return room.players.length - readyPlayers(room).length;
}

/** Line under the ready button for a seated player who is not ready; null once ready (or without a seat). */
export function readyHintKey(me: Pick<PlayerView, 'ready'> | undefined): 'room.readyHint' | null {
  return me && !me.ready ? 'room.readyHint' : null;
}

export type StartHint = { key: 'room.needReady'; n: number } | { key: 'room.canStart' } | { key: 'room.canStartWatchers'; n: number } | { key: 'room.waitHost' };

/** The line under the start button: the host hears who will watch; everyone else waits for the host. */
export function startHint(room: RoomView, meId: string | undefined): StartHint {
  if (room.hostId !== meId) return { key: 'room.waitHost' };
  if (!canStart(room, meId)) return { key: 'room.needReady', n: missingReady(room) };
  const n = watcherCount(room);
  return n > 0 ? { key: 'room.canStartWatchers', n } : { key: 'room.canStart' };
}

/** "75%" / "50%" for a handicap step. */
export function handicapLabel(step: number): string {
  return `${Math.round(step * 100)}%`;
}

/*
 * A rough match length in minutes for N wins, from docs/BALANCE.md 7.3 (bot-derived, 4 players of equal skill):
 * average players on the low end, strong players on the high end. Rounds last about 90 s (average) to 180 s (strong).
 * 1 win is one round; 2-5 are the table's rounds (3.2, 5.4, 7.7, 9.9 / 2.6, 4.6, 6.7, 8.6) rounded to whole minutes.
 */
const MATCH_MINUTES: Record<number, [number, number]> = { 1: [2, 3], 2: [5, 8], 3: [9, 14], 4: [13, 21], 5: [16, 26] };
export function matchMinutes(wins: number): [number, number] {
  return MATCH_MINUTES[Math.min(5, Math.max(1, Math.round(wins)))];
}

export function openSeats(room: RoomView): number {
  return Math.max(0, MAX_PLAYERS - room.players.length);
}

export function seatSlots(room: RoomView): (PlayerView | null)[] {
  const slots: (PlayerView | null)[] = Array.from({ length: MAX_PLAYERS }, () => null);
  for (const p of room.players) if (p.seat >= 0 && p.seat < MAX_PLAYERS) slots[p.seat] = p;
  return slots;
}

/** A targeting mode may be switched off only while another stays on. */
export function toggleTargeting<T extends string>(allowed: readonly T[], mode: T, all: readonly T[]): T[] {
  const on = allowed.includes(mode);
  if (on && allowed.length === 1) return [...allowed];
  const next = on ? allowed.filter((m) => m !== mode) : [...allowed, mode];
  return all.filter((m) => next.includes(m));
}
