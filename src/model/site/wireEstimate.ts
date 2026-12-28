import type { SiteLink, SiteState } from './types';
import type { Layout } from './annealLayout';

export interface Net {
  resource: string;
  /** Index of `resource` among the site's net resources (set by `Layout`). */
  res: number;
  groups: number[];
  /** X of the boundary ports without a position (the edges). */
  edgeX: number[];
  /** Ports with a fixed cell. */
  fixed: [number, number][];
}

/** The nets of a site: per resource, the links that share an end, as a set of groups and ports. */
export function buildNets(site: SiteState, index: Map<string, number>): Net[] {
  const [w] = site.size;
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    for (let c = k; c !== r;) {
      const next = parent.get(c)!;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  const node = (resource: string, e: SiteLink['from']) => {
    const k = `${resource}|${'group' in e ? `g:${e.group}` : `p:${e.port}`}`;
    if (!parent.has(k)) parent.set(k, k);
    return k;
  };
  for (const l of site.links) {
    const a = find(node(l.resource, l.from));
    const b = find(node(l.resource, l.to));
    if (a !== b) parent.set(a, b);
  }
  const ports = new Map(site.ports.map((p) => [p.id, p]));
  const nets = new Map<string, Net>();
  for (const k of parent.keys()) {
    const at = k.indexOf('|');
    const end = k.slice(at + 1);
    const net = nets.get(find(k)) ?? { resource: k.slice(0, at), res: -1, groups: [], edgeX: [], fixed: [] };
    nets.set(find(k), net);
    if (end.startsWith('g:')) {
      const gi = index.get(end.slice(2));
      if (gi !== undefined) net.groups.push(gi);
    } else {
      const p = ports.get(end.slice(2));
      if (!p) continue;
      if (p.pos) net.fixed.push(p.pos);
      else net.edgeX.push(p.dir === 'in' ? 0 : w - 1);
    }
  }
  return [...nets.values()].filter((n) => n.groups.length + n.edgeX.length + n.fixed.length >= 2);
}

type WireLayout = Pick<
  Layout,
  'x' | 'z' | 'w' | 'd' | 'h' | 'y0' | 'present' | 'rot' | 'shape' | 'reach' | 'anyReach' | 'centre'
>;

/**
 * The estimated wire length of one net, in X, Z and height: `centre` times the half-perimeter of its
 * terminals' centres, plus the rest times the free gap the net has to cross (from the largest near edge to
 * the smallest far edge: zero where the groups overlap along that axis).
 */
export function estimateWire(layout: WireLayout, net: Net): number {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  // Gap: highest low edge and lowest high edge on each axis.
  let xl = -Infinity;
  let xh = Infinity;
  let zl = -Infinity;
  let zh = Infinity;
  let yl = -Infinity;
  let yh = Infinity;
  let pts = net.edgeX.length + net.fixed.length;
  // Sums of the terminals' centres, to lean a group's terminal to the others': the reference point.
  let sx = 0;
  let sz = 0;
  let nx = 0;
  let nz = 0;
  if (layout.anyReach) {
    for (const gi of net.groups)
      if (layout.present[gi]) {
        sx += layout.x[gi] + layout.w[gi] / 2;
        sz += layout.z[gi] + layout.d[gi] / 2;
        nx++;
        nz++;
      }
    for (const px of net.edgeX) ((sx += px), nx++);
    for (const [px, pz] of net.fixed) ((sx += px), (sz += pz), nx++, nz++);
  }
  for (const gi of net.groups) {
    if (!layout.present[gi]) continue;
    pts++;
    const gx = layout.x[gi];
    const gz = layout.z[gi];
    const gy = layout.y0[gi];
    let cx = gx + layout.w[gi] / 2;
    let cz = gz + layout.d[gi] / 2;
    // Where the links may attach: as near the others as that box lets it be.
    const box = layout.anyReach ? layout.reach(gi, layout.rot[gi], layout.shape[gi], net.res) : null;
    if (box) {
      const rx = nx > 1 ? (sx - cx) / (nx - 1) : cx;
      const rz = nz > 1 ? (sz - cz) / (nz - 1) : cz;
      // A hatch is in a block: its terminal is a block's centre.
      cx = Math.min(gx + box[1] - 0.5, Math.max(gx + box[0] + 0.5, rx));
      cz = Math.min(gz + box[3] - 0.5, Math.max(gz + box[2] + 0.5, rz));
    }
    const cy = gy + layout.h[gi] / 2;
    if (cx < x0) x0 = cx;
    if (cx > x1) x1 = cx;
    if (cz < z0) z0 = cz;
    if (cz > z1) z1 = cz;
    if (cy < y0) y0 = cy;
    if (cy > y1) y1 = cy;
    if (gx > xl) xl = gx;
    if (gx + layout.w[gi] < xh) xh = gx + layout.w[gi];
    if (gz > zl) zl = gz;
    if (gz + layout.d[gi] < zh) zh = gz + layout.d[gi];
    if (gy > yl) yl = gy;
    if (gy + layout.h[gi] < yh) yh = gy + layout.h[gi];
  }
  if (pts < 2) return 0;
  for (const px of net.edgeX) {
    if (px < x0) x0 = px;
    if (px > x1) x1 = px;
    if (px > xl) xl = px;
    if (px < xh) xh = px;
  }
  for (const [px, pz] of net.fixed) {
    if (px < x0) x0 = px;
    if (px > x1) x1 = px;
    if (pz < z0) z0 = pz;
    if (pz > z1) z1 = pz;
    if (px > xl) xl = px;
    if (px < xh) xh = px;
    if (pz > zl) zl = pz;
    if (pz < zh) zh = pz;
  }
  if (net.edgeX.length + net.fixed.length > 0) {
    // Ports stand on the ground.
    if (0 < y0) y0 = 0;
    if (0 > y1) y1 = 0;
    if (0 > yl) yl = 0;
    if (0 < yh) yh = 0;
  }
  const centre = Math.max(0, x1 - x0) + Math.max(0, z1 - z0) + Math.max(0, y1 - y0);
  if (layout.centre >= 1) return centre;
  const gap = Math.max(0, xl - xh) + Math.max(0, zl - zh) + Math.max(0, yl - yh);
  return layout.centre * centre + (1 - layout.centre) * gap;
}
