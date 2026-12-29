import { SURFACE_PENALTY, TRENCH_COST } from './routerSearch';
import { groupErrorCount } from './diagnostics';
import { FLOOR_CLEARANCE } from './arrange';
import type { SiteBuild } from './buildTypes';
import type { SiteState } from './types';

/** What the router made of one layout. */
export interface LayoutScore {
  problems: number;
  unconnected: number;
  blocks: number;
  /** Structure blocks that walls shared between groups save (`SiteStats.sharedBlocks`). */
  shared?: number;
  routingPenalty?: number;
  span: number;
}

export function scoreBuild(build: SiteBuild): LayoutScore {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const pg of build.groups) {
    x0 = Math.min(x0, pg.min[0]);
    x1 = Math.max(x1, pg.max[0]);
    z0 = Math.min(z0, pg.min[2]);
    z1 = Math.max(z1, pg.max[2]);
  }
  const routes = build.stats.routeStats;
  const routingPenalty =
    build.routing?.style === 'neat' && routes
      ? SURFACE_PENALTY * routes.surfaceTrunk +
        8 * routes.bends +
        routes.underground.reduce((cost, count, level) => cost + TRENCH_COST * level * count, 0)
      : 0;
  return {
    ...(routingPenalty ? { routingPenalty } : {}),
    // Unrouted nets are counted by `unconnected`, terminal by terminal; `problems` are the rest.
    problems:
      build.warnings.filter((w) => w.type !== 'unrouted' && w.type !== 'powerUnknownTier').length +
      build.groups.reduce((n, g) => n + groupErrorCount(g), 0),
    unconnected: build.stats.terminals - build.stats.connected,
    blocks: build.stats.pipeBlocks + build.stats.cableBlocks,
    shared: build.stats.sharedBlocks,
    span: x1 >= x0 ? x1 - x0 + (z1 - z0) : 0,
  };
}

/** Pipe and cable blocks less the structure blocks shared walls save: what the ranking counts. */
export const netBlocks = (s: LayoutScore) => s.blocks + (s.routingPenalty ?? 0) - (s.shared ?? 0);

/** Whether `a` is strictly better than `b`. */
export function better(a: LayoutScore, b: LayoutScore): boolean {
  if (a.problems !== b.problems) return a.problems < b.problems;
  if (a.unconnected !== b.unconnected) return a.unconnected < b.unconnected;
  if (netBlocks(a) !== netBlocks(b)) return netBlocks(a) < netBlocks(b);
  return a.span !== b.span && a.span < b.span;
}

/** Radixes of `scoreValue`: no layout of the site has more unconnected terminals, blocks or span than these. */
export interface ScoreBounds {
  unconnected: number;
  blocks: number;
  span: number;
}

const MAX_UNCONNECTED = 1e4;

/**
 * Bounds for a site: pipes and cables fill at most width x depth x (highest group top + clearance + 4)
 * blocks, and the span is at most width + depth.
 */
export function scoreBounds(site: SiteState, heightOf: (id: string) => number): ScoreBounds {
  const [w, d] = site.size;
  const top = site.groups.reduce((t, g) => Math.max(t, (g.elevation ?? 0) + heightOf(g.id)), 0);
  return {
    unconnected: MAX_UNCONNECTED,
    blocks: w * d * (top + FLOOR_CLEARANCE + 4) * (site.routing?.style === 'neat' ? 16 : 1),
    span: w + d + 1,
  };
}

/**
 * One number for the annealer, ordered like `better` (problems, unconnected, blocks less shared, span) within
 * `bounds`. Every digit stays an exact integer: should the packed value pass `Number.MAX_SAFE_INTEGER`
 * (hundreds of problems on the largest sites), the problems are capped, which only blurs the order between
 * layouts that are all hopeless. The annealer needs a scalar, so no tuple compare is possible there. The blocks digit
 * is cut at zero (a layout whose walls save more than its pipes take is not ranked above one that saves exactly that).
 */
export function scoreValue(s: LayoutScore, bounds: ScoreBounds): number {
  const rest = (bounds.unconnected + 1) * (bounds.blocks + 1) * (bounds.span + 1);
  const problems = Math.min(s.problems, Math.floor(Number.MAX_SAFE_INTEGER / rest) - 1);
  return (
    ((problems * (bounds.unconnected + 1) + s.unconnected) * (bounds.blocks + 1) +
      Math.max(0, netBlocks(s))) *
      (bounds.span + 1) +
    s.span
  );
}
