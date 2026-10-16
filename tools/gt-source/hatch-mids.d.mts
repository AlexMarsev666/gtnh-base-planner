export const TIER_NAMES: string[];
export const TIERED: Record<string, string>;
export const UNTIERED: Record<string, string>;
export const TABLE_FILE: string;
export function readMetaTileIds(src: string): Map<string, number>;
export function hatchMidTable(ids: Map<string, number>): Record<string, Record<string, number>>;
export const OWN_BLOCKS: Record<string, string>;
export function hatchBlockMids(ids: Map<string, number>): Record<string, number>;
export function hatchMids(checkout: string): {
  kinds: Record<string, Record<string, number>>;
  blocks: Record<string, number>;
};
export const REQUIRED_KINDS: string[];
export function checkHatchTables(
  kinds: Record<string, Record<string, number>>,
  blocks: Record<string, number>,
): void;
