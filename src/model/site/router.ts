import { dirBetween, dirVec } from '../geometry';
import type { Dir, Vec3 } from '../core/types';
import {
  FREE,
  SOLID,
  KEEP,
  PIPE,
  makeGrid,
  inside,
  idx,
  pos,
  markOpen,
  sharedWith,
  usable,
  type Grid,
} from './routerGrid';
import { createSearch, search, type Search } from './routerSearch';

export { MAX_ROUTER_CELLS } from './routerGrid';
export {
  TRENCH_COST,
  SURFACE_PENALTY,
  NEAT_TURN_EXTRA,
  NEAT_VERTICAL_TURN_EXTRA,
  NEAT_LONE_COST,
  NEAT_H_WEIGHT,
} from './routerSearch';

/**
 * Net router for sites. Unlike `routing.ts` (one network per hatch kind inside one build), every net here
 * has its own explicit terminals (hatches or boundary ports carrying one resource), and there can be many
 * nets. The search stays inside a fixed box (the site).
 *
 * Each net grows a tree from its first terminal: repeatedly the cheapest path from the tree to any
 * unconnected terminal is added, where a step costs 1 and a bend `turnCost` more (A* over cell +
 * arrival direction). Pipes of other nets, structures and "keep free" cells (controller fronts, mufflers,
 * maintenance hatches) are obstacles. The cell in front of each terminal's preferred face is claimed for
 * its net, so every terminal keeps one way in.
 *
 * When a net cannot connect every terminal, a few rip-up rounds follow: the failing net is routed once
 * with other nets' pipes allowed at a high price, the nets it would cross are removed, the failing net is
 * routed for real, and the removed nets are routed again. A round is kept only if it connects more
 * terminals (or as many with fewer pipe blocks). The rounds stop after a share of the first pass's work
 * (counted in states searched, so the result stays deterministic). Pure and deterministic.
 *
 * Underground levels (`trenchBelow`) cost `TRENCH_COST` per block and level, so -1 is preferred and deeper
 * levels are used only where they save pipe. The neat style adds a penalty per surface block (except short
 * stubs at the terminals), dearer bends and a small surcharge for a pipe that runs alone instead of beside
 * another net's pipe, so trunks go underground, straight and in parallel lines.
 */

export interface RouteTerminal {
  /** The block the pipe connects to (hatch, machine or port); it is never a pipe cell itself. */
  cell: Vec3;
  /** Faces a pipe may attach to, preferred first. */
  faces: Dir[];
  role: 'source' | 'sink';
  /**
   * Names the hatch several nets end at (the same value on each of their terminals). Their `faces` should be
   * the same single face: the cell in front of it is then shared, every one of these nets may reach it.
   */
  share?: string;
}

export interface RouteNetSpec {
  terminals: RouteTerminal[];
}

export type RouteFailure = 'grid' | 'nets' | 'budget' | 'blocked' | 'path';
export interface RouteResult {
  failure?: RouteFailure;
  /** Polylines of pipe cells; each starts on the tree built so far. */
  paths: Vec3[][];
  /** Pipe blocks. */
  length: number;
  connected: number;
  total: number;
  stats: RouteStats;
  /** Per terminal: the face its pipe attaches to, or null when not connected. */
  attach: (Dir | null)[];
  /**
   * Directed steps between neighbouring cells (pipe cells and terminal blocks) along which the resource
   * flows. Steps where the direction is ambiguous (sources and sinks on both sides) are left out.
   */
  flows: [Vec3, Vec3][];
}

export interface RouterInput {
  /** Reference path for differential tests and profiling. */
  fullGrid?: boolean;
  /** Optional tighter search budget per net. */
  workCap?: number;
  /** Inclusive min, exclusive max of the routing box. */
  box: { min: Vec3; max: Vec3 };
  /** Structure cells (anything solid). Cells outside the box are ignored. */
  solids: Iterable<Vec3>;
  /** Empty cells no pipe may use. */
  keepFree: Iterable<Vec3>;
  nets: RouteNetSpec[];
  /** Extra cost of a bend, in blocks. Default 2. */
  turnCost?: number;
  /** Rip-up rounds after the first pass. Default 3. */
  rounds?: number;
  /**
   * Cells below this height (a trench under the ground) cost `TRENCH_COST` more per block and level below
   * it, so pipes go underground only where that saves pipe, and deeper only where that saves more.
   */
  trenchBelow?: number;
  /**
   * Height of a floor layer pipes may only cross vertically: no cell of it is entered or left sideways, and a
   * run through it goes straight on (no bend there). Nets may still end in it (a hatch facing down).
   */
  floorY?: number;
  /** `neat` prices surface blocks, bends and lone runs (see `NEAT_*`). Default `classic`. */
  style?: 'classic' | 'neat';
}

/** What a routed net is made of. */
export interface RouteStats {
  /** Pipe blocks. */
  length: number;
  /** Direction changes along the paths. */
  bends: number;
  /** Blocks on or above the ground that are not stubs. */
  surfaceTrunk: number;
  /** Blocks on or above the ground right at a terminal, and the run from there down into the ground. */
  surfaceStub: number;
  /** Blocks per underground level: index 0 is level -1. */
  underground: number[];
}

/** History cost added to a contested cell each round. */
const HIST_STEP = 3;
/** Work the rip-up rounds may add, as a share of the first pass (states searched), and at least `MIN_RIPUP_WORK`. */
const RIPUP_WORK_FACTOR = 0.5;
const MIN_RIPUP_WORK = 1_000_000;
/**
 * States one net may search per attempt (a first route, or one rip-up try): past it the net keeps what it
 * has connected so far, so a single hard net cannot run unbounded. Normal sites stay far below it.
 */
export const NET_WORK_CAP = 20_000_000;

/** A terminal after resolving its faces against the grid. */
interface Term {
  spec: RouteTerminal;
  /** Attach cells per face, in face order (-1 when that side is blocked). */
  cells: Int32Array;
  faces: Dir[];
}

interface NetState {
  workCap: number;
  exhausted?: boolean;
  terms: Term[];
  /** Pipe cells (insertion order) and paths, as grid indices. */
  cells: number[];
  paths: number[][];
  /** Per terminal: the attach cell it is connected through, or -1. */
  via: Int32Array;
  /** Cells the net's terminals use as stubs: next to a terminal, and the free run down from there. */
  stubs: number[];
}

/**
 * Route one net from scratch on the current grid. With `soft`, only returns the cells the paths would use
 * (nothing is written to the grid).
 */
function routeNet(g: Grid, s: Search, net: number, st: NetState, soft: boolean): number[] {
  const n = st.terms.length;
  s.workLimit = s.work + st.workCap;
  s.stubId++;
  for (const c of st.stubs) s.stubMark[c] = s.stubId;
  s.stubCount = st.stubs.length;
  const via = new Int32Array(n).fill(-1);
  const target = new Uint8Array(g.occ.length);
  const at = new Map<number, number[]>();
  st.terms.forEach((t, ti) => {
    for (const c of t.cells) {
      if (!usable(g, net, c, soft)) continue;
      let list = at.get(c);
      if (!list) at.set(c, (list = []));
      if (!list.includes(ti)) list.push(ti);
    }
  });
  const reach = (cell: number): void => {
    for (const ti of at.get(cell) ?? []) {
      if (via[ti] !== -1) continue;
      via[ti] = cell;
      for (const c of st.terms[ti].cells) if (c >= 0 && target[c] > 0) target[c]--;
    }
  };
  // Seed: the first source with a usable side (else the first terminal with one).
  const order = [...st.terms.keys()].sort(
    (a, b) =>
      (st.terms[a].spec.role === 'source' ? 0 : 1) - (st.terms[b].spec.role === 'source' ? 0 : 1) || a - b,
  );
  let seedCell = -1;
  for (const ti of order) {
    seedCell = [...st.terms[ti].cells].find((c) => usable(g, net, c, soft)) ?? -1;
    if (seedCell >= 0) break;
  }
  const tree: number[] = [];
  const paths: number[][] = [];
  const inTree = new Set<number>();
  if (seedCell >= 0) {
    for (const [cell, list] of at) for (const ti of list) if (via[ti] === -1) target[cell]++;
    tree.push(seedCell);
    inTree.add(seedCell);
    paths.push([seedCell]);
    reach(seedCell);
    for (;;) {
      const goals: number[] = [];
      for (let ti = 0; ti < n; ti++)
        if (via[ti] === -1 && st.terms[ti].cells.some((c) => usable(g, net, c, soft))) {
          const p = st.terms[ti].spec.cell;
          goals.push(p[0] - g.ox, p[1] - g.oy, p[2] - g.oz);
        }
      if (goals.length === 0) break;
      const path = search(g, s, net, tree, target, Int32Array.from(goals), soft);
      if (!path) break;
      for (const c of path) {
        if (!inTree.has(c)) {
          inTree.add(c);
          tree.push(c);
        }
        reach(c);
      }
      paths.push(path);
    }
  }
  if (!soft) {
    st.cells = tree;
    // A seed that later became part of a longer path is not worth a separate single-cell path.
    st.paths = paths.length > 1 ? paths.slice(1) : paths;
    st.via = via;
    st.exhausted = s.work > s.workLimit;
    for (const c of tree) if (g.occ[c] < PIPE || !sharedWith(g, c, net)) g.occ[c] = PIPE + net;
  }
  return tree;
}

function ripUp(g: Grid, net: number, st: NetState): void {
  for (const c of st.cells) if (g.occ[c] === PIPE + net) g.occ[c] = FREE;
  st.cells = [];
  st.paths = [];
  st.via = new Int32Array(st.terms.length).fill(-1);
}

function connectedCount(st: NetState): number {
  let n = 0;
  for (const v of st.via) if (v !== -1) n++;
  return n;
}

function score(states: NetState[]): [number, number] {
  let conn = 0;
  let len = 0;
  for (const st of states) {
    conn += connectedCount(st);
    len += st.cells.length;
  }
  return [conn, len];
}

/**
 * Flow direction on each tree edge: out of a part that holds only sources, into a part that holds only
 * sinks. Works on any connected graph by using a BFS spanning tree (extra edges get no direction).
 */
function flowsOf(g: Grid, st: NetState): [Vec3, Vec3][] {
  const out: [Vec3, Vec3][] = [];
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number): void => {
    if (a === b) return;
    let la = adj.get(a);
    if (!la) adj.set(a, (la = []));
    if (!la.includes(b)) la.push(b);
    let lb = adj.get(b);
    if (!lb) adj.set(b, (lb = []));
    if (!lb.includes(a)) lb.push(a);
  };
  for (const c of st.cells) if (!adj.has(c)) adj.set(c, []);
  for (const p of st.paths) for (let i = 1; i < p.length; i++) link(p[i - 1], p[i]);
  const src = new Map<number, number>();
  const snk = new Map<number, number>();
  st.terms.forEach((t, ti) => {
    const c = st.via[ti];
    if (c < 0) return;
    const m = t.spec.role === 'source' ? src : snk;
    m.set(c, (m.get(c) ?? 0) + 1);
    const hatch = t.spec.cell;
    const cell = pos(g, c);
    out.push(t.spec.role === 'source' ? [hatch, cell] : [cell, hatch]);
  });
  if (st.cells.length === 0) return out;
  // BFS order from the first cell, then subtree sums in reverse order.
  const root = st.cells[0];
  const parent = new Map<number, number>([[root, -1]]);
  const order = [root];
  for (let h = 0; h < order.length; h++)
    for (const n of adj.get(order[h]) ?? [])
      if (!parent.has(n)) {
        parent.set(n, order[h]);
        order.push(n);
      }
  const S = new Map<number, number>();
  const K = new Map<number, number>();
  for (const c of order) {
    S.set(c, src.get(c) ?? 0);
    K.set(c, snk.get(c) ?? 0);
  }
  for (let i = order.length - 1; i > 0; i--) {
    const c = order[i];
    const p = parent.get(c)!;
    S.set(p, S.get(p)! + S.get(c)!);
    K.set(p, K.get(p)! + K.get(c)!);
  }
  const totalS = S.get(root)!;
  const totalK = K.get(root)!;
  for (let i = 1; i < order.length; i++) {
    const c = order[i];
    const p = parent.get(c)!;
    const s = S.get(c)!;
    const k = K.get(c)!;
    if (s > 0 && k === 0 && totalK - k > 0) out.push([pos(g, c), pos(g, p)]);
    else if (k > 0 && s === 0 && totalS - s > 0) out.push([pos(g, p), pos(g, c)]);
  }
  return out;
}

/** Totals of one routed net: where its blocks are, and how often its paths turn. */
function statsOf(
  g: Grid,
  st: NetState,
  trench: number | undefined,
  depth: number,
  floorY: number | undefined,
): RouteStats {
  const ground = trench ?? 0;
  // The floor layer is no level of its own: its cells count with the first level below it.
  const below = floorY === undefined ? 0 : 1;
  const out: RouteStats = {
    length: st.cells.length,
    bends: 0,
    surfaceTrunk: 0,
    surfaceStub: 0,
    underground: new Array<number>(depth).fill(0),
  };
  const stubs = new Set(st.stubs);
  for (const c of st.cells) {
    const y = pos(g, c)[1];
    if (y >= ground) out[stubs.has(c) ? 'surfaceStub' : 'surfaceTrunk']++;
    else out.underground[Math.max(0, ground - y - 1 - below)]++;
  }
  for (const p of st.paths)
    for (let i = 2; i < p.length; i++) if (p[i] - p[i - 1] !== p[i - 1] - p[i - 2]) out.bends++;
  return out;
}

/** Crop only empty horizontal margins. Every solid and reserved cell stays inside
 * the box, so flood fill cannot invent an opening into a sealed space. Keep the
 * site's vertical extent, world coordinates, shared junctions and network order. */
export function routeNets(input: RouterInput): RouteResult[] {
  const { min, max } = input.box;
  const area = (max[0] - min[0]) * (max[2] - min[2]);
  if (area < 12000 || !input.nets.length || input.fullGrid) return routeBox(input);
  const solids = Array.from(input.solids),
    keepFree = Array.from(input.keepFree);
  const full = { ...input, solids, keepFree };
  let west = max[0],
    north = max[2],
    east = min[0],
    south = min[2];
  function include([x, , z]: Vec3) {
    west = Math.min(west, x);
    north = Math.min(north, z);
    east = Math.max(east, x + 1);
    south = Math.max(south, z + 1);
  }
  solids.forEach(include);
  keepFree.forEach(include);
  for (const n of input.nets) for (const t of n.terminals) include(t.cell);
  for (const margin of [6, 18]) {
    const lo: Vec3 = [Math.max(min[0], west - margin), min[1], Math.max(min[2], north - margin)];
    const hi: Vec3 = [Math.min(max[0], east + margin), max[1], Math.min(max[2], south + margin)];
    if ((hi[0] - lo[0]) * (hi[2] - lo[2]) > area / 3) break;
    const local = routeBox({ ...full, box: { min: lo, max: hi } });
    if (local.every((r) => r.total === r.connected)) return local;
  }
  return routeBox(full);
}
function routeBox(input: RouterInput): RouteResult[] {
  const nets = input.nets;
  const empty = (spec: RouteNetSpec): RouteResult => ({
    failure: g ? 'nets' : 'grid',
    paths: [],
    length: 0,
    connected: 0,
    total: spec.terminals.length,
    attach: spec.terminals.map(() => null),
    flows: [],
    stats: { length: 0, bends: 0, surfaceTrunk: 0, surfaceStub: 0, underground: [] },
  });
  const g = makeGrid(input.box);
  if (!g || nets.length === 0) return nets.map(empty);
  if (nets.length > 0xffff - PIPE) return nets.map(empty);

  for (const p of input.solids) if (inside(g, p)) g.occ[idx(g, p)] = SOLID;
  markOpen(g);
  for (const p of input.keepFree) if (inside(g, p) && g.occ[idx(g, p)] === FREE) g.occ[idx(g, p)] = KEEP;

  const states: NetState[] = nets.map((spec) => ({
    workCap: Math.min(input.workCap ?? NET_WORK_CAP, NET_WORK_CAP),
    terms: spec.terminals.map((t) => ({
      spec: t,
      faces: t.faces,
      cells: Int32Array.from(t.faces, (f) => {
        const v = dirVec(f);
        const c: Vec3 = [t.cell[0] + v[0], t.cell[1] + v[1], t.cell[2] + v[2]];
        return inside(g, c) ? idx(g, c) : -1;
      }),
    })),
    cells: [],
    paths: [],
    via: new Int32Array(spec.terminals.length).fill(-1),
    stubs: [],
  }));
  // Claim one cell in front of each terminal for its net: its preferred free side, or the next one when
  // another terminal took it. Terminals with the fewest free sides choose first, so a hatch with a single
  // way in never loses it to one that had other options.
  // The nets that end at one hatch (`share`) take the same cell in front of it together.
  const claimers = states.flatMap((st, net) =>
    st.terms.map((t) => ({
      net,
      share: t.spec.share,
      owner: t.spec.cell.join(),
      cells: [...t.cells].filter((c) => c >= 0 && g.open[c] === 1 && g.occ[c] === FREE),
    })),
  );
  // A single-block machine keeps all its hatches on one block, so several terminals share `owner` and its
  // free sides. One with no spare side must not lose a side to a neighbour that has others: for example an
  // edge full of five-flow machines next to a three-flow machine, where the latter could take any other side.
  const owners = new Map<string, { terminals: number; cells: Set<number> }>();
  for (const c of claimers) {
    const entry = owners.get(c.owner) ?? { terminals: 0, cells: new Set<number>() };
    entry.terminals++;
    for (const cell of c.cells) entry.cells.add(cell);
    owners.set(c.owner, entry);
  }
  const spare = (owner: string): number => {
    const o = owners.get(owner)!;
    return o.cells.size - o.terminals;
  };
  claimers
    .map((c, i) => ({ ...c, i }))
    .sort((a, b) => a.cells.length - b.cells.length || spare(a.owner) - spare(b.owner) || a.i - b.i)
    .forEach(({ net, share, cells: options }) => {
      const joins = (cell: number) => share !== undefined && g.shared.get(cell)?.hatch === share;
      const c = options.find((cell) => g.claim[cell] === 0 || g.claim[cell] === net + 1 || joins(cell));
      if (c === undefined) return;
      if (g.claim[c] === 0) g.claim[c] = net + 1;
      if (share === undefined) return;
      const entry = g.shared.get(c) ?? { hatch: share, nets: new Set<number>() };
      entry.nets.add(net);
      g.shared.set(c, entry);
    });

  const s = createSearch(g, input);
  const trench = input.trenchBelow;
  // Stubs of each net: the cell at each of its terminals and the free run below it down to the ground.
  for (const st of states) {
    const set = new Set<number>();
    for (const t of st.terms)
      for (const c0 of t.cells) {
        if (c0 < 0 || g.open[c0] !== 1 || g.occ[c0] !== FREE) continue;
        let c = c0;
        set.add(c);
        if (trench === undefined) continue;
        while ((Math.floor(c / g.dx) % g.dy) + g.oy > trench) {
          c += g.offsets[5];
          if (g.occ[c] !== FREE) break;
          set.add(c);
        }
      }
    st.stubs = [...set].sort((a, b) => a - b);
  }

  // Nets with more terminals and wider spans first: they are the hardest to fit in later.
  const span = (spec: RouteNetSpec): number => {
    let lo = [Infinity, Infinity, Infinity];
    let hi = [-Infinity, -Infinity, -Infinity];
    for (const t of spec.terminals) {
      lo = lo.map((v, i) => Math.min(v, t.cell[i]));
      hi = hi.map((v, i) => Math.max(v, t.cell[i]));
    }
    return spec.terminals.length ? hi[0] - lo[0] + hi[1] - lo[1] + hi[2] - lo[2] : 0;
  };
  const order = [...nets.keys()].sort(
    (a, b) => nets[b].terminals.length - nets[a].terminals.length || span(nets[b]) - span(nets[a]) || a - b,
  );
  for (const net of order) routeNet(g, s, net, states[net], false);

  const snapshot = () => ({
    occ: g.occ.slice(),
    nets: states.map((x) => ({ cells: x.cells, paths: x.paths, via: x.via, exhausted: x.exhausted })),
  });
  const restore = (snap: ReturnType<typeof snapshot>): void => {
    g.occ.set(snap.occ);
    snap.nets.forEach((x, i) => {
      states[i].cells = x.cells;
      states[i].paths = x.paths;
      states[i].via = x.via;
      states[i].exhausted = x.exhausted;
    });
  };
  const beats = (a: [number, number], b: [number, number]) => a[0] > b[0] || (a[0] === b[0] && a[1] < b[1]);
  const failing = () => order.filter((n) => connectedCount(states[n]) < states[n].terms.length);

  // Rip-up rounds stop early when they have used their share of work, or when a whole round gains nothing:
  // on a crowded site they rarely connect much more, and they are far slower than the first pass.
  const firstPass = s.work;
  const budget = Math.max(MIN_RIPUP_WORK, RIPUP_WORK_FACTOR * firstPass);
  const exhausted = () => s.work - firstPass > budget;
  const rounds = Math.max(0, input.rounds ?? 4);
  for (let round = 0; round < rounds && failing().length > 0 && !exhausted(); round++) {
    const roundStart = score(states);
    for (const f of failing()) {
      if (exhausted()) break;
      const st = states[f];
      const before = score(states);
      const snap = snapshot();
      // Earlier steps may have moved what was in the way: first simply try again.
      ripUp(g, f, st);
      routeNet(g, s, f, st, false);
      if (beats(score(states), before)) continue;
      restore(snap);
      // Which nets are in the way? Route softly (with the failing net's own pipe removed). The cells it
      // would share become more expensive for everyone in later searches.
      ripUp(g, f, st);
      const softCells = routeNet(g, s, f, st, true);
      const blockers = new Set<number>();
      for (const c of softCells) {
        const o = g.occ[c];
        if (o >= PIPE && o !== PIPE + f && !sharedWith(g, c, f)) {
          blockers.add(o - PIPE);
          s.hist[c] += HIST_STEP;
        }
      }
      const redo = order.filter((n) => blockers.has(n));
      for (const b of redo) ripUp(g, b, states[b]);
      routeNet(g, s, f, st, false);
      for (const b of redo) routeNet(g, s, b, states[b], false);
      if (!beats(score(states), before)) restore(snap);
    }
    if (failing().length === 0 || exhausted()) break;
    // Negotiated reroute: everything again, the nets that failed first, with the learned cell costs.
    const before = score(states);
    const snap = snapshot();
    const first = failing();
    for (let n = 0; n < states.length; n++) ripUp(g, n, states[n]);
    for (const n of [...first, ...order.filter((x) => !first.includes(x))])
      routeNet(g, s, n, states[n], false);
    if (!beats(score(states), before)) restore(snap);
    if (!beats(score(states), roundStart)) break;
  }

  const depth = Math.max(0, (trench ?? 0) - g.oy - 1 - (input.floorY === undefined ? 0 : 1));
  return states.map((st) => ({
    stats: statsOf(g, st, trench, depth, input.floorY),
    ...(connectedCount(st) < st.terms.length
      ? {
          failure: (st.exhausted || exhausted()
            ? 'budget'
            : st.terms.some(
                  (t, i) =>
                    st.via[i] < 0 && !t.cells.some((c) => c >= 0 && g.open[c] === 1 && g.occ[c] !== KEEP),
                )
              ? 'blocked'
              : 'path') as RouteFailure,
        }
      : {}),
    paths: st.paths.map((p) => p.map((i) => pos(g, i))),
    length: st.cells.length,
    connected: connectedCount(st),
    total: st.terms.length,
    attach: st.terms.map((t, ti) => (st.via[ti] < 0 ? null : dirBetween(t.spec.cell, pos(g, st.via[ti])))),
    flows: flowsOf(g, st),
  }));
}
