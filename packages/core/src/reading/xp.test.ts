import { describe, expect, it } from 'vitest';
import { awardReadingXp, type ReadingXpInput } from './xp';

const base: ReadingXpInput = {
  minutes: 3,
  readMs: 3 * 60_000,
  finishedBefore: false,
  own: false,
  day: '2026-11-17',
};

describe('awardReadingXp', () => {
  it('pays by the promised minutes', () => {
    expect(awardReadingXp(undefined, base)).toEqual({
      gained: 30,
      next: { total: 30, day: '2026-11-17', today: 30 },
    });
  });
  it('pays nothing for a repeat, an own text or a tap-through', () => {
    expect(awardReadingXp(undefined, { ...base, finishedBefore: true }).gained).toBe(0);
    expect(awardReadingXp(undefined, { ...base, own: true }).gained).toBe(0);
    expect(awardReadingXp(undefined, { ...base, readMs: 10_000 }).gained).toBe(0);
  });
  it('stops at the daily cap and pays the rest of it', () => {
    const kept = { total: 100, day: '2026-11-17', today: 50 };
    expect(awardReadingXp(kept, base)).toEqual({
      gained: 10,
      next: { total: 110, day: '2026-11-17', today: 60 },
    });
    expect(awardReadingXp({ ...kept, today: 60 }, base).gained).toBe(0);
  });
  it('starts the cap over on a new day', () => {
    const kept = { total: 100, day: '2026-11-16', today: 60 };
    expect(awardReadingXp(kept, base)).toEqual({
      gained: 30,
      next: { total: 130, day: '2026-11-17', today: 30 },
    });
  });
});
