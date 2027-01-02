import { describe, expect, it } from 'vitest';
import { Coach } from '../coach';
import { Rewind, tryWords } from '../rewind';

const run = (still: boolean, dt = 1 / 60) => {
  const way = new Rewind(1013, 700, still);
  const seen = [{ s: way.s, cover: way.cover }];
  while (!way.done && seen.length < 2000) {
    way.step(dt);
    seen.push({ s: way.s, cover: way.cover });
  }
  return seen;
};

describe('the way back to before the stop', () => {
  it('runs back without a jump and never forward', () => {
    const seen = run(false);
    expect(seen[0].s).toBe(1013);
    expect(seen[seen.length - 1].s).toBe(700);
    seen.slice(1).forEach(({ s }, i) => {
      expect(s).toBeLessThanOrEqual(seen[i].s);
      expect(seen[i].s - s).toBeLessThan(4);
    });
    expect(seen.length / 60).toBeGreaterThan(2);
    expect(seen.length / 60).toBeLessThan(3);
  });

  it('takes longer on a slow computer, but makes no larger steps than 20 frames a second would', () => {
    const seen = run(false, 0.5);
    seen.slice(1).forEach(({ s }, i) => expect(seen[i].s - s).toBeLessThan(12));
  });

  it('only jumps while the blur covers everything, where less motion is asked for', () => {
    const seen = run(true);
    const jumps = seen.slice(1).filter(({ s }, i) => s !== seen[i].s);
    expect(jumps).toEqual([{ s: 700, cover: 1 }]);
  });

  it('brings its shade in and out', () => {
    for (const still of [true, false]) {
      const seen = run(still);
      expect(seen[0].cover).toBe(0);
      expect(seen[seen.length - 1].cover).toBe(0);
      expect(Math.max(...seen.map((v) => v.cover))).toBe(1);
    }
  });

  it('has no motion blur left where it starts, where it ends, and where nothing moves', () => {
    const way = new Rewind(1013, 700, false);
    expect(way.pace).toBe(0);
    for (let i = 0; i < 66; i++) way.step(1 / 60);
    expect(way.pace).toBeGreaterThan(0.95);
    while (!way.done) way.step(1 / 60);
    expect(way.pace).toBeCloseTo(0);
    const still = new Rewind(1013, 700, true);
    still.step(0.05);
    expect(still.pace).toBe(0);
  });

  it('holds the lessons until the train is there', () => {
    const c = new Coach();
    c.phase = 'retry';
    c.goBack();
    expect(c.holding).toBe(true);
    c.retried(2);
    expect(c.phase).toBe('solostop');
    expect(c.holding).toBe(false);
  });

  it('counts the tries', () => {
    expect([2, 3, 4, 9].map(tryWords).map((w) => w.split(' ')[0])).toEqual(['Second', 'Third', 'Another', 'Another']);
  });
});
