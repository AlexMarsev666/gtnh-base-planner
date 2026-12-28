import { step } from '../geometry';
import type { Vec3 } from '../core/types';
import type { HatchKind } from '../multiblock/types';
import { ROUTED_KINDS } from '../routing/kinds';
import { lineKeys } from './geometry';
import type { findSites } from './sites';
import type { Site } from './types';

/** Index candidate faces once per request. Counts persist across requests of the same kind. */
export function indexAlignment(
  kind: HatchKind,
  candidates: Site[],
  openToward: ReturnType<typeof findSites>['openToward'],
  lines: Map<string, number>,
) {
  /** The candidates with a face on each line. */
  const onLine = new Map<string, number[]>();
  const unitsOnLine = new Map<string, Set<number>>();
  // Only kinds that take a pipe or cable gain from lining up (a maintenance hatch or muffler does not).
  const lineUp = openToward !== null && (ROUTED_KINDS as readonly HatchKind[]).includes(kind);
  const keysOf = (pos: Vec3, f: Site['faces'][number]): string[] =>
    lineUp ? lineKeys(step(pos, f.dir), f.dir, (d) => openToward!(f.front, d)) : [];
  /** Per candidate and face: its line keys. */
  const faceKeys = candidates.map((c) => c.faces.map((f) => keysOf(c.pos, f)));
  candidates.forEach((c, i) => {
    for (const keys of faceKeys[i])
      for (const k of keys) {
        const list = onLine.get(k);
        if (!list) onLine.set(k, [i]);
        else if (list[list.length - 1] !== i) list.push(i);
        let ids = unitsOnLine.get(k);
        if (!ids) unitsOnLine.set(k, (ids = new Set()));
        for (const id of c.unitIds) ids.add(id);
      }
  });
  /** Static: how many units could line up with a face (before anything is placed, rows beat ends). */
  const reachAt = (keys: string[]): number => {
    let n = 0;
    for (const k of keys) n = Math.max(n, unitsOnLine.get(k)?.size ?? 0);
    return n;
  };
  const alignedAt = (keys: string[]): number => {
    let n = 0;
    for (const k of keys) n += lines.get(k) ?? 0;
    return n;
  };

  function placed(i: number, face: number, refresh: (index: number) => void) {
    for (const k of faceKeys[i][face]) {
      lines.set(k, (lines.get(k) ?? 0) + 1);
      for (const index of onLine.get(k) ?? []) refresh(index);
    }
  }
  return {
    placed,
    aligned: (i: number, face: number) => (lines.size ? alignedAt(faceKeys[i][face]) : 0),
    reach: (i: number, face: number) => reachAt(faceKeys[i][face]),
  };
}
