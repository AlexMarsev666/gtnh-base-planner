import { blockInfo } from '../../data/blocks';
import { blockLabel, hatchCellTiers, ioClass, requiredBlocks, type BomTiers } from '../bom';
import type { Dir, Vec3 } from '../core/types';
import type { SceneModel } from '../render/types';
import type { RouteNet } from '../routing/routeNet';

export interface BuildCell {
  pos: Vec3;
  stamp: string;
  name: string;
  color: string;
  face?: Dir;
  conflict?: boolean;
  steps?: Set<string>;
}
const material = (v: SceneModel['voxels'][number]) => v.blockId && !v.blockId.startsWith('site.port.');
export function levels(scene: SceneModel) {
  const ys = new Set(scene.voxels.filter(material).map((v) => v.pos[1]));
  if (scene.floor) ys.add(scene.floor.y);
  for (const n of scene.pipes ?? []) for (const path of n.paths) for (const p of path) ys.add(p[1]);
  return [...ys].sort((a, b) => a - b);
}

export function buildLayer(scene: SceneModel, y: number, tiers?: BomTiers) {
  const cells = new Map<string, BuildCell>(),
    floor = scene.floor?.y === y ? scene.floor : undefined;
  if (floor) {
    const [w, d] = floor.size,
      holes = new Set(floor.holes.map((p) => p.join()));
    const name = blockLabel(floor.blockId),
      color = blockInfo(floor.blockId).color;
    for (let z = 0; z < d; z++)
      for (let x = 0; x < w; x++) {
        if (holes.has([x, z].join())) continue;
        const pos: Vec3 = [x, y, z];
        cells.set(pos.join(), { pos, stamp: floor.blockId, name, color });
      }
  }
  const voxels = scene.voxels.filter((v) => v.pos[1] === y && material(v));
  const hatchTiers = hatchCellTiers(scene, tiers);
  for (const v of voxels) {
    const pos = v.pos,
      k = pos.join(),
      tier = hatchTiers.get(k);
    const name = blockLabel(v.blockId) + (tier ? ' (' + tier + ')' : '');
    cells.set(k, {
      pos,
      stamp: JSON.stringify([v.blockId, tier, v.facing, v.hatchKind]),
      name,
      face: v.facing,
      conflict: v.conflict,
      color: v.hatchKind ? scene.colors[v.hatchKind] : blockInfo(v.blockId).color,
    });
  }
  const pipes: RouteNet[] = [];
  for (const n of scene.pipes ?? []) {
    const seen = new Set<string>();
    for (const path of n.paths)
      path.forEach((p, i) => {
        if (p[1] !== y) return;
        const key = p.join(),
          existing = cells.get(key);
        const cell: BuildCell = existing ?? {
          pos: p,
          name: n.label ?? n.kind,
          stamp: '',
          color: n.color ?? scene.colors[n.kind],
          steps: new Set<string>(),
        };
        if (!cell.steps) {
          cell.conflict = true;
          return;
        }
        if (!seen.has(key)) {
          if (existing) cell.name += ' + ' + (n.label ?? n.kind);
          cell.stamp += JSON.stringify([ioClass(n.kind), n.label]);
        }
        seen.add(key);
        for (const q of [path[i - 1], path[i + 1]])
          if (q) cell.steps.add([q[0] - p[0], q[1] - p[1], q[2] - p[2]].join());
        cells.set(key, cell);
      });
    if (seen.size) pipes.push({ ...n, paths: [], length: seen.size });
  }
  for (const c of cells.values()) if (c.steps) c.stamp += JSON.stringify([...c.steps].sort());
  const junctions = scene.junctions?.filter((j) => j.cell[1] === y);
  return { cells, bom: requiredBlocks({ ...scene, voxels, pipes, floor, junctions }, undefined, tiers) };
}

// Consecutive identical blocks need only one mark per row, even on a 256 x 256 floor.
export function encodeMarks(marks: Map<string, string>) {
  const runs: [number, number, number, string][] = [];
  const entries = Array.from(marks, ([key, stamp]) => ({ pos: key.split(',').map(Number), stamp })).sort(
    (a, b) => a.pos[2] - b.pos[2] || a.pos[0] - b.pos[0],
  );
  for (const {
    pos: [x, , z],
    stamp,
  } of entries) {
    const prev = runs.at(-1);
    if (prev && prev[1] === z && prev[0] + prev[2] === x && prev[3] === stamp) prev[2]++;
    else runs.push([x, z, 1, stamp]);
  }
  return JSON.stringify(runs);
}
export function decodeMarks(encoded: string | undefined, y: number) {
  const result = new Map<string, string>();
  if (encoded)
    try {
      let left = 200000;
      for (const [x, z, n, s] of JSON.parse(encoded)) {
        if (
          ![x, z, n].every(Number.isSafeInteger) ||
          n <= 0 ||
          n > 2048 ||
          typeof s !== 'string' ||
          (left -= n) < 0
        )
          break;
        for (let i = 0; i < n; i++) result.set([x + i, y, z].join(), s);
      }
    } catch {
      return new Map<string, string>();
    }
  return result;
}
