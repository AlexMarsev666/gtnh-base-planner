import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { siteFromJson, effectiveRouting } from '../../share/siteCodec';
import { smartFix, applyFix } from './smartFix';
import { snapshot, withLock } from './locks';
import { createSiteBuilder } from './build';
const oil = (n = 2) =>
  siteFromJson(
    readFileSync(
      new URL(
        '../../share/fixtures/user-oil-' + n + 'cracker' + (n > 1 ? 's' : '') + '.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
it('restores a lost input without changing the saved zone or the original site', async () => {
  const s = oil(),
    g = s.groups.find((g) => g.id === 'g9')!,
    routing = effectiveRouting(s, false);
  for (const [k, v] of Object.entries(g.assign!))
    if (
      v.zone === 'side' &&
      s.links.some((l) => l.resource === k && 'group' in l.from && l.from.group === g.id)
    )
      delete v.zone;
  g.assign!['fluid:steam'].unit = 2;
  const problem = { type: 'assignInactive' as const, resource: 'fluid:steam', unit: 2, group: g.id };
  const r = await smartFix(s, routing, { group: g.id, problem }, { limit: 4 });
  const fixed = r.options.find((f) => f.groups[0].assign?.['fluid:steam'].unit === undefined)!;
  expect(fixed.changes).toEqual([{ name: 'io:fluid', delta: 21 }]);
  expect(fixed.level).toBe(3);
  expect(fixed.diagnosis).toMatchObject({ connected: 102, total: 102, problems: [] });
  expect(applyFix(s, fixed).groups.find((x) => x.id === g.id)?.assign?.['fluid:steam'].zone).toBe('middle');
  expect(g.assign!['fluid:steam'].unit).toBe(2);
}, 15000);
it('returns only improvements and distinguishes a bounded search from no solution', async () => {
  const s = oil(1),
    routing = effectiveRouting(s, false),
    problem = createSiteBuilder()(s, { routing, pipes: true, cables: true }).warnings.find(
      (w) => w.type === 'capacity',
    )!;
  const r = await smartFix(s, routing, { group: 'g9', problem }, { limit: 20, now: () => 0 });
  expect(r.tried).toBe(20);
  expect(r.truncated).toBe(true);
  expect(r.options.length).toBeGreaterThan(0);
  const added = r.options.find((o) => o.groups.some((g) => g.id === 'g9' && g.count === 2));
  expect(added?.groups.find((g) => g.id === 'g9')?.hatchTiers?.['fluidIn:fluid:light-fuel:1']).toBe('HV');
  expect(added?.after).toBe(2);
  expect(added?.changes.filter((c) => !c.name.startsWith('io:')).reduce((n, c) => n + c.delta, 0)).toBe(27);
  expect(added?.changes).toContainEqual({ name: 'io:fluid', delta: 38 });
  for (const f of r.options) {
    expect(f.after).toBeLessThan(5);
    expect(f.partial).toBe(f.after > 0);
    expect(f.diagnosis.problems.some((w) => w.type === 'overlap')).toBe(false);
  }
}, 20000);
it('ignores a zone which the placer already ignores, even without Worker', async () => {
  const { findFixes } = await import('../../ui/fixController');
  const s = oil(),
    routing = effectiveRouting(s, false),
    problem = createSiteBuilder()(s, { routing, pipes: true, cables: true }).warnings.find(
      (w) => w.type === 'zoneKind',
    )!;
  const r = await findFixes(
    s,
    routing,
    { group: 'g9', problem },
    new AbortController().signal,
    () => {},
    () => null,
  );
  expect(r.options.some((o) => o.level === 1 && !o.diagnosis.problems.length && o.length === 666)).toBe(true);
  const ac = new AbortController();
  ac.abort();
  await expect(
    findFixes(
      s,
      routing,
      { group: 'g9', problem },
      ac.signal,
      () => {},
      () => null,
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
}, 20000);

it('allows a zone correction with placement protection and skips it when already built', async () => {
  const site = oil(),
    routing = effectiveRouting(site, false);
  const b = createSiteBuilder()(site, { routing, pipes: true, cables: true });
  const group = 'g9',
    pg = b.groups.find((p) => p.group.id === group)!;
  const problem = b.warnings.find((w) => w.type === 'zoneKind')!;
  for (const mode of ['layout', 'built'] as const) {
    const locked = withLock(site, group, snapshot(pg, mode));
    const result = await smartFix(locked, routing, { group, problem }, { limit: 3, now: () => 0 });
    if (mode === 'layout') expect(result.options.some((o) => o.level === 1)).toBe(true);
    else expect(result.options).toEqual([]);
    for (const option of result.options)
      expect(applyFix(locked, option).groups[pg.index].origin).toEqual(pg.group.origin);
  }
}, 20000);
