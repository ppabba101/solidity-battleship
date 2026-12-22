import { at, has, LENGTHS, onBoard, SIZE, squares } from './fleet.ts';

/** Everything the bot goes on: the public record of its own shots. */
export type Record = { fired: bigint; hits: bigint; sunk: { ship: number; square: number }[] };

/** Counts the ways each ship still afloat could lie, and fires where most of them overlap. */
export function chooseShot({ fired, hits, sunk }: Record, random: () => number = Math.random): number {
  // The record says which ship sank and on which square, so take a line of hits through that square as the wreck.
  const wrecks = new Set<number>();
  for (const { ship, square } of sunk) {
    const wreck = placements(LENGTHS[ship - 1]).find((p) => p.includes(square) && p.every((s) => has(hits, s) && !wrecks.has(s)));
    (wreck ?? [square]).forEach((s) => wrecks.add(s));
  }

  const score = new Array<number>(SIZE * SIZE).fill(0);
  LENGTHS.forEach((length, i) => {
    if (sunk.some(({ ship }) => ship === i + 1)) return;
    for (const p of placements(length)) {
      if (p.some((s) => wrecks.has(s) || (has(fired, s) && !has(hits, s)))) continue;
      const struck = p.filter((s) => has(hits, s)).length;
      // Lines through a known hit count for far more than open water.
      for (const s of p) if (!has(fired, s)) score[s] += 1 + 60 * struck * struck;
    }
  });

  const open = score.map((value, square) => ({ value, square })).filter(({ square }) => !has(fired, square));
  const best = Math.max(...open.map(({ value }) => value));
  const top = open.filter(({ value }) => value >= best * 0.9);
  return top[Math.floor(random() * top.length)].square;
}

function placements(length: number): number[][] {
  const all: number[][] = [];
  for (let s = 0; s < at(0, SIZE); s++)
    for (const down of [false, true]) {
      const ship = { x: s % SIZE, y: Math.floor(s / SIZE), down };
      if (onBoard(ship, length)) all.push(squares(ship, length));
    }
  return all;
}
