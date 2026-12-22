import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from 'react';
import { type Fleet, has, label, LENGTHS, NAMES, onBoard, type Ship, SIZE, squares } from './game/fleet.ts';

const GUTTER = 0.8;
const CELLS = Array.from({ length: SIZE * SIZE }, (_, s) => s);
const col = (s: number) => s % SIZE;
const row = (s: number) => Math.floor(s / SIZE);
const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), max);

type Props = {
  name: string;
  fleet?: Fleet | null;
  fired?: bigint;
  hits?: bigint;
  pending?: number | null;
  sunk?: number[];
  /** Given when squares can be fired at. */
  onFire?: (square: number) => void;
  /** Given while ships can be moved. */
  onArrange?: (fleet: Fleet) => void;
};

export function Board({ name, fleet, fired = 0n, hits = 0n, pending = null, sunk = [], onFire, onArrange }: Props) {
  const [cursor, setCursor] = useState(0);
  const cells = useRef<(SVGRectElement | null)[]>([]);

  function moveCursor(e: KeyboardEvent, s: number) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      const to = clamp(row(s) + step[1], SIZE - 1) * SIZE + clamp(col(s) + step[0], SIZE - 1);
      setCursor(to);
      cells.current[to]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') onFire?.(s);
    else return;
    e.preventDefault();
  }

  return (
    <svg className="board" viewBox={`${-GUTTER} ${-GUTTER} ${SIZE + GUTTER + 0.05} ${SIZE + GUTTER + 0.05}`} role="group" aria-label={name}>
      {CELLS.slice(0, SIZE).map((i) => (
        <g key={i} className="axis" aria-hidden>
          <text x={i + 0.5} y={-0.28}>{'ABCDEFGHIJ'[i]}</text>
          <text x={-0.42} y={i + 0.62}>{i + 1}</text>
        </g>
      ))}
      {CELLS.map((s) => {
        const open = onFire && !has(fired, s);
        const state = s === pending ? 'waiting for an answer' : !has(fired, s) ? 'not fired at' : has(hits, s) ? 'hit' : 'miss';
        return (
          <rect
            key={s}
            ref={(el) => void (cells.current[s] = el)}
            className={open ? 'cell open' : 'cell'}
            x={col(s)}
            y={row(s)}
            width={1}
            height={1}
            {...(onFire && {
              role: 'button',
              'aria-label': `${label(s)}, ${state}`,
              'aria-disabled': !open,
              tabIndex: s === cursor ? 0 : -1,
              onClick: () => (setCursor(s), open && onFire(s)),
              onKeyDown: (e: KeyboardEvent) => moveCursor(e, s),
            })}
          />
        );
      })}
      {fleet && <Ships fleet={fleet} sunk={sunk} onArrange={onArrange} />}
      <g className="marks">
        {CELLS.filter((s) => has(fired, s)).map((s): ReactNode => {
          const at = { cx: col(s) + 0.5, cy: row(s) + 0.5 };
          if (s === pending) return <circle key={`p${s}`} className="pending" {...at} r={0.3} />;
          return has(hits, s) ? <circle key={s} className="hit" {...at} r={0.27} /> : <circle key={s} className="miss" {...at} r={0.11} />;
        })}
      </g>
      {onFire && <rect className="ring" x={col(cursor)} y={row(cursor)} width={1} height={1} />}
    </svg>
  );
}

function Ships({ fleet, sunk, onArrange }: { fleet: Fleet; sunk: number[]; onArrange?: (fleet: Fleet) => void }) {
  const drag = useRef<{ i: number; dx: number; dy: number; moved: boolean } | null>(null);

  const count = new Map<number, number>();
  fleet.forEach((ship, i) => onBoard(ship, LENGTHS[i]) && squares(ship, LENGTHS[i]).forEach((s) => count.set(s, (count.get(s) ?? 0) + 1)));
  const broken = (ship: Ship, i: number) => !onBoard(ship, LENGTHS[i]) || squares(ship, LENGTHS[i]).some((s) => count.get(s)! > 1);

  const put = (i: number, ship: Ship) => onArrange?.(fleet.map((old, j) => (j === i ? ship : old)));
  // A ship may be left hanging off the edge or on top of another. Seeing the circuit refuse it is part of the game.
  const slide = (i: number, x: number, y: number) => put(i, { ...fleet[i], x: clamp(x, SIZE - 1), y: clamp(y, SIZE - 1) });
  /** Turns a ship about its k-th square, so that square stays put unless the edge of the board is in the way. */
  const turn = (i: number, k: number) => {
    const { x, y, down } = fleet[i];
    const room = SIZE - LENGTHS[i];
    put(i, down ? { x: clamp(x - k, room), y: y + k, down: false } : { x: x + k, y: clamp(y - k, room), down: true });
  };

  const where = (e: PointerEvent<SVGElement>) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.ownerSVGElement!.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };

  return fleet.map((ship, i) => (
    <rect
      key={i}
      className={`ship${onArrange ? ' loose' : ''}${broken(ship, i) ? ' broken' : ''}${sunk.includes(i + 1) ? ' sunk' : ''}`}
      x={ship.x + 0.1}
      y={ship.y + 0.1}
      width={(ship.down ? 1 : LENGTHS[i]) - 0.2}
      height={(ship.down ? LENGTHS[i] : 1) - 0.2}
      rx={0.3}
      {...(onArrange && {
        role: 'button',
        tabIndex: 0,
        'aria-label': `${NAMES[i]}, ${LENGTHS[i]} squares, at ${label(ship.y * SIZE + ship.x)}, ${ship.down ? 'down' : 'across'}. Arrows move it, Enter turns it.`,
        onPointerDown: (e: PointerEvent<SVGRectElement>) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = where(e);
          drag.current = { i, dx: p.x - ship.x, dy: p.y - ship.y, moved: false };
        },
        onPointerMove: (e: PointerEvent<SVGRectElement>) => {
          if (drag.current?.i !== i) return;
          const p = where(e);
          const x = Math.round(p.x - drag.current.dx);
          const y = Math.round(p.y - drag.current.dy);
          if (x === ship.x && y === ship.y) return;
          drag.current.moved = true;
          slide(i, x, y);
        },
        onPointerUp: () => {
          const d = drag.current;
          if (d && !d.moved) turn(i, clamp(Math.floor(ship.down ? d.dy : d.dx), LENGTHS[i] - 1));
          drag.current = null;
        },
        onPointerCancel: () => (drag.current = null),
        onKeyDown: (e: KeyboardEvent) => {
          const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (step) slide(i, ship.x + step[0], ship.y + step[1]);
          else if (e.key === 'Enter' || e.key === ' ') turn(i, Math.floor((LENGTHS[i] - 1) / 2));
          else return;
          e.preventDefault();
        },
      })}
    />
  ));
}
