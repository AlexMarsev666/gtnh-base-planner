import * as THREE from 'three';
import { orbitOffset } from './cameraFit';

export { fitPoints, fitView, orbitOffset } from './cameraFit';

/**
 * Minimal orbit controls (no three/examples dependency).
 * - Left drag: rotate. Right / middle drag or Shift + left drag: pan.
 * - Wheel (and trackpad pinch): zoom. Two fingers: pinch zoom + pan.
 * - Double click: reset to the home view.
 * - A press released without moving (single pointer) is reported through `onClick`.
 *
 * Camera placement uses spherical coordinates around `target`: `theta` is the azimuth measured from +Z
 * towards +X, `phi` the polar angle from +Y. With the defaults the camera sits south-east and above,
 * so +X points right/towards the viewer, +Z left/towards the viewer and +Y up (right-handed, not mirrored).
 */

export const DEFAULT_THETA = Math.PI / 4;
export const DEFAULT_PHI = 0.95;
const MIN_PHI = 0.05;
const MAX_PHI = Math.PI - 0.05;
const CLICK_SLOP_PX = 5;

export interface OrbitHome {
  target: THREE.Vector3;
  radius: number;
  theta: number;
  phi: number;
}

export interface OrbitControlsOptions {
  onChange: () => void;
  onClick?: (event: PointerEvent) => void;
  /**
   * A primary-button press (no Shift) is about to start. Return true to take the drag over (e.g. to move
   * the object under the pointer): the camera then stays put, `onDrag` follows the pointer and `onDragEnd`
   * ends it (`cancelled` when a second finger, a pointercancel or `cancelDrag` ended it). No click follows.
   */
  onPressStart?: (event: PointerEvent) => boolean;
  onDrag?: (event: PointerEvent) => void;
  onDragEnd?: (event: PointerEvent | null, cancelled: boolean) => void;
}

interface PointerInfo {
  x: number;
  y: number;
}

export class OrbitControls {
  readonly target = new THREE.Vector3();
  radius = 10;
  theta = DEFAULT_THETA;
  phi = DEFAULT_PHI;
  minRadius = 1;
  maxRadius = 1000;
  private home: OrbitHome = {
    target: new THREE.Vector3(),
    radius: 10,
    theta: DEFAULT_THETA,
    phi: DEFAULT_PHI,
  };
  private pointers = new Map<number, PointerInfo>();
  private mode: 'rotate' | 'pan' | 'pinch' | 'drag' | null = null;
  private pinchDist = 0;
  private pinchMid = { x: 0, y: 0 };
  private press: { x: number; y: number; id: number; clickable: boolean } | null = null;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  constructor(
    private readonly dom: HTMLElement,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly options: OrbitControlsOptions,
  ) {
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointercancel', this.onPointerCancel);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('dblclick', this.onDoubleClick);
    dom.addEventListener('contextmenu', this.onContextMenu);
  }

  /** Set the view that `reset()` returns to. `keepAngles` keeps the current rotation. */
  setHome(target: THREE.Vector3, radius: number, keepAngles = false): void {
    this.home = {
      target: target.clone(),
      radius,
      theta: keepAngles ? this.theta : DEFAULT_THETA,
      phi: keepAngles ? this.phi : DEFAULT_PHI,
    };
    this.minRadius = Math.max(0.5, radius * 0.05);
    this.maxRadius = Math.max(50, radius * 8);
  }

  /** End a drag started by `onPressStart` without moving anything (e.g. on Escape). */
  cancelDrag(): void {
    if (this.mode !== 'drag') return;
    this.mode = null;
    this.options.onDragEnd?.(null, true);
  }

  /** Whether a drag started by `onPressStart` is in progress. */
  get dragging(): boolean {
    return this.mode === 'drag';
  }

  reset(): void {
    this.target.copy(this.home.target);
    this.radius = this.home.radius;
    this.theta = this.home.theta;
    this.phi = this.home.phi;
    this.update();
  }

  /** Place the camera from the spherical state and notify. */
  update(): void {
    this.phi = Math.min(MAX_PHI, Math.max(MIN_PHI, this.phi));
    this.radius = Math.min(this.maxRadius, Math.max(this.minRadius, this.radius));
    this.camera.position.copy(this.target).add(orbitOffset(this.theta, this.phi, this.radius, this.tmp));
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
    this.options.onChange();
  }

  rotate(dxPx: number, dyPx: number): void {
    const h = Math.max(1, this.dom.clientHeight);
    this.theta -= (2 * Math.PI * dxPx) / h;
    this.phi -= (Math.PI * dyPx) / h;
    this.update();
  }

  /** Move the target so the scene follows the pointer. */
  pan(dxPx: number, dyPx: number): void {
    const h = Math.max(1, this.dom.clientHeight);
    const worldPerPx = (2 * this.radius * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / h;
    this.camera.updateMatrix();
    const right = this.tmp.setFromMatrixColumn(this.camera.matrix, 0);
    const up = this.tmp2.setFromMatrixColumn(this.camera.matrix, 1);
    this.target.addScaledVector(right, -dxPx * worldPerPx).addScaledVector(up, dyPx * worldPerPx);
    this.update();
  }

  zoom(factor: number): void {
    this.radius *= factor;
    this.update();
  }

  dispose(): void {
    const dom = this.dom;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointercancel', this.onPointerCancel);
    dom.removeEventListener('wheel', this.onWheel);
    dom.removeEventListener('dblclick', this.onDoubleClick);
    dom.removeEventListener('contextmenu', this.onContextMenu);
    this.pointers.clear();
  }

  private pinchState(): { dist: number; mid: { x: number; y: number } } {
    const [a, b] = [...this.pointers.values()];
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  private onPointerDown = (e: PointerEvent): void => {
    try {
      this.dom.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events may not be capturable; controls still work without capture.
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      const pan = e.button === 1 || e.button === 2 || e.shiftKey;
      if (!pan && e.button === 0 && this.options.onPressStart?.(e)) {
        this.mode = 'drag';
        this.press = null;
        return;
      }
      this.mode = pan ? 'pan' : 'rotate';
      this.press = { x: e.clientX, y: e.clientY, id: e.pointerId, clickable: e.button === 0 };
    } else if (this.pointers.size === 2) {
      // A second finger turns a drag into a pinch: the drag is cancelled.
      if (this.mode === 'drag') this.options.onDragEnd?.(e, true);
      this.mode = 'pinch';
      const s = this.pinchState();
      this.pinchDist = s.dist;
      this.pinchMid = s.mid;
      if (this.press) this.press.clickable = false;
    } else if (this.press) {
      this.press.clickable = false;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.press && this.press.id === e.pointerId) {
      if (Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > CLICK_SLOP_PX)
        this.press.clickable = false;
    }
    if (this.mode === 'drag') this.options.onDrag?.(e);
    else if (this.mode === 'rotate') this.rotate(dx, dy);
    else if (this.mode === 'pan') this.pan(dx, dy);
    else if (this.mode === 'pinch' && this.pointers.size >= 2) {
      const s = this.pinchState();
      if (s.dist > 0 && this.pinchDist > 0) this.radius *= this.pinchDist / s.dist;
      const mdx = s.mid.x - this.pinchMid.x;
      const mdy = s.mid.y - this.pinchMid.y;
      this.pinchDist = s.dist;
      this.pinchMid = s.mid;
      this.pan(mdx, mdy); // also calls update()
    }
  };

  private endPointer(e: PointerEvent, allowClick: boolean): void {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.mode === 'drag') {
      this.mode = null;
      this.options.onDragEnd?.(e, !allowClick);
      return;
    }
    const press = this.press;
    if (press && press.id === e.pointerId) {
      this.press = null;
      if (allowClick && press.clickable && this.pointers.size === 0) this.options.onClick?.(e);
    }
    if (this.pointers.size === 0) this.mode = null;
    else if (this.pointers.size === 1) {
      // Finishing a pinch with one finger left: continue as a rotate without a jump.
      this.mode = 'rotate';
      if (this.press) this.press.clickable = false;
    } else {
      const s = this.pinchState();
      this.pinchDist = s.dist;
      this.pinchMid = s.mid;
    }
  }

  private onPointerUp = (e: PointerEvent): void => this.endPointer(e, true);
  private onPointerCancel = (e: PointerEvent): void => this.endPointer(e, false);

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    // Trackpad pinch arrives as ctrl+wheel with small deltas; make it a bit stronger.
    const speed = e.ctrlKey ? 0.01 : 0.0015;
    this.zoom(Math.exp(e.deltaY * unit * speed));
  };

  private onDoubleClick = (e: MouseEvent): void => {
    e.preventDefault();
    this.reset();
  };

  private onContextMenu = (e: Event): void => e.preventDefault();
}
