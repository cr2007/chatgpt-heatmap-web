import { describe, expect, test } from "bun:test";
import { record, rubber, velocity, type Track } from "@/lib/drag";

describe("rubber", () => {
  test("gives way less the further it is pulled, and never past its room", () => {
    expect(rubber(0, 40)).toBe(0);
    expect(rubber(20, 40)).toBeLessThan(20);
    expect(rubber(80, 40) - rubber(40, 40)).toBeLessThan(rubber(40, 40));
    expect(rubber(10_000, 40)).toBeLessThan(40);
  });
});

describe("velocity", () => {
  test("no moves, one move or no time between them: 0", () => {
    expect(velocity([])).toBe(0);
    expect(velocity([{ t: 5, at: 10 }])).toBe(0);
    expect(
      velocity([
        { t: 5, at: 10 },
        { t: 5, at: 40 },
      ]),
    ).toBe(0);
  });

  test("measures over the last 6 moves only", () => {
    const track: Track = [];
    // 1 px/ms for 10 moves, then 3 px/ms for the last 6.
    for (let i = 0; i < 10; i++) record(track, i, i);
    for (let i = 1; i <= 6; i++) record(track, 9 + i, 9 + 3 * i);
    expect(track).toHaveLength(6);
    expect(velocity(track)).toBeCloseTo(3);
  });

  test("a move back toward the start is negative", () => {
    const track: Track = [];
    record(track, 0, 100);
    record(track, 10, 60);
    expect(velocity(track)).toBe(-4);
  });
});
