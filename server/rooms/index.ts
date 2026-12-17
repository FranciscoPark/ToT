import { randomInt } from 'node:crypto';
import {
  cleanCode,
  cleanName,
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  NO_HANDICAP,
  type PlayerView,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type RoomView,
} from '../../shared/index.ts';
import type { Hub, RoomService, Session } from '../hub.ts';

/*
 * STUB room service from the base: rooms, create/join/leave/ready and the room broadcast, enough for the lobby
 * screens to run against. The server lane replaces this folder (server/rooms/**) with the real state machine
 * (docs/PLAN.md §5): start/countdown/rounds, attack routing, elimination, reconnect grace, host migration.
 */

interface Room {
  view: RoomView;
  members: Map<string, Session>;
}

export function createRoomService(hub: () => Hub, log: (l: string) => void): RoomService {
  const rooms = new Map<string, Room>();

  const newCode = () => {
    for (;;) {
      let c = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) c += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      if (!rooms.has(c)) return c;
    }
  };
  const broadcast = (r: Room) => {
    for (const s of r.members.values()) s.send({ t: 'room', room: r.view });
  };
  const seat = (s: Session, name: string, room: Room): PlayerView => {
    const used = new Set(room.view.players.map((p) => p.seat));
    let seatNo = 0;
    while (used.has(seatNo)) seatNo++;
    return { id: s.id, name, seat: seatNo, ready: false, connected: true, alive: false, waiting: false, wins: 0, handicap: NO_HANDICAP, targetMode: 'random', manualTarget: null };
  };
  const remove = (s: Session) => {
    const r = s.roomCode ? rooms.get(s.roomCode) : undefined;
    if (!r) return;
    r.members.delete(s.id);
    r.view = { ...r.view, players: r.view.players.filter((p) => p.id !== s.id), spectators: r.view.spectators.filter((p) => p.id !== s.id) };
    if (r.members.size === 0) {
      rooms.delete(r.view.code);
      log(`room ${r.view.code} closed`);
      return;
    }
    if (r.view.hostId === s.id) r.view = { ...r.view, hostId: r.view.players[0]?.id ?? r.view.spectators[0].id };
    broadcast(r);
  };

  return {
    create(s, msg) {
      const name = cleanName(msg.name);
      if (!name) return s.error('nameInvalid');
      const code = newCode();
      const room: Room = {
        view: { code, phase: 'lobby', hostId: s.id, settings: { ...DEFAULT_SETTINGS }, players: [], spectators: [], round: 0, phaseEndsAt: null },
        members: new Map([[s.id, s]]),
      };
      room.view.players.push(seat(s, name, room));
      rooms.set(code, room);
      s.name = name;
      s.roomCode = code;
      s.welcome(room.view, { spectator: false, resumed: false });
      log(`room ${code} created`);
    },
    join(s, msg) {
      const name = cleanName(msg.name);
      if (!name) return s.error('nameInvalid');
      const code = cleanCode(msg.code);
      const r = code ? rooms.get(code) : undefined;
      if (!r) return s.error('roomNotFound');
      if ([...r.view.players, ...r.view.spectators].some((p) => p.name === name)) return s.error('nameTaken');
      s.name = name;
      s.roomCode = r.view.code;
      r.members.set(s.id, s);
      const spectator = !!msg.spectate || r.view.players.length >= MAX_PLAYERS;
      if (spectator) r.view = { ...r.view, spectators: [...r.view.spectators, { id: s.id, name, connected: true }] };
      else r.view = { ...r.view, players: [...r.view.players, seat(s, name, r)] };
      s.welcome(r.view, { spectator, resumed: false });
      broadcast(r);
    },
    resume(s) {
      const r = s.roomCode ? rooms.get(s.roomCode) : undefined;
      if (!r) return s.error('roomNotFound');
      r.view = { ...r.view, players: r.view.players.map((p) => (p.id === s.id ? { ...p, connected: true } : p)) };
      s.welcome(r.view, { spectator: !r.view.players.some((p) => p.id === s.id), resumed: true });
      s.send({ t: 'resume', round: null });
      broadcast(r);
    },
    handle(s, msg) {
      const r = s.roomCode ? rooms.get(s.roomCode) : undefined;
      if (!r) return;
      switch (msg.t) {
        case 'leave':
          remove(s);
          hub().forget(s);
          break;
        case 'ready':
          r.view = { ...r.view, players: r.view.players.map((p) => (p.id === s.id ? { ...p, ready: msg.ready } : p)) };
          broadcast(r);
          break;
        case 'settings':
          if (r.view.hostId !== s.id) return s.error('notHost');
          r.view = { ...r.view, settings: { ...r.view.settings, ...msg.settings } };
          broadcast(r);
          break;
        default:
          // start, board, attack, dead, target, rematch, spectate, handicap: the server lane.
          break;
      }
    },
    disconnected(s) {
      const r = s.roomCode ? rooms.get(s.roomCode) : undefined;
      if (!r) return;
      r.view = { ...r.view, players: r.view.players.map((p) => (p.id === s.id ? { ...p, connected: false } : p)) };
      broadcast(r);
    },
  };
}
