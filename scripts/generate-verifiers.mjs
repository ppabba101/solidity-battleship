// Writes the two Solidity verifiers from the compiled circuits. Run `nargo compile` in circuits/ first.
// It uses the same bb.js version as the browser prover, so the keys on both sides match.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Barretenberg, UltraHonkBackend } from '@aztec/bb.js';

const root = new URL('..', import.meta.url);
const api = await Barretenberg.new();
const gates = {};
for (const [circuit, name] of [['board_validity', 'BoardVerifier'], ['shot_response', 'ShotVerifier']]) {
  const { bytecode } = JSON.parse(readFileSync(new URL(`circuits/target/${circuit}.json`, root), 'utf8'));
  const backend = new UltraHonkBackend(bytecode, api);
  const stats = await api.circuitStats({
    circuit: { name: circuit, bytecode: gunzipSync(Buffer.from(bytecode, 'base64')), verificationKey: new Uint8Array() },
    includeGatesPerOpcode: false,
    settings: { ipaAccumulation: false, oracleHashType: 'keccak', disableZk: false, optimizedSolidityVerifier: false },
  });
  gates[circuit] = stats.numGates;
  const key = await backend.getVerificationKey({ verifierTarget: 'evm' });
  const source = await backend.getSolidityVerifier(key, { verifierTarget: 'evm' });
  writeFileSync(new URL(`contracts/src/verifiers/${name}.sol`, root), source.replace(/\bHonkVerifier\b/g, name));
  console.log(`contracts/src/verifiers/${name}.sol`);
}
writeFileSync(new URL('frontend/src/artifacts/gates.json', root), JSON.stringify(gates) + '\n');
console.log(gates);
await api.destroy();
process.exit(0);
