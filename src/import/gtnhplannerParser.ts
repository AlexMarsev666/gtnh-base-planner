import { iconUrl } from '../model/site/types';
import { MAX_MACHINE_COUNT, MAX_RATE } from '../share/siteCodec';

/**
 * Import of a GTNH Planner (gtnhplanner.com) project: the JSON their board's "Export JSON" writes
 * (`factoryProjectSchema`, schemaVersion 1), or a copied board selection with the same arrays.
 *
 * Only what a layout needs is read: recipes (machine, inputs, outputs), nodes (recipe, machine count),
 * storages and edges. Everything else is ignored, and malformed entries are skipped rather than failing
 * the whole file, and out-of-range numbers are clamped (machine counts) or dropped (rates) and counted in
 * `adjusted`. Control characters in ids and names are replaced by spaces without being counted. Nothing here
 * touches the network.
 */

export const MAX_IMPORT_BYTES = 16 * 1024 * 1024;

/**
 * Most entries per section of an imported project, and per recipe side. Far above real projects (a large
 * GTNH base plan has a few hundred of each), low enough that a crafted file is refused before the page
 * spends seconds and memory on it.
 */
export const IMPORT_LIMITS = { recipes: 20_000, nodes: 5_000, storages: 5_000, edges: 20_000, stacks: 256 };

/** Newest `schemaVersion` of GTNH Planner's export this importer was written for. */
export const KNOWN_SCHEMA_VERSION = 1;

export type GtnhKind = 'item' | 'fluid' | 'aspect' | 'power';

export interface GtnhStack {
  kind: GtnhKind;
  id: string;
  displayName?: string;
  dominantColor?: string;
  /** Icon path on gtnhplanner.com, kept only when it is a `/datasets/...png` path. */
  iconPath?: string;
  /** False for catalysts, molds and other inputs that are not used up. */
  consumed?: boolean;
}

export interface GtnhRecipe {
  id: string;
  name: string;
  kind?: string;
  machineType: string;
  minimumTier?: string;
  inputs: GtnhStack[];
  outputs: GtnhStack[];
  handlers: { id: string; label: string; kind?: string }[];
  generator: boolean;
}

export interface GtnhNode {
  id: string;
  recipeId: string;
  machineCount: number;
  overclockTier?: string;
  machineHandlerId?: string;
  enabled: boolean;
}

export interface GtnhStorage {
  id: string;
  kind: GtnhKind;
  resourceId: string;
  displayName?: string;
  dominantColor?: string;
  iconPath?: string;
  drainMode?: string;
}

export interface GtnhEdge {
  id: string;
  source: string;
  target: string;
  resourceKind: GtnhKind;
  resourceId: string;
  ratePerSecond?: number;
}

export interface ImportEvent {
  reason:
    | 'invalid'
    | 'adjusted'
    | 'disabled'
    | 'unknown'
    | 'skip'
    | 'single'
    | 'placeholder'
    | 'multiblock'
    | 'port'
    | 'replacement'
    | 'aspect'
    | 'limit';
  source: string;
  group?: string;
  port?: string;
  link?: string;
  detail?: string;
}
export interface GtnhProject {
  events?: ImportEvent[];
  name: string;
  schemaVersion?: number;
  /** The file comes from a newer export format than `KNOWN_SCHEMA_VERSION`: fields may have been missed. */
  newerSchema?: boolean;
  recipes: Map<string, GtnhRecipe>;
  nodes: GtnhNode[];
  storages: GtnhStorage[];
  edges: GtnhEdge[];
  /** Entries that were malformed and skipped. */
  skipped: number;
  /** Numbers that were out of range and were clamped (machine counts) or dropped (rates). */
  adjusted: number;
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/**
 * A non-empty string with control characters (the site codec refuses them in names) replaced by spaces,
 * trimmed; empty after that counts as missing.
 * Applied wherever an id or name is read, so ids still match between recipes, nodes and edges. Silent: not
 * counted in `adjusted`.
 */
const str = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s.length > 0 ? s : undefined;
};
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const KINDS: readonly GtnhKind[] = ['item', 'fluid', 'aspect', 'power'];
const kindOf = (v: unknown): GtnhKind | undefined =>
  KINDS.includes(v as GtnhKind) ? (v as GtnhKind) : undefined;
const COLOR = /^#[0-9a-f]{6}$/i;

function stack(v: unknown): GtnhStack | null {
  if (!isObj(v)) return null;
  const kind = kindOf(v.kind);
  const id = str(v.id);
  if (!kind || !id) return null;
  const s: GtnhStack = { kind, id };
  const name = str(v.displayName);
  if (name) s.displayName = name;
  const color = str(v.dominantColor);
  if (color && COLOR.test(color)) s.dominantColor = color.toLowerCase();
  const icon = str(v.iconPath);
  if (icon && iconUrl(icon)) s.iconPath = icon;
  if (v.consumed === false) s.consumed = false;
  return s;
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Parses exported JSON text. Throws `ImportError` with a readable message when it is not a project. */
export function parseGtnhProject(text: string): GtnhProject {
  if (typeof text !== 'string' || text.trim() === '') throw new ImportError('Nothing to import.');
  if (text.length > MAX_IMPORT_BYTES) throw new ImportError('The file is too large.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError('This is not JSON. Use Export JSON on the GTNH Planner board.');
  }
  // A community download may wrap the project.
  if (isObj(data) && isObj(data.plan) && !Array.isArray(data.nodes)) data = data.plan;
  if (!isObj(data) || !Array.isArray(data.nodes) || !Array.isArray(data.recipes)) {
    throw new ImportError('This does not look like a GTNH Planner project (no nodes or recipes).');
  }
  for (const section of ['recipes', 'nodes', 'storages', 'edges'] as const) {
    const n = list(data[section]).length;
    if (n > IMPORT_LIMITS[section])
      throw new ImportError(`Too many ${section} (${n}); at most ${IMPORT_LIMITS[section]} can be imported.`);
  }
  const events: ImportEvent[] = [];
  let recordName = '';
  let skipped = 0;
  let adjusted = 0;
  /** A machine count: finite and within the site codec's limit; anything else is clamped (default 1). */
  const count = (v: unknown): number => {
    if (v === undefined) return 1;
    const c = Math.min(MAX_MACHINE_COUNT, Math.max(0, num(v) ?? 1));
    if (c !== v) {
      adjusted++;
      events.push({ source: recordName, reason: 'adjusted', detail: String(c) });
    }
    return c;
  };
  /** A rate per second: finite, 0 to `MAX_RATE`; otherwise dropped (a clamped nonsense rate would mislead). */
  const rate = (v: unknown): number | undefined => {
    if (v === undefined || v === null) return undefined;
    const n = num(v);
    if (n !== undefined && n >= 0 && n <= MAX_RATE) return n;
    adjusted++;
    events.push({ source: recordName, reason: 'adjusted' });
    return undefined;
  };
  const recipes = new Map<string, GtnhRecipe>();
  for (const [index, r] of list(data.recipes).entries()) {
    recordName = 'recipes #' + (index + 1);
    const rid = isObj(r) ? str(r.id) : undefined;
    const machineType = isObj(r) ? str(r.machineType) : undefined;
    if (
      !isObj(r) ||
      !rid ||
      !machineType ||
      list(r.inputs).length > IMPORT_LIMITS.stacks ||
      list(r.outputs).length > IMPORT_LIMITS.stacks
    ) {
      skipped++;
      events.push({ source: recordName, reason: 'invalid' });
      continue;
    }
    const stacks = (v: unknown) =>
      list(v)
        .map(stack)
        .filter((s): s is GtnhStack => s !== null);
    recipes.set(rid, {
      id: rid,
      name: str(r.name) ?? rid,
      kind: str(r.kind),
      machineType,
      minimumTier: str(r.minimumTier),
      inputs: stacks(r.inputs),
      outputs: stacks(r.outputs),
      handlers: list(r.machineHandlers)
        .filter(isObj)
        .flatMap((h) => {
          const id = str(h.id);
          const label = str(h.label);
          return id && label ? [{ id, label, kind: str(h.kind) }] : [];
        }),
      generator: isObj(r.power),
    });
  }
  const nodes: GtnhNode[] = [];
  const nodeIds = new Set<string>();
  for (const [index, n] of list(data.nodes).entries()) {
    recordName = 'nodes #' + (index + 1);
    const id = isObj(n) ? str(n.id) : undefined;
    const recipeId = isObj(n) ? str(n.recipeId) : undefined;
    // A repeated node id would make every link to it ambiguous.
    if (!isObj(n) || !id || !recipeId || nodeIds.has(id)) {
      skipped++;
      events.push({ source: recordName, reason: 'invalid' });
      continue;
    }
    nodeIds.add(id);
    nodes.push({
      id,
      recipeId,
      machineCount: count(n.machineCount),
      overclockTier: str(n.overclockTier),
      machineHandlerId: str(n.machineHandlerId),
      enabled: n.enabled !== false,
    });
  }
  const storages: GtnhStorage[] = [];
  for (const [index, s] of list(data.storages).entries()) {
    recordName = 'storages #' + (index + 1);
    const kind = isObj(s) ? kindOf(s.kind) : undefined;
    const id = isObj(s) ? str(s.id) : undefined;
    const resourceId = isObj(s) ? str(s.resourceId) : undefined;
    if (!isObj(s) || !id || !kind || !resourceId) {
      skipped++;
      events.push({ source: recordName, reason: 'invalid' });
      continue;
    }
    const color = str(s.dominantColor);
    const icon = str(s.iconPath);
    storages.push({
      id,
      kind,
      resourceId,
      displayName: str(s.displayName),
      dominantColor: color && COLOR.test(color) ? color.toLowerCase() : undefined,
      iconPath: icon && iconUrl(icon) ? icon : undefined,
      drainMode: str(s.drainMode),
    });
  }
  const edges: GtnhEdge[] = [];
  for (const [index, e] of list(data.edges).entries()) {
    recordName = 'edges #' + (index + 1);
    const kind = isObj(e) ? kindOf(e.resourceKind) : undefined;
    const id = isObj(e) ? str(e.id) : undefined;
    const source = isObj(e) ? str(e.source) : undefined;
    const target = isObj(e) ? str(e.target) : undefined;
    const resourceId = isObj(e) ? str(e.resourceId) : undefined;
    if (!isObj(e) || !id || !source || !target || !kind || !resourceId) {
      skipped++;
      events.push({ source: recordName, reason: 'invalid' });
      continue;
    }
    edges.push({
      id,
      source,
      target,
      resourceKind: kind,
      resourceId,
      ratePerSecond: rate(e.ratePerSecond),
    });
  }
  const schemaVersion = num(data.schemaVersion);
  return {
    name: str(data.name) ?? 'GTNH Planner import',
    schemaVersion,
    newerSchema: schemaVersion !== undefined && schemaVersion > KNOWN_SCHEMA_VERSION,
    recipes,
    nodes,
    storages,
    edges,
    skipped,
    ...(events.length ? { events } : {}),
    adjusted,
  };
}
