type Doc = {
  controller: { registry_name: string; meta: number; source_class: string; display_name: string };
  variants: {
    trigger_stack_size: number;
    blocks: { d: number[]; block: string; meta: number }[];
  }[];
};
type Def = {
  id: string;
  name: string;
  source?: string;
  size: number[];
  layers: string[][];
  legend: Record<string, { blockId?: string }>;
  controller: { pos: number[]; facing: string; blockId: string };
  coils?: { chars: string[] };
};
export function alignEntry(
  def: Def,
  doc: Doc,
  coilBlocks?: Set<string>,
):
  | { why: string }
  | { why?: undefined; votes: Record<string, Record<string, number>>; controllerMid: number | null };
export function ownBlockIds(def: Def): string[];
export function buildRegistry(
  pairs: { def: Def; doc: Doc }[],
  defs: Def[],
  coilBlocks?: Set<string>,
): {
  blocks: Record<string, string>;
  controllers: Record<string, number>;
  report: { skipped: string[]; conflicts: string[]; dissent: string[]; mismatched: string[] };
};
export function matchByName(
  plannerNames: Map<string, string>,
  named: { id: string; name: string }[],
  blocks: Record<string, string>,
): Record<string, string>;
export function pairEntries(
  defs: Def[],
  docs: Doc[],
): { pairs: { def: Def; doc: Doc }[]; unpaired: string[] };
export const MIN_ALIGNED: number;
export function checkAligned(handMade: number, aligned: number): void;
