import { expect } from 'vitest';
import type { Dir, Vec3 } from '../../model/core/types';
import type { HatchKind } from '../../model/multiblock/types';
import type { SceneModel, Voxel } from '../../model/render/types';

/** Helpers of the schematic tests: a reader for what the writer produces, and scenes by hand. */

// ---------------------------------------------------------------------------------------------------------
// A test-only NBT reader (gunzip, then the tags the writer produces).

export type Parsed = number | string | Uint8Array | Parsed[] | { [k: string]: Parsed };

export async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function parseNbt(bytes: Uint8Array): { name: string; root: { [k: string]: Parsed } } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const u8 = () => view.getUint8(at++);
  const i16 = () => ((at += 2), view.getInt16(at - 2));
  const i32 = () => ((at += 4), view.getInt32(at - 4));
  const text = () => {
    const n = view.getUint16(at);
    at += 2;
    return new TextDecoder().decode(bytes.subarray(at, (at += n)));
  };
  const payload = (type: number): Parsed => {
    switch (type) {
      case 1:
        return view.getInt8(at++);
      case 2:
        return i16();
      case 3:
        return i32();
      case 7: {
        const n = i32();
        return bytes.slice(at, (at += n));
      }
      case 8:
        return text();
      case 9: {
        const of = u8();
        return Array.from({ length: i32() }, () => payload(of));
      }
      case 10: {
        const out: { [k: string]: Parsed } = {};
        for (let t = u8(); t !== 0; t = u8()) {
          const name = text();
          out[name] = payload(t);
        }
        return out;
      }
      default:
        throw new Error(`tag ${type}`);
    }
  };
  expect(u8()).toBe(10);
  const name = text();
  return { name, root: payload(10) as { [k: string]: Parsed } };
}

export interface Read {
  width: number;
  height: number;
  length: number;
  /** Block name and data at a schematic cell, `null` for air. */
  at: (x: number, y: number, z: number) => { name: string; meta: number } | null;
  tiles: { x: number; y: number; z: number; mID: number; mFacing: number }[];
  mapping: Record<string, number>;
  root: { [k: string]: Parsed };
}

export async function read(file: Uint8Array): Promise<Read> {
  const { name, root } = parseNbt(await gunzip(file));
  expect(name).toBe('Schematic');
  expect(root.Materials).toBe('Alpha');
  const [width, height, length] = [root.Width, root.Height, root.Length] as number[];
  const blocks = root.Blocks as Uint8Array;
  const data = root.Data as Uint8Array;
  expect(blocks.length).toBe(width * height * length);
  expect(data.length).toBe(blocks.length);
  const mapping = root.SchematicaMapping as Record<string, number>;
  const byId = new Map(Object.entries(mapping).map(([n, id]) => [id, n]));
  return {
    width,
    height,
    length,
    at: (x, y, z) => {
      const i = x + (y * length + z) * width;
      return blocks[i] === 0 ? null : { name: byId.get(blocks[i])!, meta: data[i] };
    },
    tiles: root.TileEntities as Read['tiles'],
    mapping,
    root,
  };
}

export const voxel = (pos: Vec3, blockId: string, extra: Partial<Voxel> = {}): Voxel => ({
  pos,
  blockId,
  kind: 'casing',
  unitIds: [0],
  ...extra,
});
export const colors = {} as SceneModel['colors'];
export const sceneOf = (voxels: Voxel[], extra: Partial<SceneModel> = {}): SceneModel => ({
  voxels,
  hatches: [],
  pipes: null,
  bounds: { min: [0, 0, 0], max: [1, 1, 1] },
  colors,
  ...extra,
});
export const hatchVoxel = (pos: Vec3, hatchKind: HatchKind, blockId: string, facing: Dir = 'north'): Voxel =>
  voxel(pos, blockId, { kind: 'hatch', hatchKind, facing, baseBlockId: 'gt.casing.heatProof' });
