import { DIRS, dirVec } from '../geometry';
import type { Vec3 } from '../core/types';
import type { RouterInput } from './router';

/**
 * Above this many cells nothing is routed (every net reports unconnected). The largest site, 256 × 256,
 * with 18 layers of room is about 1.2M cells; the search keeps 7 states per cell (~12 bytes each), so
 * about 100 MB at the limit.
 */
export const MAX_ROUTER_CELLS = 1_200_000;

export const FREE = 0;
export const SOLID = 1;
export const KEEP = 2;
/** `occ` of a pipe cell of net n. */
export const PIPE = 3;

export interface Grid {
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  occ: Uint16Array;
  /** Net index + 1 that owns the cell in front of a terminal's preferred face; 0 = nobody. */
  claim: Int32Array;
  /** Claimed cells that the nets of a shared hatch (see `RouteTerminal.share`) all use: the hatch, and those nets. */
  shared: Map<number, { hatch: string; nets: Set<number> }>;
  /** Free cells reachable from the open air (not sealed pockets). */
  open: Uint8Array;
  offsets: Int32Array;
}

export function makeGrid(box: RouterInput['box']): Grid | null {
  const ox = box.min[0] - 1;
  const oy = box.min[1] - 1;
  const oz = box.min[2] - 1;
  const dx = box.max[0] - box.min[0] + 2;
  const dy = box.max[1] - box.min[1] + 2;
  const dz = box.max[2] - box.min[2] + 2;
  if (dx < 3 || dy < 3 || dz < 3 || dx * dy * dz > MAX_ROUTER_CELLS) return null;
  const n = dx * dy * dz;
  const occ = new Uint16Array(n);
  for (let z = 0; z < dz; z++)
    for (let y = 0; y < dy; y++)
      for (let x = 0; x < dx; x++)
        if (x === 0 || y === 0 || z === 0 || x === dx - 1 || y === dy - 1 || z === dz - 1)
          occ[x + dx * (y + dy * z)] = SOLID;
  // Same order as `DIRS`: north, south, east, west, up, down.
  const offsets = Int32Array.from(
    DIRS.map((d) => {
      const v = dirVec(d);
      return v[0] + dx * (v[1] + dy * v[2]);
    }),
  );
  return {
    ox,
    oy,
    oz,
    dx,
    dy,
    dz,
    occ,
    claim: new Int32Array(n),
    shared: new Map(),
    open: new Uint8Array(n),
    offsets,
  };
}

export function inside(g: Grid, p: Vec3): boolean {
  const x = p[0] - g.ox;
  const y = p[1] - g.oy;
  const z = p[2] - g.oz;
  return x > 0 && y > 0 && z > 0 && x < g.dx - 1 && y < g.dy - 1 && z < g.dz - 1;
}

export function idx(g: Grid, p: Vec3): number {
  return p[0] - g.ox + g.dx * (p[1] - g.oy + g.dy * (p[2] - g.oz));
}

export function pos(g: Grid, i: number): Vec3 {
  const x = i % g.dx;
  const r = (i - x) / g.dx;
  const y = r % g.dy;
  return [x + g.ox, y + g.oy, (r - y) / g.dy + g.oz];
}

/** Flood fill of free cells from every free cell next to the box border (the open air around the site). */
export function markOpen(g: Grid): void {
  const { occ, open, offsets, dx, dy, dz } = g;
  const queue = new Int32Array(occ.length);
  let tail = 0;
  const seed = (i: number): void => {
    if (occ[i] === FREE && !open[i]) {
      open[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let z = 1; z < dz - 1; z++)
    for (let y = 1; y < dy - 1; y++)
      for (let x = 1; x < dx - 1; x++)
        if (x === 1 || z === 1 || x === dx - 2 || z === dz - 2 || y === dy - 2) seed(x + dx * (y + dy * z));
  for (let head = 0; head < tail; head++) {
    const c = queue[head];
    for (let d = 0; d < 6; d++) seed(c + offsets[d]);
  }
}

/** Whether `c` is in front of a hatch the net ends at together with other nets: they all may hold it. */
export function sharedWith(g: Grid, c: number, net: number): boolean {
  return g.shared.get(c)?.nets.has(net) === true;
}

/**
 * Whether a terminal may attach at cell `c` right now: open to the air, not claimed by another net, and
 * free or already this net's pipe (with `soft`, another net's pipe too).
 */
export function usable(g: Grid, net: number, c: number, soft = false): boolean {
  if (c < 0) return false;
  const o = g.occ[c];
  const cl = g.claim[c];
  const shared = sharedWith(g, c, net);
  return (
    g.open[c] === 1 &&
    (o === FREE || o === PIPE + net || (soft && o >= PIPE) || (o >= PIPE && shared)) &&
    (cl === 0 || cl === net + 1 || shared)
  );
}
