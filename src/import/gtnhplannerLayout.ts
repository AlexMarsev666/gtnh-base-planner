import { getSiteDef, isSingleBlock } from '../data/generic';
import { arrangeSite, grownSize, type ArrangeOptions, type ArrangeResult } from '../model/site/arrange';
import { localFootprints, localHeights, localTerminals } from '../model/site/build';
import type { SiteBuilder } from '../model/site/buildTypes';
import { singleBlockLimits } from '../model/site/group';
import type { SiteGroup, SiteLink, SiteState } from '../model/site/types';
import { SITE_MAX_SIZE, SITE_MIN_SIZE } from '../share/siteCodec';
import { rotatedSize } from '../model/geometry';
import { packUnits } from '../model/layout/packer';
import { effectiveSize, sizedDef } from '../model/resize';
import type { MultiblockDef, PlanLimits } from '../model/multiblock/types';

/** Groups whose packed footprint stays within this many blocks along both sides are packed as usual. */
const LONG_GROUP = 32;

/**
 * Limits for an imported group of `count` units on one layer. The packer prefers the fewest rows (two
 * rows back to back share their walls), so a hundred units become one strip longer than any site. When the
 * usual footprint is longer than `LONG_GROUP`, the units along X and Z are capped to make it as square
 * as possible (the walkways between row pairs cost a little area).
 */
export function squareLimits(raw: MultiblockDef, count: number): PlanLimits {
  const def = sizedDef(raw, effectiveSize(raw, undefined));
  const free: PlanLimits = { x: null, y: 1, z: null };
  const footprint = (limits: PlanLimits): [number, number] | null => {
    const pack = packUnits(def, count, limits);
    if (pack.placed < count) return null;
    let lo = [Infinity, Infinity];
    let hi = [-Infinity, -Infinity];
    for (const u of pack.units) {
      const s = rotatedSize(def, u.rotation);
      lo = [Math.min(lo[0], u.origin[0]), Math.min(lo[1], u.origin[2])];
      hi = [Math.max(hi[0], u.origin[0] + s[0]), Math.max(hi[1], u.origin[2] + s[2])];
    }
    return [hi[0] - lo[0], hi[1] - lo[1]];
  };
  const base = footprint(free);
  if (!base || Math.max(...base) <= LONG_GROUP) return free;
  let best = free;
  let bestScore = [Math.max(...base), base[0] * base[1]];
  const tried = new Set<number>();
  for (let rows = 2; rows <= count; rows++) {
    const x = Math.ceil(count / rows);
    if (tried.has(x)) continue;
    tried.add(x);
    // Both axes are capped: with X alone the packer turns the strip to run along Z.
    const limits: PlanLimits = { x, y: 1, z: Math.ceil(count / x) };
    const f = footprint(limits);
    if (!f) continue;
    const score = [Math.max(...f), f[0] * f[1]];
    if (score[0] < bestScore[0] || (score[0] === bestScore[0] && score[1] < bestScore[1])) {
      best = limits;
      bestScore = score;
    }
    // Rows only get more numerous from here: once the depth is the long side, stop.
    if (f[1] > f[0]) break;
  }
  return best;
}

/** Most layers an imported group is stacked to, and the tallest stack allowed (blocks). */
const MAX_LAYERS = 4;
const MAX_STACK_HEIGHT = 24;
/** Most layers a group may be stacked to when it must fit a site of a size the user set. */
const MAX_BOUND_LAYERS = 12;
const MAX_BOUND_HEIGHT = 48;
/** A stack is kept only when it shrinks the footprint to at most this share of the flat one. */
const STACK_GAIN = 0.75;

/**
 * Limits per group: every group starts on one layer; a group of several machines of one kind goes up
 * (2, 3 or 4 layers) when that shrinks its footprint enough, every unit still fits and the stack stays
 * low. The packer never stacks while a flat layout fits, so a stack is forced by capping the units per
 * layer along X and Z. All variants are built in one trial site (pipes off) under ids of their own;
 * `builder` keeps the packs of the chosen ones for the build that follows.
 */
function stackGroups(
  site: SiteState,
  builder: SiteBuilder,
  below?: boolean,
  bound?: { only: ReadonlySet<string>; room: [number, number] },
): SiteGroup[] {
  const variants: { of: string; limits: PlanLimits }[] = [];
  const singles = new Map<string, PlanLimits>();
  for (const g of site.groups) {
    const def = getSiteDef(g.multiblockId);
    if (g.lock || g.limitsLocked) continue;
    if (bound && !bound.only.has(g.id)) continue;
    if (def && bound && isSingleBlock(def)) {
      // Single-block machines stack by rule, not by trial: no build is needed to know their footprint.
      singles.set(g.id, singleBlockLimits(g.count, bound.room, MAX_BOUND_LAYERS));
      continue;
    }
    if (!def || isSingleBlock(def)) continue;
    const ratio = def.size[2] / Math.max(1, def.size[0]);
    for (let y = 2; y <= (bound ? MAX_BOUND_LAYERS : MAX_LAYERS) && g.count > y - 1; y++) {
      const perLayer = Math.ceil(g.count / y);
      const rows = new Set<number>();
      // A group that must fit tries the squarest grid only: every variant is a full build.
      const shapes = bound
        ? [Math.sqrt(perLayer * ratio)]
        : [Math.sqrt(perLayer), Math.sqrt(perLayer * ratio), Math.sqrt(perLayer / ratio)];
      for (const r of shapes)
        for (const x of [Math.floor(r), Math.ceil(r)]) rows.add(Math.min(perLayer, Math.max(1, x)));
      for (const x of rows) {
        const z = Math.ceil(perLayer / x);
        // Fewer layers than `y` must not hold every unit, or the packer would stay lower.
        if (x * z * (y - 1) >= g.count) continue;
        variants.push({ of: g.id, limits: { x, y, z } });
      }
    }
  }
  const withSingles = (groups: SiteGroup[]) =>
    singles.size ? groups.map((g) => (singles.has(g.id) ? { ...g, limits: singles.get(g.id)! } : g)) : groups;
  if (variants.length === 0) return withSingles(site.groups);

  // Variants get ids of their own and a copy of every link end of their group, so the same hatches.
  const vid = (i: number) => `~v${i}`;
  const byId = new Map(site.groups.map((g) => [g.id, g]));
  const extra: SiteLink[] = [];
  site.links.forEach((l) =>
    variants.forEach((v, i) => {
      for (const side of ['from', 'to'] as const) {
        const e = l[side];
        if ('group' in e && e.group === v.of)
          extra.push({ ...l, id: `${l.id}~${side}${i}`, [side]: { group: vid(i) } });
      }
    }),
  );
  const trial: SiteState = {
    ...site,
    groups: [
      ...site.groups,
      ...variants.map((v, i) => ({ ...byId.get(v.of)!, id: vid(i), limits: v.limits })),
    ],
    links: [...site.links, ...extra],
  };
  const built = new Map(
    builder(trial, { pipes: false, cables: false, below }).groups.map((pg) => [pg.group.id, pg]),
  );
  const maxHeight = bound ? MAX_BOUND_HEIGHT : MAX_STACK_HEIGHT;
  const area = (id: string): number | null => {
    const b = built.get(id)?.build;
    if (!b || b.pack.placed < b.pack.requested || b.unplaced.length || b.size[1] > maxHeight) return null;
    return b.size[0] * b.size[2];
  };
  if (bound) {
    // A group that must fit: the fewest layers whose footprint fits the room (either way round), else the
    // smallest footprint there is.
    const [rx, rz] = bound.room;
    const fits = (id: string) => {
      const b = built.get(id)?.build;
      return !!b && ((b.size[0] <= rx && b.size[2] <= rz) || (b.size[2] <= rx && b.size[0] <= rz));
    };
    type Pick = { limits: PlanLimits; fit: boolean; unplaced: number; layers: number; area: number };
    const chosen = new Map<string, Pick>();
    // Rooms first, then the fewest hatches left without a place (a tight stack has little wall to put them
    // on, but a group inside the plot beats one hanging out of it), then the fewest layers, then the smallest.
    const beats = (x: Pick, y: Pick) =>
      x.fit !== y.fit
        ? x.fit
        : x.fit
          ? x.unplaced !== y.unplaced
            ? x.unplaced < y.unplaced
            : x.layers !== y.layers
              ? x.layers < y.layers
              : x.area < y.area
          : x.area < y.area;
    const consider = (of: string, limits: PlanLimits, id: string) => {
      const b = built.get(id)?.build;
      if (!b || b.pack.placed < b.pack.requested || b.size[1] > maxHeight) return;
      const next: Pick = {
        limits,
        fit: fits(id),
        unplaced: b.unplaced.length,
        layers: limits.y ?? 1,
        area: b.size[0] * b.size[2],
      };
      const cur = chosen.get(of);
      if (!cur || beats(next, cur)) chosen.set(of, next);
    };
    for (const g of site.groups) if (bound.only.has(g.id)) consider(g.id, g.limits, g.id);
    variants.forEach((v, i) => consider(v.of, v.limits, vid(i)));
    return withSingles(
      site.groups.map((g) => ({ ...g, limits: { ...(chosen.get(g.id)?.limits ?? g.limits) } })),
    );
  }
  const best = new Map<string, { limits: PlanLimits; area: number }>();
  for (const g of site.groups) {
    const b = built.get(g.id)?.build;
    if (b) best.set(g.id, { limits: g.limits, area: b.size[0] * b.size[2] * STACK_GAIN });
  }
  variants.forEach((v, i) => {
    const a = area(vid(i));
    const cur = best.get(v.of);
    if (a !== null && cur && a <= cur.area) best.set(v.of, { limits: v.limits, area: a });
  });
  return site.groups.map((g) => ({ ...g, limits: { ...(best.get(g.id)?.limits ?? g.limits) } }));
}

/**
 * Arranges `site` inside its own size: the chain runs west to east, what is too wide for one floor goes on the
 * next one above, and a group bigger than the ground itself stacks its machines up until it fits. Never grows
 * the site. `builder` packs the groups to measure them (and keeps the packs for the build that follows).
 */
export function arrangeOnFloors(
  site: SiteState,
  builder: SiteBuilder,
  below?: boolean,
  progress: Pick<ArrangeOptions, 'onProgress' | 'signal'> = {},
): { site: SiteState; arranged: ArrangeResult } {
  const onFloors = (s: SiteState) => {
    const built = builder(s, { pipes: false, cables: false, below });
    const footprints = localFootprints(built);
    const heights = localHeights(built);
    const ends = localTerminals(built);
    return {
      footprints,
      arranged: arrangeSite(s, (id) => footprints.get(id), {
        floors: { heightOf: (id) => heights.get(id) ?? 1 },
        ends: (id) => ends.get(id),
        ...progress,
      }),
    };
  };
  let out = {
    ...site,
    groups: site.groups.map((g) => {
      if (!g.arrangeLimits || g.lock || g.limitsLocked) return g;
      const copy = { ...g, limits: g.arrangeLimits };
      delete copy.arrangeLimits;
      return copy;
    }),
  };
  let laid = onFloors(out);
  if (!laid.arranged.fits) {
    const gap = Math.max(1, site.corridor);
    const room: [number, number] = [
      Math.max(1, site.size[0] - 2 * (1 + gap)),
      Math.max(1, site.size[1] - 2 * gap),
    ];
    const tooBig = new Set(
      site.groups
        .filter((g) => {
          const f = laid.footprints.get(g.id);
          return f && !((f[0] <= room[0] && f[1] <= room[1]) || (f[1] <= room[0] && f[0] <= room[1]));
        })
        .map((g) => g.id),
    );
    if (tooBig.size > 0) {
      out = { ...site, groups: stackGroups(out, builder, below, { only: tooBig, room }) };
      laid = onFloors(out);
    }
  }
  return { site: { ...out, groups: laid.arranged.groups }, arranged: laid.arranged };
}

/** Stack groups first, then either grow the site or fit the chain onto its existing floors. */
export function arrangeImportedSite(
  input: SiteState,
  builder: SiteBuilder,
  { fit, below }: { fit?: boolean; below?: boolean },
): { site: SiteState; arranged: ArrangeResult } {
  const site = { ...input, groups: stackGroups(input, builder, below) };
  if (fit === false) return arrangeOnFloors(site, builder, below);

  const measured = builder(site, { pipes: false, cables: false, below });
  const sizes = localFootprints(measured);
  const ends = localTerminals(measured);
  const sizeOf = (id: string) => sizes.get(id);
  // Start small so a large site left from an earlier chain does not stretch every pipe.
  const size = grownSize({ ...site, size: [SITE_MIN_SIZE, SITE_MIN_SIZE] }, sizeOf, SITE_MAX_SIZE);
  const arranged = arrangeSite({ ...site, size }, sizeOf, { ends: (id) => ends.get(id) });
  return { site: { ...site, size, groups: arranged.groups }, arranged };
}
