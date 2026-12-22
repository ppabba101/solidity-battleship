// Copies what the browser needs out of the two build folders: the circuits, and the contracts' bytecode.
// The results are committed, so the page builds without the Noir or Foundry toolchains.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const write = (name, data) => writeFileSync(new URL(`frontend/src/artifacts/${name}.json`, root), JSON.stringify(data) + '\n');

for (const name of ['board_validity', 'shot_response']) {
  const { noir_version, abi, bytecode } = read(`circuits/target/${name}.json`);
  write(name, { noir_version, abi, bytecode });
}

const verifier = (name) => {
  const { bytecode } = read(`contracts/out/${name}.sol/${name}.json`);
  const library = read(`contracts/out/${name}.sol/ZKTranscriptLib.json`).bytecode.object;
  // Where the verifier's code needs the address of its library, in characters after 0x.
  const holes = Object.values(Object.values(bytecode.linkReferences)[0])[0].map(({ start }) => start * 2);
  return { bytecode: bytecode.object.replace(/__\$.{34}\$__/g, '0'.repeat(40)), library, holes };
};
const game = read('contracts/out/Battleship.sol/Battleship.json');
write('contracts', {
  game: { abi: game.abi, bytecode: game.bytecode.object },
  board: verifier('BoardVerifier'),
  shot: verifier('ShotVerifier'),
});
