import type { Endpoint, SiteState } from '../model/site/types';

export function nextId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let i = 1; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

export const clampInt = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

/** Drops ports no link uses and resources nothing uses. */
export function pruned(s: SiteState): SiteState {
  const portIds = new Set(
    s.links.flatMap((l) => [l.from, l.to]).flatMap((e) => ('port' in e ? [e.port] : [])),
  );
  const ports = s.ports.filter((p) => portIds.has(p.id));
  const used = new Set([...s.links.map((l) => l.resource), ...ports.map((p) => p.resource)]);
  const resources = Object.fromEntries(Object.entries(s.resources).filter(([k]) => used.has(k)));
  return { ...s, ports, resources };
}

/** Remove incident links before pruning unused ports and resources. */
export function disconnect(s: SiteState, touches: (e: Endpoint) => boolean): SiteState {
  return pruned({ ...s, links: s.links.filter((l) => !touches(l.from) && !touches(l.to)) });
}
