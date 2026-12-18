import { randomBytes } from 'node:crypto';
import {
  type ClientMsg,
  type ClientMsgOf,
  type Clock,
  type ErrorCode,
  HEARTBEAT_MS,
  HEARTBEAT_TIMEOUT_MS,
  isReliable,
  parseClientMsg,
  PROTOCOL_VERSION,
  realClock,
  ReliableChannel,
  RESEND_MS,
  type RoomView,
  type ServerMsg,
  type Transport,
} from '../shared/index.ts';

/*
 * The hub: sockets in, sessions out. It owns everything about connections so the room logic (server/rooms/, the
 * server lane) never sees a socket:
 *   - parses and validates every frame (shared/validate.ts); bad input is dropped, never thrown
 *   - one Session per player, surviving sockets: a join with the session token re-binds the seat to the new
 *     socket, replays unacked reliable messages both ways, and closes the old socket
 *   - heartbeat: answers pings, closes sockets silent for HEARTBEAT_TIMEOUT_MS, resends unacked messages
 *   - a throwing room handler is caught and logged; other rooms never notice
 */

export interface Session {
  /** Player id (stable for the session). */
  readonly id: string;
  /** Resume token. */
  readonly token: string;
  name: string;
  /** Room this session belongs to (set by the room service on create/join). */
  roomCode: string | null;
  /** A socket is bound right now. */
  readonly connected: boolean;
  /** Send to this player; reliable types queue while disconnected and replay on resume. */
  send(msg: ServerMsg): void;
  /** Answer the handshake: binds the session (and replays its outbox on a resume). */
  welcome(room: RoomView, opts: { spectator: boolean; resumed: boolean }): void;
  /** Report an error to this player. */
  error(code: ErrorCode, detail?: string): void;
  /** The last resume came from a reloaded page (join.fresh or join.reload): its game state is only the snapshot. */
  readonly reloaded?: boolean;
  /** Reliable messages sent but not acked yet: a resume replays exactly these on the stream. */
  unacked?(): ServerMsg[];
}

/** What the server lane implements (server/rooms/). Every call is wrapped in try/catch by the hub. */
export interface RoomService {
  /** `create`: make a room, add the session, then session.welcome(). */
  create(s: Session, msg: ClientMsgOf<'create'>): void;
  /** `join` without a token: add to the room (or spectators), then session.welcome(); or session.error(). */
  join(s: Session, msg: ClientMsgOf<'join'>): void;
  /** The session's socket came back (join with its token): session.welcome({resumed: true}) then a `resume` message. */
  resume(s: Session): void;
  /** Any other message from a welcomed session. */
  handle(s: Session, msg: Exclude<ClientMsg, { t: 'create' | 'join' | 'ping' }>): void;
  /** The session's socket closed or went silent. The 10 s grace timer is the room's job. */
  disconnected(s: Session): void;
}

/** How long a replaced (or wrong-version) socket stays open so its error is delivered. */
const REPLACED_CLOSE_MS = 50;

export interface HubOptions {
  rooms: RoomService;
  clock?: Clock;
  /** Base URLs friends on the LAN can use, for invite links. */
  lanUrls?: string[];
  log?: (line: string) => void;
}

class SessionImpl implements Session {
  name = '';
  roomCode: string | null = null;
  transport: Transport | null = null;
  welcomed = false;
  reloaded = false;
  /** Replaced when a client comes back with no memory of the stream (page reload): `join.fresh`. */
  channel = new ReliableChannel<ServerMsg, ClientMsg>({ isReliable: (m) => isReliable(m.t), resendMs: RESEND_MS });
  readonly id: string;
  readonly token: string;
  private readonly hub: Hub;

  constructor(hub: Hub, id: string, token: string) {
    this.hub = hub;
    this.id = id;
    this.token = token;
  }

  get connected() {
    return this.transport?.isOpen ?? false;
  }

  unacked(): ServerMsg[] {
    return this.channel.state().outbox.map((o) => o.msg);
  }

  send(msg: ServerMsg) {
    this.channel.send(msg, this.hub.now());
  }

  welcome(room: RoomView, opts: { spectator: boolean; resumed: boolean }) {
    const t = this.transport;
    if (!t) return;
    this.welcomed = true;
    const msg: ServerMsg = {
      t: 'welcome',
      you: this.id,
      token: this.token,
      spectator: opts.spectator,
      room,
      serverNow: this.hub.now(),
      lanUrls: this.hub.lanUrls,
      resumed: opts.resumed,
      ack: this.channel.receivedSeq,
    };
    t.send(JSON.stringify({ a: this.channel.receivedSeq, m: msg }));
    this.channel.attach((d) => t.send(d), undefined, this.hub.now());
  }

  error(code: ErrorCode, detail?: string) {
    const msg: ServerMsg = { t: 'error', code, ...(detail && { detail }) };
    // Not on the stream while it is detached: a resume the room refuses (before welcome) must still be heard.
    if (this.welcomed && this.channel.attached) this.send(msg);
    else this.transport?.send(JSON.stringify({ m: msg }));
  }
}

export class Hub {
  readonly lanUrls: string[];
  private readonly rooms: RoomService;
  private readonly clock: Clock;
  private readonly log: (line: string) => void;
  private readonly byToken = new Map<string, SessionImpl>();
  private readonly links = new Map<Transport, { session: SessionImpl | null; lastHeard: number }>();
  private timer: unknown;
  private nextId = 1;

  constructor(opts: HubOptions) {
    this.rooms = opts.rooms;
    this.clock = opts.clock ?? realClock;
    this.lanUrls = opts.lanUrls ?? [];
    this.log = opts.log ?? (() => {});
    const beat = () => {
      this.timer = this.clock.setTimeout(beat, HEARTBEAT_MS);
      this.heartbeat();
    };
    this.timer = this.clock.setTimeout(beat, HEARTBEAT_MS);
  }

  now(): number {
    return this.clock.now();
  }

  /** A new socket. */
  connect(t: Transport): void {
    this.links.set(t, { session: null, lastHeard: this.now() });
    t.onMessage((d) => this.onFrame(t, d));
    t.onClose(() => this.onClose(t));
  }

  /** Drop a session for good (it left, or its room is gone). Its token stops working. */
  forget(s: Session): void {
    const impl = this.byToken.get(s.token);
    if (!impl) return;
    this.byToken.delete(s.token);
    impl.channel.detach();
    const t = impl.transport;
    impl.transport = null;
    if (t) {
      const link = this.links.get(t);
      if (link) link.session = null;
    }
  }

  /** Sessions currently known (tests, metrics). */
  get sessionCount(): number {
    return this.byToken.size;
  }

  stop(): void {
    this.clock.clearTimeout(this.timer);
    for (const t of this.links.keys()) t.close();
  }

  private onFrame(t: Transport, data: string) {
    const link = this.links.get(t);
    if (!link) return;
    link.lastHeard = this.now();
    try {
      // Before the handshake: only create/join, in a plain frame.
      if (!link.session || !link.session.welcomed) {
        this.handshake(t, link, data);
        return;
      }
      const s = link.session;
      for (const m of s.channel.receive(data)) {
        // The channel hands back whatever the frame held: validate it like a raw message.
        const msg = parseClientMsg(JSON.stringify(m));
        if (!msg) continue;
        if (msg.t === 'ping') s.send({ t: 'pong', n: msg.n, serverNow: this.now() });
        else if (msg.t === 'create' || msg.t === 'join') continue;
        else this.safely(() => this.rooms.handle(s, msg));
      }
    } catch (e) {
      this.log(`frame dropped: ${(e as Error).message}`);
    }
  }

  private handshake(t: Transport, link: { session: SessionImpl | null }, data: string) {
    let inner: unknown;
    try {
      inner = JSON.parse(data)?.m;
    } catch {
      return;
    }
    const msg = parseClientMsg(JSON.stringify(inner ?? null));
    if (!msg || (msg.t !== 'create' && msg.t !== 'join')) return;
    if (msg.v !== PROTOCOL_VERSION) {
      // A page from another build: nothing it says can work. Tell it and hang up (it must reload, not retry here).
      t.send(JSON.stringify({ m: { t: 'error', code: 'badVersion' } satisfies ServerMsg }));
      this.clock.setTimeout(() => t.close(), REPLACED_CLOSE_MS);
      return;
    }
    if (msg.t === 'join' && msg.token) {
      const s = this.byToken.get(msg.token);
      if (!s) {
        t.send(JSON.stringify({ m: { t: 'error', code: 'badToken' } satisfies ServerMsg }));
        return;
      }
      // Take over the seat: the old socket (if any) is told and closed.
      const old = s.transport;
      if (old && old !== t) {
        old.send(JSON.stringify({ m: { t: 'error', code: 'replaced' } satisfies ServerMsg }));
        const oldLink = this.links.get(old);
        if (oldLink) oldLink.session = null;
        // Let the error go out first: closing at once drops frames still in flight.
        this.clock.setTimeout(() => old.close(), REPLACED_CLOSE_MS);
      }
      s.channel.detach();
      // A reloaded page has an empty channel: restart both directions (the resume snapshot carries the state).
      s.reloaded = !!(msg.fresh || msg.reload);
      if (msg.fresh) s.channel = new ReliableChannel<ServerMsg, ClientMsg>({ isReliable: (m) => isReliable(m.t), resendMs: RESEND_MS });
      s.transport = t;
      link.session = s;
      // Prune what the client already has; welcome() re-attaches and replays the rest.
      if (msg.ack !== undefined) s.channel.attach(() => {}, msg.ack);
      s.channel.detach();
      this.safely(() => this.rooms.resume(s));
      return;
    }
    const s = new SessionImpl(this, `p${this.nextId++}`, randomBytes(12).toString('base64url'));
    s.transport = t;
    s.name = msg.name;
    link.session = s;
    this.byToken.set(s.token, s);
    this.safely(() => (msg.t === 'create' ? this.rooms.create(s, msg) : this.rooms.join(s, msg)));
    if (!s.welcomed) {
      // Refused (bad code, name taken, ...): the socket may try again with a new handshake.
      this.byToken.delete(s.token);
      link.session = null;
    }
  }

  private onClose(t: Transport) {
    const link = this.links.get(t);
    this.links.delete(t);
    const s = link?.session;
    if (!s || s.transport !== t) return;
    s.transport = null;
    s.channel.detach();
    if (s.welcomed) this.safely(() => this.rooms.disconnected(s));
  }

  private heartbeat() {
    const now = this.now();
    for (const [t, link] of this.links) {
      if (now - link.lastHeard > HEARTBEAT_TIMEOUT_MS) {
        t.close();
        continue;
      }
      link.session?.channel.tick(now);
    }
  }

  private safely(fn: () => void) {
    try {
      fn();
    } catch (e) {
      this.log(`room handler threw: ${(e as Error).stack ?? e}`);
    }
  }
}
