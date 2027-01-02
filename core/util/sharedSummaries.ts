/**
 * One summary request per session and span. A second caller for the same
 * span joins the request that is running. The request stops only when every
 * caller has stopped waiting, and a request that was stopped is never
 * joined: the next caller starts its own.
 */

interface Shared {
  key: string;
  work: Promise<string>;
  controller: AbortController;
  waiting: number;
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("Aborted", "AbortError");
}

export class SharedSummaries {
  private readonly running = new Map<string, Shared>();

  /**
   * The summary for `key` in `sessionId`. `start` makes it when none is
   * running for that key.
   */
  run(
    sessionId: string,
    key: string,
    signal: AbortSignal,
    start: (signal: AbortSignal) => Promise<string>,
  ): Promise<string> {
    if (signal.aborted) return Promise.reject(abortError(signal));
    let shared = this.running.get(sessionId);
    if (!shared || shared.key !== key || shared.controller.signal.aborted) {
      shared = this.begin(sessionId, key, start);
    }
    return this.join(shared, signal);
  }

  private begin(
    sessionId: string,
    key: string,
    start: (signal: AbortSignal) => Promise<string>,
  ): Shared {
    const controller = new AbortController();
    const entry: Shared = {
      key,
      controller,
      waiting: 0,
      work: Promise.resolve()
        .then(() => start(controller.signal))
        .finally(() => {
          if (this.running.get(sessionId) === entry) {
            this.running.delete(sessionId);
          }
        }),
    };
    // Nobody may be left waiting when it fails
    entry.work.catch(() => undefined);
    this.running.set(sessionId, entry);
    return entry;
  }

  private join(shared: Shared, signal: AbortSignal): Promise<string> {
    shared.waiting++;
    return new Promise<string>((resolve, reject) => {
      const onAbort = () => {
        shared.waiting--;
        if (shared.waiting === 0) {
          shared.controller.abort(signal.reason);
          // The last caller sees how the work itself ended
          shared.work.then(resolve, reject);
          return;
        }
        reject(abortError(signal));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      const done = () => signal.removeEventListener("abort", onAbort);
      shared.work.then(
        (summary) => {
          done();
          resolve(summary);
        },
        (error) => {
          done();
          reject(error);
        },
      );
    });
  }
}
