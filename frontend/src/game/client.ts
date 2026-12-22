import type { Fleet } from './fleet.ts';
import type { Tactic, View } from './match.ts';
import type { Reply, Request } from './worker.ts';

/** The same calls as Match, answered from the worker. */
export class RemoteMatch {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private waiting = new Map<number, { resolve: (v: View) => void; reject: (e: Error) => void }>();
  private next = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const call = this.waiting.get(data.id);
      // The prover's own threads report here too, and nobody is waiting for those.
      if (!call) return;
      this.waiting.delete(data.id);
      if (data.error !== undefined) call.reject(new Error(data.error));
      else call.resolve(data.value as View);
    };
    this.worker.onerror = (e) => {
      for (const { reject } of this.waiting.values()) reject(new Error(e.message || 'The game could not start.'));
      this.waiting.clear();
    };
  }

  private call(method: Request['method'], ...args: unknown[]): Promise<View> {
    const id = this.next++;
    this.worker.postMessage({ id, method, args } satisfies Request);
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  create = () => this.call('create', new URL(import.meta.env.BASE_URL, location.href).href);
  start = () => this.call('start');
  place = (fleet: Fleet) => this.call('place', fleet);
  fire = (square: number) => this.call('fire', square);
  botAnswers = () => this.call('botAnswers');
  botFires = () => this.call('botFires');
  answer = (tactic: Tactic) => this.call('answer', tactic);
  close = () => this.worker.terminate();
}
