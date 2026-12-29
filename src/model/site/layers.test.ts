import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { siteFromJson } from '../../share/siteCodec';
import { FLOOR_BLOCKS } from '../../data/floor';
import { requiredBlocks } from '../bom';
import { createSiteBuilder } from './build';
import { siteBomTiers } from './siteScene';
import { buildLayer, levels, encodeMarks, decodeMarks } from './layers';
for (const name of ['site', 'user-oil-1cracker', 'user-titanium'])
  it('reconciles all levels including floor holes and junctions in ' + name, () => {
    const s = siteFromJson(
      readFileSync(new URL('../../share/fixtures/' + name + '.json', import.meta.url), 'utf8'),
    );
    if (name !== 'user-titanium') {
      s.floor = FLOOR_BLOCKS[0];
      s.groups[0].tier = 'HV';
    }
    const b = createSiteBuilder()(s, { pipes: true, cables: true, below: name !== 'user-titanium' });
    const tiers = siteBomTiers(b.groups),
      bill = requiredBlocks(b.scene, undefined, tiers);
    const total = new Map<string, number>();
    for (const y of levels(b.scene)) {
      const { cells, bom } = buildLayer(b.scene, y, tiers);
      for (const r of [...bom.blocks, ...bom.io]) total.set(r.key, (total.get(r.key) ?? 0) + r.count);
      expect(cells.size).toBe(bom.totalBlocks + bom.io.reduce((sum, r) => sum + r.count, 0));
      const marks = new Map([...cells].map(([key, c]) => [key, c.stamp]));
      expect(decodeMarks(encodeMarks(marks), y)).toEqual(marks);
    }
    expect(total).toEqual(new Map([...bill.blocks, ...bill.io].map((r) => [r.key, r.count])));
  });
it('does not connect separated segments on a layer', () => {
  const scene = createSiteBuilder()(
    siteFromJson(readFileSync(new URL('../../share/fixtures/site.json', import.meta.url), 'utf8')),
    { pipes: false, cables: false },
  ).scene;
  scene.pipes = [
    {
      kind: 'fluidIn',
      connected: 2,
      total: 2,
      length: 5,
      paths: [
        [
          [1, -1, 1],
          [1, -2, 1],
          [2, -2, 1],
          [3, -2, 1],
          [3, -1, 1],
        ],
      ],
    },
  ];
  const { cells } = buildLayer(scene, -1);
  expect(cells.get('1,-1,1')?.steps).toEqual(new Set(['0,-1,0']));
  expect(cells.has('2,-1,1')).toBe(false);
});
