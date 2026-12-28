import { getSiteDef } from '../data/generic';
import type { SiteBuild } from '../model/site/buildTypes';
import type { SiteState } from '../model/site/types';
import { withGrownToFit } from './siteActions';

/** East edge of each group, estimated from its machine's size when the template was never built. */
function estimatedEast(s: SiteState): number[] {
  return s.groups.flatMap((g) => {
    const def = getSiteDef(g.multiblockId);
    if (!def) return [];
    const across = g.rotation % 2 === 0 ? def.size[0] : def.size[2];
    return [g.origin[0] + across * Math.max(1, Math.min(g.count, g.limits.x ?? g.count))];
  });
}

/**
 * Where a new group goes: east of every built group (of every group's estimated extent while the template was
 * never built), or at the start of the site.
 */
export function freeOrigin(s: SiteState, build: SiteBuild | null): [number, number] {
  const edge = 1 + Math.max(1, s.corridor);
  const xs = build ? build.groups.filter((g) => g.def).map((g) => g.max[0]) : estimatedEast(s);
  return [xs.length ? Math.max(...xs) + Math.max(1, s.corridor) : edge, edge];
}

/** `s` grown to hold its last group, estimated as one unit of its machine (the build refines it). */
export function grownForNew(s: SiteState): SiteState {
  const g = s.groups[s.groups.length - 1];
  const def = g && getSiteDef(g.multiblockId);
  if (!def) return s;
  const max: [number, number] = [g.origin[0] + def.size[0], g.origin[1] + def.size[2]];
  return withGrownToFit(s, g.origin, max, Math.max(1, s.corridor));
}
