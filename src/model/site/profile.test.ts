import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { siteFromJson, effectiveRouting } from '../../share/siteCodec';
import { createSiteBuilder, type BuildTiming } from './build';
import { optimizeSite } from './optimize';
import { better } from './layoutScore';
import type { SiteState } from './types';

function example(name: string): SiteState {
  const fixture = ['sparse', 'adjacent'].includes(name) ? 'site' : name;
  const s = siteFromJson(
    readFileSync(new URL('../../share/fixtures/' + fixture + '.json', import.meta.url), 'utf8'),
  );
  if (name === 'sparse') s.size = [256, 256];
  if (name === 'adjacent') {
    s.groups = [3, 5].map((x, i) => ({
      id: 'g' + i,
      multiblockId: 'electric-blast-furnace',
      origin: [x, 4],
      count: 1,
      rotation: 0,
      enabledHatches: ['energy', 'maintenance', 'muffler'],
      limits: { x: null, y: 1, z: null },
    }));
    s.ports = [];
    s.links = [];
    s.corridor = 0;
  }
  return s;
}

it.skipIf(!process.env.PERF)(
  'profiles fixed-work optimization separately from warmed preview and routing',
  () => {
    for (const name of ['user-oil-1cracker', 'user-oil-2crackers', 'user-titanium', 'adjacent', 'sparse']) {
      const s = example(name),
        routing = effectiveRouting(s, false),
        seed = s.seed ?? 0;
      const samples: BuildTiming[] = [];
      const build = createSiteBuilder((t) => samples.push(t));
      const preview = build(s, { routing, pipes: false, cables: false });
      const first = samples.shift()!.total;
      if (name === 'adjacent') expect(preview.stats.sharedBlocks).toBeGreaterThan(0);
      let memory = 0;
      for (let i = 0; i < 21; i++) {
        build(s, { routing, pipes: true, cables: true });
        memory = Math.max(memory, process.memoryUsage().arrayBuffers);
      }
      samples.shift();
      const timings = Object.fromEntries(
        (['packing', 'routing', 'scene', 'total'] as const).map((k) => {
          const v = samples.map((t) => t[k]).sort((a, b) => a - b);
          return [k, { median: v[10], p95: v[18] }];
        }),
      );
      const start = performance.now();
      let cache = { hits: 0, unique: 0 };
      const options = {
        seed,
        seeds: 1,
        iterations: 64,
        refineSteps: 12,
        refineRuns: 1,
        reshape: false,
        buildOptions: { routing },
        below: routing.depth > 0,
      };
      const r = optimizeSite(s, build, { ...options, onCache: (hits, unique) => (cache = { hits, unique }) });
      const elapsed = performance.now() - start;
      expect(better(r.start, r.result)).toBe(false);
      console.log(
        JSON.stringify({
          name,
          node: process.version,
          options,
          first,
          elapsed,
          repetitions: 20,
          timings,
          cache,
          memory,
          score: r.result,
        }),
      );
    }
  },
  120000,
);
