import { describe, expect, it } from 'vitest';
import { DEFAULT_HANDLING, type Handling } from '../../settings/handling.ts';
import { InputHandler } from '../input.ts';

const H = (over: Partial<Handling> = {}): Handling => ({ ...DEFAULT_HANDLING, ...over });
const names = (a: { t: string }[]) => a.map((x) => x.t);

/** Poll every `dt` ms from `from` to `to` and gather the action names with their poll time. */
function run(inp: InputHandler, from: number, to: number, dt = 1) {
  const out: [number, string][] = [];
  for (let t = from; t <= to; t += dt) for (const a of inp.poll(t)) out.push([t, a.t]);
  return out;
}

describe('InputHandler DAS/ARR', () => {
  it('moves once on press, nothing during DAS, then repeats every ARR', () => {
    const inp = new InputHandler(H({ dasMs: 100, arrMs: 20 }));
    inp.keyDown('ArrowLeft', 0);
    const got = run(inp, 0, 200);
    expect(got[0]).toEqual([0, 'left']);
    expect(got.filter(([t]) => t > 0 && t < 100)).toEqual([]);
    const repeats = got.filter(([t]) => t >= 100).map(([t]) => t);
    expect(repeats).toEqual([100, 120, 140, 160, 180, 200]);
  });

  it('with ARR 0 slides to the wall after DAS', () => {
    const inp = new InputHandler(H({ dasMs: 100, arrMs: 0 }));
    inp.keyDown('ArrowRight', 0);
    const got = run(inp, 0, 150, 10);
    expect(got.filter(([, n]) => n === 'right')).toEqual([[0, 'right']]);
    expect(got.some(([t, n]) => n === 'rightWall' && t >= 100)).toBe(true);
    expect(got.some(([t, n]) => n === 'rightWall' && t < 100)).toBe(false);
  });

  it('catches up repeats after a long frame', () => {
    const inp = new InputHandler(H({ dasMs: 100, arrMs: 20 }));
    inp.keyDown('ArrowLeft', 0);
    inp.poll(0);
    const late = inp.poll(300); // repeats at 100,120,...,300 = 11
    expect(names(late).filter((n) => n === 'left')).toHaveLength(11);
    expect(names(inp.poll(310))).toEqual([]);
    expect(names(inp.poll(320))).toEqual(['left']);
  });

  it('release stops repeating and a new press restarts DAS', () => {
    const inp = new InputHandler(H({ dasMs: 100, arrMs: 20 }));
    inp.keyDown('ArrowLeft', 0);
    run(inp, 0, 130);
    inp.keyUp('ArrowLeft', 130);
    expect(run(inp, 131, 300)).toEqual([]);
    inp.keyDown('ArrowLeft', 300);
    const got = run(inp, 300, 380);
    expect(got.map(([t]) => t)).toEqual([300]);
  });

  it('latest direction wins; the older one resumes charged on release', () => {
    const inp = new InputHandler(H({ dasMs: 100, arrMs: 20 }));
    inp.keyDown('ArrowLeft', 0);
    run(inp, 0, 150);
    inp.keyDown('ArrowRight', 150);
    const during = run(inp, 150, 200);
    expect(during[0]).toEqual([150, 'right']);
    expect(during.every(([, n]) => n === 'right')).toBe(true);
    inp.keyUp('ArrowRight', 200);
    const after = run(inp, 201, 260);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every(([, n]) => n === 'left')).toBe(true);
    // No fresh DAS wait: the first resumed repeat comes within one ARR.
    expect(after[0][0]).toBeLessThanOrEqual(201 + 20);
  });

  it('ignores OS key repeat for one-shot keys', () => {
    const inp = new InputHandler();
    inp.keyDown('Space', 0);
    inp.keyDown('Space', 30);
    inp.keyDown('Space', 60);
    expect(names(inp.poll(60))).toEqual(['hardDrop']);
    inp.keyUp('Space', 70);
    inp.keyDown('Space', 80);
    expect(names(inp.poll(80))).toEqual(['hardDrop']);
  });

  it('maps rotation, hold and both clockwise keys', () => {
    const inp = new InputHandler();
    inp.keyDown('ArrowUp', 0);
    inp.keyDown('KeyX', 0);
    inp.keyDown('KeyZ', 0);
    inp.keyDown('KeyC', 0);
    expect(names(inp.poll(0))).toEqual(['cw', 'cw', 'ccw', 'hold']);
  });

  it('soft drop is held state and reported once per change', () => {
    const inp = new InputHandler();
    inp.keyDown('ArrowDown', 0);
    expect(inp.poll(0)).toEqual([{ t: 'softDrop', on: true }]);
    expect(inp.poll(10)).toEqual([]);
    inp.keyUp('ArrowDown', 20);
    expect(inp.poll(20)).toEqual([{ t: 'softDrop', on: false }]);
  });

  it('honours remapped keys and ignores unknown ones', () => {
    const inp = new InputHandler(H({ keys: { ...DEFAULT_HANDLING.keys, left: ['KeyA'], hardDrop: ['Enter'] } }));
    inp.keyDown('ArrowLeft', 0);
    inp.keyDown('KeyA', 0);
    inp.keyDown('Enter', 0);
    expect(names(inp.poll(0))).toEqual(['left', 'hardDrop']);
    expect(inp.handles('ArrowLeft')).toBe(false);
    expect(inp.handles('KeyA')).toBe(true);
  });

  it('releaseAll drops held keys and pending actions', () => {
    const inp = new InputHandler(H({ dasMs: 10, arrMs: 5 }));
    inp.keyDown('ArrowLeft', 0);
    inp.keyDown('ArrowDown', 0);
    inp.poll(0);
    inp.releaseAll();
    expect(names(inp.poll(100))).toEqual(['softDrop']);
    expect(inp.poll(200)).toEqual([]);
  });
});
