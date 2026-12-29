import { materials, diff } from '../model/site/materials';
import { arrangeOnFloors } from '../import/gtnhplanner';
import {
  localFaces,
  localFootprints,
  localHeights,
  localTerminals,
  type createSiteBuilder,
} from '../model/site/build';
import { Layout, DEFAULT_COMPACT } from '../model/site/annealLayout';
import { optimizeSiteAsync, type LayoutScore } from '../model/site/optimize';
import type { SiteRouting, SiteState } from '../model/site/types';

import { addsLayoutProblems, diagnose, type Diagnosis } from '../model/site/diagnostics';
/** The original and winning routed builds, summarized for the comparison dialog. */
export interface Optimized {
  diagnosis?: Diagnosis;
  initial?: Diagnosis;
  changes?: ReturnType<typeof diff>;
  moved?: string[];
  /** Whether an annealed layout replaced the arranged one. */
  improved: boolean;
  start: LayoutScore;
  result: LayoutScore;
  /** Groups that were repacked with other limits. */
  reshaped: number;
  /** The safety limit ended the search early: the result is the best so far, and a rerun may differ. */
  truncated: boolean;
}

/**
 * Progress of an arrange or optimise run on one scale that never goes backwards (`total` is fixed): with
 * `optimize` the arrangement takes the first tenth and the search the rest, else the arrangement takes it all.
 */
export interface ArrangeProgress {
  done: number;
  total: number;
  /** What is running now. */
  phase: 'arrange' | 'optimize';
}

const PROGRESS_TOTAL = 1000;
const ARRANGE_SHARE = 0.1;

/** Hatches may face down and pipes run under the ground exactly when the routing goes underground. */
export function belowOf(routing: SiteRouting): boolean {
  return routing.depth > 0;
}

/** A site arranged inside its own size (see `arrangeOnFloors`). */
export interface Arranged {
  site: SiteState;
  fits: boolean;
  needed: [number, number];
  floors: number;
  /** Present when the arrangement was optimised as well (see `optimizeSite`). */
  optimized?: Optimized;
  rejected?: boolean;
  routingSummary?: { surface: number; bends: number; unconnected: number };
}

/**
 * `arrangeOnFloors` with the plain result the worker sends back. With `optimize`, an arrangement that fits
 * is then annealed and the best layout by the router's numbers is kept.
 */
export async function arrangeHere(
  site: SiteState,
  routing: SiteRouting,
  builder: ReturnType<typeof createSiteBuilder>,
  optimize = false,
  { onProgress, signal }: { onProgress?: (p: ArrangeProgress) => void; signal?: AbortSignal } = {},
): Promise<Arranged> {
  // The arrangement and the search build with the same options as the final build of the site.
  const below = belowOf(routing);
  // The arrangement may measure twice (each with its own 0..total), the search has its own too: map them all
  // onto one scale, and never report less than before.
  let last = 0;
  const report =
    onProgress &&
    ((phase: ArrangeProgress['phase'], from: number, to: number) => (done: number, total: number) => {
      const at = Math.max(last, Math.round(PROGRESS_TOTAL * (from + (to - from) * (done / (total || 1)))));
      last = at;
      onProgress({ done: at, total: PROGRESS_TOTAL, phase });
    });
  const options = { routing, pipes: true, cables: true };
  const initial = builder(site, { ...options, pipes: false, cables: false });
  const sizes = localFootprints(initial);
  const heights = localHeights(initial);
  const useCurrent =
    optimize &&
    new Layout(
      site,
      (id) => sizes.get(id),
      (id) => heights.get(id) ?? 1,
      DEFAULT_COMPACT,
      undefined,
      undefined,
      localTerminals(initial),
      localFaces(initial),
    ).allValid();
  const r = useCurrent
    ? {
        site,
        arranged: {
          fits: true,
          needed: site.size,
          floors: new Set(site.groups.map((g) => g.elevation ?? 0)).size,
        },
      }
    : arrangeOnFloors(site, builder, below, {
        onProgress: report?.('arrange', 0, optimize ? ARRANGE_SHARE : 1),
        signal,
      });
  const out: Arranged = {
    site: optimize && !r.arranged.fits ? site : r.site,
    fits: r.arranged.fits,
    needed: r.arranged.needed,
    floors: r.arranged.floors,
  };
  if (!optimize && out.fits) {
    const before = builder(site, options);
    const candidate = builder(out.site, options);
    const after = diagnose(candidate);
    if (addsLayoutProblems(before, candidate)) {
      return { ...out, site, rejected: true };
    }
    if (routing.style === 'neat') {
      const stats = candidate.stats.routeStats;
      out.routingSummary = {
        surface: stats.surfaceTrunk + stats.surfaceStub,
        bends: stats.bends,
        unconnected: after.total - after.connected,
      };
    }
  }
  if (optimize && r.arranged.fits) {
    let comparison: Partial<Optimized> = {};
    const o = await optimizeSiteAsync(r.site, builder, {
      seed: site.seed,
      // The user's layout must be beaten too, else Optimize changes nothing.
      baseline: useCurrent ? undefined : site,
      onCompare(a, b) {
        comparison = {
          initial: diagnose(a),
          diagnosis: diagnose(b),
          changes: diff(materials(a), materials(b)),
          moved: b.groups
            .filter((p, i) => {
              const prev = a.groups[i].group,
                g = p.group;
              return (
                prev.origin.join() !== g.origin.join() ||
                prev.rotation !== g.rotation ||
                prev.elevation !== g.elevation ||
                JSON.stringify(g.limits) !== JSON.stringify(prev.limits)
              );
            })
            .map((p) => p.group.id),
        };
      },
      buildOptions: { routing },
      below,
      signal,
      onProgress: report?.('optimize', ARRANGE_SHARE, 1),
    });
    out.site = o.site;
    out.optimized = {
      improved: o.improved,
      ...comparison,
      start: o.start,
      result: o.result,
      reshaped: o.reshaped,
      truncated: o.truncated,
    };
  }
  return out;
}
