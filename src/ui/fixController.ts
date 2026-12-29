import { smartFix, type FixTarget, type FixResult, type Scope } from '../model/site/smartFix';
import type { SiteState, SiteRouting } from '../model/site/types';
import type { SiteWorkerRequest, SiteWorkerResponse } from './siteWorker';
import { connectWorker, defaultSiteWorker, type WorkerChannel } from './workerChannel';

let sequence = 0;
// A search may be terminated independently of the visible build and its warm cache.
export function findFixes(
  site: SiteState,
  routing: SiteRouting,
  target: FixTarget,
  signal: AbortSignal,
  progress: (n: number, scope: Scope) => void,
  create = defaultSiteWorker,
) {
  return new Promise<FixResult>((resolve, reject) => {
    const id = ++sequence;
    let channel: WorkerChannel<SiteWorkerRequest> | undefined;
    let settled = false;
    const finish = (result?: FixResult, error?: unknown) => {
      if (settled) return;
      settled = true;
      channel?.terminate();
      signal.removeEventListener('abort', cancel);
      if (result) resolve(result);
      else reject(error);
    };
    const cancel = () => finish(undefined, new DOMException('Cancelled', 'AbortError'));
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    const local = () => {
      channel?.terminate();
      channel = undefined;
      void smartFix(site, routing, target, {
        signal,
        progress,
        yieldControl: () => new Promise<void>((r) => setTimeout(r, 0)),
      }).then(
        (r) => finish(r),
        (e) => finish(undefined, e),
      );
    };
    try {
      const w = create();
      if (!w) return local();
      channel = connectWorker<SiteWorkerRequest, SiteWorkerResponse>(
        w,
        'Site',
        (m) => {
          if (m.id !== id) return;
          if ('fix' in m) finish(m.fix);
          else if ('checked' in m) progress(m.checked, m.scope);
          else if ('error' in m) finish(undefined, new Error(m.error));
        },
        local,
      );
      channel.post({ id, type: 'fix', site, routing, target });
    } catch {
      local();
    }
  });
}
