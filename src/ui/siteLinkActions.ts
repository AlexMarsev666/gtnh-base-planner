import { getSingleMachine } from '../data/single-machines';
import { fallbackColor } from '../import/gtnhplanner';
import type { Tier } from '../model/core/types';
import type { Endpoint, ResourceKind, SitePort, SiteState } from '../model/site/types';
import { MAX_LINKS, MAX_PORTS } from '../share/siteCodec';
import { COLOR_RE } from '../share/validation';
import { clampInt, nextId, pruned, disconnect } from './siteGraph';

const RESOURCE_KINDS: readonly ResourceKind[] = ['item', 'fluid', 'power'];

/** One end of a new link: a group, or a boundary port (created on demand, one per direction and resource). */
export type LinkEnd = { group: string } | { port: true };

export type ResourceChoice = { key: string } | { name: string; kind: ResourceKind };

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'resource'
  );
}

/**
 * Pin port `id` to the cell `to` ([x, z], kept inside the site), or back to automatic placement when `to`
 * is null. Ports stand on the ground, so there is no height to set.
 */
export function withPortPlaced(s: SiteState, id: string, to: [number, number] | null): SiteState {
  const [w, d] = s.size;
  let changed = false;
  const ports = s.ports.map((p) => {
    if (p.id !== id) return p;
    const next = { ...p };
    if (to === null) delete next.pos;
    else next.pos = [clampInt(to[0], 0, w - 1), clampInt(to[1], 0, d - 1)];
    changed = JSON.stringify(next) !== JSON.stringify(p);
    return next;
  });
  return changed ? { ...s, ports } : s;
}

export interface PortPatch {
  /** Flip an input port into an output or the other way round (its links turn with it). */
  dir?: SitePort['dir'];
  /** An output port that destroys what it gets; ignored on an input. */
  void?: boolean;
  /** Single-block machine look; null returns to the resource kind's port block. */
  machine?: string | null;
  /** Tier of the machine look; null clears it. */
  tier?: Tier | null;
}

/**
 * Change a boundary port. Turning the port around swaps the ends of every link that touches it, so an
 * input that fed groups becomes an output they feed (and the other way round), and the template stays
 * valid. `void` exists only on output ports. The machine look is cosmetic; clearing it also clears its tier.
 */
export function withPortPatched(s: SiteState, id: string, patch: PortPatch): SiteState {
  const port = s.ports.find((p) => p.id === id);
  if (!port) return s;
  const dir = patch.dir ?? port.dir;
  const next: SitePort = { ...port, dir };
  if (dir !== 'out') delete next.void;
  else if (patch.void !== undefined) {
    if (patch.void) next.void = true;
    else delete next.void;
  }
  if (patch.machine !== undefined) {
    if (patch.machine === null) {
      delete next.machine;
      delete next.tier;
    } else if (getSingleMachine(patch.machine)) next.machine = patch.machine;
  }
  if (patch.tier !== undefined && next.machine) {
    if (patch.tier === null) delete next.tier;
    else next.tier = patch.tier;
  }
  const dirChanged = next.dir !== port.dir;
  const changed =
    dirChanged || !!next.void !== !!port.void || next.machine !== port.machine || next.tier !== port.tier;
  if (!changed) return s;
  const touches = (e: Endpoint) => 'port' in e && e.port === id;
  const links = dirChanged
    ? s.links.map((l) => (touches(l.from) || touches(l.to) ? { ...l, from: l.to, to: l.from } : l))
    : s.links;
  return { ...s, ports: s.ports.map((p) => (p.id === id ? next : p)), links };
}

/** Remove port `id` together with the links that end at it; its resource goes when nothing else uses it. */
export function withPortRemoved(s: SiteState, id: string): SiteState {
  if (!s.ports.some((p) => p.id === id)) return s;
  return disconnect(s, (e) => 'port' in e && e.port === id);
}

export function withLinkAdded(
  s: SiteState,
  from: LinkEnd,
  to: LinkEnd,
  res: ResourceChoice,
  rate?: number,
): SiteState {
  if (s.links.length >= MAX_LINKS) return s;
  if ('port' in from && 'port' in to) return s;
  let resources = s.resources;
  let key: string;
  if ('key' in res) {
    if (!s.resources[res.key]) return s;
    key = res.key;
  } else {
    const name = res.name.trim().slice(0, 120);
    if (!name) return s;
    const existing = Object.entries(s.resources).find(
      ([, r]) => r.kind === res.kind && r.name.toLowerCase() === name.toLowerCase(),
    );
    if (existing) key = existing[0];
    else {
      const base = res.kind === 'power' ? 'power:eu' : `${res.kind}:${slug(name)}`;
      key = base;
      for (let i = 2; resources[key]; i++) key = `${base}-${i}`;
      resources = {
        ...resources,
        [key]: { kind: res.kind, name, color: res.kind === 'power' ? '#e8c547' : fallbackColor(key) },
      };
    }
  }
  let ports = s.ports;
  const endpoint = (end: LinkEnd, dir: 'in' | 'out'): Endpoint | null => {
    if ('group' in end) return s.groups.some((g) => g.id === end.group) ? { group: end.group } : null;
    const found = ports.find((p) => p.dir === dir && p.resource === key && !p.void);
    if (found) return { port: found.id };
    if (ports.length >= MAX_PORTS) return null;
    const id = nextId(
      dir,
      ports.map((p) => p.id),
    );
    ports = [...ports, { id, dir, resource: key }];
    return { port: id };
  };
  const a = endpoint(from, 'in');
  const b = endpoint(to, 'out');
  if (!a || !b) return s;
  if ('group' in a && 'group' in b && a.group === b.group) return s;
  const dup = s.links.some(
    (l) =>
      JSON.stringify(l.from) === JSON.stringify(a) &&
      JSON.stringify(l.to) === JSON.stringify(b) &&
      l.resource === key,
  );
  if (dup) return s;
  const link = {
    id: nextId(
      'l',
      s.links.map((l) => l.id),
    ),
    from: a,
    to: b,
    resource: key,
    ...(rate !== undefined && rate > 0 ? { rate } : {}),
  };
  return { ...s, resources, ports, links: [...s.links, link] };
}

export function withLinkRemoved(s: SiteState, id: string): SiteState {
  if (!s.links.some((l) => l.id === id)) return s;
  return pruned({ ...s, links: s.links.filter((l) => l.id !== id) });
}

export function withResourceColor(s: SiteState, key: string, color: string): SiteState {
  const r = s.resources[key];
  if (!r || !COLOR_RE.test(color)) return s;
  return { ...s, resources: { ...s.resources, [key]: { ...r, color: color.toLowerCase() } } };
}

/**
 * Change a resource's kind (item, fluid or power), which decides the port block and the hatches that carry
 * it. The resource key stays the same so every link, port and hatch assignment keeps pointing at it.
 */
export function withResourceKind(s: SiteState, key: string, kind: ResourceKind): SiteState {
  const r = s.resources[key];
  if (!r || r.kind === kind || !RESOURCE_KINDS.includes(kind)) return s;
  return { ...s, resources: { ...s.resources, [key]: { ...r, kind } } };
}
