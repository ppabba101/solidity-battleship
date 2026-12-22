import { useEffect, useRef, useState } from 'react';
import { Board } from './Board.tsx';
import { Log, Machinery } from './Details.tsx';
import { RemoteMatch } from './game/client.ts';
import { type Fleet, label, NAMES, randomFleet, truth } from './game/fleet.ts';
import { BOT, type Entry, type Tactic, type View, YOU } from './game/match.ts';

const SOURCE = 'https://github.com/ppabba101/solidity-battleship';
const NOTHING: View = {
  phase: 'placing', turn: YOU, pending: null, commitments: [null, null], fired: [0n, 0n], hits: [0n, 0n],
  sunk: [[], []], winner: null, record: [], secret: null, reveal: null, log: [],
};
/** How much of the machinery is on show. */
const LEVELS = ['Game', 'Explained', 'Everything'];
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function App() {
  const match = useRef<RemoteMatch | null>(null);
  const [view, setView] = useState(NOTHING);
  const [fleet, setFleet] = useState<Fleet>(() => randomFleet());
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [honest, setHonest] = useState(false);
  const [level, setLevel] = useState(() => Number(localStorage.getItem('detail')) || 0);
  const honestNow = useRef(honest);
  honestNow.current = honest;

  useEffect(() => {
    const m = (match.current = new RemoteMatch());
    m.create().then((v) => (setView(v), setReady(true)), (e) => setFailure(e.message));
    return () => m.close();
  }, []);

  /** Runs one turn's worth of moves, showing each as it lands. */
  async function run(moves: (m: RemoteMatch, show: (v: View) => View) => Promise<void>) {
    try {
      await moves(match.current!, (v) => (setView(v), v));
    } catch (e) {
      setFailure((e as Error).message);
    }
    setBusy(null);
  }

  /** The bot shoots until it misses. It stops for your answer unless you have asked to be honest throughout. */
  async function botTurn(m: RemoteMatch, show: (v: View) => View, v: View) {
    while (v.phase === 'playing' && v.turn === BOT) {
      if (v.pending === null) {
        setBusy('The bot is taking its shot.');
        await pause(350); // long enough to see whose turn it is
        v = show(await m.botFires());
      }
      if (!honestNow.current) return;
      setBusy(`Proving your answer at ${label(v.pending!)}.`);
      v = show(await m.answer('honest'));
    }
  }

  const commit = () => {
    setBusy('Proving that your fleet is legal.');
    run(async (m, show) => void show(await m.place(fleet)));
  };

  const fire = (square: number) => {
    setBusy(`You fired at ${label(square)}. The bot is proving its answer.`);
    run(async (m, show) => {
      show(await m.fire(square));
      await botTurn(m, show, show(await m.botAnswers()));
    });
  };

  const answer = (tactic: Tactic) => {
    setBusy(tactic === 'honest' ? 'Proving your answer.' : 'Trying it.');
    run(async (m, show) => {
      const v = show(await m.answer(tactic));
      if (tactic === 'honest') await botTurn(m, show, v);
    });
  };

  const again = () => {
    setFleet(randomFleet());
    run(async (m, show) => void show(await m.start()));
  };

  const last = view.log.at(-1);
  const refused = !busy && last && !last.ok ? last : null;
  const deciding = !busy && view.phase === 'playing' && view.turn === BOT && view.pending !== null;
  const yourShot = !busy && view.phase === 'playing' && view.turn === YOU;

  return (
    <main>
      <header>
        <h1>Battleship</h1>
        <p>
          A smart contract referees this game, and it never sees a board. Each player commits to a hidden one, then proves that every
          answer is true of it. Try to get a lie past it.
        </p>
        <fieldset className="levels">
          <legend>Detail</legend>
          {LEVELS.map((name, i) => (
            <label key={name}>
              <input type="radio" name="detail" checked={level === i} onChange={() => (setLevel(i), localStorage.setItem('detail', String(i)))} />
              {name}
            </label>
          ))}
        </fieldset>
      </header>

      {failure ? (
        <div className="status" role="alert">
          <p>Something went wrong: {failure}</p>
          <button onClick={() => location.reload()}>Reload</button>
        </div>
      ) : (
        <div className="status">
          <div aria-live="polite">
            {refused && <Refusal entry={refused} />}
            <p>{busy ?? prompt(view, ready)}</p>
          </div>
          {!busy && view.phase === 'placing' && (
            <div className="actions">
              <button className="main" disabled={!ready} onClick={commit}>Commit board</button>
              <button onClick={() => setFleet(randomFleet())}>Shuffle</button>
            </div>
          )}
          {deciding && <Choices view={view} fleet={fleet} onAnswer={answer} />}
          {!busy && view.phase === 'over' && (
            <div className="actions"><button className="main" onClick={again}>Play again</button></div>
          )}
        </div>
      )}

      <div className={view.phase === 'placing' ? 'boards placing' : 'boards'}>
        <section>
          <h2>The bot&rsquo;s board</h2>
          <Board
            name="The bot's board"
            fleet={view.reveal}
            fired={view.fired[BOT]}
            hits={view.hits[BOT]}
            pending={view.turn === YOU ? view.pending : null}
            sunk={view.sunk[BOT].map((s) => s.ship)}
            onFire={yourShot ? fire : undefined}
          />
          <Under commitment={level > 0 ? view.commitments[BOT] : undefined} sunk={view.sunk[BOT].map((s) => s.ship)} />
        </section>
        <section>
          <h2>Your board</h2>
          <Board
            name="Your board"
            fleet={fleet}
            fired={view.fired[YOU]}
            hits={view.hits[YOU]}
            pending={view.turn === BOT ? view.pending : null}
            sunk={view.sunk[YOU].map((s) => s.ship)}
            onArrange={!busy && view.phase === 'placing' ? setFleet : undefined}
          />
          <Under commitment={level > 0 ? view.commitments[YOU] : undefined} sunk={view.sunk[YOU].map((s) => s.ship)} />
          <label className="honest">
            <input type="checkbox" checked={honest} onChange={(e) => {
              setHonest(e.target.checked);
              honestNow.current = e.target.checked;
              if (e.target.checked && deciding) answer('honest');
            }} />
            Answer honestly for me
          </label>
        </section>
      </div>

      {level > 0 && <Log entries={view.log} everything={level > 1} />}
      {level > 1 && <Machinery view={view} />}

      <footer>
        <p>
          The proofs are real and are made on your machine. The contract is the compiled Solidity from the repository, running on a small
          Ethereum virtual machine inside this page, so there is no wallet to connect and the stakes are play money.{' '}
          <a href={SOURCE}>Source on GitHub</a>
        </p>
      </footer>
    </main>
  );
}

function prompt(view: View, ready: boolean): string {
  if (view.phase === 'placing')
    return ready ? 'Drag your ships to move them, and click one to turn it.' : 'Arrange your ships while the prover loads.';
  if (view.phase === 'over') {
    if (view.winner === YOU) return 'You won. The contract has awarded you both stakes.';
    return view.pending !== null ? 'You ran out of time, so the contract gave the bot the win.' : 'The bot won. Its board is shown on the left.';
  }
  if (view.turn === BOT) return `The bot fired at ${label(view.pending!)}. What do you tell the contract?`;
  const last = view.log.findLast((e) => e.ok);
  if (last?.who === BOT && last.proof && view.fired[BOT]) return `${last.what}. A hit earns another shot.`;
  return view.fired[BOT] ? 'Your turn. Pick a square on the bot’s board.' : 'Both boards are committed. Pick a square on the bot’s board.';
}

function Choices({ view, fleet, onAnswer }: { view: View; fleet: Fleet; onAnswer: (t: Tactic) => void }) {
  const { hit, sunk } = truth(fleet, view.pending!, view.hits[YOU]);
  const answered = view.fired[YOU] !== 1n << BigInt(view.pending!);
  return (
    <div className="choices">
      <button className="main" onClick={() => onAnswer('honest')}>
        {sunk ? `Hit, ${NAMES[sunk - 1].toLowerCase()} sunk` : hit ? 'Hit' : 'Miss'} (true)
      </button>
      <div className="actions cheats" role="group" aria-label="Or cheat">
        <span>Or cheat:</span>
        <button onClick={() => onAnswer('lie')}>Say {hit ? 'miss' : 'hit'}</button>
        <button onClick={() => onAnswer('move')}>Move a ship</button>
        {answered && <button onClick={() => onAnswer('replay')}>Reuse an old proof</button>}
        <button onClick={() => onAnswer('forge')}>Alter the proof</button>
        <button onClick={() => onAnswer('silence')}>Say nothing</button>
      </div>
    </div>
  );
}

function Refusal({ entry }: { entry: Entry }) {
  return (
    <p className="refusal">
      <strong>Stopped by the {entry.stoppedBy}.</strong> {explain(entry)}
    </p>
  );
}

function explain({ what, why = '' }: Entry): string {
  if (what.startsWith('Commit')) return `The check that failed says “${why}”. A fleet that breaks the rules has no proof, so it can’t be committed.`;
  if (what.startsWith('Move')) return 'The board with the moved ship doesn’t match the one you committed to, so there is no proof to send.';
  if (what.startsWith('Send the true proof')) return 'No proof of a false answer exists. You sent the proof of the true one instead, and it doesn’t fit what you said.';
  if (what.startsWith('Send the proof from')) return 'That proof is about an earlier shot. The contract checks each one against the shot that is waiting now.';
  if (what.startsWith('Send a proof with')) return 'Change any part of a proof and it stops checking out.';
  return why;
}

function Under({ commitment, sunk }: { commitment?: string | null; sunk: number[] }) {
  return (
    <div className="under">
      <p className="fleet">
        {NAMES.map((n, i) => (
          <span key={n} className={sunk.includes(i + 1) ? 'gone' : ''}>{n}{sunk.includes(i + 1) && <span className="sr"> (sunk)</span>}</span>
        ))}
      </p>
      {commitment !== undefined && (
        <p title={commitment ?? undefined}>
          {commitment ? <>Commitment <code>{commitment.slice(0, 10)}…{commitment.slice(-6)}</code></> : 'Not committed yet'}
        </p>
      )}
    </div>
  );
}
