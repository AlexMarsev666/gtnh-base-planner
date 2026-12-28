import { coilById } from '../data/coils';
import { isFloorBlock } from '../data/floor';
import { getSiteDef, isSingleBlock } from '../data/generic';
import { getSingleMachine } from '../data/single-machines';
import { hatchKindsOf } from './catalogView';
import { IO_KINDS } from '../model/site/group';
import type {
  HatchAssign,
  SiteGroup,
  SiteRouting,
  SiteState,
  TransformerAmps,
  TransformerStep,
} from '../model/site/types';
import { effectiveSize } from '../model/resize';
import type { Rotation, Tier } from '../model/core/types';
import { isTransformer } from '../model/site/power';
import type { HatchKind, PlanLimits } from '../model/multiblock/types';
import type { HatchTiers, PlanState, WallshareMode } from '../model/plan/types';
import {
  MAX_CORRIDOR,
  MAX_GROUPS,
  SITE_MAX_ELEVATION,
  SITE_MAX_SIZE,
  SITE_MIN_SIZE,
  emptySite,
} from '../share/siteCodec';
import { isolate, site, siteGroup, siteLink, siteLinkDraft, siteNet, sitePort } from '../state/site';
import { clampCount } from './fields';
import { forgetPipes } from './sitePipeline';
import { clampInt, nextId, disconnect } from './siteGraph';

export { pruned } from './siteGraph';
export * from './siteLinkActions';

/* Pure site transforms (tested) + thin store wrappers used by the site components. */

/**
 * The group's own limit axis behind a site-axis field. Limits pack the group before it is turned, so on a
 * group turned a quarter (rotation 1 or 3) its X limit runs along the site's Z and the other way round.
 */
export function groupLimitAxis(axis: keyof PlanLimits, rotation: Rotation): keyof PlanLimits {
  if (axis === 'y' || rotation % 2 === 0) return axis;
  return axis === 'x' ? 'z' : 'x';
}

/** A new group of `multiblockId` at `origin` (default: east of every group). */
export function withGroupAdded(s: SiteState, multiblockId: string, origin?: [number, number]): SiteState {
  const def = getSiteDef(multiblockId);
  if (!def || s.groups.length >= MAX_GROUPS) return s;
  const g: SiteGroup = {
    id: nextId(
      'g',
      s.groups.map((x) => x.id),
    ),
    multiblockId,
    count: 1,
    limits: { x: null, y: 1, z: null },
    enabledHatches: def.defaultHatches.filter((k) => !IO_KINDS.includes(k)),
    origin: origin ?? [3, 3],
    rotation: 0,
  };
  return { ...s, groups: [...s.groups, g] };
}

/** The current single-machine plan as a new site group. */
export function withPlanAdded(s: SiteState, p: PlanState, origin?: [number, number]): SiteState {
  const added = withGroupAdded(s, p.multiblockId, origin);
  if (added === s) return s;
  const g = added.groups[added.groups.length - 1];
  const next: SiteGroup = {
    ...g,
    count: p.count,
    limits: { ...p.limits },
    enabledHatches: p.enabledHatches.filter((k) => !IO_KINDS.includes(k)),
  };
  // Limits set in the machine view are the user's: keep them.
  if (Object.values(p.limits).some((v) => v !== null && v !== undefined)) next.limitsLocked = true;
  if (p.size !== undefined) next.size = p.size;
  return { ...added, groups: [...added.groups.slice(0, -1), next] };
}

export function withGroupRemoved(s: SiteState, id: string): SiteState {
  if (!s.groups.some((g) => g.id === id)) return s;
  return disconnect(
    { ...s, groups: s.groups.filter((g) => g.id !== id) },
    (e) => 'group' in e && e.group === id,
  );
}

export interface GroupPatch {
  multiblockId?: string;
  count?: number;
  size?: number;
  /** Editing the limits by hand also locks them (see `SiteGroup.limitsLocked`) unless `limitsLocked` says otherwise. */
  limits?: PlanLimits;
  limitsLocked?: boolean;
  origin?: [number, number];
  /** Single-block machines: which machine they are (see `SiteGroup.machine`); null clears it. */
  machine?: string | null;
  /** Blocks above the ground; 0 puts the group back on it. */
  elevation?: number;
  rotation?: Rotation;
  label?: string | null;
  /** Hatch kinds the group places besides its link hatches (IO kinds are dropped: links decide those). */
  enabledHatches?: HatchKind[];
  /** Machine tier (see `SiteGroup.tier`); null clears it. */
  tier?: Tier | null;
  /** Tier of single hatches (template keys, see `groupKey`); null or an empty map clears them. */
  hatchTiers?: HatchTiers | null;
  /** Glass tier (see `SiteGroup.glassTier`); null clears it. */
  glassTier?: Tier | null;
  /** Heating coil, an id of `src/data/coils.ts` (see `SiteGroup.coil`); null clears it. */
  coil?: string | null;
  mirror?: boolean;
  /** Wall sharing preference; `auto` clears it. */
  wallshare?: WallshareMode;
  /** Share maintenance / energy hatches between units (see `SiteGroup.shareMaintenance`); false clears it. */
  shareMaintenance?: boolean;
  shareEnergy?: boolean;
  /** Merge fluid inputs into Quadruple Input Hatches (see `SiteGroup.quadFluid`); true clears it. */
  quadFluid?: boolean;
  /** Where each resource's hatch goes; null or an empty map clears every choice. */
  assign?: Record<string, HatchAssign> | null;
  /** Transformers: direction and low-side amperage (4 clears it). */
  step?: TransformerStep;
  amps?: TransformerAmps;
}

/** A group that is not a transformer has no direction or amperage. */
function dropTransformerSettings(g: SiteGroup): void {
  if (isTransformer(g)) return;
  delete g.step;
  delete g.amps;
}

export function withGroupPatched(s: SiteState, id: string, patch: GroupPatch): SiteState {
  let changed = false;
  const groups = s.groups.map((g) => {
    if (g.id !== id) return g;
    const next: SiteGroup = { ...g };
    if (patch.multiblockId !== undefined && patch.multiblockId !== g.multiblockId) {
      const def = getSiteDef(patch.multiblockId);
      if (def) {
        next.multiblockId = patch.multiblockId;
        next.enabledHatches = def.defaultHatches.filter((k) => !IO_KINDS.includes(k));
        delete next.size;
        delete next.label;
        delete next.machine;
        delete next.glassTier;
        delete next.coil;
        // The sharing options are hidden on a machine that cannot share walls, so they could not be cleared.
        if (!def.wallshare) {
          delete next.shareMaintenance;
          delete next.shareEnergy;
        }
        // Likewise the quadruple-hatch option on a machine without fluid inputs.
        if (!hatchKindsOf(def).includes('fluidIn')) delete next.quadFluid;
        // Tier, hatch tiers and assignments stay, whether or not the new machine takes them: the panel shows
        // what no longer fits. Only a transformer's settings go with the transformer.
        dropTransformerSettings(next);
      }
    }
    if (patch.count !== undefined) next.count = clampCount(patch.count);
    if (patch.size !== undefined) {
      const def = getSiteDef(next.multiblockId);
      const size = def ? effectiveSize(def, patch.size) : undefined;
      if (size !== undefined) next.size = size;
    }
    if (patch.limits) {
      next.limits = { ...patch.limits };
      next.limitsLocked = true;
    }
    if (patch.limitsLocked === false) delete next.limitsLocked;
    else if (patch.limitsLocked) next.limitsLocked = true;
    if (patch.origin)
      next.origin = [
        clampInt(patch.origin[0], -SITE_MAX_SIZE, 2 * SITE_MAX_SIZE),
        clampInt(patch.origin[1], -SITE_MAX_SIZE, 2 * SITE_MAX_SIZE),
      ];
    if (patch.machine === null) delete next.machine;
    else if (patch.machine !== undefined && getSingleMachine(patch.machine)) {
      const def = getSiteDef(next.multiblockId);
      if (def && isSingleBlock(def)) next.machine = patch.machine;
    }
    if (patch.machine !== undefined) {
      // Another machine type keeps the tier (shown as not allowed if it does not exist); only a transformer
      // has a direction and amperage.
      dropTransformerSettings(next);
    }
    if (patch.tier === null) delete next.tier;
    else if (patch.tier !== undefined) next.tier = patch.tier;
    if (patch.glassTier === null) delete next.glassTier;
    else if (patch.glassTier !== undefined) next.glassTier = patch.glassTier;
    if (patch.coil === null) delete next.coil;
    else if (patch.coil !== undefined && coilById(patch.coil)) next.coil = patch.coil;
    if (patch.hatchTiers !== undefined) {
      if (patch.hatchTiers && Object.keys(patch.hatchTiers).length) next.hatchTiers = { ...patch.hatchTiers };
      else delete next.hatchTiers;
    }
    // Mirror, wall sharing, shared hatches and quadruple input hatches reshape the build, which moves the hatch tier keys (as in the
    // machine view): they drop the tiers unless the patch sets new ones.
    let reshaped = false;
    if (patch.mirror !== undefined && !!patch.mirror !== !!g.mirror) reshaped = true;
    if (patch.mirror === false) delete next.mirror;
    else if (patch.mirror) next.mirror = true;
    if (patch.wallshare !== undefined && patch.wallshare !== (g.wallshare ?? 'auto')) reshaped = true;
    if (patch.wallshare === 'auto') delete next.wallshare;
    else if (patch.wallshare) next.wallshare = patch.wallshare;
    if (patch.shareMaintenance !== undefined && !!patch.shareMaintenance !== !!g.shareMaintenance)
      reshaped = true;
    if (patch.shareMaintenance === false) delete next.shareMaintenance;
    else if (patch.shareMaintenance) next.shareMaintenance = true;
    if (patch.shareEnergy !== undefined && !!patch.shareEnergy !== !!g.shareEnergy) reshaped = true;
    if (patch.shareEnergy === false) delete next.shareEnergy;
    else if (patch.shareEnergy) next.shareEnergy = true;
    if (patch.quadFluid !== undefined && patch.quadFluid !== (g.quadFluid ?? true)) reshaped = true;
    if (patch.quadFluid === false) next.quadFluid = false;
    else if (patch.quadFluid) delete next.quadFluid;
    if (reshaped && patch.hatchTiers === undefined) delete next.hatchTiers;
    if (patch.assign !== undefined) {
      const kept = Object.entries(patch.assign ?? {}).filter(
        ([, a]) => a.unit !== undefined || (a.zone !== undefined && a.zone !== ''),
      );
      if (kept.length) next.assign = Object.fromEntries(kept);
      else delete next.assign;
    }
    if (patch.step === 'down') delete next.step;
    else if (patch.step) next.step = patch.step;
    if (patch.amps === 4) delete next.amps;
    else if (patch.amps) next.amps = patch.amps;
    if (patch.elevation !== undefined) {
      const e = clampInt(patch.elevation, 0, SITE_MAX_ELEVATION);
      if (e > 0) next.elevation = e;
      else delete next.elevation;
    }
    if (patch.enabledHatches)
      next.enabledHatches = [...new Set(patch.enabledHatches)].filter((k) => !IO_KINDS.includes(k));
    if (patch.rotation !== undefined) next.rotation = (((patch.rotation % 4) + 4) % 4) as Rotation;
    if (patch.label === null || patch.label === '') delete next.label;
    else if (patch.label !== undefined) next.label = patch.label.slice(0, 120);
    changed = JSON.stringify(next) !== JSON.stringify(g);
    return next;
  });
  return changed ? { ...s, groups } : s;
}

export function withGroupMoved(s: SiteState, id: string, dx: number, dz: number): SiteState {
  const g = s.groups.find((x) => x.id === id);
  return g ? withGroupPatched(s, id, { origin: [g.origin[0] + dx, g.origin[1] + dz] }) : s;
}

/** A quarter turn: `dir` 1 clockwise seen from above, -1 counter-clockwise. */
export function withGroupRotated(s: SiteState, id: string, dir: 1 | -1 = 1): SiteState {
  const g = s.groups.find((x) => x.id === id);
  return g ? withGroupPatched(s, id, { rotation: ((g.rotation + dir + 4) % 4) as Rotation }) : s;
}

/** A copy of group `id` (machine, count, size, limits, hatches, turn and label) at `origin`; no links. */
export function withGroupDuplicated(s: SiteState, id: string, origin: [number, number]): SiteState {
  const g = s.groups.find((x) => x.id === id);
  if (!g) return s;
  const added = withGroupAdded(s, g.multiblockId, origin);
  if (added === s) return s;
  const { id: copyId, origin: copyOrigin } = added.groups[added.groups.length - 1];
  const copy: SiteGroup = {
    ...g,
    id: copyId,
    origin: copyOrigin,
    limits: { ...g.limits },
    enabledHatches: [...g.enabledHatches],
  };
  delete copy.source;
  return { ...added, groups: [...added.groups.slice(0, -1), copy] };
}

export function withSiteSize(s: SiteState, w: number, d: number): SiteState {
  const size: [number, number] = [
    clampInt(w, SITE_MIN_SIZE, SITE_MAX_SIZE),
    clampInt(d, SITE_MIN_SIZE, SITE_MAX_SIZE),
  ];
  if (size[0] === s.size[0] && size[1] === s.size[1]) return s;
  // Explicit port positions outside the new size fall back to automatic placement.
  const ports = s.ports.map((p) => {
    if (!p.pos || (p.pos[0] < size[0] && p.pos[1] < size[1])) return p;
    const q = { ...p };
    delete q.pos;
    return q;
  });
  return { ...s, size, ports };
}

/**
 * The site grown (never shrunk) so the ground box `min`..`max` (x, z; max exclusive) fits with `margin`
 * free blocks around it, up to SITE_MAX_SIZE. Past the west or north edge the site grows that way: every
 * group moves east / south by the growth, and fixed ports stay on their edge.
 */
export function withGrownToFit(
  s: SiteState,
  min: [number, number],
  max: [number, number],
  margin: number,
): SiteState {
  const [w, d] = s.size;
  // Only a box that actually leaves the site makes it grow.
  if (min[0] >= 0 && min[1] >= 0 && max[0] <= w && max[1] <= d) return s;
  const shift = [0, 1].map((i) => (min[i] < 0 ? Math.min(SITE_MAX_SIZE - s.size[i], margin - min[i]) : 0));
  const size = [0, 1].map((i) =>
    Math.min(
      SITE_MAX_SIZE,
      Math.max(SITE_MIN_SIZE, s.size[i] + shift[i], max[i] > s.size[i] ? max[i] + shift[i] + margin : 0),
    ),
  ) as [number, number];
  if (shift[0] === 0 && shift[1] === 0 && size[0] === w && size[1] === d) return s;
  const groups =
    shift[0] || shift[1]
      ? s.groups.map((g) => ({
          ...g,
          origin: [g.origin[0] + shift[0], g.origin[1] + shift[1]] as [number, number],
        }))
      : s.groups;
  const ports = s.ports.map((p) => {
    if (!p.pos) return p;
    // Keep a fixed port on its edge: west / north stay at 0, east / south follow the new edge.
    const along = (i: 0 | 1, v: number) =>
      v === 0 ? 0 : v === s.size[i] - 1 ? size[i] - 1 : Math.min(size[i] - 1, v + shift[i]);
    return { ...p, pos: [along(0, p.pos[0]), along(1, p.pos[1])] as [number, number] };
  });
  return { ...s, size, groups, ports };
}

export function withCorridor(s: SiteState, n: number): SiteState {
  const corridor = clampInt(n, 0, MAX_CORRIDOR);
  return corridor === s.corridor ? s : { ...s, corridor };
}

/** The routing of the template (style and depth); undefined goes back to the old, browser-wide behaviour. */
export function withRouting(s: SiteState, routing: SiteRouting | undefined): SiteState {
  if (JSON.stringify(s.routing) === JSON.stringify(routing)) return s;
  const next = { ...s };
  if (routing) next.routing = { style: routing.style, depth: routing.depth };
  else delete next.routing;
  return next;
}

/** The floor of the template: one of `FLOOR_BLOCKS`, or undefined for none. */
export function withFloor(s: SiteState, floor: string | undefined): SiteState {
  const id = isFloorBlock(floor) ? floor : undefined;
  if (s.floor === id) return s;
  const next = { ...s };
  if (id) next.floor = id;
  else delete next.floor;
  return next;
}

export function withName(s: SiteState, name: string): SiteState {
  const n = name.trim().slice(0, 120);
  const next = { ...s };
  if (n) next.name = n;
  else delete next.name;
  return next;
}

// Store wrappers

const clearSelection = () => {
  siteGroup.set(null);
  sitePort.set(null);
  siteLink.set(null);
  siteLinkDraft.set(false);
  siteNet.set(null);
  isolate.set(null);
};

export function replaceSite(next: SiteState): void {
  clearSelection();
  forgetPipes();
  site.set(next);
}

export function resetSite(): void {
  const s = emptySite();
  replaceSite(s);
}

export const updateSite = (fn: (s: SiteState) => SiteState) => site.update(fn);
