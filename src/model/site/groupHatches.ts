import type { Vec3 } from '../core/types';
import { DefinitionError } from '../geometry';
import type { HatchRequest, PlaceResult } from '../hatches/types';
import type { HatchKind, MultiblockDef, Unit } from '../multiblock/types';
import type { GroupProblem, HatchProblemReason } from './requests';
import { findSites } from '../hatches/sites';
import { inZone, resolveZone, withHatchZones } from '../hatches/zones';
import { reachOf, type Reach, type Terminals } from './terminals';

/**
 * Per resource key of `requests`, the box around the cells a hatch for it may take: structure cells with an open
 * face that allow its kind, in its zone, on a unit that asks for it (in the same frame as `shift` gives).
 */
export function candidateEnds(
  def: MultiblockDef,
  units: readonly Unit[],
  requests: readonly HatchRequest[],
  below: boolean,
  shift: (p: Vec3) => Vec3,
): Terminals {
  const keyed = requests.filter((r) => r.key !== undefined);
  if (keyed.length === 0 || units.length === 0) return {};
  const zoned = withHatchZones(def);
  const ids = units.map((u) => u.id);
  let sites;
  try {
    sites = findSites(zoned, units, below).sites;
  } catch (err) {
    // A malformed definition places nothing: nothing to lean to. Anything else is a bug.
    if (err instanceof DefinitionError) return {};
    throw err;
  }
  const out = new Map<string, Reach>();
  for (const r of keyed) {
    const asked = r.units === 'each' ? ids : r.units;
    const zone = r.zone === undefined ? undefined : resolveZone(zoned, r.zone);

    // Merged bus resources share the same eligible sites. Scan them once per request.
    const positions: [number, number][] = [];
    for (const site of sites) {
      if (
        site.fromBelow ||
        !site.kinds.has(r.kind) ||
        !site.faces.some((f) => !site.blocked.get(r.kind)?.has(f.dir))
      )
        continue;
      if (!site.unitIds.some((id) => asked.includes(id) && (zone === undefined || inZone(site, id, zone))))
        continue;
      const p = shift(site.pos);
      positions.push([p[0], p[2]]);
    }
    const box = reachOf(positions);
    if (!box) continue;
    for (const key of r.keys ?? [r.key!]) {
      const prev = out.get(key);
      out.set(
        key,
        prev
          ? [
              Math.min(prev[0], box[0]),
              Math.max(prev[1], box[1]),
              Math.min(prev[2], box[2]),
              Math.max(prev[3], box[3]),
            ]
          : box,
      );
    }
  }
  return Object.fromEntries(out);
}

/** The capacity overload of a placement (the worst one) and its other unmet hatches, one entry each. */
export function problemsOf(r: PlaceResult): GroupProblem[] {
  const out: GroupProblem[] = [];
  if (r.capacity?.length) {
    const worst = r.capacity.reduce((a, c) => (c.remove > a.remove ? c : a));
    const units = r.capacity.reduce((n, c) => n + c.unitIds.length, 0);
    out.push({
      type: 'capacity',
      needed: worst.needed,
      fits: worst.fits,
      remove: worst.remove,
      units,
      ...(r.capacity.some((c) => c.mandatory) ? { mandatory: true as const } : {}),
    });
  }
  const seen = new Map<
    string,
    { kind: HatchKind; reason: HatchProblemReason; region?: string; keys: Set<string>; ids: Set<number> }
  >();
  for (const u of r.unplaced) {
    if (u.reason === undefined || u.reason === 'capacity' || u.reason === 'noUnit') continue;
    const id = `${u.kind}\u0000${u.reason}\u0000${u.region ?? ''}`;
    let e = seen.get(id);
    if (!e) {
      e = { kind: u.kind, reason: u.reason, keys: new Set(), ids: new Set() };
      if (u.region !== undefined) e.region = u.region;
      seen.set(id, e);
    }
    if (u.key !== undefined) e.keys.add(u.key);
    e.ids.add(u.unitId);
  }
  for (const e of seen.values())
    out.push({
      type: 'hatch',
      kind: e.kind,
      reason: e.reason,
      ...(e.region !== undefined ? { region: e.region } : {}),
      resources: [...e.keys],
      units: e.ids.size,
    });
  return out;
}
