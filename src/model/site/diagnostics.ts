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
