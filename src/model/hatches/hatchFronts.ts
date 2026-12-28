import type { CellKey } from '../geometry';
import type { HatchKind } from '../multiblock/types';
import { HATCH_PRIORITY } from './constants';
import type { findSites } from './sites';

/** Tracks occupied hatch fronts and the exits left for neighbouring pipes during one placement. */
export function createHatchFronts({ volume, openAround, nearby }: ReturnType<typeof findSites>) {
  /** Empty cell in front of a hatch -> kind of that hatch. */
  const frontMap = new Map<CellKey, HatchKind>();
  const frontIndex = volume > 0 ? new Int8Array(volume).fill(-1) : null;
  /** Kind of the hatch facing the empty cell `k`, if any. */
  const frontOf = (k: CellKey): HatchKind | undefined => {
    if (!frontIndex) return frontMap.get(k);
    const i = frontIndex[k as number];
    return i < 0 ? undefined : HATCH_PRIORITY[i];
  };
  const around = new Map<CellKey, (CellKey | null)[]>();
  const openCells = (k: CellKey): (CellKey | null)[] => {
    let list = around.get(k);
    if (!list) around.set(k, (list = openAround ? openAround(k) : []));
    return list;
  };
  /** Ways out of the empty cell `k` for a pipe of `kind`: open cells beside it not facing another kind. */
  const exits = (k: CellKey, kind: HatchKind): number => {
    let n = 0;
    for (const c of openCells(k)) if (c === null || (frontOf(c) ?? kind) === kind) n++;
    return n;
  };
  /**
   * Whether a hatch of `kind` facing the empty cell `k` would be walled in: `k` has no way out for its pipe,
   * or `k` is the last way out of the cell in front of a neighbouring hatch of another kind.
   */
  const walledIn = (k: CellKey, kind: HatchKind): boolean => {
    if (!openAround) return false;
    if (exits(k, kind) === 0) return true;
    for (const c of openCells(k)) {
      if (c === null) continue;
      const other = frontOf(c);
      if (other !== undefined && other !== kind && exits(c, other) === 1) return true;
    }
    return false;
  };
  const close = new Map<CellKey, number[]>();
  /** Hatches of other kinds facing the 26 cells around the empty cell `k`: their pipes compete for room. */
  const crowd = (k: CellKey, kind: HatchKind): number => {
    if (!nearby) return 0;
    let list = close.get(k);
    if (!list) close.set(k, (list = nearby(k)));
    let n = 0;
    for (const c of list) {
      const other = frontOf(c);
      if (other !== undefined && other !== kind) n++;
    }
    return n;
  };

  function occupy(front: CellKey, kind: HatchKind): void {
    if (frontIndex) frontIndex[front as number] = HATCH_PRIORITY.indexOf(kind);
    else frontMap.set(front, kind);
  }
  return { frontOf, walledIn, crowd, occupy };
}
