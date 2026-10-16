import { TIERS, type Tier } from '../model/core/types';
import type { HatchKind } from '../model/multiblock/types';
import { QUAD_TIER } from '../model/tiers';

/**
 * In-game ids for the .schematic export, all read from the game (tools/game-dump/block-registry.mjs and
 * tools/gt-source/hatch-mids.mjs): the registry name and meta of a block, the mID of a hatch kind at a tier, the
 * mID of a multiblock's controller. Valid only after `loadSchematicIds()` has resolved.
 */
interface Tables {
  blocks: Readonly<Record<string, string>>;
  controllers: Readonly<Record<string, number>>;
  hatches: Readonly<Record<string, Readonly<Record<string, number>>>>;
  hatchBlocks: Readonly<Record<string, number>>;
}

let tables: Tables | undefined;
let loading: Promise<void> | undefined;

/** Loads the tables (a separate chunk). Idempotent: calls share one promise, until it fails. */
export function loadSchematicIds(): Promise<void> {
  loading ??= import('./schematicIdsData').then(
    (data) => {
      tables = data;
    },
    (err: unknown) => {
      loading = undefined; // a later call retries
      throw err;
    },
  );
  return loading;
}

/** An own entry of a table (never `constructor`, `__proto__` and the like from a block id). */
function own<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function loaded(): Tables {
  if (!tables) throw new Error('The schematic ids are not loaded yet: await loadSchematicIds() first.');
  return tables;
}

/** `registryName@meta` of a block id as it is in GT:NH (`minecraft:iron_block@0`), or undefined without one. */
export function registryOf(blockId: string): string | undefined {
  const mapped = own(loaded().blocks, blockId);
  if (mapped) return mapped;
  // The ids of the generated entries are the game's already.
  return /^\w+:[^@\s]+@\d+$/.test(blockId) ? blockId : undefined;
}

/** The mID of the one hatch a `hatchBlocks` id names (a steam hatch, the Coke Oven hatch), or undefined. */
export function hatchBlockMid(hatchBlockId: string): number | undefined {
  return own(loaded().hatchBlocks, hatchBlockId);
}

/**
 * The mID of the hatch of `kind` at `tier`, or undefined where GT has none (a bus above UHV). A fluid input
 * hatch from `QUAD_TIER` up is the Quadruple Input Hatch, as the planner shows it. `hatchBlockId` is the entry's
 * `hatchBlocks` id for the kind: when it names one specific hatch (the steam hatches and buses of the steam
 * multiblocks, the Coke Oven hatch) that hatch's mID wins, whatever the tier.
 */
export function hatchMid(kind: HatchKind, tier: Tier, hatchBlockId?: string): number | undefined {
  const t = loaded();
  const named = hatchBlockId === undefined ? undefined : hatchBlockMid(hatchBlockId);
  if (named !== undefined) return named;
  const row =
    kind === 'fluidIn' && TIERS.indexOf(tier) >= TIERS.indexOf(QUAD_TIER)
      ? own(t.hatches, 'quadIn')
      : own(t.hatches, kind);
  return row && (own(row, tier) ?? own(row, '*'));
}

/** The mID of a multiblock's controller (a `gregtech:gt.blockmachines` block), or undefined when unknown. */
export function controllerMid(multiblockId: string): number | undefined {
  return own(loaded().controllers, multiblockId);
}
