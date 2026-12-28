import * as THREE from 'three';
import type { SceneModel } from '../model/render/types';
import type { MaterialProvider } from './materials';

/** A floor with pipes under it is drawn this see-through, like the plain ground then. */
const FLOOR_SEE_THROUGH_OPACITY = 0.55;
const GRID_COLOR = '#e4e2dd';
const SITE_EDGE_COLOR = '#8f8b84';
const SITE_FLOOR_COLOR = '#f6f5f2';
const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** The renderer clears the plain ground and grid on rebuild. Only the block floor is cached here. */
export function createSiteGround(content: THREE.Group) {
  const gridMat = new THREE.LineBasicMaterial({ color: GRID_COLOR });
  const edgeMat = new THREE.LineBasicMaterial({ color: SITE_EDGE_COLOR });
  const floorMat = new THREE.MeshBasicMaterial({
    color: SITE_FLOOR_COLOR,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  const floorSeeThroughMat = floorMat.clone();
  floorSeeThroughMat.transparent = true;
  floorSeeThroughMat.opacity = FLOOR_SEE_THROUGH_OPACITY;
  floorSeeThroughMat.depthWrite = false;
  /** The floor's meshes, kept across rebuilds (see `buildFloor`). */
  let floorCache: {
    key: string;
    group: THREE.Group;
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
  } | null = null;
  /** Whether any pipe or cable runs below the ground (y < 0). */
  function hasTrench(m: SceneModel): boolean {
    return (m.pipes ?? []).some((n) => n.paths.some((path) => path.some((c) => c[1] < 0)));
  }

  /**
   * The site's ground: a light floor (a plane; a floor of blocks replaces it, see `buildFloor`), a faint block
   * grid and a darker outline (above the floor blocks, on y = 0).
   */
  function buildSite(m: SceneModel): void {
    if (!m.site) return;
    const [w, d] = m.site.size;
    if (!m.floor) {
      // Pipes in a trench under the ground show through a see-through floor.
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(w, d),
        hasTrench(m) ? floorSeeThroughMat : floorMat,
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(w / 2, 0, d / 2);
      content.add(floor);
    }
    const y = 0.003;
    const grid: number[] = [];
    for (let x = 1; x < w; x++) grid.push(x, y, 0, x, y, d);
    for (let z = 1; z < d; z++) grid.push(0, y, z, w, y, z);
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(grid, 3));
    content.add(new THREE.LineSegments(gridGeo, gridMat));
    const edge = [0, y, 0, w, y, 0, w, y, 0, w, y, d, w, y, d, 0, y, d, 0, y, d, 0, y, 0];
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3));
    content.add(new THREE.LineSegments(edgeGeo, edgeMat));
  }

  /**
   * The floor layer of a site: the top face of every block and the four outer sides of the slab, none at the
   * holes pipes and cables make (the faces inside are never seen). It is not pickable (it is not in `batches`),
   * turns see-through when something runs under it, and is kept between rebuilds while its inputs stay the same.
   */
  function buildFloor(m: SceneModel, provider: MaterialProvider): void {
    const f = m.floor;
    if (!f) return;
    const [w, d] = f.size;
    const see = hasTrench(m);
    const k = `${f.blockId}|${f.y}|${w}|${d}|${see ? 1 : 0}|${provider.mode}|${f.holes.join(';')}`;
    if (floorCache?.key !== k) {
      disposeFloor();
      floorCache = { key: k, ...makeFloor(m, f, see, provider) };
    }
    content.add(floorCache.group);
  }

  function makeFloor(
    m: SceneModel,
    f: NonNullable<SceneModel['floor']>,
    see: boolean,
    provider: MaterialProvider,
  ): { group: THREE.Group; geometries: THREE.BufferGeometry[]; materials: THREE.Material[] } {
    const [w, d] = f.size;
    const hole = new Set<number>();
    for (const [x, z] of f.holes) if (x >= 0 && x < w && z >= 0 && z < d) hole.add(x + w * z);
    const faces = provider.materials({ blockId: f.blockId, kind: 'casing' }, m.colors);
    // Own copies: the floor sits just behind the grid lines, and may be see-through, unlike the voxels.
    const own = (face: THREE.Material): THREE.Material => {
      const c = face.clone();
      c.polygonOffset = true;
      c.polygonOffsetFactor = 2;
      c.polygonOffsetUnits = 2;
      if (see) {
        c.transparent = true;
        c.opacity = FLOOR_SEE_THROUGH_OPACITY;
        c.depthWrite = false;
      }
      return c;
    };
    // BoxGeometry face order: +x, -x, +y, -y, +z, -z.
    const topMat = own(faces[2] ?? faces[0]);
    const sideMat = own(faces[4] ?? faces[0]);
    const top = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const side = new THREE.PlaneGeometry(1, 1);
    const tops = new THREE.InstancedMesh(top, topMat, w * d - hole.size);
    const matrix = new THREE.Matrix4();
    let n = 0;
    for (let z = 0; z < d; z++)
      for (let x = 0; x < w; x++)
        if (!hole.has(x + w * z) && n < tops.instanceMatrix.count)
          tops.setMatrixAt(n++, matrix.makeTranslation(x + 0.5, f.y + 1, z + 0.5));
    tops.count = n;
    tops.instanceMatrix.needsUpdate = true;
    tops.computeBoundingSphere();
    // Sides of the edge blocks facing outwards: the plane faces +z, turned about Y to the side it is on.
    const edges: { x: number; z: number; turn: number; at: [number, number] }[] = [];
    for (let x = 0; x < w; x++) {
      edges.push({ x, z: 0, turn: Math.PI, at: [x + 0.5, 0] });
      edges.push({ x, z: d - 1, turn: 0, at: [x + 0.5, d] });
    }
    for (let z = 0; z < d; z++) {
      edges.push({ x: 0, z, turn: -Math.PI / 2, at: [0, z + 0.5] });
      edges.push({ x: w - 1, z, turn: Math.PI / 2, at: [w, z + 0.5] });
    }
    const shown = edges.filter((e) => !hole.has(e.x + w * e.z));
    const sides = new THREE.InstancedMesh(side, sideMat, shown.length);
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    shown.forEach((e, i) =>
      sides.setMatrixAt(
        i,
        matrix.compose(
          new THREE.Vector3(e.at[0], f.y + 0.5, e.at[1]),
          q.setFromAxisAngle(Y_AXIS, e.turn),
          one,
        ),
      ),
    );
    sides.instanceMatrix.needsUpdate = true;
    sides.computeBoundingSphere();
    const group = new THREE.Group();
    group.add(tops, sides);
    return { group, geometries: [top, side], materials: [topMat, sideMat] };
  }

  function disposeFloor(): void {
    if (!floorCache) return;
    for (const mesh of floorCache.group.children) if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
    for (const g of floorCache.geometries) g.dispose();
    for (const mat of floorCache.materials) mat.dispose();
    floorCache = null;
  }

  function build(m: SceneModel | null, provider: MaterialProvider) {
    if (!m?.floor) disposeFloor();
    if (!m) return;
    buildSite(m);
    buildFloor(m, provider);
  }

  function dispose() {
    disposeFloor();
    for (const mat of [gridMat, edgeMat, floorMat, floorSeeThroughMat]) mat.dispose();
  }
  return { build, dispose };
}
