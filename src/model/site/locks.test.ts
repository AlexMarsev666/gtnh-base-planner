import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { encodeSite, decodeSite, siteFromJson, siteToJson, effectiveRouting } from '../../share/siteCodec';
import { readStoredSite, saveStoredSite, SITE_STORAGE_KEY } from '../../share/sitePersist';
import { createSiteBuilder } from './build';
import { snapshot, withLock } from './locks';
import { arrangeOnFloors } from '../../import/gtnhplanner';
import { optimizeSite } from './optimize';
import {
  withGroupMoved,
  withGroupDuplicated,
  withGroupRemoved,
  withGroupPatched,
  withSiteSize,
  withGrownToFit,
} from '../../ui/siteActions';
const fixture = () =>
  siteFromJson(readFileSync(new URL('../../share/fixtures/site.json', import.meta.url), 'utf8'));
const builder = createSiteBuilder();
const build = (s: ReturnType<typeof fixture>) =>
  builder(s, { pipes: true, cables: true, routing: effectiveRouting(s, false) });
for (const mode of ['layout', 'built'] as const)
  it('protects the elevated tower through edits, arrangements, files and links: ' + mode, async () => {
    const s = fixture(),
      p = build(s).groups[0],
      g = p.group;
    const lock = snapshot(p, mode);
    const locked = withLock(s, g.id, lock);
    const copy = siteFromJson(siteToJson(locked));
    const records = new Map<string, string>();
    const store = {
      get length() {
        return records.size;
      },
      key: (i: number) => [...records.keys()][i] ?? null,
      getItem: (k: string) => records.get(k) ?? null,
      setItem: (k: string, v: string) => {
        records.set(k, v);
      },
      removeItem: (k: string) => {
        records.delete(k);
      },
    };
    expect(saveStoredSite(copy, store)).toBe(true);
    expect(readStoredSite(store).site).toEqual(copy);
    const damaged = JSON.stringify({
      ...copy,
      groups: copy.groups.map((g, i) => (i ? g : { ...g, multiblockId: 'gone' })),
    });
    records.set(SITE_STORAGE_KEY, damaged);
    expect(readStoredSite(store)).toMatchObject({ site: null, raw: damaged });
    expect(records.get(SITE_STORAGE_KEY)).toBe(damaged);
    expect(copy.v).toBe(2);
    expect(await decodeSite(await encodeSite(copy))).toEqual(copy);
    expect(withGroupMoved(locked, g.id, 2, 2)).toEqual(locked);
    expect(withGroupPatched(locked, g.id, { count: 3 })).toEqual(locked);
    expect(withGroupRemoved(locked, g.id)).toEqual(locked);
    expect(withGroupDuplicated(locked, g.id, [1, 1]).groups.at(-1)?.lock).toBeUndefined();
    expect(withSiteSize(locked, 8, 8)).toEqual(locked);
    expect(withGrownToFit(locked, [-2, -1], [6, 6], 1)).toEqual(locked);
    const arranged = arrangeOnFloors(locked, builder, false);
    expect(arranged.site.groups[0]).toEqual(locked.groups[0]);
    const optimized = optimizeSite(locked, builder, { seeds: 1, iterations: 50, refineSteps: 15 });
    expect(optimized.site.groups[0]).toEqual(locked.groups[0]);
    if (mode === 'built') {
      const extra = structuredClone(copy);
      const l = extra.links.find((l) => l.id === 'l3')!;
      const port = extra.ports.find((p) => p.id === 'in2')!;
      extra.resources.other = { ...extra.resources[l.resource], name: 'Extra' };
      extra.ports.push({ ...port, id: 'new', resource: 'other' });
      extra.links.push({ ...l, id: 'extra', resource: 'other', from: { port: 'new' } });
      const changed = build(extra);
      expect(changed.warnings).toContainEqual(
        expect.objectContaining({ type: 'missing', resource: 'other', group: g.id }),
      );
      expect(changed.groups[0].hatches.map((h) => h.face)).toEqual(p.hatches.map((h) => h.face));
    }
    copy.groups.reverse();
    copy.links = [];
    const again = build(copy).groups.at(-1)!;
    expect(again.build?.units).toEqual(p.build?.units);
    if (mode === 'built') {
      expect(again.hatches.map((h) => [h.cell, h.face, h.kind])).toEqual(
        p.hatches.map((h) => [h.cell, h.face, h.kind]),
      );
      expect(withGroupPatched(locked, g.id, { tier: 'UV' })).toEqual(locked);
    } else expect(withGroupPatched(locked, g.id, { tier: 'UV' })).not.toEqual(locked);
    expect(withLock(copy, g.id).v).toBe(1);
    lock.signature += '!';
    expect(() => siteToJson(locked)).toThrow(/damaged/);
  });
