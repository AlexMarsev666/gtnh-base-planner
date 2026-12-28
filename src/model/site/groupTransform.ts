import { rotateDir, rotatedSize } from '../geometry';
import type { Rotation, Vec3 } from '../core/types';
import type { MultiblockDef, Unit } from '../multiblock/types';
import type { SiteHatch } from './group';

/**
 * Place a local point of a group of local size `size` on the site: turn it `r` times, then move it (along the
 * ground by `origin`, upwards by `elevation`).
 */
export function groupPoint(p: Vec3, size: Vec3, r: Rotation, origin: [number, number], elevation = 0): Vec3 {
  let [x, y, z] = p;
  let sx = size[0];
  let sz = size[2];
  for (let i = 0; i < r; i++) {
    const nx = sz - 1 - z;
    z = x;
    x = nx;
    [sx, sz] = [sz, sx];
  }
  return [x + origin[0], y + elevation, z + origin[1]];
}

/** Size of the group's bounding box after rotation. */
export function rotatedGroupSize(size: Vec3, r: Rotation): Vec3 {
  return r % 2 === 0 ? size : [size[2], size[1], size[0]];
}

/** A unit of a group, placed on the site (see `groupPoint`). */
export function placeUnit(
  def: MultiblockDef,
  u: Unit,
  size: Vec3,
  r: Rotation,
  origin: [number, number],
  elevation = 0,
): Unit {
  const s = rotatedSize(def, u.rotation);
  const a = groupPoint(u.origin, size, r, origin, elevation);
  const b = groupPoint(
    [u.origin[0] + s[0] - 1, u.origin[1], u.origin[2] + s[2] - 1],
    size,
    r,
    origin,
    elevation,
  );
  return {
    id: u.id,
    origin: [Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])],
    rotation: ((u.rotation + r) % 4) as Rotation,
    ...(u.variant ? { variant: u.variant } : {}),
  };
}

export function placeHatch(
  h: SiteHatch,
  size: Vec3,
  r: Rotation,
  origin: [number, number],
  elevation = 0,
): SiteHatch {
  const out: SiteHatch = {
    ...h,
    cell: groupPoint(h.cell, size, r, origin, elevation),
    face: rotateDir(h.face, r),
  };
  if (h.blocked) out.blocked = h.blocked.map((d) => rotateDir(d, r));
  return out;
}
