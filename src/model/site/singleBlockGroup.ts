import type { Dir, Rotation, Vec3 } from '../core/types';
import type { HatchKind, MultiblockDef, PlanLimits, Unit } from '../multiblock/types';
import type { WallStats } from '../plan/types';
import type { SiteHatch, Demand, GroupBuild, GroupOptions } from './group';
import type { GroupProblem } from './requests';

/** Blocks from one layer of single-block machines to the next: the machine and two free blocks for pipes. */
export const SINGLE_LAYER_PITCH = 3;

/**
 * GT single-block machines: a grid with one free block between them, so each keeps open faces for IO.
 * `limits.x` caps the machines per row and `limits.y` stacks the grid in layers, each holding an equal share.
 */
function singleBlockLayout(count: number, limits: PlanLimits): Unit[] {
  const layers = Math.max(1, Math.min(limits.y ?? 1, count));
  const perLayer = Math.ceil(count / layers);
  const perRow = Math.max(1, Math.min(limits.x ?? Math.ceil(Math.sqrt(perLayer)), perLayer));
  return Array.from({ length: count }, (_, i) => {
    const layer = Math.floor(i / perLayer);
    const at = i % perLayer;
    return {
      id: i,
      origin: [(at % perRow) * 2, layer * SINGLE_LAYER_PITCH, Math.floor(at / perRow) * 3] as Vec3,
      rotation: 0 as Rotation,
    };
  });
}

/**
 * Limits that fit `count` single-block machines into `room` blocks along X and Z (either way round): the
 * fewest layers that do, else the most `maxLayers` allows with the squarest grid. The grid takes 2 blocks
 * per machine along a row and 3 per row.
 */
export function singleBlockLimits(count: number, room: [number, number], maxLayers: number): PlanLimits {
  let best: PlanLimits = { x: null, y: null, z: null };
  let bestSpan = Infinity;
  for (let layers = 1; layers <= maxLayers; layers++) {
    const perLayer = Math.ceil(count / layers);
    for (let perRow = 1; perRow <= perLayer; perRow++) {
      const span: [number, number] = [2 * perRow - 1, 3 * Math.ceil(perLayer / perRow) - 2];
      if ((span[0] <= room[0] && span[1] <= room[1]) || (span[1] <= room[0] && span[0] <= room[1]))
        return { x: perRow, y: layers, z: null };
      // Nothing fits yet: remember the squarest grid of the tallest stack.
      if (layers === maxLayers && Math.max(...span) < bestSpan) {
        bestSpan = Math.max(...span);
        best = { x: perRow, y: layers, z: null };
      }
    }
  }
  return best;
}

/** Faces a single-block machine offers for IO, in order (its front, north, stays free for the player). */
function faceOrder(column: number, width: number): Dir[] {
  if (width === 1) return ['south', 'east', 'west', 'up', 'down'];
  // Prefer exposed sides. Leave any unaligned gap until last.
  const sides: Dir[] = ['south', 'up', 'down'];
  if (column === 0) sides.unshift('west');
  else sides.push('west');
  if (column === width - 1) sides.unshift('east');
  else sides.push('east');
  return sides;
}

/**
 * The face each flow of every unit asks for first, in unit-local frames. Along a row, the east face of a
 * machine and the west face of its neighbour get the same flow, so the one cell between them can serve both
 * terminals: a single-block machine has five free faces but a row shares one cell per gap, and without this
 * a full row of five-flow machines (an electrolyzer) has more terminals than neighbouring cells.
 */
function singleBlockHatches(
  units: readonly Unit[],
  flows: readonly (readonly [HatchKind, string])[],
  assign: GroupOptions['assign'],
): SiteHatch[] {
  const hatches: SiteHatch[] = [];
  // singleBlockLayout emits each row consecutively, from west to east.
  for (let start = 0; start < units.length;) {
    const [, y, z] = units[start].origin;
    let end = start + 1;
    while (end < units.length && units[end].origin[1] === y && units[end].origin[2] === z) end++;
    const row = units.slice(start, end);
    start = end;
    const present = row.map((u) =>
      flows.flatMap(([, resource], i) => {
        const only = assign?.[resource]?.unit;
        return typeof only === 'number' && only !== u.id ? [] : [i];
      }),
    );
    // Each gap shares the lowest flow both neighbours have, never the flow of the gap before it: the machine
    // between two gaps needs different flows on its west and east faces.
    const gap: number[] = Array(row.length - 1).fill(-1);
    for (let j = 0; j < gap.length; j++) {
      const left = new Set(present[j]);
      const common = present[j + 1].find((fi) => left.has(fi) && fi !== gap[j - 1]);
      if (common !== undefined) gap[j] = common;
    }
    row.forEach((u, c) => {
      const west = gap[c - 1] ?? -1;
      const east = gap[c] ?? -1;
      const free = faceOrder(c, row.length).filter(
        (side) => !(side === 'west' && west >= 0) && !(side === 'east' && east >= 0),
      );
      let next = 0;
      for (const i of present[c]) {
        const [kind, resource] = flows[i];
        // Extra flows share the last available face.
        const face = i === west ? 'west' : i === east ? 'east' : free[Math.min(next++, free.length - 1)];
        hatches.push({ kind, resource, cell: u.origin, face, unitIds: [u.id] });
      }
    });
  }
  return hatches;
}

export function buildSingleBlocks(
  def: MultiblockDef,
  count: number,
  limits: PlanLimits,
  demand: Demand,
  assign: GroupOptions['assign'],
): GroupBuild {
  const units = singleBlockLayout(count, limits);
  const flows = Object.entries(demand).flatMap(([kind, list]) =>
    (list ?? []).map((r) => [kind as HatchKind, r] as const),
  );
  const hatches = singleBlockHatches(units, flows, assign);
  const problems: GroupProblem[] = [];
  const ids = new Set(units.map((u) => u.id));
  for (const [, resource] of flows) {
    const unit = assign?.[resource]?.unit;
    if (
      typeof unit === 'number' &&
      !ids.has(unit) &&
      !problems.some((p) => p.type === 'assignInactive' && p.resource === resource)
    )
      problems.push({ type: 'assignInactive', resource, unit });
  }
  const size: Vec3 = units.length
    ? [
        Math.max(...units.map((u) => u.origin[0])) + 1,
        Math.max(...units.map((u) => u.origin[1])) + 1,
        Math.max(...units.map((u) => u.origin[2])) + 1,
      ]
    : [0, 0, 0];
  const stats: WallStats = {
    totalBlocks: units.length,
    byBlock: { [def.controller.blockId]: units.length },
    controllers: units.length,
    hatches: 0,
    sharedWalls: [],
    conflicts: [],
    conflictCells: [],
    savedBlocks: 0,
  };
  return {
    def,
    units,
    hatches,
    size,
    pack: { units, requested: count, placed: units.length },
    loosened: false,
    unplaced: [],
    stats,
    missing: [],
    notes: [],
    problems,
  };
}
