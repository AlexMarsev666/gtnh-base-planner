import * as THREE from 'three';
import { createSiteGround } from './siteGround';
import { createPipeRenderer, type PipeBatch } from './pipes';
import type { Vec3, ViewMode } from '../model/core/types';
import type { SceneModel } from '../model/render/types';
import { DEFAULT_PHI, DEFAULT_THETA, fitPoints, fitView, OrbitControls } from './controls';
import { center, dirVector, disposeObjectTree, visualKey } from './geometry';
import type { BlockVisual, MaterialProvider } from './materials';
import {
  AXIS_COLORS,
  buildGizmo,
  GIZMO_MARGIN_PX,
  GIZMO_PX,
  GIZMO_SPAN,
  sizeLabel,
  textSprite,
} from './overlay';
import { createSelectionLayer } from './selectionLayer';
import { createScenePointer, type VoxelBatch } from './scenePointer';
import { createSimpleProvider } from './simple';

export interface RendererOptions {
  /** Called with the unit ids under the pointer on click (empty array = background or a pipe). */
  onPick?: (unitIds: number[]) => void;
  /** Called on click with the id of the net (`RouteNet.id`) under the pointer, or null. */
  onPickNet?: (netId: number | null) => void;
  /** Called on click with the cell of the hatch block under the pointer, or null when it is something else. */
  onPickHatch?: (cell: Vec3 | null) => void;
  /** Called after a frame when the camera azimuth (`OrbitControls.theta`, radians) changed. */
  onView?: (theta: number) => void;
  /**
   * Dragging the selection (see `setDragEnabled`) ended at a new place: whole blocks along X and Z. The
   * selection outline stays at the new place until the next scene arrives.
   */
  onMoveSelection?: (dx: number, dz: number) => void;
  /** While dragging the selection: the offset so far (null when the drag ends). */
  onDragOffset?: (offset: [number, number] | null) => void;
  /** Called when DETAILED was requested but SIMPLE is drawn instead (the textures could not be loaded). */
  onViewModeFallback?: () => void;
  /** Keep the drawing buffer after compositing so tests can read pixels back. Default false. */
  preserveDrawingBuffer?: boolean;
}

export interface Renderer {
  setScene(model: SceneModel): void;
  setViewMode(mode: ViewMode): Promise<void>;
  setXray(on: boolean): void;
  setSelected(unitIds: number[]): void;
  /** Highlight single cells (the selected hatch); an empty list clears the highlight. */
  setMarkedCells(cells: readonly Vec3[]): void;
  /** Animate flow arrows along nets that carry `flows` (site view). */
  setFlowAnimation(on: boolean): void;
  /** Reset camera to fit the scene. */
  resetView(): void;
  /** Whether pressing on the selection and dragging moves it (site view) instead of orbiting. */
  setDragEnabled(on: boolean): void;
  /** Aim at a box (inclusive min, exclusive max, in blocks), keeping the camera angles. */
  frameBox(min: Vec3, max: Vec3): void;
  /**
   * Pixels of the canvas covered on the left (the outline), the right and at the bottom (a drawer or
   * sheet): the view is shifted so the scene centres in the part left free.
   */
  setInset(left: number, right: number, bottom: number, top: number): void;
  resize(): void;
  dispose(): void;
}

/** Extras for tests and diagnostics; not needed by the UI. */
export interface RendererDebug {
  /** The view mode actually in use (DETAILED falls back to SIMPLE when unavailable). */
  readonly viewMode: ViewMode;
  /** Render `frames` frames synchronously (camera slowly orbiting) and return the mean ms per frame. */
  benchmark(frames: number): number;
  /** Draw calls / triangles of the last frame and number of voxel instances. */
  info(): { calls: number; triangles: number; instances: number };
  /** Look from (`theta`, `phi`) (radians, `phi` from straight up) and refit the scene. */
  setAngles(theta: number, phi: number): void;
}

const CASING_XRAY_OPACITY = 0.1;
const CONFLICT_COLOR = '#e5484d';
/** Dimension lines beside the build or site: colours, and gap from the edge (blocks). */
const DIM_COLOR = '#aaa69f';
const DIM_GAP = 1.2;
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * UNIT 6 — Three.js renderer. Must not produce a mirrored image (right-handed, Y up).
 * SIMPLE materials come from `./simple.ts`; DETAILED from `createDetailedProvider()` in `./detailed.ts` (UNIT 7).
 *
 * Rendering is on demand (a frame is drawn only after something changed), voxels are drawn as one
 * InstancedMesh per distinct visual, so a 60-unit plan is a few dozen draw calls.
 */
export function createRenderer(
  canvas: HTMLCanvasElement,
  options: RendererOptions = {},
): Renderer & RendererDebug {
  const gl = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
  });
  gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  gl.setClearColor(0xffffff, 1);
  gl.autoClear = false;
  gl.info.autoReset = false; // count main pass + gizmo together

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d4cf, 2.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.35);
  scene.add(sun);
  scene.add(sun.target);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 5000);
  const content = new THREE.Group();
  const gizmo = buildGizmo();
  const half = GIZMO_SPAN / 2;
  const gizmoCamera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 10);

  // Shared geometries and renderer-owned materials (provider materials are never disposed here).
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const highlights = createSelectionLayer(boxGeo);
  scene.add(content, highlights.selection, highlights.marks);
  // Pipes and markers are a few pixels wide on screen: modest segment counts keep large plans light.
  const discGeo = new THREE.CircleGeometry(0.19, 20);
  const ringGeo = new THREE.RingGeometry(0.19, 0.28, 24);
  const thinRingGeo = new THREE.RingGeometry(0.19, 0.235, 24);
  const pipes = createPipeRenderer();
  const conflictMat = new THREE.MeshLambertMaterial({ color: CONFLICT_COLOR });
  const markerOpts = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const discMat = new THREE.MeshBasicMaterial({ color: 0xffffff, ...markerOpts });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, ...markerOpts });
  const ground = createSiteGround(content);
  const dimMat = new THREE.LineBasicMaterial({ color: DIM_COLOR });
  const ownedMaterials: THREE.Material[] = [conflictMat, discMat, ringMat, dimMat];
  const sharedGeometries = [boxGeo, discGeo, ringGeo, thinRingGeo];

  const simpleProvider = createSimpleProvider();
  let detailedProvider: MaterialProvider | null = null;
  let detailedLoad: Promise<MaterialProvider> | null = null;
  let provider: MaterialProvider = simpleProvider;
  let modeRequest = 0;

  let model: SceneModel | null = null;
  /** Points `fit` frames (see `scenePoints`), computed once per scene. */
  let points: THREE.Vector3[] = scenePoints(null);
  let batches: VoxelBatch[] = [];
  /** Pipe meshes and the net id of each instance, for picking. */
  let pipeBatches: PipeBatch[] = [];
  let updateFlows: ((on: boolean) => void) | null = null;
  let flowOn = true;
  let selected = new Set<number>();
  let marked: readonly Vec3[] = [];
  let xray = false;
  const xrayMaterials = new Map<string, THREE.Material>();
  let fittedBoundsKey = '';
  let autoFit = true;
  let disposed = false;
  let frame = 0;
  let reportedTheta = NaN;
  let width = 0;
  let height = 0;
  let inset = { left: 0, right: 0, bottom: 0, top: 0 };

  const pointer = createScenePointer(canvas, camera, options, {
    targets: () => ({ model, selected, batches, pipeBatches }),
    isFaded,
    offset: highlights.offset,
    requestRender,
    cancelDrag: () => controls.cancelDrag(),
  });
  const controls = new OrbitControls(canvas, camera, { onChange: requestRender, ...pointer.handlers });
  const stopAutoFit = (): void => {
    autoFit = false;
  };
  canvas.addEventListener('pointerdown', stopAutoFit);
  canvas.addEventListener('wheel', stopAutoFit, { passive: true });

  // Rendering is on demand, so a restored context needs one explicit redraw.
  const onContextLost = (e: Event): void => e.preventDefault(); // lets the browser restore the context
  const onContextRestored = (): void => requestRender();
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => resize());
  resizeObserver?.observe(canvas);

  // ---------------------------------------------------------------- frame

  function requestRender(): void {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
      // Flow arrows keep moving: draw again next frame while they are shown and the page is visible.
      if (updateFlows && flowOn && !(typeof document !== 'undefined' && document.hidden)) requestRender();
    });
  }

  /** Camera and view the labels were last laid out for. */
  let labelView = '';

  /**
   * Hides labels that would cover a more important one on screen: dimensions first, then group names
   * (in scene order), then ports. Runs again whenever the camera or the view size changes, so zooming in
   * brings back the labels that have room.
   */
  function declutterLabels(): void {
    const sprites = content.children.filter(
      (c): c is THREE.Sprite => c instanceof THREE.Sprite && !!c.userData.label,
    );
    const view = `${camera.matrixWorld.elements.join(',')}|${width}|${height}|${sprites.length}`;
    if (view === labelView || width === 0 || height === 0) return;
    labelView = view;
    const kept: [number, number, number, number][] = [];
    const v = new THREE.Vector3();
    const order = sprites
      .map((sp, i) => ({ sp, i, pr: (sp.userData.label as { priority?: number }).priority ?? 0 }))
      .sort((a, b) => b.pr - a.pr || a.i - b.i);
    for (const { sp } of order) {
      const label = sp.userData.label as { cssH: number; aspect: number };
      v.copy(sp.position).project(camera);
      if (v.z < -1 || v.z > 1) {
        sp.visible = false;
        continue;
      }
      const x = ((v.x + 1) / 2) * width;
      const y = ((1 - v.y) / 2) * height;
      // The text box, without most of the transparent margin around it.
      const hw = (label.cssH * label.aspect) / 2 - 4;
      const hh = label.cssH * 0.34;
      const box: [number, number, number, number] = [x - hw, y - hh, x + hw, y + hh];
      sp.visible = !kept.some((k) => box[0] < k[2] && box[2] > k[0] && box[1] < k[3] && box[3] > k[1]);
      if (sp.visible) kept.push(box);
    }
  }

  function draw(): void {
    if (disposed) return;
    updateFlows?.(flowOn);
    gl.info.reset();
    camera.updateMatrixWorld();
    declutterLabels();
    // Light follows the camera a little (from its upper right) so the visible faces stay readable.
    const offset = camera.position.clone().sub(controls.target);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    sun.position
      .copy(controls.target)
      .add(offset)
      .addScaledVector(right, offset.length() * 0.6);
    sun.position.y += offset.length() * 0.8;
    sun.target.position.copy(controls.target);

    gl.setViewport(0, 0, width, height);
    gl.clear();
    gl.render(scene, camera);

    gizmoCamera.quaternion.copy(camera.quaternion);
    gizmoCamera.position.set(0, 0, 4).applyQuaternion(camera.quaternion);
    gl.clearDepth();
    gl.setViewport(GIZMO_MARGIN_PX + inset.left, GIZMO_MARGIN_PX, GIZMO_PX, GIZMO_PX);
    gl.render(gizmo, gizmoCamera);
    gl.setViewport(0, 0, width, height);

    if (options.onView && controls.theta !== reportedTheta) {
      reportedTheta = controls.theta;
      options.onView(reportedTheta);
    }
  }

  function resize(): void {
    if (disposed) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0 || (w === width && h === height)) return;
    width = w;
    height = h;
    gl.setSize(w, h, false);
    camera.aspect = w / h;
    applyInset();
    for (const child of content.children) if (child instanceof THREE.Sprite) sizeLabel(child, h, camera.fov);
    if (autoFit && model) fit(false);
    requestRender();
  }

  // ---------------------------------------------------------------- camera

  /** The corners of every occupied cell (voxels and pipe cells) that can affect the fit. */
  function scenePoints(m: SceneModel | null): THREE.Vector3[] {
    function* cells(): Generator<Vec3> {
      if (m?.site) {
        yield [0, 0, 0];
        yield [m.site.size[0] - 1, 0, m.site.size[1] - 1];
      }
      // One more block south and east of the dimensioned area keeps its lines in view.
      if (m?.dimensions) {
        const { max, y } = m.dimensions;
        const more = Math.ceil(DIM_GAP);
        yield [Math.ceil(max[0]) - 1 + more, Math.floor(y), Math.ceil(max[1]) - 1 + more];
      }
      for (const v of m?.voxels ?? []) yield v.pos;
      for (const net of m?.pipes ?? []) for (const path of net.paths) yield* path;
    }
    const out = fitPoints(cells());
    return out.length > 0 ? out : fitPoints([[0, 0, 0]]);
  }

  /** Field of view and aspect of the part of the canvas an open outline, drawer or sheet leaves free. */
  function visibleView(): { fov: number; aspect: number } {
    if (width === 0 || height === 0) return { fov: camera.fov, aspect: camera.aspect };
    const w = Math.max(1, width - inset.left - inset.right);
    const h = Math.max(1, height - inset.top - inset.bottom);
    const half = THREE.MathUtils.degToRad(camera.fov) / 2;
    const fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) * (h / height)));
    return { fov, aspect: w / h };
  }

  /** Aim the camera at the whole scene. `keepAngles` keeps the user's rotation. */
  function fit(keepAngles: boolean): void {
    const r = Math.max(1, new THREE.Box3().setFromPoints(points).getSize(new THREE.Vector3()).length() / 2);
    const theta = keepAngles ? controls.theta : DEFAULT_THETA;
    const phi = keepAngles ? controls.phi : DEFAULT_PHI;
    const view = visibleView();
    const { target, distance: dist } = fitView(points, theta, phi, view.fov, view.aspect);
    // Zoom range is 0.05x .. 8x the fitted distance (see OrbitControls.setHome).
    camera.near = Math.max(0.05, Math.min(r * 0.01, dist * 0.02));
    camera.far = dist * 10 + r * 4;
    camera.updateProjectionMatrix();
    controls.setHome(target, dist, keepAngles);
    controls.reset();
  }

  // ---------------------------------------------------------------- scene building

  function clearContent(): void {
    for (const child of [...content.children]) {
      content.remove(child);
      if (child instanceof THREE.InstancedMesh) child.dispose();
      else if (child instanceof THREE.Sprite) {
        child.material.map?.dispose();
        child.material.dispose();
      } else if (child instanceof THREE.LineSegments || child instanceof THREE.Mesh) child.geometry.dispose();
    }
    batches = [];
    pipeBatches = [];
    updateFlows = null;
    for (const m of xrayMaterials.values()) m.dispose();
    xrayMaterials.clear();
  }

  function xrayMaterial(base: THREE.Material, opacity: number): THREE.Material {
    const k = `${base.uuid}|${opacity}`;
    let m = xrayMaterials.get(k);
    if (!m) {
      m = base.clone();
      m.transparent = true;
      m.opacity = opacity;
      m.depthWrite = false;
      xrayMaterials.set(k, m);
    }
    return m;
  }

  /** X-ray fades the casings; controllers, hatches and conflicts stay solid so they can be found. */
  function isFaded(b: { conflict: boolean; kind: string }): boolean {
    return xray && !(b.conflict || b.kind === 'hatch' || b.kind === 'controller');
  }

  function applyXray(): void {
    for (const b of batches) {
      if (!isFaded(b)) {
        b.mesh.material = b.baseMaterials;
        b.mesh.renderOrder = 0;
        continue;
      }
      const base = b.baseMaterials;
      b.mesh.material = Array.isArray(base)
        ? base.map((m) => xrayMaterial(m, CASING_XRAY_OPACITY))
        : xrayMaterial(base, CASING_XRAY_OPACITY);
      b.mesh.renderOrder = 1;
    }
  }

  function buildVoxels(m: SceneModel): void {
    const groups = new Map<string, number[]>();
    m.voxels.forEach((v, i) => {
      const k = visualKey(v);
      const list = groups.get(k);
      if (list) list.push(i);
      else groups.set(k, [i]);
    });
    const matrix = new THREE.Matrix4();
    for (const indices of groups.values()) {
      const first = m.voxels[indices[0]];
      const visual: BlockVisual = {
        blockId: first.blockId,
        kind: first.kind,
        facing: first.facing,
        hatchKind: first.hatchKind,
        baseBlockId: first.baseBlockId,
      };
      const conflict = !!first.conflict;
      const faces = conflict ? [conflictMat] : provider.materials(visual, m.colors);
      const baseMaterials = faces.every((f) => f === faces[0]) ? faces[0] : faces;
      const mesh = new THREE.InstancedMesh(boxGeo, baseMaterials, indices.length);
      indices.forEach((vi, n) => {
        const p = m.voxels[vi].pos;
        mesh.setMatrixAt(n, matrix.makeTranslation(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      content.add(mesh);
      const glass = [baseMaterials].flat().some((m) => m.transparent);
      batches.push({ mesh, indices, kind: first.kind, conflict, baseMaterials, glass });
    }
  }

  /**
   * A white ring with a disc in the hatch colour on each hatch's outward face. In DETAILED view a machine's
   * hatches show their own textured front (framed in the kind colour), so they only get a thin ring in that
   * colour, which stays visible around an attached pipe; site markers (resource colours) keep the disc.
   */
  function buildHatchMarkers(m: SceneModel): void {
    const marks =
      m.markers ??
      m.voxels
        .filter((v) => v.kind === 'hatch' && v.facing)
        .map((v) => ({
          pos: v.pos,
          face: v.facing!,
          color: v.hatchKind ? m.colors[v.hatchKind] : '#ffffff',
        }));
    if (marks.length === 0) return;
    const ringOnly = !m.markers && provider.mode === 'detailed';
    const rings = new THREE.InstancedMesh(ringOnly ? thinRingGeo : ringGeo, ringMat, marks.length);
    if (ringOnly) {
      const matrix = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const one = new THREE.Vector3(1, 1, 1);
      const color = new THREE.Color();
      marks.forEach((v, i) => {
        const n = dirVector(v.face);
        q.setFromUnitVectors(Z_AXIS, n);
        rings.setMatrixAt(i, matrix.compose(center(v.pos).addScaledVector(n, 0.502), q, one));
        rings.setColorAt(i, color.set(v.color));
      });
      rings.instanceMatrix.needsUpdate = true;
      if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
      rings.computeBoundingSphere();
      content.add(rings);
      return;
    }
    const discs = new THREE.InstancedMesh(discGeo, discMat, marks.length);
    const matrix = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const color = new THREE.Color();
    marks.forEach((v, i) => {
      const n = dirVector(v.face);
      q.setFromUnitVectors(Z_AXIS, n);
      matrix.compose(center(v.pos).addScaledVector(n, 0.502), q, one);
      discs.setMatrixAt(i, matrix);
      rings.setMatrixAt(i, matrix);
      discs.setColorAt(i, color.set(v.color));
    });
    for (const mesh of [discs, rings]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      content.add(mesh);
    }
    if (discs.instanceColor) discs.instanceColor.needsUpdate = true;
  }

  /**
   * Grey dimension lines beside the south edge (width, along X) and the east edge (depth, along Z), the
   * sides the default camera looks at, each with end ticks and its label in the middle.
   */
  function buildDimensions(m: SceneModel): void {
    if (!m.dimensions) return;
    const { min, max, labels } = m.dimensions;
    const [widthText, depthText] = labels;
    const [x0, z0] = min;
    const [x1, z1] = max;
    const y = m.dimensions.y + 0.003;
    const g = DIM_GAP;
    const tick = 0.35;
    const zs = z1 + g;
    const xe = x1 + g;
    // prettier-ignore
    const lines = [
      x0, y, zs, x1, y, zs,
      x0, y, z1 + 0.15, x0, y, zs + tick,
      x1, y, z1 + 0.15, x1, y, zs + tick,
      xe, y, z0, xe, y, z1,
      x1 + 0.15, y, z0, xe + tick, y, z0,
      x1 + 0.15, y, z1, xe + tick, y, z1,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    content.add(new THREE.LineSegments(geo, dimMat));
    // Coloured like the gizmo axis they measure.
    const widthLabel = textSprite(widthText, undefined, false, AXIS_COLORS.x);
    widthLabel.position.set((x0 + x1) / 2, y, zs);
    const depthLabel = textSprite(depthText, undefined, false, AXIS_COLORS.z);
    depthLabel.position.set(xe, y, (z0 + z1) / 2);
    for (const l of [widthLabel, depthLabel]) {
      sizeLabel(l, height, camera.fov);
      l.userData.label.priority = 2;
    }
    content.add(widthLabel, depthLabel);
  }

  function buildLabels(m: SceneModel): void {
    for (const l of m.labels ?? []) {
      const sprite = textSprite(l.text, l.color, !!l.small);
      sprite.position.set(l.pos[0], l.pos[1], l.pos[2]);
      sizeLabel(sprite, height, camera.fov);
      // Group names before port names.
      sprite.userData.label.priority = l.small ? 0 : 1;
      content.add(sprite);
    }
  }

  function rebuild(): void {
    labelView = '';
    clearContent();
    ground.build(model, provider);
    if (model) {
      buildDimensions(model);
      buildVoxels(model);
      buildHatchMarkers(model);
      if (model.pipes?.length) {
        const result = pipes.build(model, content);
        pipeBatches = result.batches;
        updateFlows = result.updateFlows;
        updateFlows?.(flowOn);
      }
      buildLabels(model);
    }
    applyXray();
    highlights.showUnits(model, selected);
    highlights.showCells(marked);
    requestRender();
  }

  function applyInset(): void {
    // Shift the view window so the scene centres in the uncovered part of the canvas.
    if (inset.left > 0 || inset.right > 0 || inset.bottom > 0 || inset.top > 0)
      camera.setViewOffset(
        width,
        height,
        (inset.right - inset.left) / 2,
        (inset.bottom - inset.top) / 2,
        width,
        height,
      );
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- public API

  const api: Renderer & RendererDebug = {
    get viewMode() {
      return provider.mode;
    },

    setScene(next) {
      if (disposed) return;
      model = next;
      points = scenePoints(next);
      rebuild();
      const box = new THREE.Box3().setFromPoints(points);
      const boundsKey = `${box.min.toArray()}|${box.max.toArray()}`;
      if (boundsKey !== fittedBoundsKey) {
        const first = fittedBoundsKey === '';
        fittedBoundsKey = boundsKey;
        fit(!first && !autoFit);
      }
    },

    async setViewMode(mode) {
      const request = ++modeRequest;
      let next: MaterialProvider = simpleProvider;
      if (mode === 'detailed') {
        // One shared load, so quick toggles never create (and leak) a second provider.
        detailedLoad ??= (async () => {
          const mod = await import('./detailed');
          const p = mod.createDetailedProvider();
          try {
            await p.load();
          } catch (err) {
            p.dispose();
            throw err;
          }
          if (disposed) p.dispose();
          else detailedProvider = p;
          return p;
        })();
        try {
          next = await detailedLoad;
        } catch (err) {
          detailedLoad = null; // allow a retry later
          console.warn('DETAILED view is unavailable, falling back to SIMPLE.', err);
          next = simpleProvider;
          if (!disposed && request === modeRequest) options.onViewModeFallback?.();
        }
      }
      if (disposed || request !== modeRequest || next === provider) return;
      provider = next;
      rebuild();
    },

    setXray(on) {
      if (xray === on) return;
      xray = on;
      applyXray();
      requestRender();
    },

    setSelected(unitIds) {
      // The same selection again (e.g. a new build of the same group) keeps a dragged outline in place.
      if (unitIds.length === selected.size && unitIds.every((id) => selected.has(id))) return;
      selected = new Set(unitIds);
      highlights.showUnits(model, selected);
      requestRender();
    },

    setMarkedCells(cells) {
      if (cells.length === marked.length && cells.every((c, i) => c.every((n, a) => n === marked[i][a])))
        return;
      marked = cells.map((c) => [...c] as Vec3);
      highlights.showCells(marked);
      requestRender();
    },

    setFlowAnimation(on) {
      if (flowOn === on) return;
      flowOn = on;
      requestRender();
    },

    resetView() {
      autoFit = true;
      fit(false);
    },

    resize,

    setDragEnabled: pointer.setDragEnabled,

    frameBox(min, max) {
      if (disposed) return;
      const pts = fitPoints([
        [min[0], min[1], min[2]],
        [max[0] - 1, max[1] - 1, max[2] - 1],
      ]);
      const view = visibleView();
      const { target, distance } = fitView(pts, controls.theta, controls.phi, view.fov, view.aspect, 0.35);
      autoFit = false;
      controls.target.copy(target);
      controls.radius = distance;
      controls.update();
    },

    setInset(left, right, bottom, top) {
      const next = {
        left: Math.max(0, Math.round(left)),
        right: Math.max(0, Math.round(right)),
        bottom: Math.max(0, Math.round(bottom)),
        top: Math.max(0, Math.round(top)),
      };
      if (
        next.left === inset.left &&
        next.right === inset.right &&
        next.bottom === inset.bottom &&
        next.top === inset.top
      )
        return;
      inset = next;
      if (width > 0 && height > 0) applyInset();
      labelView = '';
      requestRender();
    },

    benchmark(frames) {
      const theta = controls.theta;
      const pixel = new Uint8Array(4);
      const ctx = gl.getContext();
      const t0 = performance.now();
      for (let i = 0; i < frames; i++) {
        controls.theta = theta + (i / Math.max(1, frames)) * Math.PI * 2;
        controls.update();
        draw();
        ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel);
      }
      const ms = (performance.now() - t0) / Math.max(1, frames);
      controls.theta = theta;
      controls.update();
      return ms;
    },

    setAngles(theta, phi) {
      autoFit = false;
      controls.theta = theta;
      controls.phi = phi;
      fit(true);
    },

    info() {
      return {
        calls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        instances: batches.reduce((n, b) => n + b.indices.length, 0),
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      resizeObserver?.disconnect();
      pointer.dispose();
      controls.dispose();
      canvas.removeEventListener('pointerdown', stopAutoFit);
      canvas.removeEventListener('wheel', stopAutoFit);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      clearContent();
      highlights.dispose();
      ground.dispose();
      for (const g of sharedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
      pipes.dispose();
      disposeObjectTree(gizmo);
      simpleProvider.dispose();
      detailedProvider?.dispose();
      gl.dispose();
    },
  };

  resize();
  requestRender();
  return api;
}
