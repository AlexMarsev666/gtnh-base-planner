import type { PlacedGroup } from './buildTypes';
import type { SiteGroup, GroupLock, SiteState } from './types';

export function permitsEdit(g: SiteGroup, keys: string[]) {
  return (
    !g.lock ||
    keys.every(
      (k) =>
        k === 'label' ||
        (g.lock!.mode === 'layout' &&
          [
            'enabledHatches',
            'shareMaintenance',
            'shareEnergy',
            'tier',
            'hatchTiers',
            'glassTier',
            'assign',
            'quadFluid',
            'coil',
          ].includes(k)),
    )
  );
}
export function respectsLocks(before: SiteState, after: SiteState) {
  return before.groups.every((g, i) => {
    if (!g.lock) return true;
    const other = after.groups[i];
    return (
      other &&
      permitsEdit(
        g,
        [...new Set([...Object.keys(g), ...Object.keys(other)])].filter(
          (k) => JSON.stringify(g[k as keyof SiteGroup]) !== JSON.stringify(other[k as keyof SiteGroup]),
        ),
      )
    );
  });
}

/** Stable across group reordering. Keep the actual local cells and final world-facing directions. */
export function snapshot(p: PlacedGroup, mode: GroupLock['mode']): GroupLock {
  const b = p.build!,
    g = p.group,
    def = b.def;
  const units = b.pack.units.map((u) => ({ ...u }));
  const fixed =
    mode === 'built'
      ? {
          demand: p.demand,
          toward: p.placement!.toward,
          avoid: [...p.placement!.avoid],
          below: p.placement!.below,
          faces: p.hatches.map((h) => h.face),
        }
      : undefined;
  const shape = [
    g.id,
    g.multiblockId,
    g.origin,
    g.elevation ?? 0,
    g.rotation,
    def.size,
    b.size,
    units.map((u) => [u.id, u.origin, u.rotation, u.variant ?? 0]),
  ];
  const physical = fixed
    ? [
        def.layers,
        def.controller.blockId,
        Object.entries(def.legend).map(([k, v]) => [k, v.blockId]),
        g.tier,
        g.glassTier,
        g.machine,
        g.step,
        g.amps,
        Object.entries(g.hatchTiers ?? {}).sort(),
        b.hatches.map((h, i) => [
          h.cell,
          h.unitIds,
          h.kind,
          h.block,
          h.resources ?? h.resource,
          fixed.faces[i],
        ]),
      ]
    : [];
  return {
    mode,
    units,
    size: b.size,
    ...(fixed ? { fixed } : {}),
    signature: JSON.stringify([...shape, ...physical]),
  };
}
export function withLock(s: SiteState, id: string, lock?: GroupLock): SiteState {
  const groups = s.groups.map((g) => {
    if (g.id !== id) return g;
    const copy = { ...g };
    if (lock) copy.lock = lock;
    else delete copy.lock;
    return copy;
  });
  return { ...s, groups, v: groups.some((g) => g.lock) ? 2 : 1 };
}
