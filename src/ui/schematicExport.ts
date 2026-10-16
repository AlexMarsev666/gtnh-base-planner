import { get } from 'svelte/store';
import { blockInfo } from '../data/blocks';
import { t } from '../i18n/en';
import type { BomTiers } from '../model/bom';
import { TIERS, type Tier } from '../model/core/types';
import type { PlanState } from '../model/plan/types';
import type { SceneModel } from '../model/render/types';
import type { PlacedGroup } from '../model/site/buildTypes';
import { siteBomTiers } from '../model/site/siteScene';
import type { SchematicOptions, SchematicWarning } from '../share/schematic/build';
import { site } from '../state/site';
import { plan } from '../state/store';
import { notify, warnOnce } from './notices';
import { build, machineBusy } from './pipeline';
import { siteBuildInView } from './sitePipeline';

/**
 * The `.schematic` export of what is on screen: the scene of the current build (never rebuilt here), the
 * tiers and glass tier of the plan or the template's groups as the Blocks panel gets them, a file for
 * Schematica, and a notice that says in words what could not be stored as it is.
 */

/** `<name>.schematic` with the name reduced to lower-case letters, digits and dashes; `fallback` when none is left. */
export function schematicFileName(name: string | undefined, fallback: string): string {
  const slug = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || fallback}.schematic`;
}

/** Hatch tiers and glass of a machine plan, as the Blocks panel and the stats read them. */
export function machineSchematicOptions(
  p: Pick<PlanState, 'tier' | 'hatchTiers' | 'glassTier'>,
): SchematicOptions {
  const tiers: BomTiers = { machineTier: p.tier, hatchTiers: p.hatchTiers };
  return { tiers, glassTier: p.glassTier };
}

/** The strongest glass tier any group sets (one glass tier goes into the file); none when no group sets one. */
export function highestGlassTier(groups: readonly PlacedGroup[]): Tier | undefined {
  let best: Tier | undefined;
  for (const { group } of groups)
    if (group.glassTier && (!best || TIERS.indexOf(group.glassTier) > TIERS.indexOf(best)))
      best = group.glassTier;
  return best;
}

/** Hatch tiers of a built template (`siteBomTiers`) and its highest group glass tier. */
export function siteSchematicOptions(groups: readonly PlacedGroup[]): SchematicOptions {
  return { tiers: siteBomTiers(groups), glassTier: highestGlassTier(groups) };
}

/** One line of words per warning, with counts and block or hatch names. */
export function warningLines(warnings: readonly SchematicWarning[]): string[] {
  const w = t.schematic.warning;
  const kindName = (kind: keyof typeof t.hatchKinds) => t.hatchKinds[kind].toLowerCase();
  return warnings.map((x) => {
    switch (x.kind) {
      case 'block':
        return w.block(x.count, blockInfo(x.id).name);
      case 'meta':
        return w.meta(x.count, blockInfo(x.id).name);
      case 'tooManyBlocks':
        return w.tooManyBlocks(x.count);
      case 'controller':
        return w.controller(x.count, blockInfo(x.id).name);
      case 'hatch':
        return w.hatch(x.count, kindName(x.hatch), x.tier);
      case 'hatchTier':
        return w.hatchTier(x.count, kindName(x.hatch), x.from, x.to);
      case 'glass':
        return w.glass(x.needed, x.used);
      case 'empty':
        return w.empty;
    }
  });
}

/** The notice text after an export: success or the list of changes, then the notes about what was shown. */
export function exportNotice(
  file: string,
  warnings: readonly SchematicWarning[],
  notes: readonly string[],
): string {
  const head = warnings.length ? t.schematic.savedWithWarnings(file) : t.schematic.saved(file);
  return [head, ...warningLines(warnings), ...notes].join('\n');
}

/** Hands `bytes` to the browser as a download. */
export function downloadBytes(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** An export is being written: a second click meanwhile does nothing. */
let running = false;

/** Writes the schematic of `scene` and tells the user how it went. `save` is the download (replaceable in tests). */
export async function exportScene(
  scene: SceneModel,
  options: SchematicOptions,
  fileName: string,
  notes: readonly string[],
  save: (bytes: Uint8Array, fileName: string) => void = downloadBytes,
): Promise<void> {
  if (running) return;
  running = true;
  try {
    // Loaded on demand: the writer and its id tables stay out of the main script.
    const { exportSchematic } = await import('../share/schematic/build');
    const result = await exportSchematic(scene, options);
    save(result.file, fileName);
    notify(exportNotice(fileName, result.warnings, notes), 0, 'schematic');
  } catch (err) {
    warnOnce('exportSchematic', err);
    notify(t.schematic.failed, 4000, 'schematic');
  } finally {
    running = false;
  }
}

/** The notes for a scene that is not the final one: still routing, or no nets in it. */
function sceneNotes(scene: SceneModel, pending: boolean | undefined, stale?: string): string[] {
  return [
    ...(stale ? [stale] : []),
    ...(pending ? [t.schematic.pending] : []),
    ...(scene.pipes?.length ? [] : [t.schematic.noPipes]),
  ];
}

/**
 * Whether the machine build on screen is out of date: one is running for a newer plan, or it is of another
 * multiblock than the plan's. (The build does not say which plan it came from, so the tiers and glass are the
 * plan's now; the file name is that of the shown build's multiblock.)
 */
export function machineBuildIsStale(busy: boolean, shownId: string | undefined, planId: string): boolean {
  return busy || (shownId !== undefined && shownId !== planId);
}

/** Exports the machine on screen. */
export async function exportMachineSchematic(): Promise<void> {
  const shown = get(build);
  if (!shown.scene) {
    notify(t.schematic.nothing, 4000, 'schematic');
    return;
  }
  const p = get(plan);
  await exportScene(
    shown.scene,
    machineSchematicOptions(p),
    schematicFileName(`gtnh-plan-${shown.def?.id ?? p.multiblockId}`, 'gtnh-plan'),
    sceneNotes(
      shown.scene,
      shown.pending,
      machineBuildIsStale(get(machineBusy), shown.def?.id, p.multiblockId) ? t.schematic.stale : undefined,
    ),
  );
}

/** Exports the template on screen. */
export async function exportSiteSchematic(): Promise<void> {
  const shown = get(siteBuildInView);
  if (!shown.build) {
    notify(t.schematic.nothing, 4000, 'schematic');
    return;
  }
  await exportScene(
    shown.build.scene,
    siteSchematicOptions(shown.build.groups),
    schematicFileName(get(site).name, 'gtnh-template'),
    sceneNotes(shown.build.scene, shown.pending, shown.error ? t.schematic.staleSite : undefined),
  );
}
