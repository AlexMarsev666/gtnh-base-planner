import type { LayoutScore } from '../model/site/layoutScore';
export const reviewText = {
  reason: (a: LayoutScore, b: LayoutScore) =>
    a.problems !== b.problems
      ? 'Fewer build problems'
      : a.unconnected !== b.unconnected
        ? 'More connections'
        : a.blocks - (a.shared ?? 0) !== b.blocks - (b.shared ?? 0)
          ? 'Lower material score (route length minus shared walls)'
          : 'Smaller footprint',
  moved: 'Groups moved or repacked',
  materials: 'Shopping list changes',
  connections: 'Connections',
  title: 'Review optimization',
  apply: 'Apply',
  keep: 'Keep current layout',
  unresolved: 'Remaining problems',
  delta: (a: LayoutScore, b: LayoutScore) =>
    ' ' +
    [
      ['Problems', a.problems, b.problems],
      ['Unconnected', a.unconnected, b.unconnected],
      ['Saved by shared walls', a.shared ?? 0, b.shared ?? 0],
      ['Width + depth', a.span, b.span],
    ]
      .filter(([, x, y]) => x !== y)
      .map(([label, x, y]) => label + ': ' + x + ' → ' + y)
      .join(' · '),
  missing: (n: number) => n + ' missing resource ' + (n === 1 ? 'hatch' : 'hatches'),
  unchecked: 'Some networks hidden · connections not fully checked',
  inspect: 'Inspect',
};
