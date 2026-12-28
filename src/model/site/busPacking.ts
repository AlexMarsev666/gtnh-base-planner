import type { HatchRequest } from '../hatches/types';
import type { HatchKind } from '../multiblock/types';
import type { AutoHatch } from './requests';

/** What a unit needs of a hatch kind: how many hatches the resources `keys` fill (see `packBuses`). */
export type CapacityOf = (kind: HatchKind, key: string, unitIndex: number) => number;

/**
 * Hatches of `kind` a unit needs: the unkeyed requests of `fixed` count one each, the resources of a multi kind
 * (the keyed requests of `fixed`, then `auto`) fill hatches as `packBuses` fills them (per zone), any other
 * keyed request gets its own.
 */
export function hatchesOf(
  kind: HatchKind,
  unitIndex: number,
  fixed: readonly HatchRequest[],
  auto: readonly AutoHatch[],
  capacityOf: CapacityOf,
): number {
  if (!MULTI_KINDS.includes(kind)) return fixed.length + auto.length;
  const byZone = new Map<string, string[]>();
  let n = 0;
  const add = (key: string, zone: string | undefined) => {
    const id = zone ?? '';
    const keys = byZone.get(id);
    if (keys) keys.push(key);
    else byZone.set(id, [key]);
  };
  for (const f of fixed)
    if (f.key === undefined) n++;
    else add(f.key, f.zone);
  for (const a of auto) add(a.resource, a.zone);
  for (const keys of byZone.values())
    for (let at = 0; at < keys.length; n++) at += Math.max(1, capacityOf(kind, keys[at], unitIndex));
  return n;
}

/** Hatch kinds whose hatches hold several resources (see `hatchCapacity`). */
export const MULTI_KINDS: readonly HatchKind[] = ['itemIn', 'itemOut', 'fluidIn'];

/**
 * `requests` with the keyed hatches of the multi kinds merged per unit: the resources a unit takes of a kind (in
 * the same zone) go into as few hatches as `capacityOf(kind, first resource, unit index)` allows, filled in
 * request order. A merged request has `key` (its first resource) and `keys`; units that fill their hatches the
 * same way share one request. Requests that merge nothing come back as they were, in their order.
 */
export function packBuses(
  requests: readonly HatchRequest[],
  unitIds: readonly number[],
  capacityOf: CapacityOf,
): HatchRequest[] {
  const ids = [...unitIds].sort((a, b) => a - b);
  interface Pool {
    kind: HatchKind;
    members: HatchRequest[];
  }
  const pools = new Map<string, Pool>();
  const slots: (HatchRequest | Pool)[] = [];
  for (const r of requests) {
    if (!MULTI_KINDS.includes(r.kind) || r.key === undefined || r.keys !== undefined) {
      slots.push(r);
      continue;
    }
    const id = JSON.stringify([r.kind, r.zone ?? null]);
    let pool = pools.get(id);
    if (!pool) {
      pool = { kind: r.kind, members: [] };
      pools.set(id, pool);
      slots.push(pool);
    }
    pool.members.push(r);
  }
  const packed = (pool: Pool): HatchRequest[] => {
    const named = (r: HatchRequest, id: number) => r.units === 'each' || r.units.includes(id);
    const chunks = new Map<string, { keys: string[]; units: number[] }>();
    ids.forEach((id, i) => {
      const keys = pool.members.filter((m) => named(m, id)).map((m) => m.key!);
      for (let at = 0; at < keys.length;) {
        const chunk = keys.slice(at, at + Math.max(1, capacityOf(pool.kind, keys[at], i)));
        at += chunk.length;
        const chunkId = JSON.stringify(chunk);
        const e = chunks.get(chunkId) ?? { keys: chunk, units: [] };
        e.units.push(id);
        chunks.set(chunkId, e);
      }
    });
    // Preserve the first request for a key even when several units name the same resource.
    const firstIndex = new Map<string, number>();
    pool.members.forEach((member, index) => {
      if (!firstIndex.has(member.key!)) firstIndex.set(member.key!, index);
    });
    const first = (keys: string[]) => firstIndex.get(keys[0])!;
    return [...chunks.values()]
      .sort((a, b) => first(a.keys) - first(b.keys))
      .map(({ keys, units }) => {
        const all = units.length === ids.length ? ('each' as const) : units;
        const member = pool.members[first(keys)];
        const base: HatchRequest = { kind: pool.kind, units: all, key: keys[0] };
        if (member.zone !== undefined) base.zone = member.zone;
        if (keys.length > 1) return { ...base, keys };
        // Unmerged: the request itself when it names the same units.
        const same = member.units === 'each' ? all === 'each' : sameIds(member.units, units);
        return same ? member : base;
      });
  };
  return slots.flatMap((s) => ('members' in s ? packed(s) : [s]));
}

const sameIds = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === b[i]);
