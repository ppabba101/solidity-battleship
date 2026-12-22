// Makes the proofs. Everything here runs on the player's own machine, because it needs their board.
import { BackendType, Barretenberg, UltraHonkBackend } from '@aztec/bb.js';
import { type CompiledCircuit, type InputMap, Noir } from '@noir-lang/noir_js';
import { bytesToHex, hexToBytes, type Hex, numberToHex } from 'viem';
import board from '../artifacts/board_validity.json' with { type: 'json' };
import shot from '../artifacts/shot_response.json' with { type: 'json' };
import { type Answer, type Fleet, pack, SIZE } from './fleet.ts';

/** The public parameters every proof is built from: points on a curve, made once in a public ceremony. */
export type Parameters = { g1: Uint8Array; g2: Uint8Array };
export type Proof = { proof: Hex; publicInputs: Hex[]; ms: number; witnessMs: number };

/** A circuit refused to run, so there is no proof. The message is the check that failed. */
export class CircuitError extends Error {}

const POINT_BYTES = 64;

export class Prover {
  private api: Barretenberg;
  private board: Program;
  private shot: Program;

  private constructor(api: Barretenberg) {
    this.api = api;
    this.board = new Program(board as unknown as CompiledCircuit, api);
    this.shot = new Program(shot as unknown as CompiledCircuit, api);
  }

  static async create(parameters: Parameters, threads: number): Promise<Prover> {
    // bb.js would download 64 MB of parameters, enough for circuits a hundred times larger. These circuits need 8,192
    // points, so the page ships its own small file. The count has to match the file: told there are more points than it
    // has, the library makes proofs that look fine and that no verifier accepts.
    Barretenberg.prototype.initSRSChonk = async function () {
      const numPoints = Math.floor(parameters.g1.length / POINT_BYTES);
      await this.srsInitSrs({ pointsBuf: parameters.g1, numPoints, g2Point: parameters.g2 });
    };
    return new Prover(await Barretenberg.new({ threads, backend: BackendType.Wasm }));
  }

  /** The commitment that ties a player to a board. Without the salt, layouts could be guessed and checked against it. */
  async commitment(fleet: Fleet, salt: Hex): Promise<Hex> {
    const inputs = [pack(fleet), BigInt(salt)].map((n) => hexToBytes(numberToHex(n, { size: 32 })));
    return bytesToHex((await this.api.poseidon2Hash({ inputs })).hash);
  }

  proveBoard(fleet: Fleet, salt: Hex, commitment: Hex): Promise<Proof> {
    return this.board.prove(secrets(fleet, salt, commitment));
  }

  proveShot(fleet: Fleet, salt: Hex, commitment: Hex, square: number, hitsBefore: bigint, { hit, sunk }: Answer): Promise<Proof> {
    return this.shot.prove({
      ...secrets(fleet, salt, commitment),
      x: square % SIZE,
      y: Math.floor(square / SIZE),
      hit,
      hits_before: numberToHex(hitsBefore),
      sunk,
    });
  }

  destroy() {
    return this.api.destroy();
  }
}

const secrets = (fleet: Fleet, salt: Hex, commitment: Hex): InputMap => ({
  ship_x: fleet.map((s) => s.x),
  ship_y: fleet.map((s) => s.y),
  ship_o: fleet.map((s) => (s.down ? 1 : 0)),
  salt,
  commitment,
});

class Program {
  private noir: Noir;
  private backend: UltraHonkBackend;

  constructor(circuit: CompiledCircuit, api: Barretenberg) {
    this.noir = new Noir(circuit);
    this.backend = new UltraHonkBackend(circuit.bytecode, api);
  }

  async prove(inputs: InputMap): Promise<Proof> {
    const start = performance.now();
    let witness: Uint8Array;
    try {
      ({ witness } = await this.noir.execute(inputs));
    } catch (e) {
      throw new CircuitError(String((e as Error).message).replace(/^Circuit execution failed: /, ''));
    }
    const witnessMs = performance.now() - start;
    const { proof, publicInputs } = await this.backend.generateProof(witness, { verifierTarget: 'evm' });
    return { proof: bytesToHex(proof), publicInputs: publicInputs as Hex[], ms: performance.now() - start, witnessMs };
  }
}
