import { describe, expect, it } from 'vitest';
import type { RoomView, ServerMsg } from '../../../shared/index.ts';
import { initialState, reduce } from '../store.ts';

const room = { code: 'ABCD', phase: 'lobby', hostId: 'p1', players: [], spectators: [] } as unknown as RoomView;
const welcome = (extra: Partial<Extract<ServerMsg, { t: 'welcome' }>>): ServerMsg => ({
  t: 'welcome',
  you: 'p2',
  token: 't',
  spectator: false,
  room,
  serverNow: 0,
  lanUrls: [],
  resumed: false,
  ack: 0,
  ...extra,
});

describe('store: a held seat taken back by nickname (decision #33)', () => {
  it('welcome.retaken stamps retakenAt for the notice; any other welcome clears it', () => {
    let s = reduce(initialState(), welcome({ resumed: true, retaken: true }), 5000);
    expect(s.retakenAt).toBe(5000);
    expect(s.me).toEqual({ id: 'p2', spectator: false });
    s = reduce(s, welcome({ resumed: true }), 9000);
    expect(s.retakenAt).toBeNull();
    expect(reduce(initialState(), welcome({}), 1).retakenAt).toBeNull();
  });
});
