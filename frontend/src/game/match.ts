// One game against the bot. Both sides make real proofs, and the contract checks every one.
import { bytesToHex, type Hex, numberToHex } from 'viem';
import { chooseShot } from './bot.ts';
import { Chain, type Game, type Receipt, State } from './chain.ts';
import { type Answer, type Fleet, FLEET_SQUARES, label, LENGTHS, NAMES, pack, randomFleet, SIZE, squares, truth } from './fleet.ts';
import { CircuitError, type Parameters, type Proof, Prover } from './prover.ts';

export const YOU = 0;
export const BOT = 1;
const ACCOUNTS: Hex[] = ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222'];
const STAKE = 10n ** 15n; // play money, small enough that nobody runs out
const CLOCK = 60 * 60;

const ARGUMENTS: Record<string, string[]> = {
  commit: ['id', 'commitment', 'proof'],
  fire: ['id', 'x', 'y'],
  answer: ['id', 'hit', 'sunk', 'proof'],
  timeout: ['id'],
};
const show = (v: unknown) => (typeof v === 'string' && v.length > 66 ? `${v.slice(0, 18)}… (${(v.length - 2) / 2} bytes)` : String(v));

/** Ways to answer the bot's shot. All but the first are attempts to cheat. */
export type Tactic = 'honest' | 'lie' | 'move' | 'replay' | 'forge' | 'silence';

export type Entry = {
  id: number;
  who: number;
  what: string;
  ok: boolean;
  /** Which check refused it, and what it said. */
  stoppedBy?: 'circuit' | 'contract';
  why?: string;
  proof?: { hex: Hex; ms?: number; witnessMs?: number };
  gas?: number;
  ms?: number;
  /** The transaction, and the events it left behind. */
  call?: { name: string; args: Named };
  events?: string[];
  /** The statement the proof was made for, beside the one the contract checked it against. */
  inputs?: { name: string; proof: string; contract: string }[];
};

type Named = [name: string, value: string][];

export type View = {
  phase: 'placing' | 'playing' | 'over';
  turn: number;
  /** The square waiting for an answer. One that was never answered stays here when the game ends. */
  pending: number | null;
  /** By whose board it is. This is all that the contract knows. */
  commitments: (Hex | null)[];
  fired: bigint[];
  hits: bigint[];
  sunk: { ship: number; square: number }[][];
  winner: number | null;
  /** The contract's whole record of this game, as it would be on a public chain. */
  record: Named;
  /** What only you know. It never leaves this page. */
  secret: { board: string; salt: Hex } | null;
  /** The bot's fleet, once the game is over. */
  reveal: Fleet | null;
  log: Entry[];
};

type Player = { fleet: Fleet; salt: Hex; commitment: Hex };

export class Match {
  private prover: Prover;
  private chain: Chain;
  private id = 0n;
  private game!: Game;
  private players: (Player | null)[] = [null, null];
  private sunk: View['sunk'] = [[], []];
  private log: Entry[] = [];
  private lastProof: { args: unknown[]; square: number; proof: Proof } | null = null;

  private constructor(prover: Prover, chain: Chain) {
    this.prover = prover;
    this.chain = chain;
  }

  static async create(parameters: Parameters, threads: number): Promise<Match> {
    const [prover, chain] = await Promise.all([Prover.create(parameters, threads), Chain.create(ACCOUNTS)]);
    const match = new Match(prover, chain);
    await match.start();
    return match;
  }

  /** Opens a new game on the same contract, with both stakes in. */
  async start(): Promise<View> {
    this.id = await this.chain.read<bigint>('gameCount', []);
    this.players = [null, null];
    this.sunk = [[], []];
    this.log = [];
    this.lastProof = null;
    for (const who of [YOU, BOT]) {
      const owed = await this.chain.read<bigint>('owed', [ACCOUNTS[who]]);
      if (owed > 0n) await this.chain.send(ACCOUNTS[who], 'withdraw', []);
    }
    this.expect(await this.chain.send(ACCOUNTS[YOU], 'open', [ACCOUNTS[BOT], CLOCK], STAKE));
    this.expect(await this.chain.send(ACCOUNTS[BOT], 'join', [this.id], STAKE));
    return this.look();
  }

  /** Commits your board, then the bot's. An illegal fleet gets no proof, and the board stays open for changes. */
  async place(fleet: Fleet): Promise<View> {
    if (await this.commit(YOU, fleet)) await this.commit(BOT, randomFleet());
    return this.look();
  }

  /** Fires at the bot. */
  async fire(square: number): Promise<View> {
    await this.shoot(YOU, square);
    return this.look();
  }

  /** The bot answers your shot. It is always honest, and it has to prove it like anyone else. */
  async botAnswers(): Promise<View> {
    await this.answerHonestly(BOT);
    return this.look();
  }

  /** The bot fires at you, going only on what the contract shows about its earlier shots. */
  async botFires(): Promise<View> {
    await this.shoot(BOT, chooseShot({ fired: this.game.fired[YOU], hits: this.game.hits[YOU], sunk: this.sunk[YOU] }));
    return this.look();
  }

  /** Answers the bot's shot. If a cheat is stopped, the shot is still waiting afterwards. */
  async answer(tactic: Tactic): Promise<View> {
    const me = this.players[YOU]!;
    const square = this.game.square;
    const real = truth(me.fleet, square, this.game.hits[YOU]);
    const send = (what: string, args: unknown[], proof?: Proof) => this.submit(YOU, what, 'answer', args, proof);

    if (tactic === 'honest') {
      await this.answerHonestly(YOU);
    } else if (tactic === 'lie') {
      const lie: Answer = { hit: !real.hit, sunk: 0 };
      await this.attempt(YOU, `Prove that ${label(square)} is a ${lie.hit ? 'hit' : 'miss'}`, () => this.proveAnswer(me, square, lie));
      // With no proof of the lie, the next best thing is a true proof sent along with the false answer.
      const proof = await this.proveAnswer(me, square, real);
      await send(`Send the true proof, but say ${lie.hit ? 'hit' : 'miss'}`, [this.id, lie.hit, lie.sunk, proof.proof], proof);
    } else if (tactic === 'move') {
      const moved = { ...me, fleet: moveAway(me.fleet, square) };
      const after = truth(moved.fleet, square, this.game.hits[YOU]);
      await this.attempt(YOU, 'Move a ship, then prove the answer', () => this.proveAnswer(moved, square, after));
    } else if (tactic === 'replay') {
      if (!this.lastProof) return this.look();
      const { args, square: old, proof } = this.lastProof;
      await send(`Send the proof from ${label(old)} again`, args, { ...proof, ms: 0 });
    } else if (tactic === 'forge') {
      const proof = await this.proveAnswer(me, square, real);
      const flip = proof.proof.at(-1) === '0' ? '1' : '0';
      const hex: Hex = `0x${proof.proof.slice(2, -1)}${flip}`;
      await send('Send a proof with one digit changed', [this.id, real.hit, real.sunk, hex], { ...proof, proof: hex });
    } else {
      this.chain.wait(CLOCK + 1);
      this.add({ who: YOU, what: 'Say nothing until the clock runs out', ok: true });
      await this.submit(BOT, 'Claim the win on time', 'timeout', [this.id]);
    }
    return this.look();
  }

  destroy() {
    return this.prover.destroy();
  }

  // --- Moves ----------------------------------------------------------------

  private async commit(who: number, fleet: Fleet): Promise<boolean> {
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(31)));
    const commitment = await this.prover.commitment(fleet, salt);
    const what = 'Commit a board';
    const proof = await this.attempt(who, what, () => this.prover.proveBoard(fleet, salt, commitment));
    if (!proof) return false;
    this.players[who] = { fleet, salt, commitment };
    return (await this.submit(who, what, 'commit', [this.id, commitment, proof.proof], proof)).ok;
  }

  private async shoot(who: number, square: number) {
    await this.submit(who, `Fire at ${label(square)}`, 'fire', [this.id, square % SIZE, Math.floor(square / SIZE)]);
  }

  private async answerHonestly(who: number) {
    const square = this.game.square;
    const answer = truth(this.players[who]!.fleet, square, this.game.hits[who]);
    const proof = await this.proveAnswer(this.players[who]!, square, answer);
    const args = [this.id, answer.hit, answer.sunk, proof.proof];
    const says = answer.sunk ? `Hit, and the ${NAMES[answer.sunk - 1].toLowerCase()} is sunk` : answer.hit ? 'Hit' : 'Miss';
    this.expect(await this.submit(who, `${says} at ${label(square)}`, 'answer', args, proof));
    if (who === YOU) this.lastProof = { args, square, proof };
  }

  private proveAnswer({ fleet, salt, commitment }: Player, square: number, answer: Answer): Promise<Proof> {
    return this.prover.proveShot(fleet, salt, commitment, square, this.game.hits[this.game.turn === YOU ? BOT : YOU], answer);
  }

  // --- Bookkeeping ----------------------------------------------------------

  /** Tries to make a proof, and logs it if the circuit refuses. */
  private async attempt(who: number, what: string, prove: () => Promise<Proof>): Promise<Proof | null> {
    try {
      return await prove();
    } catch (e) {
      if (!(e instanceof CircuitError)) throw e;
      this.add({ who, what, ok: false, stoppedBy: 'circuit', why: e.message });
      return null;
    }
  }

  private async submit(who: number, what: string, name: string, args: unknown[], proof?: Proof): Promise<Receipt> {
    const inputs = proof && this.compare(who, name, args, proof);
    const r = await this.chain.send(ACCOUNTS[who], name, args);
    for (const e of r.events)
      if (e.name === 'Answered' && e.args.sunk) this.sunk[who].push({ ship: Number(e.args.sunk), square: this.game.square });
    this.add({
      who, what, ok: r.ok, gas: r.gas, ms: r.ms,
      ...(r.ok ? {} : { stoppedBy: 'contract' as const, why: r.error }),
      ...(proof ? { proof: { hex: proof.proof, ...(proof.ms ? { ms: proof.ms, witnessMs: proof.witnessMs } : {}) }, inputs } : {}),
      call: { name, args: ARGUMENTS[name].map((n, i) => [n, show(args[i])]) },
      events: r.events.map((e) => `${e.name}(${Object.entries(e.args).map(([k, v]) => `${k}: ${show(v)}`).join(', ')})`),
    });
    await this.look();
    return r;
  }

  /** The proof's public inputs, beside the ones the contract will fill in from its own record. */
  private compare(who: number, name: string, args: unknown[], proof: Proof): Entry['inputs'] {
    const { commitments, square, hits } = this.game;
    const expected =
      name === 'commit'
        ? [args[1] as Hex]
        : [commitments[who], square % SIZE, Math.floor(square / SIZE), args[1] ? 1 : 0, hits[who], args[2] as number];
    const names = name === 'commit' ? ['commitment'] : ['commitment', 'x', 'y', 'hit', 'hits_before', 'sunk'];
    const tidy = (v: bigint, i: number) => (i === 0 ? numberToHex(v, { size: 32 }) : i === 4 ? numberToHex(v) : String(v));
    return names.map((n, i) => ({ name: n, proof: tidy(BigInt(proof.publicInputs[i]), i), contract: tidy(BigInt(expected[i]), i) }));
  }

  private add(entry: Omit<Entry, 'id'>) {
    this.log = [...this.log, { id: this.log.length, ...entry }];
  }

  private expect(r: Receipt) {
    if (!r.ok) throw new Error(`The contract refused an honest move: ${r.error}`);
  }

  private async look(): Promise<View> {
    const g = (this.game = await this.chain.read<Game>('game', [this.id]));
    const over = g.state === State.Over;
    return {
      phase: over ? 'over' : g.state === State.Playing ? 'playing' : 'placing',
      turn: g.turn,
      pending: g.pending ? g.square : null,
      commitments: g.commitments.map((c) => (BigInt(c) ? c : null)),
      fired: [...g.fired],
      hits: [...g.hits],
      sunk: this.sunk.map((s) => [...s]),
      winner: over ? ACCOUNTS.findIndex((a) => a === g.winner.toLowerCase()) : null,
      record: [
        ...(['you', 'bot'] as const).flatMap((name, i): Named => [
          [`commitments[${name}]`, g.commitments[i]],
          [`fired[${name}]`, numberToHex(g.fired[i])],
          [`hits[${name}]`, numberToHex(g.hits[i])],
          [`hitCount[${name}]`, String(g.hitCount[i])],
        ]),
        ['state', ['None', 'Open', 'Placing', 'Playing', 'Over'][g.state]],
        ['turn', g.turn === YOU ? 'you' : 'bot'],
        ['pending', String(g.pending)],
        ['square', String(g.square)],
        ['clock', `${g.clock} seconds a move`],
        ['stake', `${g.stake} wei each`],
        ['winner', g.winner],
      ],
      secret: this.players[YOU] && { board: numberToHex(pack(this.players[YOU].fleet)), salt: this.players[YOU].salt },
      reveal: over ? this.players[BOT]!.fleet : null,
      log: this.log,
    };
  }
}

/** The same fleet with one ship slipped somewhere else: the one that was hit, or else the first. */
function moveAway(fleet: Fleet, square: number): Fleet {
  const hit = fleet.findIndex((ship, i) => squares(ship, LENGTHS[i]).includes(square));
  const i = Math.max(0, hit);
  for (;;) {
    const moved = fleet.map((ship, s) => (s === i ? randomFleet()[i] : ship));
    const taken = moved.flatMap((ship, s) => squares(ship, LENGTHS[s]));
    const elsewhere = pack(moved) !== pack(fleet) && !taken.includes(square);
    if (elsewhere && new Set(taken).size === FLEET_SQUARES) return moved;
  }
}
