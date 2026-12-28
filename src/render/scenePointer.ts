import * as THREE from 'three';
import type { SceneModel, Voxel } from '../model/render/types';
import type { PipeBatch } from './pipes';
import type { RendererOptions } from './renderer';
import { choosePick, type PickHit } from './pick';
const Y_AXIS = new THREE.Vector3(0, 1, 0);
export interface VoxelBatch {
  mesh: THREE.InstancedMesh;
  /** Instance id -> index into `model.voxels`. */
  indices: number[];
  kind: Voxel['kind'];
  conflict: boolean;
  /** A single material when all six faces match (one draw call instead of six). */
  baseMaterials: THREE.Material | THREE.Material[];
  /** Drawn see-through (glass): a click goes on to what is behind it, like for a faded block. */
  glass: boolean;
}

interface Targets {
  model: SceneModel | null;
  batches: VoxelBatch[];
  pipeBatches: PipeBatch[];
  selected: ReadonlySet<number>;
}

interface PointerContext {
  targets: () => Targets;
  isFaded: (batch: VoxelBatch) => boolean;
  offset: (dx: number, dz: number) => void;
  requestRender: () => void;
  cancelDrag: () => void;
}

export function createScenePointer(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  options: RendererOptions,
  { targets, isFaded, offset, requestRender, cancelDrag }: PointerContext,
) {
  let dragEnabled = false;
  /** A drag of the selection: the ground plane at the grabbed height, where it was grabbed, the offset. */
  let drag: { plane: THREE.Plane; start: THREE.Vector3; dx: number; dz: number } | null = null;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  /** Aim the ray through the pointer; false when the canvas has no size. */
  function aim(e: PointerEvent): boolean {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return true;
  }

  interface Found {
    hit: THREE.Intersection;
    pipes?: PipeBatch;
    voxels?: VoxelBatch;
  }

  /** What the (already aimed) ray hits: the nearest solid thing, else the nearest faded one. */
  function hitsUnderPointer(): Found | undefined {
    const { batches, pipeBatches } = targets();
    const hits: (Found & PickHit)[] = [];
    for (const hit of raycaster.intersectObjects(
      [...batches.map((b) => b.mesh), ...pipeBatches.map((b) => b.mesh)],
      false,
    )) {
      if (hit.instanceId === undefined) continue;
      const pipes = pipeBatches.find((b) => b.mesh === hit.object);
      if (pipes) {
        hits.push({ hit, pipes, translucent: pipes.dim });
        continue;
      }
      const voxels = batches.find((b) => b.mesh === hit.object);
      if (voxels) hits.push({ hit, voxels, translucent: voxels.glass || isFaded(voxels) });
    }
    return choosePick(hits);
  }

  function startDrag(e: PointerEvent): boolean {
    const { model, selected } = targets();
    if (!dragEnabled || !options.onMoveSelection || !model || selected.size === 0 || !aim(e)) return false;
    const found = hitsUnderPointer();
    const hit = found?.hit;
    const batch = found?.voxels;
    if (!hit || !batch) return false;
    const voxel = model.voxels[batch.indices[hit.instanceId!]];
    if (!voxel.unitIds.some((id) => selected.has(id))) return false;
    const plane = new THREE.Plane(Y_AXIS, -hit.point.y);
    drag = { plane, start: hit.point.clone(), dx: 0, dz: 0 };
    canvas.style.cursor = 'grabbing';
    window.addEventListener('keydown', onDragKey, true);
    return true;
  }

  function moveDrag(e: PointerEvent): void {
    if (!drag || !aim(e)) return;
    const p = raycaster.ray.intersectPlane(drag.plane, new THREE.Vector3());
    if (!p) return;
    const dx = Math.round(p.x - drag.start.x);
    const dz = Math.round(p.z - drag.start.z);
    if (dx === drag.dx && dz === drag.dz) return;
    drag.dx = dx;
    drag.dz = dz;
    offset(dx, dz);
    options.onDragOffset?.([dx, dz]);
    requestRender();
  }

  function endDrag(e: PointerEvent | null, cancelled: boolean): void {
    const d = drag;
    drag = null;
    canvas.style.cursor = '';
    window.removeEventListener('keydown', onDragKey, true);
    options.onDragOffset?.(null);
    if (!d) return;
    if (cancelled || (d.dx === 0 && d.dz === 0)) {
      offset(0, 0);
      requestRender();
      // A press on the selection that did not move is a click.
      if (!cancelled && e) pick(e);
      return;
    }
    options.onMoveSelection?.(d.dx, d.dz);
  }

  /** Escape during a drag puts the selection back. */
  function onDragKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancelDrag();
  }
  function pick(e: PointerEvent): void {
    const { model } = targets();
    if (!options.onPick || !model) return;
    if (!aim(e)) return;
    const found = hitsUnderPointer();
    if (found?.pipes) {
      const id = found.pipes.netIds[found.hit.instanceId!];
      options.onPick([]);
      options.onPickNet?.(id >= 0 ? id : null);
      options.onPickHatch?.(null);
      return;
    }
    if (found?.voxels) {
      const voxel = model.voxels[found.voxels.indices[found.hit.instanceId!]];
      options.onPick([...voxel.unitIds]);
      options.onPickNet?.(null);
      options.onPickHatch?.(voxel.kind === 'hatch' ? voxel.pos : null);
      return;
    }
    options.onPick([]);
    options.onPickNet?.(null);
    options.onPickHatch?.(null);
  }

  return {
    handlers: { onClick: pick, onPressStart: startDrag, onDrag: moveDrag, onDragEnd: endDrag },
    setDragEnabled(on: boolean) {
      dragEnabled = on;
      if (!on) cancelDrag();
    },
    dispose() {
      window.removeEventListener('keydown', onDragKey, true);
      if (drag) canvas.style.cursor = '';
    },
  };
}
