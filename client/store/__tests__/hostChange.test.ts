import { describe, expect, it } from 'vitest';
import type { RoomView, ServerMsg } from '../../../shared/index.ts';
import { initialState, reduce } from '../store.ts';

const player = (id: string, name: string) => ({ id, name }) as RoomView['players'][number];
function room(hostId: string, ids = ['a', 'b', 'c'], phase = 'lobby'): RoomView {
  return { code: 'ABCD', hostId, phase, players: ids.map((i) => player(i, i.toUpperCase())), spectators: [] } as unknown as RoomView;
}
const welcome = (r: RoomView, you: string) => ({ t: 'welcome', you, spectator: false, room: r, lanUrls: [] }) as unknown as ServerMsg;
const roomMsg = (r: RoomView) => ({ t: 'room', room: r }) as unknown as ServerMsg;

describe('host change notice state', () => {
  it('no notice for the first room view after joining or resuming', () => {
    let s = reduce(initialState(), welcome(room('a'), 'b'));
    expect(s.hostChange).toBeNull();
    s = reduce(s, welcome(room('c'), 'b')); // resume: a fresh welcome with another host
    expect(s.hostChange).toBeNull();
    s = reduce(s, roomMsg(room('c')));
    expect(s.hostChange).toBeNull();
  });
  it('others: names the new host, on any phase', () => {
    let s = reduce(initialState(), welcome(room('a', ['a', 'b', 'c'], 'playing'), 'c'));
    s = reduce(s, roomMsg(room('b', ['b', 'c'], 'playing')), 1234);
    expect(s.hostChange).toEqual({ from: 'a', to: 'b', name: 'B', self: false, at: 1234 });
  });
  it('me: marked self', () => {
    let s = reduce(initialState(), welcome(room('a'), 'b'));
    s = reduce(s, roomMsg(room('b', ['b', 'c'])), 99);
    expect(s.hostChange).toMatchObject({ to: 'b', self: true, at: 99 });
  });
  it('survives screen changes and unrelated room updates', () => {
    let s = reduce(initialState(), welcome(room('a'), 'c'));
    s = reduce(s, roomMsg(room('b', ['b', 'c'], 'playing')));
    const kept = s.hostChange;
    s = reduce(s, roomMsg(room('b', ['b', 'c'], 'matchEnd')));
    s = reduce(s, roomMsg(room('b', ['b', 'c'], 'lobby')));
    expect(s.hostChange).toBe(kept);
  });
});
