import type { BomTiers, IoClass, IoRow } from './bom';
import type { Tier } from './core/types';
import type { HatchKind } from './multiblock/types';
import type { SceneModel } from './render/types';
import { isCable } from './routing/kinds';
import { hatchTier, planHatchKeys } from './tiers';
const IO_ORDER: IoClass[] = ['item', 'fluid', 'steam', 'energy'];

/** Class of pipe a hatch kind's network is made of (cables for energy and dynamo). */
export function ioClass(kind: HatchKind): IoClass | null {
  if (isCable(kind)) return 'energy';
  if (kind === 'itemIn' || kind === 'itemOut') return 'item';
  if (kind === 'fluidIn' || kind === 'fluidOut') return 'fluid';
  if (kind === 'steamIn') return 'steam';
  return null;
}

/** Whether a block id is a hatch or bus that any voltage tier can stand in for. */
export function isTiered(blockId: string): boolean {
  // Single-block machines come in every voltage tier as well (a tiered look already names its tier).
  if (blockId === 'site.singleblock' || (blockId.startsWith('site.machine.') && !blockId.includes('@')))
    return true;
  return blockId.startsWith('gt.hatch.') && blockId !== 'gt.hatch.maintenance';
}

export function hatchCellTiers(scene: SceneModel, tiers?: BomTiers) {
  const out = new Map<string, Tier>();
  if (tiers) {
    const keys = tiers.hatchKeys ?? planHatchKeys(scene.hatches);
    scene.hatches.forEach((h, i) => {
      const key = tiers.keyOf ? tiers.keyOf(h, i) : keys[i];
      const tier = hatchTier(h.kind, key, tiers.machineTier, tiers.hatchTiers);
      if (tier) out.set(h.cell.join(), tier);
      else out.delete(h.cell.join());
    });
  }
  return out;
}
export interface Group {
  blockId: string;
  tier?: Tier;
  kind: 'controller' | 'casing' | 'hatch';
  count: number;
  baseBlockId?: string;
  hatchKind?: HatchKind;
}
/** Raw material identities, before merging display names. Also used in workers without a texture atlas. */
export function materialCounts(scene: SceneModel, tiers?: BomTiers) {
  const cellTiers = hatchCellTiers(scene, tiers);
  const groups = new Map<string, Group>();
  for (const v of scene.voxels) {
    // Site ports mark where a resource enters or leaves the site; they are not blocks to build.
    if (!v.blockId || v.blockId.startsWith('site.port.')) continue;
    // Only hatches that come in any tier get one (not the maintenance hatch, not steam hatches).
    const tier =
      v.kind === 'hatch' && v.hatchKind !== 'steamIn' && isTiered(v.blockId)
        ? cellTiers.get(v.pos.join(','))
        : undefined;
    const groupKey = tier ? `${v.blockId}|${tier}` : v.blockId;
    const g = groups.get(groupKey);
    if (g) {
      g.count++;
      // A block that is a controller anywhere is listed as one.
      if (v.kind === 'controller') g.kind = 'controller';
    } else
      groups.set(groupKey, {
        blockId: v.blockId,
        tier,
        kind: v.kind,
        count: 1,
        baseBlockId: v.baseBlockId,
        hatchKind: v.hatchKind,
      });
  }
  // The floor of a site: a block per cell but the holes pipes and cables make.
  if (scene.floor) {
    const [fw, fd] = scene.floor.size;
    const count = fw * fd - scene.floor.holes.length;
    const g = groups.get(scene.floor.blockId);
    if (g) g.count += count;
    else groups.set(scene.floor.blockId, { blockId: scene.floor.blockId, kind: 'casing', count });
  }

  // Energy cables are split by their type (the net's label: HV Cable, MV Cable, ...); pipes stay by class,
  // since a pipe's resource names what it carries, not the pipe itself.
  const lengths = new Map<string, IoRow>();
  for (const net of scene.pipes ?? []) {
    const cls = ioClass(net.kind);
    if (!cls) continue;
    const label = cls === 'energy' && net.label ? net.label : undefined;
    const key = label ? `io:${cls}:${label}` : `io:${cls}`;
    const row = lengths.get(key);
    if (row) row.count += net.length;
    else
      lengths.set(key, {
        key,
        io: cls,
        ...(label ? { label } : {}),
        count: net.length,
      });
  }
  // The renderer draws one physical cell where compatible networks converge.
  for (const j of scene.junctions ?? []) {
    const cls = ioClass(j.kind);
    const row = lengths.get('io:' + cls);
    if (row && cls !== 'energy') row.count -= j.nets.length - 1;
  }
  const io = [...lengths.values()].filter((row) => row.count > 0);
  io.sort(
    (a, b) => IO_ORDER.indexOf(a.io) - IO_ORDER.indexOf(b.io) || (a.label ?? '').localeCompare(b.label ?? ''),
  );

  return { groups, io };
}
