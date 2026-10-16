import { hatchBlockMid, hatchMid, loadSchematicIds, registryOf } from '../../data/schematicIds';
import type { BomTiers } from '../../model/bom';
import { JUNCTION_COLOR } from '../../model/colors';
import { TIERS, type Dir, type Tier, type Vec3 } from '../../model/core/types';
import type { HatchKind } from '../../model/multiblock/types';
import type { SceneModel } from '../../model/render/types';
import { DEFAULT_TIER, QUAD_TIER, hatchTier, planHatchKeys } from '../../model/tiers';
import { gzip, nbt, writeNbt, type NbtTag } from './nbt';

/**
 * Builds a Schematica `.schematic` (MCEdit "Alpha", `Blocks` + `Data` per cell, tile entities for GT machines)
 * from a scene: the machine view's `buildSceneModel` or the template's `buildSiteScene`.
 *
 * - Structure blocks are the in-game block of their id (`registryOf`). The planner's glass stand-in
 *   (`gt.glass.reinforced`) is Borosilicate Glass at the glass tier (meta = tier - HV).
 * - Controllers are `gregtech:gt.blockmachines` (meta 2) with a `BaseMetaTileEntity` tile entity of their mID;
 *   hatches likewise, with the mID of their kind at the tier the plan shows, meta by tier, facing the face they
 *   expose. A hatch or controller GT has no mID for is built as its casing (a controller: stone) and reported.
 * - Site ports: a chest for an item port (its front towards the site), glass for fluid and energy ports.
 * - The floor is its block, pipes and cables are stained glass of the colour nearest the net's.
 * - What cannot be placed is replaced by stone and listed in `warnings`; nothing is dropped silently.
 */

/** What an export had to give up or change. */
export type SchematicWarning =
  /** No in-game block known for a planner block id. */
  | { kind: 'block'; id: string; count: number }
  /**
   * The block's meta is above 255, which a schematic's `Data` byte cannot hold (Schematica's SchematicAlpha reads
   * `Data` as one byte, `& 0xFF`; the pack's EndlessIDs gives the world a wide meta). A GT frame is block
   * `gt.blockframes` whose world meta is the material id, up to 0xFFF (BlockFrameBox.java:43 `MATERIAL_MASK`, :222
   * `getDamageValue`), with no tile entity unless it has covers (:393 `hasTileEntity` = MTE_BIT): material ids up to
   * 255 (iron 32, titanium 28) are exported as the frame, the others (steel 305) are stone with this warning.
   */
  | { kind: 'meta'; id: string; registry: string; count: number }
  /** More different blocks than a schematic can name (255); the rest are stone. */
  | { kind: 'tooManyBlocks'; count: number }
  /** A controller without a known mID. */
  | { kind: 'controller'; id: string; count: number }
  /** A hatch GT has no mID for (its kind and tier); built as casing. */
  | { kind: 'hatch'; hatch: HatchKind; tier: Tier; count: number }
  /** A hatch whose tier GT has no hatch for; the nearest tier it has is built. */
  | { kind: 'hatchTier'; hatch: HatchKind; from: Tier; to: Tier; count: number }
  /** No tiered glass is strong enough for the hatches; the strongest is built. */
  | { kind: 'glass'; needed: Tier; used: Tier }
  /** Nothing to export. */
  | { kind: 'empty' };

export interface SchematicOptions {
  /** Hatch tiers as the plan or template shows them (see `BomTiers`). */
  tiers?: BomTiers;
  /** Glass tier of the plan (`PlanState.glassTier`); absent = the lowest that allows the hatches. */
  glassTier?: Tier;
}

export interface SchematicResult {
  /** The gzipped `.schematic`. */
  file: Uint8Array;
  /** Dimensions in blocks. */
  size: { width: number; height: number; length: number };
  warnings: SchematicWarning[];
}

/** One placed block. */
interface Cell {
  name: string;
  meta: number;
  /** GT machines: the tile entity. */
  machine?: { mID: number; facing: number };
}

const FALLBACK: Cell = { name: 'minecraft:stone', meta: 0 };
/** Saved block ids are one byte, 0 being air. */
const MAX_BLOCKS = 255;
const MACHINE_BLOCK = 'gregtech:gt.blockmachines';
/** `ForgeDirection` ordinals, which `mFacing` stores, and which a chest's data value shares for horizontals. */
const FACING: Record<Dir, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
/** Block `minecraft:stained_glass`' dye colours in data-value order (white, orange, ... black), as RGB. */
const DYES: readonly Vec3[] = [
  [240, 240, 240],
  [235, 136, 68],
  [195, 84, 205],
  [102, 137, 211],
  [222, 207, 42],
  [65, 205, 52],
  [216, 129, 152],
  [67, 67, 67],
  [171, 171, 171],
  [40, 118, 151],
  [123, 47, 190],
  [37, 49, 146],
  [81, 48, 26],
  [59, 81, 26],
  [179, 49, 44],
  [30, 27, 27],
];
const HV = TIERS.indexOf('HV');
/** Highest tier of Borosilicate Glass (`bartworks:BW_TieredGlass` meta 10 is UXV). */
const HIGHEST_GLASS = TIERS.indexOf('UXV');

/** The stained glass data value whose dye is nearest `#rrggbb` (RGB distance; ties to the lower value). */
export function nearestDye(color: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(color);
  const n = m ? parseInt(m[1], 16) : 0x808080;
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  let best = 0;
  let bestD = Infinity;
  DYES.forEach((d, i) => {
    const dist = (d[0] - rgb[0]) ** 2 + (d[1] - rgb[1]) ** 2 + (d[2] - rgb[2]) ** 2;
    if (dist < bestD) {
      bestD = dist;
      best = i;
    }
  });
  return best;
}

/** The data value of a GT machine block for a hatch of this tier (0 for ULV, then one per four tiers, up to 3). */
export function hatchMeta(tier: Tier): number {
  const t = TIERS.indexOf(tier);
  return t <= 0 ? 0 : Math.min(3, 1 + Math.floor((t - 1) / 4));
}

/** The cells a pipe polyline passes: the cell of each point and the cells between points that are not adjacent. */
function pathCells(path: readonly Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  let prev: number[] | undefined;
  for (const p of path) {
    const cell = [Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])];
    if (!prev) out.push([cell[0], cell[1], cell[2]]);
    else {
      const cur = [...prev];
      for (let axis = 0; axis < 3; axis++)
        while (cur[axis] !== cell[axis]) {
          cur[axis] += Math.sign(cell[axis] - cur[axis]);
          out.push([cur[0], cur[1], cur[2]]);
        }
    }
    prev = cell;
  }
  return out;
}

/** Counts warnings of one shape, keeping the order they first occurred in. */
class Warnings {
  private map = new Map<string, SchematicWarning>();

  add(w: SchematicWarning): void {
    const k = JSON.stringify({ ...w, count: 0 });
    const had = this.map.get(k);
    if (!had) this.map.set(k, { ...w });
    else if ('count' in had && 'count' in w) had.count += w.count;
  }

  list(): SchematicWarning[] {
    return [...this.map.values()];
  }
}

/** Builds the cells of a scene by world position (`x,y,z`). Needs `loadSchematicIds()` to have resolved. */
function placeScene(scene: SceneModel, opts: SchematicOptions, warn: Warnings): Map<string, [Vec3, Cell]> {
  const cells = new Map<string, [Vec3, Cell]>();
  const put = (pos: Vec3, cell: Cell) => cells.set(pos.join(','), [pos, cell]);

  // Tier of the hatch in each cell, as the BOM resolves it; hatches without one are the planner's default.
  const cellTier = new Map<string, Tier>();
  if (opts.tiers) {
    const t = opts.tiers;
    const keys = t.hatchKeys ?? planHatchKeys(scene.hatches);
    scene.hatches.forEach((h, i) => {
      const tier = hatchTier(h.kind, t.keyOf ? t.keyOf(h, i) : keys[i], t.machineTier, t.hatchTiers);
      if (tier) cellTier.set(h.cell.join(','), tier);
    });
  }
  const tierAt = (pos: Vec3): Tier => cellTier.get(pos.join(',')) ?? DEFAULT_TIER;

  // The glass: the planned tier, else the lowest that lets the energy and dynamo hatches work.
  let glassMeta = 0;
  if (scene.voxels.some((v) => v.blockId === 'gt.glass.reinforced')) {
    let tier = opts.glassTier;
    if (!tier) {
      let needed = HV;
      for (const v of scene.voxels)
        if (v.kind === 'hatch' && (v.hatchKind === 'energy' || v.hatchKind === 'dynamo'))
          needed = Math.max(needed, TIERS.indexOf(tierAt(v.pos)));
      if (needed > HIGHEST_GLASS)
        warn.add({ kind: 'glass', needed: TIERS[needed], used: TIERS[HIGHEST_GLASS] });
      tier = TIERS[Math.min(needed, HIGHEST_GLASS)];
    }
    glassMeta = Math.min(Math.max(TIERS.indexOf(tier) - HV, 0), HIGHEST_GLASS - HV);
  }

  // Lowest layer first: the floor, then pipes and cables, then the structure over them.
  if (scene.floor) {
    const { y, blockId, size, holes } = scene.floor;
    const reg = registryOf(blockId);
    const hole = new Set(holes.map(([x, z]) => `${x},${z}`));
    for (let x = 0; x < size[0]; x++)
      for (let z = 0; z < size[1]; z++) {
        if (hole.has(`${x},${z}`)) continue;
        put([x, y, z], blockCell(blockId, reg, 1, warn));
      }
  }
  const dye = (color: string): Cell => ({ name: 'minecraft:stained_glass', meta: nearestDye(color) });
  for (const net of scene.pipes ?? [])
    for (const path of net.paths)
      for (const c of pathCells(path)) put(c, dye(net.color ?? scene.colors[net.kind]));
  for (const j of scene.junctions ?? []) put(j.cell, dye(JUNCTION_COLOR));

  for (const v of scene.voxels) {
    if (!v.blockId) continue;
    const facing = FACING[v.facing ?? 'north'];
    if (v.blockId.startsWith('site.port.')) {
      // Items go in a chest (its front towards the site), fluids and energy leave through glass.
      put(
        v.pos,
        v.blockId === 'site.port.item'
          ? { name: 'minecraft:chest', meta: facing >= 2 ? facing : 2 }
          : { name: 'minecraft:glass', meta: 0 },
      );
    } else if (v.kind === 'controller') {
      const mID = machineId(registryOf(v.blockId));
      if (mID === undefined) {
        warn.add({ kind: 'controller', id: v.blockId, count: 1 });
        put(v.pos, FALLBACK);
      } else put(v.pos, { name: MACHINE_BLOCK, meta: 2, machine: { mID, facing } });
    } else if (v.kind === 'hatch' && v.hatchKind) {
      put(v.pos, hatchCell(v.blockId, v.hatchKind, tierAt(v.pos), facing, v.baseBlockId, warn));
    } else if (v.blockId === 'gt.glass.reinforced') {
      put(v.pos, { name: 'bartworks:BW_TieredGlass', meta: glassMeta });
    } else put(v.pos, blockCell(v.blockId, registryOf(v.blockId), 1, warn));
  }
  return cells;
}

/** The mID of a `gregtech:gt.blockmachines@N` block, or undefined for any other. */
function machineId(registry: string | undefined): number | undefined {
  const m = registry?.startsWith(`${MACHINE_BLOCK}@`)
    ? Number(registry.slice(MACHINE_BLOCK.length + 1))
    : NaN;
  return Number.isFinite(m) ? m : undefined;
}

/** A plain block from its registry name and meta; stone, with a warning, when it has none or the meta is too big. */
function blockCell(id: string, registry: string | undefined, count: number, warn: Warnings): Cell {
  if (!registry) {
    warn.add({ kind: 'block', id, count });
    return FALLBACK;
  }
  const at = registry.lastIndexOf('@');
  const meta = Number(registry.slice(at + 1));
  if (meta > 255) {
    warn.add({ kind: 'meta', id, registry, count });
    return FALLBACK;
  }
  return { name: registry.slice(0, at), meta };
}

/** A hatch voxel as a GT machine, or as the casing it replaces when GT has no hatch for it. */
function hatchCell(
  blockId: string,
  kind: HatchKind,
  tierWanted: Tier,
  facing: number,
  base: string | undefined,
  warn: Warnings,
): Cell {
  // A Quadruple Input Hatch is one from EV up, whatever tier the plan lists for its input hatch.
  let tier =
    blockId === 'gt.hatch.quadInput' && TIERS.indexOf(tierWanted) < TIERS.indexOf(QUAD_TIER)
      ? QUAD_TIER
      : tierWanted;
  const own = hatchBlockMid(blockId) !== undefined;
  let mID = hatchMid(kind, tier, blockId);
  if (mID === undefined) {
    // The nearest tier GT has this hatch at: below first (a bus above UHV), then above (a muffler at ULV).
    const at = TIERS.indexOf(tier);
    const order = [...TIERS.slice(0, at).reverse(), ...TIERS.slice(at + 1)];
    const near = order.find((t) => hatchMid(kind, t, blockId) !== undefined);
    if (near) {
      mID = hatchMid(kind, near, blockId);
      warn.add({ kind: 'hatchTier', hatch: kind, from: tier, to: near, count: 1 });
      tier = near;
    }
  }
  if (mID === undefined) {
    warn.add({ kind: 'hatch', hatch: kind, tier, count: 1 });
    return base ? blockCell(base, registryOf(base), 1, warn) : FALLBACK;
  }
  // The steam hatches and the Coke Oven's hatch are single blocks without a tier.
  return { name: MACHINE_BLOCK, meta: own ? 0 : hatchMeta(tier), machine: { mID, facing } };
}

/** The `.schematic` of a scene, gzipped, with what had to be changed. */
export async function exportSchematic(
  scene: SceneModel,
  opts: SchematicOptions = {},
): Promise<SchematicResult> {
  await loadSchematicIds();
  const warn = new Warnings();
  const cells = placeScene(scene, opts, warn);

  // Translate so the lowest corner is 0 (the floor and trenches below ground included).
  let lo: number[] = [0, 0, 0];
  let hi: number[] = [1, 1, 1];
  if (cells.size) {
    lo = [Infinity, Infinity, Infinity];
    hi = [-Infinity, -Infinity, -Infinity];
    for (const [pos] of cells.values())
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], pos[i]);
        hi[i] = Math.max(hi[i], pos[i] + 1);
      }
  } else warn.add({ kind: 'empty' });
  const [width, height, length] = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];

  // Saved block ids are 1..N in order of first use (by index order, so the file is deterministic); 0 is air.
  const blocks = new Uint8Array(width * height * length);
  const data = new Uint8Array(width * height * length);
  const ids = new Map<string, number>();
  const machines: { x: number; y: number; z: number; mID: number; facing: number }[] = [];
  const order = [...cells.values()]
    .map(([pos, cell]) => ({ x: pos[0] - lo[0], y: pos[1] - lo[1], z: pos[2] - lo[2], cell }))
    .sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  for (const item of order) {
    const { x, y, z } = item;
    let cell = item.cell;
    let id = ids.get(cell.name);
    if (id === undefined) {
      // Stone keeps the last of the 255 ids, so what does not fit can still be placed as stone.
      if (ids.size >= MAX_BLOCKS - 1 && cell.name !== FALLBACK.name) {
        warn.add({ kind: 'tooManyBlocks', count: 1 });
        cell = FALLBACK;
        id = ids.get(cell.name);
      }
      if (id === undefined) {
        id = ids.size + 1;
        ids.set(cell.name, id);
      }
    }
    const index = x + (y * length + z) * width;
    blocks[index] = id;
    data[index] = cell.meta;
    if (cell.machine) machines.push({ x, y, z, ...cell.machine });
  }

  // GT5-Unofficial 5.09.54.205: the tile entity is registered as "BaseMetaTileEntity" (LoaderGTBlockFluid.java:907);
  // it saves "mID" with setInteger and reads it back with getInteger (BaseMetaTileEntity.java:135, :173), and
  // "mFacing" as a short ForgeDirection ordinal (:178, written :141).
  const tileEntities: NbtTag[] = machines.map((m) =>
    nbt.compound({
      id: nbt.string('BaseMetaTileEntity'),
      x: nbt.int(m.x),
      y: nbt.int(m.y),
      z: nbt.int(m.z),
      mID: nbt.int(m.mID),
      mFacing: nbt.short(m.facing),
    }),
  );
  const mapping: Record<string, NbtTag> = {};
  for (const [name, id] of ids) mapping[name] = nbt.short(id);
  const raw = writeNbt('Schematic', {
    Materials: nbt.string('Alpha'),
    Width: nbt.short(width),
    Height: nbt.short(height),
    Length: nbt.short(length),
    Blocks: nbt.byteArray(blocks),
    Data: nbt.byteArray(data),
    SchematicaMapping: nbt.compound(mapping),
    Entities: nbt.list('compound', []),
    TileEntities: nbt.list('compound', tileEntities),
  });
  return { file: await gzip(raw), size: { width, height, length }, warnings: warn.list() };
}
