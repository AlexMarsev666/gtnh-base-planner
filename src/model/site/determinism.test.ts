import { describe, expect, it } from 'vitest';
import { arrangeSite } from './arrange';
import { arrangeOnFloors } from '../../import/gtnhplanner';
import { arrangeHere } from '../../ui/siteArrange';
import { createSiteBuilder } from './build';
import { optimizeSite, optimizeSiteAsync, optimizationBudget, better } from './optimize';
import { annealGroups } from './anneal';
import { emptySite, siteFromJson, siteToJson, encodeSite, decodeSite } from '../../share/siteCodec';
import type { SiteState } from './types';
import type { SiteBuild, SiteBuilder } from './buildTypes';
import { withGroupPatched } from '../../ui/siteActions';

function pair(): SiteState {
  const site = emptySite();
  site.size = [40, 30];
  site.groups = ['a', 'b'].map((id, i) => ({
    id,
    multiblockId: 'electric-blast-furnace',
    count: 1,
    limits: { x: null, y: 1, z: null },
    enabledHatches: ['itemIn', 'itemOut', 'energy', 'maintenance', 'muffler'],
    origin: [5 + i * 16, 12],
    rotation: 0,
  }));
  site.resources = { ore: { kind: 'item', name: 'Ore', color: '#123456' } };
  site.links = [{ id: 'l', from: { group: 'a' }, to: { group: 'b' }, resource: 'ore' }];
  return site;
}

const fake =
  (time: () => void = () => {}): SiteBuilder =>
  (site, opts) => {
    if (opts.pipes) time();
    return {
      groups: site.groups.map((g) => ({
        group: g,
        build: { size: [3, 4, 3] },
        min: [g.origin[0], 0, g.origin[1]],
        max: [g.origin[0] + 3, 4, g.origin[1] + 3],
      })),
      warnings: [],
      stats: {
        terminals: 2,
        connected: 2,
        pipeBlocks: site.groups.reduce((n, g) => n + g.origin[0] + g.origin[1], 0),
        cableBlocks: 0,
      },
    } as unknown as SiteBuild;
  };

describe('deterministic commands and iteration schedules', () => {
  it('scales fixed quotas and the safety ceiling with plan size', () => {
    const small = pair();
    const large = { ...small, groups: Array.from({ length: 27 }, () => small.groups[0]) };
    expect(optimizationBudget(small)).toEqual({
      iterations: 6000,
      refineSteps: 20,
      evaluations: 96,
      budgetMs: 10000,
    });
    expect(optimizationBudget(large)).toEqual({
      iterations: 43500,
      refineSteps: 96,
      evaluations: 42,
      budgetMs: 27250,
    });
  });

  for (const mode of ['compact', 'neat'] as const)
    it(`${mode}: a large plan completes its routing quota before slow evaluations exhaust the deadline`, () => {
      const source = pair();
      source.size = [72, 30];
      source.routing = { mode, depth: 3 };
      source.groups = Array.from({ length: 27 }, (_, i) => ({
        ...source.groups[0],
        id: `g${i}`,
        origin: [4 + (i % 9) * 7, 4 + Math.floor(i / 9) * 7] as [number, number],
      }));
      source.links = source.groups.slice(1).map((g, i) => ({
        id: `l${i}`,
        resource: 'ore',
        from: { group: `g${i}` },
        to: { group: g.id },
      }));
      const run = (pace: number) => {
        let time = 0;
        const base = fake(() => {
          time += pace;
        });
        const builder: SiteBuilder = (s, opts) => {
          const built = base(s, opts);
          if (mode === 'neat') {
            built.stats.surfaceBlocks = built.stats.pipeBlocks;
            built.stats.bends = 0;
          }
          return built;
        };
        return optimizeSite(source, builder, { now: () => time });
      };
      const fast = run(1),
        slow = run(1000);
      expect(slow.stopped).toBeUndefined();
      expect(slow.tried).toBe(optimizationBudget(source).evaluations);
      expect(slow.improved).toBe(true);
      expect(slow).toEqual(fast);
      expect(better(slow.start, slow.result)).toBe(false);
    });

  for (const mode of ['compact', 'neat'] as const) {
    it(`${mode}: synchronous and cooperative search give identical results from the user layout`, async () => {
      const source = { ...pair(), routing: { mode, depth: 3 }, optimizationSeed: 73 };
      const builder: SiteBuilder = (s, opts) => {
        const built = fake()(s, opts);
        if (mode === 'neat') {
          built.stats.surfaceBlocks = built.stats.pipeBlocks;
          built.stats.bends = 0;
          built.stats.depthPenalty = 0;
        }
        return built;
      };
      const options = {
        now: () => 0,
        reshape: false,
        seeds: 2,
        iterations: 200,
        refineSteps: 12,
        refineRuns: 1,
      };
      const progress: number[] = [];
      const sync = arrangeHere(source, true, builder, true, options);
      const asyncResult = await optimizeSiteAsync(source, builder, options, {
        onProgress: (p) => progress.push(p.percent),
      });
      expect(asyncResult.site).toEqual(sync.site);
      expect(asyncResult.result).toEqual(sync.optimized?.result);
      expect(asyncResult.tried).toBeGreaterThan(0);
      expect(asyncResult.improved).toBe(true);
      expect(asyncResult.site.groups.some((g, i) => g.origin[1] !== source.groups[i].origin[1])).toBe(true);
      expect(better(asyncResult.start, asyncResult.result)).toBe(false);
      expect(progress[0]).toBe(0);
      expect(progress.at(-1)).toBe(100);
      expect(progress).toEqual([...progress].sort((a, b) => a - b));
    });
  }

  it('cancels cooperative search without modifying its input or publishing a partial winner', async () => {
    const source = pair();
    const before = structuredClone(source);
    const abort = new AbortController();
    const result = optimizeSiteAsync(
      source,
      fake(),
      { now: () => 0, reshape: false },
      {
        signal: abort.signal,
        onProgress: (p) => {
          if (p.percent >= 60) abort.abort();
        },
      },
    );
    await expect(result).rejects.toThrow('Optimization cancelled.');
    expect(source).toEqual(before);
  });
  it('preserves a chosen seed and packing preferences in files and links; legacy plans retain defaults', async () => {
    const site = pair();
    site.optimizationSeed = 73;
    site.groups[0].arrangeLimits = { x: 2, y: 1, z: null };
    for (const decoded of [siteFromJson(siteToJson(site)), await decodeSite(await encodeSite(site))]) {
      expect(decoded.optimizationSeed).toBe(73);
      expect(decoded.groups[0].arrangeLimits).toEqual(site.groups[0].arrangeLimits);
    }
    expect(siteFromJson(siteToJson(pair())).optimizationSeed).toBeUndefined();
    for (const optimizationSeed of [-1, 0.5, 1000001])
      expect(() => siteFromJson(siteToJson({ ...site, optimizationSeed }))).toThrow();
  });
  it('Arrange uses canonical rotations, not the preceding arrangement', () => {
    const site = pair();
    const changed = {
      ...site,
      groups: site.groups.map((g) => ({ ...g, rotation: 1 as const, origin: [30, 2] as [number, number] })),
    };
    expect(arrangeSite(changed, () => [6, 2]).groups).toEqual(arrangeSite(site, () => [6, 2]).groups);
  });

  it('repeated real Optimize → Arrange returns the same canonical layout', () => {
    const site = pair();
    const build = createSiteBuilder();
    const canonical = arrangeHere(site, true, build).site;
    let current = canonical;
    for (let i = 0; i < 3; i++) {
      current = arrangeHere(current, true, build, true, {
        now: () => 0,
        seeds: 1,
        iterations: 80,
        refineSteps: 4,
        refineRuns: 1,
      }).site;
      const next = arrangeHere(current, true, build).site;
      expect(next).toEqual(canonical);
      current = next;
    }
  });

  it('Arrange is idempotent and recovers user packing preferences after a repack and file round trip', () => {
    const site = pair();
    site.groups[0].count = 4;
    const build = createSiteBuilder();
    const a = arrangeOnFloors(site, build, true).site;
    const changed = {
      ...a,
      groups: a.groups.map((g, i) => ({
        ...g,
        rotation: 1 as const,
        origin: [2 + i * 15, 2] as [number, number],
        ...(i === 0 ? { limits: { x: 1, y: 2, z: 2 }, arrangeLimits: { ...site.groups[0].limits } } : {}),
      })),
    };
    expect(arrangeOnFloors(siteFromJson(siteToJson(changed)), build, true).site).toEqual(a);
    expect(arrangeOnFloors(a, build, true).site).toEqual(a);
    const edited = withGroupPatched(changed, 'a', { limits: { x: 2, y: 1, z: 2 } });
    expect(edited.groups[0].arrangeLimits).toBeUndefined();
  });

  it('the same seed and iteration quotas yield identical completed results with different clocks', () => {
    const site = pair();
    const run = (pace: number) => {
      let time = 0;
      return optimizeSite(
        site,
        fake(() => {
          time += pace;
        }),
        {
          now: () => time,
          budgetMs: 10000,
          reshape: false,
          seedOffset: 17,
          seeds: 2,
          iterations: 200,
          refineSteps: 12,
          refineRuns: 1,
        },
      );
    };
    const fast = run(1),
      slow = run(20);
    expect(slow.site).toEqual(fast.site);
    expect(slow.result).toEqual(fast.result);
    expect(slow.tried).toBe(fast.tried);
    const again = optimizeSite(fast.site, fake(), {
      now: () => 0,
      reshape: false,
      seedOffset: 17,
      seeds: 2,
      iterations: 200,
      refineSteps: 12,
      refineRuns: 1,
    });
    expect(better(fast.result, again.result)).toBe(false);
  });

  it('annealing temperature follows iterations, not elapsed time', () => {
    const site = pair();
    const run = (pace: number) => {
      let time = 0;
      return annealGroups(site, () => [3, 3], {
        seed: 73,
        iterations: 200,
        budgetMs: 100000,
        now: () => (time += pace),
      });
    };
    expect(run(20).groups).toEqual(run(1).groups);
  });

  it('does not publish a timing-dependent partial search when its safety deadline interrupts it', () => {
    const site = pair();
    let time = 0;
    const r = optimizeSite(
      site,
      fake(() => {
        time += 400;
      }),
      { now: () => time, budgetMs: 1000, reshape: false, iterations: 200, refineSteps: 20, refineRuns: 1 },
    );
    expect(r.site).toBe(site);
    expect(r.improved).toBe(false);
    expect(r.stopped).toBe('time-limit');
  });

  it('Optimize does not arrange or modify the document when the score cannot improve', () => {
    const site = pair();
    const constant: SiteBuilder = (s, opts) => {
      const built = fake()(s, opts);
      built.stats.pipeBlocks = 5;
      // Make every physical layout tie, including footprint compactness.
      built.groups.forEach((g) => {
        g.min = [0, 0, 0];
        g.max = [3, 4, 3];
      });
      return built;
    };
    const r = arrangeHere(site, true, constant, true, {
      now: () => 0,
      reshape: false,
      iterations: 20,
      refineSteps: 4,
      refineRuns: 1,
    });
    expect(r.site).toBe(site);
    expect(r.optimized?.improved).toBe(false);
  });

  it('allows an improvement without requiring the next canonical Arrange to be safe', () => {
    const source = arrangeOnFloors(pair(), fake(), true).site;
    const collision = source.groups[0].origin;
    const builder: SiteBuilder = (s, opts) => {
      const built = fake()(s, opts);
      if (s.groups[0].origin[0] === collision[0] && s.groups[0].origin[1] === collision[1])
        built.warnings = [{ type: 'noport', port: 'pinned' }];
      return built;
    };
    const optimized = arrangeHere(source, true, builder, true, {
      now: () => 0,
      reshape: false,
      seeds: 2,
      iterations: 200,
      refineSteps: 12,
      refineRuns: 1,
    });
    expect(optimized.optimized?.improved).toBe(true);
    expect(optimized.optimized?.result.problems).toBeLessThan(optimized.optimized!.start.problems);
    expect(arrangeHere(optimized.site, true, builder).rejected).toBe(true);
  });
});
