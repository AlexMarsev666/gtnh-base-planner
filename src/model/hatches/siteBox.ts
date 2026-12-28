import { step } from '../geometry';
import type { Vec3 } from '../core/types';
import { FACE_ORDER } from './constants';

/** Dense box of cells (the build's bounding box grown by one block), indexed x fastest, then z, then y. */
export interface Box {
  ox: number;
  oy: number;
  oz: number;
  nx: number;
  ny: number;
  nz: number;
}

export function boxIndex(b: Box, p: Vec3): number {
  const x = p[0] - b.ox;
  const y = p[1] - b.oy;
  const z = p[2] - b.oz;
  if (x < 0 || y < 0 || z < 0 || x >= b.nx || y >= b.ny || z >= b.nz) return -1;
  return (y * b.nz + z) * b.nx + x;
}

/** Index step of one block in each `FACE_ORDER` direction. */
export function boxSteps(b: Box): number[] {
  const { nx, nz } = b;
  return FACE_ORDER.map((d) => {
    const [x, y, z] = step([0, 0, 0], d);
    return (y * nz + z) * nx + x;
  });
}

/**
 * Marks the empty cells of the box that are reachable from outside the build (not a sealed pocket, not
 * underground): a flood fill from a padded corner at ground level. Everything below `ground` (the lowest
 * structure layer) is solid ground.
 */
export function outsideCells(b: Box, solid: Uint8Array, ground: number): Uint8Array {
  const { nx, ny, nz } = b;
  const volume = nx * ny * nz;
  const blocked = solid.slice();
  // The padding layer under the build is ground.
  for (let y = 0; y < Math.min(ny, ground - b.oy); y++) blocked.fill(1, y * nx * nz, (y + 1) * nx * nz);
  const outside = new Uint8Array(volume);
  const queue = new Int32Array(volume);
  let head = 0;
  let tail = 0;
  const start = (Math.max(0, ground - b.oy) * nz + 0) * nx + 0; // padded corner at ground level, never solid
  outside[start] = 1;
  queue[tail++] = start;
  const layer = nx * nz;
  while (head < tail) {
    const i = queue[head++];
    const x = i % nx;
    const z = ((i - x) / nx) % nz;
    const y = (i - x - z * nx) / layer;
    if (x > 0 && !blocked[i - 1] && !outside[i - 1]) ((outside[i - 1] = 1), (queue[tail++] = i - 1));
    if (x < nx - 1 && !blocked[i + 1] && !outside[i + 1]) ((outside[i + 1] = 1), (queue[tail++] = i + 1));
    if (z > 0 && !blocked[i - nx] && !outside[i - nx]) ((outside[i - nx] = 1), (queue[tail++] = i - nx));
    if (z < nz - 1 && !blocked[i + nx] && !outside[i + nx]) ((outside[i + nx] = 1), (queue[tail++] = i + nx));
    if (y > 0 && !blocked[i - layer] && !outside[i - layer])
      ((outside[i - layer] = 1), (queue[tail++] = i - layer));
    if (y < ny - 1 && !blocked[i + layer] && !outside[i + layer])
      ((outside[i + layer] = 1), (queue[tail++] = i + layer));
  }
  return outside;
}
