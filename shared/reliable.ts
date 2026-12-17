/*
 * The reliable stream over any Transport, one per player session (not per socket), on both ends.
 *
 * Every frame is JSON `{ s?, a?, m? }`:
 *   s  sequence number of a reliable message (1, 2, 3, ... per direction per session)
 *   a  cumulative ack: the highest sequence number received in order from the peer
 *   m  the message
 * A reliable message stays in the outbox until the peer acks it, is resent after `resendMs` without an ack, and
 * is resent in full when a new socket takes over the session (resume). The receiver delivers each sequence
 * number exactly once, in order, buffering anything that arrives early. Latest-wins messages travel with no `s`:
 * sent if the link is up, dropped otherwise, never resent.
 *
 * The channel never touches a socket or a timer itself: the owner gives it a writer (attach), feeds it frames
 * (receive) and calls tick(now) from its heartbeat. That keeps it testable on fake time.
 */

export interface ChannelOptions {
  /** Whether a message goes over the reliable stream (protocol.ts isReliable). */
  isReliable(msg: { t: string }): boolean;
  /** Resend an unacked message after this long. Default 1000 ms. */
  resendMs?: number;
}

interface Frame {
  s?: number;
  a?: number;
  m?: unknown;
}

export interface ChannelStats {
  sentReliable: number;
  resent: number;
  delivered: number;
  duplicates: number;
}

/** What a page must keep to carry its stream across a reload (sessionStorage): see ReliableChannel.state(). */
export interface ChannelState<Out> {
  nextSeq: number;
  received: number;
  outbox: { seq: number; msg: Out }[];
}

export class ReliableChannel<Out extends { t: string }, In> {
  private nextSeq = 1;
  private outbox: { seq: number; msg: Out; sentAt: number }[] = [];
  private received = 0;
  private early = new Map<number, In>();
  private write: ((data: string) => void) | null = null;
  private readonly resendMs: number;
  readonly stats: ChannelStats = { sentReliable: 0, resent: 0, delivered: 0, duplicates: 0 };

  private readonly opts: ChannelOptions;

  constructor(opts: ChannelOptions) {
    this.opts = opts;
    this.resendMs = opts.resendMs ?? 1000;
  }

  /** The durable part of the stream (sequence numbers and the unacked outbox), to survive a page reload. */
  state(): ChannelState<Out> {
    return { nextSeq: this.nextSeq, received: this.received, outbox: this.outbox.map((o) => ({ seq: o.seq, msg: o.msg })) };
  }

  /** Continue a stream saved with state() (a reloaded page): unacked messages go out again on the next attach. */
  restore(st: ChannelState<Out>): void {
    this.nextSeq = st.nextSeq;
    this.received = st.received;
    this.outbox = st.outbox.map((o) => ({ seq: o.seq, msg: o.msg, sentAt: 0 }));
    this.early.clear();
  }

  /** Highest sequence number received in order (send it in the resume handshake). */
  get receivedSeq(): number {
    return this.received;
  }

  /** Reliable messages not yet acked by the peer. */
  get unacked(): number {
    return this.outbox.length;
  }

  get attached(): boolean {
    return this.write !== null;
  }

  /**
   * Bind to a (new) socket's writer. Resends every unacked message (the peer drops the ones it already has);
   * `peerAck`, when known from the handshake, prunes the outbox first.
   */
  attach(write: (data: string) => void, peerAck?: number, now = 0): void {
    this.write = write;
    if (peerAck !== undefined) this.ack(peerAck);
    for (const o of this.outbox) {
      o.sentAt = now;
      this.stats.resent++;
      this.raw({ s: o.seq, a: this.received, m: o.msg });
    }
  }

  /** The socket is gone; reliable messages keep queueing until the next attach. */
  detach(): void {
    this.write = null;
  }

  /** Send one message; reliable ones are numbered and kept until acked. */
  send(msg: Out, now = 0): void {
    if (this.opts.isReliable(msg)) {
      const seq = this.nextSeq++;
      this.outbox.push({ seq, msg, sentAt: now });
      this.stats.sentReliable++;
      this.raw({ s: seq, a: this.received, m: msg });
    } else {
      this.raw({ a: this.received, m: msg });
    }
  }

  /**
   * Handle one incoming frame; returns the messages to act on now, in order (possibly none, possibly several when
   * a gap was filled). Malformed frames return [].
   */
  receive(data: string): In[] {
    let f: Frame;
    try {
      f = JSON.parse(data);
    } catch {
      return [];
    }
    if (typeof f !== 'object' || f === null) return [];
    if (typeof f.a === 'number') this.ack(f.a);
    if (f.m === undefined) return [];
    if (typeof f.s !== 'number') return [f.m as In];
    const out: In[] = [];
    if (f.s <= this.received || this.early.has(f.s)) {
      this.stats.duplicates++;
    } else if (f.s === this.received + 1) {
      out.push(f.m as In);
      this.received++;
      for (let next = this.early.get(this.received + 1); next !== undefined; next = this.early.get(this.received + 1)) {
        this.early.delete(this.received + 1);
        out.push(next);
        this.received++;
      }
    } else {
      this.early.set(f.s, f.m as In);
    }
    this.stats.delivered += out.length;
    // Ack every reliable frame (also duplicates: the peer may have missed our earlier ack).
    this.raw({ a: this.received });
    return out;
  }

  /** Resend what has waited too long for an ack. Call from the heartbeat. */
  tick(now: number): void {
    if (!this.write) return;
    for (const o of this.outbox) {
      if (now - o.sentAt >= this.resendMs) {
        o.sentAt = now;
        this.stats.resent++;
        this.raw({ s: o.seq, a: this.received, m: o.msg });
      }
    }
  }

  private ack(upTo: number) {
    while (this.outbox.length > 0 && this.outbox[0].seq <= upTo) this.outbox.shift();
  }

  private raw(f: Frame) {
    this.write?.(JSON.stringify(f));
  }
}

/**
 * Round-trip and clock offset from ping/pong. serverNow - offset = local time of the same instant, so a server
 * timestamp T happens locally at T - offset. Keeps the sample with the smallest round trip of the recent ones.
 */
export class ClockSync {
  private samples: { rtt: number; offset: number }[] = [];
  rtt = 0;
  offset = 0;

  /** sentAt / receivedAt: local clock; serverNow: from the pong. */
  sample(sentAt: number, receivedAt: number, serverNow: number): void {
    const rtt = Math.max(0, receivedAt - sentAt);
    const offset = serverNow - (sentAt + rtt / 2);
    this.samples.push({ rtt, offset });
    if (this.samples.length > 8) this.samples.shift();
    const best = this.samples.reduce((p, q) => (q.rtt < p.rtt ? q : p));
    this.rtt = rtt;
    this.offset = best.offset;
  }

  /** Local time of a server timestamp. */
  toLocal(serverMs: number): number {
    return serverMs - this.offset;
  }

  get synced(): boolean {
    return this.samples.length > 0;
  }
}
