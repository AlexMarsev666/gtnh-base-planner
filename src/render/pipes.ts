import * as THREE from 'three';
import { JUNCTION_COLOR } from '../model/colors';
import { dirVec, key } from '../model/geometry';
import { isCable } from '../model/routing/kinds';
import type { Vec3 } from '../model/core/types';
import type { SceneModel } from '../model/render/types';
import { center, dirVector } from './geometry';

/** Pipe thickness: square like GT pipes, 6/16 of a block (a small pipe). */
const PIPE_WIDTH = 6 / 16;
/** A pipe junction block is a little thicker than the pipes that merge into it. */
const JUNCTION_WIDTH = PIPE_WIDTH * 1.35;
/** Cable thickness: thinner than pipes (a 2x GT cable), so the two read apart at a glance. */
const CABLE_WIDTH = 3 / 16;
/** Flow arrows: wider than a pipe so they show around it, and their speed (blocks per second). */
const FLOW_RADIUS = 0.25;
const FLOW_LENGTH = 0.34;
const FLOW_SPEED = 1.2;
const DIM_OPACITY = 0.14;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

interface PipePart {
  color: string;
  /** Section scale relative to PIPE_WIDTH. */
  w: number;
  net: number;
  dim: boolean;
}

export interface PipeBatch {
  mesh: THREE.InstancedMesh;
  netIds: number[];
  dim: boolean;
}

/**
 * Pipes as square beams through cell centres, like GT pipes. Straight runs are merged into one beam; each
 * beam reaches half a pipe width past its end cells, so bends and junctions close into solid corners.
 * A path of a single cell is a cube. Cables (energy, dynamo) use the same shapes, thinner.
 */
function collectParts(m: SceneModel) {
  const segments: (PipePart & { a: THREE.Vector3; b: THREE.Vector3 })[] = [];
  const cubes: (PipePart & { p: THREE.Vector3 })[] = [];
  const steps: { a: THREE.Vector3; d: THREE.Vector3; q: THREE.Quaternion; color: string }[] = [];
  const junctions = m.junctions ?? [];
  const joinCells = new Set(junctions.map((j) => key(j.cell)));
  const joinHatches = new Set(junctions.map((j) => key(j.hatch)));
  /** Beams that end at a junction stop at the face of its cube (a hair inside, so no gap shows). */
  const junctionReach = JUNCTION_WIDTH / 2 - 0.005;
  m.pipes?.forEach((net, ni) => {
    const color = net.color ?? m.colors[net.kind];
    const netId = net.id ?? -1 - ni;
    const dim = !!net.dim;
    const w = isCable(net.kind) ? CABLE_WIDTH / PIPE_WIDTH : 1;
    const half = (PIPE_WIDTH * w) / 2;
    /** A beam from `a` to `b`, lengthened by `extA` / `extB` beyond them. */
    const beam = (a: THREE.Vector3, b: THREE.Vector3, extA: number, extB: number): void => {
      const dir = new THREE.Vector3().subVectors(b, a).normalize();
      segments.push({
        a: a.clone().addScaledVector(dir, -extA),
        b: b.clone().addScaledVector(dir, extB),
        color,
        w,
        net: netId,
        dim,
      });
    };
    const cells = new Set<string>();
    for (const path of net.paths) {
      path.forEach((p) => cells.add(key(p)));
      const pts = path.map(center);
      const joined = (p: Vec3): boolean => joinCells.has(key(p));
      if (pts.length === 1 && !joined(path[0])) cubes.push({ p: pts[0], color, w, net: netId, dim });
      let start = 0;
      for (let i = 1; i < pts.length; i++) {
        const last = i === pts.length - 1;
        const bend =
          !last &&
          new THREE.Vector3()
            .subVectors(pts[i], pts[i - 1])
            .normalize()
            .distanceTo(new THREE.Vector3().subVectors(pts[i + 1], pts[i]).normalize()) > 1e-6;
        if (last || bend) {
          beam(
            pts[start],
            pts[i],
            joined(path[start]) ? -junctionReach : half,
            joined(path[i]) ? -junctionReach : half,
          );
          start = i;
        }
      }
    }
    // Stubs from each hatch face to the pipe cell in front of it (starting at the face, not inside it).
    for (const h of m.hatches) {
      if (h.net !== undefined && net.id !== undefined ? h.net !== net.id : h.kind !== net.kind) continue;
      const v = dirVec(h.face);
      const front: Vec3 = [h.cell[0] + v[0], h.cell[1] + v[1], h.cell[2] + v[2]];
      if (!cells.has(key(front)) || (joinCells.has(key(front)) && joinHatches.has(key(h.cell)))) continue;
      beam(center(h.cell).addScaledVector(dirVector(h.face), 0.5), center(front), 0, half);
    }
    if (!dim)
      for (const [a, b] of net.flows ?? []) {
        const pa = center(a);
        const d = center(b).sub(pa);
        steps.push({
          a: pa,
          d,
          q: new THREE.Quaternion().setFromUnitVectors(Y_AXIS, d.clone().normalize()),
          color,
        });
      }
  });
  // One neutral block where the nets of a multi-item hatch merge, and one stub from it to the hatch face.
  for (const j of junctions) {
    const p = center(j.cell);
    cubes.push({ p, color: JUNCTION_COLOR, w: JUNCTION_WIDTH / PIPE_WIDTH, net: -1, dim: !!j.dim });
    segments.push({
      a: center(j.hatch).addScaledVector(dirVector(j.face), 0.5),
      b: p.clone().addScaledVector(dirVector(j.face), junctionReach),
      color: JUNCTION_COLOR,
      w: 1,
      net: -1,
      dim: !!j.dim,
    });
  }
  return { segments, cubes, steps };
}

/** Shared resources live for the renderer's lifetime. The scene owns each build's instances. */
export function createPipeRenderer() {
  const pipeGeo = new THREE.BoxGeometry(PIPE_WIDTH, 1, PIPE_WIDTH);
  const jointGeo = new THREE.BoxGeometry(PIPE_WIDTH, PIPE_WIDTH, PIPE_WIDTH);
  const pipeMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const pipeDimMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: DIM_OPACITY,
    depthWrite: false,
  });
  const flowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const flowGeo = new THREE.ConeGeometry(FLOW_RADIUS, FLOW_LENGTH, 10);
  const clock = typeof performance === 'undefined' ? () => Date.now() : () => performance.now();

  function build(m: SceneModel, content: THREE.Group) {
    const batches: PipeBatch[] = [];
    const { segments, cubes, steps } = collectParts(m);
    const matrix = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();
    function addBatches<T extends PipePart>(
      parts: T[],
      geometry: THREE.BufferGeometry,
      transform: (part: T) => THREE.Matrix4,
    ) {
      for (const dim of [false, true]) {
        const list = parts.filter((part) => part.dim === dim);
        if (!list.length) continue;
        const mesh = new THREE.InstancedMesh(geometry, dim ? pipeDimMat : pipeMat, list.length);
        list.forEach((part, i) => {
          mesh.setMatrixAt(i, transform(part));
          mesh.setColorAt(i, color.set(part.color));
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
        if (dim) mesh.renderOrder = 1;
        content.add(mesh);
        batches.push({ mesh, netIds: list.map((c) => c.net), dim });
      }
    }
    addBatches(segments, pipeGeo, (s) => {
      const d = new THREE.Vector3().subVectors(s.b, s.a);
      const len = d.length();
      // Beams are axis-aligned, so turning +Y onto the run keeps the square section axis-aligned too.
      q.setFromUnitVectors(Y_AXIS, len > 0 ? d.divideScalar(len) : Y_AXIS);
      return matrix.compose(
        new THREE.Vector3().addVectors(s.a, s.b).multiplyScalar(0.5),
        q,
        scale.set(s.w, len, s.w),
      );
    });
    addBatches(cubes, jointGeo, (c) => matrix.makeScale(c.w, c.w, c.w).setPosition(c.p));
    if (!steps.length) return { batches, updateFlows: null };
    const mesh = new THREE.InstancedMesh(flowGeo, flowMat, steps.length);
    steps.forEach((st, i) => {
      // A lighter shade of the pipe colour reads as "something moving inside".
      mesh.setColorAt(i, color.set(st.color).lerp(new THREE.Color('#ffffff'), 0.55));
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    content.add(mesh);

    const one = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    function updateFlows(flowOn: boolean) {
      const t = flowOn ? ((clock() / 1000) * FLOW_SPEED) % 1 : 0.5;
      steps.forEach((s, i) => {
        p.copy(s.a).addScaledVector(s.d, t);
        mesh.setMatrixAt(i, matrix.compose(p, s.q, one));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }

    return { batches, updateFlows };
  }
  function dispose() {
    for (const resource of [pipeGeo, jointGeo, flowGeo, pipeMat, pipeDimMat, flowMat]) resource.dispose();
  }
  return { build, dispose };
}
