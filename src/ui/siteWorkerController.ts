import { connectWorker, defaultSiteWorker, type WorkerChannel } from './workerChannel';
import {
  buildSiteFromGtnh,
  type GtnhProject,
  type ImportOptions,
  type ImportReport,
  type MachineChoice,
} from '../import/gtnhplanner';
import { createSiteBuilder } from '../model/site/build';
import { AbortedError } from '../model/site/progress';
import type { SiteBuild, SiteBuildOptions } from '../model/site/buildTypes';
import type { SiteRouting, SiteState } from '../model/site/types';
import { warnOnce } from './notices';
import { arrangeHere, type Arranged, type ArrangeProgress } from './siteArrange';
import type { SiteWorkerRequest, SiteWorkerResponse } from './siteWorker';

export interface SiteResult {
  build: SiteBuild | null;
  error: string | null;
  /** The build has no pipes yet: they are routed once editing pauses (see `holdRouting`). */
  pending?: boolean;
  /** The site object this was built from (the very reference passed to `submit`). */
  of?: SiteState;
}

/** Why a pending import or arrange was dropped: replaced by a newer job, by an edit, or aborted by the caller. */
export class JobCancelled extends Error {
  constructor(readonly reason: 'import' | 'arrange' | 'edit' | 'aborted') {
    super(`Cancelled: ${reason}`);
    this.name = 'JobCancelled';
  }
}

export type ImportResult = { site: SiteState; report: ImportReport };

/** What the controller reports back: finished builds, and whether a build is taking a while. */
export interface SiteWorkerEvents {
  onBuild: (result: SiteResult) => void;
  /** `now`: show it at once (routing is known to be slow), else only if the build is not quick. */
  onBusy: (busy: boolean, now?: boolean) => void;
  /**
   * How far the running arrange / optimise has got; `{ done: 0, total: 0 }` when it starts (nothing known
   * yet) and null when it is over, however it ended.
   */
  onProgress?: (progress: ArrangeProgress | null) => void;
}

export interface SiteWorkerController {
  /** Builds `site`, replacing any build not started yet. `pending`: a build without pipes while editing. */
  submit: (site: SiteState, opts: SiteBuildOptions, pending: boolean) => void;
  /** Forgets the build waiting for the worker; one already running finishes. */
  dropQueued: () => void;
  /**
   * Imports a project into a new site; drops the current job, which the import replaces. Aborting `signal`
   * while this import runs in the worker stops it (rejects with `JobCancelled('aborted')`); an import done
   * right here cannot be interrupted.
   */
  importSite: (
    project: GtnhProject,
    choices: Map<string, MachineChoice>,
    opts: ImportOptions,
    signal?: AbortSignal,
  ) => Promise<ImportResult>;
  /**
   * Arranges `site` inside its own size, on floors if need be; drops the current job, which it replaces. With
   * `optimize`, the arrangement is then annealed and the best layout by the router's numbers kept. `routing`
   * is the routing it arranges with (hatches face down when its depth is above 0); `against` is the routing
   * the site was being built with when the job started (default `routing`; they differ for NEAT, which
   * arranges with a routing the site does not have yet). Submitting a different site, or a build whose routing
   * differs from `against`, while it runs cancels it with `JobCancelled('edit')`: a result for a template that
   * has changed is never delivered.
   */
  arrange: (
    site: SiteState,
    routing: SiteRouting,
    optimize?: boolean,
    against?: SiteRouting,
  ) => Promise<Arranged>;
  /**
   * Stops the running arrange / optimise (it rejects with `JobCancelled('aborted')`; nothing else changes).
   * The worker is terminated, as it cannot hear a message while it searches. An arrangement running here
   * (no worker) can only be stopped at a progress report from inside the run, as it blocks everything else.
   */
  cancelArrange: () => void;
}

type BuildRequest = { site: SiteState; opts: SiteBuildOptions; pending: boolean };
interface PendingImport {
  detachAbort?: () => void;
  project: GtnhProject;
  choices: Map<string, MachineChoice>;
  opts: ImportOptions;
  resolve: (r: ImportResult) => void;
  reject: (err: Error) => void;
}

interface PendingArrange {
  site: SiteState;
  routing: SiteRouting;
  /** The routing the site was built with when the job started. */
  against: SiteRouting;
  optimize: boolean;
  /** Aborts an arrangement done right here. */
  abort: AbortController;
  resolve: (r: Arranged) => void;
  reject: (err: Error) => void;
}

export { defaultSiteWorker } from './workerChannel';

/**
 * Runs site builds and imports in a worker, one at a time: while one runs, only the newest build request
 * waits (older ones are dropped). Without a worker (none available, or it fails to load, throws or sends
 * something unreadable) everything is done right here from then on, including the job the worker was on.
 */
export function createSiteWorkerController(
  events: SiteWorkerEvents,
  createWorker: () => Worker | null = defaultSiteWorker,
): SiteWorkerController {
  let worker: WorkerChannel<SiteWorkerRequest> | null = null;
  let workerFailed = false;
  let nextId = 0;
  /** What the worker is on, if anything. */
  let inFlight:
    | { id: number; build: BuildRequest }
    | { id: number; import: PendingImport }
    | { id: number; arrange: PendingArrange }
    | null = null;
  /** The newest build not sent yet. */
  let queued: BuildRequest | null = null;

  /** The builder used when there is no worker (shared with imports, so their packs are reused). */
  let localBuilder: ReturnType<typeof createSiteBuilder> | null = null;
  const here = () => (localBuilder ??= createSiteBuilder());

  function buildHere(req: BuildRequest): SiteResult {
    try {
      return { build: here()(req.site, req.opts), error: null, pending: req.pending, of: req.site };
    } catch (err) {
      warnOnce('buildSite', err);
      return { build: null, error: err instanceof Error ? err.message : String(err), of: req.site };
    }
  }

  function importHere(imp: PendingImport): void {
    try {
      imp.resolve(buildSiteFromGtnh(imp.project, imp.choices, imp.opts, here()));
    } catch (err) {
      imp.reject(asError(err));
    }
  }

  /** The current fallback job, including time between search steps. */
  let localJob: PendingArrange | null = null;

  async function arrangeLocally(job: PendingArrange): Promise<void> {
    localJob = job;
    try {
      const onProgress = (p: ArrangeProgress) => events.onProgress?.(p);
      job.resolve(
        await arrangeHere(job.site, job.routing, here(), job.optimize, {
          onProgress,
          signal: job.abort.signal,
        }),
      );
    } catch (err) {
      job.reject(err instanceof AbortedError ? new JobCancelled('aborted') : asError(err));
    } finally {
      if (localJob === job) {
        localJob = null;
        events.onProgress?.(null);
      }
    }
  }

  function releaseJob() {
    const job = inFlight;
    inFlight = null;
    if (job && 'import' in job) job.import.detachAbort?.();
    return job;
  }

  function terminateWorker() {
    worker?.terminate();
    worker = null;
    return releaseJob();
  }

  /** The worker cannot be used: finish what it was doing here, and build here from now on. */
  function fallBack(err: unknown): void {
    warnOnce('siteWorker', err);
    workerFailed = true;
    const was = terminateWorker();
    if (was && 'import' in was) importHere(was.import);
    if (was && 'arrange' in was) arrangeLocally(was.arrange);
    const req = queued ?? (was && 'build' in was ? was.build : null);
    queued = null;
    events.onBusy(false);
    if (req) events.onBuild(buildHere(req));
  }

  /** Drops whatever the worker is doing (its result is no longer wanted). */
  function stopWorker(reason: JobCancelled['reason']): void {
    const was = terminateWorker();
    if (was && 'import' in was) was.import.reject(new JobCancelled(reason));
    if (was && 'arrange' in was) {
      was.arrange.reject(new JobCancelled(reason));
      events.onProgress?.(null);
    }
  }

  function startWorker(): WorkerChannel<SiteWorkerRequest> | null {
    if (worker || workerFailed) return worker;
    let w: Worker | null;
    try {
      w = createWorker();
    } catch (err) {
      fallBack(err);
      return null;
    }
    if (!w) {
      workerFailed = true;
      return null;
    }
    worker = connectWorker<SiteWorkerRequest, SiteWorkerResponse>(
      w,
      'Site',
      (msg) => {
        const job = inFlight;
        if (!job || msg.id !== job.id) return;
        if ('progress' in msg) {
          if ('arrange' in job) events.onProgress?.(msg.progress);
          return;
        }
        if ('partial' in msg && msg.partial) {
          // Groups first; the routed build of the same request is still coming.
          if (!queued && 'build' in job)
            events.onBuild({ build: msg.build, error: null, pending: true, of: job.build.site });
          events.onBusy(true, true);
          return;
        }
        releaseJob();
        if ('import' in job) {
          if ('imported' in msg) job.import.resolve(msg.imported);
          else job.import.reject(new Error('error' in msg ? msg.error : 'Import failed'));
        } else if ('arrange' in job) {
          events.onProgress?.(null);
          if ('arranged' in msg) job.arrange.resolve(msg.arranged);
          else job.arrange.reject(new Error('error' in msg ? msg.error : 'Arrange failed'));
        } else if ('error' in msg) {
          warnOnce('buildSite', msg.error);
          events.onBuild({ build: null, error: msg.error, of: job.build.site });
        } else if ('build' in msg)
          events.onBuild({ build: msg.build, error: null, pending: job.build.pending, of: job.build.site });
        sendQueued();
      },
      fallBack,
    );
    return worker;
  }

  function sendQueued(): void {
    if (!queued) {
      events.onBusy(false);
      return;
    }
    // Taken before starting the worker: if that fails, `fallBack` finds nothing queued and it is built here.
    const req = queued;
    queued = null;
    const w = startWorker();
    if (!w) {
      events.onBuild(buildHere(req));
      events.onBusy(false);
      return;
    }
    inFlight = { id: ++nextId, build: req };
    w.post({ id: inFlight.id, type: 'build', site: req.site, opts: req.opts });
  }

  return {
    submit(site, opts, pending) {
      if (localJob && (localJob.site !== site || !sameRouting(localJob.against, routingOf(opts))))
        localJob.abort.abort();
      if (workerFailed) {
        events.onBuild(buildHere({ site, opts, pending }));
        return;
      }
      queued = { site, opts, pending };
      events.onBusy(true);
      // The worker is busy with a site that is gone (an import or an opened file replaced it): drop that
      // build rather than wait for it. Its group cache would not help the new site anyway.
      if (inFlight && 'build' in inFlight && replaced(inFlight.build.site, site)) stopWorker('edit');
      // An arrangement of another template (or another routing) no longer fits what the user is editing.
      else if (
        inFlight &&
        'arrange' in inFlight &&
        (inFlight.arrange.site !== site || !sameRouting(inFlight.arrange.against, routingOf(opts)))
      )
        stopWorker('edit');
      if (inFlight === null) sendQueued();
    },

    dropQueued() {
      queued = null;
    },

    importSite(project, choices, opts, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new JobCancelled('aborted'));
          return;
        }
        const imp: PendingImport = { project, choices, opts, resolve, reject };
        // Builds of the current site are no longer wanted either: the imported site replaces it.
        queued = null;
        localJob?.abort.abort();
        if (inFlight) stopWorker('import');
        const w = workerFailed ? null : startWorker();
        if (!w) {
          importHere(imp);
          return;
        }
        inFlight = { id: ++nextId, import: imp };
        if (signal) {
          const onAbort = () => {
            if (!inFlight || !('import' in inFlight) || inFlight.import !== imp) return;
            stopWorker('aborted');
            sendQueued();
          };
          signal.addEventListener('abort', onAbort, { once: true });
          imp.detachAbort = () => signal.removeEventListener('abort', onAbort);
        }
        w.post({ id: inFlight.id, type: 'import', project, choices, opts });
      });
    },

    arrange(site, routing, optimize = false, against = routing) {
      return new Promise((resolve, reject) => {
        const job: PendingArrange = {
          site,
          routing,
          against,
          optimize,
          abort: new AbortController(),
          resolve,
          reject,
        };
        // Builds of the current site wait: the arrangement changes it.
        queued = null;
        localJob?.abort.abort();
        if (inFlight) stopWorker('arrange');
        const w = workerFailed ? null : startWorker();
        events.onProgress?.({ done: 0, total: 0, phase: 'arrange' });
        if (!w) {
          arrangeLocally(job);
          return;
        }
        inFlight = { id: ++nextId, arrange: job };
        w.post({ id: inFlight.id, type: 'arrange', site, routing, optimize });
      });
    },

    cancelArrange() {
      localJob?.abort.abort();
      if (!inFlight || !('arrange' in inFlight)) return;
      inFlight.arrange.abort.abort();
      stopWorker('aborted');
      sendQueued();
    },
  };
}

const asError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));

/** The routing a build asks for (`below` alone means classic routing, one layer deep or none). */
function routingOf(opts: SiteBuildOptions): SiteRouting {
  return opts.routing ?? { style: 'classic', depth: opts.below ? 1 : 0 };
}

function sameRouting(a: SiteRouting, b: SiteRouting): boolean {
  return a.style === b.style && a.depth === b.depth;
}

/** Whether `next` shares fewer than half of its groups (same id, machine and count) with `prev`. */
function replaced(prev: SiteState, next: SiteState): boolean {
  const key = (g: SiteState['groups'][number]) => `${g.id}|${g.multiblockId}|${g.count}`;
  const old = new Set(prev.groups.map(key));
  const kept = next.groups.filter((g) => old.has(key(g))).length;
  return kept * 2 < Math.max(next.groups.length, prev.groups.length);
}
