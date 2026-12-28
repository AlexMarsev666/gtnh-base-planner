import * as THREE from 'three';

export function orbitOffset(theta: number, phi: number, radius: number, out = new THREE.Vector3()) {
  const s = Math.sin(phi);
  return out.set(radius * s * Math.sin(theta), radius * Math.cos(phi), radius * s * Math.cos(theta));
}

const LINE_OFF = 2 ** 20;
const LINE_SPAN = 2 ** 21;

/** Keeps, for every line parallel to axis `a`, only its two extreme points. */
function lineExtremes(points: Iterable<readonly number[]>, a: 0 | 1 | 2): number[][] {
  const [b, c] = a === 0 ? [1, 2] : a === 1 ? [0, 2] : [0, 1];
  const lines = new Map<number, number[][]>();
  for (const p of points) {
    const k = (p[b] + LINE_OFF) * LINE_SPAN + (p[c] + LINE_OFF);
    const e = lines.get(k);
    if (!e) lines.set(k, [[...p], [...p]]);
    else if (p[a] < e[0][a]) e[0] = [...p];
    else if (p[a] > e[1][a]) e[1] = [...p];
  }
  const out: number[][] = [];
  for (const [lo, hi] of lines.values()) {
    if (lo[a] === hi[a]) out.push(lo);
    else out.push(lo, hi);
  }
  return out;
}

/**
 * Corners of unit cells, thinned for `fitView`: a corner strictly between two others on an axis-parallel
 * line is a convex combination of them, and `fitView` only takes maxima of convex functions of the points,
 * so dropping it never changes the fit. Keeps the extremes along x, then z, then y (usually a few hundred
 * points instead of eight per cell).
 */
export function fitPoints(cells: Iterable<readonly [number, number, number]>): THREE.Vector3[] {
  const lines = new Map<number, [number, number]>();
  for (const [x, y, z] of cells) {
    for (let dy = 0; dy < 2; dy++)
      for (let dz = 0; dz < 2; dz++) {
        const k = (y + dy + LINE_OFF) * LINE_SPAN + (z + dz + LINE_OFF);
        const e = lines.get(k);
        if (!e) lines.set(k, [x, x + 1]);
        else {
          if (x < e[0]) e[0] = x;
          if (x + 1 > e[1]) e[1] = x + 1;
        }
      }
  }
  const corners: number[][] = [];
  for (const [k, [x0, x1]] of lines) {
    const y = Math.floor(k / LINE_SPAN) - LINE_OFF;
    const z = (k % LINE_SPAN) - LINE_OFF;
    corners.push([x0, y, z], [x1, y, z]);
  }
  const thinned = lineExtremes(lineExtremes(corners, 2), 1);
  return thinned.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
}

/**
 * Camera target and distance so that every point fits the view when looking from (`theta`, `phi`).
 * The target is shifted sideways so the points are centred on screen. `fill` < 1 leaves a margin
 * (fraction of the half-extent of the view that may be used).
 */
export function fitView(
  points: readonly THREE.Vector3[],
  theta: number,
  phi: number,
  fovDeg: number,
  aspect: number,
  fill = 0.85,
): { target: THREE.Vector3; distance: number } {
  if (points.length === 0) return { target: new THREE.Vector3(), distance: 10 };
  const box = new THREE.Box3().setFromPoints(points as THREE.Vector3[]);
  const target = box.getCenter(new THREE.Vector3());
  const back = orbitOffset(theta, phi, 1); // unit vector towards the camera
  const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const up = new THREE.Vector3().crossVectors(back, right);
  const rel = new THREE.Vector3();

  // Centre the screen-plane extent (orthographic approximation), then solve the perspective distance.
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    rel.subVectors(p, target);
    const x = rel.dot(right);
    const y = rel.dot(up);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  target.addScaledVector(right, (x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2);

  const tanV = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * fill;
  const tanH = tanV * aspect;
  const solveDistance = (): number => {
    let d = 0;
    for (const p of points) {
      rel.subVectors(p, target);
      const z = rel.dot(back);
      d = Math.max(d, z + Math.abs(rel.dot(right)) / tanH, z + Math.abs(rel.dot(up)) / tanV);
    }
    return Math.max(d, 1);
  };
  let d = solveDistance();
  // Perspective makes near points look bigger: re-centre on the projected extent a few times.
  for (let iter = 0; iter < 4; iter++) {
    let a0 = Infinity;
    let a1 = -Infinity;
    let b0 = Infinity;
    let b1 = -Infinity;
    for (const p of points) {
      rel.subVectors(p, target);
      const depth = Math.max(1e-3, d - rel.dot(back));
      const a = rel.dot(right) / depth;
      const b = rel.dot(up) / depth;
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    target.addScaledVector(right, ((a0 + a1) / 2) * d).addScaledVector(up, ((b0 + b1) / 2) * d);
    d = solveDistance();
  }
  // Centring moved the target sideways, possibly off the build (below a long diagonal row, say), and
  // orbit and zoom pivot on it. Slide it along the view ray to the depth of the box centre (the camera
  // stays put), then onto the box itself, and re-solve the distance for that (slightly shifted) view.
  const s = rel.subVectors(box.getCenter(new THREE.Vector3()), target).dot(back);
  if (d - s >= 1) {
    target.addScaledVector(back, s);
    const onBox = box.clampPoint(target, new THREE.Vector3());
    if (!onBox.equals(target)) {
      target.copy(onBox);
      d = solveDistance();
    } else d -= s;
  }
  return { target, distance: d };
}
