import { describe, expect, it } from 'vitest';
import { catalog, getMultiblock } from './catalog';
import { multiblockForMachineType, multiblockForName } from './gtnhplanner-machines';

function countCells(id: string, block: string) {
  const d = getMultiblock(id)!;
  return [...d.layers.flat().join('')].filter((c) => d.legend[c]?.blockId === block).length;
}

describe('GTNH 2.9.3 controller dump', () => {
  it('links every controller to the released source', () => {
    for (const d of catalog) expect(d.source, d.id).toContain('/blob/5.09.54.277/');
  });

  it('uses the new extrusion casings and tungsten sheet metal', () => {
    const id = 'industrial-extrusion-machine';
    expect(countCells(id, 'gregtech:gt.blockcasings14@6')).toBe(7);
    expect(countCells(id, 'gregtech:gt.blockcasings14@7')).toBe(35);
    expect(countCells(id, 'gregtech:gt.sheetmetal@81')).toBe(24);
  });

  it('uses the new hearth shell and BEC energy slots', () => {
    expect(countCells('exothermic-hearth', 'gregtech:gt.blockcasings14@3')).toBe(1904);
    const d = getMultiblock('bose-einstein-condensate-observation-array')!;
    const slots = [...d.layers.flat().join('')].filter((c) => d.legend[c]?.hatches?.includes('energy'));
    expect(slots).toHaveLength(72);
  });

  it.each(['isamill-grinding-machine', 'precise-auto-assembler-mt-3662'])(
    'offers optional fluid output in %s',
    (id) => {
      const d = getMultiblock(id)!;
      expect(d.zones?.dot1.kinds).toContain('fluidOut');
      expect(d.hatchBlocks.fluidOut).toBe('gt.hatch.outputHatch');
      expect(d.requiredHatches?.fluidOut).toBeUndefined();
    },
  );

  it('uses the base channel selections of the chemical plant', () => {
    expect(countCells('exxonmobil-chemical-plant', 'gregtech:gt.blockcasings@0')).toBe(57);
    expect(countCells('exxonmobil-chemical-plant', 'gregtech:gt.blockcasings2@12')).toBe(18);
  });

  it('imports localized machine types and old names', () => {
    expect(multiblockForMachineType('IEM')).toBe('industrial-extrusion-machine');
    expect(multiblockForMachineType('PRASS')).toBe('precise-auto-assembler-mt-3662');
    expect(multiblockForMachineType('XLGT')).toBe('xl-turbo-gas-turbine');
    expect(multiblockForName('Part Preparation Apparatus')).toBe(
      multiblockForName('Part Processing Apparatus'),
    );
  });
});
