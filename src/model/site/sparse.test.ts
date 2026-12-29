import { expect, it } from 'vitest';
import { routeNets, type RouterInput } from './router';
import type { Vec3 } from '../core/types';
const sparse: RouterInput = {
  box: { min: [0, -2, 0], max: [200, 8, 200] },
  trenchBelow: 0,
  floorY: -1,
  solids: [
    [50, 1, 50],
    [70, 1, 50],
    [60, 1, 50],
  ],
  keepFree: [[50, 0, 49]],
  nets: [
    {
      terminals: [
        { cell: [50, 1, 50], faces: ['east'], role: 'source' },
        { cell: [70, 1, 50], faces: ['west'], role: 'sink' },
      ],
    },
  ],
};
it('preserves world positions, routes and floors when trimming empty margins', () => {
  for (const style of ['classic', 'neat'] as const)
    expect(routeNets({ ...sparse, style })).toEqual(routeNets({ ...sparse, style, fullGrid: true }));
});
it('does not open a sealed cavity at an artificial boundary', () => {
  const solids: Vec3[] = [];
  for (let x = 49; x <= 52; x++)
    for (let y = 0; y < 3; y++)
      for (let z = 49; z <= 51; z++) if (x !== 51 || y !== 1 || z !== 50) solids.push([x, y, z]);
  expect(routeNets({ ...sparse, solids })[0].connected).toBeLessThan(2);
});
it.skipIf(!process.env.PERF)(
  'compares the dedicated full grid and sparse search',
  () => {
    for (const fullGrid of [true, false]) {
      const times: number[] = [];
      let peak = 0;
      for (let i = 0; i < 21; i++) {
        const t = performance.now();
        const [r] = routeNets({ ...sparse, fullGrid });
        if (i) times.push(performance.now() - t);
        expect(r.connected).toBe(2);
        peak = Math.max(peak, process.memoryUsage().arrayBuffers);
      }
      times.sort((a, b) => a - b);
      console.log({ fullGrid, median: times[10], p95: times[18], peakArrayBuffers: peak });
    }
  },
  30000,
);
it('distinguishes a blocked outlet from a search budget and clears the reason after a successful retry', () => {
  expect(routeNets({ ...sparse, workCap: 1 })[0].failure).toBe('budget');
  expect(routeNets({ ...sparse, keepFree: [[51, 1, 50]] })[0].failure).toBe('blocked');
  expect(routeNets(sparse)[0].failure).toBeUndefined();
});
