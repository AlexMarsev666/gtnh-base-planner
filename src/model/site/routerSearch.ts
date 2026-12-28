import type { RouterInput } from './router';
import { FREE, PIPE, sharedWith, type Grid } from './routerGrid';

const STATES = 7;
const NO_DIR = 6;
/** Price of crossing another net's pipe in the diagnostic search of a rip-up round. */
const SOFT_PENALTY = 12;
/** Extra cost of a pipe block in the trench (see `RouterInput.trenchBelow`). */
export const TRENCH_COST = 1;
/** Neat style: extra cost of a surface block, except stubs at the terminals. */
export const SURFACE_PENALTY = 4;
/** Neat style: added to the bend cost. */
export const NEAT_TURN_EXTRA = 2;
/**
 * Neat style: added to the bend cost (instead of `NEAT_TURN_EXTRA`) where the run turns to or from the
 * vertical. Dropping to the trench and coming back up costs two such turns, so a trunk goes down only where
 * that saves more than it costs, and the stubs of a hatch are not left for a detour.
 */
export const NEAT_VERTICAL_TURN_EXTRA = 8;
/** Neat style: extra cost of a step into a free cell with no other net's pipe beside it on its level. */
export const NEAT_LONE_COST = 0.25;
/**
 * Neat style: weight of the A* estimate. The lone-run surcharge makes a step cost up to 1.125 times its
 * base (2) where no pipe is beside it, and an unweighted bound would let the search flood every equal-length
 * path (over 30 times slower on a big empty site). With this weight the estimate is no longer a strict lower
 * bound where a run goes beside other pipes (it may exceed the true cost by up to about 12%), so the path
 * found is at most that much dearer than the cheapest one. It still under-estimates wherever the surface,
 * history or bend costs apply, which is what keeps the search fast.
 */
export const NEAT_H_WEIGHT = 1.12;

/** Binary min-heap of (cost, state) pairs in typed arrays. */
class Heap {
  private cost = new Float64Array(1024);
  private state = new Int32Array(1024);
  size = 0;

  push(c: number, s: number): void {
    if (this.size === this.cost.length) {
      const nc = new Float64Array(this.size * 2);
      nc.set(this.cost);
      const ns = new Int32Array(this.size * 2);
      ns.set(this.state);
      this.cost = nc;
      this.state = ns;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      // Ties by state keep the search deterministic across engines.
      if (this.cost[p] < c || (this.cost[p] === c && this.state[p] <= s)) break;
      this.cost[i] = this.cost[p];
      this.state[i] = this.state[p];
      i = p;
    }
    this.cost[i] = c;
    this.state[i] = s;
  }

  /** Pops the cheapest entry; its cost is in `lastCost`. */
  pop(): number {
    const top = this.state[0];
    this.lastCost = this.cost[0];
    const n = --this.size;
    const c = this.cost[n];
    const s = this.state[n];
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= n) break;
      const r = l + 1;
      const m =
        r < n &&
        (this.cost[r] < this.cost[l] || (this.cost[r] === this.cost[l] && this.state[r] < this.state[l]))
          ? r
          : l;
      if (c < this.cost[m] || (c === this.cost[m] && s <= this.state[m])) break;
      this.cost[i] = this.cost[m];
      this.state[i] = this.state[m];
      i = m;
    }
    this.cost[i] = c;
    this.state[i] = s;
    return top;
  }

  lastCost = 0;

  clear(): void {
    this.size = 0;
  }
}

export interface Search {
  dist: Float32Array;
  parent: Int32Array;
  seen: Uint32Array;
  stamp: number;
  heap: Heap;
  turnCost: number;
  /** Neat style: cost of a turn to or from a vertical run (`turnCost` for horizontal turns). */
  verticalTurnCost: number;
  /** Neat style: runs beside other nets' pipes are cheaper. */
  neat: boolean;
  /** Neat style with an underground: least extra cost of a step into a cell that is not a stub. */
  extra: number;
  /** Grid y index of the floor layer (vertical passes only), or -1 without one. */
  floorLayer: number;
  /** Per cell, 1 on or above the ground (neat style with an underground). */
  surface: Uint8Array | null;
  /** Cells of the net being routed that are its stubs are marked with `stubId` in `stubMark`. */
  stubMark: Uint32Array;
  stubId: number;
  stubCount: number;
  /** `work` at which the net being routed gives up (`NET_WORK_CAP` past its start). */
  workLimit: number;
  /** Extra cost per cell learned from congestion in earlier rounds (negotiated routing). */
  hist: Float32Array;
  /** States taken off the heap so far: the measure of work for the rip-up budget. */
  work: number;
}

export function createSearch(g: Grid, input: RouterInput): Search {
  const neat = input.style === 'neat';
  const cells = g.occ.length;
  const turnCost = Math.max(0, input.turnCost ?? 2);
  const s: Search = {
    dist: new Float32Array(cells * STATES),
    parent: new Int32Array(cells * STATES),
    seen: new Uint32Array(cells * STATES),
    stamp: 0,
    heap: new Heap(),
    turnCost: turnCost + (neat ? NEAT_TURN_EXTRA : 0),
    verticalTurnCost: turnCost + NEAT_VERTICAL_TURN_EXTRA,
    neat,
    floorLayer: input.floorY === undefined ? -1 : input.floorY - g.oy,
    extra: neat && input.trenchBelow !== undefined ? Math.min(TRENCH_COST, SURFACE_PENALTY) : 0,
    surface: neat && input.trenchBelow !== undefined ? new Uint8Array(cells) : null,
    stubMark: new Uint32Array(cells),
    stubId: 0,
    stubCount: 0,
    workLimit: Infinity,
    hist: new Float32Array(cells),
    work: 0,
  };
  const trench = input.trenchBelow;
  if (trench !== undefined) {
    // The trench starts dearer, more so the deeper the level; congestion history adds to it like to any
    // other cell. Neat: surface cells are marked, and pay `SURFACE_PENALTY` unless they are stubs.
    for (let z = 0; z < g.dz; z++)
      for (let y = 0; y < g.dy; y++) {
        // Below a floor the first real level costs what level -1 does without one (so does the floor layer).
        const k =
          input.floorY !== undefined && y + g.oy <= input.floorY
            ? Math.max(1, trench - (y + g.oy) - 1)
            : trench - (y + g.oy);
        const base = g.dx * (z * g.dy + y);
        if (k > 0) s.hist.fill(TRENCH_COST * k, base, base + g.dx);
        else s.surface?.fill(1, base, base + g.dx);
      }
  }
  return s;
}

/** Above this many goals the A* estimate uses their bounding box instead of the nearest one. */
const EXACT_GOALS = 16;

/**
 * A lower bound on the cost from `cell` to the attach cell of any goal (terminal block) in `goals` (grid
 * coordinates, x y z per goal): Manhattan distance to the nearest one, less the step onto its block. With
 * many goals, the distance to their bounding box. Every step costs at least 1, so the bound is consistent.
 *
 * Neat style (`extra` > 0): a step into a cell that is not one of the net's `stubs` cells costs at least
 * 1 + `extra` (underground: 1 + level cost >= 1 + TRENCH_COST; surface: 1 + SURFACE_PENALTY; history,
 * bends and the lone-run surcharge only add). A path of p >= m - 1 steps enters at most `stubs` cells (every
 * stub cell of the net, not just the goal's),
 * so it costs at least p + extra * max(0, p - stubs), which grows with p, so the bound at p = m - 1 is
 * admissible (before `NEAT_H_WEIGHT`, which trades at most 12% optimality for speed). It is not
 * consistent (it can drop by 1 + extra for a cheap stub step); the search re-opens states reached more
 * cheaply, so it still finds the cheapest path.
 */
function estimate(
  g: Grid,
  goals: Int32Array,
  box: Int32Array,
  cell: number,
  extra: number,
  stubs: number,
): number {
  const x = cell % g.dx;
  const r = (cell - x) / g.dx;
  const y = r % g.dy;
  const z = (r - y) / g.dy;
  let best: number;
  if (goals.length > 3 * EXACT_GOALS) {
    best =
      Math.max(0, box[0] - x, x - box[3]) +
      Math.max(0, box[1] - y, y - box[4]) +
      Math.max(0, box[2] - z, z - box[5]);
  } else {
    best = Infinity;
    for (let i = 0; i < goals.length; i += 3) {
      const m = Math.abs(goals[i] - x) + Math.abs(goals[i + 1] - y) + Math.abs(goals[i + 2] - z);
      if (m < best) best = m;
    }
  }
  const p = best > 0 ? best - 1 : 0;
  return extra > 0 && p > stubs ? (p + extra * (p - stubs)) * NEAT_H_WEIGHT : p;
}

/**
 * Cheapest path from the tree (`inTree`) to a cell with `target[cell] > 0` (A*, guided towards `goals`:
 * the blocks of the terminals those cells belong to). With `soft`, other nets' pipes may be crossed at
 * `SOFT_PENALTY` each. Returns the path (tree cell first) or null.
 */
export function search(
  g: Grid,
  s: Search,
  net: number,
  tree: readonly number[],
  target: Uint8Array,
  goals: Int32Array,
  soft: boolean,
): number[] | null {
  const { occ, claim, offsets } = g;
  const { dist, parent, seen, heap, turnCost } = s;
  const stamp = ++s.stamp;
  const own = PIPE + net;
  const box = Int32Array.of(g.dx, g.dy, g.dz, 0, 0, 0);
  for (let i = 0; i < goals.length; i += 3)
    for (let a = 0; a < 3; a++) {
      box[a] = Math.min(box[a], goals[i + a]);
      box[a + 3] = Math.max(box[a + 3], goals[i + a]);
    }
  const h = (cell: number) => (goals.length ? estimate(g, goals, box, cell, s.extra, s.stubCount) : 0);
  heap.clear();
  for (const c of tree) {
    const st = c * STATES + NO_DIR;
    seen[st] = stamp;
    dist[st] = 0;
    parent[st] = -1;
    heap.push(h(c), st);
  }
  while (heap.size > 0) {
    const st = heap.pop();
    const cell = (st / STATES) | 0;
    const cost = dist[st];
    // A stale entry: the state was reached more cheaply after it was queued.
    if (heap.lastCost > cost + h(cell)) continue;
    if (++s.work > s.workLimit) return null;
    if (target[cell] > 0 && parent[st] !== -1) {
      const path: number[] = [];
      for (let t = st; t !== -1; t = parent[t]) path.push((t / STATES) | 0);
      return path.reverse();
    }
    const dir = st - cell * STATES;
    const inFloor = s.floorLayer >= 0 && Math.floor(cell / g.dx) % g.dy === s.floorLayer;
    for (let d = 0; d < 6; d++) {
      // Through the floor only straight up or down (from a tree cell in it: either way).
      if (inFloor && (dir === NO_DIR ? d < 4 : d !== dir)) continue;
      const n = cell + offsets[d];
      const o = occ[n];
      let step = 1;
      if (o !== FREE && o !== own && !(o >= PIPE && sharedWith(g, n, net))) {
        if (!soft || o < PIPE) continue;
        step += SOFT_PENALTY;
      }
      const c = claim[n];
      if (c !== 0 && c !== net + 1 && !sharedWith(g, n, net)) continue;
      if (s.neat && o === FREE) {
        let beside = false;
        for (let a = 0; a < 4; a++) if (occ[n + offsets[a]] >= PIPE) beside = true;
        if (!beside) step += NEAT_LONE_COST;
      }
      if (s.surface && s.surface[n] && s.stubMark[n] !== s.stubId) step += SURFACE_PENALTY;
      let turn = 0;
      if (dir !== NO_DIR && dir !== d) turn = s.neat && (dir >= 4 || d >= 4) ? s.verticalTurnCost : turnCost;
      const nc = cost + step + s.hist[n] + turn;
      const ns = n * STATES + d;
      if (seen[ns] === stamp && dist[ns] <= nc) continue;
      seen[ns] = stamp;
      dist[ns] = nc;
      parent[ns] = st;
      // Queued with the stored (Float32) cost, so the stale check above compares like with like.
      heap.push(dist[ns] + h(n), ns);
    }
  }
  return null;
}
