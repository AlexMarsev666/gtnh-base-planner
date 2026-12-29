import { describe, expect, it } from 'vitest';
import { catalog } from '../data/catalog';
import {
  GT_MACHINE_TYPES,
  MULTIBLOCK_ALIASES,
  multiblockForMachineType,
  multiblockForName,
} from '../data/gtnhplanner-machines';
import { createSiteBuilder } from '../model/site/build';
import { MAX_RATE, validateSiteState } from '../share/siteCodec';
import fixture from './__fixtures__/gtnhplanner-titanium.json';
import {
  IMPORT_LIMITS,
  ImportError,
  arrangeOnFloors,
  buildSiteFromGtnh,
  fallbackColor,
  importRows,
  parseGtnhProject,
  proposeChoice,
  squareLimits,
} from './gtnhplanner';
import { getSiteDef } from '../data/generic';

const text = JSON.stringify(fixture);

it('records traceable mappings, malformed rows, skipped machines and ports', () => {
  const project = parseGtnhProject(text);
  const first = importRows(project).find((r) => r.proposed.type === 'multiblock')!;
  const { report, site } = buildSiteFromGtnh(project, new Map([[first.node.id, { type: 'skip' }]]));
  const events = report.events!;
  expect(events.map((e) => e.reason)).toEqual(
    expect.arrayContaining(['disabled', 'skip', 'invalid', 'port']),
  );
  expect(events.filter((e) => e.group).map((e) => e.group)).toEqual(site.groups.map((g) => g.id));
  expect(events.filter((e) => e.port).every((e) => site.ports.some((p) => p.id === e.port))).toBe(true);
});
describe('parseGtnhProject', () => {
  it('reads recipes, nodes, storages and edges and skips malformed entries', () => {
    const p = parseGtnhProject(text);
    expect(p.name).toBe('Titanium line (test fixture)');
    expect(p.recipes.size).toBe(8);
    expect(p.nodes).toHaveLength(9);
    expect(p.storages).toHaveLength(3);
    expect(p.edges).toHaveLength(13);
    expect(p.skipped).toBe(1);
    const cr = p.recipes.get('gt:chem:ticl4')!;
    expect(cr.inputs[3].consumed).toBe(false);
    expect(cr.handlers.map((h) => h.label)).toEqual(['Chemical Reactor', 'Large Chemical Reactor']);
  });

  it('explains what is wrong with other input', () => {
    expect(() => parseGtnhProject('')).toThrow(ImportError);
    expect(() => parseGtnhProject('{"a":')).toThrow(/not JSON/);
    expect(() => parseGtnhProject('{"nodes": 3}')).toThrow(/does not look like/);
    // A community download wraps the project.
    expect(parseGtnhProject(JSON.stringify({ plan: fixture })).nodes).toHaveLength(9);
  });

  it('refuses oversized sections before reading them, and skips oversized recipes', () => {
    for (const section of ['recipes', 'nodes', 'storages', 'edges'] as const) {
      const big = { ...fixture, [section]: new Array(IMPORT_LIMITS[section] + 1).fill(0) };
      expect(() => parseGtnhProject(JSON.stringify(big)), section).toThrow(/Too many/);
    }
    const stack = { kind: 'item', id: 'x' };
    const recipe = {
      id: 'huge',
      machineType: 'Mixer',
      inputs: new Array(IMPORT_LIMITS.stacks + 1).fill(stack),
    };
    const p = parseGtnhProject(JSON.stringify({ ...fixture, recipes: [...fixture.recipes, recipe] }));
    expect(p.recipes.has('huge')).toBe(false);
    expect(p.skipped).toBe(2);
  });

  it('flags files from a newer export format', () => {
    expect(parseGtnhProject(JSON.stringify({ ...fixture, schemaVersion: 1 })).newerSchema).toBe(false);
    expect(parseGtnhProject(JSON.stringify({ ...fixture, schemaVersion: 2 })).newerSchema).toBe(true);
    expect(parseGtnhProject(JSON.stringify({ ...fixture, schemaVersion: undefined })).newerSchema).toBe(
      false,
    );
  });
});

describe('machine mapping', () => {
  it('matches catalog names and aliases', () => {
    for (const d of catalog) expect(multiblockForName(d.name)).toBe(d.id);
    expect(multiblockForName('Blast Furnace')).toBe('electric-blast-furnace');
    expect(multiblockForName('LCR')).toBe('large-chemical-reactor');
    expect(multiblockForName('Oil Cracker')).toBe('oil-cracking-unit');
    expect(multiblockForName('Multiblock Electrolyzer')).toBe('industrial-electrolyzer');
    expect(multiblockForName('Multiblock Centrifuge')).toBe('industrial-centrifuge');
  });

  it('finds multiblocks by the machine type GT gives them, but not single-block machines', () => {
    const node = { id: 'n', recipeId: 'r', machineCount: 1, enabled: true };
    const recipe = (machineType: string) => ({
      id: 'r',
      name: 'x',
      machineType,
      inputs: [],
      outputs: [],
      handlers: [],
      generator: false,
    });
    const choice = (name: string) => proposeChoice(node, recipe(name));
    expect(choice('Vacuum Furnace')).toEqual({ type: 'multiblock', id: 'utupu-tanuri' });
    expect(choice('Chemical Plant')).toEqual({ type: 'multiblock', id: 'exxonmobil-chemical-plant' });
    expect(choice('Flotation Cell')).toEqual({ type: 'multiblock', id: 'flotation-cell-regulator' });
    expect(choice('Milling')).toEqual({ type: 'multiblock', id: 'isamill-grinding-machine' });
    expect(choice('Ozonation')).toEqual({ type: 'multiblock', id: 'ozonation-purification-unit' });
    // Also a GT++ machine type, but first of all a single-block machine.
    expect(choice('Electrolyzer')).toEqual({ type: 'single' });
    expect(choice('Something Unknown')).toEqual({ type: 'placeholder' });
    // Generators and tanks are machines of their own, not placeholders.
    expect(choice('Gas Turbine')).toEqual({ type: 'single' });
    expect(choice('Tank')).toEqual({ type: 'single' });
    expect(choice('Solid-Oxide Fuel Cell Mk I')).toEqual({
      type: 'multiblock',
      id: 'solid-oxide-fuel-cell-mk-i',
    });
  });

  it('gives an imported single-block machine the look of its machine', () => {
    const data = JSON.parse(text);
    const { site } = buildSiteFromGtnh(parseGtnhProject(JSON.stringify(data)));
    const electrolyzer = site.groups.find((g) => g.multiblockId === 'single-block')!;
    expect(electrolyzer.machine).toBe('electrolyzer');
    // Multiblocks have no machine look.
    for (const g of site.groups.filter((x) => x.multiblockId !== 'single-block'))
      expect(g.machine).toBeUndefined();
  });

  it('gives imported groups the overclock tier of their node, so single blocks show their tier and hatches match', () => {
    const { site } = buildSiteFromGtnh(parseGtnhProject(text));
    const tier = (id: string) => site.groups.find((g) => g.multiblockId === id)?.tier;
    expect(tier('large-chemical-reactor')).toBe('HV');
    expect(tier('electric-blast-furnace')).toBe('HV');
    expect(tier('vacuum-freezer')).toBe('MV');
    expect(tier('single-block')).toBe('MV'); // the electrolyzer
    expect(tier('large-gas-turbine')).toBe('EV');
    // Tags that are no voltage tier are ignored, and the label keeps the raw text.
    const data = JSON.parse(text);
    data.nodes.find((n: { id: string }) => n.id === 'n4').overclockTier = 'NONE';
    const none = buildSiteFromGtnh(parseGtnhProject(JSON.stringify(data))).site;
    const electrolyzer = none.groups.find((g) => g.multiblockId === 'single-block')!;
    expect(electrolyzer.tier).toBeUndefined();
    expect(electrolyzer.source?.tier).toBe('NONE');
  });

  it('shows machines missing from the catalog as placeholders', () => {
    const data = JSON.parse(text);
    data.recipes.find((r: { id: string }) => r.id === 'gt:centrifuge:co').machineType = 'Mega Blast Furnace';
    const p = parseGtnhProject(JSON.stringify(data));
    expect(importRows(p).find((r) => r.node.id === 'n5')!.proposed).toEqual({ type: 'placeholder' });
    const { site, report } = buildSiteFromGtnh(p);
    expect(report.placeholders).toEqual(['Mega Blast Furnace']);
    expect(site.groups.find((g) => g.multiblockId === 'placeholder')?.label).toBe('Mega Blast Furnace');
  });

  it('proposes a machine per node', () => {
    const rows = importRows(parseGtnhProject(text));
    const by = Object.fromEntries(rows.map((r) => [r.node.id, r]));
    expect(by.n0.proposed).toEqual({ type: 'port' });
    // The node picked the Large Chemical Reactor handler.
    expect(by.n1.proposed).toEqual({ type: 'multiblock', id: 'large-chemical-reactor' });
    expect(by.n1.count).toBe(2);
    expect(by.n2.proposed).toEqual({ type: 'multiblock', id: 'electric-blast-furnace' });
    expect(by.n2.count).toBe(3);
    expect(by.n3.count).toBe(1);
    expect(by.n4.proposed).toEqual({ type: 'single' });
    expect(by.n5.proposed).toEqual({ type: 'multiblock', id: 'industrial-centrifuge' });
    expect(by.n6.proposed).toEqual({ type: 'skip' });
    expect(by.n7).toBeUndefined();
    expect(by.n8.proposed).toEqual({ type: 'multiblock', id: 'large-gas-turbine' });
  });
});

describe('buildSiteFromGtnh', () => {
  it('turns the chain into a valid, arranged site with ports for what enters and leaves', () => {
    const { site, report } = buildSiteFromGtnh(parseGtnhProject(text));
    expect(() => validateSiteState(site)).not.toThrow();
    expect(report).toMatchObject({
      groups: 6,
      aspects: 1,
      placeholders: [],
      truncated: false,
    });
    expect(site.groups.map((g) => g.multiblockId)).toEqual([
      'large-chemical-reactor',
      'electric-blast-furnace',
      'vacuum-freezer',
      'single-block',
      'industrial-centrifuge',
      'large-gas-turbine',
    ]);
    const name = (k: string) => site.resources[k]?.name;
    const ports = site.ports.map((p) => `${p.dir} ${name(p.resource)}${p.void ? ' (void)' : ''}`).sort();
    expect(ports).toEqual(['in Benzene', 'in Rutile Dust', 'out Oxygen (void)', 'out Titanium Ingot']);
    // The chlorine buffer is passed through: electrolyzer -> LCR directly.
    const chlorine = site.links.find((l) => l.resource === 'fluid:chlorine')!;
    expect(chlorine.from).toEqual({ group: 'g4' });
    expect(chlorine.to).toEqual({ group: 'g1' });
    expect(chlorine.rate).toBe(240);
    // Power from the turbine to the furnaces.
    expect(site.links.find((l) => l.resource === 'power:eu')).toMatchObject({
      from: { group: 'g6' },
      to: { group: 'g2' },
    });
    // Non-consumed inputs (programmed circuits) get no port.
    expect(Object.values(site.resources).some((r) => r.name === 'Programmed Circuit')).toBe(false);
  });

  it('never turns an imported group into a "Missing" placeholder', () => {
    // Validation repairs unknown ids silently; an import must only ever produce known ones.
    const { site } = buildSiteFromGtnh(parseGtnhProject(text));
    expect(site.groups.filter((g) => g.label?.startsWith('Missing:'))).toEqual([]);
  });

  it('builds and routes the imported site without overlaps', () => {
    const { site } = buildSiteFromGtnh(parseGtnhProject(text));
    const b = createSiteBuilder()(site, { pipes: true, cables: true });
    expect(
      b.warnings.filter((w) => w.type === 'overlap' || w.type === 'outside' || w.type === 'error'),
    ).toEqual([]);
    const connected = b.nets.reduce((s, n) => s + (n.route?.connected ?? 0), 0);
    const total = b.nets.reduce((s, n) => s + (n.route?.total ?? 0), 0);
    expect(connected / total).toBeGreaterThan(0.9);
  });

  it('routes through a trench one layer down when connections from below are allowed', () => {
    const { site } = buildSiteFromGtnh(parseGtnhProject(text), new Map(), { below: true });
    const b = createSiteBuilder()(site, { pipes: true, cables: true, below: true });
    const connected = b.nets.reduce((s, n) => s + (n.route?.connected ?? 0), 0);
    const total = b.nets.reduce((s, n) => s + (n.route?.total ?? 0), 0);
    expect(connected / total).toBeGreaterThan(0.9);
    for (const n of b.nets)
      for (const c of n.route?.paths.flat() ?? []) expect(c[1]).toBeGreaterThanOrEqual(-1);
  });

  it('sizes the site to the chain, smaller as well as larger, unless told not to', () => {
    const p = parseGtnhProject(text);
    const fitted = buildSiteFromGtnh(p, new Map(), { size: [128, 128] });
    expect(fitted.report.fits).toBe(true);
    expect(Math.max(...fitted.site.size)).toBeLessThan(80);
    const kept = buildSiteFromGtnh(p, new Map(), { size: [128, 128], fit: false });
    expect(kept.site.size).toEqual([128, 128]);
  });

  it('keeps a size it is given and builds on floors what does not fit its ground', () => {
    const p = parseGtnhProject(text);
    const { site, report } = buildSiteFromGtnh(p, new Map(), { size: [20, 20], fit: false });
    expect(site.size).toEqual([20, 20]);
    expect(report.floors).toBeGreaterThan(1);
    expect(report.fits).toBe(true);
    expect(site.groups.some((g) => (g.elevation ?? 0) > 0)).toBe(true);
    expect(() => validateSiteState(site)).not.toThrow();
    const b = createSiteBuilder()(site, { pipes: true, cables: true });
    expect(b.warnings.filter((w) => w.type === 'overlap' || w.type === 'outside')).toEqual([]);
    const connected = b.nets.reduce((s, n) => s + (n.route?.connected ?? 0), 0);
    const total = b.nets.reduce((s, n) => s + (n.route?.total ?? 0), 0);
    expect(connected / total).toBeGreaterThan(0.9);
  });

  it(
    'arranges a big template inside the size it already has, on floors, without growing it',
    { timeout: 60_000 },
    () => {
      const p = parseGtnhProject(text);
      for (const n of p.nodes) n.machineCount *= 12;
      const builder = createSiteBuilder();
      // Imported at the size its chain wants, then squeezed into a smaller plot, as the Arrange button does.
      const { site: big, report } = buildSiteFromGtnh(p, new Map(), {}, builder);
      expect(report.floors).toBe(1);
      const small = { ...big, size: [24, 24] as [number, number] };
      const r = arrangeOnFloors(small, builder);
      expect(r.site.size).toEqual([24, 24]);
      expect(r.arranged.fits).toBe(true);
      expect(r.arranged.floors).toBeGreaterThan(1);
      const b = builder(r.site, { pipes: true, cables: true });
      expect(b.warnings.filter((w) => w.type === 'overlap' || w.type === 'outside')).toEqual([]);
      // A plot that already holds it stays flat.
      const roomy = arrangeOnFloors({ ...big, size: [128, 128] }, builder);
      expect(roomy.arranged.floors).toBe(1);
      expect(roomy.site.groups.every((g) => g.elevation === undefined)).toBe(true);
    },
  );

  it('sizes to the chain by default and then needs no floors', () => {
    const { site, report } = buildSiteFromGtnh(parseGtnhProject(text));
    expect(report.floors).toBe(1);
    expect(site.groups.every((g) => g.elevation === undefined)).toBe(true);
  });

  it('stacks the machines of a group that is bigger than the ground itself', () => {
    const p = parseGtnhProject(text);
    for (const n of p.nodes) n.machineCount *= 12;
    const { site, report } = buildSiteFromGtnh(p, new Map(), { size: [24, 24], fit: false });
    expect(site.size).toEqual([24, 24]);
    expect(site.groups.some((g) => (g.limits.y ?? 1) > 1)).toBe(true);
    expect(report.floors).toBeGreaterThan(1);
  });

  it('never stacks a group whose limits are locked', () => {
    const p = parseGtnhProject(text);
    for (const n of p.nodes) n.machineCount *= 12;
    const builder = createSiteBuilder();
    const { site: big } = buildSiteFromGtnh(p, new Map(), {}, builder);
    const plain = arrangeOnFloors({ ...big, size: [24, 24] }, builder).site;
    const stacked = plain.groups.filter(
      (g) => JSON.stringify(g.limits) !== JSON.stringify(big.groups.find((x) => x.id === g.id)!.limits),
    );
    expect(stacked.length).toBeGreaterThan(0);
    const keep = new Set(stacked.map((g) => g.id));
    const pinned = {
      ...big,
      size: [24, 24] as [number, number],
      groups: big.groups.map((g) => (keep.has(g.id) ? { ...g, limitsLocked: true } : g)),
    };
    const r = arrangeOnFloors(pinned, builder);
    for (const g of r.site.groups.filter((x) => keep.has(x.id)))
      expect(g.limits).toEqual(big.groups.find((x) => x.id === g.id)!.limits);
  });

  it('stacks groups of several machines when that saves ground', () => {
    const p = parseGtnhProject(text);
    for (const n of p.nodes) n.machineCount *= 6;
    const { site } = buildSiteFromGtnh(p);
    const b = createSiteBuilder()(site, { pipes: false, cables: false });
    const stacked = site.groups.filter((g) => (g.limits.y ?? 1) > 1);
    expect(stacked.length).toBeGreaterThan(0);
    for (const g of stacked) {
      const pg = b.groups.find((x) => x.group.id === g.id)!;
      expect(new Set(pg.units.map((u) => u.origin[1])).size).toBe(g.limits.y);
      expect(pg.build!.size[1]).toBeLessThanOrEqual(24);
    }
    expect(site.groups.find((g) => g.multiblockId === 'single-block')!.limits.y).toBe(1);
    expect(
      b.warnings.filter((w) => ['overlap', 'outside', 'error', 'fewer', 'unplaced'].includes(w.type)),
    ).toEqual([]);
  });

  it('counts a node whose multiblock is not in the catalog as skipped, without a group', () => {
    const p = parseGtnhProject(text);
    const base = buildSiteFromGtnh(p);
    const { site, report } = buildSiteFromGtnh(
      p,
      new Map([['n5', { type: 'multiblock', id: 'no-such-multiblock' }]]),
    );
    expect(report.skipped).toBe(base.report.skipped + 1);
    expect(site.groups).toHaveLength(base.site.groups.length - 1);
    expect(site.groups.map((g) => g.multiblockId)).not.toContain('no-such-multiblock');
    expect(site.groups.map((g) => g.multiblockId)).not.toContain('industrial-centrifuge');
    // Its links end at ports instead, and no link points at a group that is not there.
    const groups = new Set(site.groups.map((g) => g.id));
    const ports = new Set(site.ports.map((x) => x.id));
    for (const l of site.links)
      for (const e of [l.from, l.to])
        expect('group' in e ? groups.has(e.group) : ports.has(e.port)).toBe(true);
    expect(site.ports.length).toBeGreaterThanOrEqual(base.site.ports.length);
  });

  it('follows overrides and grows a small site', () => {
    const p = parseGtnhProject(text);
    const { site, report } = buildSiteFromGtnh(
      p,
      new Map([
        ['n4', { type: 'skip' }],
        ['n5', { type: 'single' }],
      ]),
      { size: [12, 12] },
    );
    expect(site.groups.map((g) => g.multiblockId)).not.toContain('industrial-centrifuge');
    expect(report.skipped).toBe(3); // n4 by choice, n6 (Thaumcraft) and n7 (disabled)
    expect(site.size[0]).toBeGreaterThan(12);
    // With the electrolyzer skipped, magnesium enters and magnesium chloride leaves through ports.
    const names = site.ports.map((x) => site.resources[x.resource].name);
    expect(names).toContain('Magnesium Dust');
    expect(names).toContain('Magnesiumchloride Dust');
  });

  it('keeps GTNH Planner icon paths and drops anything else', () => {
    const p = parseGtnhProject(text);
    const { site } = buildSiteFromGtnh(p);
    expect(site.resources['fluid:chlorine'].icon).toMatch(/^\/datasets\/gtnh\/.+\/chlorine-[0-9a-f]+\.png$/);
    expect(site.resources['power:eu'].icon).toBeUndefined();
    const hostile = JSON.parse(text);
    hostile.recipes[1].inputs[0].iconPath = 'https://evil.example/pixel.png';
    const q = parseGtnhProject(JSON.stringify(hostile));
    expect(q.recipes.get('gt:chem:ticl4')!.inputs[0].iconPath).toBeUndefined();
  });

  it('packs a large group into a block instead of a strip', () => {
    const def = getSiteDef('solid-oxide-fuel-cell-mk-i')!;
    const limits = squareLimits(def, 107);
    expect(limits.x).not.toBeNull();
    const b = createSiteBuilder()(
      {
        v: 1,
        kind: 'site',
        size: [128, 128],
        corridor: 2,
        groups: [
          {
            id: 'g',
            multiblockId: def.id,
            count: 107,
            limits,
            enabledHatches: [],
            origin: [0, 0],
            rotation: 0,
          },
        ],
        links: [],
        ports: [],
        resources: {},
        colors: {},
      },
      { pipes: false, cables: false },
    );
    const size = b.groups[0].build!.size;
    expect(b.groups[0].units).toHaveLength(107);
    expect(Math.max(size[0], size[2])).toBeLessThan(64);
    // Small groups are packed as usual.
    expect(squareLimits(def, 4)).toEqual({ x: null, y: 1, z: null });
  });

  it('skips repeated node ids', () => {
    const data = JSON.parse(text);
    data.nodes.push({ ...data.nodes[1] });
    const p = parseGtnhProject(JSON.stringify(data));
    expect(p.nodes).toHaveLength(9);
    expect(p.skipped).toBe(2);
  });

  describe('out-of-range values', () => {
    const edgeRate = (data: any, id: string) => data.edges.find((e: { id: string }) => e.id === id);
    const build = (data: unknown) => {
      const p = parseGtnhProject(JSON.stringify(data));
      const built = buildSiteFromGtnh(p);
      expect(() => validateSiteState(built.site)).not.toThrow();
      return { p, ...built };
    };

    it('drops rates that are negative, huge or not numbers, and counts them', () => {
      const data = JSON.parse(text);
      edgeRate(data, 'e2').ratePerSecond = -1;
      edgeRate(data, 'e3').ratePerSecond = 1e13;
      edgeRate(data, 'e1').ratePerSecond = 'fast';
      const { p, site, report } = build(data);
      expect(p.adjusted).toBe(3);
      expect(p.edges.find((e) => e.id === 'e2')!.ratePerSecond).toBeUndefined();
      expect(p.edges.find((e) => e.id === 'e3')!.ratePerSecond).toBeUndefined();
      expect(report.adjusted).toBe(3);
      // The links still exist, without a rate.
      expect(site.links.find((l) => l.resource === 'fluid:titaniumtetrachloride')!.rate).toBeUndefined();
    });

    it('clamps machine counts and counts them', () => {
      const data = JSON.parse(text);
      data.nodes[1].machineCount = 1e7;
      data.nodes[2].machineCount = -3;
      // Parse only: a million machines would take the packer minutes.
      const p = parseGtnhProject(JSON.stringify(data));
      expect(p.nodes[1].machineCount).toBe(1e6);
      expect(p.nodes[2].machineCount).toBe(0);
      expect(p.adjusted).toBe(2);
    });

    it('replaces control characters in names and ids', () => {
      const data = JSON.parse(text);
      data.recipes[1].name = 'Tab\there';
      data.nodes[0].id = 'n\n0';
      data.edges[0].source = 'n\n0';
      data.storages[0].displayName = 'A\nB';
      const rid = data.recipes[2].inputs[0].id;
      data.recipes[2].inputs[0].id = `${rid}\u0000`;
      const { p, site, report } = build(data);
      expect(p.nodes[0].id).toBe('n 0');
      expect(p.edges[0].source).toBe('n 0');
      expect(p.recipes.get(data.recipes[1].id)!.name).toBe('Tab here');
      expect(p.storages[0].displayName).toBe('A B');
      expect(p.adjusted).toBe(0);
      expect(report.adjusted).toBe(0);
      expect(Object.keys(site.resources).some((k) => /[\u0000-\u001f]/.test(k))).toBe(false);
    });

    it('caps summed link rates at the codec limit', () => {
      const data = JSON.parse(text);
      const e2 = edgeRate(data, 'e2');
      e2.ratePerSecond = 7e11;
      data.edges.push({ ...e2, id: 'e2b' });
      const { site, report } = build(data);
      expect(site.links.find((l) => l.resource === 'fluid:titaniumtetrachloride')!.rate).toBe(MAX_RATE);
      expect(report.adjusted).toBe(1);
    });

    it('reports skipped, adjusted and truncated exactly for one crafted file', () => {
      const data = JSON.parse(text);
      data.nodes.push({ id: 'bad' });
      edgeRate(data, 'e2').ratePerSecond = -5;
      data.nodes[0].machineCount = 1e7; // a port node: never packed
      const p = parseGtnhProject(JSON.stringify(data));
      expect(p.skipped).toBe(2);
      expect(p.adjusted).toBe(2);
      const { report } = buildSiteFromGtnh(p);
      // The report counts nodes: n6 and n7 of the fixture, not the malformed entries.
      expect(report).toMatchObject({ skipped: 2, adjusted: 2, truncated: false });
    });

    it('turns a failed validation into a readable import error', () => {
      const p = parseGtnhProject(text);
      expect(() => buildSiteFromGtnh(p, new Map(), { size: [1, 1] })).toThrow(ImportError);
      expect(() => buildSiteFromGtnh(p, new Map(), { size: [1, 1] })).toThrow(
        /^Could not build a valid template: /,
      );
    });
  });

  it('makes stable fallback colours', () => {
    expect(fallbackColor('item:x')).toMatch(/^#[0-9a-f]{6}$/);
    expect(fallbackColor('item:x')).toBe(fallbackColor('item:x'));
    expect(fallbackColor('item:x')).not.toBe(fallbackColor('item:y'));
  });
});

describe('machine tables', () => {
  it('do not answer with members inherited from Object.prototype', () => {
    for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(multiblockForName(k), k).toBeUndefined();
      expect(multiblockForMachineType(k), k).toBeUndefined();
    }
  });

  it('point only at multiblocks that exist', () => {
    expect(Object.keys(MULTIBLOCK_ALIASES).length).toBeGreaterThan(0);
    expect(Object.keys(GT_MACHINE_TYPES).length).toBeGreaterThan(0);
    for (const [k, id] of Object.entries(MULTIBLOCK_ALIASES))
      expect(getSiteDef(id), `alias ${k}`).toBeDefined();
    for (const [k, id] of Object.entries(GT_MACHINE_TYPES)) expect(getSiteDef(id), `type ${k}`).toBeDefined();
  });
});
