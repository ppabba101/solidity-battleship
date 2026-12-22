// What the detail control reveals: each move in plain words, and then everything underneath.
import type { ReactNode } from 'react';
import boardSource from '../../circuits/board_validity/src/main.nr?raw';
import fleetSource from '../../circuits/fleet/src/lib.nr?raw';
import shotSource from '../../circuits/shot_response/src/main.nr?raw';
import contractSource from '../../contracts/src/Battleship.sol?raw';
import gates from './artifacts/gates.json';
import { type Entry, type View, YOU } from './game/match.ts';

const n = (x: number) => x.toLocaleString('en');
const ms = (x: number) => `${n(Math.max(1, Math.round(x)))}\u00a0ms`;

export function Log({ entries, everything }: { entries: Entry[]; everything: boolean }) {
  if (!entries.length) return null;
  return (
    <section className="log">
      <h2>Move by move</h2>
      <ol reversed>
        {[...entries].reverse().map((e) => (
          <li key={e.id}>
            <span className="who">{e.who === YOU ? 'You' : 'Bot'}</span>
            <div>
              <strong>{e.what}</strong>
              <p className={e.ok ? 'soft' : 'no'}>{plain(e)}</p>
              {everything && <Entrails entry={e} />}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function plain(e: Entry): string {
  const mine = e.who === YOU;
  const made = e.proof?.ms ? `${mine ? 'Your browser' : 'The bot'} made a proof in ${ms(e.proof.ms)}` : '';
  if (e.stoppedBy === 'circuit') return `The circuit stopped at “${e.why}”, so there is no proof and nothing was sent.`;
  if (!e.ok) {
    const wrong = e.inputs?.filter((i) => i.proof !== i.contract).map((i) => MEANING[i.name]) ?? [];
    const because = wrong.length
      ? `The proof and the contract disagree about ${wrong.join(' and ')}.`
      : 'The proof says the right things, but its numbers no longer add up.';
    return `The contract checked the proof and refused it. ${because}`;
  }
  if (e.call?.name === 'commit') return `${made} that five ships fit on the board without touching the same square. The contract checked it in ${ms(e.ms!)} and stored the commitment. The ships stayed private.`;
  if (e.call?.name === 'fire') return `The contract wrote the square down and is waiting for ${mine ? 'the bot' : 'you'} to answer.`;
  if (e.call?.name === 'answer') return `${made} that this is true of the committed board. The contract checked it in ${ms(e.ms!)} and ${e.what.startsWith('Hit') ? 'recorded the hit' : 'passed the turn'}.`;
  if (e.call?.name === 'timeout') return 'An answer was due and the clock had run out, so the contract gave the stakes to the player who was waiting.';
  return 'Nothing was sent, and the contract’s clock kept going.';
}

const MEANING: Record<string, string> = {
  commitment: 'which board this is', x: 'the column', y: 'the row', hit: 'whether it was a hit', hits_before: 'the earlier hits', sunk: 'what sank',
};

function Entrails({ entry: e }: { entry: Entry }) {
  if (!e.call) return null;
  return (
    <details>
      <summary>
        {e.call.name}(), {n(e.gas!)} gas
      </summary>
      {e.inputs && (
        <>
          <h3>Public inputs</h3>
          <table>
            <thead><tr><th /><th>The proof is about</th><th>The contract has</th></tr></thead>
            <tbody>
              {e.inputs.map((i) => (
                <tr key={i.name} className={i.proof === i.contract ? '' : 'no'}><th>{i.name}</th><td>{i.proof}</td><td>{i.contract}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3>Transaction</h3>
      <Pairs rows={e.call.args} />
      {e.events!.length > 0 && <><h3>Events</h3>{e.events!.map((x) => <code key={x}>{x}</code>)}</>}
      {!e.ok && <><h3>Reverted</h3><code>{e.why}</code></>}
      {e.proof && (
        <>
          <h3>Proof</h3>
          {e.proof.ms !== undefined && (
            <p className="soft">
              Running the circuit took {ms(e.proof.witnessMs!)}, and proving that run took {ms(e.proof.ms - e.proof.witnessMs!)}. The
              verifier contract then took {ms(e.ms!)}.
            </p>
          )}
          <code className="long">{e.proof.hex}</code>
        </>
      )}
    </details>
  );
}

export function Machinery({ view }: { view: View }) {
  const answer = contractSource.slice(contractSource.indexOf('    /// @notice Answers the waiting shot.'), contractSource.indexOf('    // --- Ending a game early'));
  return (
    <section className="machinery">
      <h2>Underneath</h2>
      <Part title="What the contract stores">
        <p className="soft">
          This is all of it, and on a real chain anyone could read it. fired and hits have one bit for each square of that player&rsquo;s
          board, with A1 as the lowest bit. hitCount is how many hits a player has scored.
        </p>
        <Pairs rows={view.record} />
      </Part>
      <Part title="What only you know">
        {view.secret ? (
          <>
            <p className="soft">Your ships packed into one number, and a random salt. Their Poseidon2 hash is your commitment.</p>
            <Pairs rows={[['board', view.secret.board], ['salt', view.secret.salt]]} />
          </>
        ) : (
          <p className="soft">Nothing yet. Commit a board first.</p>
        )}
      </Part>
      <Part title={`The board circuit, ${n(gates.board_validity)} gates`}><Source text={boardSource} /></Part>
      <Part title={`The shot circuit, ${n(gates.shot_response)} gates`}><Source text={shotSource} /></Part>
      <Part title="What both circuits share"><Source text={fleetSource} /></Part>
      <Part title="How the contract takes an answer"><Source text={answer.replace(/^ {4}/gm, '')} /></Part>
      <Part title="What this page runs">
        <Pairs
          rows={[
            ['circuits', 'Noir, compiled ahead of time'],
            ['prover', `UltraHonk, in WebAssembly, on ${crossOriginIsolated ? `${Math.min(navigator.hardwareConcurrency || 1, 8)} threads` : '1 thread'}`],
            ['parameters', '8,200 curve points from a public ceremony, 0.5 MB'],
            ['verifiers', 'two Solidity contracts generated from the circuits'],
            ['chain', 'an Ethereum virtual machine in a web worker'],
          ]}
        />
      </Part>
    </section>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <details><summary>{title}</summary>{children}</details>
);

/** Source as it is in the repository, without its tests. */
const Source = ({ text }: { text: string }) => <pre tabIndex={0}>{text.split(/\n(?=#\[test|fn answer\(|\/\/\/ A legal fleet to test)/)[0].trim()}</pre>;

const Pairs = ({ rows }: { rows: [string, string][] }) => (
  <table><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
);
