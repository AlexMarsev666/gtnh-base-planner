import type { PlacedGroup, SiteBuild, SiteWarning } from './buildTypes';
import type { UnitValidity } from '../validity';
import { GROUP_STRIDE } from './ids';
/** How many errors the validity holds. */
export function errorCount(validity: UnitValidity | undefined): number {
  return Object.values(validity ?? {}).reduce(
    (n, ps) => n + ps.filter((p) => p.severity === 'error').length,
    0,
  );
}

/**
 * The problems of a placed template group by global unit id: the build's (its own unit ids, shifted into the
 * group's range) and the glass tier problems, which are checked on the placed group.
 */
export function groupValidity(placed: Pick<PlacedGroup, 'build' | 'index' | 'glassValidity'>): UnitValidity {
  const out: UnitValidity = {};
  for (const [id, ps] of Object.entries(placed.build?.validity ?? {}))
    out[placed.index * GROUP_STRIDE + Number(id)] = [...ps];
  for (const [id, ps] of Object.entries(placed.glassValidity ?? {})) (out[Number(id)] ??= []).push(...ps);
  return out;
}

/** How many problems keep GT from forming a placed group (0 when it forms, or is not built yet). */
export function groupErrorCount(
  placed: Pick<PlacedGroup, 'build' | 'index' | 'glassValidity'> | undefined,
): number {
  return placed ? errorCount(groupValidity(placed)) : 0;
}

export function splitWarnings(warnings: readonly SiteWarning[]) {
  return {
    problems: warnings.filter((w) => w.type !== 'powerUnknownTier'),
    info: warnings.filter((w) => w.type === 'powerUnknownTier'),
  };
}
/** Reject an exchange of one group's working connections or structure for improvements elsewhere. */
export function addsLayoutProblems(before: SiteBuild, after: SiteBuild): boolean {
  if (after.stats.terminals - after.stats.connected > before.stats.terminals - before.stats.connected)
    return true;
  const errors = new Map(before.groups.map((g) => [g.group.id, groupErrorCount(g)]));
  if (after.groups.some((g) => groupErrorCount(g) > (errors.get(g.group.id) ?? 0))) return true;
  const remaining = new Map<string, number>();
  for (const [build, sign] of [
    [before, 1],
    [after, -1],
  ] as const) {
    for (const warning of build.warnings) {
      if (warning.type === 'unrouted' || warning.type === 'powerUnknownTier') continue;
      const weight =
        warning.type === 'missing'
          ? warning.units
          : warning.type === 'unplaced'
            ? warning.count
            : warning.type === 'fewer'
              ? warning.requested - warning.placed
              : 1;
      const key = JSON.stringify(warning, (name, value) =>
        ['units', 'count', 'placed'].includes(name) ? undefined : value,
      );
      const balance = (remaining.get(key) ?? 0) + sign * weight;
      if (balance < 0) return true;
      remaining.set(key, balance);
    }
  }
  return false;
}

export function diagnose(b: SiteBuild) {
  const { problems } = splitWarnings(b.warnings);
  const formation = b.groups.flatMap((g) => {
    const n = groupErrorCount(g);
    return n ? [{ id: g.group.id, n }] : [];
  });
  const missing = b.warnings.reduce((n, w) => n + (w.type === 'missing' ? w.units : 0), 0);
  return { problems, formation, missing, connected: b.stats.connected, total: b.stats.terminals };
}
export type Diagnosis = ReturnType<typeof diagnose>;
