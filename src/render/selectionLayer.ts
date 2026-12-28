import * as THREE from 'three';
import type { Vec3 } from '../model/core/types';
import type { SceneModel } from '../model/render/types';
import { boxEdges, center } from './geometry';

const SELECT_TINT = '#3b82f6';
const SELECT_LINE = '#111111';

/** Own the highlight instances and outlines. The unit cube is shared with the renderer. */
export function createSelectionLayer(boxGeo: THREE.BoxGeometry) {
  const selection = new THREE.Group();
  const marks = new THREE.Group();
  const tintMat = new THREE.MeshBasicMaterial({
    color: SELECT_TINT,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const lineMat = new THREE.LineBasicMaterial({ color: SELECT_LINE });
  function disposeGroup(group: THREE.Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      if (child instanceof THREE.InstancedMesh) child.dispose();
      else if (child instanceof THREE.LineSegments) child.geometry.dispose();
    }
  }

  function draw(group: THREE.Group, cells: readonly Vec3[], boxes: THREE.Box3[], scale: number) {
    const tint = new THREE.InstancedMesh(boxGeo, tintMat, cells.length);
    const matrix = new THREE.Matrix4().makeScale(scale, scale, scale);
    cells.forEach((cell, i) => tint.setMatrixAt(i, matrix.setPosition(center(cell))));
    tint.instanceMatrix.needsUpdate = true;
    tint.computeBoundingSphere();
    tint.renderOrder = 2;
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(boxEdges(boxes), 3));
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    lines.renderOrder = 3;
    group.add(tint, lines);
  }

  function offset(dx: number, dz: number) {
    selection.position.set(dx, 0, dz);
    marks.position.set(dx, 0, dz);
  }

  function showUnits(model: SceneModel | null, selected: ReadonlySet<number>) {
    disposeGroup(selection);
    offset(0, 0);
    if (!model || selected.size === 0) return;
    const voxels = model.voxels.filter((v) => v.unitIds.some((id) => selected.has(id)));
    if (voxels.length === 0) return;

    // One outline box per selected unit around its cells.
    const boxes = new Map<number, THREE.Box3>();
    for (const v of voxels)
      for (const id of v.unitIds) {
        if (!selected.has(id)) continue;
        let b = boxes.get(id);
        if (!b) boxes.set(id, (b = new THREE.Box3()));
        b.expandByPoint(new THREE.Vector3(...v.pos)).expandByPoint(center(v.pos).addScalar(0.5));
      }
    for (const box of boxes.values()) box.expandByScalar(0.035);
    draw(
      selection,
      voxels.map((v) => v.pos),
      [...boxes.values()],
      1.03,
    );
  }

  function showCells(marked: readonly Vec3[]) {
    disposeGroup(marks);
    if (!marked.length) return;
    const boxes = marked.map((c) =>
      new THREE.Box3(new THREE.Vector3(...c), center(c).addScalar(0.5)).expandByScalar(0.06),
    );
    draw(marks, marked, boxes, 1.1);
  }

  function dispose() {
    disposeGroup(selection);
    disposeGroup(marks);
    tintMat.dispose();
    lineMat.dispose();
  }
  return { selection, marks, offset, showUnits, showCells, dispose };
}
