import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { has } from './fleet.ts';
import { BOT, Match, type Tactic, type View } from './match.ts';
import { FLEET, parameters } from './testing.ts';

describe('a match, with real proofs and the real contract', () => {
  let match: Match;
  let v: View;
  beforeAll(async () => {
    match = await Match.create(parameters, 4);
  }, 30_000);
  beforeEach(async () => {
    v = await match.start();
  });
  afterAll(() => match.destroy());

  const last = () => v.log.at(-1)!;

  /** Plays until the bot has fired at you. */
  async function untilBotFires() {
    while (!(v.turn === BOT && v.pending !== null)) {
      if (v.turn === BOT) v = await match.botFires();
      else {
        const open = Array.from({ length: 100 }, (_, s) => s).filter((s) => !has(v.fired[BOT], s));
        v = await match.fire(open[Math.floor(Math.random() * open.length)]);
        v = await match.botAnswers();
      }
    }
  }

  test('both boards are committed, and nothing else about them is public', async () => {
    v = await match.place(FLEET);
    expect(v.phase).toBe('playing');
    expect(v.commitments.every(Boolean)).toBe(true);
    expect(v.reveal).toBeNull();
  });

  test.each([
    ['overlapping ships', [FLEET[0], FLEET[1], { x: 1, y: 1, down: true }, FLEET[3], FLEET[4]], 'ships overlap'],
    ['a ship off the right edge', [{ x: 6, y: 1, down: false }, ...FLEET.slice(1)], 'horizontal ship out of bounds'],
    ['a ship off the bottom', [FLEET[0], { x: 7, y: 7, down: true }, ...FLEET.slice(2)], 'vertical ship out of bounds'],
  ])('%s cannot be committed', async (_, fleet, why) => {
    v = await match.place(fleet);
    expect(v.phase).toBe('placing');
    expect(last()).toMatchObject({ ok: false, stoppedBy: 'circuit', why });
    v = await match.place(FLEET); // and the player can still put it right
    expect(v.phase).toBe('playing');
  });

  test.each<[Tactic, 'circuit' | 'contract', string]>([
    ['lie', 'contract', 'proof does not verify'],
    ['move', 'circuit', 'commitment mismatch'],
    ['forge', 'contract', 'proof does not verify'],
  ])('cheat: %s is stopped by the %s', async (tactic, stoppedBy, why) => {
    v = await match.place(FLEET);
    await untilBotFires();
    const before = v;
    v = await match.answer(tactic);
    expect(last()).toMatchObject({ ok: false, stoppedBy, why });
    const wrong = last().inputs?.filter((i) => i.proof !== i.contract).map((i) => i.name);
    expect(wrong).toEqual({ lie: ['hit'], forge: [] }[tactic as string]);
    expect({ ...v, log: null }).toEqual({ ...before, log: null });
    v = await match.answer('honest');
    expect(last().ok).toBe(true);
  }, 30_000);

  test('cheat: an old proof is no use for a new shot', async () => {
    v = await match.place(FLEET);
    await untilBotFires();
    v = await match.answer('honest');
    await untilBotFires();
    v = await match.answer('replay');
    expect(last()).toMatchObject({ ok: false, stoppedBy: 'contract' });
  }, 30_000);

  test('cheat: staying silent loses the game', async () => {
    v = await match.place(FLEET);
    await untilBotFires();
    const { pending } = v;
    v = await match.answer('silence');
    expect(v.pending).toBe(pending); // it was never answered, so it is not a miss
    expect(v).toMatchObject({ phase: 'over', winner: BOT });
    expect(v.reveal).toHaveLength(5);
  }, 30_000);
});
