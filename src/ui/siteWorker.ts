/// <reference lib="webworker" />
import {
  buildSiteFromGtnh,
  type GtnhProject,
  type ImportOptions,
  type ImportReport,
  type MachineChoice,
} from '../import/gtnhplanner';
import { smartFix, type FixTarget, type FixResult, type Scope } from '../model/site/smartFix';
import { loadCatalog } from '../data/catalog';
import { createSiteBuilder } from '../model/site/build';
import type { SiteBuild, SiteBuildOptions } from '../model/site/buildTypes';
import type { SiteRouting, SiteState } from '../model/site/types';
import {
  createMachineHandler,
  type MachineWorkerRequest,
  type MachineWorkerResponse,
} from './machineWorkerHandler';
import { createPipeline } from './pipelineCore';
import { arrangeHere, type Arranged, type ArrangeProgress } from './siteArrange';

/**
 * Builds sites off the main thread: packing hundreds of units and routing a large template takes seconds,
 * and the page must stay responsive meanwhile. Imports from GTNH Planner run here too, with the same
 * per-group cache, so the build that follows an import does not pack its groups a second time.
 */

export type SiteWorkerRequest =
  | { id: number; type: 'fix'; site: SiteState; routing: SiteRouting; target: FixTarget }
  | { id: number; type: 'build'; site: SiteState; opts: SiteBuildOptions }
  | { id: number; type: 'arrange'; site: SiteState; routing: SiteRouting; optimize?: boolean }
  | {
      id: number;
      type: 'import';
      project: GtnhProject;
      choices: Map<string, MachineChoice>;
      opts: ImportOptions;
    };

/**
 * `partial`: the groups without pipes, sent first when routing will take a while; the full build follows.
 * `progress`: how far an arrange / optimise has got (at most ~20 a second); the `arranged` result follows. A
 * running search cannot hear a cancel message (the worker is busy), so the controller stops it by
 * terminating the worker instead.
 */
export type SiteWorkerResponse =
  | { id: number; fix: FixResult }
  | { id: number; checked: number; scope: Scope }
  | { id: number; build: SiteBuild; partial?: boolean }
  | { id: number; progress: ArrangeProgress }
  | { id: number; imported: { site: SiteState; report: ImportReport } }
  | { id: number; arranged: Arranged }
  | { id: number; error: string };

/** Above this many pipe and cable ends, the groups are shown before the nets are routed. */
const PROGRESSIVE_TERMINALS = 200;

const buildSite = createSiteBuilder();
/** Machine builds; the pipelines keep their memos warm across requests (see `createMachineHandler`). */
const handleMachine = createMachineHandler(createPipeline(), createPipeline());

/** The definitions load as a separate chunk; messages that arrive before that wait for it. */
const catalogReady = loadCatalog();

const post = (out: SiteWorkerResponse | MachineWorkerResponse) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(out);
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

self.onmessage = (e: MessageEvent<SiteWorkerRequest | MachineWorkerRequest>) => {
  const req = e.data;
  // Every request gets a reply, also when the definitions could not be loaded.
  catalogReady.then(
    () => handle(req),
    (err: unknown) => post({ id: req.id, error: message(err) }),
  );
};

function handle(req: SiteWorkerRequest | MachineWorkerRequest): void {
  try {
    if (req.type === 'machine') {
      handleMachine(req, post);
      return;
    }
    if (req.type === 'fix') {
      void smartFix(req.site, req.routing, req.target, {
        progress: (checked, scope) => post({ id: req.id, checked, scope }),
      }).then(
        (fix) => post({ id: req.id, fix }),
        (err) => post({ id: req.id, error: message(err) }),
      );
      return;
    }
    if (req.type === 'import') {
      post({ id: req.id, imported: buildSiteFromGtnh(req.project, req.choices, req.opts, buildSite) });
      return;
    }
    if (req.type === 'arrange') {
      const onProgress = (progress: ArrangeProgress) => post({ id: req.id, progress });
      void arrangeHere(req.site, req.routing, buildSite, req.optimize, { onProgress }).then(
        (arranged) => post({ id: req.id, arranged }),
        (err) => post({ id: req.id, error: message(err) }),
      );
      return;
    }
    const { id, site, opts } = req;
    if (opts.pipes || opts.cables) {
      // Packing is cached per group, so the full build below does not pack again.
      const groups = buildSite(site, { ...opts, pipes: false, cables: false });
      const ends = groups.nets
        .filter((n) => (n.kind === 'power' ? opts.cables : opts.pipes))
        .reduce((s, n) => s + n.terminals.length, 0);
      if (ends > PROGRESSIVE_TERMINALS) post({ id, build: groups, partial: true });
    }
    post({ id, build: buildSite(site, opts) });
  } catch (err) {
    post({ id: req.id, error: message(err) });
  }
}
