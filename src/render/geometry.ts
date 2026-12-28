import * as THREE from 'three';
import { dirVec } from '../model/geometry';
import type { Dir, Vec3 } from '../model/core/types';
import type { Voxel } from '../model/render/types';

/** Small geometry and disposal helpers shared by the renderer's scene builders. */

export function dirVector(d: Dir): THREE.Vector3 {
  const v = dirVec(d);
  return new THREE.Vector3(v[0], v[1], v[2]);
}

export function center(p: Vec3): THREE.Vector3 {
  return new THREE.Vector3(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5);
}

/** Line segment endpoints (x, y, z of each) of the 12 edges of every box. */
export function boxEdges(boxes: readonly THREE.Box3[]): number[] {
  const positions: number[] = [];
  const corner = (b: THREE.Box3, i: number): number[] => [
    i & 1 ? b.max.x : b.min.x,
    i & 2 ? b.max.y : b.min.y,
    i & 4 ? b.max.z : b.min.z,
  ];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ]; // prettier-ignore
  for (const b of boxes) for (const [a, c] of edges) positions.push(...corner(b, a), ...corner(b, c));
  return positions;
}

export function visualKey(v: Voxel): string {
  return `${v.blockId}|${v.kind}|${v.hatchKind ?? ''}|${v.facing ?? ''}|${v.baseBlockId ?? ''}|${v.conflict ? 1 : 0}`;
}

/** Device pixels per CSS pixel the canvas is drawn at (the same cap as the WebGL renderer). */
export function pixelRatio(): number {
  return Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2);
}

/** Disposes every geometry, material and texture in an object tree (scene-owned content only). */
export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (m as THREE.SpriteMaterial).map?.dispose();
      m.dispose();
    }
  });
}
