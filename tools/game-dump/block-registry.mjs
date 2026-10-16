#!/usr/bin/env node
/**
 * Writes src/data/block-registry.generated.json: the in-game `registryName@meta` of the planner's own block ids
 * (`gt.casing.heatProof`, `gt.frame.steel`, `mc.ironBlock`, ...) and the controller mID of every catalog entry.
 *
 *   node tools/game-dump/block-registry.mjs --structures <dump>/structures/multiblocks [--write]
 *
 * Generated entries already use `registry@meta` ids (identity, not listed). A hand-made entry is laid over the
 * dump of its controller (the same frame as the hatch zones in build.mjs: the dump builds the controller facing
 * north, the entry's frame is that rotated until north is its `controller.facing`); every dump block that sits on
 * a cell of the entry votes for that cell's block id, and the id gets the block most of its cells have. Without
 * `--write` it only reports.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plannerBlockNames } from '../gt-source/casing-min.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MULTI_DIR = join(ROOT, 'src/data/multiblocks');
const OUT = join(ROOT, 'src/data/block-registry.generated.json');
/** Controller classes GT renamed since an entry was written (as in build.mjs): new name -> the old one. */
const RENAMED_CLASSES = { MTEPartProcessorModule: 'MTESMDProcessorModule' };
const MACHINE_BLOCK = 'gregtech:gt.blockmachines';
const REGISTRY_ID = /^\w+:[^@\s]+@\d+$/;
/** Planner ids that are machines or planner-only: never aligned with a dump block. */
const NOT_A_BLOCK = /^(gt\.hatch\.|gt\.controller|site\.|gregtech:gt\.blockmachines@)/;

const turnsOf = (facing) => ({ north: 0, east: 1, south: 2, west: 3 })[facing];

/**
 * Votes of one hand-made entry laid over the dump document of its controller: `{ votes, controllerMid }` with
 * `votes` as blockId -> (`registry@meta` -> cells), or `{ why }` when the dump does not sit on the entry. A cell
 * where only one side is a heating coil (`coilBlocks`, `registry@meta`; the entry's `coils.chars` are its coil
 * cells) casts no vote: GT lets a machine put its coil in either of two places (the Large Chemical Reactor), so
 * the entry's cell and the dump's block need not be the same thing there.
 */
export function alignEntry(def, doc, coilBlocks = new Set()) {
  const variant = [...doc.variants].sort((a, b) => a.trigger_stack_size - b.trigger_stack_size)[0];
  const ctrl = doc.controller;
  const ctrlBlock =
    variant.blocks.find(
      (b) => b.block === ctrl.registry_name && b.meta === ctrl.meta && b.d.join() === '0,0,0',
    ) ?? variant.blocks.find((b) => b.block === ctrl.registry_name && b.meta === ctrl.meta);
  if (!ctrlBlock) return { why: 'controller block not in the scan' };
  const turns = turnsOf(def.controller.facing);
  const at = (d) => {
    let [x, z] = [d[0] - ctrlBlock.d[0], d[2] - ctrlBlock.d[2]];
    for (let i = 0; i < turns; i++) [x, z] = [-z, x];
    return [
      x + def.controller.pos[0],
      d[1] - ctrlBlock.d[1] + def.controller.pos[1],
      z + def.controller.pos[2],
    ];
  };
  const [sx, sy, sz] = def.size;
  const charAt = ([x, y, z]) =>
    x >= 0 && x < sx && y >= 0 && y < sy && z >= 0 && z < sz ? ([...def.layers[y][z]][x] ?? ' ') : null;
  const solid = variant.blocks.filter((b) => b !== ctrlBlock);
  const coilChars = new Set(def.coils?.chars ?? []);
  const votes = {};
  let onStructure = 0;
  for (const b of solid) {
    const ch = charAt(at(b.d));
    if (ch === null || ch === ' ' || ch === '-') continue;
    onStructure++;
    const blockId = def.legend[ch]?.blockId;
    // A hatch standing where the entry has a casing is a machine, not that casing.
    if (!blockId || NOT_A_BLOCK.test(blockId) || b.block === MACHINE_BLOCK) continue;
    const key = `${b.block}@${b.meta}`;
    if (coilChars.has(ch) !== coilBlocks.has(key)) continue;
    const per = (votes[blockId] ??= {});
    per[key] = (per[key] ?? 0) + 1;
  }
  if (!solid.length || onStructure / solid.length < 0.9)
    return { why: `the dump's blocks match ${onStructure}/${solid.length} of its cells` };
  return { votes, controllerMid: ctrl.registry_name === MACHINE_BLOCK ? ctrl.meta : null };
}

/** Block ids a def uses in its legend that are the planner's own (not machines, not already `registry@meta`). */
export function ownBlockIds(def) {
  return Object.values(def.legend)
    .map((e) => e.blockId)
    .filter((id) => id && !REGISTRY_ID.test(id) && !NOT_A_BLOCK.test(id));
}

/**
 * The tables from the hand-made entries paired with their dump documents (`pairs`, `[{ def, doc }]`) and all
 * catalog entries (`defs`): `{ blocks, controllers, report }`. The block of an id is the one most of its cells
 * voted for; `report` lists what did not line up.
 */
export function buildRegistry(pairs, defs, coilBlocks = new Set()) {
  const total = {};
  const entries = {};
  const skipped = [];
  for (const { def, doc } of pairs) {
    const r = alignEntry(def, doc, coilBlocks);
    if (r.why) {
      skipped.push(`${def.id} (${r.why})`);
      continue;
    }
    entries[def.id] = r;
    for (const [id, per] of Object.entries(r.votes))
      for (const [key, n] of Object.entries(per)) {
        const t = (total[id] ??= {});
        t[key] = (t[key] ?? 0) + n;
      }
  }
  const blocks = {};
  const conflicts = [];
  for (const id of Object.keys(total).sort()) {
    const ranked = Object.entries(total[id]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    blocks[id] = ranked[0][0];
    if (ranked.length > 1) conflicts.push(`${id}: ${ranked.map(([k, n]) => `${k} x${n}`).join(', ')}`);
  }
  // Entries that have a cell of an id built from another block than the winner.
  const dissent = [];
  for (const [entry, r] of Object.entries(entries))
    for (const [id, per] of Object.entries(r.votes))
      for (const key of Object.keys(per)) if (key !== blocks[id]) dissent.push(`${entry}: ${id} ${key}`);
  // Controller mIDs: the `meta` of a gt.blockmachines controller block (checked against the dump where aligned),
  // or the dump's for an entry with a planner id for its controller (the Coke Oven).
  const controllers = {};
  const mismatched = [];
  for (const def of defs) {
    const m = /^gregtech:gt\.blockmachines@(\d+)$/.exec(def.controller.blockId);
    const dumped = entries[def.id]?.controllerMid ?? null;
    if (m) controllers[def.id] = Number(m[1]);
    else if (dumped !== null) {
      controllers[def.id] = dumped;
      // The planner id of that controller block is the machine, so a controller voxel resolves like a block.
      if (!REGISTRY_ID.test(def.controller.blockId))
        blocks[def.controller.blockId] = `${MACHINE_BLOCK}@${dumped}`;
    }
    if (m && dumped !== null && Number(m[1]) !== dumped)
      mismatched.push(`${def.id}: entry ${m[1]}, dump ${dumped}`);
  }
  const sorted = Object.fromEntries(Object.entries(controllers).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { blocks, controllers: sorted, report: { skipped, conflicts, dissent, mismatched } };
}

/**
 * Planner ids no entry's dump aligned (a block the catalog does not use, the ULV casing of the floor) whose display
 * name (`plannerNames`, id -> name) is the name of exactly one block in `named` (the dump's blocks.generated.json,
 * `[{ id, name }]`). A machine block never counts. Returns id -> `registry@meta`.
 */
export function matchByName(plannerNames, named, blocks) {
  const byName = new Map();
  for (const b of named) {
    if (b.id.startsWith(MACHINE_BLOCK + '@')) continue;
    byName.set(b.name, [...(byName.get(b.name) ?? []), b.id]);
  }
  const out = {};
  for (const [id, name] of plannerNames) {
    if (blocks[id] || REGISTRY_ID.test(id) || NOT_A_BLOCK.test(id)) continue;
    const ids = byName.get(name);
    if (ids?.length === 1) out[id] = ids[0];
  }
  return out;
}

/** Pairs each hand-made entry with the dump document of its controller class (by name when a class has several). */
export function pairEntries(defs, docs) {
  const byClass = new Map();
  for (const d of docs) {
    const outer = d.controller.source_class.split('$')[0].split('.').pop();
    byClass.set(outer, [...(byClass.get(outer) ?? []), d]);
  }
  const pairs = [];
  const unpaired = [];
  for (const def of defs) {
    const cls = /\/(\w+)\.java$/.exec(def.source ?? '')?.[1];
    const cands = (cls && (byClass.get(cls) ?? byClass.get(RENAMED_CLASSES[cls]))) || [];
    const doc =
      cands.find((d) => d.controller.display_name === def.name) ?? (cands.length === 1 ? cands[0] : null);
    if (doc) pairs.push({ def, doc });
    else
      unpaired.push(
        `${def.id} (${cands.length ? 'several dump controllers, none by its name' : 'not in the dump'})`,
      );
  }
  return { pairs, unpaired };
}

/** The share of hand-made entries that must line up with the dump for its table to be believed. */
export const MIN_ALIGNED = 0.9;

/** Throws when too few hand-made entries aligned (a dump of another version or frame, a wrong directory). */
export function checkAligned(handMade, aligned) {
  if (aligned < handMade * MIN_ALIGNED)
    throw new Error(`only ${aligned} of ${handMade} hand-made entries line up with the dump`);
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

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--structures');
  if (at < 0 || !args[at + 1]) throw new Error('usage: block-registry.mjs --structures <dir> [--write]');
  const dir = resolve(args[at + 1]);
  const docs = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  if (docs.length === 0) throw new Error(`no dump documents in ${dir}`);
  const all = readdirSync(MULTI_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(MULTI_DIR, f), 'utf8')));
  const hand = all.filter((d) => !d.generated);
  const coilBlocks = new Set(
    JSON.parse(readFileSync(join(ROOT, 'src/data/coils.generated.json'), 'utf8')).map((c) => c.blockId),
  );
  const { pairs, unpaired } = pairEntries(hand, docs);
  const { blocks, controllers, report } = buildRegistry(pairs, all, coilBlocks);
  checkAligned(hand.length, pairs.length - report.skipped.length);
  const named = JSON.parse(readFileSync(join(ROOT, 'src/data/blocks.generated.json'), 'utf8'));
  const byName = matchByName(plannerBlockNames(ROOT), named, blocks);
  Object.assign(blocks, byName);
  const wanted = new Set(all.flatMap(ownBlockIds));
  const unmapped = [...wanted].filter((id) => !blocks[id]).sort();
  const log = (s) => console.log(s);
  log(
    `hand-made entries ${hand.length}: aligned ${pairs.length - report.skipped.length}, unpaired ${unpaired.length}`,
  );
  log(`unpaired: ${unpaired.join('; ')}`);
  log(`not aligned: ${report.skipped.join('; ')}`);
  log(
    `planner block ids used ${wanted.size}, mapped ${wanted.size - unmapped.length}, unmapped: ${unmapped.join(', ')}`,
  );
  log(
    `ids mapped but unused by the catalog: ${Object.keys(blocks)
      .filter((id) => !wanted.has(id))
      .join(', ')}`,
  );
  log(
    `mapped by display name only (${Object.keys(byName).length}): ${Object.entries(byName)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')}`,
  );
  log(`conflicts (${report.conflicts.length}): ${report.conflicts.join('; ')}`);
  log(`entries off the winner (${report.dissent.length}): ${report.dissent.join('; ')}`);
  log(`controller mID mismatches: ${report.mismatched.join('; ') || 'none'}`);
  log(`controllers with an mID: ${Object.keys(controllers).length}/${all.length}`);
  if (args.includes('--write')) {
    const sortedBlocks = Object.fromEntries(Object.entries(blocks).sort(([a], [b]) => (a < b ? -1 : 1)));
    writeFileSync(OUT, await formatted(OUT, JSON.stringify({ blocks: sortedBlocks, controllers })));
    log(`wrote ${OUT}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
