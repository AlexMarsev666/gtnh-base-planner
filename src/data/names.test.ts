import { describe, expect, it } from 'vitest';
import type { SiteGroup } from '../model/site/types';
import { multiblockLabel } from './catalog';
import { groupLabel } from './generic';

function group(extra: Partial<SiteGroup> = {}): SiteGroup {
  return {
    id: 'g1',
    multiblockId: 'coke-oven',
    count: 1,
    limits: { x: null, y: 1, z: null },
    enabledHatches: [],
    origin: [0, 0],
    rotation: 0,
    ...extra,
  };
}

describe('display names with tier', () => {
  it('puts the catalog tier in the multiblock name when it has one', () => {
    expect(multiblockLabel({ name: 'Coke Oven', tier: 'Steam' })).toBe('Coke Oven (Steam)');
    expect(multiblockLabel({ name: 'Electric Blast Furnace' })).toBe('Electric Blast Furnace');
  });

  it('uses the catalog tier for a site group, and the imported tier when there is one', () => {
    expect(groupLabel(group())).toBe('Coke Oven (Steam)');
    expect(groupLabel(group({ source: { name: 'Blast' }, multiblockId: 'electric-blast-furnace' }))).toBe(
      'Electric Blast Furnace',
    );
    expect(
      groupLabel(group({ source: { name: 'Blast', tier: 'HV' }, multiblockId: 'electric-blast-furnace' })),
    ).toBe('Electric Blast Furnace (HV)');
  });

  it('keeps a group label and appends the tier once', () => {
    expect(
      groupLabel(group({ label: 'Mega Blast Furnace', tier: 'IV', source: { name: 'r', tier: 'HV' } })),
    ).toBe('Mega Blast Furnace (IV)');
    expect(groupLabel(group({ label: 'My Ovens' }))).toBe('My Ovens (Steam)');
    expect(groupLabel(group({ label: 'My Ovens (Steam)' }))).toBe('My Ovens (Steam)');
  });
});
