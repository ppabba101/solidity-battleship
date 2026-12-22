import { expect, test } from 'vitest';
import { chooseShot } from './bot.ts';
import { has, LENGTHS, onBoard, pack, randomFleet, squares, truth } from './fleet.ts';
import { count } from './testing.ts';

test('random fleets are legal', () => {
  for (let i = 0; i < 500; i++) {
    const fleet = randomFleet();
    expect(fleet.every((ship, s) => onBoard(ship, LENGTHS[s]))).toBe(true);
    expect(count(pack(fleet))).toBe(17);
  }
});

test('the bot never repeats a shot, and finds the fleet well before the board runs out', () => {
  const shots = Array.from({ length: 60 }, () => {
    const fleet = randomFleet();
    const record = { fired: 0n, hits: 0n, sunk: [] as { ship: number; square: number }[] };
    let n = 0;
    while (count(record.hits) < 17) {
      const square = chooseShot(record);
      expect(has(record.fired, square)).toBe(false);
      const { hit, sunk } = truth(fleet, square, record.hits);
      record.fired |= 1n << BigInt(square);
      if (hit) record.hits |= 1n << BigInt(square);
      if (sunk) record.sunk.push({ ship: sunk, square });
      n++;
    }
    return n;
  });
  const mean = shots.reduce((a, b) => a + b) / shots.length;
  expect(mean).toBeGreaterThan(30);
  expect(mean).toBeLessThan(60);
});

test('squares of a ship run right or down from its top-left corner', () => {
  expect(squares({ x: 5, y: 8, down: false }, 2)).toEqual([85, 86]);
  expect(squares({ x: 5, y: 7, down: true }, 3)).toEqual([75, 85, 95]);
});
