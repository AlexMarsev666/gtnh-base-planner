#!/usr/bin/env node
/**
 * The meta tile entity ids (mIDs) of the hatches the planner places, read from GT5-Unofficial's
 * `MetaTileEntityIDs` enum (`INPUT_HATCH_EV(54)`):
 *
 *   node tools/gt-source/hatch-mids.mjs <GT5-Unofficial checkout> [--write]
 *
 * writes `src/data/hatch-mids.generated.json`, `{ kinds, blocks }`. `kinds` is `{ <kind>: { <tier>: mID } }` for the
 * planner's hatch kinds (the tiers are those of `TIERS`, spelled as in the enum). `blocks` is `{ <hatch block id>:
 * mID }` for the hatch blocks of a multiblock's `hatchBlocks` that are not the tiered standard hatches (GT's steam
 * hatches and buses, which the steam multiblocks accept instead; the Coke Oven's hatch). A hatch GT has one block for at every tier (the maintenance
 * and data access hatches) is under the tier `*`. The Quadruple Input Hatch is the kind `quadIn`. Every enum
 * name is matched by the same rule, nothing is listed per tier: a kind is a name prefix, the tier its suffix.
 * Kinds and tiers GT has no hatch for are absent (the debug hatches and the ME ones do not match).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './java.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Voltage tier names as `TIERS` (src/model/core/types.ts) spells them; the enum uses the same spelling. */
export const TIER_NAMES = [
  'ULV',
  'LV',
  'MV',
  'HV',
  'EV',
  'IV',
  'LuV',
  'ZPM',
  'UV',
  'UHV',
  'UEV',
  'UIV',
  'UMV',
  'UXV',
  'MAX',
];

/** Planner hatch kind -> enum name prefix of its tiered hatches (`<prefix>_<TIER>`), or the whole name for `*`. */
export const TIERED = {
  energy: 'ENERGY_HATCH',
  dynamo: 'DYNAMO_HATCH',
  fluidIn: 'INPUT_HATCH',
  fluidOut: 'OUTPUT_HATCH',
  itemIn: 'INPUT_BUS',
  itemOut: 'OUTPUT_BUS',
  muffler: 'MUFFLER_HATCH',
  quadIn: 'QUADRUPLE_INPUT_HATCHES',
};
export const UNTIERED = {
  maintenance: 'MAINTENANCE_HATCH',
  dataAccess: 'DATA_ACCESS_HATCH',
};

/** Planner hatch block id (`hatchBlocks`) -> enum name of the one hatch it is, where it is not a tiered kind. */
export const OWN_BLOCKS = {
  'gt.hatch.steamInput': 'Hatch_Input_Steam',
  'gt.hatch.steamInputBus': 'Hatch_Input_Bus_Steam',
  'gt.hatch.steamOutputBus': 'Hatch_Output_Bus_Steam',
  'gt.cokeOvenHatch': 'COKE_OVEN_HATCH',
};

/** The enum's `NAME(id)` entries as a Map name -> id. */
export function readMetaTileIds(src) {
  const body = /\benum\s+MetaTileEntityIDs\s*\{([\s\S]*?);\s*(?:\n|$)/.exec(stripComments(src))?.[1];
  if (!body) throw new Error('MetaTileEntityIDs is not an enum');
  const ids = new Map();
  for (const m of body.matchAll(/\b(\w+)\s*\(\s*(\d+)\s*\)/g)) ids.set(m[1], Number(m[2]));
  return ids;
}

/** The table `{ kind: { tier: mID } }` from the enum's ids; only kinds and tiers that exist are present. */
export function hatchMidTable(ids) {
  const table = {};
  for (const [kind, prefix] of Object.entries(TIERED)) {
    const row = {};
    for (const tier of TIER_NAMES) {
      const id = ids.get(`${prefix}_${tier}`);
      if (id !== undefined) row[tier] = id;
    }
    if (Object.keys(row).length) table[kind] = row;
  }
  for (const [kind, name] of Object.entries(UNTIERED)) {
    const id = ids.get(name);
    if (id !== undefined) table[kind] = { '*': id };
  }
  return table;
}

/** The mIDs of the hatch blocks of `OWN_BLOCKS`; a block whose enum entry is missing is absent. */
export function hatchBlockMids(ids) {
  const out = {};
  for (const [block, name] of Object.entries(OWN_BLOCKS)) {
    const id = ids.get(name);
    if (id !== undefined) out[block] = id;
  }
  return out;
}

/** The file the table is written to (read by `src/data/schematicIds.ts`). */
export const TABLE_FILE = join(ROOT, 'src/data/hatch-mids.generated.json');

/** Kinds the exporter cannot do without; a table missing one (an enum that changed shape) is an error. */
export const REQUIRED_KINDS = [
  'energy',
  'dynamo',
  'fluidIn',
  'fluidOut',
  'itemIn',
  'itemOut',
  'maintenance',
  'muffler',
];

/** Throws when a required kind or a hatch block of `OWN_BLOCKS` is missing from what was read. */
export function checkHatchTables(kinds, blocks) {
  const missing = [
    ...REQUIRED_KINDS.filter((k) => !kinds[k]).map((k) => `kind ${k}`),
    ...Object.keys(OWN_BLOCKS)
      .filter((b) => blocks[b] === undefined)
      .map((b) => `block ${b}`),
  ];
  if (missing.length) throw new Error(`MetaTileEntityIDs has no entry for: ${missing.join(', ')}`);
}

export function hatchMids(checkout) {
  const file = join(checkout, 'src/main/java/gregtech/api/enums/MetaTileEntityIDs.java');
  const ids = readMetaTileIds(readFileSync(file, 'utf8'));
  const kinds = hatchMidTable(ids);
  const blocks = hatchBlockMids(ids);
  checkHatchTables(kinds, blocks);
  return { kinds, blocks };
}

async function formatted(file, text) {
  try {
    const prettier = await import('prettier');
    const options = (await prettier.resolveConfig(file)) ?? {};
    return await prettier.format(text, { ...options, filepath: file });
  } catch {
    return text;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const checkout = args.find((a) => !a.startsWith('--'));
  if (!checkout) {
    console.error('usage: node tools/gt-source/hatch-mids.mjs <GT5-Unofficial checkout> [--write]');
    process.exit(1);
  }
  const table = hatchMids(checkout);
  console.log('blocks'.padEnd(12), JSON.stringify(table.blocks));
  for (const [kind, row] of Object.entries(table.kinds))
    console.log(
      kind.padEnd(12),
      Object.entries(row)
        .map(([t, id]) => `${t}=${id}`)
        .join(' '),
    );
  if (args.includes('--write')) writeFileSync(TABLE_FILE, await formatted(TABLE_FILE, JSON.stringify(table)));
}
