// The rules of a board, in the clear. The circuits prove the same things without showing the board.

export const SIZE = 10;
export const LENGTHS = [5, 4, 3, 3, 2];
export const NAMES = ['Carrier', 'Battleship', 'Cruiser', 'Submarine', 'Destroyer'];
export const FLEET_SQUARES = 17;

/** (x, y) is the top-left square. */
export type Ship = { x: number; y: number; down: boolean };
/** Five ships, longest first. */
export type Fleet = Ship[];

/** Squares are numbered 0 to 99, left to right and then down. */
export const at = (x: number, y: number) => y * SIZE + x;
export const label = (square: number) => 'ABCDEFGHIJ'[square % SIZE] + (Math.floor(square / SIZE) + 1);
export const has = (bits: bigint, square: number) => ((bits >> BigInt(square)) & 1n) === 1n;

export function squares(ship: Ship, length: number): number[] {
  return Array.from({ length }, (_, k) => at(ship.x + (ship.down ? 0 : k), ship.y + (ship.down ? k : 0)));
}

export const onBoard = (ship: Ship, length: number) =>
  ship.x >= 0 && ship.y >= 0 && (ship.down ? ship.x : ship.x + length - 1) < SIZE && (ship.down ? ship.y + length - 1 : ship.y) < SIZE;

/** The board as one number, a bit for each square. */
export function pack(fleet: Fleet): bigint {
  let bits = 0n;
  fleet.forEach((ship, i) => squares(ship, LENGTHS[i]).forEach((s) => (bits |= 1n << BigInt(s))));
  return bits;
}

export type Answer = { hit: boolean; sunk: number };

/** The one true answer to a shot. sunk is 0, or 1 to 5 for the ship it finished. */
export function truth(fleet: Fleet, square: number, hitsBefore: bigint): Answer {
  const i = fleet.findIndex((ship, s) => squares(ship, LENGTHS[s]).includes(square));
  if (i < 0) return { hit: false, sunk: 0 };
  const finished = squares(fleet[i], LENGTHS[i]).every((s) => s === square || has(hitsBefore, s));
  return { hit: true, sunk: finished ? i + 1 : 0 };
}

export function randomFleet(random: () => number = Math.random): Fleet {
  const taken = new Set<number>();
  return LENGTHS.map((length) => {
    for (;;) {
      const down = random() < 0.5;
      const along = Math.floor(random() * (SIZE - length + 1));
      const across = Math.floor(random() * SIZE);
      const ship = down ? { x: across, y: along, down } : { x: along, y: across, down };
      const mine = squares(ship, length);
      if (mine.some((s) => taken.has(s))) continue;
      mine.forEach((s) => taken.add(s));
      return ship;
    }
  });
}
