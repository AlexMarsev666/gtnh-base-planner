import { PLACEHOLDER_ID, SINGLE_BLOCK_ID, getSiteDef } from '../data/generic';
import { singleMachineForName } from '../data/single-machines';
import {
  SINGLE_BLOCK_NAMES,
  SKIP_NAMES,
  SOURCE_KINDS,
  SOURCE_NAMES,
  VOID_NAMES,
  multiblockForMachineType,
  multiblockForName,
} from '../data/gtnhplanner-machines';
import { createSiteBuilder } from '../model/site/build';
import type { SiteBuilder } from '../model/site/buildTypes';
import { IO_KINDS } from '../model/site/group';
import {
  type Endpoint,
  type ResourceDef,
  type SiteGroup,
  type SiteLink,
  type SitePort,
  type SiteState,
} from '../model/site/types';
import {
  DEFAULT_CORRIDOR,
  DEFAULT_SITE_SIZE,
  MAX_GROUPS,
  MAX_LINKS,
  MAX_PORTS,
  MAX_RATE,
  MAX_RESOURCES,
  validateSiteState,
} from '../share/siteCodec';
import { PlanFormatError } from '../share/binary';
import { clampCount } from '../ui/fields';
import { allowedTiers, tierByName } from '../model/tiers';
import { arrangeImportedSite, squareLimits } from './gtnhplannerLayout';
import {
  ImportError,
  type GtnhKind,
  type GtnhEdge,
  type GtnhNode,
  type GtnhRecipe,
  type GtnhProject,
  type ImportEvent,
} from './gtnhplannerParser';

export * from './gtnhplannerParser';
export { arrangeOnFloors, squareLimits } from './gtnhplannerLayout';

// -------------------------------------------------------------------------------------------------
// Mapping
// -------------------------------------------------------------------------------------------------

/** What to build for a node. */
export type MachineChoice =
  | { type: 'multiblock'; id: string }
  | { type: 'single' }
  | { type: 'placeholder' }
  /** Not placed: its outputs enter the site through boundary ports (passive sources, sinks). */
  | { type: 'port' }
  | { type: 'skip' };

export interface ImportRow {
  node: GtnhNode;
  recipe: GtnhRecipe | undefined;
  /** The machine name the plan shows (handler label or recipe map name). */
  machine: string;
  count: number;
  proposed: MachineChoice;
}

export function machineName(node: GtnhNode, recipe: GtnhRecipe | undefined): string {
  if (!recipe) return 'Unknown recipe';
  const handler = recipe.handlers.find((h) => h.id === node.machineHandlerId);
  return handler?.label ?? recipe.machineType;
}

/** The best guess for a node: a catalog multiblock, a single-block machine, a placeholder, or a port. */
export function proposeChoice(node: GtnhNode, recipe: GtnhRecipe | undefined): MachineChoice {
  if (!recipe) return { type: 'skip' };
  const handler = recipe.handlers.find((h) => h.id === node.machineHandlerId);
  const names = [handler?.label, recipe.machineType]
    .filter((n): n is string => !!n)
    .map((n) => n.trim().toLowerCase());
  for (const n of names) {
    const id = multiblockForName(n);
    if (id) return { type: 'multiblock', id };
  }
  if (
    (recipe.kind && SOURCE_KINDS.has(recipe.kind)) ||
    names.some((n) => SOURCE_NAMES.has(n) || VOID_NAMES.has(n))
  )
    return { type: 'port' };
  if (names.some((n) => SKIP_NAMES.has(n)) || handler?.kind === 'crafting') return { type: 'skip' };
  if (handler?.kind === 'single' || names.some((n) => SINGLE_BLOCK_NAMES.has(n))) return { type: 'single' };
  // GT's own name for the machine type ("Vacuum Furnace" is the Utupu-Tanuri).
  for (const n of names) {
    const id = multiblockForMachineType(n);
    if (id) return { type: 'multiblock', id };
  }
  return { type: 'placeholder' };
}

export function importRows(project: GtnhProject): ImportRow[] {
  return project.nodes
    .filter((n) => n.enabled)
    .map((node) => {
      const recipe = project.recipes.get(node.recipeId);
      return {
        node,
        recipe,
        machine: machineName(node, recipe),
        count: clampCount(Math.ceil(node.machineCount - 1e-6)),
        proposed: proposeChoice(node, recipe),
      };
    });
}

// -------------------------------------------------------------------------------------------------
// Building the site
// -------------------------------------------------------------------------------------------------

export interface ImportOptions {
  size?: [number, number];
  /**
   * Size the site to the chain: the smallest, squarest size it fits (up to the maximum), whatever `size`
   * says. Default true. Off: keep `size`, and build on several floors what does not fit its ground area
   * (a group too big for the ground stacks its machines up as well).
   */
  fit?: boolean;
  corridor?: number;
  /** Whether the site will be built with connections from below (so the measuring packs match it). */
  below?: boolean;
}

export interface ImportReport {
  events?: ImportEvent[];
  groups: number;
  ports: number;
  links: number;
  /** Thaumcraft aspect flows that were left out. */
  aspects: number;
  /** Nodes not placed (skipped by choice, or with an unknown recipe). */
  skipped: number;
  /** Machines shown as placeholders. */
  placeholders: string[];
  /** Numbers that were out of range and were clamped or dropped (in the file, or rates summed too high). */
  adjusted: number;
  /** Limits hit (too many groups, links, ports or resources). */
  truncated: boolean;
  /** Whether the arranged groups fit the site. */
  fits: boolean;
  needed: [number, number];
  /** Floors the groups stand on (1 = all on the ground). */
  floors: number;
}

/** A stable, readable colour for a resource without one (hue from a string hash). */
export function fallbackColor(key: string): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  const hue = ((h >>> 0) % 360) / 360;
  const f = (n: number) => {
    const k = (n + hue * 12) % 12;
    const c = 0.55 * 0.7 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round((0.55 - c) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const MAX_KEY = 150;

export function resourceKey(kind: GtnhKind, id: string): string {
  return kind === 'power' ? 'power:eu' : `${kind}:${id}`.slice(0, MAX_KEY);
}

/**
 * Turns a project into a site: one group per placed node, links from the edges (storages that sit between
 * machines are passed through), boundary ports for everything that enters or leaves the chain, then
 * auto-arrange. `choices` overrides the proposed machine per node id. `builder` packs the groups to measure
 * them; passing the one that builds the site afterwards lets it reuse those packs.
 */
export function buildSiteFromGtnh(
  project: GtnhProject,
  choices: ReadonlyMap<string, MachineChoice> = new Map(),
  opts: ImportOptions = {},
  builder: SiteBuilder = createSiteBuilder(),
): { site: SiteState; report: ImportReport } {
  const rows = importRows(project);
  const events: ImportEvent[] = [...(project.events ?? [])];
  for (const n of project.nodes) if (!n.enabled) events.push({ source: n.id, reason: 'disabled' });
  const resources: Record<string, ResourceDef> = {};
  let truncated = false;
  let adjusted = project.adjusted;
  const addResource = (
    kind: GtnhKind,
    id: string,
    name?: string,
    color?: string,
    icon?: string,
  ): string | null => {
    if (kind === 'aspect') return null;
    const k = resourceKey(kind, id);
    if (!resources[k]) {
      if (Object.keys(resources).length >= MAX_RESOURCES) {
        events.push({ reason: 'limit', source: k });
        truncated = true;
        return null;
      }
      resources[k] = {
        kind,
        name: (kind === 'power' ? 'EU' : (name ?? id)).slice(0, 120),
        color: color ?? (kind === 'power' ? '#e8c547' : fallbackColor(k)),
      };
    } else if (name && resources[k].name === id) resources[k].name = name.slice(0, 120);
    if (icon && !resources[k].icon && kind !== 'power') resources[k].icon = icon;
    return k;
  };
  for (const r of project.recipes.values())
    for (const s of [...r.inputs, ...r.outputs])
      addResource(s.kind, s.id, s.displayName, s.dominantColor, s.iconPath);
  for (const s of project.storages)
    addResource(s.kind, s.resourceId, s.displayName, s.dominantColor, s.iconPath);

  // Groups.
  const groups: SiteGroup[] = [];
  const groupOfNode = new Map<string, string>();
  const placeholders = new Set<string>();
  const voidNodes = new Set<string>();
  let skipped = project.nodes.filter((n) => !n.enabled).length;
  for (const row of rows) {
    const choice = choices.get(row.node.id) ?? row.proposed;
    if (VOID_NAMES.has(row.machine.toLowerCase())) voidNodes.add(row.node.id);
    const source = (row.node.id + ' · ' + row.machine).slice(0, 200);
    if (choice.type === 'port') {
      events.push({ source, reason: 'port' });
      continue;
    }
    if (choice.type === 'skip' || !row.recipe) {
      events.push({ source, reason: row.recipe ? 'skip' : 'unknown' });
      skipped++;
      continue;
    }
    if (groups.length >= MAX_GROUPS) {
      events.push({ source, reason: 'limit' });
      truncated = true;
      continue;
    }
    const multiblockId =
      choice.type === 'multiblock' ? choice.id : choice.type === 'single' ? SINGLE_BLOCK_ID : PLACEHOLDER_ID;
    const def = getSiteDef(multiblockId);
    if (!def) {
      events.push({ source, reason: 'unknown' });
      skipped++;
      continue;
    }
    if (choice.type === 'placeholder') placeholders.add(row.machine);
    const id = `g${groups.length + 1}`;
    const g: SiteGroup = {
      id,
      multiblockId,
      count: row.count,
      limits: choice.type === 'multiblock' ? squareLimits(def, row.count) : { x: null, y: 1, z: null },
      enabledHatches: def.defaultHatches.filter((k) => !IO_KINDS.includes(k)),
      origin: [0, 0],
      rotation: 0,
      source: {
        name: row.recipe.name.slice(0, 120),
        machineCount: Math.round(row.node.machineCount * 100) / 100,
      },
    };
    if (row.node.overclockTier) g.source!.tier = row.node.overclockTier.slice(0, 16);
    if (choice.type !== 'multiblock') g.label = row.machine.slice(0, 120);
    if (choice.type === 'single') {
      // The machine's own look, by the names the node and its recipe map use.
      const handler = row.recipe.handlers.find((h) => h.id === row.node.machineHandlerId);
      const look = [handler?.label, row.recipe.machineType, row.machine]
        .map((n) => (n ? singleMachineForName(n) : undefined))
        .find((m) => m);
      if (look) g.machine = look.id;
    }
    // The node's overclock tier is its machine tier: energy and dynamo hatches, bus sizes and the hull look of
    // a single-block machine. Ignore tags that are not a voltage ("NONE", "Steam") and tiers the machine allows not.
    const tier = row.node.overclockTier ? tierByName(row.node.overclockTier) : undefined;
    if (tier && allowedTiers(def, g.machine).includes(tier)) g.tier = tier;
    events.push({
      source,
      group: id,
      reason: JSON.stringify(row.proposed) !== JSON.stringify(choice) ? 'replacement' : choice.type,
      detail: multiblockId + ' × ' + g.count,
    });
    groups.push(g);
    groupOfNode.set(row.node.id, id);
  }

  // Ports, one per (direction, resource).
  const ports: SitePort[] = [];
  const portIds = new Map<string, string>();
  const portFor = (dir: 'in' | 'out', resource: string, isVoid = false): string | null => {
    const k = `${dir}|${resource}|${isVoid ? 1 : 0}`;
    let id = portIds.get(k);
    if (!id) {
      if (ports.length >= MAX_PORTS) {
        events.push({ source: resource, reason: 'limit' });
        truncated = true;
        return null;
      }
      id = `${dir}${ports.length + 1}`;
      const p: SitePort = { id, dir, resource };
      if (isVoid) p.void = true;
      ports.push(p);
      events.push({ source: resource, reason: 'port', port: id, detail: dir });
      portIds.set(k, id);
    }
    return id;
  };

  // Links, deduplicated by (from, to, resource); rates add up.
  const linkByKey = new Map<string, SiteLink>();
  const addLink = (from: Endpoint, to: Endpoint, resource: string, rate?: number): void => {
    const k = `${JSON.stringify(from)}|${JSON.stringify(to)}|${resource}`;
    const existing = linkByKey.get(k);
    if (existing) {
      if (rate !== undefined) {
        const sum = (existing.rate ?? 0) + rate;
        if (sum > MAX_RATE) {
          adjusted++;
          events.push({ reason: 'adjusted', source: resource, link: existing.id });
        }
        existing.rate = Math.min(MAX_RATE, sum);
      }
      return;
    }
    if (linkByKey.size >= MAX_LINKS) {
      events.push({ reason: 'limit', source: resource });
      truncated = true;
      return;
    }
    const l: SiteLink = { id: `l${linkByKey.size + 1}`, from, to, resource };
    if (rate !== undefined) l.rate = rate;
    linkByKey.set(k, l);
  };

  let aspects = 0;
  const storageById = new Map(project.storages.map((s) => [s.id, s]));
  const nodeIds = new Set(project.nodes.map((n) => n.id));
  const storageIn = new Map<string, GtnhEdge[]>();
  const storageOut = new Map<string, GtnhEdge[]>();
  const direct: GtnhEdge[] = [];
  for (const e of project.edges) {
    if (e.resourceKind === 'aspect') {
      aspects++;
      events.push({ source: e.id, reason: 'aspect', detail: e.resourceId });
      continue;
    }
    if (storageById.has(e.target))
      (storageIn.get(e.target) ?? storageIn.set(e.target, []).get(e.target)!).push(e);
    if (storageById.has(e.source))
      (storageOut.get(e.source) ?? storageOut.set(e.source, []).get(e.source)!).push(e);
    if (nodeIds.has(e.source) && nodeIds.has(e.target)) direct.push(e);
  }

  /** Links an edge between a producer end and a consumer end (either may be outside the site). */
  const connect = (src: string | null, dst: string | null, e: GtnhEdge, isVoid = false): void => {
    const res = addResource(e.resourceKind, e.resourceId);
    if (!res) return;
    const a = src ? groupOfNode.get(src) : undefined;
    const b = dst ? groupOfNode.get(dst) : undefined;
    if (a && b) addLink({ group: a }, { group: b }, res, e.ratePerSecond);
    else if (b) {
      const p = portFor('in', res);
      if (p) addLink({ port: p }, { group: b }, res, e.ratePerSecond);
    } else if (a) {
      const p = portFor('out', res, isVoid || (dst !== null && voidNodes.has(dst)));
      if (p) addLink({ group: a }, { port: p }, res, e.ratePerSecond);
    }
  };
  for (const e of direct) connect(e.source, e.target, e);
  for (const s of project.storages) {
    const ins = (storageIn.get(s.id) ?? []).filter((e) => nodeIds.has(e.source));
    const outs = (storageOut.get(s.id) ?? []).filter((e) => nodeIds.has(e.target));
    if (ins.length && outs.length) {
      // A buffer between machines: connect every producer to every consumer.
      for (const i of ins) for (const o of outs) connect(i.source, o.target, o);
    } else if (ins.length) for (const i of ins) connect(i.source, null, i, s.drainMode === 'trash');
    else for (const o of outs) connect(null, o.target, o);
  }

  // Inputs nothing feeds and outputs nothing takes enter / leave through ports.
  const links = () => [...linkByKey.values()];
  for (const row of rows) {
    const gid = groupOfNode.get(row.node.id);
    if (!gid || !row.recipe) continue;
    for (const s of row.recipe.inputs) {
      if (s.consumed === false || s.kind === 'aspect') continue;
      const res = addResource(s.kind, s.id, s.displayName, s.dominantColor);
      if (!res || links().some((l) => 'group' in l.to && l.to.group === gid && l.resource === res)) continue;
      const p = portFor('in', res);
      if (p) addLink({ port: p }, { group: gid }, res);
    }
    for (const s of row.recipe.outputs) {
      if (s.kind === 'aspect') continue;
      const res = addResource(s.kind, s.id, s.displayName, s.dominantColor);
      if (!res || links().some((l) => 'group' in l.from && l.from.group === gid && l.resource === res))
        continue;
      const p = portFor('out', res);
      if (p) addLink({ group: gid }, { port: p }, res);
    }
  }

  // Keep only resources something uses.
  const usedRes = new Set([...links().map((l) => l.resource), ...ports.map((p) => p.resource)]);
  for (const k of Object.keys(resources)) if (!usedRes.has(k)) delete resources[k];

  const size: [number, number] = opts.size ?? [...DEFAULT_SITE_SIZE];
  let validated: SiteState;
  try {
    validated = validateSiteState({
      v: 1,
      kind: 'site',
      name: project.name.slice(0, 120),
      size,
      corridor: opts.corridor ?? DEFAULT_CORRIDOR,
      groups,
      links: links(),
      ports,
      resources,
      colors: {},
    });
  } catch (err) {
    // Only a validation refusal is the import's fault; anything else is a bug and keeps its own stack.
    if (!(err instanceof PlanFormatError)) throw err;
    throw new ImportError(`Could not build a valid template: ${err.message}`);
  }
  const { site, arranged } = arrangeImportedSite(validated, builder, opts);
  return {
    site,
    report: {
      events,
      groups: groups.length,
      ports: ports.length,
      links: site.links.length,
      aspects,
      skipped,
      adjusted,
      placeholders: [...placeholders],
      truncated,
      fits: arranged.fits,
      needed: arranged.needed,
      floors: arranged.floors,
    },
  };
}
