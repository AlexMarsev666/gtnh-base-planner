import * as THREE from 'three';
import { pixelRatio } from './geometry';

/**
 * Screen-space overlays of the renderer: constant-size text labels (site groups and ports) and the
 * axis gizmo. Kept apart from `renderer.ts` so their canvas drawing can be read in one place.
 */

/** Size of the axis gizmo viewport in CSS pixels, and its margin from the canvas corner. */
export const GIZMO_PX = 96;
export const GIZMO_MARGIN_PX = 14;
/** Gizmo label size in gizmo units; the gizmo view is `GIZMO_SPAN` units across `GIZMO_PX` CSS pixels. */
const GIZMO_LABEL = 0.7;
export const GIZMO_SPAN = 3.6;
export const AXIS_COLORS = { x: '#d9534f', y: '#4caf50', z: '#3b7dd8' } as const;

const AXIS_Y = new THREE.Vector3(0, 1, 0);

/**
 * A texture for text drawn at the size it is shown: no mipmaps, so it is sampled about 1:1 instead of
 * being blurred down from a larger canvas.
 */
function textTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** CSS pixel heights of screen labels (the sprite box; the text is two thirds of it). */
const LABEL_PX = 20;
const LABEL_SMALL_PX = 17;

/**
 * A label drawn at a constant size on screen, above everything (site groups and ports). `swatch` adds a
 * coloured dot before the text (the text itself stays dark, so light colours remain readable). The canvas
 * is drawn in device pixels at its on-screen size; `sizeLabel` sets the sprite's scale for the view.
 */
export function textSprite(
  text: string,
  swatch: string | undefined,
  small: boolean,
  textColor = '#222222',
): THREE.Sprite {
  const dpr = pixelRatio();
  const cssH = small ? LABEL_SMALL_PX : LABEL_PX;
  const px = Math.round((cssH / 1.5) * dpr);
  const font = `600 ${px}px 'Helvetica Neue', Helvetica, Arial, sans-serif`;
  const dot = swatch ? px * 0.9 : 0;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  let w = 64;
  if (ctx) {
    ctx.font = font;
    w = Math.ceil(ctx.measureText(text).width + dot + 16 * dpr);
  }
  const h = Math.round(cssH * dpr);
  c.width = w;
  c.height = h;
  if (ctx) {
    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4 * dpr;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    const x = 8 * dpr + dot;
    ctx.strokeText(text, x, h / 2);
    ctx.fillStyle = textColor;
    ctx.fillText(text, x, h / 2);
    if (swatch) {
      ctx.beginPath();
      ctx.arc(8 * dpr + px * 0.3, h / 2, px * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(8 * dpr + px * 0.3, h / 2, px * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = swatch;
      ctx.fill();
    }
  }
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: textTexture(c),
      depthTest: false,
      sizeAttenuation: false,
      transparent: true,
    }),
  );
  sprite.userData.label = { cssH, aspect: w / h };
  sprite.renderOrder = 10;
  return sprite;
}

/**
 * Scales a `textSprite` to its CSS pixel height on a view `viewH` CSS pixels tall. With sizeAttenuation
 * off, a sprite's scale is measured on the view plane at distance 1, which is 2·tan(fov/2) units high.
 */
export function sizeLabel(sprite: THREE.Sprite, viewH: number, fov: number): void {
  const label = sprite.userData.label as { cssH: number; aspect: number } | undefined;
  if (!label) return;
  // Before the first resize: a typical view height.
  const h = (label.cssH / (viewH > 0 ? viewH : 720)) * 2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  sprite.scale.set(h * label.aspect, h, 1);
}

/** Text label for the axis gizmo, drawn at the pixel size it is shown at. */
function labelSprite(text: string, color: string): THREE.Sprite {
  const size = Math.round((GIZMO_LABEL / GIZMO_SPAN) * GIZMO_PX * pixelRatio());
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.font = `600 ${Math.round(size * (text.length > 1 ? 0.46 : 0.62))}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, size / 2, size / 2 + size * 0.03);
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTexture(c), depthTest: false }));
  sprite.scale.setScalar(GIZMO_LABEL);
  return sprite;
}

/** The corner axis gizmo: three arrows with labels, drawn in its own small scene and viewport. */
export function buildGizmo(): THREE.Scene {
  const scene = new THREE.Scene();
  const shaft = new THREE.CylinderGeometry(0.045, 0.045, 1, 10);
  shaft.translate(0, 0.5, 0);
  const tip = new THREE.ConeGeometry(0.11, 0.26, 14);
  tip.translate(0, 1.08, 0);
  const axes: [string, THREE.Vector3, string][] = [
    ['X', new THREE.Vector3(1, 0, 0), AXIS_COLORS.x],
    ['Y', new THREE.Vector3(0, 1, 0), AXIS_COLORS.y],
    ['Z', new THREE.Vector3(0, 0, 1), AXIS_COLORS.z],
  ];
  for (const [label, dir, color] of axes) {
    const mat = new THREE.MeshBasicMaterial({ color });
    const q = new THREE.Quaternion().setFromUnitVectors(AXIS_Y, dir);
    for (const g of [shaft, tip]) {
      const m = new THREE.Mesh(g, mat);
      m.quaternion.copy(q);
      scene.add(m);
    }
    const s = labelSprite(label, color);
    s.position.copy(dir).multiplyScalar(1.55);
    scene.add(s);
  }
  scene.add(
    new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), new THREE.MeshBasicMaterial({ color: '#9a9a9a' })),
  );
  return scene;
}
