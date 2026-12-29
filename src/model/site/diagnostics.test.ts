import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { siteFromJson, effectiveRouting } from '../../share/siteCodec';
import { requiredBlocks } from '../bom';
import { createSiteBuilder } from './build';
import { diagnose } from './diagnostics';
const fixture = (name: string) =>
  siteFromJson(readFileSync(new URL('../../share/fixtures/' + name + '.json', import.meta.url), 'utf8'));
const build = (s: ReturnType<typeof fixture>) =>
  createSiteBuilder()(s, { pipes: true, cables: true, routing: effectiveRouting(s, false) });
it('separates missing hatches from placed terminal coverage', () => {
  expect(diagnose(build(fixture('user-oil-1cracker')))).toMatchObject({
    missing: 5,
    connected: 96,
    total: 96,
  });
});
it('counts two shared junctions once for construction', () => {
  const b = build(fixture('user-titanium'));
  expect(b.stats.routeStats.length).toBe(96);
  expect(requiredBlocks(b.scene).io.reduce((n, r) => n + r.count, 0)).toBe(93);
});
it('reports grid exhaustion instead of no path', () => {
  const s = fixture('site');
  s.groups[0].elevation = 10;
  s.size = [40, 40];
  expect(build(s).stats.connected).toBe(18);
  s.size = [256, 256];
  expect(build(s).stats.connected).toBe(18);
  s.ports[0].pos = [255, 255];
  expect(build(s).warnings).toContainEqual(expect.objectContaining({ type: 'unrouted', reason: 'grid' }));
});
