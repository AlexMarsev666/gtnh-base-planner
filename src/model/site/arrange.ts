import type { Rotation } from '../core/types';
import { AbortedError, throttledProgress, throwIfAborted } from './progress';
import { coversFootprint, turnedReach, type Terminals } from './terminals';
import type { SiteGroup, SiteState } from './types';
import { flowColumns } from './flowColumns';

export { AbortedError };

/**
 * Auto-arrange: place groups on the site in flow order, west to east.
 *
 * 1. Group graph from the links (group → group). Back edges of cycles (recycling loops) are ignored.
 * 2. Layers by longest path: a group sits one column east of everything that feeds it.
 * 3. Within a column, groups are ordered by the barycenter of their neighbours (a few sweeps both ways),
 *    which keeps crossings down.
 * 4. Columns share row bands sized by their tallest footprint, with `corridor` free blocks between rows and around the
 *    edges; the west and east edges keep one more block for the boundary ports. A column that is too deep
 *    for the site is split into several columns. Groups of a column share their west edge and all columns
 *    share their north edge (the chain as a whole is centred), so the result reads as straight rows and
 *    columns; the pipes may be longer than they could be (Optimize shortens them).
 *
 * 5. With `floors`, a chain that is wider than the site does not widen it: the columns that no longer fit
 *    start a new floor, raised above the one below by its tallest group and a clearance for pipes. Floors
 *    run back and forth (the second one west, the third east again, ...), so the end of one floor lies next
 *    to the start of the next.
 *
 * 6. Each group is turned so that its hatches can face the way the flow goes: those that take resources in
 *    reach towards the west (the east on the floors that run back), those that give them out towards the other
 *    side, as far as the cells a hatch of that kind may take allow. That is a choice between the two turns the
 *    footprint allows, and needs `ends`.
 *
 * `sizeOf` gives a group's local footprint [x, z] (before rotation). Pure and deterministic, and idempotent:
 * arranging an arranged site gives the same site (rotations are chosen from the footprints and the groups'
 * hatches alone, never from the current rotations).
 */

export interface ArrangeResult {
  groups: SiteGroup[];
  /** Whether every group fits on the site. */
  fits: boolean;
  /** Smallest [width, depth] this arrangement needs. */
  needed: [number, number];
  /** Floors used (1 unless `floors` was asked for and the chain was too wide). */
  floors: number;
}

export interface ArrangeOptions {
  /** Build on several floors instead of widening the site; gives each group's height (blocks). */
  floors?: { heightOf: (id: string) => number };
  /** Where each group's links attach, by group id (see `localTerminals`). Groups without it are not turned to face. */
  ends?: (id: string) => Terminals | undefined;
  /** Called with (steps done, steps in all) as the arrangement proceeds (at most ~20 times a second). */
  onProgress?: (done: number, total: number) => void;
  /** Aborting throws `AbortedError`. */
  signal?: AbortSignal;
  /** Clock for the progress throttle. Default `performance.now`. */
  now?: () => number;
}

/** Stages reported by `arrangeSite`: cycles, layers, four sweeps, placement. */
const STEPS = 7;

/** Free blocks between one floor's tallest group and the next floor, for pipes to pass. */
export const FLOOR_CLEARANCE = 3;

export function arrangeSite(
  site: SiteState,
  sizeOf: (id: string) => [number, number] | undefined,
  opts: ArrangeOptions = {},
): ArrangeResult {
  const report = throttledProgress(opts.onProgress, opts.now ?? (() => performance.now()));
  let steps = 0;
  const step = () => {
    throwIfAborted(opts.signal);
    report?.(++steps, STEPS);
  };
  throwIfAborted(opts.signal);
  const { ids, index, cols } = flowColumns(site, step);

  const [w, d] = site.size;
  const gap = site.corridor;
  // One block for the boundary ports, then the corridor.
  const side = Math.max(1, gap);
  const edge = 1 + side;
  const depth = Math.max(1, d - 2 * side);
  const foot = (v: number, r: Rotation): [number, number] => {
    const s = sizeOf(ids[v]) ?? [3, 3];
    return r % 2 === 0 ? s : [s[1], s[0]];
  };

  /**
   * Resources each group takes in and gives out: links to a boundary port count too, the ports being on the
   * west (in) and east (out) edges.
   */
  const takes = ids.map(() => new Set<string>());
  const gives = ids.map(() => new Set<string>());
  for (const l of site.links) {
    const to = 'group' in l.to ? index.get(l.to.group) : undefined;
    const from = 'group' in l.from ? index.get(l.from.group) : undefined;
    if (to !== undefined) takes[to].add(l.resource);
    if (from !== undefined) gives[from].add(l.resource);
  }
  /**
   * The turn of group `v` for its footprint turn `r` (0 or 1): `r` or the half turn after it, whichever lets the
   * hatches that take resources in reach further west and those that give out further east (the other way
   * round when `back`), by the part of the group each may go on. Ties, and groups whose hatches may go
   * anywhere or are unknown, keep `r`.
   */
  const facing = (v: number, r: Rotation, back: boolean): Rotation => {
    const ends = opts.ends?.(ids[v]);
    const size = sizeOf(ids[v]) ?? [3, 3];
    if (!ends) return r;
    const lean = (t: Rotation) => {
      let sum = 0;
      for (const [set, west] of [
        [takes[v], !back],
        [gives[v], back],
      ] as const)
        for (const k of set) {
          const box = ends[k];
          if (!box || coversFootprint(box, size)) continue;
          const [x0, x1] = turnedReach(box, size, t);
          // Reaching west is a low west edge; reaching east, a high east edge.
          sum += west ? x0 : -x1;
        }
      return sum;
    };
    const half = ((r + 2) % 4) as Rotation;
    return lean(half) < lean(r) - 1e-9 ? half : r;
  };

  /**
   * Rotations for a column: all narrow (min x), or all short (min z); the first that fits. Square footprints
   * stay unrotated (`facing` may still turn them half way). The groups' current rotations play no part, which
   * keeps the arrangement idempotent.
   */
  const chooseRotations = (c: number[]): Rotation[] => {
    const options: Rotation[][] = [
      c.map((v) => (foot(v, 0)[0] <= foot(v, 1)[0] ? 0 : 1) as Rotation),
      c.map((v) => (foot(v, 0)[1] <= foot(v, 1)[1] ? 0 : 1) as Rotation),
    ];
    const total = (rs: Rotation[]) => c.reduce((s, v, i) => s + foot(v, rs[i])[1], 0) + gap * (c.length - 1);
    return options.find((rs) => total(rs) <= depth) ?? options[1];
  };

  const out = site.groups.map((g) => {
    const copy = { ...g };
    // A new arrangement starts on the ground.
    delete copy.elevation;
    return copy;
  });
  // Every flow column uses the same row bands. Independent centring would stagger groups
  // of different depths and close the straight corridors between neighbouring columns.
  const entries = cols.map((c) => {
    const rots = chooseRotations(c);
    return c.map((v, i) => ({ v, r: rots[i] }));
  });
  const rowHeights: number[] = [];
  for (const c of entries)
    c.forEach((e, row) => (rowHeights[row] = Math.max(rowHeights[row] ?? 0, foot(e.v, e.r)[1])));
  const bands: { start: number; end: number; height: number }[] = [];
  rowHeights.forEach((height, row) => {
    const last = bands[bands.length - 1];
    if (!last || last.height + gap + height > depth) bands.push({ start: row, end: row + 1, height });
    else {
      last.end = row + 1;
      last.height += gap + height;
    }
  });
  const zStart = Math.max(Math.max(1, gap), Math.floor((d - Math.max(0, ...bands.map((b) => b.height))) / 2));
  let x = edge;
  /** Where each group stands on its floor, for the floors' mirroring and heights. */
  const onFloor = new Map<number, { floor: number; x: number; fx: number }>();
  let floor = 0;
  let maxZ = 0;
  for (const column of entries) {
    for (const band of bands) {
      const sub = column.slice(band.start, band.end);
      if (!sub.length) continue;
      const width = Math.max(...sub.map((e) => foot(e.v, e.r)[0]));
      // Too wide for what is left of this floor: the next floor starts over from the west edge.
      if (opts.floors && x > edge && x + width + edge > w) {
        floor++;
        x = edge;
      }
      let z = zStart;
      for (const [row, e] of sub.entries()) {
        const [fx, fz] = foot(e.v, e.r);
        out[e.v].rotation = facing(e.v, e.r, floor % 2 === 1);
        // Groups of a column share their west edge.
        out[e.v].origin = [x, z];
        onFloor.set(e.v, { floor, x, fx });
        maxZ = Math.max(maxZ, z + fz);
        z += rowHeights[band.start + row] + gap;
      }
      x += width + gap;
    }
  }
  step();
  let reach = 0;
  for (const p of onFloor.values()) reach = Math.max(reach, p.x + p.fx);
  const neededW = cols.length ? (opts.floors && floor > 0 ? reach + edge : x - gap + edge) : 0;
  const neededD = cols.length ? maxZ + Math.max(1, gap) : 0;
  if (opts.floors && floor > 0) {
    const { heightOf } = opts.floors;
    // Every second floor runs the other way: its x mirrored within the width of the widest floor.
    const span = reach - edge;
    const tops = new Map<number, number>();
    for (const [v, p] of onFloor) {
      tops.set(p.floor, Math.max(tops.get(p.floor) ?? 0, heightOf(ids[v])));
      if (p.floor % 2 === 1) out[v].origin = [2 * edge + span - p.x - p.fx, out[v].origin[1]];
    }
    const base: number[] = [0];
    for (let f = 1; f <= floor; f++) base[f] = base[f - 1] + (tops.get(f - 1) ?? 0) + FLOOR_CLEARANCE;
    for (const [v, p] of onFloor) if (base[p.floor] > 0) out[v].elevation = base[p.floor];
  }
  // Centre the chain along X when there is room, so the pipes to both edges' ports stay short.
  const shift = Math.max(0, Math.floor((w - neededW) / 2));
  if (shift > 0) for (const g of out) g.origin = [g.origin[0] + shift, g.origin[1]];
  if (site.groups.some((g) => g.lock)) {
    // Reserve fixed volumes first, then try the flow position and edges of occupied volumes.
    const boxes: { x: number; z: number; y: number; right: number; end: number; top: number }[] = [];
    const box = (i: number, g: SiteGroup) => {
      const [x, z] = g.origin,
        [a, b] = foot(i, g.rotation),
        y = g.elevation ?? 0;
      return {
        x,
        z,
        y,
        right: x + a,
        end: z + b,
        top: y + (g.lock?.size[1] ?? opts.floors?.heightOf(g.id) ?? Infinity),
      };
    };
    const fail = () => ({
      groups: site.groups,
      fits: false,
      needed: [Math.max(neededW, w + 1), Math.max(neededD, d)] as [number, number],
      floors: floor + 1,
    });
    for (const [i, g] of site.groups.entries())
      if (g.lock) {
        out[i] = g;
        const b = box(i, g);
        if (b.x < 0 || b.z < 0 || b.right > w || b.end > d) return fail();
        boxes.push(b);
      }
    for (const [i, g] of out.entries()) {
      if (g.lock) continue;
      throwIfAborted(opts.signal);
      let found = false;
      search: for (const rotation of [g.rotation, ((g.rotation + 1) % 4) as Rotation]) {
        const [a, b] = foot(i, rotation);
        const xs = new Set([g.origin[0], edge, ...boxes.flatMap((p) => [p.right + gap, p.x - a - gap])]);
        const zs = new Set([g.origin[1], side, ...boxes.flatMap((p) => [p.end + gap, p.z - b - gap])]);
        for (const x of xs)
          for (const z of zs) {
            if (x < edge || z < side || x + a > w - edge || z + b > d - side) continue;
            const candidate = { ...g, origin: [x, z] as [number, number], rotation };
            const v = box(i, candidate);
            if (
              boxes.some(
                (p) =>
                  v.y < p.top &&
                  v.top > p.y &&
                  x < p.right + gap &&
                  x + a + gap > p.x &&
                  z < p.end + gap &&
                  z + b + gap > p.z,
              )
            )
              continue;
            out[i] = candidate;
            boxes.push(v);
            found = true;
            break search;
          }
      }
      if (!found) return fail();
    }
    return {
      groups: out,
      fits: true,
      needed: [Math.max(...boxes.map((p) => p.right)), Math.max(...boxes.map((p) => p.end))],
      floors: floor + 1,
    };
  }
  return { groups: out, fits: neededW <= w && neededD <= d, needed: [neededW, neededD], floors: floor + 1 };
}

/**
 * The site size to grow to when the groups do not fit: at least the current size, at most `max` per side,
 * as square as possible (a deeper site splits the columns, which makes it narrower), then the smallest.
 * The depth also leaves room for the boundary ports along the west and east edges (one free block between
 * neighbours). When nothing fits, the result is the one that leaves the least outside.
 */
export function grownSize(
  site: SiteState,
  sizeOf: (id: string) => [number, number] | undefined,
  max: number,
): [number, number] {
  const [w0, d0] = site.size;
  const perEdge = (dir: 'in' | 'out') => site.ports.filter((p) => p.dir === dir && !p.pos).length;
  const portDepth = Math.min(max, 2 * Math.max(perEdge('in'), perEdge('out')) + 1);
  let best: [number, number] = [Math.max(w0, max), Math.max(d0, max)];
  let bestScore = [Infinity, Infinity, Infinity];
  for (let d = Math.max(d0, portDepth); d <= Math.max(d0, max); d++) {
    const { needed } = arrangeSite({ ...site, size: [max, d] }, sizeOf);
    const size: [number, number] = [Math.max(w0, needed[0]), Math.max(d, needed[1])];
    const over = Math.max(0, size[0] - max) + Math.max(0, size[1] - max);
    const score = [over, Math.max(size[0], size[1]), size[0] * size[1]];
    const better = score.findIndex((v, i) => v !== bestScore[i]);
    if (better >= 0 && score[better] < bestScore[better]) {
      best = [Math.min(max, size[0]), Math.min(max, size[1])];
      bestScore = score;
    }
  }
  return best;
}
