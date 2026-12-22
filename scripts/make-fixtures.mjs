// Makes one of each kind of proof for the Foundry tests, with the same code that the page uses.
import { writeFileSync } from 'node:fs';
import { Prover } from '../frontend/src/game/prover.ts';
import { FLEET, parameters } from '../frontend/src/game/testing.ts';

const prover = await Prover.create(parameters, 4);
const salt = '0x07';
const commitment = await prover.commitment(FLEET, salt);
const at = (x, y) => y * 10 + x;
const before = 1n << BigInt(at(1, 1)); // the hit below has been answered already

const fixture = {
  commitment,
  board: (await prover.proveBoard(FLEET, salt, commitment)).proof,
  hit: (await prover.proveShot(FLEET, salt, commitment, at(1, 1), 0n, { hit: true, sunk: 0 })).proof, // B2
  miss: (await prover.proveShot(FLEET, salt, commitment, at(0, 0), before, { hit: false, sunk: 0 })).proof, // A1
};
writeFileSync(new URL('../contracts/test/fixtures/proofs.json', import.meta.url), JSON.stringify(fixture, null, 2) + '\n');
await prover.destroy();
process.exit(0);
