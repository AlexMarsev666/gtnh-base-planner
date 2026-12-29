import { respectsLocks } from './locks';
import { createSiteBuilder } from './build';
import type { SiteBuild, SiteWarning, PlacedGroup } from './buildTypes';
import type { SiteState, SiteGroup, SiteRouting, HatchAssign } from './types';
import { diagnose, groupValidity, type Diagnosis } from './diagnostics';
import { groupHatchKeys } from './siteScene';
import { materials, diff } from './materials';
import { allowedTiers, DEFAULT_TIER, QUAD_TIER } from '../tiers';
import { TIERS } from '../core/types';
import { withHatchZones, zoneTakesKind } from '../hatches/zones';
import { withGrownToFit } from './grow';
import { MAX_COUNT } from '../../share/validation';
import { SITE_MAX_SIZE } from '../../share/siteValidation';
import type { HatchKind } from '../multiblock/types';
import { GROUP_STRIDE } from './ids';

export interface FixTarget {
  group: string;
  problem?: SiteWarning;
}
export type Scope = 'local' | 'neighbors' | 'expand';
export interface Fix {
  scope: Scope;
  level: number;
  partial: boolean;
  before: number;
  after: number;
  groups: SiteGroup[];
  size: SiteState['size'];
  ports: SiteState['ports'];
  changes: { name: string; delta: number }[];
  diagnosis: Diagnosis;
  length: number;
  shift: [number, number];
  movedPorts: string[];
  equipment: boolean;
}
export interface FixResult {
  options: Fix[];
  tried: number;
  truncated: boolean;
  initial: Diagnosis;
  length: number;
}
export function applyFix(s: SiteState, f: Fix): SiteState {
  const byId = new Map(f.groups.map((g) => [g.id, g]));
  return { ...s, groups: s.groups.map((g) => byId.get(g.id) ?? g), ports: f.ports, size: f.size };
}
const key = (w: SiteWarning) =>
  JSON.stringify([
    w.type,
    'group' in w ? w.group : undefined,
    'groups' in w ? w.groups : undefined,
    'resource' in w ? w.resource : undefined,
    'kind' in w ? w.kind : undefined,
    'port' in w ? w.port : undefined,
    'region' in w ? w.region : undefined,
    w.type === 'hatch' ? w.reason : undefined,
  ]);
function weight(w: SiteWarning) {
  switch (w.type) {
    case 'capacity':
      return w.remove;
    case 'unrouted':
      return w.total - w.connected;
    case 'missing':
    case 'hatch':
      return w.units;
    case 'unplaced':
      return w.count;
    case 'fewer':
      return w.requested - w.placed;
    default:
      return 1;
  }
}
// Compare individual fault identities, not just totals. A lost endpoint cannot improve coverage.
function faults(b: SiteBuild) {
  const out = new Map<string, number>();
  const add = (id: string, n = 1) => out.set(id, (out.get(id) ?? 0) + n);
  for (const w of b.warnings) if (w.type !== 'powerUnknownTier') add(key(w), weight(w));
  for (const pg of b.groups) {
    for (const [id, ps] of Object.entries(groupValidity(pg)))
      for (const p of ps)
        if (p.severity === 'error')
          add(JSON.stringify([pg.group.id, Number(id) % GROUP_STRIDE, p.type, 'kind' in p ? p.kind : null]));
    // An automatic flow can be reassigned to the added machine. Keep explicitly targeted units distinct.
    for (const m of pg.build?.missing ?? [])
      add(
        JSON.stringify([
          pg.group.id,
          m.kind,
          m.resource,
          pg.group.assign?.[m.resource]?.unit === undefined ? null : m.unitId,
        ]),
      );
  }
  return out;
}
function coverage(b: SiteBuild, original: SiteBuild) {
  const assignments = new Map(original.groups.map((p) => [p.group.id, p.group.assign]));
  const out = new Map<string, number>();
  for (const n of b.nets)
    n.terminals.forEach((t, i) => {
      if (!n.route?.attach[i]) return;
      // Auto-assigned resources may move to another machine. Explicit unit assignments stay pinned.
      const unit = t.group ? assignments.get(t.group)?.[n.resource]?.unit : undefined;
      for (const id of t.hatch?.unitIds ?? [-1]) {
        const k = JSON.stringify([
          n.links,
          n.resource,
          t.role,
          t.group,
          t.port,
          unit === undefined ? null : id % GROUP_STRIDE,
        ]);
        out.set(k, (out.get(k) ?? 0) + 1);
      }
    });
  return out;
}
/** Re-key an override only when there is a unique replacement for the same flow.
 * An ambiguous move must never silently discard the user's tier. */
function transferTiers(before: PlacedGroup, after: PlacedGroup) {
  const g = after.group;
  if (!g.hatchTiers) return g;
  const keys = (p: PlacedGroup) =>
    groupHatchKeys(
      p.hatches,
      p.units.map((u) => u.id),
    );
  const from = keys(before),
    to = keys(after),
    tiers = { ...g.hatchTiers };
  let changed = false;
  for (const [i, k] of from.entries()) {
    const tier = g.hatchTiers[k];
    if (!tier || to.includes(k)) continue;
    const h = before.hatches[i];
    const matches = after.hatches.flatMap((item, j) =>
      item.kind === h.kind && item.resource === h.resource ? [to[j]] : [],
    );
    if (matches.length !== 1 || (tiers[matches[0]] && tiers[matches[0]] !== tier)) return null;
    delete tiers[k];
    tiers[matches[0]] = tier;
    changed = true;
  }
  return changed ? { ...g, hatchTiers: tiers } : g;
}
function assign(g: SiteGroup, r: string, p: HatchAssign): SiteGroup {
  const next = { ...g.assign, [r]: { ...g.assign?.[r], ...p } };
  if (next[r].unit === undefined && !next[r].zone) delete next[r];
  return { ...g, assign: Object.keys(next).length ? next : undefined };
}
type Trial = { g: SiteGroup; level: number };
function* repairs(pg: PlacedGroup, b: SiteBuild, target: FixTarget): Generator<Trial> {
  const g = pg.group,
    d = pg.def;
  if (!d) return;
  const problems = b.warnings.filter((w) => 'group' in w && w.group === g.id);
  const resource = target.problem && 'resource' in target.problem ? target.problem.resource : undefined;
  let clean = g;
  for (const w of problems)
    if (w.type === 'zoneKind' || w.type === 'assignInactive') {
      const p = w.type === 'zoneKind' ? { zone: undefined } : { unit: undefined };
      clean = assign(clean, w.resource, p);
      if (!resource || resource === w.resource) yield { g: assign(g, w.resource, p), level: 1 };
    }
  if (clean !== g) yield { g: clean, level: 1 };
  for (const ps of Object.values(groupValidity(pg)))
    for (const p of ps) {
      if (p.type === 'glassTier') yield { g: { ...g, glassTier: p.hatchTier }, level: 3 };
      const kind =
        p.type === 'missingEnergy'
          ? 'energy'
          : p.type === 'missingMaintenance'
            ? 'maintenance'
            : p.type === 'hatchCount'
              ? p.kind
              : null;
      if (kind && !g.enabledHatches.includes(kind))
        yield { g: { ...g, enabledHatches: [...g.enabledHatches, kind] }, level: 1 };
    }
  for (const w of problems)
    if (w.type === 'powerTier' && allowedTiers(d, g.machine).includes(w.expected))
      yield { g: { ...g, tier: w.expected }, level: 3 };
  const demands = Object.entries(pg.demand)
    .flatMap(([kind, rs]) => rs.map((r) => ({ kind: kind as HatchKind, r })))
    .sort((a, b) => Number(b.r === resource) - Number(a.r === resource));
  for (const { kind, r } of demands.slice(0, 8)) {
    const a = g.assign?.[r];
    if (a?.unit === 'all') continue;
    if (a?.zone || a?.unit !== undefined)
      yield { g: assign(g, r, { unit: undefined, zone: undefined }), level: 2 };
    for (let i = 0; i < Math.min(g.count, 3) && g.count > 1; i++)
      if (i !== a?.unit) yield { g: assign(g, r, { unit: i }), level: 2 };
    const zones = withHatchZones(d);
    for (const z of [
      ...new Set([
        ...Object.keys(zones.zones ?? {}),
        ...Object.values(zones.legend).flatMap((e) => (e.region ? [e.region] : [])),
      ]),
    ]
      .filter((z) => z !== a?.zone && zoneTakesKind(zones, z, kind))
      .slice(0, 2))
      yield { g: assign(g, r, { zone: z }), level: 2 };
  }
  if (g.count < MAX_COUNT) {
    yield { g: { ...g, count: g.count + 1 }, level: 3 };
    if (g.wallshare !== 'separate')
      yield { g: { ...g, count: g.count + 1, wallshare: 'separate' }, level: 3 };
  }
  if (g.count > 1 && !g.lock && !g.limitsLocked)
    for (const limits of [
      { x: 1, y: null, z: 1 },
      { x: 1, y: 1, z: null },
      { x: null, y: 1, z: 1 },
    ])
      yield { g: { ...g, limits }, level: 3 };
  const keys = groupHatchKeys(
    pg.hatches,
    pg.units.map((u) => u.id),
  );
  for (const [i, h] of pg.hatches.entries()) {
    if (!['itemIn', 'itemOut', 'fluidIn'].includes(h.kind)) continue;
    const old = g.hatchTiers?.[keys[i]] ?? g.tier ?? DEFAULT_TIER;
    const tier = h.kind === 'fluidIn' ? QUAD_TIER : TIERS[TIERS.indexOf(old) + 1];
    if (!tier || TIERS.indexOf(tier) <= TIERS.indexOf(old) || TIERS.indexOf(tier) > TIERS.indexOf('UHV'))
      continue;
    yield {
      g: {
        ...g,
        hatchTiers: { ...g.hatchTiers, [keys[i]]: tier },
        quadFluid: h.kind === 'fluidIn' ? undefined : g.quadFluid,
      },
      level: 3,
    };
  }
  if (g.quadFluid === false) yield { g: { ...g, quadFluid: undefined }, level: 3 };
  for (const tier of allowedTiers(d, g.machine)
    .filter((t) => TIERS.indexOf(t) > TIERS.indexOf(g.tier ?? DEFAULT_TIER))
    .slice(0, 2))
    yield { g: { ...g, tier }, level: 3 };
  for (const turn of [1, 2, 3])
    yield { g: { ...g, rotation: ((g.rotation + turn) % 4) as SiteGroup['rotation'] }, level: 2 };
}
const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const offsets = [...directions, ...directions.map(([x, z]) => [x * 3, z * 3])];
const moved = (g: SiteGroup, x: number, z: number): SiteGroup => ({
  ...g,
  origin: [g.origin[0] + x, g.origin[1] + z],
});
const replace = (s: SiteState, g: SiteGroup) => ({
  ...s,
  groups: s.groups.map((x) => (x.id === g.id ? g : x)),
});
export async function smartFix(
  site: SiteState,
  routing: SiteRouting,
  target: FixTarget,
  opts: {
    signal?: AbortSignal;
    now?: () => number;
    budgetMs?: number;
    limit?: number;
    progress?: (n: number, scope: Scope) => void;
    yieldControl?: () => Promise<void>;
  } = {},
): Promise<FixResult> {
  const now = opts.now ?? (() => performance.now()),
    stop = now() + (opts.budgetMs ?? 12000);
  const builder = createSiteBuilder(),
    build = (s: SiteState) => builder(s, { pipes: true, cables: true, routing, below: routing.depth > 0 });
  const base = build(site),
    pg = base.groups.find((p) => p.group.id === target.group);
  const result: FixResult = {
    options: [],
    tried: 0,
    truncated: false,
    initial: diagnose(base),
    length: base.stats.routeStats.length,
  };
  if (!pg || pg.error) return result;
  const original = faults(base),
    connected = coverage(base, base),
    bill = materials(base);
  const deficit = (b: SiteBuild, f: Map<string, number>) =>
    target.problem
      ? (f.get(key(target.problem)) ?? 0)
      : (diagnose(b).formation.find((p) => p.id === target.group)?.n ?? 0);
  const before = deficit(base, original);
  if (!before) return result;
  const seen = new Set<string>(),
    blocked = new Map<string, { s: SiteState; ids: string[]; level: number }>();
  const trials: Trial[] = [];
  for (const t of repairs(pg, base, target)) {
    trials.push(t);
    if (trials.length >= 55) break;
  }
  const seeds = [
    { g: pg.group, level: 2 },
    ...trials.filter((t) => t.g.count !== pg.group.count || t.g.limits !== pg.group.limits),
  ];
  const tryOne = async (s: SiteState, level: number, scope: Scope, shift: [number, number] = [0, 0]) => {
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (result.tried >= (opts.limit ?? 120) || now() >= stop) {
      result.truncated = true;
      return;
    }
    if (!respectsLocks(site, s)) return;
    let changed = s.groups.filter((g, i) => g !== site.groups[i]);
    const id = JSON.stringify([s.size, changed, s.ports]);
    if (seen.has(id)) return;
    seen.add(id);
    result.tried++;
    opts.progress?.(result.tried, scope);
    if (opts.yieldControl) await opts.yieldControl();
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    let b = build(s);
    const proposed = b.groups[pg.index],
      adjusted = transferTiers(pg, proposed);
    if (!adjusted) return;
    if (adjusted !== proposed.group) {
      s = replace(s, adjusted);
      changed = s.groups.filter((g, i) => g !== site.groups[i]);
      b = build(s);
      if (transferTiers(pg, b.groups[pg.index]) !== adjusted) return;
    }
    const f = faults(b),
      after = deficit(b, f);
    const neighbors = b.warnings.flatMap((w) =>
      w.type === 'overlap' && w.groups.includes(target.group)
        ? w.groups.filter((x) => x !== target.group)
        : [],
    );
    if (scope === 'local' && (neighbors.length || target.problem?.type === 'unrouted') && blocked.size < 8)
      blocked.set(id, { s, ids: neighbors, level });
    if (
      after >= before ||
      b.warnings.some((w) => w.type === 'unrouted' && ['grid', 'nets', 'budget'].includes(w.reason ?? ''))
    )
      return;
    if ([...f].some(([k, n]) => n > (original.get(k) ?? 0))) return;
    const reached = coverage(b, base);
    if ([...connected].some(([k, n]) => (reached.get(k) ?? 0) < n)) return;
    const changes = diff(bill, materials(b)),
      diagnosis = diagnose(b);
    const equipment = changed.some((g) => {
      const prev = site.groups.find((x) => x.id === g.id)!;
      return (
        g.count !== prev.count ||
        g.tier !== prev.tier ||
        g.hatchTiers !== prev.hatchTiers ||
        g.glassTier !== prev.glassTier
      );
    });
    const movedPorts = b.ports
      .filter((p) => base.ports.some((q) => q.port.id === p.port.id && q.cell.join() !== p.cell.join()))
      .map((p) => p.port.id);
    result.options.push({
      groups: changed,
      ports: s.ports,
      size: s.size,
      shift,
      movedPorts,
      scope,
      level: changes.some((c) => c.delta > 0) ? 3 : level,
      partial: after > 0,
      before,
      after,
      changes,
      diagnosis,
      equipment,
      length: b.stats.routeStats.length,
    });
  };
  const done = () => result.truncated || result.options.some((o) => !o.partial);
  for (const { g, level } of trials) {
    await tryOne(replace(site, g), level, 'local');
    if (result.truncated || result.options.filter((o) => !o.partial).length >= 4) break;
    // Removing all ignored zones is already a complete repair without construction.
    if (
      target.problem?.type === 'zoneKind' &&
      result.options.some((o) => o.level === 1 && !o.partial && !o.diagnosis.problems.length)
    )
      break;
  }
  if (!done())
    local: for (const { g, level } of seeds)
      for (const [x, z] of offsets) {
        await tryOne(replace(site, moved(g, x, z)), level, 'local');
        if (done()) break local;
      }
  if (!done()) {
    const nearby = base.groups
      .filter((p) => p !== pg && [0, 2].every((i) => p.min[i] <= pg.max[i] + 2 && pg.min[i] <= p.max[i] + 2))
      .map((p) => p.group.id);
    neighbors: for (const { s, ids, level } of [
      { s: site, ids: nearby.slice(0, 2), level: 2 },
      ...blocked.values(),
    ]) {
      for (const id of ids.slice(0, 3))
        for (const [dx, dz] of offsets) {
          const neighbor = s.groups.find((g) => g.id === id)!;
          await tryOne(replace(s, moved(neighbor, dx, dz)), Math.max(2, level), 'neighbors');
          if (done() || result.tried >= 100) break neighbors;
        }
    }
  }
  if (!done())
    expand: for (const [x, z] of offsets)
      for (const { g } of seeds) {
        const w = site.size[0],
          d = site.size[1];
        const extra = base.groups.reduce(
          (v, p) => [Math.max(v[0], p.max[0] - w), Math.max(v[1], p.max[2] - d)],
          [1, 1],
        );
        const grown = withGrownToFit(
          replace(site, g),
          [Math.min(0, x), Math.min(0, z)],
          [x > 0 ? w + Math.max(x, extra[0]) : w, z > 0 ? d + Math.max(z, extra[1]) : d],
          0,
        );
        if (grown.size.join() === site.size.join() || grown.size.some((n) => n > SITE_MAX_SIZE)) continue;
        await tryOne(grown, 3, 'expand', [x < 0 ? grown.size[0] - w : 0, z < 0 ? grown.size[1] - d : 0]);
        if (done()) break expand;
      }
  const cost = (o: Fix) => o.changes.reduce((n, c) => n + Math.max(0, c.delta), 0);
  const scopeOrder = { local: 0, neighbors: 1, expand: 2 };
  result.options.sort(
    (a, b) =>
      a.after - b.after ||
      a.level - b.level ||
      scopeOrder[a.scope] - scopeOrder[b.scope] ||
      a.groups.length - b.groups.length ||
      cost(a) - cost(b) ||
      a.length - b.length,
  );
  const best = result.options.filter((o) => o.partial === result.options[0].partial);
  result.options = best
    .filter(
      (o, i) => best.findIndex((other) => other.level === o.level && other.scope === o.scope) === i || i < 3,
    )
    .slice(0, 8);
  return result;
}
