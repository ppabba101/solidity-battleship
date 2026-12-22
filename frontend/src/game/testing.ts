import { readFileSync } from 'node:fs';
import type { Fleet } from './fleet.ts';

const file = (name: string) => new Uint8Array(readFileSync(new URL(`../../public/srs/${name}`, import.meta.url)));
export const parameters = { g1: file('g1.dat'), g2: file('g2.dat') };

export const count = (bits: bigint) => bits.toString(2).replaceAll('0', '').length;

// The same fleet as the circuits' own tests.
export const FLEET: Fleet = [
  { x: 1, y: 1, down: false },
  { x: 7, y: 3, down: true },
  { x: 3, y: 3, down: true },
  { x: 2, y: 7, down: false },
  { x: 5, y: 8, down: false },
];
