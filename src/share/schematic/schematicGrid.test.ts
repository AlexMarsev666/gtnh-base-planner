import { describe, expect, it } from 'vitest';
import { JUNCTION_COLOR } from '../../model/colors';
import type { Dir } from '../../model/core/types';
import { catalog } from '../../data/catalog';
import { controllerMid, loadSchematicIds, registryOf } from '../../data/schematicIds';
import { exportSchematic, nearestDye } from './build';
import { modifiedUtf8, nbt, writeNbt } from './nbt';
import { gunzip, read, sceneOf, voxel } from './testUtil';

await loadSchematicIds();

describe('nbt bytes', () => {
  it('writes a fixed document exactly, an empty list naming its element type', () => {
    const bytes = writeNbt('A', {
      n: nbt.byte(1),
      l: nbt.list('compound', []),
      s: nbt.string('hi'),
      i: nbt.int(-2),
    });
    // prettier-ignore
    expect([...bytes]).toEqual([
      0x0a, 0, 1, 0x41, // root compound "A"
      0x01, 0, 1, 0x6e, 0x01, // byte n = 1
      0x09, 0, 1, 0x6c, 0x0a, 0, 0, 0, 0, // list l of compound, length 0
      0x08, 0, 1, 0x73, 0, 2, 0x68, 0x69, // string s = "hi"
      0x03, 0, 1, 0x69, 0xff, 0xff, 0xff, 0xfe, // int i = -2
      0x00, // end
    ]);
  });

  it("encodes strings as Java's modified UTF-8", () => {
    expect([...modifiedUtf8('\u0000')]).toEqual([0xc0, 0x80]);
    expect([...modifiedUtf8('é')]).toEqual([0xc3, 0xa9]);
    // U+1F600 is the surrogate pair D83D DE00, each half on 3 bytes.
    expect([...modifiedUtf8('\u{1F600}')]).toEqual([0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80]);
    // The tag's length is that of the encoded bytes: 1 + 2 + 6.
    const bytes = writeNbt('R', { s: nbt.string('a\u0000\u{1F600}') });
    expect([...bytes.subarray(8, 10)]).toEqual([0, 9]);
  });
});

describe('the grid', () => {
  it('indexes x + (y * length + z) * width and starts with the known header', async () => {
    const scene = sceneOf([
      voxel([0, 0, 0], 'gt.casing.heatProof'),
      voxel([1, 2, 3], 'gt.casing.solidSteel'),
    ]);
    const r = await exportSchematic(scene);
    expect(r.size).toEqual({ width: 2, height: 3, length: 4 });
    const raw = await gunzip(r.file);
    const text = (s: string) => [...new TextEncoder().encode(s)];
    expect([...raw.subarray(0, 31)]).toEqual([
      0x0a,
      0,
      9,
      ...text('Schematic'),
      0x08,
      0,
      9,
      ...text('Materials'),
      0,
      5,
      ...text('Alpha'),
    ]);
    const s = await read(r.file);
    const blocks = s.root.Blocks as Uint8Array;
    expect(blocks).toHaveLength(24);
    // 1 + (2 * 4 + 3) * 2 = 23
    expect(blocks[0]).toBe(1);
    expect(blocks[23]).toBe(2);
    expect([...blocks].filter((b) => b !== 0)).toHaveLength(2);
    expect(s.mapping).toEqual({ 'gregtech:gt.blockcasings': 1, 'gregtech:gt.blockcasings2': 2 });
    expect(s.at(1, 2, 3)).toEqual({ name: 'gregtech:gt.blockcasings2', meta: 0 });
  });

  it('is one air block and an empty warning for an empty scene', async () => {
    const r = await exportSchematic(sceneOf([]));
    expect(r.size).toEqual({ width: 1, height: 1, length: 1 });
    expect(r.warnings).toEqual([{ kind: 'empty' }]);
    expect([...((await read(r.file)).root.Blocks as Uint8Array)]).toEqual([0]);
  });

  it('lets a voxel win over a pipe and a pipe over the floor', async () => {
    const scene = sceneOf([voxel([0, 0, 0], 'gt.casing.heatProof')], {
      floor: { y: 0, blockId: 'gt.casing.solidSteel', size: [2, 2], holes: [[1, 1]] },
      pipes: [
        {
          kind: 'itemIn',
          color: '#ff0000',
          paths: [
            [
              [1.5, 0.5, 0.5],
              [0.5, 0.5, 0.5],
            ],
          ],
          length: 2,
          connected: 1,
          total: 1,
        },
      ],
    });
    const s = await read((await exportSchematic(scene)).file);
    expect(s.at(0, 0, 0)).toEqual({ name: 'gregtech:gt.blockcasings', meta: 11 });
    expect(s.at(1, 0, 0)).toEqual({ name: 'minecraft:stained_glass', meta: 14 });
    expect(s.at(0, 0, 1)).toEqual({ name: 'gregtech:gt.blockcasings2', meta: 0 });
    // The hole is air.
    expect(s.at(1, 0, 1)).toBeNull();
  });

  it('draws a junction cell in the junction colour', async () => {
    const scene = sceneOf([], {
      junctions: [
        {
          cell: [0, 0, 0],
          kind: 'itemIn',
          nets: [1, 2],
          colors: ['#ff0000', '#00ff00'],
          hatch: [0, 0, 1],
          face: 'south',
        },
      ],
    });
    const s = await read((await exportSchematic(scene)).file);
    expect(s.at(0, 0, 0)).toEqual({ name: 'minecraft:stained_glass', meta: nearestDye(JUNCTION_COLOR) });
  });

  it('puts an item port in a chest facing out, other ports in glass', async () => {
    const port = (x: number, id: string, facing: Dir) => voxel([x, 0, 0], id, { kind: 'controller', facing });
    const r = await exportSchematic(
      sceneOf([
        port(0, 'site.port.item', 'east'),
        port(1, 'site.port.item', 'south'),
        port(2, 'site.port.item', 'west'),
        port(3, 'site.port.item', 'up'),
        port(4, 'site.port.fluid', 'north'),
        port(5, 'site.port.power', 'north'),
      ]),
    );
    const s = await read(r.file);
    expect([0, 1, 2, 3].map((x) => s.at(x, 0, 0))).toEqual([
      { name: 'minecraft:chest', meta: 5 },
      { name: 'minecraft:chest', meta: 3 },
      { name: 'minecraft:chest', meta: 4 },
      { name: 'minecraft:chest', meta: 2 },
    ]);
    expect(s.at(4, 0, 0)).toEqual({ name: 'minecraft:glass', meta: 0 });
    expect(s.at(5, 0, 0)).toEqual({ name: 'minecraft:glass', meta: 0 });
    expect(s.tiles).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('maps what overflows the 255 block names to stone and counts it', async () => {
    const scene = sceneOf(Array.from({ length: 300 }, (_, i) => voxel([i, 0, 0], `test:b${i}@0`)));
    const r = await exportSchematic(scene);
    const s = await read(r.file);
    expect(Object.keys(s.mapping)).toHaveLength(255);
    expect(s.at(253, 0, 0)).toEqual({ name: 'test:b253', meta: 0 });
    expect(s.at(254, 0, 0)).toEqual({ name: 'minecraft:stone', meta: 0 });
    expect(s.at(299, 0, 0)).toEqual({ name: 'minecraft:stone', meta: 0 });
    expect(r.warnings).toEqual([{ kind: 'tooManyBlocks', count: 46 }]);
  });
});

describe('frames', () => {
  it('are the frame block with the material as meta up to 255, stone with a warning above', async () => {
    const r = await exportSchematic(
      sceneOf([
        voxel([0, 0, 0], 'gt.frame.iron'),
        voxel([1, 0, 0], 'gt.frame.titanium'),
        voxel([2, 0, 0], 'gt.frame.steel'),
        voxel([3, 0, 0], 'gt.frame.stainless'),
      ]),
    );
    const s = await read(r.file);
    expect(s.at(0, 0, 0)).toEqual({ name: 'gregtech:gt.blockframes', meta: 32 });
    expect(s.at(1, 0, 0)).toEqual({ name: 'gregtech:gt.blockframes', meta: 28 });
    expect(s.at(2, 0, 0)).toEqual({ name: 'minecraft:stone', meta: 0 });
    expect(s.tiles).toEqual([]);
    expect(r.warnings).toEqual([
      { kind: 'meta', id: 'gt.frame.steel', registry: 'gregtech:gt.blockframes@305', count: 1 },
      { kind: 'meta', id: 'gt.frame.stainless', registry: 'gregtech:gt.blockframes@306', count: 1 },
    ]);
  });
});

describe('controller mIDs', () => {
  it('agree between the block table and the controller table for every catalog entry', () => {
    for (const def of catalog) {
      const mid = controllerMid(def.id);
      if (mid === undefined) continue;
      expect(registryOf(def.controller.blockId), def.id).toBe(`gregtech:gt.blockmachines@${mid}`);
    }
  });
});
