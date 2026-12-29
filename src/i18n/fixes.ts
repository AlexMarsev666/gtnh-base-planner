import type { SiteGroup, SiteState } from '../model/site/types';
export const fixes = {
  name: 'Smart Fix',
  partial: 'Partial fixes',
  complete: 'Fixes for this issue',
  none: 'No verified improvement found. Check hatch limits, clearance and resource assignments.',
  limit: 'Search limit reached. Other solutions may exist.',
  checking: 'Checking layouts',
  scope: { local: 'Selected group', neighbors: 'Move neighbors', expand: 'Expand site' },
  level: ['', 'Settings', 'Redistribute', 'Equipment or materials'],
  remainingIssues: (n: number) =>
    n === 0 ? 'All clear' : n === 1 ? '1 issue remains' : n + ' issues remain',
  network: 'Pipe and cable length',
  ports: 'Moved ports',
  shift: 'Origin shift',
  performance: 'Recipe throughput has not been verified.',
  materials: 'Materials',
  unchanged: 'No extra materials',
  cancel: 'Cancel',
  other: 'Remaining problems',
  review: 'Compare',
  choose: 'Apply fix',
  close: 'Close',
  checked: 'Layouts checked',
  site: 'Site size',
  changes: (s: SiteState, a: SiteGroup, b: SiteGroup) => {
    const result: string[] = [];
    const field = (name: string, x: unknown, y: unknown) => {
      if (JSON.stringify(x) !== JSON.stringify(y))
        result.push(
          name +
            ': ' +
            (Array.isArray(x) ? x.join(', ') : (x ?? 'Auto')) +
            ' → ' +
            (Array.isArray(y) ? y.join(', ') : (y ?? 'Auto')),
        );
    };
    field('Units', a.count, b.count);
    field('Tier', a.tier, b.tier);
    field('Glass', a.glassTier, b.glassTier);
    field('Position', a.origin, b.origin);
    field('Rotation', a.rotation * 90 + '°', b.rotation * 90 + '°');
    field('Shared walls', a.wallshare, b.wallshare);
    field('Hatches', a.enabledHatches, b.enabledHatches);
    field('Quadruple inputs', a.quadFluid ?? true, b.quadFluid ?? true);
    for (const axis of ['x', 'y', 'z'] as const) field('Limit ' + axis, a.limits[axis], b.limits[axis]);
    for (const k of new Set([...Object.keys(a.assign ?? {}), ...Object.keys(b.assign ?? {})])) {
      const label = s.resources[k]?.name ?? k;
      const unit = (u?: number | 'all') => (typeof u === 'number' ? u + 1 : u);
      field(label + ' · unit', unit(a.assign?.[k]?.unit), unit(b.assign?.[k]?.unit));
      field(label + ' · zone', a.assign?.[k]?.zone, b.assign?.[k]?.zone);
    }
    for (const k of new Set([...Object.keys(a.hatchTiers ?? {}), ...Object.keys(b.hatchTiers ?? {})]))
      field(k, a.hatchTiers?.[k], b.hatchTiers?.[k]);
    return result;
  },
};
