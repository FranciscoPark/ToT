import { randomInt } from 'node:crypto';
import { cleanCode, cleanName, type Clock, DEFAULT_SETTINGS, realClock, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '../../shared/index.ts';
import type { Hub, RoomService, Session } from '../hub.ts';
import { DEFAULT_TIMINGS, Room, type RoomEnv, type RoomStats, type RoomTimings } from './room.ts';

/*
 * The room service the hub calls (server/hub.ts RoomService): a registry of rooms by code. Each Room runs its own
 * state machine (room.ts); this file only finds the room for a session and creates / drops rooms.
 */

export interface RoomServiceOptions {
  /** Timers and "now" for the rooms (tests pass the hub's fake clock). Default: the real clock. */
  clock?: Clock;
  /** Uniform 0..1 for seeds, targets and garbage holes. Default Math.random. */
  random?: () => number;
  /** Shorter phase lengths for tests (default DEFAULT_TIMINGS, the rule numbers). */
  timings?: Partial<RoomTimings>;
}

export interface RoomRegistry extends RoomService {
  /** Rooms alive right now (tests: no growth over a soak). */
  readonly roomCount: number;
  room(code: string): Room | undefined;
  /** Summed garbage accounting over every room ever made. */
  totals(): RoomStats;
}

export { Room } from './room.ts';
export type { RoomStats } from './room.ts';

/**
 * The third argument is a Clock (the sim lane's virtual time) or options with one; every room timer and "now" comes
 * from it. Declared without a default so `createRoomService.length === 3` (sim/harness.ts checks that).
 */
export function createRoomService(getHub: () => Hub, log: (l: string) => void, clockOrOpts?: Clock | RoomServiceOptions): RoomRegistry {
  const opts: RoomServiceOptions = !clockOrOpts ? {} : 'now' in clockOrOpts ? { clock: clockOrOpts } : clockOrOpts;
  const rooms = new Map<string, Room>();
  const random = opts.random ?? Math.random;
  const clock: Clock = opts.clock ?? {
    ...realClock,
    // Real timers must not keep a process (or a test worker) alive on their own.
    setTimeout: (fn, ms) => {
      const h = realClock.setTimeout(fn, ms) as { unref?: () => void };
      h.unref?.();
      return h;
    },
  };
  const closed: RoomStats = { attacks: 0, attackLines: 0, garbageMsgs: 0, garbageLines: 0, rounds: 0, matches: 0 };

  const env: RoomEnv = {
    timings: { ...DEFAULT_TIMINGS, ...opts.timings },
    clock,
    random,
    log,
    forget: (s) => getHub().forget(s),
    close: (room) => {
      if (rooms.get(room.code) !== room) return;
      rooms.delete(room.code);
      room.dispose();
      for (const k of Object.keys(closed) as (keyof RoomStats)[]) closed[k] += room.stats[k];
      for (const m of room.members.values()) getHub().forget(m.s);
      room.members.clear();
      log(`room ${room.code} closed`);
    },
  };

  const newCode = () => {
    for (;;) {
      let c = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        const k = opts.random ? Math.floor(random() * ROOM_CODE_ALPHABET.length) : randomInt(ROOM_CODE_ALPHABET.length);
        c += ROOM_CODE_ALPHABET[k];
      }
      if (!rooms.has(c)) return c;
    }
  };
  const roomOf = (s: Session) => (s.roomCode ? rooms.get(s.roomCode) : undefined);

  return {
    get roomCount() {
      return rooms.size;
    },
    room: (code) => rooms.get(code),
    totals() {
      const t = { ...closed };
      for (const r of rooms.values()) for (const k of Object.keys(t) as (keyof RoomStats)[]) t[k] += r.stats[k];
      return t;
    },
    create(s, msg) {
      const name = cleanName(msg.name);
      if (!name) return s.error('nameInvalid');
      const code = newCode();
      const room = new Room(code, s, name, { ...DEFAULT_SETTINGS, allowedTargeting: [...DEFAULT_SETTINGS.allowedTargeting] }, env);
      rooms.set(code, room);
      s.welcome(room.view(), { spectator: false, resumed: false });
      log(`room ${code} created`);
    },
    join(s, msg) {
      const name = cleanName(msg.name);
      if (!name) return s.error('nameInvalid');
      const code = cleanCode(msg.code);
      const room = code ? rooms.get(code) : undefined;
      if (!room) return s.error('roomNotFound');
      // Decision #33: the name of a disconnected member takes their seat over (same seat, wins, host role, round
      // state), unless this joiner asked only to watch a held seat. A connected member's name is simply taken.
      const held = room.heldSession(name);
      if (held && !(msg.spectate && !room.isSpectator(held.id)) && s.takeOver?.(held)) {
        log(`room ${room.code}: ${held.id} retaken by nickname`);
        room.resumed(held, true);
        return;
      }
      // 'held' only tells a watch-only joiner to press Join instead; a refused takeover is a plain clash.
      if (room.nameTaken(name)) return s.error('nameTaken', held && msg.spectate ? 'held' : undefined);
      const spectator = room.addMember(s, name, !!msg.spectate);
      s.welcome(room.view(), { spectator, resumed: false });
      // Joined mid-round (a late seat waits for the next round, or a spectator): the round in progress, so the
      // watch wall has every live board and the clock its start, as a returning player gets it.
      const snap = room.snapshot();
      if (snap) s.send({ t: 'resume', round: snap });
      room.broadcastRoom();
    },
    resume(s) {
      const room = roomOf(s);
      if (!room) return s.error('roomNotFound');
      room.resumed(s);
    },
    handle(s, msg) {
      roomOf(s)?.handle(s, msg);
    },
    disconnected(s) {
      roomOf(s)?.disconnected(s.id);
    },
  };
}
