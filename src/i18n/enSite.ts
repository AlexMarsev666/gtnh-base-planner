import type { SiteNote, SiteWarning } from '../model/site/buildTypes';
import type { ResourceKind } from '../model/site/types';
import { HATCH_KIND_NAMES, WALLSHARE_NAMES, WALLSHARE_REASONS } from './enNames';

export const site = {
  lock: 'Group protection',
  free: 'Unlocked',
  layout: 'Lock placement',
  built: 'Already built',
  tiersReset: 'The new layout reset hatch tiers. Review the tiers or undo the change.',
  lockHint: 'Unlock on the Placement tab before changing protected settings.',
  fullBuild: 'Enable pipes and cables and wait for routing to finish.',
  lockFailed: 'Could not save this protected build. Check the template size and machine settings.',
  tooLargeForLink: 'This template is too large for a link. Download the JSON file instead.',
  panel: 'Inspector',
  outline: 'Groups and links',
  tabs: {
    group: 'Group sections',
    machine: 'Machine',
    packing: 'Packing',
    placement: 'Placement',
    template: 'Template settings',
    layout: 'Layout',
    routing: 'Routing',
  },
  name: 'Name',
  unnamed: 'Template',
  size: 'Size',
  width: 'Width (X)',
  depth: 'Depth (Z)',
  corridor: 'Corridor',
  sizeHint: (min: number, max: number) =>
    `Blocks, ${min} to ${max}. The template grows when a group is moved past an edge. Corridor: free blocks between groups.`,
  arrange: 'Arrange',
  arranged: 'Arranged along the flow.',
  arrangeRejected: 'The new layout would add machine problems. The template is unchanged.',
  neatSummary: (surface: number, bends: number, unconnected: number) =>
    `Neat routing · ${surface} surface blocks · ${bends} bends · ${unconnected} unconnected terminals`,
  arranging: 'Arranging…',
  optimizingPhase: 'Optimizing…',
  arrangeCancel: 'Cancel',
  arrangeStopped: 'Stopped; the template is unchanged.',
  neat: 'Neat',
  neatHint:
    'Arranges the template and routes neatly, mostly underground (neat routing, at least one layer deep). One undo step takes both back.',
  arrangeCancelled: (optimize: boolean) =>
    `Template edited: ${optimize ? 'optimizing' : 'arranging'} stopped.`,
  arrangeFailed: (msg: string) => `Arranging failed: ${msg}`,
  optimize: 'Optimize',
  optimizeHint:
    'Arrange, then search for a tighter layout with shorter pipes (simulated annealing) and keep it if the router agrees.',
  optimized: (from: number, to: number, reshaped: number) =>
    `Optimized: ${from} → ${to} pipe and cable blocks, tested with the router.` +
    (reshaped > 0 ? ` ${reshaped} ${reshaped === 1 ? 'group' : 'groups'} packed another way.` : ''),
  optimizedSame: 'Nothing found that beats the current layout; nothing changed.',
  optimizeTruncated: '(stopped at the time limit)',
  arrangedFloors: (n: number) => `Arranged along the flow, on ${n} floors.`,
  building: 'Laying out and routing…',
  needs: (w: number, d: number) => `Does not fit: needs ${w} × ${d}.`,
  importOpen: 'Import from GTNH Planner',
  /** The same action where the top bar has little room. */
  importShort: 'Import',
  groups: 'Groups',
  noGroups: 'No groups yet. Add one, or import a chain from GTNH Planner.',
  addGroup: 'Add multiblock',
  addSingle: 'Add single-block machine',
  addPlaceholder: 'Add placeholder',
  replace: 'Replace…',
  replaceWith: 'Replace with',
  replaceCatalog: 'Multiblock…',
  count: 'Count',
  x: 'X',
  z: 'Z',
  elevation: 'Height',
  rotate: 'Rotate',
  remove: 'Remove',
  removeGroup: 'Remove group',
  removed: (name: string) => `Removed ${name}.`,
  duplicate: 'Duplicate',
  duplicated: 'Duplicated.',
  frame: 'Frame',
  deselect: 'Deselect',
  label: 'Label',
  machine: 'Machine',
  packing: 'Packing',
  placement: 'Placement',
  grid: (x: number, y: number, z: number) => `${x} × ${y} × ${z}`,
  footprint: (w: number, d: number) => `${w} × ${d} blocks`,
  maxX: 'Max X',
  maxZ: 'Max Z',
  packingHint: 'Multiblocks along each axis. Empty = unlimited.',
  lockLimits: 'Keep these limits',
  lockLimitsHint:
    'Arrange and Optimize never change the limits of a group that is kept. Editing the limits keeps them.',
  hatches: 'Extra hatches',
  turn: 'Turn',
  turnLeft: 'Turn counter-clockwise',
  turnRight: 'Turn clockwise',
  rotation: (quarters: number) => `${quarters * 90}°`,
  nudge: 'Move the group',
  nudgeStep: (axis: string, sign: number) => `${sign > 0 ? '+' : '−'}${axis}`,
  nudgeDir: { up: 'Away', down: 'Toward', left: 'Left', right: 'Right' },
  nudgeRaise: 'Raise',
  nudgeLower: 'Lower',
  nudgeTurn: 'Turn',
  raise: 'Raise one block (PageUp)',
  lower: 'Lower one block (PageDown)',
  placementHint:
    'Drag the selected group in the view, or use the buttons or arrow keys: they move it as seen on screen. PageUp and PageDown raise and lower it. X and Z are its corner in blocks.',
  undo: 'Undo',
  redo: 'Redo',
  undoLabel: 'Undo (Ctrl+Z)',
  redoLabel: 'Redo (Ctrl+Y)',
  undone: 'Undone.',
  redone: 'Redone.',
  nothingToUndo: 'Nothing to undo.',
  nothingToRedo: 'Nothing to redo.',
  addLinkOpen: '+ Link',
  addLinkClose: 'Cancel',
  addMenu: '+ Add',
  addMenuLabel: 'Add to the template',
  groupsCount: (n: number) => `Groups · ${n}`,
  linksCount: (n: number) => `Links · ${n}`,
  groupErrors: (n: number) => `${n} ${n === 1 ? 'problem' : 'problems'}`,
  linkInspector: 'Link',
  newLink: 'New link',
  removeLink: 'Remove link',
  linkColor: 'Colour',
  portInspector: 'Port',
  portDirection: 'Direction',
  portVoid: 'Void',
  portVoidHint: 'Destroys what arrives instead of piping it away.',
  portAuto: 'Auto',
  portAutoPlace: 'Auto place',
  portPlacementHint:
    'Drag the port, nudge it with the arrow keys, or set its X and Z. Auto place puts it back on the edge nearest the groups it serves.',
  removePort: 'Remove port',
  removedPort: (name: string) => `Removed ${name} port.`,
  netInspector: 'Net',
  netOff: 'Routing is off for this kind of net.',
  netStats: (blocks: number, connected: number, total: number) =>
    `${blocks} blocks, ${connected}/${total} connected.`,
  netIsolate: 'Highlight only this',
  netIsolateHint: 'Fade every other pipe and cable.',
  pipesWait: 'Pipes follow when you pause',
  cableType: (name: string, blocks: number) => `${name}: ${blocks} blocks`,
  hint: {
    title: 'Move the group',
    titlePort: 'Move the port',
    drag: 'Move (drag the group)',
    dragPort: 'Move (drag the port)',
    lift: 'Raise / lower 1 block',
    autoPort: 'Auto place',
    move: 'Move 1 block',
    fast: 'Move 5 blocks',
    rotate: 'Turn (Shift: back)',
    frame: 'Frame it',
    undo: 'Undo / redo',
    remove: 'Remove',
    deselect: 'Deselect',
    camera: 'Arrows follow the camera: ↑ always moves away from you.',
    open: 'All shortcuts',
    strip: 'Drag to move',
    stripNudge: 'nudge',
    stripTurn: 'turn',
    stripAuto: 'auto place',
  },
  empty: {
    title: 'Start a template',
    lead: 'Place multiblocks as groups, link them by resources, and the planner routes pipes and cables between them.',
    add: 'Add a multiblock',
    addNote: 'Pick from the catalog',
    current: (name: string, count: number) => `Add ${name} × ${count}`,
    currentNote: 'The machine open in the Machine view',
    import: 'Import from GTNH Planner',
    importNote: 'Turn a production chain into linked groups',
    also: 'Also:',
    single: 'single-block machine',
    placeholder: 'placeholder',
    openJson: 'open JSON',
  },
  needed: (n: number) => `${n} needed`,
  links: 'Links',
  noLinks: 'No links yet.',
  addLink: 'Add link',
  from: 'From',
  to: 'To',
  resource: 'Resource',
  newResource: 'New…',
  resourceName: 'Resource name',
  kind: 'Kind',
  rate: 'Rate / s',
  inputPort: 'Template input',
  outputPort: 'Template output',
  kinds: { item: 'Item', fluid: 'Fluid', power: 'Power' } satisfies Record<ResourceKind, string>,
  problems: 'Problems',
  notes: 'Notes',
  routing: 'Routing',
  routingStyle: 'Style',
  routingStyles: { classic: 'Classic', neat: 'Neat' },
  routingDepth: 'Depth',
  routingDepthHint:
    'The most layers under the ground that pipes and cables may use. 0 keeps them on the ground.',
  routingDepthUsed: (asked: number, used: number) =>
    `Depth ${used} is in use: the template is too big to route ${asked} layers under the ground.`,
  routingLegacy: (depth: number) =>
    `This template has no routing of its own yet: it uses classic routing, ${depth === 0 ? 'on the ground' : `${depth} layer${depth === 1 ? '' : 's'} under the ground`}, following the From below switch of the machine view. Choosing a style or depth here gives it its own routing.`,
  useNeat: 'Use neat routing',
  floor: 'Floor',
  floorNone: 'None',
  floorHint:
    'A layer of blocks the machines stand on, under the ground level. Pipes and cables that go under the ground pass it straight down, leaving a hole; the trench starts below it. With depth 0 nothing goes under the floor.',
  undergroundView: 'X-ray',
  undergroundViewHint: 'See through the ground and the machines to the pipes under them.',
  routeStats: (blocks: number, bends: number, underground: number) =>
    `${blocks} blocks routed, ${underground} under the ground, ${bends} ${bends === 1 ? 'bend' : 'bends'}.`,
  routeStatsLevels: (levels: number[]) =>
    `Under the ground by level: ${levels.map((n, i) => `−${i + 1}: ${n}`).join(', ')}.`,
  routeStatsSurface: (trunk: number, stubs: number) =>
    `On the ground: ${trunk} in trunk lines, ${stubs} in hatch stubs.`,
  tier: 'Tier',
  tierHint: 'Voltage tier of the energy hatches (a transformer: its high side).',
  tierAny: 'Any',
  resources: 'Resources',
  resourcesHint: 'Where the hatch of each resource goes. Auto spreads them over the units and zones.',
  unit: 'Unit',
  zone: 'Zone',
  auto: 'Auto',
  allUnits: 'All units',
  unitN: (n: number) => `Unit ${n}`,
  unitGone: (n: number) => `Unit ${n} (not in the group)`,
  noResources: 'No resources yet. Link this group to another, or to a port.',
  hatchTiers: 'Hatch tiers',
  pickedHatch: 'Selected hatch',
  hatchDetails: 'Details',
  hatchServes: (units: readonly number[]) =>
    units.length === 0
      ? 'Serves no unit of the group.'
      : `Serves ${units.length > 1 ? 'units' : 'unit'} ${units.join(', ')}.`,
  hatchZone: (name: string, text?: string) => `Zone ${name}${text ? `: ${text}` : ''}`,
  hatchTierShared: 'shared',
  hatchTierName: (kind: string, resource: string | undefined, unit: number | 'shared') =>
    `${kind}${resource ? ` ${resource}` : ''}${unit === 'shared' ? '' : ` · unit ${unit + 1}`}`,
  machineType: 'Machine type',
  machineTypeAny: 'Plain machine',
  machineSearch: 'Search machine types',
  machineNone: 'No machine type matches.',
  portBlockDefault: 'Default port block',
  transformer: 'Transformer',
  step: 'Direction',
  stepDown: 'Step down',
  stepUp: 'Step up',
  amps: 'Amperage',
  ampsOption: (amps: number) => `${amps} A`,
  transformerReset: 'Transformer settings were reset.',
  ampsInvalid: (tier: string, amps: number) =>
    `GT has no ${amps} A transformer at ${tier}. Pick another amperage or tier.`,
  staleAssign: (n: number) =>
    `${n} ${n === 1 ? 'choice' : 'choices'} for resources this group no longer takes or gives.`,
  staleAssignClear: 'Clear',
  flow: 'Flow',
  animationHint: 'Moving flow arrows on pipes and cables',
  icons: 'Icons',
  iconsHint: 'Item and fluid icons from gtnhplanner.com',
  arrangeNoGroups: 'Add a group first',
  opened: 'Template opened.',
  reset: 'Reset template',
  resetDone: 'Template reset.',
  addToSite: 'Add to template',
  addedToSite: 'Added to the template.',
  sharedPrompt: 'Open shared template? It replaces your current one.',
  groupCount: (n: number) => `${n} ${n === 1 ? 'group' : 'groups'}`,
  sharedWalls: (n: number) => `${n} ${n === 1 ? 'block' : 'blocks'} saved by shared walls`,
  connected: (c: number, total: number) => `${c}/${total} connected`,
  ports: 'Ports',
  portIn: 'In',
  portOut: 'Out',
  rateText: (rate: number, kind: ResourceKind) =>
    `${rate >= 100 ? Math.round(rate) : Math.round(rate * 100) / 100} ${kind === 'fluid' ? 'L/s' : kind === 'power' ? 'EU/t' : '/s'}`,
  netInfo: (name: string, blocks: number, connected: number, total: number) =>
    `${name}: ${blocks} blocks, ${connected}/${total} connected`,
  groupInfo: (name: string, units: number, source?: string) =>
    `${name} ×${units}${source ? ` (${source})` : ''}`,
  warning: (w: SiteWarning, name: (groupId: string) => string, res: (key: string) => string): string => {
    switch (w.type) {
      case 'error':
        return `${name(w.group)}: ${w.message}`;
      case 'overlap':
        return `${name(w.groups[0])} overlaps ${name(w.groups[1])}.`;
      case 'outside':
        return `${name(w.group)} is outside the template.`;
      case 'fewer':
        return `${name(w.group)}: placed ${w.placed} of ${w.requested}.`;
      case 'unplaced':
        return `${name(w.group)}: ${w.count} ${w.count === 1 ? 'hatch' : 'hatches'} could not be placed.`;
      case 'unsupported':
        return `${name(w.group)} cannot take ${res(w.resource)}.`;
      case 'missing':
        return `${name(w.group)}: no hatch for ${res(w.resource)} on ${w.units} ${w.units === 1 ? 'unit' : 'units'}.`;
      case 'unrouted':
        return (
          `${res(w.resource)}: ${w.connected} of ${w.total} connected.` +
          (w.reason
            ? ' ' +
              {
                grid: 'Routing grid too large. Try a smaller site or a lower elevation.',
                nets: 'Too many networks for the router.',
                budget: 'Search budget reached. Some connections were not checked.',
                blocked: 'No open face at a connection. Leave space beside the hatch.',
                path: 'No path found. Check corridors or allow deeper trenches.',
              }[w.reason]
            : '')
        );
      case 'noport':
        return `No room on the edge for port ${w.port}.`;
      case 'powerTier':
        return `${name(w.group)}: ${res(w.resource)} carries ${w.expected}, but this machine takes only ${w.got}.`;
      case 'transformerInvalid':
        return `${name(w.group)}: GT has no ${w.amps} A transformer at ${w.tier}.`;
      case 'powerUnknownTier':
        return `${res(w.resource)}: its voltage is not known, so the transformers on it are not checked.`;
      case 'assignInactive':
        return `${name(w.group)}: ${res(w.resource)} is set to unit ${w.unit + 1}, but the group has no such unit.`;
      case 'zoneKind':
        return `${name(w.group)}: zone ${w.zone} has no place for ${HATCH_KIND_NAMES[w.kind].toLowerCase()} hatches, so ${res(w.resource)} is placed without it.`;
      case 'capacity':
        return `${name(w.group)}: hatches don't fit, ${w.needed} wanted and ${w.fits} fit. Remove ${w.remove}.${w.mandatory ? ' Even the required hatches do not all fit.' : ''}${w.units > 1 ? ` (${w.units} units)` : ''}`;
      case 'hatch': {
        const what = HATCH_KIND_NAMES[w.kind].toLowerCase();
        const where = w.units === 1 ? '1 unit' : `${w.units} units`;
        const for_ = w.resources.length ? ` for ${w.resources.map(res).join(', ')}` : '';
        const region = w.region ? ` in ${w.region}` : '';
        return w.reason === 'required'
          ? `${name(w.group)}: a required ${what} hatch${region} is missing on ${where}.`
          : w.reason === 'max'
            ? `${name(w.group)}: the ${what} hatches are at their maximum; one more${for_} found no room on ${where}.`
            : w.reason === 'unsupported'
              ? `${name(w.group)} cannot take a ${what} hatch${for_}.`
              : w.reason === 'casings'
                ? `${name(w.group)}: a ${what} hatch${for_} would leave too few casings on ${where}.`
                : `${name(w.group)}: no place for a ${what} hatch${for_}${region} on ${where}.`;
      }
    }
  },
  note: (n: SiteNote, name: (groupId: string) => string, res: (key: string) => string): string => {
    switch (n.type) {
      case 'distributed':
        return `${name(n.group)}: ${n.resources.map(res).join(', ')} spread over the units, as a full set did not fit on every unit.`;
      case 'split':
        return `${name(n.group)}: ${res(n.resource)} could not share one hatch and got ${n.hatches}.`;
      case 'wallshare':
        return `${name(n.group)}: ${WALLSHARE_NAMES[n.wanted]} is not possible (${WALLSHARE_REASONS[n.reason]}); used ${WALLSHARE_NAMES[n.used].toLowerCase()}.`;
    }
  },
  problemCount: (n: number) => `${n} ${n === 1 ? 'problem' : 'problems'}`,
};

export const importer = {
  title: 'Import from GTNH Planner',
  hint: 'On the GTNH Planner board, use Export JSON. Open the file here or paste its text. Nothing is sent anywhere: the file is read in this browser.',
  paste: 'Paste JSON here',
  openFile: 'Open file',
  read: 'Read',
  build: 'Build template',
  building: 'Building…',
  cancel: 'Cancel',
  node: 'Recipe',
  machine: 'Machine',
  count: 'Count',
  placeAs: 'Place as',
  single: 'Single-block machine',
  placeholder: 'Placeholder',
  port: 'Template port (not placed)',
  skip: 'Skip',
  fit: 'Size the template to the chain',
  optimizeAfter: 'Optimize the layout after import',
  optimizeAfterHint:
    'Once the template is shown, searches a few seconds for a layout with shorter pipes. Undo brings the plain layout back.',
  fixedHint:
    'Keeps this size. What does not fit on the ground is built on floors above it, and big groups stack their machines up.',
  replaces: 'Replaces the current template.',
  skippedEntries: (n: number) => `${n} malformed ${n === 1 ? 'entry was' : 'entries were'} skipped.`,
  adjustedValues: (n: number) =>
    `${n} ${n === 1 ? 'value was' : 'values were'} out of range and ${n === 1 ? 'was' : 'were'} adjusted.`,
  done: (groups: number, ports: number, links: number) =>
    `Imported ${groups} groups, ${ports} ports and ${links} links.`,
  aspects: (n: number) => `${n} Thaumcraft ${n === 1 ? 'flow was' : 'flows were'} left out.`,
  placeholders: (names: string[]) => `Placeholders (not in the catalog yet): ${names.join(', ')}.`,
  truncated: 'The chain is larger than a template can hold; the rest was left out.',
  newerSchema: (v: number) =>
    `This file comes from a newer GTNH Planner (format ${v}). Check the result: new fields are not read.`,
  sized: (w: number, d: number) => `Template: ${w} × ${d}.`,
  floors: (n: number) => `Built on ${n} floors.`,
};
