import { describe, expect, it } from 'vitest';
import {
  alignEntry,
  buildRegistry,
  checkAligned,
  matchByName,
  ownBlockIds,
  pairEntries,
} from './block-registry.mjs';

const def = {
  id: 'test-furnace',
  name: 'Test Furnace',
  source: 'https://example.invalid/blob/x/src/main/java/gregtech/MTETestFurnace.java',
  size: [3, 2, 1],
  layers: [['b~b'], ['KKK']],
  legend: {
    b: { blockId: 'gt.casing.heatProof' },
    K: { blockId: 'gt.coil.cupronickel' },
  },
  controller: { pos: [1, 0, 0], facing: 'north', blockId: 'gregtech:gt.blockmachines@1000' },
};

// The dump builds the controller facing north: d is the delta from the controller block.
const block = (d: number[], name: string, meta: number) => ({ d, block: name, meta });
const doc = {
  controller: {
    registry_name: 'gregtech:gt.blockmachines',
    meta: 1000,
    source_class: 'gregtech.MTETestFurnace',
    display_name: 'Test Furnace',
  },
  variants: [
    {
      trigger_stack_size: 1,
      blocks: [
        block([-1, 0, 0], 'gregtech:gt.blockcasings', 11),
        block([0, 0, 0], 'gregtech:gt.blockmachines', 1000),
        // a hatch where the entry has a casing: a machine, no vote
        block([1, 0, 0], 'gregtech:gt.blockmachines', 71),
        block([-1, 1, 0], 'gregtech:gt.blockcasings5', 0),
        block([0, 1, 0], 'gregtech:gt.blockcasings5', 0),
        block([1, 1, 0], 'gregtech:gt.blockcasings5', 0),
      ],
    },
  ],
};

describe('alignEntry', () => {
  it('lets every dump block on a cell vote for the cell block id', () => {
    expect(alignEntry(def, doc)).toEqual({
      votes: {
        'gt.casing.heatProof': { 'gregtech:gt.blockcasings@11': 1 },
        'gt.coil.cupronickel': { 'gregtech:gt.blockcasings5@0': 3 },
      },
      controllerMid: 1000,
    });
  });

  it('turns the dump into the entry frame for another facing', () => {
    // Facing east, the dump's row along x runs along the entry's z.
    const east = {
      ...def,
      size: [1, 2, 3],
      layers: [
        ['b', '~', 'b'],
        ['K', 'K', 'K'],
      ],
      controller: { pos: [0, 0, 1], facing: 'east', blockId: def.controller.blockId },
    };
    const r = alignEntry(east, doc);
    expect('votes' in r && r.votes['gt.coil.cupronickel']).toEqual({ 'gregtech:gt.blockcasings5@0': 3 });
  });

  it('casts no vote where only one side is a heating coil', () => {
    // GT puts the coil in either of two places: the entry has the coil row where the dump has casing.
    const swapped = {
      ...doc,
      variants: [
        {
          trigger_stack_size: 1,
          blocks: [
            block([0, 0, 0], 'gregtech:gt.blockmachines', 1000),
            block([-1, 0, 0], 'gregtech:gt.blockcasings5', 0),
            block([-1, 1, 0], 'gregtech:gt.blockcasings8', 0),
            block([0, 1, 0], 'gregtech:gt.blockcasings5', 0),
          ],
        },
      ],
    };
    const r = alignEntry(
      { ...def, coils: { chars: ['K'] } },
      swapped,
      new Set(['gregtech:gt.blockcasings5@0']),
    );
    expect(r).toEqual({
      votes: { 'gt.coil.cupronickel': { 'gregtech:gt.blockcasings5@0': 1 } },
      controllerMid: 1000,
    });
  });

  it('refuses a dump that does not sit on the entry', () => {
    const far = {
      ...doc,
      variants: [
        {
          trigger_stack_size: 1,
          blocks: [
            block([0, 0, 0], 'gregtech:gt.blockmachines', 1000),
            ...[5, 6, 7].map((x) => block([x, 0, 0], 'gregtech:gt.blockcasings', 1)),
          ],
        },
      ],
    };
    expect(alignEntry(def, far).why).toMatch(/match 0\/3/);
  });
});

describe('buildRegistry', () => {
  it('takes the majority block of an id and lists the conflict', () => {
    const odd = {
      ...def,
      id: 'odd',
      name: 'Odd',
      source: 'https://example.invalid/blob/x/src/main/java/gregtech/MTEOdd.java',
    };
    const oddDoc = {
      ...doc,
      controller: { ...doc.controller, source_class: 'gregtech.MTEOdd', display_name: 'Odd' },
      variants: [
        {
          trigger_stack_size: 1,
          blocks: [
            block([0, 0, 0], 'gregtech:gt.blockmachines', 1000),
            block([-1, 0, 0], 'gregtech:other', 3),
            block([-1, 1, 0], 'gregtech:gt.blockcasings5', 0),
          ],
        },
      ],
    };
    const r = buildRegistry(
      [
        { def, doc },
        { def: odd, doc: oddDoc },
      ],
      [def, odd],
    );
    expect(r.blocks['gt.coil.cupronickel']).toBe('gregtech:gt.blockcasings5@0');
    // One cell each: the tie goes to the lower name, and is reported.
    expect(r.blocks['gt.casing.heatProof']).toBe('gregtech:gt.blockcasings@11');
    expect(r.report.conflicts).toEqual([
      'gt.casing.heatProof: gregtech:gt.blockcasings@11 x1, gregtech:other@3 x1',
    ]);
    expect(r.controllers).toEqual({ odd: 1000, 'test-furnace': 1000 });
  });

  it('reports an entry whose controller mID disagrees with the dump', () => {
    const wrong = { ...def, controller: { ...def.controller, blockId: 'gregtech:gt.blockmachines@999' } };
    const r = buildRegistry([{ def: wrong, doc }], [wrong]);
    expect(r.report.mismatched).toEqual(['test-furnace: entry 999, dump 1000']);
  });

  it('takes the controller mID from the dump when the entry has a planner id for it', () => {
    const own = { ...def, controller: { ...def.controller, blockId: 'gt.cokeOvenController' } };
    expect(buildRegistry([{ def: own, doc }], [own]).controllers).toEqual({ 'test-furnace': 1000 });
  });
});

describe('matchByName', () => {
  it('maps an id to the one block with its name, never a machine or an ambiguous name', () => {
    const named = [
      { id: 'gregtech:gt.blockcasings@0', name: 'ULV Machine Casing' },
      { id: 'gregtech:gt.blockcasings2@0', name: 'Solid Steel Machine Casing' },
      { id: 'gregtech:gt.blockcasings2@5', name: 'Twin' },
      { id: 'gregtech:gt.blockcasings2@6', name: 'Twin' },
      { id: 'gregtech:gt.blockmachines@236', name: 'Coke Oven' },
    ];
    const names = new Map([
      ['gt.casing.ulv', 'ULV Machine Casing'],
      ['gt.casing.twin', 'Twin'],
      ['gt.cokeOvenController', 'Coke Oven'],
      ['gt.casing.known', 'Solid Steel Machine Casing'],
      ['gt.hatch.energy', 'ULV Machine Casing'],
    ]);
    expect(matchByName(names, named, { 'gt.casing.known': 'x@1' })).toEqual({
      'gt.casing.ulv': 'gregtech:gt.blockcasings@0',
    });
  });
});

describe('pairEntries / ownBlockIds', () => {
  it('pairs an entry with the dump of its source class', () => {
    const r = pairEntries([def], [doc]);
    expect(r.pairs).toHaveLength(1);
    expect(r.unpaired).toEqual([]);
    expect(pairEntries([{ ...def, source: undefined }], [doc]).unpaired).toHaveLength(1);
  });

  it('lists the planner ids of a legend, not machines or game ids', () => {
    expect(
      ownBlockIds({
        ...def,
        legend: {
          a: { blockId: 'gt.casing.heatProof' },
          b: { blockId: 'gregtech:gt.blockcasings@11' },
          c: { blockId: 'gt.hatch.muffler' },
          d: { blockId: 'site.placeholder' },
        },
      }),
    ).toEqual(['gt.casing.heatProof']);
  });
});

describe('checkAligned', () => {
  it('fails when too few hand-made entries line up with the dump', () => {
    expect(() => checkAligned(34, 34)).not.toThrow();
    expect(() => checkAligned(34, 31)).not.toThrow();
    expect(() => checkAligned(34, 5)).toThrow(/5 of 34/);
    expect(() => checkAligned(34, 0)).toThrow();
  });
});
