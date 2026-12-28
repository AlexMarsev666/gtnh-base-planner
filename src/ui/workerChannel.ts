/** The site build worker, or null where workers are unavailable. */
export function defaultSiteWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./siteWorker.ts', import.meta.url), { type: 'module' });
}

export interface WorkerChannel<Request> {
  post(message: Request): void;
  terminate(): void;
}

/** One worker lifetime. A queued error from a stopped worker must never disable its replacement. */
export function connectWorker<Request, Response>(
  worker: Worker,
  name: 'Machine' | 'Site',
  onMessage: (message: Response) => void,
  onFailure: (error: unknown) => void,
): WorkerChannel<Request> {
  let active = true;
  worker.onmessage = (e: MessageEvent<Response>) => {
    if (active) onMessage(e.data);
  };
  worker.onerror = (e) => {
    e.preventDefault?.();
    if (active) onFailure(e.message || name + ' worker failed');
  };
  worker.onmessageerror = () => {
    if (active) onFailure(name + ' worker message could not be read');
  };
  return {
    post(message) {
      if (!active) return;
      try {
        worker.postMessage(message);
      } catch (error) {
        onFailure(error);
      }
    },
    terminate() {
      if (!active) return;
      active = false;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    },
  };
}
