import {
  type ClientMsg,
  type ClientMsgOf,
  ClockSync,
  type Clock,
  HEARTBEAT_MS,
  HEARTBEAT_TIMEOUT_MS,
  isReliable,
  PROTOCOL_VERSION,
  realClock,
  RECONNECT_BACKOFF_MS,
  RECONNECT_GRACE_MS,
  ReliableChannel,
  type ChannelState,
  RESEND_MS,
  type ServerMsg,
  type ServerMsgOf,
  type ServerMsgType,
  type Transport,
  WS_PATH,
} from '../../shared/index.ts';
import { LeaveCourier } from './leaveCourier.ts';

/*
 * The one connection to the game server. Owns the socket, the reliable channel (shared/reliable.ts), the heartbeat
 * and clock sync, and reconnects by itself: a dropped link resumes the same seat with the session token, and every
 * reliable message in both directions arrives exactly once. Screens never touch a socket; they call send() and
 * read the store (client/store), or subscribe to one message type with on().
 */

export type ConnStatus =
  /** No room yet. */
  | 'idle'
  | 'connecting'
  | 'connected'
  /**
   * Link lost, trying again (with backoff, for as long as it takes). `deadline` is the end of the grace
   * (RECONNECT_GRACE_MS): past it the player is out of the current round but the server holds the seat, name and
   * wins (decision #25), so the client keeps trying.
   */
  | 'reconnecting'
  /** Gave up: the server answered that the seat is gone (unknown token or room). */
  | 'lost';

export interface ConnState {
  status: ConnStatus;
  /** Last ping round trip in ms (0 before the first pong). */
  rttMs: number;
  /** Local ms timestamp when the grace ends while reconnecting (out of the current round after it), else null. */
  deadline: number | null;
}

/**
 * Ms left of the reconnect grace at local time `now` (0 once it has run out; the server then counts me out of the
 * round, decision #25), or null when the link is not reconnecting. The banner, the badge and the own board all read
 * the grace from here.
 */
export function graceLeftMs(c: ConnState, now: number): number | null {
  if (c.status !== 'reconnecting') return null;
  return Math.max(0, (c.deadline ?? now) - now);
}

/** What to say when the socket (re)opens. */
type Intent = { t: 'create'; name: string } | { t: 'join'; code: string; name: string; spectate?: boolean };

export interface ConnectionOptions {
  /** ws:// URL; default: this page's host + WS_PATH. */
  url?: string;
  /** Socket factory (tests pass createMemoryLink().a). */
  connect?: (url: string) => Transport;
  clock?: Clock;
  /** Where the resume token lives (default sessionStorage: one seat per tab, survives a reload). */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /**
   * Where leaves not yet delivered live (leaveCourier.ts). Default localStorage, so a leave pressed offline still goes
   * out from a new tab after this one was closed; when `storage` is given and this is not, the same one.
   */
  leaveStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

/** How long leave() waits for the server to ack its `leave` before handing it to the courier. */
const LEAVE_ACK_MS = 1000;
/**
 * How long join() waits for a pending leave of the same room to settle before it opens its socket. Past it the leave
 * is dropped and the join goes ahead (and takes the held seat over by nickname, decision #33).
 */
export const LEAVE_HOLD_MS = 3000;

const TOKEN_KEY = 'tot.session';
/** The reliable stream (sequence numbers, unacked attacks/dead/...) so a page reload resends what was in flight. */
const STREAM_KEY = 'tot.stream';

type Handler<T extends ServerMsgType> = (msg: ServerMsgOf<T>) => void;

export class Connection {
  state: ConnState = { status: 'idle', rttMs: 0, deadline: null };
  readonly clockSync = new ClockSync();
  private channel = new ReliableChannel<ClientMsg, ServerMsg>({ isReliable: (m) => isReliable(m.t) });
  private transport: Transport | null = null;
  private intent: Intent | null = null;
  private session: { code: string; token: string; name: string } | null = null;
  private lost: { code: string; name: string } | null = null;
  /** The server runs another build (`badVersion`): only a page reload can help. Cleared by create/join. */
  private wrongBuild = false;
  /**
   * The seat another tab took over (`replaced`). Kept in memory only, never in storage, so that this tab can take it
   * back when the player asks (takeBack); nothing takes it back by itself, or two tabs with one token would steal the
   * seat from each other forever.
   */
  private replaced: { code: string; token: string; name: string } | null = null;
  private handlers = new Map<string, Set<(m: ServerMsg) => void>>();
  private stateCbs = new Set<(s: ConnState) => void>();
  private timer: unknown = null;
  private retryTimer: unknown = null;
  private attempt = 0;
  private lastHeard = 0;
  private pingN = 0;
  private pings = new Map<number, number>();
  private readonly clock: Clock;
  /** A welcome came in on this Connection: its reliable channel has history (false right after a page reload). */
  private welcomed = false;
  /** The stream came back from sessionStorage after a reload (join.reload instead of join.fresh). */
  private restoredStream = false;
  private you = '';
  /** Round of the garbage ids below. */
  private garbageRound = 0;
  /** Highest garbage id handed to the game this round; stamped on every board as `gid` (after a reload the server
   * sends the garbage after the last board's gid again). */
  private gid = 0;
  private readonly url: string;
  private readonly connectFn: (url: string) => Transport;
  private readonly storage: ConnectionOptions['storage'];
  /** Delivers leaves pressed while the link was down, on sockets of its own (never through this one's handlers). */
  private readonly courier: LeaveCourier;
  /** A join waiting for a leave of the same room (holdForLeave): cancels the wait. */
  private hold: (() => void) | null = null;

  constructor(opts: ConnectionOptions = {}) {
    this.clock = opts.clock ?? realClock;
    this.url = opts.url ?? defaultUrl();
    this.connectFn = opts.connect ?? browserSocket;
    this.storage = opts.storage === undefined ? safeSessionStorage() : opts.storage;
    const leaveStorage = opts.leaveStorage !== undefined ? opts.leaveStorage : opts.storage !== undefined ? opts.storage : safeLocalStorage();
    this.courier = new LeaveCourier({ connect: () => this.connectFn(this.url), clock: this.clock, storage: leaveStorage });
    // Leaves from before a reload (or from a closed tab) go out once this page is up.
    this.clock.setTimeout(() => this.courier.flush(), 0);
    try {
      const saved = this.storage?.getItem(TOKEN_KEY);
      if (saved) this.session = JSON.parse(saved);
      const stream = this.session && this.storage?.getItem(STREAM_KEY);
      if (stream) {
        const st = JSON.parse(stream) as { token: string; you: string; round: number; gid: number; state: ChannelState<ClientMsg> };
        if (st.token === this.session!.token) {
          this.channel.restore(st.state);
          this.you = st.you;
          this.garbageRound = st.round;
          this.gid = st.gid;
          this.restoredStream = true;
        }
      }
    } catch {
      this.session = null;
    }
  }

  /** A saved session from before a reload, if any (the app offers to resume it). */
  get savedSession(): { code: string; name: string } | null {
    return this.session && { code: this.session.code, name: this.session.name };
  }

  /** The room whose seat was given up (grace over, or the server no longer knows the token): offered for a rejoin as a new player or spectator. Cleared by create/join. */
  get lostRoom(): { code: string; name: string } | null {
    return this.lost;
  }

  /** The server answered `badVersion` (it was updated since this page loaded): the page must be reloaded. */
  get outdated(): boolean {
    return this.wrongBuild;
  }

  /** The room this tab was pushed out of by another tab with the same token (e.g. "Duplicate tab"). Cleared by create/join/takeBack/dismissReplaced. */
  get replacedRoom(): { code: string; name: string } | null {
    return this.replaced && { code: this.replaced.code, name: this.replaced.name };
  }

  /** Take the seat back from the other tab (an explicit player action only: the other tab then stops the same way). */
  takeBack(): boolean {
    const r = this.replaced;
    if (!r) return false;
    this.replaced = null;
    this.lost = null;
    this.session = r;
    // The other tab's join reset the server's channel: start both directions over with an empty channel, like a
    // reload without a saved stream (nothing queued while this tab was out may be replayed into the seat).
    this.channel = new ReliableChannel({ isReliable: (m) => isReliable(m.t), resendMs: RESEND_MS });
    this.welcomed = false;
    this.restoredStream = false;
    this.attempt = 0;
    this.you = '';
    this.garbageRound = 0;
    this.gid = 0;
    this.state = { status: 'idle', rttMs: this.state.rttMs, deadline: null };
    this.intent = { t: 'join', code: r.code, name: r.name };
    this.open();
    return true;
  }

  /** Forget the room another tab took over (the player went on without it). */
  dismissReplaced(): void {
    this.replaced = null;
  }

  /** Local clock now (the clock `state.deadline` is on). */
  now(): number {
    return this.clock.now();
  }

  /** Server clock now, estimated (ms epoch). */
  serverNow(): number {
    return this.clock.now() + this.clockSync.offset;
  }

  /** Local clock time of a server timestamp (e.g. the round's startAt). */
  toLocal(serverMs: number): number {
    return this.clockSync.toLocal(serverMs);
  }

  create(name: string): void {
    this.hold?.();
    this.courier.flush();
    this.lost = null;
    this.wrongBuild = false;
    this.replaced = null;
    this.forgetSession();
    this.intent = { t: 'create', name };
    this.open();
  }

  join(code: string, name: string, spectate?: boolean): void {
    this.hold?.();
    this.courier.flush();
    this.lost = null;
    this.wrongBuild = false;
    this.replaced = null;
    if (this.session && this.session.code !== code) this.forgetSession();
    this.intent = { t: 'join', code, name, spectate };
    if (!this.holdForLeave(code)) this.open();
  }

  /**
   * The player left this room while the link was down and now joins it again before that leave reached the server.
   * The leave wins (owner, 2026-12-18: 나가기를 누르면 자리는 바로 비우기): wait until the courier has delivered it,
   * or learnt the seat is gone (badToken/roomNotFound/expired), then join as a new player in a fresh seat; the left
   * seat's wins are gone with it. Joining at once would race the courier, whose token resume marks the seat
   * connected for a moment, and the name join would hear a plain nameTaken.
   * The wait is bounded (LEAVE_HOLD_MS): if the leave has not settled by then (the courier cannot reach the server),
   * the pending leave is dropped and the join goes ahead, so it takes the held seat over by nickname (decision #33).
   * A pending leave for another room never delays a join.
   */
  private holdForLeave(code: string): boolean {
    if (!this.courier.hasPending(code)) return false;
    if (this.state.status !== 'connecting') this.setState({ ...this.state, status: 'connecting' });
    const go = (timedOut: boolean) => {
      cancel();
      if (timedOut) this.courier.drop(code);
      if (this.intent?.t === 'join' && this.intent.code === code) this.open();
    };
    const off = this.courier.onChange(() => !this.courier.hasPending(code) && go(false));
    const timer = this.clock.setTimeout(() => go(true), LEAVE_HOLD_MS);
    const cancel = () => {
      off();
      this.clock.clearTimeout(timer);
      if (this.hold === cancel) this.hold = null;
    };
    this.hold = cancel;
    return true;
  }

  /** Re-enter the saved session after a page reload. */
  resume(): boolean {
    if (!this.session) return false;
    this.intent = { t: 'join', code: this.session.code, name: this.session.name };
    this.open();
    return true;
  }

  /** Send a message. Reliable types queue while the link is down and go out on resume; latest-wins types drop. */
  send(msg: Exclude<ClientMsg, { t: 'create' | 'join' }>): void {
    // Garbage dispatched before this lock is in the board's pending count by now (the play loop drains every frame).
    if (msg.t === 'board') msg = { ...msg, gid: this.gid };
    this.channel.send(msg, this.clock.now());
    if (isReliable(msg.t)) this.persistStream();
  }

  /**
   * The page is visible again (app switched back, screen unlocked, page restored from the back/forward cache, network
   * back). A phone freezes a hidden page and its timers, so the silence check below has not run and a dead link can
   * still look open: check it now, and if a retry was only waiting for its timer, retry at once. The seat is taken
   * back by the same resume path as any other reconnect; nothing here gives up or drops a session.
   */
  wake(): void {
    this.courier.flush();
    if (!this.intent || !this.session) return;
    if (!this.transport) {
      if (this.state.status === 'reconnecting') this.open();
      return;
    }
    if (this.clock.now() - this.lastHeard > HEARTBEAT_TIMEOUT_MS) {
      const t = this.transport;
      this.transport = null;
      t.close();
      this.onLinkDown();
    }
  }

  /**
   * Leave the room for good. The seat is given up at once even when the link is down (owner decision 2026-12-18):
   * on a live link the `leave` goes out here and the socket closes once the server acked it; with no live link, or
   * no ack within LEAVE_ACK_MS, the courier delivers it on a socket of its own when the network is back.
   */
  leave(): void {
    this.hold?.();
    const seat = this.session;
    const t = this.transport;
    const ch = this.channel;
    const live = seat && t?.isOpen && ch.attached ? { seat, t } : null;
    if (live) this.send({ t: 'leave' });
    this.forgetSession();
    this.intent = null;
    this.stopTimers();
    this.transport = null;
    if (live) {
      let over = false;
      const settle = (acked: boolean) => {
        if (over) return;
        over = true;
        this.clock.clearTimeout(timer);
        live.t.close();
        if (!acked) this.courier.add(live.seat);
      };
      const timer = this.clock.setTimeout(() => settle(false), LEAVE_ACK_MS);
      // Only the ack matters now; nothing from this socket reaches the handlers any more.
      live.t.onMessage((d) => {
        ch.receive(d);
        if (ch.unacked === 0) settle(true);
      });
      live.t.onClose(() => settle(ch.unacked === 0));
    } else {
      t?.close();
      ch.detach();
      if (seat) this.courier.add(seat);
    }
    this.setState({ status: 'idle', rttMs: this.state.rttMs, deadline: null });
  }

  /** Leaves pressed with the link down that the server has not heard yet (leaveCourier.ts). */
  get pendingLeaves(): { code: string; name: string }[] {
    return this.courier.pending.map((p) => ({ code: p.code, name: p.name }));
  }

  on<T extends ServerMsgType>(type: T, fn: Handler<T>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn as (m: ServerMsg) => void);
    return () => set.delete(fn as (m: ServerMsg) => void);
  }

  /** Every server message, after on() handlers of its type (the store reducer uses this). */
  onAny(fn: (msg: ServerMsg) => void): () => void {
    return this.on('*' as ServerMsgType, fn as Handler<ServerMsgType>);
  }

  onState(fn: (s: ConnState) => void): () => void {
    this.stateCbs.add(fn);
    return () => this.stateCbs.delete(fn);
  }

  // -----------------------------------------------------------------------------------------------------------

  private open() {
    this.clock.clearTimeout(this.retryTimer);
    this.transport?.close();
    this.channel.detach();
    if (this.state.status !== 'reconnecting') this.setState({ ...this.state, status: 'connecting' });
    const t = this.connectFn(this.url);
    this.transport = t;
    this.lastHeard = this.clock.now();
    const opened = () => {
      if (this.transport !== t) return;
      this.handshake();
    };
    // Browser sockets open later; memory links are open at once.
    if (t.isOpen) opened();
    else (t as Transport & { onOpen?: (cb: () => void) => void }).onOpen?.(opened);
    t.onMessage((d) => this.transport === t && this.onFrame(d));
    t.onClose(() => this.transport === t && this.onLinkDown());
    this.startTimers();
  }

  private handshake() {
    const t = this.transport;
    if (!t || !this.intent) return;
    let m: ClientMsgOf<'create'> | ClientMsgOf<'join'>;
    if (this.session && this.intent.t === 'join' && this.session.code === this.intent.code) {
      m = { t: 'join', code: this.session.code, name: this.session.name, v: PROTOCOL_VERSION, token: this.session.token, ack: this.channel.receivedSeq, ...(!this.welcomed && (this.restoredStream ? { reload: true } : { fresh: true })) };
    } else if (this.intent.t === 'create') {
      m = { t: 'create', name: this.intent.name, v: PROTOCOL_VERSION };
    } else {
      m = { t: 'join', code: this.intent.code, name: this.intent.name, v: PROTOCOL_VERSION, spectate: this.intent.spectate };
    }
    t.send(JSON.stringify({ m }));
  }

  private onFrame(data: string) {
    this.lastHeard = this.clock.now();
    for (const msg of this.channel.receive(data)) this.dispatch(msg);
    this.persistStream();
  }

  /** Save the stream so a reload can carry on with it (sessionStorage writes are synchronous). */
  private persistStream() {
    if (!this.session || !this.storage) return;
    try {
      this.storage.setItem(STREAM_KEY, JSON.stringify({ token: this.session.token, you: this.you, round: this.garbageRound, gid: this.gid, state: this.channel.state() }));
    } catch {
      /* blocked storage: a reload falls back to join.fresh */
    }
  }

  private newRound(round: number, gid: number) {
    if (round !== this.garbageRound) {
      this.garbageRound = round;
      this.gid = 0;
    }
    this.gid = Math.max(this.gid, gid);
  }

  private dispatch(msg: ServerMsg) {
    switch (msg.t) {
      case 'start':
        this.newRound(msg.round, 0);
        break;
      case 'resume':
        if (msg.round) this.newRound(msg.round.round, msg.round.boards[this.you]?.gid ?? 0);
        break;
      case 'garbage':
        this.gid = Math.max(this.gid, msg.id);
        break;
      case 'welcome': {
        if (!msg.resumed || msg.retaken) this.channel = new ReliableChannel({ isReliable: (m) => isReliable(m.t) });
        if (msg.retaken) {
          // A held seat taken back by nickname: a new stream, and nothing of an earlier seat's garbage count.
          this.garbageRound = 0;
          this.gid = 0;
        }
        const t = this.transport!;
        this.channel.attach((d) => t.send(d), msg.ack, this.clock.now());
        // A seat taken back by nickname keeps its own spelling (the joiner may have typed 'ann' for 'Ann').
        const seatName = msg.retaken ? [...msg.room.players, ...msg.room.spectators].find((p) => p.id === msg.you)?.name : undefined;
        this.session = { code: msg.room.code, token: msg.token, name: seatName ?? this.intent?.name ?? this.session?.name ?? '' };
        this.intent = { t: 'join', code: msg.room.code, name: this.session.name };
        try {
          this.storage?.setItem(TOKEN_KEY, JSON.stringify(this.session));
        } catch {
          /* blocked storage: resume works until reload */
        }
        this.welcomed = true;
        this.you = msg.you;
        this.persistStream();
        this.attempt = 0;
        this.setState({ status: 'connected', rttMs: this.state.rttMs, deadline: null });
        this.ping();
        break;
      }
      case 'pong': {
        const sent = this.pings.get(msg.n);
        this.pings.delete(msg.n);
        if (sent !== undefined) {
          this.clockSync.sample(sent, this.clock.now(), msg.serverNow);
          if (this.clockSync.rtt !== this.state.rttMs) this.setState({ ...this.state, rttMs: Math.round(this.clockSync.rtt) });
        }
        break;
      }
      case 'error':
        if (msg.code === 'badToken' || msg.code === 'roomNotFound') {
          // The server no longer knows this seat (restart, or grace over and the room is gone).
          if (this.session) this.giveUp(msg.code === 'badToken');
        }
        if (msg.code === 'badVersion') {
          // The server was updated since this page loaded: no retry can work (and none must loop on "reconnecting").
          // Stop for good, for a resume as well as a first create/join, and ask for a reload.
          this.wrongBuild = true;
          this.giveUp(false);
        }
        if (msg.code === 'replaced') {
          // Another tab with this token (a duplicated tab copies sessionStorage) has the seat now. Stop here and forget
          // the saved session, or home would resume it and take the seat back, and the other tab the same, forever.
          // The session is set from the first welcome (or the saved one after a reload) until leave(); another tab can only
          // hold the token after that welcome, and the server only replaces a socket with a session. So it is null here
          // only after leave() (the player left on purpose: nothing to tell).
          if (this.session) this.replaced = this.session;
          this.intent = null;
          // Done with this socket at once (as giveUp): nothing the play lane sends from now on goes anywhere.
          this.stopTimers();
          const t = this.transport;
          this.transport = null;
          this.channel.detach();
          t?.close();
          this.forgetSession();
          this.setState({ status: 'idle', rttMs: this.state.rttMs, deadline: null });
        }
        break;
    }
    for (const fn of this.handlers.get(msg.t) ?? []) fn(msg);
    for (const fn of this.handlers.get('*') ?? []) fn(msg);
  }

  private onLinkDown() {
    this.channel.detach();
    this.transport = null;
    if (!this.intent) {
      this.stopTimers();
      if (this.state.status !== 'lost') this.setState({ ...this.state, status: 'idle', deadline: null });
      return;
    }
    if (!this.session) {
      // Never got in: report and stop (the lobby shows the error).
      this.stopTimers();
      this.setState({ ...this.state, status: 'lost', deadline: null });
      return;
    }
    // Past the deadline the server still holds the seat (decision #25): keep trying until it says the seat is gone.
    const deadline = this.state.deadline ?? this.clock.now() + RECONNECT_GRACE_MS;
    this.setState({ status: 'reconnecting', rttMs: this.state.rttMs, deadline });
    const wait = RECONNECT_BACKOFF_MS[Math.min(this.attempt, RECONNECT_BACKOFF_MS.length - 1)];
    this.attempt++;
    this.retryTimer = this.clock.setTimeout(() => this.open(), wait);
  }

  /**
   * Stop for good: no more reconnect attempts, the saved session is dropped. `offerRejoin` keeps the room's code
   * and name in lostRoom so the UI can offer to join it again as a new player or spectator.
   */
  private giveUp(offerRejoin: boolean) {
    this.lost = offerRejoin && this.session ? { code: this.session.code, name: this.session.name } : null;
    this.intent = null;
    this.stopTimers();
    const t = this.transport;
    this.transport = null;
    this.channel.detach();
    t?.close();
    this.forgetSession();
    this.setState({ status: 'lost', rttMs: this.state.rttMs, deadline: null });
  }

  private ping() {
    if (!this.transport?.isOpen) return;
    const n = ++this.pingN;
    this.pings.set(n, this.clock.now());
    if (this.pings.size > 16) this.pings.delete(this.pings.keys().next().value!);
    this.send({ t: 'ping', n });
  }

  private startTimers() {
    if (this.timer !== null) return;
    const beat = () => {
      this.timer = this.clock.setTimeout(beat, HEARTBEAT_MS);
      if (!this.transport) return;
      if (this.clock.now() - this.lastHeard > HEARTBEAT_TIMEOUT_MS) {
        // Silent link: drop it and reconnect.
        const t = this.transport;
        this.transport = null;
        t.close();
        this.onLinkDown();
        return;
      }
      if (this.channel.attached) {
        this.ping();
        this.channel.tick(this.clock.now());
      }
    };
    this.timer = this.clock.setTimeout(beat, HEARTBEAT_MS);
  }

  private stopTimers() {
    this.clock.clearTimeout(this.timer);
    this.clock.clearTimeout(this.retryTimer);
    this.timer = null;
  }

  private forgetSession() {
    this.session = null;
    this.channel = new ReliableChannel({ isReliable: (m) => isReliable(m.t), resendMs: RESEND_MS });
    try {
      this.storage?.removeItem(TOKEN_KEY);
      this.storage?.removeItem(STREAM_KEY);
    } catch {
      /* ignore */
    }
  }

  private setState(s: ConnState) {
    this.state = s;
    for (const fn of this.stateCbs) fn(s);
  }
}

function defaultUrl(): string {
  if (typeof location === 'undefined') return `ws://localhost:5173${WS_PATH}`;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`;
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** A browser WebSocket as a Transport (with onOpen, which Connection waits for). */
export function browserSocket(url: string): Transport & { onOpen(cb: () => void): void } {
  const ws = new WebSocket(url);
  const closeCbs: (() => void)[] = [];
  let closed = false;
  const fireClose = () => {
    if (closed) return;
    closed = true;
    for (const cb of closeCbs) cb();
  };
  ws.addEventListener('close', fireClose);
  ws.addEventListener('error', fireClose);
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(d) {
      if (ws.readyState === WebSocket.OPEN) ws.send(d);
    },
    close() {
      ws.close();
      fireClose();
    },
    onMessage(cb) {
      ws.addEventListener('message', (e) => typeof e.data === 'string' && cb(e.data));
    },
    onClose(cb) {
      closeCbs.push(cb);
    },
    onOpen(cb) {
      ws.addEventListener('open', cb);
    },
  };
}
