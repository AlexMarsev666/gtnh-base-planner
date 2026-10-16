import { describe, expect, it } from 'vitest';
import { defaultPlan } from '../../state/store';
import type { Dir, Vec3 } from '../../model/core/types';
import type { HatchKind } from '../../model/multiblock/types';
import type { SceneModel, Voxel } from '../../model/render/types';
import { createSiteBuilder } from '../../model/site/build';
import { siteBomTiers } from '../../model/site/siteScene';
import type { SiteGroup, SiteState } from '../../model/site/types';
import { createPipeline } from '../../ui/pipeline';
import { exportSchematic, hatchMeta, nearestDye } from './build';
import { gzip, nbt, writeNbt } from './nbt';
import { gunzip, hatchVoxel, parseNbt, read, sceneOf, voxel } from './testUtil';

// ---------------------------------------------------------------------------------------------------------

describe('nbt writer', () => {
  it('writes big-endian tags a reader gets back, in insertion order', async () => {
    const bytes = writeNbt('Root', {
      b: nbt.byte(-2),
      s: nbt.short(-300),
      i: nbt.int(70000),
      str: nbt.string('héllo'),
      arr: nbt.byteArray(new Uint8Array([1, 2, 255])),
      list: nbt.list('int', [nbt.int(1), nbt.int(2)]),
      none: nbt.list('compound', []),
      c: nbt.compound({ x: nbt.int(5) }),
    });
    expect([...bytes.subarray(0, 3)]).toEqual([10, 0, 4]);
    const { name, root } = parseNbt(bytes);
    expect(name).toBe('Root');
    expect(Object.keys(root)).toEqual(['b', 's', 'i', 'str', 'arr', 'list', 'none', 'c']);
    expect(root).toMatchObject({
      b: -2,
      s: -300,
      i: 70000,
      str: 'héllo',
      list: [1, 2],
      none: [],
      c: { x: 5 },
    });
    expect([...(root.arr as Uint8Array)]).toEqual([1, 2, 255]);
    expect(parseNbt(await gunzip(await gzip(bytes))).root.i).toBe(70000);
  });

  it('refuses a list that mixes tag types', () => {
    expect(() => writeNbt('R', { l: nbt.list('int', [nbt.short(1)]) })).toThrow();
  });
});

describe('helpers', () => {
  it('picks the nearest stained glass colour', () => {
    expect(nearestDye('#ff0000')).toBe(14);
    expect(nearestDye('#0000ff')).toBe(11);
    expect(nearestDye('#ffffff')).toBe(0);
    expect(nearestDye('#000000')).toBe(15);
  });

  it('gives hatch machines their data value by tier', () => {
    expect([hatchMeta('ULV'), hatchMeta('LV'), hatchMeta('EV'), hatchMeta('IV'), hatchMeta('UHV')]).toEqual([
      0, 1, 1, 2, 3,
    ]);
    expect(hatchMeta('UXV')).toBe(3);
  });
});

describe('an Electric Blast Furnace plan', () => {
  const plan = { ...defaultPlan('electric-blast-furnace'), count: 1, tier: 'HV' as const };
  const scene = createPipeline()(plan, false).scene!;

  it('writes the block grid in x + (y * length + z) * width order, with the structure mapped', async () => {
    const r = await exportSchematic(scene, { tiers: { machineTier: 'HV' } });
    const s = await read(r.file);
    const { min, max } = scene.bounds;
    expect([s.width, s.height, s.length]).toEqual([max[0] - min[0], max[1] - min[1], max[2] - min[2]]);
    expect(r.size).toEqual({ width: s.width, height: s.height, length: s.length });
    for (const v of scene.voxels) {
      const cell = s.at(v.pos[0] - min[0], v.pos[1] - min[1], v.pos[2] - min[2]);
      expect(cell, v.blockId).not.toBeNull();
      if (v.kind === 'casing' && v.blockId === 'gt.casing.heatProof')
        expect(cell).toEqual({ name: 'gregtech:gt.blockcasings', meta: 11 });
      if (v.kind === 'casing' && v.blockId === 'gt.coil.cupronickel')
        expect(cell).toEqual({ name: 'gregtech:gt.blockcasings5', meta: 0 });
    }
    // Saved ids are 1..N, one per block name, and air is 0.
    expect(Object.values(s.mapping).sort((a, b) => a - b)).toEqual(
      Array.from({ length: Object.keys(s.mapping).length }, (_, i) => i + 1),
    );
    expect(r.warnings).toEqual([]);
  });

  it('writes the controller and the hatches as GT machines with the tier the plan shows', async () => {
    const s = await read((await exportSchematic(scene, { tiers: { machineTier: 'HV' } })).file);
    const { min } = scene.bounds;
    const rel = (p: Vec3) => [p[0] - min[0], p[1] - min[1], p[2] - min[2]];
    const tileAt = (p: Vec3) => s.tiles.find((t) => [t.x, t.y, t.z].join() === rel(p).join());

    const ctrl = scene.voxels.find((v) => v.kind === 'controller')!;
    expect(tileAt(ctrl.pos)).toMatchObject({
      mID: 1000,
      mFacing: { north: 2, south: 3, west: 4, east: 5 }[ctrl.facing as string],
    });
    expect(s.at(...(rel(ctrl.pos) as [number, number, number]))).toEqual({
      name: 'gregtech:gt.blockmachines',
      meta: 2,
    });

    const hatches = scene.voxels.filter((v) => v.kind === 'hatch');
    expect(hatches.length).toBeGreaterThan(0);
    const mids: Record<string, number> = {
      energy: 43,
      maintenance: 90,
      muffler: 91,
      itemOut: 81,
      fluidIn: 51,
      fluidOut: 61,
    };
    for (const h of hatches) {
      const tile = tileAt(h.pos)!;
      expect(tile.mID, h.hatchKind).toBe(h.hatchKind === 'itemIn' ? 71 : mids[h.hatchKind!]);
      expect(s.at(...(rel(h.pos) as [number, number, number]))!.name).toBe('gregtech:gt.blockmachines');
    }
    // HV (tier 3) hatches are data value 1.
    const energy = hatches.find((h) => h.hatchKind === 'energy')!;
    expect(s.at(...(rel(energy.pos) as [number, number, number]))!.meta).toBe(1);
    expect(s.tiles.length).toBe(1 + hatches.length);
  });

  it('is deterministic', async () => {
    const a = await exportSchematic(scene, { tiers: { machineTier: 'HV' } });
    const b = await exportSchematic(scene, { tiers: { machineTier: 'HV' } });
    expect([...a.file]).toEqual([...b.file]);
  });
});

// A scene by hand, for what a plan does not show.
describe('hatches', () => {
  it('uses the specific hatch a hatchBlocks id names, and the quad hatch from EV', async () => {
    const scene = sceneOf(
      [
        hatchVoxel([0, 0, 0], 'steamIn', 'gt.hatch.steamInput'),
        hatchVoxel([1, 0, 0], 'itemIn', 'gt.hatch.steamInputBus', 'east'),
        hatchVoxel([2, 0, 0], 'fluidIn', 'gt.hatch.quadInput', 'up'),
        hatchVoxel([3, 0, 0], 'fluidIn', 'gt.hatch.inputHatch', 'down'),
      ],
      {
        hatches: [0, 1, 2, 3].map((x) => ({
          kind: 'fluidIn' as const,
          cell: [x, 0, 0] as Vec3,
          face: 'north' as Dir,
          unitIds: [0],
        })),
      },
    );
    const r = await exportSchematic(scene, {
      tiers: { hatchKeys: ['a', 'b', 'c', 'd'], hatchTiers: { c: 'IV', d: 'MV' } },
    });
    const s = await read(r.file);
    expect(s.tiles).toEqual([
      { id: 'BaseMetaTileEntity', x: 0, y: 0, z: 0, mID: 31040, mFacing: 2 },
      { id: 'BaseMetaTileEntity', x: 1, y: 0, z: 0, mID: 31046, mFacing: 5 },
      { id: 'BaseMetaTileEntity', x: 2, y: 0, z: 0, mID: 710, mFacing: 1 },
      { id: 'BaseMetaTileEntity', x: 3, y: 0, z: 0, mID: 52, mFacing: 0 },
    ]);
    expect(s.at(0, 0, 0)!.meta).toBe(0);
    expect(s.at(2, 0, 0)!.meta).toBe(2);
    expect(r.warnings).toEqual([]);
  });

  it('clamps a bus above UHV to UHV and says so', async () => {
    const scene = sceneOf([hatchVoxel([0, 0, 0], 'itemIn', 'gt.hatch.inputBus')], {
      hatches: [{ kind: 'itemIn', cell: [0, 0, 0], face: 'north', unitIds: [0] }],
    });
    const r = await exportSchematic(scene, { tiers: { hatchKeys: ['k'], hatchTiers: { k: 'UEV' } } });
    expect((await read(r.file)).tiles[0].mID).toBe(79);
    expect(r.warnings).toEqual([{ kind: 'hatchTier', hatch: 'itemIn', from: 'UEV', to: 'UHV', count: 1 }]);
  });

  it('builds a hatch GT has no mID for as its casing, with a warning', async () => {
    const scene = sceneOf([hatchVoxel([0, 0, 0], 'steamIn', 'gt.hatch.unknownThing')]);
    const r = await exportSchematic(scene);
    const s = await read(r.file);
    expect(s.tiles).toEqual([]);
    expect(s.at(0, 0, 0)).toEqual({ name: 'gregtech:gt.blockcasings', meta: 11 });
    expect(r.warnings).toEqual([{ kind: 'hatch', hatch: 'steamIn', tier: 'LV', count: 1 }]);
  });
});

describe('what has no in-game block', () => {
  it('is stone, counted by id, and never dropped', async () => {
    const scene = sceneOf([
      voxel([0, 0, 0], 'nonsense.block'),
      voxel([1, 0, 0], 'nonsense.block'),
      voxel([2, 0, 0], 'gt.frame.steel'),
      voxel([3, 0, 0], 'gt5u.magicCasing.0'),
      voxel([4, 0, 0], 'site.singleblock', { kind: 'controller' }),
    ]);
    const r = await exportSchematic(scene);
    const s = await read(r.file);
    for (let x = 0; x < 5; x++) expect(s.at(x, 0, 0)).toEqual({ name: 'minecraft:stone', meta: 0 });
    expect(r.warnings).toEqual([
      { kind: 'block', id: 'nonsense.block', count: 2 },
      { kind: 'meta', id: 'gt.frame.steel', registry: 'gregtech:gt.blockframes@305', count: 1 },
      { kind: 'block', id: 'gt5u.magicCasing.0', count: 1 },
      { kind: 'controller', id: 'site.singleblock', count: 1 },
    ]);
  });
});

describe('glass', () => {
  const glass = sceneOf([voxel([0, 0, 0], 'gt.glass.reinforced')]);
  const withHatch = () =>
    sceneOf([voxel([0, 0, 0], 'gt.glass.reinforced'), hatchVoxel([1, 0, 0], 'energy', 'gt.hatch.energy')], {
      hatches: [{ kind: 'energy', cell: [1, 0, 0], face: 'north', unitIds: [0] }],
    });

  it('is Borosilicate Glass at the planned tier', async () => {
    const s = await read((await exportSchematic(glass, { glassTier: 'LuV' })).file);
    expect(s.at(0, 0, 0)).toEqual({ name: 'bartworks:BW_TieredGlass', meta: 3 });
  });

  it('is the lowest tier that allows the energy hatches, at least HV', async () => {
    expect((await read((await exportSchematic(glass)).file)).at(0, 0, 0)!.meta).toBe(0);
    const s = await read(
      (await exportSchematic(withHatch(), { tiers: { machineTier: 'EV', hatchKeys: ['energy:0'] } })).file,
    );
    expect(s.at(0, 0, 0)).toEqual({ name: 'bartworks:BW_TieredGlass', meta: 1 });
  });

  it('tops out at UXV, the strongest glass there is', async () => {
    const r = await exportSchematic(withHatch(), {
      tiers: { hatchKeys: ['energy:0'], hatchTiers: { 'energy:0': 'UXV' } },
    });
    expect(r.warnings).toEqual([]);
    expect((await read(r.file)).at(0, 0, 0)!.meta).toBe(10);
  });
});

describe('a template', () => {
  const group = (extra: Partial<SiteGroup> = {}): SiteGroup => ({
    id: 'g1',
    multiblockId: 'electric-blast-furnace',
    count: 1,
    limits: { x: null, y: 1, z: null },
    enabledHatches: ['energy', 'maintenance', 'muffler', 'itemIn'],
    origin: [4, 4],
    rotation: 0,
    tier: 'MV',
    ...extra,
  });
  const site: SiteState = {
    v: 1,
    kind: 'site',
    size: [16, 14],
    corridor: 2,
    groups: [group()],
    links: [{ id: 'l', from: { port: 'p' }, to: { group: 'g1' }, resource: 'item:a' }],
    ports: [{ id: 'p', dir: 'in', resource: 'item:a' }],
    resources: { 'item:a': { kind: 'item', name: 'A', color: '#ff0000' } },
    colors: {},
    floor: 'gt.casing.solidSteel',
  };
  const built = createSiteBuilder()(site, { pipes: true, cables: false, below: true });

  it('writes the floor below ground, the chest port, the pipes as stained glass and the machines', async () => {
    const r = await exportSchematic(built.scene, { tiers: siteBomTiers(built.groups) });
    const s = await read(r.file);
    const { scene } = built;
    // The lowest cell is the floor (or a trench under it); the file starts there.
    const pipeCells = scene.pipes!.flatMap((n) => n.paths.flat().map((c) => c.map(Math.floor)));
    const all = [...scene.voxels.map((v) => [...v.pos]), ...pipeCells, [0, scene.floor!.y, 0]];
    const lo = [0, 1, 2].map((i) => Math.min(...all.map((c) => c[i])));
    expect(lo[1]).toBeLessThanOrEqual(-1);
    expect(s.height).toBe(Math.max(...all.map((c) => c[1] + 1)) - lo[1]);
    expect(s.at(-lo[0], scene.floor!.y - lo[1], -lo[2])).toEqual({
      name: 'gregtech:gt.blockcasings2',
      meta: 0,
    });
    // The floor layer is the whole area but the holes pipes pass through; nothing else is in that layer here.
    const holes = new Set(scene.floor!.holes.map((h) => h.join()));
    let floor = 0;
    for (let x = 0; x < s.width; x++)
      for (let z = 0; z < s.length; z++)
        if (s.at(x, scene.floor!.y - lo[1], z)?.name === 'gregtech:gt.blockcasings2') floor++;
    expect(floor).toBe(16 * 14 - holes.size);

    const port = scene.voxels.find((v) => v.blockId === 'site.port.item')!;
    expect(s.at(port.pos[0] - lo[0], port.pos[1] - lo[1], port.pos[2] - lo[2])!.name).toBe('minecraft:chest');

    expect(pipeCells.length).toBeGreaterThan(0);
    const [cx, cy, cz] = pipeCells[0];
    expect(s.at(cx - lo[0], cy - lo[1], cz - lo[2])).toEqual({ name: 'minecraft:stained_glass', meta: 14 });

    const ctrl = scene.voxels.find((v) => v.kind === 'controller' && v.blockId.startsWith('gregtech:'))!;
    expect(
      s.tiles.some(
        (t) =>
          t.mID === 1000 &&
          [t.x, t.y, t.z].join() === [ctrl.pos[0] - lo[0], ctrl.pos[1] - lo[1], ctrl.pos[2] - lo[2]].join(),
      ),
    ).toBe(true);
    // MV energy hatches: tier 2, data value 1, mID 42.
    expect(s.tiles.filter((t) => t.mID === 42)).toHaveLength(1);
    expect(r.warnings).toEqual([]);
  });
});
