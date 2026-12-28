import { localCells, rotateLocal, step } from '../geometry';
import type { Vec3 } from '../core/types';
import type { HatchKind, MultiblockDef } from '../multiblock/types';
import { FACE_ORDER } from './constants';

/** Per def: the rotated local offset of every structure cell, per rotation. */
const offsetCache = new WeakMap<MultiblockDef, Vec3[][]>();

export function rotatedOffsets(def: MultiblockDef): Vec3[][] {
  let out = offsetCache.get(def);
  if (!out) {
    const cells = localCells(def);
    out = ([0, 1, 2, 3] as const).map((r) => cells.map((c) => rotateLocal(def, c.local, r)));
    offsetCache.set(def, out);
  }
  return out;
}

/** Per def: the hatch kinds each legend char allows, as one shared set per char. */
const kindsCache = new WeakMap<MultiblockDef, Map<string, ReadonlySet<HatchKind>>>();

export function legendKinds(
  def: MultiblockDef,
  char: string,
  allowed: readonly HatchKind[],
): ReadonlySet<HatchKind> {
  let byChar = kindsCache.get(def);
  if (!byChar) kindsCache.set(def, (byChar = new Map()));
  let set = byChar.get(char);
  if (!set) byChar.set(char, (set = new Set(allowed)));
  return set;
}

/** Per def: see `groundOnlyKinds`. */
const groundOnlyCache = new WeakMap<MultiblockDef, ReadonlySet<HatchKind>>();

/**
 * The kinds the def requires (`requiredHatches` min) of which one unit alone has fewer hatch cells with a free
 * side than the minimum: the rest of the cells are walled in by the def itself but for the ground (an Advanced
 * Assembly Line's input buses, a Synchrotron's output hatches), and GT still takes a hatch there. Only these
 * kinds get fallback sites (`Site.fromBelow`); a def whose cells all have a free side never does, so a
 * crowded layout is loosened instead of facing its hatches into the ground.
 */
export function groundOnlyKinds(def: MultiblockDef): ReadonlySet<HatchKind> {
  let out = groundOnlyCache.get(def);
  if (out) return out;
  const cells = localCells(def);
  const own = new Set(cells.map((c) => c.local.join()));
  const lowest = Math.min(...cells.map((c) => c.local[1]));
  const free = new Map<HatchKind, number>();
  for (const c of cells) {
    if (c.role !== 'casing' || !c.hatches?.length) continue;
    const open = FACE_ORDER.some((dir) => {
      if (dir === 'down' && c.local[1] === lowest) return false;
      return !own.has(step(c.local, dir).join());
    });
    if (open) for (const k of c.hatches) free.set(k, (free.get(k) ?? 0) + 1);
  }
  out = new Set(
    (Object.keys(def.requiredHatches ?? {}) as HatchKind[]).filter(
      (k) => def.requiredHatches![k]!.min > (free.get(k) ?? 0),
    ),
  );
  groundOnlyCache.set(def, out);
  return out;
}
