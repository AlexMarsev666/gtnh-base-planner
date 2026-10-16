import { describe, expect, it } from 'vitest';
import { TIERS } from '../model/core/types';
import { catalog } from './catalog';
import { COILS } from './coils';
import { FLOOR_BLOCKS } from './floor';
import { controllerMid, hatchMid, loadSchematicIds, registryOf } from './schematicIds';

await loadSchematicIds();

/** Block ids with no in-game block, and why: the exporter writes a machine, a port or nothing for them. */
const NO_BLOCK: [RegExp, string][] = [
  [/^gt\.hatch\./, 'a hatch: written as a GT machine by its kind and tier (hatchMid)'],
  [/^gt\.controller$/, 'the stand-in controller: written as a machine (controllerMid)'],
  [/^gt\.cokeOvenHatch$/, 'the Coke Oven hatch: a machine (hatchBlockMid)'],
  [/^site\./, 'planner only (single-block stand-ins, placeholders, ports)'],
];
/**
 * Blocks of the four entries the dump cannot build (Thaumcraft, Forestry, Ender IO and the Space Elevator's
 * GTNH-Intergalactic classes are not in its dev server), still on the ids of the old source converter. The
 * exporter reports them as missing.
 */
const NOT_IN_DUMP = /^(ext\.|gt5u\.|gt\.frame\.neutronium$)/;
const UNDUMPED_ENTRIES = new Set([
  'extreme-entity-crusher',
  'large-essentia-smeltery',
  'research-completer',
  'space-elevator',
]);

const allowed = (id: string) => NO_BLOCK.some(([re]) => re.test(id));

/** Every block id a catalog entry shows: structure, controller, hatch looks. */
function idsOf(def: (typeof catalog)[number]): string[] {
  return [
    ...Object.values(def.legend).map((e) => e.blockId),
    def.controller.blockId,
    ...Object.values(def.hatchBlocks ?? {}),
  ].filter((id): id is string => !!id);
}

describe('registryOf', () => {
  it('knows the anchors', () => {
    expect(registryOf('gt.casing.heatProof')).toBe('gregtech:gt.blockcasings@11');
    expect(registryOf('gt.coil.cupronickel')).toBe('gregtech:gt.blockcasings5@0');
    expect(registryOf('mc.ironBlock')).toBe('minecraft:iron_block@0');
    // A controller block that is a planner id resolves to its machine.
    expect(registryOf('gt.cokeOvenController')).toBe('gregtech:gt.blockmachines@236');
    expect(registryOf('gt.casing.solidSteel')).toBe('gregtech:gt.blockcasings2@0');
  });

  it('passes the ids of generated entries through', () => {
    expect(registryOf('gregtech:gt.blockcasings2@12')).toBe('gregtech:gt.blockcasings2@12');
    expect(registryOf('miscutils:gtplusplus.blockcasings.2@6')).toBe('miscutils:gtplusplus.blockcasings.2@6');
  });

  it('has no block for machines, planner-only ids or unknown ids', () => {
    expect(registryOf('gt.hatch.energy')).toBeUndefined();
    expect(registryOf('site.port.item')).toBeUndefined();
    expect(registryOf('nonsense')).toBeUndefined();
  });

  it('covers every block id of every catalog entry, the floor and the coils', () => {
    const missing = new Set<string>();
    for (const def of catalog) {
      for (const id of idsOf(def)) {
        if (registryOf(id) || allowed(id)) continue;
        if (UNDUMPED_ENTRIES.has(def.id) && NOT_IN_DUMP.test(id)) continue;
        missing.add(`${def.id}: ${id}`);
      }
    }
    for (const id of [...FLOOR_BLOCKS, ...COILS.map((c) => c.blockId)])
      if (!registryOf(id)) missing.add(`floor/coil: ${id}`);
    expect([...missing]).toEqual([]);
  });

  it('keeps the exceptions honest: an undumped entry is generated, and nothing else is excepted', () => {
    for (const id of UNDUMPED_ENTRIES) {
      const def = catalog.find((d) => d.id === id);
      expect(def?.generated, id).toBe(true);
    }
    // An id listed as an exception must not also have a table entry (then the exception is stale).
    for (const def of catalog)
      for (const id of idsOf(def))
        if (allowed(id) || NOT_IN_DUMP.test(id)) expect(registryOf(id), id).toBeUndefined();
  });

  it('maps only to well-formed registry names', () => {
    for (const def of catalog)
      for (const id of idsOf(def)) {
        const r = registryOf(id);
        if (r) expect(r, id).toMatch(/^[\w]+:[^@\s]+@\d+$/);
      }
  });
});

describe('lookups of names that are properties of every object', () => {
  it('find nothing', () => {
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(registryOf(name), name).toBeUndefined();
      expect(controllerMid(name), name).toBeUndefined();
      expect(hatchMid('itemIn', 'LV', name), name).toBe(71);
    }
  });
});

describe('hatchMid', () => {
  it('reads the GT ids', () => {
    expect(hatchMid('energy', 'LV')).toBe(41);
    expect(hatchMid('dynamo', 'HV')).toBe(33);
    expect(hatchMid('itemIn', 'ULV')).toBe(70);
    expect(hatchMid('itemOut', 'UHV')).toBe(89);
    expect(hatchMid('fluidOut', 'MV')).toBe(62);
    expect(hatchMid('muffler', 'LV')).toBe(91);
  });

  it('has UEV and above where GT does', () => {
    expect(hatchMid('energy', 'UEV')).toBe(11300);
    expect(hatchMid('energy', 'UXV')).toBe(11303);
    expect(hatchMid('energy', 'MAX')).toBeUndefined();
  });

  it('is the Quadruple Input Hatch for an input hatch from EV, as the planner shows it', () => {
    expect(hatchMid('fluidIn', 'HV')).toBe(53);
    expect(hatchMid('fluidIn', 'EV')).toBe(200);
    expect(hatchMid('fluidIn', 'IV')).toBe(710);
    expect(hatchMid('fluidIn', 'MAX')).toBe(719);
  });

  it('gives the hatches that are one block for every tier at any tier', () => {
    for (const t of TIERS) {
      expect(hatchMid('maintenance', t)).toBe(90);
      expect(hatchMid('dataAccess', t)).toBe(145);
    }
  });

  it('has none where GT has no hatch', () => {
    expect(hatchMid('muffler', 'ULV')).toBeUndefined();
    expect(hatchMid('itemIn', 'UEV')).toBeUndefined();
    expect(hatchMid('steamIn', 'LV')).toBeUndefined();
  });

  it('is the specific hatch a hatchBlocks id names, at any tier', () => {
    expect(hatchMid('steamIn', 'ULV', 'gt.hatch.steamInput')).toBe(31040);
    expect(hatchMid('itemIn', 'LV', 'gt.hatch.steamInputBus')).toBe(31046);
    expect(hatchMid('itemOut', 'LV', 'gt.hatch.steamOutputBus')).toBe(31047);
    expect(hatchMid('itemIn', 'LV', 'gt.cokeOvenHatch')).toBe(237);
    expect(hatchMid('itemIn', 'LV', 'gt.hatch.inputBus')).toBe(71);
  });
});

describe('controllerMid', () => {
  it('knows the controllers of the dump and the hand-made entries', () => {
    expect(controllerMid('electric-blast-furnace')).toBe(1000);
    expect(controllerMid('coke-oven')).toBe(236);
  });

  it('is missing only for the entries the dump cannot build', () => {
    const none = catalog.filter((d) => controllerMid(d.id) === undefined).map((d) => d.id);
    expect(none.sort()).toEqual([...UNDUMPED_ENTRIES].sort());
  });
});
