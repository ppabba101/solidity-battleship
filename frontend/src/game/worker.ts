// Runs the match off the main thread, so the page never freezes while a proof is being made or checked.
import { Match } from './match.ts';

export type Request = { id: number; method: 'create' | 'start' | 'place' | 'fire' | 'botAnswers' | 'botFires' | 'answer'; args: unknown[] };
export type Reply = { id: number; value?: unknown; error?: string };

let match: Match;

const load = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}`);
  return new Uint8Array(await response.arrayBuffer());
};

async function create(base: string) {
  const [g1, g2] = await Promise.all([load(`${base}srs/g1.dat`), load(`${base}srs/g2.dat`)]);
  const threads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 1, 8) : 1;
  match = await Match.create({ g1, g2 }, threads);
  return match.start();
}

self.onmessage = async ({ data: { id, method, args } }: MessageEvent<Request>) => {
  const reply: Reply = { id };
  try {
    reply.value = method === 'create' ? await create(args[0] as string) : await (match[method] as (...a: unknown[]) => Promise<unknown>).apply(match, args);
  } catch (e) {
    reply.error = String((e as Error)?.message ?? e);
  }
  self.postMessage(reply);
};
