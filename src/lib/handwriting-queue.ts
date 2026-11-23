export class HandwritingBusy extends Error {}

export function createHandwritingQueue(capacity = 6, waitMs = 20_000) {
  const accounts = new Set<string>();
  const waiting: (() => void)[] = [];
  let running = false;

  return async function acquire(account: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (accounts.has(account) || accounts.size >= capacity)
      throw new HandwritingBusy("El lector está ocupado.");
    accounts.add(account);

    if (running) {
      await new Promise<void>((resolve, reject) => {
        function cleanup() {
          clearTimeout(timer);
          signal.removeEventListener("abort", abandon);
        }
        function start() {
          cleanup();
          resolve();
        }
        function abandon() {
          cleanup();
          const index = waiting.indexOf(start);
          if (index !== -1) waiting.splice(index, 1);
          accounts.delete(account);
          reject(
            new HandwritingBusy(
              "El lector está ocupado. Intenta de nuevo en unos segundos.",
            ),
          );
        }
        const timer = setTimeout(abandon, waitMs);
        waiting.push(start);
        signal.addEventListener("abort", abandon, { once: true });
      });
    } else {
      running = true;
    }

    return () => {
      accounts.delete(account);
      const next = waiting.shift();
      if (next) next();
      else running = false;
    };
  };
}
