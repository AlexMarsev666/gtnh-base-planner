import { describe, expect, it } from 'vitest';
import { checkHatchTables, hatchBlockMids, hatchMidTable, readMetaTileIds } from './hatch-mids.mjs';

// Entries copied from GT5-Unofficial 5.09.54.205 (MetaTileEntityIDs).
const SRC = `
package gregtech.api.enums;

public enum MetaTileEntityIDs {

    ENERGY_HATCH_LV(41),
    ENERGY_HATCH_MV(42), // a comment (7)
    ENERGY_HATCH_DEBUG(11304),
    INPUT_HATCH_EV(54),
    INPUT_HATCH_ME(2717),
    INPUT_BUS_LV(71),
    INPUT_BUS_ME(2718),
    MAINTENANCE_HATCH(90),
    AUTO_MAINTENANCE_HATCH(111),
    QUADRUPLE_INPUT_HATCHES_EV(200),
    QUADRUPLE_INPUT_HATCHES_MAX(719),
    DATA_ACCESS_HATCH(145),
    ADVANCED_DATA_ACCESS_HATCH(146),
    Hatch_Input_Steam(31040),
    Hatch_Input_Bus_Steam(31046),
    COKE_OVEN_HATCH(237);

    public final int ID;
}`;

describe('readMetaTileIds', () => {
  it('reads every NAME(id) entry of the enum, without the comments', () => {
    const ids = readMetaTileIds(SRC);
    expect(ids.get('ENERGY_HATCH_LV')).toBe(41);
    expect(ids.get('ENERGY_HATCH_MV')).toBe(42);
    expect(ids.get('ADVANCED_DATA_ACCESS_HATCH')).toBe(146);
    expect(ids.has('ID')).toBe(false);
  });

  it('rejects a source that has no such enum', () => {
    expect(() => readMetaTileIds('class A {}')).toThrow();
  });
});

describe('hatchMidTable', () => {
  const table = hatchMidTable(readMetaTileIds(SRC));

  it('keys the tiered hatches by planner kind and tier', () => {
    expect(table.energy).toEqual({ LV: 41, MV: 42 });
    expect(table.fluidIn).toEqual({ EV: 54 });
    expect(table.itemIn).toEqual({ LV: 71 });
    expect(table.quadIn).toEqual({ EV: 200, MAX: 719 });
  });

  it('puts the hatches that have one block for every tier under *', () => {
    expect(table.maintenance).toEqual({ '*': 90 });
    expect(table.dataAccess).toEqual({ '*': 145 });
  });

  it('leaves out kinds GT has no hatch for, and debug, ME and automatic variants', () => {
    expect(table.dynamo).toBeUndefined();
    expect(table.muffler).toBeUndefined();
    expect(table.energy.DEBUG).toBeUndefined();
    expect(table.fluidIn.ME).toBeUndefined();
  });
});

describe('hatchBlockMids', () => {
  it('maps the hatch blocks that are one specific hatch', () => {
    expect(hatchBlockMids(readMetaTileIds(SRC))).toEqual({
      'gt.hatch.steamInput': 31040,
      'gt.hatch.steamInputBus': 31046,
      'gt.cokeOvenHatch': 237,
    });
  });
});

describe('checkHatchTables', () => {
  const kinds = Object.fromEntries(
    ['energy', 'dynamo', 'fluidIn', 'fluidOut', 'itemIn', 'itemOut', 'maintenance', 'muffler'].map((k) => [
      k,
      { LV: 1 },
    ]),
  );
  const blocks = {
    'gt.hatch.steamInput': 1,
    'gt.hatch.steamInputBus': 2,
    'gt.hatch.steamOutputBus': 3,
    'gt.cokeOvenHatch': 4,
  };

  it('accepts a complete table', () => {
    expect(() => checkHatchTables(kinds, blocks)).not.toThrow();
  });

  it('fails on a missing required kind or hatch block', () => {
    const { energy: _energy, ...noEnergy } = kinds;
    expect(() => checkHatchTables(noEnergy, blocks)).toThrow(/kind energy/);
    const { 'gt.cokeOvenHatch': _hatch, ...noCoke } = blocks;
    expect(() => checkHatchTables(kinds, noCoke)).toThrow(/block gt.cokeOvenHatch/);
  });
});
