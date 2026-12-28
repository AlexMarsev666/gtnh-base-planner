import type { Readable } from 'svelte/store';
import type { SiteBuild } from '../model/site/buildTypes';
import type { SiteState } from '../model/site/types';
import type { SiteResult } from './siteWorkerController';

/** Watch one template or group identity. Ignore retained results from earlier edits. */
export function waitForSiteBuild(
  sites: Readable<SiteState>,
  builds: Readable<SiteResult>,
  matches: (site: SiteState) => boolean,
  timeoutMs: number,
  { signal, routed = false }: { signal?: AbortSignal; routed?: boolean } = {},
): Promise<SiteBuild | null> {
  return new Promise((resolve) => {
    const stops: (() => void)[] = [];
    let done = false;
    let subscribed = false;
    const finish = (build: SiteBuild | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      // While subscribing, the stop functions do not exist yet: they are called below.
      if (subscribed) stops.forEach((stop) => stop());
      resolve(build);
    };
    const onAbort = () => finish(null);
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (signal?.aborted) return finish(null);
    signal?.addEventListener('abort', onAbort);
    stops.push(
      sites.subscribe((s) => {
        if (!matches(s)) finish(null);
      }),
    );
    // A watch that ended on the first site does not start a build by subscribing.
    if (!done)
      stops.push(
        builds.subscribe((r) => {
          if (r.of && !matches(r.of)) return;
          if (r.error) finish(null);
          else if (r.of && r.build && (!routed || !r.pending)) finish(r.build);
        }),
      );
    subscribed = true;
    if (done) stops.forEach((stop) => stop());
  });
}
