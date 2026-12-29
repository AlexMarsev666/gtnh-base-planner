import type { SiteBuild } from './buildTypes';
import { materialCounts } from '../materialCounts';
import { siteBomTiers } from './siteScene';
export function materials(b: SiteBuild) {
  const { groups, io } = materialCounts(b.scene, siteBomTiers(b.groups));
  const result = new Map<string, { count: number; name: string }>();
  for (const [k, g] of groups) result.set('block:' + k, { count: g.count, name: k });
  for (const r of io) result.set(r.key, { count: r.count, name: r.key });
  return result;
}
export function diff(a: ReturnType<typeof materials>, b: ReturnType<typeof materials>) {
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((k) => ({
      name: (a.get(k) ?? b.get(k))!.name,
      delta: (b.get(k)?.count ?? 0) - (a.get(k)?.count ?? 0),
    }))
    .filter((x) => x.delta);
}
