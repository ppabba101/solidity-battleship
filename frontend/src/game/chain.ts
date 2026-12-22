// A blockchain with one contract on it, in memory. It runs the same compiled Solidity that would be deployed.
import { Common, Hardfork, Mainnet } from '@ethereumjs/common';
import { createEVM, type EVM } from '@ethereumjs/evm';
import { Account, Address, createAddressFromString } from '@ethereumjs/util';
import { type Abi, bytesToHex, decodeErrorResult, decodeEventLog, decodeFunctionResult, encodeDeployData, encodeFunctionData, type Hex, hexToBytes } from 'viem';
import contracts from '../artifacts/contracts.json' with { type: 'json' };

const abi = contracts.game.abi as Abi;
const GAS_LIMIT = 30_000_000n; // about one block
const FUNDS = 10n ** 19n;

export const State = { None: 0, Open: 1, Placing: 2, Playing: 3, Over: 4 } as const;

export type Game = {
  players: [Hex, Hex];
  commitments: [Hex, Hex];
  fired: [bigint, bigint];
  hits: [bigint, bigint];
  hitCount: [number, number];
  state: number;
  turn: number;
  pending: boolean;
  square: number;
  clock: number;
  stake: bigint;
  winner: Hex;
};

export type Event = { name: string; args: Record<string, unknown> };
export type Receipt = { ok: boolean; error?: string; gas: number; ms: number; events: Event[] };

type Verifier = { bytecode: string; library: string; holes: number[] };

export class Chain {
  private evm: EVM;
  private contract!: Address;
  private now = 1n;

  private constructor(evm: EVM) {
    this.evm = evm;
  }

  static async create(accounts: Hex[]): Promise<Chain> {
    const chain = new Chain(await createEVM({ common: new Common({ chain: Mainnet, hardfork: Hardfork.Cancun }) }));
    for (const a of accounts) await chain.evm.stateManager.putAccount(createAddressFromString(a), new Account(0n, FUNDS));
    const board = await chain.deployVerifier(contracts.board);
    const shot = await chain.deployVerifier(contracts.shot);
    const data = encodeDeployData({ abi, bytecode: contracts.game.bytecode as Hex, args: [board.toString(), shot.toString()] });
    chain.contract = await chain.deploy(data);
    return chain;
  }

  /** Sends a transaction. A refused one changes nothing. */
  async send(from: Hex, name: string, args: unknown[], value = 0n): Promise<Receipt> {
    const start = performance.now();
    const { execResult: r } = await this.call(encodeFunctionData({ abi, functionName: name, args }), from, value);
    const receipt = { gas: Number(r.executionGasUsed), ms: performance.now() - start };
    if (r.exceptionError) return { ...receipt, ok: false, error: reason(r.returnValue), events: [] };
    const events = (r.logs ?? []).map(([, topics, data]) => {
      const log = decodeEventLog({ abi, topics: topics.map((t) => bytesToHex(t)) as [Hex, ...Hex[]], data: bytesToHex(data) });
      return { name: log.eventName!, args: log.args as unknown as Record<string, unknown> };
    });
    return { ...receipt, ok: true, events };
  }

  async read<T>(name: string, args: unknown[]): Promise<T> {
    const { execResult: r } = await this.call(encodeFunctionData({ abi, functionName: name, args }));
    return decodeFunctionResult({ abi, functionName: name, data: bytesToHex(r.returnValue) }) as T;
  }

  wait(seconds: number) {
    this.now += BigInt(seconds);
  }

  private async call(data: Hex, from?: Hex, value = 0n) {
    const result = await this.evm.runCall({
      to: this.contract,
      caller: from && createAddressFromString(from),
      data: hexToBytes(data),
      value,
      gasLimit: GAS_LIMIT,
      block: this.block(),
    });
    await this.evm.journal.cleanup(); // each call is its own transaction
    return result;
  }

  private async deployVerifier({ bytecode, library, holes }: Verifier): Promise<Address> {
    const address = (await this.deploy(library as Hex)).toString().slice(2);
    let code = bytecode.slice(2);
    for (const h of holes) code = code.slice(0, h) + address + code.slice(h + 40);
    return this.deploy(`0x${code}`);
  }

  private async deploy(data: Hex): Promise<Address> {
    const { createdAddress, execResult } = await this.evm.runCall({ data: hexToBytes(data), gasLimit: GAS_LIMIT, block: this.block() });
    if (execResult.exceptionError || !createdAddress) throw new Error(`deploy failed: ${execResult.exceptionError?.error}`);
    await this.evm.journal.cleanup();
    return createdAddress;
  }

  private block() {
    const zero = new Address(new Uint8Array(20));
    return {
      header: {
        number: this.now, timestamp: this.now, coinbase: zero, difficulty: 0n, prevRandao: new Uint8Array(32),
        gasLimit: GAS_LIMIT, baseFeePerGas: 0n, getBlobGasPrice: () => undefined,
      },
    } as unknown as NonNullable<Parameters<EVM['runCall']>[0]['block']>;
  }
}

/** The verifiers revert with a named error, and the game with a sentence. */
function reason(data: Uint8Array): string {
  try {
    return String(decodeErrorResult({ abi, data: bytesToHex(data) }).args?.[0]);
  } catch {
    return 'proof does not verify';
  }
}
