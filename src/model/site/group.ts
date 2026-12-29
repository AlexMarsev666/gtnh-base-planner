import { isSingleBlock } from '../../data/generic';
import { defOfUnit, rotateDir, rotatedSize, step, unitCells } from '../geometry';
import { layoutCandidates, packUnits } from '../layout/packer';
import { resolveLayout, type ResolvedLayout } from '../plan';
import { placeHatches } from '../hatches/placement';
import type { HatchAvoid, HatchRequest, PlaceOptions, PlaceResult, UnplacedHatch } from '../hatches/types';
import type { Dir, Tier, Vec3 } from '../core/types';
import type { HatchKind, MultiblockDef, PlanLimits, Unit } from '../multiblock/types';
import type { HatchPlacement, PackResult, WallshareMode, WallStats } from '../plan/types';
import { checkValidity, type UnitValidity } from '../validity';
import { computeWallStats } from '../walls';
import { DEFAULT_TIER, followsGroupTier, hatchCapacity, hatchTier, groupHatchKey } from '../tiers';
import type { Terminals } from './terminals';
import { candidateEnds, problemsOf } from './groupHatches';
import {
  distributedRequests,
  fullRequests,
  completeRequests,
  groupRequests,
  overloaded,
  packBuses,
  rebalanced,
  type GroupNote,
  type GroupProblem,
} from './requests';
import type { HatchAssign } from './types';
import { buildSingleBlocks } from './singleBlockGroup';

export { SINGLE_LAYER_PITCH, singleBlockLimits } from './singleBlockGroup';
export { groupPoint, rotatedGroupSize, placeUnit, placeHatch } from './groupTransform';
export type { GroupNote, GroupProblem, WithGroup } from './requests';

/** Hatch kinds that carry a link's resource into or out of a group. */
export const IN_KINDS: readonly HatchKind[] = ['itemIn', 'fluidIn', 'steamIn', 'energy'];
export const OUT_KINDS: readonly HatchKind[] = ['itemOut', 'fluidOut', 'dynamo'];
/** Kinds only links place (a site group never enables them by hand). */
export const IO_KINDS: readonly HatchKind[] = ['itemIn', 'itemOut', 'fluidIn', 'fluidOut', 'steamIn'];

/** A hatch of a site group, with the resource it carries. */
export interface SiteHatch extends HatchPlacement {
  /** The resource it carries; with `resources`, the first of them. */
  resource?: string;
  /** Every resource of a hatch that holds several (a bus with several items, a Quadruple Input Hatch). */
  resources?: string[];
  /** Sides it may never face (GT `disallowFaces`, e.g. Distillation Tower layer outputs never face up). */
  blocked?: Dir[];
  /** Net id once the site has been routed. */
  net?: number;
}

/** Per hatch kind, the side (in the group's own frame) its pipes leave by: to a port or another group. */
export type Toward = Partial<Record<HatchKind, Dir>>;

/** How far out on its side a `Toward` direction points: far enough to act as a direction, not a spot. */
const TOWARD_REACH = 1000;

/**
 * `PlaceOptions.toward` points for a group's units: far out from the middle of their box on each kind's
 * side, at ground level (ports and most pipes are there).
 */
function towardPoints(
  def: MultiblockDef,
  units: readonly Unit[],
  toward: Toward,
): Partial<Record<HatchKind, Vec3>> {
  const out: Partial<Record<HatchKind, Vec3>> = {};
  const entries = Object.entries(toward) as [HatchKind, Dir][];
  if (entries.length === 0 || units.length === 0) return out;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const u of units) {
    const sz = rotatedSize(def, u.rotation);
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], u.origin[i]);
      hi[i] = Math.max(hi[i], u.origin[i] + sz[i]);
    }
  }
  for (const [kind, dir] of entries) {
    const v = step([0, 0, 0], dir);
    out[kind] = [(lo[0] + hi[0]) / 2 + v[0] * TOWARD_REACH, lo[1], (lo[2] + hi[2]) / 2 + v[2] * TOWARD_REACH];
  }
  return out;
}

/** Resources a group must take or give per hatch kind, in a stable order. */
export type Demand = Partial<Record<HatchKind, string[]>>;

export interface GroupBuild {
  /** The def the group was built with (sized, and mirrored when asked). */
  def: MultiblockDef;
  /** Units and hatches in group-local coordinates, normalised so the min corner is (0, 0, 0). */
  units: Unit[];
  hatches: SiteHatch[];
  /** Local bounding box size. */
  size: Vec3;
  pack: PackResult;
  loosened: boolean;
  unplaced: UnplacedHatch[];
  stats: WallStats;
  /** A unit that ended up without a hatch for one of the resources it needs. */
  missing: { kind: HatchKind; resource: string; unitId: number }[];
  /** What the build did on its own (see `GroupNote`). */
  notes: GroupNote[];
  /** Choices and requirements it could not meet (see `GroupProblem`). */
  problems: GroupProblem[];
  /** What the game's structure check would object to, per unit (see `checkValidity`); absent when all is well. */
  validity?: UnitValidity;
  /** Where each resource's hatches may go (see `Terminals`); absent for single blocks. */
  ends?: Terminals;
}

/** Block of a hatch that holds several fluids. */
const QUAD_BLOCK = 'gt.hatch.quadInput';

/** Times the spread resources are moved to units with room after a placement (see `rebalanced`). */
const REBALANCE_PASSES = 3;

/** The per-group choices `buildGroup` honours besides the machine and the demand. */
export interface GroupOptions {
  frozen?: Unit[];
  /** Where each resource's hatch goes (`SiteGroup.assign`). */
  assign?: Readonly<Record<string, HatchAssign>>;
  wallshare?: WallshareMode;
  /** The group's tier and `SiteGroup.hatchTiers`: they set how many resources a bus or input hatch holds. */
  tier?: Tier;
  hatchTiers?: Readonly<Record<string, Tier>>;
  /** Fluid inputs may share Quadruple Input Hatches (`SiteGroup.quadFluid`); false = one regular hatch per fluid. */
  quadFluid?: boolean;
}

/**
 * How many resources the hatch of `kind` that starts with `resource` holds on unit number `unitIndex` of the group
 * (see `hatchCapacity`): its tier is its own entry in `hatchTiers` (a hatch of that unit, else one shared by
 * several), else the group's tier.
 */
function capacityFor(opts: GroupOptions): (kind: HatchKind, resource: string, unitIndex: number) => number {
  const tier = opts.tier ?? DEFAULT_TIER;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(opts.hatchTiers ?? {}, key);
  return (kind, resource, unitIndex) => {
    const own = groupHatchKey(kind, resource, unitIndex);
    const key = has(own) ? own : groupHatchKey(kind, resource, 'shared');
    if (kind === 'fluidIn' && opts.quadFluid === false) return 1;
    return hatchCapacity(kind, hatchTier(kind, key, tier, opts.hatchTiers, followsGroupTier) ?? tier);
  };
}

/** Local disallowed faces of the hatch cell (from the legend of the unit that holds it). */
function blockedFaces(def: MultiblockDef, units: Unit[], h: HatchPlacement): Dir[] | undefined {
  const unit = units.find((u) => u.id === h.unitIds[0]);
  if (!unit) return undefined;
  const cell = unitCells(def, unit).find(
    (c) => c.pos[0] === h.cell[0] && c.pos[1] === h.cell[1] && c.pos[2] === h.cell[2],
  );
  const dirs =
    cell?.role === 'casing' ? defOfUnit(def, unit).legend[cell.char]?.disallowFaces?.[h.kind] : undefined;
  return dirs?.map((d) => rotateDir(d, unit.rotation));
}

/**
 * A group's layout and hatches chosen without `toward` (see `layoutGroup`): everything that fixes its
 * footprint. `leanGroup` finishes it for one `toward`; the stage is reusable across them.
 */
export type GroupLayout =
  /** A single-block group has no layout to resolve and no `toward`: `leanGroup` returns it as it is. */
  | { single: GroupBuild }
  | {
      single?: undefined;
      def: MultiblockDef;
      below: boolean;
      resolved: ResolvedLayout;
      requests: HatchRequest[];
      wanted: ReturnType<typeof groupRequests>;
      notes: GroupNote[];
      problems: GroupProblem[];
    };

/**
 * `placeHatches` as the layout search and `leanGroup` use it. With `below`, hatches may face down from the
 * lowest layer (see `PlaceOptions`); with `toward`, each kind's hatches lean to the side its pipes leave by.
 * Requirements of kinds the group did not ask for (not enabled, no resources) are not its business: the
 * engine reports them, legacy builds neither placed nor reported them.
 */
function placerFor(below: boolean, toward?: PlaceOptions['toward']) {
  return (d: MultiblockDef, u: Unit[], e: HatchKind[], a?: HatchAvoid, o?: PlaceOptions) => {
    const r = placeHatches(d, u, e, a, { below, toward, ...o });
    const asked = o?.requests;
    if (!asked) return r;
    return {
      ...r,
      unplaced: r.unplaced.filter((x) => x.reason !== 'required' || asked.some((q) => q.kind === x.kind)),
    };
  };
}

/**
 * Pack one group and place its hatches, in group-local coordinates. `demand` lists the resources per hatch
 * kind; `base` the other hatch kinds to place (energy, maintenance, muffler, ...).
 */
export function buildGroup(
  def: MultiblockDef,
  count: number,
  limits: PlanLimits,
  base: readonly HatchKind[],
  demand: Demand,
  below = false,
  toward: Toward = {},
  opts: GroupOptions = {},
): GroupBuild {
  return leanGroup(layoutGroup(def, count, limits, base, demand, below, opts), toward);
}

/**
 * Choose a group's layout and place its hatches on it, without `toward`: the result (and so the footprint)
 * depends on the group's own inputs only, never on where its neighbours or ports are.
 */
export function layoutGroup(
  def: MultiblockDef,
  count: number,
  limits: PlanLimits,
  base: readonly HatchKind[],
  demand: Demand,
  below = false,
  opts: GroupOptions = {},
): GroupLayout {
  if (isSingleBlock(def)) {
    return { single: buildSingleBlocks(def, count, limits, demand, opts.assign) };
  }
  const packed = packUnits(def, count, limits, opts.wallshare);
  if (opts.frozen) {
    if (packed.placed !== opts.frozen.length) throw Error('Incompatible locked layout');
    packed.units = opts.frozen.map((u) => ({ ...u }));
  }
  const deps = {
    placeHatches: placerFor(below),
    layoutCandidates: (d: MultiblockDef, n: number, l: PlanLimits) =>
      opts.frozen ? [] : layoutCandidates(d, n, l, opts.wallshare),
  };
  const unitIds = packed.units.map((u) => u.id).sort((a, b) => a - b);
  const wanted = groupRequests(def, base, demand, opts.assign, unitIds, count);
  const notes: GroupNote[] = [];
  const problems = [...wanted.problems];
  if (packed.fallback) notes.push({ type: 'wallshare', ...packed.fallback });
  const demandKinds = (Object.keys(demand) as HatchKind[]).filter((k) => demand[k]?.length);
  const capacity = capacityFor(opts);
  const pad = (r: HatchRequest[]) =>
    completeRequests(def, packBuses(r, unitIds, capacity), unitIds, demandKinds);
  let requests = pad(fullRequests(wanted));
  let resolved = resolveLayout(def, packed, [], limits, deps, undefined, requests);
  if (overloaded(wanted, resolved.hatches.capacity, resolved.hatches.unplaced, unitIds, capacity)) {
    // The full set does not fit: spread the resources over the units, from the layout just chosen, and move
    // what still finds no cell to units with room for it.
    let raw = distributedRequests(def, unitIds, wanted, resolved.hatches.capacity, capacity);
    let merged = pad(raw);
    let second = resolveLayout(def, resolved.pack, [], limits, deps, undefined, merged);
    let best = { raw, second };
    for (let pass = 0; pass <= REBALANCE_PASSES && second.hatches.unplaced.length > 0; pass++) {
      const placed = new Map<string, number>();
      for (const h of second.hatches.hatches)
        for (const id of h.unitIds) placed.set(String(id), (placed.get(String(id)) ?? 0) + 1);
      const moved = rebalanced(
        raw,
        second.hatches.unplaced,
        placed,
        unitIds,
        pass < REBALANCE_PASSES,
        merged,
      );
      if (!moved) break;
      raw = moved;
      merged = pad(raw);
      second = resolveLayout(def, second.pack, [], limits, deps, undefined, merged);
      if (second.hatches.unplaced.length < best.second.hatches.unplaced.length) best = { raw, second };
    }
    ({ raw, second } = best);
    // A tie keeps the full set.
    if (second.hatches.unplaced.length < resolved.hatches.unplaced.length) {
      requests = pad(raw);
      resolved = second;
      const subset = requests
        .filter((r) => r.units !== 'each' && r.units.length < unitIds.length)
        .flatMap((r) => r.keys ?? (r.key !== undefined ? [r.key] : []))
        .filter((key) => wanted.auto.some((a) => a.resource === key));
      if (subset.length > 0) notes.push({ type: 'distributed', resources: [...new Set(subset)] });
    }
  }
  return { def, below, resolved, requests, wanted, notes, problems };
}

/** Bounding box of packed units (an empty pack gives zeros). */
function packBox(
  def: MultiblockDef,
  units: readonly Unit[],
): { lo: [number, number, number]; hi: [number, number, number] } {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const u of units) {
    const s = rotatedSize(def, u.rotation);
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], u.origin[i]);
      hi[i] = Math.max(hi[i], u.origin[i] + s[i]);
    }
  }
  if (units.length === 0) {
    lo.fill(0);
    hi.fill(0);
  }
  return { lo, hi };
}

/** The local size of the group a layout gives, the same whatever `leanGroup` does with the hatches. */
export function layoutSize(layout: GroupLayout): Vec3 {
  if (layout.single) return layout.single.size;
  const { lo, hi } = packBox(layout.def, layout.resolved.pack.units);
  return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
}

/**
 * Finish a group laid out by `layoutGroup`: hatches lean to the sides their pipes leave by (`toward`) and keep
 * off `avoid`, cells in the group's local frame (the planes it shares with another group). The layout and
 * footprint never change.
 */
export function leanGroup(layout: GroupLayout, toward: Toward = {}, avoid: readonly Vec3[] = []): GroupBuild {
  if (layout.single) return layout.single;
  const { def, below, requests, wanted } = layout;
  let resolved = layout.resolved;
  const notes = [...layout.notes];
  const problems = [...layout.problems];
  const unitIds = resolved.pack.units.map((u) => u.id).sort((a, b) => a - b);
  const { lo, hi } = packBox(def, resolved.pack.units);
  // The layout stands as it is; a leaned or avoiding placement is kept only when it places at least as many
  // hatches as the plain one. Compared per reason: a missing required hatch is never traded for a placed one.
  const targets = towardPoints(def, resolved.pack.units, toward);
  const required = (r: PlaceResult) => r.unplaced.filter((u) => u.reason === 'required').length;
  const plain = resolved.hatches;
  const attempts: { toward?: typeof targets; avoid?: HatchAvoid }[] = [];
  const leans = Object.keys(targets).length > 0;
  if (avoid.length > 0) {
    // Local cells back to the frame of the packed units, which is where the placement looks.
    const cells = new Set(avoid.map((c) => [c[0] + lo[0], c[1] + lo[1], c[2] + lo[2]].join()));
    const all: HatchAvoid = new Map([...new Set(requests.map((r) => r.kind))].map((k) => [k, cells]));
    if (leans) attempts.push({ toward: targets, avoid: all });
    attempts.push({ avoid: all });
  } else if (leans) attempts.push({ toward: targets });
  for (const a of attempts) {
    const tried = placerFor(below, a.toward)(def, resolved.pack.units, [], a.avoid, { requests });
    if (tried.unplaced.length <= plain.unplaced.length && required(tried) <= required(plain)) {
      resolved = { ...resolved, hatches: tried };
      break;
    }
  }
  // An `all` resource the engine could not share among the units.
  for (const r of wanted.fixed) {
    if (r.key === undefined || r.units === 'each' || r.units.length < 2) continue;
    const n = resolved.hatches.hatches.filter((h) => h.kind === r.kind && h.key === r.key).length;
    if (n > 1) notes.push({ type: 'split', resource: r.key, hatches: n });
  }
  const shift = (p: Vec3): Vec3 => [p[0] - lo[0], p[1] - lo[1], p[2] - lo[2]];
  const units = resolved.pack.units.map((u) => ({ ...u, origin: shift(u.origin) }));
  const hatches: SiteHatch[] = resolved.hatches.hatches.map(({ key, keys, ...h }) => {
    const out: SiteHatch = { ...h, cell: shift(h.cell) };
    if (key !== undefined) out.resource = key;
    if (keys) {
      out.resources = keys;
      // A hatch that holds several fluids is a Quadruple Input Hatch.
      if (h.kind === 'fluidIn') out.block = QUAD_BLOCK;
    }
    const blocked = blockedFaces(def, resolved.pack.units, h);
    if (blocked?.length) out.blocked = blocked;
    return out;
  });
  // Every unit a request names should have its hatch.
  const missing: GroupBuild['missing'] = [];
  for (const r of requests) {
    if (r.key === undefined) continue;
    for (const id of r.units === 'each' ? unitIds : r.units)
      for (const resource of r.keys ?? [r.key])
        if (
          !hatches.some(
            (h) =>
              h.kind === r.kind && h.unitIds.includes(id) && (h.resources ?? [h.resource]).includes(resource),
          )
        )
          missing.push({ kind: r.kind, resource, unitId: id });
  }
  problems.push(...problemsOf(resolved.hatches));
  const validity = checkValidity(def, units, hatches);
  return {
    def,
    units,
    hatches,
    size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]],
    pack: resolved.pack,
    loosened: resolved.loosened,
    unplaced: resolved.hatches.unplaced,
    stats: computeWallStats(def, units, hatches),
    missing,
    notes,
    problems,
    ...(Object.keys(validity).length > 0 ? { validity } : {}),
    ends: candidateEnds(def, resolved.pack.units, requests, below, shift),
  };
}
