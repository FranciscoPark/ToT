import {
  type Clock,
  cleanCode,
  cleanName,
  COUNTDOWN_MS,
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  MIN_PLAYERS_TO_START,
  NO_HANDICAP,
  type PlayerId,
  type PlayerView,
  RECONNECT_GRACE_MS,
  ROUND_RESULT_MS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type RoomView,
  type RoundStanding,
  scaleWithCarry,
  toSeed,
} from '../shared/index.ts';
import type { Hub, RoomService, Session } from '../server/hub.ts';

/*
 * A small stand-in for the server lane's room service (docs/PLAN.md §5), so the harness and its tests do not wait
 * for server/rooms/. It is deliberately plain: random targeting, handicaps, countdown, rounds, reconnect grace,
 * matches, rematch. The harness prefers the real service (`--server real`, the default once it lands).
 */

interface Room {
  view: RoomView;
  members: Map<string, Session>;
  seed: number;
  startAt: number;
  roundStart: number;
  alive: Set<PlayerId>;
  places: Record<PlayerId, number>;
  sent: Record<PlayerId, number>;
  diedAt: Record<PlayerId, number>;
  carry: Record<string, number>;
  garbageId: number;
  timers: unknown[];
  grace: Map<PlayerId, unknown>;
  rematch: Set<PlayerId>;
  boards: Record<PlayerId, { cells: string; pending: number; pieces: number; hold: null }>;
  rng: number;
}

export function createMockRoomService(hub: () => Hub, clock: Clock, seed = 1): RoomService {
  const rooms = new Map<string, Room>();
  let rng = toSeed(seed) || 1;
  const rand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };
  const newCode = () => {
    for (;;) {
      let c = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) c += ROOM_CODE_ALPHABET[Math.floor(rand() * ROOM_CODE_ALPHABET.length)];
      if (!rooms.has(c)) return c;
    }
  };
  const roomOf = (s: Session) => (s.roomCode ? rooms.get(s.roomCode) : undefined);
  const players = (r: Room) => r.view.players;
  const bcast = (r: Room, only?: (p: PlayerId) => boolean) => {
    for (const s of r.members.values()) if (!only || only(s.id)) s.send({ t: 'room', room: r.view });
  };
  const patch = (r: Room, p: Partial<RoomView>) => {
    r.view = { ...r.view, ...p };
    bcast(r);
  };
  const setPlayer = (r: Room, id: PlayerId, p: Partial<PlayerView>) => {
    r.view = { ...r.view, players: players(r).map((x) => (x.id === id ? { ...x, ...p } : x)) };
  };
  const later = (r: Room, ms: number, fn: () => void) => {
    const h = clock.setTimeout(fn, ms);
    r.timers.push(h);
  };
  const all = (r: Room, msg: Parameters<Session['send']>[0]) => {
    for (const s of r.members.values()) s.send(msg);
  };

  function startRound(r: Room) {
    const round = r.view.round + 1;
    r.seed = Math.floor(rand() * 4294967296);
    r.startAt = clock.now() + COUNTDOWN_MS;
    r.roundStart = r.startAt;
    const seated = players(r).filter((p) => !p.waiting || true);
    r.alive = new Set(seated.map((p) => p.id));
    r.places = {};
    r.sent = {};
    r.diedAt = {};
    r.garbageId = 0;
    r.boards = {};
    r.view = { ...r.view, phase: 'countdown', round, phaseEndsAt: r.startAt, players: players(r).map((p) => ({ ...p, alive: true, waiting: false })) };
    all(r, { t: 'start', round, seed: r.seed, startAt: r.startAt, players: seated.map((p) => p.id), settings: r.view.settings });
    bcast(r);
    later(r, COUNTDOWN_MS, () => patch(r, { phase: 'playing', phaseEndsAt: null }));
  }

  function eliminate(r: Room, id: PlayerId, at: number) {
    if (!r.alive.has(id) || r.view.phase !== 'playing') return;
    r.alive.delete(id);
    r.places[id] = r.alive.size + 1;
    r.diedAt[id] = at;
    setPlayer(r, id, { alive: false });
    all(r, { t: 'dead', player: id, place: r.places[id], at });
    bcast(r);
    if (r.alive.size <= 1) endRound(r);
  }

  function endRound(r: Room) {
    const winner = r.alive.size === 1 ? [...r.alive][0] : null;
    const length = clock.now() - r.roundStart;
    if (winner) r.places[winner] = 1;
    const standings: RoundStanding[] = players(r)
      .filter((p) => r.places[p.id] !== undefined)
      .map((p) => ({ player: p.id, place: r.places[p.id], sent: r.sent[p.id] ?? 0, survivedMs: p.id === winner ? length : (r.diedAt[p.id] ?? length) }))
      .sort((a, b) => a.place - b.place);
    if (winner) setPlayer(r, winner, { wins: players(r).find((p) => p.id === winner)!.wins + 1 });
    const wins = Object.fromEntries(players(r).map((p) => [p.id, p.wins]));
    const matchOver = !!winner && wins[winner] >= r.view.settings.winsToMatch;
    r.view = { ...r.view, phase: 'roundEnd', phaseEndsAt: matchOver ? null : clock.now() + ROUND_RESULT_MS };
    all(r, { t: 'roundEnd', round: r.view.round, winner, standings, wins, matchOver, nextAt: matchOver ? null : r.view.phaseEndsAt });
    bcast(r);
    if (matchOver) {
      later(r, 1000, () => {
        r.view = { ...r.view, phase: 'matchEnd', phaseEndsAt: null };
        r.rematch.clear();
        all(r, { t: 'matchEnd', winner: winner!, wins });
        bcast(r);
        later(r, 15_000, () => {
          if (r.view.phase === 'matchEnd') toLobby(r);
        });
      });
    } else later(r, ROUND_RESULT_MS, () => startRound(r));
  }

  function toLobby(r: Room) {
    r.view = { ...r.view, phase: 'lobby', phaseEndsAt: null, round: 0, players: players(r).map((p) => ({ ...p, wins: 0, alive: false, waiting: false })) };
    bcast(r);
  }

  function route(r: Room, from: PlayerId, lines: number) {
    if (r.view.phase !== 'playing' || !r.alive.has(from)) return;
    const targets = [...r.alive].filter((id) => id !== from);
    if (targets.length === 0) return;
    const to = targets[Math.floor(rand() * targets.length)];
    const sender = players(r).find((p) => p.id === from)!;
    const target = players(r).find((p) => p.id === to)!;
    r.sent[from] = (r.sent[from] ?? 0) + lines;
    const a = scaleWithCarry(lines, sender.handicap.send, r.carry[`s${from}`] ?? 0);
    r.carry[`s${from}`] = a.carry;
    const b = scaleWithCarry(a.lines, target.handicap.receive, r.carry[`r${to}`] ?? 0);
    r.carry[`r${to}`] = b.carry;
    if (b.lines <= 0) return;
    const s = r.members.get(to);
    s?.send({ t: 'garbage', id: ++r.garbageId, lines: b.lines, hole: Math.floor(rand() * 10), from });
  }

  return {
    create(s, msg) {
      const name = cleanName(msg.name);
      if (!name) return s.error('nameInvalid');
      const code = newCode();
      const room: Room = {
        view: { code, phase: 'lobby', hostId: s.id, settings: { ...DEFAULT_SETTINGS }, players: [], spectators: [], round: 0, phaseEndsAt: null },
        members: new Map([[s.id, s]]),
        seed: 0, startAt: 0, roundStart: 0, alive: new Set(), places: {}, sent: {}, diedAt: {}, carry: {}, garbageId: 0, timers: [], grace: new Map(), rematch: new Set(), boards: {}, rng: 0,
      };
      room.view.players.push({ id: s.id, name, seat: 0, ready: false, connected: true, alive: false, waiting: false, wins: 0, handicap: NO_HANDICAP, targetMode: 'random', manualTarget: null });
      rooms.set(code, room);
      s.name = name;
      s.roomCode = code;
      s.welcome(room.view, { spectator: false, resumed: false });
    },
    join(s, msg) {
      const name = cleanName(msg.name);
      if (!name) return s.error('nameInvalid');
      const code = cleanCode(msg.code);
      const r = code ? rooms.get(code) : undefined;
      if (!r) return s.error('roomNotFound');
      if ([...players(r), ...r.view.spectators].some((p) => p.name === name)) return s.error('nameTaken');
      if (players(r).length >= MAX_PLAYERS) return s.error('roomFull');
      s.name = name;
      s.roomCode = r.view.code;
      r.members.set(s.id, s);
      const inRound = r.view.phase !== 'lobby';
      const used = new Set(players(r).map((p) => p.seat));
      let seat = 0;
      while (used.has(seat)) seat++;
      r.view = { ...r.view, players: [...players(r), { id: s.id, name, seat, ready: false, connected: true, alive: false, waiting: inRound, wins: 0, handicap: NO_HANDICAP, targetMode: 'random', manualTarget: null }] };
      s.welcome(r.view, { spectator: false, resumed: false });
      bcast(r);
    },
    resume(s) {
      const r = roomOf(s);
      if (!r) return s.error('roomNotFound');
      clock.clearTimeout(r.grace.get(s.id));
      r.grace.delete(s.id);
      setPlayer(r, s.id, { connected: true });
      s.welcome(r.view, { spectator: false, resumed: true });
      const inRound = r.view.phase === 'playing' || r.view.phase === 'countdown';
      s.send({
        t: 'resume',
        round: inRound
          ? { round: r.view.round, seed: r.seed, startAt: r.startAt, players: players(r).map((p) => p.id), settings: r.view.settings, alive: [...r.alive], boards: r.boards, targets: {}, places: r.places }
          : null,
      });
      bcast(r);
    },
    handle(s, msg) {
      const r = roomOf(s);
      if (!r) return;
      switch (msg.t) {
        case 'leave':
          r.members.delete(s.id);
          eliminate(r, s.id, clock.now() - r.roundStart);
          r.view = { ...r.view, players: players(r).filter((p) => p.id !== s.id) };
          if (r.view.hostId === s.id && players(r)[0]) r.view = { ...r.view, hostId: players(r)[0].id };
          hub().forget(s);
          bcast(r);
          break;
        case 'ready':
          setPlayer(r, s.id, { ready: msg.ready });
          bcast(r);
          break;
        case 'settings':
          if (r.view.hostId !== s.id) return s.error('notHost');
          patch(r, { settings: { ...r.view.settings, ...msg.settings } });
          break;
        case 'handicap':
          if (r.view.hostId !== s.id) return s.error('notHost');
          setPlayer(r, msg.player, { handicap: msg.handicap });
          bcast(r);
          break;
        case 'start':
          if (r.view.hostId !== s.id) return s.error('notHost');
          if (r.view.phase !== 'lobby') return s.error('wrongPhase');
          if (players(r).filter((p) => p.ready).length < MIN_PLAYERS_TO_START) return s.error('notEnoughPlayers');
          r.carry = {};
          startRound(r);
          break;
        case 'board':
          r.boards[s.id] = { cells: msg.cells, pending: msg.pending, pieces: msg.pieces, hold: null };
          for (const m of r.members.values()) if (m.id !== s.id) m.send({ t: 'board', from: s.id, cells: msg.cells, pending: msg.pending });
          break;
        case 'attack':
          route(r, s.id, msg.lines);
          break;
        case 'dead':
          eliminate(r, s.id, msg.at);
          break;
        case 'rematch':
          if (r.view.phase !== 'matchEnd') return;
          r.rematch.add(s.id);
          if (players(r).every((p) => r.rematch.has(p.id))) {
            r.view = { ...r.view, round: 0, players: players(r).map((p) => ({ ...p, wins: 0 })) };
            r.carry = {};
            startRound(r);
          }
          break;
        default:
          break;
      }
    },
    disconnected(s) {
      const r = roomOf(s);
      if (!r) return;
      setPlayer(r, s.id, { connected: false });
      bcast(r);
      r.grace.set(
        s.id,
        clock.setTimeout(() => eliminate(r, s.id, clock.now() - r.roundStart), RECONNECT_GRACE_MS),
      );
    },
  };
}
