import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n/en';
import type { PlacedGroup } from '../model/site/buildTypes';
import type { SceneModel } from '../model/render/types';
import { defaultPlan } from '../state/store';
import { notices } from './notices';
import { createPipeline } from './pipeline';
import {
  exportNotice,
  exportScene,
  highestGlassTier,
  machineBuildIsStale,
  machineSchematicOptions,
  schematicFileName,
  siteSchematicOptions,
  warningLines,
} from './schematicExport';

vi.spyOn(console, 'warn').mockImplementation(() => {});

beforeEach(() => notices.set([]));

describe('schematicFileName', () => {
  it('makes a safe lower-case name and falls back when nothing is left', () => {
    expect(schematicFileName('My Base: EBF #2', 'x')).toBe('my-base-ebf-2.schematic');
    expect(schematicFileName('  ../Ünï  ', 'x')).toBe('n.schematic');
    expect(schematicFileName('###', 'gtnh-template')).toBe('gtnh-template.schematic');
    expect(schematicFileName(undefined, 'gtnh-plan')).toBe('gtnh-plan.schematic');
    expect(schematicFileName('gtnh-plan-electric-blast-furnace', 'gtnh-plan')).toBe(
      'gtnh-plan-electric-blast-furnace.schematic',
    );
  });
});

describe('options', () => {
  it('gives a machine plan its tiers and glass', () => {
    expect(
      machineSchematicOptions({ tier: 'EV', hatchTiers: { 'itemIn:0': 'HV' }, glassTier: 'IV' }),
    ).toEqual({
      tiers: { machineTier: 'EV', hatchTiers: { 'itemIn:0': 'HV' } },
      glassTier: 'IV',
    });
    expect(machineSchematicOptions({}).glassTier).toBeUndefined();
  });

  const placed = (glassTier?: PlacedGroup['group']['glassTier']) =>
    ({ group: { id: 'g', glassTier }, hatches: [], units: [] }) as unknown as PlacedGroup;

  it('takes the highest glass tier of the template groups', () => {
    expect(highestGlassTier([placed('HV'), placed('LuV'), placed(undefined), placed('EV')])).toBe('LuV');
    expect(highestGlassTier([placed(), placed()])).toBeUndefined();
    expect(highestGlassTier([])).toBeUndefined();
    expect(siteSchematicOptions([placed('ZPM')]).glassTier).toBe('ZPM');
  });
});

describe('a build on screen that is out of date', () => {
  it('is stale while one is running or when it is of another multiblock', () => {
    expect(machineBuildIsStale(false, 'a', 'a')).toBe(false);
    expect(machineBuildIsStale(true, 'a', 'a')).toBe(true);
    expect(machineBuildIsStale(false, 'a', 'b')).toBe(true);
    expect(machineBuildIsStale(false, undefined, 'b')).toBe(false);
  });

  it('has notes for it in words', () => {
    expect(t.schematic.stale).toBe('The file holds the previous build (still updating).');
    expect(t.schematic.staleSite).toContain('last good build');
  });
});

describe('warning text', () => {
  it('names blocks, hatches and counts in words', () => {
    expect(
      warningLines([
        { kind: 'meta', id: 'gt.frame.steel', registry: 'gregtech:gt.blockframes@305', count: 3 },
        { kind: 'block', id: 'gt.casing.heatProof', count: 1 },
        { kind: 'tooManyBlocks', count: 46 },
        { kind: 'controller', id: 'site.singleblock', count: 2 },
        { kind: 'hatch', hatch: 'steamIn', tier: 'LV', count: 1 },
        { kind: 'hatchTier', hatch: 'itemIn', from: 'UEV', to: 'UHV', count: 2 },
        { kind: 'glass', needed: 'MAX', used: 'UXV' },
        { kind: 'empty' },
      ]),
    ).toEqual([
      '3 × Steel Frame Box could not be stored (a .schematic holds block meta up to 255), placed as stone.',
      '1 × Heat Proof Machine Casing: no in-game block is known, placed as stone.',
      '46 blocks placed as stone: a .schematic names at most 255 different blocks.',
      '2 × Single-block Machine: no machine id is known, placed as stone.',
      '1 steam in hatch at LV: GT has no such hatch, placed as its casing.',
      '2 item in hatches at UEV: GT has none at that tier, placed at UHV.',
      'The energy hatches need MAX glass, but UXV is the strongest there is: used UXV.',
      'The scene is empty: the file holds a single air block.',
    ]);
  });

  it('is a short success line without warnings, and lists the notes after the changes', () => {
    expect(exportNotice('a.schematic', [], [])).toBe(t.schematic.saved('a.schematic'));
    expect(t.schematic.saved('a.schematic')).toContain('.minecraft/schematics/');
    const text = exportNotice('a.schematic', [{ kind: 'empty' }], [t.schematic.pending]);
    expect(text.split('\n')).toEqual([
      t.schematic.savedWithWarnings('a.schematic'),
      t.schematic.warning.empty,
      t.schematic.pending,
    ]);
  });
});

describe('exportScene', () => {
  const scene = createPipeline()(
    { ...defaultPlan('electric-blast-furnace'), count: 1, tier: 'HV' },
    false,
  ).scene!;

  it('saves the file under the name and says so in a notice', async () => {
    const save = vi.fn();
    await exportScene(scene, machineSchematicOptions({ tier: 'HV' }), 'ebf.schematic', [], save);
    expect(save).toHaveBeenCalledTimes(1);
    const [bytes, name] = save.mock.calls[0] as [Uint8Array, string];
    expect(name).toBe('ebf.schematic');
    // gzip magic number
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    expect(get(notices).map((n) => n.text)).toEqual([t.schematic.saved('ebf.schematic')]);
  });

  it('shows what had to change, and the notes', async () => {
    const odd: SceneModel = {
      ...scene,
      voxels: [{ pos: [0, 0, 0], blockId: 'gt.frame.steel', kind: 'casing', unitIds: [0] }],
    };
    await exportScene(odd, {}, 'x.schematic', [t.schematic.noPipes], vi.fn());
    const text = get(notices)[0].text;
    expect(text).toContain(t.schematic.savedWithWarnings('x.schematic'));
    expect(text).toContain('Steel Frame Box could not be stored');
    expect(text.endsWith(t.schematic.noPipes)).toBe(true);
  });

  it('ignores a second click while an export is running', async () => {
    const save = vi.fn();
    await Promise.all([
      exportScene(scene, {}, 'a.schematic', [], save),
      exportScene(scene, {}, 'a.schematic', [], save),
    ]);
    expect(save).toHaveBeenCalledTimes(1);
    // and a later one works again
    await exportScene(scene, {}, 'b.schematic', [], save);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('reports a failure instead of throwing', async () => {
    const save = vi.fn(() => {
      throw new Error('disk full');
    });
    await expect(exportScene(scene, {}, 'x.schematic', [], save)).resolves.toBeUndefined();
    expect(get(notices).map((n) => n.text)).toEqual([t.schematic.failed]);
  });
});
