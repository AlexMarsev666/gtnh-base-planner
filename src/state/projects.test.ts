import { it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
import { gathered, project, siteProject, followProject, beginProject } from './projects';
import { emptySite } from '../share/siteCodec';
it('keeps actual quantities and separates project histories', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
  });
  try {
    const p = project('machine');
    p.quantity('io:item', 24);
    const quantities = get(project('machine')).counts;
    for (const count of [24, 48, 12, 48]) {
      const r = gathered(
        { blocks: [], io: [{ key: 'io:item', io: 'item', count }], totalBlocks: 0 },
        quantities,
      );
      expect(r.done).toBe(Math.min(24, count));
      expect(r.checked.size).toBe(count <= 24 ? 1 : 0);
    }
    p.start();
    expect(get(p).counts).toEqual({});
    expect(get(project('machine')).counts).toEqual(quantities);
    p.commit();
    expect(get(project('machine')).counts).toEqual({});
    const s = emptySite();
    followProject(s);
    siteProject.quantity('io:item', 5);
    const next = emptySite();
    beginProject(next);
    expect(get(siteProject).counts).toEqual({});
    followProject(s);
    expect(get(siteProject).counts['io:item']).toBe(5);
    followProject(next);
    expect(get(siteProject).counts).toEqual({});
  } finally {
    vi.unstubAllGlobals();
  }
});
