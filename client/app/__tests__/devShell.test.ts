import { describe, expect, it } from 'vitest';
import { mockState } from '../devShell.ts';

describe('dev shell mock state', () => {
  it('room: a lobby with two ready players, a spectator and a host', () => {
    const s = mockState('room', 4);
    expect(s.room?.phase).toBe('lobby');
    expect(s.room?.players).toHaveLength(4);
    expect(s.room?.players.filter((p) => p.ready)).toHaveLength(2);
    expect(s.room?.spectators).toHaveLength(1);
    expect(s.me).toEqual({ id: 'p1', spectator: false });
    expect(s.conn.status).toBe('connected');
  });
  it('game: a round in progress with opponent boards, targets and an out player', () => {
    const s = mockState('game', 6);
    expect(s.room?.phase).toBe('playing');
    expect(s.round?.players).toHaveLength(6);
    expect(Object.keys(s.boards)).not.toContain('p1');
    expect(Object.keys(s.boards)).toHaveLength(5);
    expect(s.places.p4).toBe(6);
    expect(s.targets.p0).toBe('p1');
  });
  it('results: a finished match with a winner', () => {
    const s = mockState('results', 3);
    expect(s.room?.phase).toBe('matchEnd');
    expect(s.matchEnd?.winner).toBe('p0');
  });
  it('player count is clamped to 2..6', () => {
    expect(mockState('room', 99).room?.players).toHaveLength(6);
    expect(mockState('room', 0).room?.players).toHaveLength(2);
  });
});
