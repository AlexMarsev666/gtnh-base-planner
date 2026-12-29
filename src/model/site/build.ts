import type { PlacedGroup, PlacedPort, SiteBuild, SiteBuilder, SiteNet } from './buildTypes';
import { deriveSiteDemand } from './demand';
import { placeGroups, type GroupCache } from './groups';
import { lazyFaces, type LazyFaces } from './groupFaces';
import { buildSiteNetworks, routeSiteNetworks, routingOf } from './nets';
import { analyzeOccupancy } from './occupancy';
import { analysePower } from './power';
import { placeSitePorts } from './ports';
import type { RouteResult, RouteStats } from './router';
import { buildSiteScene } from './siteScene';
import type { Terminals } from './terminals';
import { groupToward } from './toward';

/**
 * Builds sites. Keeps a per-group cache: moving, rotating or relinking one group only re-packs the groups
 * whose own inputs (multiblock, count, limits, hatches, demand) changed.
 */
export interface BuildTiming {
  packing: number;
  routing: number;
  scene: number;
  total: number;
}
export function createSiteBuilder(profile?: (timing: BuildTiming) => void): SiteBuilder {
  const cache: GroupCache = new Map();

  return function buildSite(site, opts) {
    const start = profile ? performance.now() : 0;
    const demand = deriveSiteDemand(site);
    const placed = placeGroups(
      site,
      demand.demands,
      groupToward(site, demand.endsOf),
      routingOf(opts).depth > 0,
      cache,
      !opts.keepCache,
    );
    const packed = profile ? performance.now() : 0;
    const { groups } = placed;
    const occupancy = analyzeOccupancy(site, groups);
    const { ports, warnings: portWarnings } = placeSitePorts(site, groups, occupancy);
    const { nets, hatchNet } = buildSiteNetworks(site, groups, ports);
    const prepared = profile ? performance.now() : 0;
    const routing = routeSiteNetworks(site, groups, ports, nets, hatchNet, occupancy, opts);
    const routed = profile ? performance.now() : 0;
    const result: SiteBuild = {
      groups,
      ports,
      nets,
      routing: { ...routingOf(opts), depthUsed: routing.depthUsed },
      scene: buildSiteScene(
        site,
        groups,
        ports,
        routing.routed,
        occupancy.conflictCells,
        opts.isolate,
        occupancy.sharedCells,
      ),
      warnings: [
        ...demand.warnings,
        ...placed.warnings,
        ...placed.problems,
        ...occupancy.warnings,
        ...portWarnings,
        ...routing.warnings,
        ...analysePower(site),
      ],
      notes: placed.notes,
      stats: siteStats(groups, ports, routing.routed, occupancy.sharedBlocks),
    };
    if (profile) {
      const end = performance.now();
      profile({
        packing: packed - start,
        routing: routed - prepared,
        scene: end - routed,
        total: end - start,
      });
    }
    return result;
  };
}

/** Totals shown under the site: groups, units, blocks, hatches, pipe and cable blocks, connections. */
function siteStats(
  groups: readonly PlacedGroup[],
  ports: readonly PlacedPort[],
  routed: readonly SiteNet[],
  sharedBlocks: number,
): SiteBuild['stats'] {
  let blocks = ports.length - sharedBlocks;
  let hatches = 0;
  for (const pg of groups) {
    blocks += pg.build?.stats.totalBlocks ?? 0;
    hatches += pg.build?.stats.hatches ?? 0;
  }
  const sum = (list: readonly SiteNet[], f: (r: RouteResult) => number) =>
    list.reduce((s, n) => s + (n.route ? f(n.route) : 0), 0);
  const routeStats: RouteStats = { length: 0, bends: 0, surfaceTrunk: 0, surfaceStub: 0, underground: [] };
  for (const n of routed) {
    const r = n.route?.stats;
    if (!r) continue;
    routeStats.length += r.length;
    routeStats.bends += r.bends;
    routeStats.surfaceTrunk += r.surfaceTrunk;
    routeStats.surfaceStub += r.surfaceStub;
    r.underground.forEach((v, i) => (routeStats.underground[i] = (routeStats.underground[i] ?? 0) + v));
  }
  return {
    groups: groups.length,
    units: groups.reduce((s, g) => s + g.units.length, 0),
    blocks,
    sharedBlocks,
    hatches,
    pipeBlocks: sum(
      routed.filter((n) => n.kind !== 'power'),
      (r) => r.length,
    ),
    cableBlocks: sum(
      routed.filter((n) => n.kind === 'power'),
      (r) => r.length,
    ),
    connected: sum(routed, (r) => r.connected),
    terminals: sum(routed, (r) => r.total),
    routeStats,
  };
}

/** Height in blocks of each built group, for `arrangeSite`'s floors. */
export function localHeights(build: SiteBuild): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of build.groups) if (g.build) out.set(g.group.id, g.build.size[1]);
  return out;
}

/** Local footprint [x, z] (before rotation) of each built group, for `arrangeSite`. */
export function localFootprints(build: SiteBuild): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  for (const g of build.groups) if (g.build) out.set(g.group.id, [g.build.size[0], g.build.size[2]]);
  return out;
}

/** Where each built group's links attach (see `Terminals`), for `arrangeSite` and `annealGroups`. */
export function localTerminals(build: SiteBuild): Map<string, Terminals> {
  const out = new Map<string, Terminals>();
  for (const g of build.groups) if (g.build?.ends) out.set(g.group.id, g.build.ends);
  return out;
}

/** The side faces of each built group (see `groupFaces`), for `annealGroups`. */
export function localFaces(build: SiteBuild): Map<string, LazyFaces> {
  const out = new Map<string, LazyFaces>();
  // Tests build with stubs that carry no units.
  for (const g of build.groups) if (g.build?.units) out.set(g.group.id, lazyFaces(g.build));
  return out;
}
