import { expect, test } from 'vitest';
import { has, pack } from './fleet.ts';
import { BOT, Match, YOU } from './match.ts';
import { count, FLEET, parameters } from './testing.ts';

test('a game can be played to the end', async () => {
  const match = await Match.create(parameters, 4);
  await match.start();
  let v = await match.place(FLEET);

  // Playing fairly takes a hundred proofs. Peeking at the bot's board gets there in about forty: a few misses, so that
  // the bot gets its turns, and then every square of its fleet.
  const board = pack(match['players'][BOT]!.fleet);
  const all = Array.from({ length: 100 }, (_, s) => s);
  const plan = [...all.filter((s) => !has(board, s)).slice(0, 6), ...all.filter((s) => has(board, s))];

  while (v.phase === 'playing') {
    if (v.turn === YOU) {
      v = await match.fire(plan.shift()!);
      v = await match.botAnswers();
    } else {
      v = await match.botFires();
      v = await match.answer('honest');
    }
  }
  expect(v.winner).toBe(YOU);
  expect(v.log.every((e) => e.ok)).toBe(true);
  expect(count(v.hits[BOT])).toBe(17);
  expect(v.sunk[BOT].map((s) => s.ship).sort()).toEqual([1, 2, 3, 4, 5]);
  await match.destroy();
}, 90_000);
