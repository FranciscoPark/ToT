import {
  type ClientMsg,
  type Clock,
  HEARTBEAT_TIMEOUT_MS,
  isReliable,
  PROTOCOL_VERSION,
  RECONNECT_BACKOFF_MS,
  ReliableChannel,
  type ServerMsg,
  type Transport,
} from '../../shared/index.ts';

/*
 * A leave the server has not heard yet. The player pressed 나가기 while the link was down (or the leave frame was
 * never acked): the owner's decision (2026-12-18) is that the seat is given up at once, not held to the end of the
 * match. The server only takes `leave` from the seat's own session, so the courier proves it the usual way: a short,
 * separate socket does the resume handshake with the token (join.fresh: a new, empty stream on both sides, so the
 * leave is sequence 1 and the server takes it exactly once), sends `leave` on the reliable stream, waits for its ack
 * and closes. A badToken or roomNotFound answer means the seat is gone already: done as well.
 *
 * The courier never touches the app: nothing it hears reaches Connection's handlers or the store (no room screen,
 * no game resume). It keeps trying with RECONNECT_BACKOFF_MS until PENDING_LEAVE_MS after the press, also from the
 * home screen and after a reload or in a new tab (the list lives in localStorage), and runs beside any new session
 * the player starts, which has its own token.
 */

/**
 * How long a pending leave is tried for. The server holds a lapsed seat to the end of the match and then
 * LOBBY_SEAT_HOLD_MS (2 min) in the lobby; ten minutes covers the lobby hold several times over and a typical match.
 * Past it the token is dropped from storage and the server's own hold decides, as before.
 */
export const PENDING_LEAVE_MS = 10 * 60_000;

const LEAVES_KEY = 'tot.leaves';

export interface PendingLeave {
  code: string;
  token: string;
  name: string;
  /** clock.now() when the player pressed leave. */
  at: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface Attempt {
  transport: Transport | null;
  timer: unknown;
  tries: number;
}

export class LeaveCourier {
  private readonly attempts = new Map<string, Attempt>();
  private readonly connectFn: () => Transport;
  private readonly clock: Clock;
  private readonly storage: Store | null;
  /** Without storage (blocked) the list lives here only, until the page goes. */
  private memory: PendingLeave[] = [];
  /** Told whenever the list changes (a leave delivered, given up, expired or dropped). */
  private readonly listeners = new Set<() => void>();

  constructor(opts: { connect: () => Transport; clock: Clock; storage: Store | null }) {
    this.connectFn = opts.connect;
    this.clock = opts.clock;
    this.storage = opts.storage;
  }

  /** Leaves not delivered yet (expired ones are dropped on read). */
  get pending(): PendingLeave[] {
    const now = this.clock.now();
    const all = this.read();
    const live = all.filter((p) => now - p.at < PENDING_LEAVE_MS);
    if (live.length !== all.length) this.write(live);
    return live;
  }

  /** Queue a leave for this seat and start delivering it now. */
  add(seat: { code: string; token: string; name: string }): void {
    const list = this.read().filter((p) => p.token !== seat.token);
    list.push({ code: seat.code, token: seat.token, name: seat.name, at: this.clock.now() });
    this.write(list);
    this.flush();
  }

  /** Is a leave for this room still on its way? */
  hasPending(code: string): boolean {
    return this.pending.some((p) => p.code === code);
  }

  /** Call `fn` whenever the list changes; returns the unsubscribe. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Give up the leaves for this room now (their sockets close; the server's hold rules decide, as without them). */
  drop(code: string): void {
    for (const p of this.read()) if (p.code === code) this.done(p.token);
  }

  /** Try every pending leave now (page load, network back, page visible again); a try in flight is left alone. */
  flush(): void {
    const live = this.pending;
    for (const [token, a] of this.attempts) {
      if (!live.some((p) => p.token === token)) this.stop(token, a);
    }
    for (const p of live) {
      const a = this.attempts.get(p.token);
      if (a?.transport) continue;
      if (a) this.clock.clearTimeout(a.timer);
      this.tryOnce(p, a?.tries ?? 0);
    }
  }

  // -----------------------------------------------------------------------------------------------------------

  private tryOnce(p: PendingLeave, tries: number) {
    if (this.clock.now() - p.at >= PENDING_LEAVE_MS) return this.done(p.token);
    const t = this.connectFn();
    const a: Attempt = { transport: t, timer: null, tries };
    this.attempts.set(p.token, a);
    const channel = new ReliableChannel<ClientMsg, ServerMsg>({ isReliable: (m) => isReliable(m.t) });
    let sent = false;
    let over = false;
    const finish = (delivered: boolean) => {
      if (over) return;
      over = true;
      this.clock.clearTimeout(a.timer);
      a.transport = null;
      t.close();
      if (this.attempts.get(p.token) !== a) return;
      if (delivered) return this.done(p.token);
      // Not this time: wait the backoff step and go again (unless it expired meanwhile).
      const wait = RECONNECT_BACKOFF_MS[Math.min(a.tries, RECONNECT_BACKOFF_MS.length - 1)];
      a.tries++;
      a.timer = this.clock.setTimeout(() => {
        if (this.attempts.get(p.token) !== a) return;
        const cur = this.pending.find((q) => q.token === p.token);
        if (cur) this.tryOnce(cur, a.tries);
        else this.attempts.delete(p.token);
      }, wait);
    };
    const hello = () => {
      if (over) return;
      const join: ClientMsg = { t: 'join', code: p.code, name: p.name, v: PROTOCOL_VERSION, token: p.token, ack: 0, fresh: true };
      t.send(JSON.stringify({ m: join }));
    };
    t.onMessage((data) => {
      if (over) return;
      for (const m of channel.receive(data)) {
        if (m.t === 'welcome' && !sent) {
          sent = true;
          channel.attach((d) => t.send(d), m.ack, this.clock.now());
          channel.send({ t: 'leave' }, this.clock.now());
        } else if (m.t === 'error') {
          // The seat is gone already (left, released, server restarted) or this server speaks another version:
          // nothing left to deliver. `replaced`: another tab took this seat over while the leave was on its way, so
          // that tab is in use right now; leave it alone rather than take the seat back and forth.
          if (m.code === 'badToken' || m.code === 'roomNotFound' || m.code === 'badVersion' || m.code === 'replaced') return finish(true);
        }
      }
      if (sent && channel.unacked === 0) finish(true);
    });
    t.onClose(() => finish(false));
    // A socket that hangs (blocked network that never refuses) is dropped like a silent link.
    a.timer = this.clock.setTimeout(() => finish(false), HEARTBEAT_TIMEOUT_MS);
    if (t.isOpen) hello();
    else (t as Transport & { onOpen?: (cb: () => void) => void }).onOpen?.(hello);
  }

  private stop(token: string, a: Attempt) {
    this.attempts.delete(token);
    this.clock.clearTimeout(a.timer);
    const t = a.transport;
    a.transport = null;
    t?.close();
  }

  private done(token: string) {
    const a = this.attempts.get(token);
    if (a) this.stop(token, a);
    this.write(this.read().filter((p) => p.token !== token));
  }

  private read(): PendingLeave[] {
    if (!this.storage) return this.memory;
    try {
      const raw = this.storage.getItem(LEAVES_KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? list.filter(isPendingLeave) : [];
    } catch {
      return this.memory;
    }
  }

  private write(list: PendingLeave[]) {
    this.memory = list;
    if (this.storage) {
      try {
        if (list.length) this.storage.setItem(LEAVES_KEY, JSON.stringify(list));
        else this.storage.removeItem(LEAVES_KEY);
      } catch {
        /* blocked storage: kept in memory for this page */
      }
    }
    // After the store is written: a listener reads the list again.
    for (const fn of [...this.listeners]) fn();
  }
}

function isPendingLeave(x: unknown): x is PendingLeave {
  const p = x as PendingLeave;
  return !!p && typeof p.code === 'string' && typeof p.token === 'string' && typeof p.name === 'string' && typeof p.at === 'number';
}
