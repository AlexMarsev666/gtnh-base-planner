import { finishSearch } from './search';
import type { Rotation } from '../core/types';
import { throwIfAborted } from './progress';
import type { LazyFaces } from './groupFaces';
import type { Terminals } from './terminals';
import type { SiteGroup, SiteState } from './types';
import { Layout, DEFAULT_CENTRE, DEFAULT_COMPACT, type Shape } from './annealLayout';

export { DEFAULT_CENTRE, DEFAULT_COMPACT, DEFAULT_SHARE, type Shape } from './annealLayout';

/**
 * Simulated annealing of the groups' places on the site.
 *
 * `arrangeSite` lays a chain out in flow order; this polishes that layout. It moves, swaps and turns groups
 * (and rebuilds a few of them around their link partners, "ruin and recreate") and keeps what shortens the
 * links and tightens the whole. It starts from the layout it is given, never leaves the site or lets two
 * groups come closer than the corridor (except that two groups with the same casing on their facing walls may
 * stand flush, sharing that wall: see `Shape.faces`), and hands back the best layout it saw, so the result is never worse
 * than the start by its own cost. Each group keeps its floor (`elevation`) and its count and limits.
 *
 * Cost = estimated wire length + `compact` * (width + depth of the groups' bounding box) - `share` * the
 * cells two groups share.
 * - Wire length is the half-perimeter of each net's terminals (a net: the links of one resource that share
 *   an end), measured between group centres, in X, Z and height. Where the hatches for the net's resource
 *   may only go on part of a group (`Terminals`), its terminal is the point of that part, turned with the group,
 *   nearest the net's other terminals instead of its centre: a group facing its partners away pays for it, so
 *   turning is worth something even for a square group. A boundary port without a position is an
 *   X-only terminal on its own edge (west for inputs, east for outputs), since it is placed along that edge
 *   wherever the pipes need it.
 *
 * It is an estimate: the real router decides whether a layout connects. `optimizeSite` routes the best
 * few layouts and keeps the one that does best.
 *
 * Pure and deterministic for a given seed and iteration count; the time limit is only a safety net that
 * ends the run early (`truncated`). The cooling follows the iterations, never the clock.
 */

export interface AnnealOptions {
  /** Random seed; different seeds explore differently. Default 1. */
  seed?: number;
  /** Proposals to try. Default grows with the number of groups. */
  iterations?: number;
  /** Safety limit: stop after this many milliseconds, whatever the iterations (the result is `truncated`). */
  budgetMs?: number;
  /** Shared outer deadline; prevents nested stages from restarting a budget. */
  deadline?: number;
  /** Clock for `budgetMs`. Default `performance.now`. */
  now?: () => number;
  /** Called with (iterations done, iterations planned) every few iterations; the caller throttles. */
  onProgress?: (done: number, total: number) => void;
  /** Aborting throws `AbortedError`. */
  signal?: AbortSignal;
  /** Weight of the bounding box's width + depth against the wire length. Default `DEFAULT_COMPACT`. */
  compact?: number;
  /** Height in blocks of each group, to tell whether two floors clear each other. Default 1. */
  heightOf?: (id: string) => number;
  /**
   * Share of the wire estimate measured between group centres; the rest is measured between the groups'
   * facing sides (the free gap a pipe has to cross). Default `DEFAULT_CENTRE`.
   */
  centre?: number;
  /**
   * Replaces the estimate as the cost of a layout (the router's numbers, say). Called with the groups as
   * they stand; expensive calls make `iterations` or `budgetMs` the limit that matters.
   */
  evaluate?: (groups: SiteGroup[]) => number;
  /** Start temperature as a share of the typical uphill step of a random move. Default 0.5. */
  heat?: number;
  /**
   * Other shapes a group may take (by group id; the group's own `limits` name its current one). A group with more than one gets a
   * move that repacks it in place; the result carries the chosen `limits`. Groups without an entry keep theirs.
   */
  shapes?: ReadonlyMap<string, readonly Shape[]>;
  /**
   * Where each group's links attach in its current shape (by group id), for groups whose shapes carry no
   * `ends` of their own. A group without any terminals counts from its centre.
   */
  ends?: ReadonlyMap<string, Terminals>;
  /** The side faces of each group's current shape (by group id), for groups whose shapes carry no `faces` of their own. */
  faces?: ReadonlyMap<string, LazyFaces>;
  /** Cost of a cell two groups share, in blocks of pipe. Default `DEFAULT_SHARE`. */
  share?: number;
}

export interface AnnealResult {
  groups: SiteGroup[];
  /** Cost of the layout that was given and of the one returned. */
  before: number;
  after: number;
  /** False when nothing better was found (or the start was not a valid layout); `groups` is then the start. */
  improved: boolean;
  iterations: number;
  /** Whether the time limit ended the run before its iterations were done. */
  truncated: boolean;
}

/** Proposals per group, and the most in one run. */
const ITERATIONS_PER_GROUP = 1500;
const MAX_ITERATIONS = 120000;

export function defaultIterations(groups: number): number {
  return Math.min(MAX_ITERATIONS, 3000 + ITERATIONS_PER_GROUP * groups);
}

/** Small deterministic generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The cost `annealGroups` minimises, for the groups as they stand in `site`. */
export function layoutCost(
  site: SiteState,
  sizeOf: (id: string) => [number, number] | undefined,
  opts: Pick<AnnealOptions, 'compact' | 'heightOf'> = {},
): { wire: number; span: number; cost: number } {
  const m = new Layout(site, sizeOf, opts.heightOf ?? (() => 1), opts.compact ?? DEFAULT_COMPACT);
  const wire = m.wireLength();
  const span = m.span();
  return { wire, span, cost: wire + m.compact * span };
}

export function* annealSteps(
  site: SiteState,
  sizeOf: (id: string) => [number, number] | undefined,
  opts: AnnealOptions = {},
): Generator<number, AnnealResult> {
  const now = opts.now ?? (() => performance.now());
  const started = now();
  const deadline = Math.min(opts.deadline ?? Infinity, started + (opts.budgetMs ?? Infinity));
  const expired = () => now() >= deadline;
  const m = new Layout(
    site,
    sizeOf,
    opts.heightOf ?? (() => 1),
    opts.compact ?? DEFAULT_COMPACT,
    opts.centre ?? DEFAULT_CENTRE,
    opts.shapes,
    opts.ends,
    opts.faces,
    opts.share,
  );
  const toGroups = () =>
    site.groups.map((g, i) => ({
      ...g,
      ...(m.shape[i] === m.home[i] ? {} : { limits: { ...m.shapes[i][m.shape[i]].limits } }),
      origin: [m.x[i], m.z[i]] as [number, number],
      rotation: m.rot[i],
    }));
  /** The cost a layout is judged by: the estimate, or `evaluate` when one is given. */
  const judge = () => (opts.evaluate ? opts.evaluate(toGroups()) : m.cost());
  const before = judge();
  const unchanged: AnnealResult = {
    groups: site.groups.map((g) => ({ ...g })),
    before,
    after: before,
    improved: false,
    iterations: 0,
    truncated: false,
  };
  // Only a layout that already respects the site and the corridors can be polished: every move keeps it so.
  if (m.n === 0 || m.nets.length === 0 || !m.allValid() || expired()) return unchanged;

  const rand = rng(opts.seed ?? 1);
  const randInt = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  /** Fisher-Yates on a copy: a fixed number of draws, unlike a `sort` with a random comparator. */
  const shuffled = <T>(list: Iterable<T>): T[] => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const iterations = opts.iterations ?? defaultIterations(m.n);
  const [w, d] = site.size;
  const gap = site.corridor;
  /** A rotation other than `r`: a quarter turn either way or a half turn, each as likely. */
  const turnedBy = (r: Rotation): Rotation => ((r + randInt(1, 3)) % 4) as Rotation;

  /** Puts `i` at `x`,`z` (rotated to `r`, packed as shape `s`) if that is a valid place; otherwise leaves it. */
  const tryPlace = (
    i: number,
    x: number,
    z: number,
    r: Rotation = m.rot[i],
    s: number = m.shape[i],
  ): boolean => {
    if (site.groups[i].lock) return false;
    const was = [m.x[i], m.z[i], m.rot[i], m.shape[i]] as const;
    m.set(i, x, z, r, s);
    if (m.valid(i)) return true;
    m.set(i, was[0], was[1], was[2], was[3]);
    return false;
  };

  /** Groups that can be packed more than one way. */
  const reshapable = m.shapes.flatMap((list, i) => (!site.groups[i].lock && list.length > 1 ? [i] : []));

  /** Packs a group another way, in place: around its centre, else from its min corner. */
  const reshape = (): boolean => {
    const i = pick(reshapable);
    const s = (m.shape[i] + randInt(1, m.shapes[i].length - 1)) % m.shapes[i].length;
    const [nw, nd] = m.footOf(i, m.rot[i], s);
    const cx = m.x[i] + m.w[i] / 2;
    const cz = m.z[i] + m.d[i] / 2;
    return (
      tryPlace(i, Math.round(cx - nw / 2), Math.round(cz - nd / 2), m.rot[i], s) ||
      tryPlace(i, m.x[i], m.z[i], m.rot[i], s)
    );
  };

  /**
   * Where `i` would sit next to `j` on a side (aligned by centre, nudged a little): a corridor apart, or, about
   * half the time when the two may share a wall, flush with one block of overlap.
   */
  const beside = (i: number, j: number): [number, number] => {
    const nudge = randInt(-2, 2);
    const side = randInt(0, 3);
    // Drawn only when the pair can share, so layouts without compatible walls anneal exactly as they did.
    const away = m.canShare(i, j) && rand() < 0.5 ? -1 : gap;
    switch (side) {
      case 0:
        return [m.x[j] + m.w[j] + away, m.z[j] + Math.round((m.d[j] - m.d[i]) / 2) + nudge];
      case 1:
        return [m.x[j] - m.w[i] - away, m.z[j] + Math.round((m.d[j] - m.d[i]) / 2) + nudge];
      case 2:
        return [m.x[j] + Math.round((m.w[j] - m.w[i]) / 2) + nudge, m.z[j] + m.d[j] + away];
      default:
        return [m.x[j] + Math.round((m.w[j] - m.w[i]) / 2) + nudge, m.z[j] - m.d[i] - away];
    }
  };

  /** Rebuilds a few linked groups: lifts them off, then puts each back where it costs least. */
  const ruinAndRecreate = (): boolean => {
    const seed = randInt(0, m.n - 1);
    const chosen = [seed];
    for (const p of shuffled(m.partners[seed])) if (chosen.length < 3) chosen.push(p);
    if (chosen.length < 2 && m.n > 1) chosen.push((seed + randInt(1, m.n - 1)) % m.n);
    for (let i = chosen.length - 1; i >= 0; i--) if (site.groups[chosen[i]].lock) chosen.splice(i, 1);
    if (!chosen.length) return false;
    const old = chosen.map((i) => [i, m.x[i], m.z[i], m.rot[i]] as const);
    for (const i of chosen) m.setPresent(i, false);
    chosen.splice(0, chosen.length, ...shuffled(chosen));
    let ok = true;
    for (const i of chosen) {
      m.setPresent(i, true);
      const here = [m.x[i], m.z[i], m.rot[i]] as const;
      const spot: { at: [number, number, Rotation] | null; cost: number } = { at: null, cost: Infinity };
      const consider = (x: number, z: number, r: Rotation) => {
        m.set(i, x, z, r);
        if (!m.valid(i)) return;
        const c = m.cost();
        if (c < spot.cost) {
          spot.cost = c;
          spot.at = [x, z, r];
        }
      };
      for (let k = 0; k < 14; k++) {
        const r: Rotation = rand() < 0.2 ? turnedBy(m.rot[i]) : m.rot[i];
        m.set(i, m.x[i], m.z[i], r);
        const linked = m.partners[i].filter((j) => m.present[j] && j !== i);
        if (k % 2 === 0 && linked.length > 0) {
          const [x, z] = beside(i, pick(linked));
          consider(x, z, r);
        } else {
          const [xa, xb, za, zb] = m.range(i);
          if (xb >= xa && zb >= za) consider(randInt(xa, xb), randInt(za, zb), r);
        }
      }
      consider(here[0], here[1], here[2]);
      if (!spot.at) {
        ok = false;
        break;
      }
      m.set(i, spot.at[0], spot.at[1], spot.at[2]);
    }
    if (!ok) {
      for (const [i, x, z, r] of old) {
        m.setPresent(i, true);
        m.set(i, x, z, r);
      }
    }
    return ok;
  };

  // Start temperature: half the typical uphill step of a random shift, so the start layout is reworked a
  // little at first and then held.
  const uphill: number[] = [];
  const c0 = before;
  let calibrationBest = before;
  let calibrationState = m.snapshot();
  for (let k = 0; k < (opts.evaluate ? 12 : 60) && !expired(); k++) {
    if (opts.evaluate) yield 0;
    const i = randInt(0, m.n - 1);
    const was = [m.x[i], m.z[i]] as const;
    if (tryPlace(i, m.x[i] + randInt(-4, 4), m.z[i] + randInt(-4, 4))) {
      const value = judge();
      const delta = value - c0;
      if (value < calibrationBest) {
        calibrationBest = value;
        calibrationState = m.snapshot();
      }
      if (delta > 0) uphill.push(delta);
      m.set(i, was[0], was[1]);
    }
  }
  const t0 = uphill.length ? ((opts.heat ?? 0.5) * uphill.reduce((s, v) => s + v, 0)) / uphill.length : 1;
  const t1 = t0 / 200;

  let current = c0;
  let best = calibrationBest;
  let bestState = calibrationState;
  let truncated = false;
  let done = 0;
  for (; done < iterations; done++) {
    if (opts.evaluate || done % 1024 === 0) yield done / iterations;
    // A step judged by `evaluate` can take tens of milliseconds: read the clock every time then.
    if (done % 64 === 0 || opts.evaluate) {
      if (expired()) {
        truncated = true;
        break;
      }
      throwIfAborted(opts.signal);
      opts.onProgress?.(done, iterations);
    }
    const progress = done / iterations;
    const temp = t0 * Math.pow(t1 / t0, progress);
    m.begin();
    const pickMove = rand();
    let moved = false;
    if (reshapable.length > 0 && rand() < 0.15) {
      moved = reshape();
    } else if (pickMove < 0.4) {
      const i = randInt(0, m.n - 1);
      const reach = 1 + Math.floor((1 - progress) * (1 - progress) * 0.4 * Math.max(w, d));
      moved = tryPlace(i, m.x[i] + randInt(-reach, reach), m.z[i] + randInt(-reach, reach));
    } else if (pickMove < 0.65) {
      const i = randInt(0, m.n - 1);
      if (m.partners[i].length > 0) {
        const [x, z] = beside(i, pick(m.partners[i]));
        moved = tryPlace(i, x, z);
      }
    } else if (pickMove < 0.8 && m.n > 1) {
      const i = randInt(0, m.n - 1);
      const j = (i + randInt(1, m.n - 1)) % m.n;
      if (site.groups[i].lock || site.groups[j].lock) continue;
      const ci = [m.x[i] + m.w[i] / 2, m.z[i] + m.d[i] / 2];
      const cj = [m.x[j] + m.w[j] / 2, m.z[j] + m.d[j] / 2];
      const pi = [m.x[i], m.z[i]] as const;
      const pj = [m.x[j], m.z[j]] as const;
      m.set(i, Math.round(cj[0] - m.w[i] / 2), Math.round(cj[1] - m.d[i] / 2));
      m.set(j, Math.round(ci[0] - m.w[j] / 2), Math.round(ci[1] - m.d[j] / 2));
      if (m.valid(i) && m.valid(j)) moved = true;
      else {
        m.set(i, pi[0], pi[1]);
        m.set(j, pj[0], pj[1]);
      }
    } else if (pickMove < 0.9) {
      const i = randInt(0, m.n - 1);
      const [fx, fz] = m.footOf(i, m.rot[i]);
      const r = turnedBy(m.rot[i]);
      const [nx, nz] = m.footOf(i, r);
      moved = tryPlace(i, Math.round(m.x[i] + fx / 2 - nx / 2), Math.round(m.z[i] + fz / 2 - nz / 2), r);
    } else {
      moved = ruinAndRecreate();
    }
    if (!moved) continue;
    if (opts.evaluate && expired()) {
      m.rollback();
      truncated = true;
      break;
    }
    const next = judge();
    const delta = next - current;
    if (delta <= 0 || rand() < Math.exp(-delta / temp)) {
      current = next;
      if (current < best - 1e-9) {
        best = current;
        bestState = m.snapshot();
      }
    } else {
      m.rollback();
    }
  }

  m.restore(bestState);
  if (!truncated) opts.onProgress?.(done, iterations);
  if (best >= before - 1e-9) return { ...unchanged, iterations: done, truncated };
  return { groups: toGroups(), before, after: best, improved: true, iterations: done, truncated };
}

export function annealGroups(
  site: SiteState,
  sizeOf: (id: string) => [number, number] | undefined,
  opts: AnnealOptions = {},
): AnnealResult {
  return finishSearch(annealSteps(site, sizeOf, opts));
}
