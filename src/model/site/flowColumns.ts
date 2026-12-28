import type { SiteState } from './types';

/** Order groups by resource flow before the physical placement chooses rotations and floors. */
export function flowColumns(site: SiteState, step: () => void) {
  const ids = site.groups.map((g) => g.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const succ = ids.map(() => new Set<number>());
  for (const l of site.links) {
    if (!('group' in l.from) || !('group' in l.to)) continue;
    const a = index.get(l.from.group);
    const b = index.get(l.to.group);
    if (a !== undefined && b !== undefined && a !== b) succ[a].add(b);
  }

  // Break cycles (recycling loops) with the greedy ordering of Eades, Lin and Smyth: peel off sinks to the
  // right and sources to the left; when neither is left, move the most source-like group left. Links from
  // boundary ports count towards "source", links to them towards "sink", so a loop is cut where it returns
  // to the start of the chain, not at its start. Edges pointing backwards in that order are dropped.
  const portBias = ids.map(() => 0);
  for (const l of site.links) {
    const to = 'group' in l.to ? index.get(l.to.group) : undefined;
    const from = 'group' in l.from ? index.get(l.from.group) : undefined;
    if ('port' in l.from && to !== undefined) portBias[to]++;
    if ('port' in l.to && from !== undefined) portBias[from]--;
  }
  const pre = ids.map(() => new Set<number>());
  succ.forEach((ws, v) => ws.forEach((w) => pre[w].add(v)));
  const alive = new Set(ids.keys());
  const left: number[] = [];
  const right: number[] = [];
  const degree = (v: number, set: Set<number>[]) => [...set[v]].filter((w) => alive.has(w)).length;
  while (alive.size > 0) {
    for (let found = true; found;) {
      found = false;
      for (const v of [...alive].sort((a, b) => b - a))
        if (degree(v, succ) === 0) {
          right.unshift(v);
          alive.delete(v);
          found = true;
        }
    }
    for (let found = true; found;) {
      found = false;
      for (const v of [...alive].sort((a, b) => a - b))
        if (degree(v, pre) === 0) {
          left.push(v);
          alive.delete(v);
          found = true;
        }
    }
    if (alive.size === 0) break;
    let best = -1;
    let bestScore = -Infinity;
    for (const v of [...alive].sort((a, b) => a - b)) {
      const sc = degree(v, succ) - degree(v, pre) + portBias[v];
      if (sc > bestScore) {
        best = v;
        bestScore = sc;
      }
    }
    left.push(best);
    alive.delete(best);
  }
  step();
  const topological = [...left, ...right];
  const rank = new Map(topological.map((v, i) => [v, i]));
  const dag = ids.map((_, v) =>
    [...succ[v]].filter((w) => rank.get(w)! > rank.get(v)!).sort((a, b) => a - b),
  );
  const pred = ids.map(() => [] as number[]);
  dag.forEach((ws, v) => ws.forEach((w) => pred[w].push(v)));

  // Every retained edge points forward in this order, so one pass finds all longest paths.
  const layer = new Array<number>(ids.length).fill(0);
  for (const v of topological) {
    for (const w of dag[v]) layer[w] = Math.max(layer[w], layer[v] + 1);
  }
  step();
  const columns: number[][] = [];
  layer.forEach((l, v) => (columns[l] ??= []).push(v));
  const cols = columns.filter((c) => c && c.length > 0);

  // Barycenter ordering.
  const position = new Map<number, number>();
  cols.forEach((c) => c.forEach((v, i) => position.set(v, i)));
  const bary = (v: number, nbrs: number[]) =>
    nbrs.length ? nbrs.reduce((s, n) => s + (position.get(n) ?? 0), 0) / nbrs.length : (position.get(v) ?? 0);
  for (let sweep = 0; sweep < 4; sweep++) {
    const down = sweep % 2 === 0;
    const order = down
      ? cols.map((_, i) => i).slice(1)
      : cols
          .map((_, i) => i)
          .reverse()
          .slice(1);
    for (const ci of order) {
      const c = cols[ci];
      const key = new Map(c.map((v) => [v, bary(v, down ? pred[v] : dag[v])]));
      c.sort((a, b) => key.get(a)! - key.get(b)! || a - b);
      c.forEach((v, i) => position.set(v, i));
    }
    step();
  }

  return { ids, index, cols };
}
