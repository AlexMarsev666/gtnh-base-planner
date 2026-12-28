import type { HatchKind } from '../model/multiblock/types';
import type { IoClass, SortMode } from '../model/bom';
import type { WallshareFallback } from '../model/layout/types';
import type { WallshareMode } from '../model/plan/types';
import type { Dir } from '../model/core/types';
import type { ValidityProblem } from '../model/validity';

import { HATCH_KIND_NAMES, WALLSHARE_NAMES, WALLSHARE_REASONS } from './enNames';
import { site, importer } from './enSite';

const FACE_NAMES: Record<Dir, string> = {
  up: 'top',
  down: 'bottom',
  north: 'north',
  south: 'south',
  east: 'east',
  west: 'west',
};

/** All user-visible strings (UNIT 8 owns this file). Use `t.key` in components; never build HTML strings. */
export const t = {
  appName: 'GTNH Base Planner',
  tagline: 'Multiblocks sharing walls, hatches and pipes.',
  repo: 'Source on GitHub',
  repoUrl: 'https://github.com/ryazhenkofc/gtnh-base-planner',

  // Top bar
  countLabel: 'Number of multiblocks',
  countShort: 'Units',
  sceneToolbar: 'Scene tools',
  minus: '−',
  plus: '+',
  settings: 'Settings',
  close: 'Close',
  separator: '·',
  slash: '/',

  // Picker
  pickerTitle: 'Multiblocks',
  search: 'Search',
  noMatches: 'Nothing matches.',
  wallshareTag: 'Wall-share',
  /** Picker tag of catalog entries generated from the game (tools/game-dump) rather than checked by hand. */
  generatedTag: 'From game',
  generatedHint:
    'Built by the game itself (the hologram projector of GregTech 5.09.54.277) and not checked by hand: hatch counts follow the controller tooltip and structure check; check it in game.',

  // Settings drawer
  limits: 'Limits',
  limitsHint: 'Max multiblocks along each axis. Empty = unlimited.',
  limitX: 'X',
  limitY: 'Layers',
  limitZ: 'Z',
  unlimited: '—',
  size: 'Size',
  height: 'Height',
  length: 'Length',
  sizeHint: (min: number, max: number) => `Blocks, ${min} to ${max}.`,
  clamped: (label: string, min: number, max: number) =>
    `${label} is ${min} to ${max}; kept inside that range.`,
  stepUp: (label: string) => `More (${label})`,
  stepDown: (label: string) => `Less (${label})`,
  hatches: 'Hatches',
  hatchColor: (name: string) => `${name} colour`,
  resetColors: 'Reset colours',
  machine: 'Machine',
  tier: 'Tier',
  tierHint: 'Voltage tier of the energy and dynamo hatches.',
  anyTier: 'Any',
  defaultTier: 'Default',
  coil: 'Heating coil',
  coilHint: 'Tier of the heating coil. Any tier forms the machine as long as all its coils are the same.',
  coilDrawn: (name: string) => `${name} (drawn)`,
  mirror: 'Mirror',
  mirrorHint: 'Build every machine mirrored left to right.',
  mirrorForbidden: "GT doesn't let this machine be mirrored.",
  orientation: { 1: 'Mirrored', 2: 'Upside down', 3: 'Mirrored vertically' },
  flippedUnits: (n: number) => `${n} ${n === 1 ? 'unit' : 'units'} flipped or mirrored`,
  shareMaintenance: 'Share maintenance',
  shareMaintenanceHint:
    'One maintenance hatch in a shared wall serves both machines. A manual repair then fixes only one of them at a time; an auto-maintenance hatch avoids that.',
  shareEnergy: 'Share energy hatches',
  shareEnergyHint:
    'One energy hatch in a shared wall serves two machines (2 A, 1 A each), so their recipes must stay within 1 A.',
  quadFluid: 'Quadruple input hatches',
  quadFluidHint: 'Off: one regular input hatch per fluid.',
  wallshare: 'Shared walls',
  wallshareHint: 'How machines may touch. A preference: if it cannot be met, another layout is used.',
  wallshareModes: WALLSHARE_NAMES,
  wallshareFallback: (wanted: WallshareMode, used: WallshareMode, reason: WallshareFallback['reason']) =>
    `${WALLSHARE_NAMES[wanted]} is not possible here (${WALLSHARE_REASONS[reason]}): used ${WALLSHARE_NAMES[used]}.`,
  hatchTiers: 'Hatch tiers',
  hatchTiersShow: (n: number) => `Set tiers of ${n} ${n === 1 ? 'hatch' : 'hatches'}`,
  hatchSelected: (kind: string) => (kind ? `Hatch selected: ${kind}` : 'Hatch selected'),
  hatchSetTier: 'Set tier',
  hatchTiersHide: 'Hide hatch tiers',
  hatchTiersSelected: 'Only hatches of the selected machines.',
  hatchTierName: (kind: string, n: number) => `${kind} ${n}`,
  hatchTiersReset: 'Hatch tiers were reset because the layout changed.',
  hatchTiersUnmatched: (n: number) => `${n} hatch ${n === 1 ? "tier doesn't" : "tiers don't"} match a hatch.`,
  hatchTiersEmpty: 'No hatches to set.',
  notAllowed: '(not allowed)',
  resetHatchTiers: 'Reset hatch tiers',
  pipes: 'Pipes',
  cables: 'Cables',
  xray: 'X-ray',
  shareMenu: 'Share',
  shareMenuLabel: 'Share and files',
  shareLink: 'Copy share link',
  linkCopied: 'Link copied.',
  linkCopiedLong:
    'Link copied. It is long: some chat apps cut such links, so send the JSON file if it fails.',
  linkFallback: 'Copy this link:',
  linkFailed: 'Could not create a link.',
  planTooLargeForLink: 'This plan is too large for a link. Download the JSON file instead.',
  downloadJson: 'Download JSON',
  uploadJson: 'Open JSON…',
  jsonLoaded: 'Plan opened.',
  jsonFailed: (msg: string) => `Could not open file: ${msg}`,
  jsonSaveFailed: 'Could not save file.',
  reset: 'Reset plan',
  resetConfirm: 'Confirm reset',
  resetDone: 'Plan reset.',
  manualNote: 'Manual layout. Changing the count or limits re-packs.',

  below: 'From below',
  belowHint:
    'Hatches may face down from the lowest layer and pipes may run in a trench one block under the build.',

  // Stats line
  units: (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`,
  blocks: (n: number) => `${n} blocks`,
  sharedWalls: (n: number) => `${n} shared ${n === 1 ? 'wall' : 'walls'}`,
  hatchCount: (n: number) => `${n} ${n === 1 ? 'hatch' : 'hatches'}`,
  saved: (n: number) => `${n} ${n === 1 ? 'block' : 'blocks'} saved by shared walls`,
  conflicts: (n: number) => `${n} ${n === 1 ? 'conflict' : 'conflicts'}`,
  pipeLength: (n: number) => `${n} pipe blocks`,
  /** Footprint measured along an axis in the 3D view. */
  dimension: (axis: string, n: number) => `${axis}  ${n}`,
  cableLength: (n: number) => `${n} cable blocks`,
  /** `nums` are 1-based positions in the unit list. */
  selectedHow: (nums: number[], how: string) =>
    `${nums.length === 1 ? `Unit ${nums[0]}` : `Units ${nums.join(', ')}`}, ${how.toLowerCase()}`,
  selected: (nums: number[]) => (nums.length === 1 ? `Unit ${nums[0]}` : `Units ${nums.join(', ')}`),

  // Notices
  previewUnavailable: 'Preview unavailable.',
  viewUnavailable: '3D view unavailable.',
  texturesUnavailable: 'Textures could not be loaded; showing flat colours. Reload the page to try again.',
  placedFewer: (placed: number, requested: number, reason?: 'limits' | 'geometry') =>
    `Placed ${placed} of ${requested}${reason === 'limits' ? ': limits too tight' : reason === 'geometry' ? ': no room' : ''}.`,
  spacedOut: (routed: boolean) =>
    routed ? 'Spaced out so every hatch fits and gets connected.' : 'Rearranged so every hatch fits.',
  manyUnits: (n: number) =>
    `${n} units: a build this big can take a few seconds to lay out, pipe and draw, more in DETAILED view.`,
  unplacedHatches: (n: number) => `${n} ${n === 1 ? 'hatch' : 'hatches'} could not be placed.`,
  hatchesDontFit: (needed: number, fits: number, remove: number, units: number, mandatory: boolean) =>
    `Hatches don't fit: ${needed} needed, ${fits} fit. Remove ${remove}.` +
    (mandatory ? ' Even the required hatches do not all fit.' : '') +
    (units > 1 ? ` (${units} units)` : ''),
  unconnectedPipes: (n: number) => `${n} ${n === 1 ? 'hatch is' : 'hatches are'} not connected.`,
  routingTruncated: (n: number) =>
    `${n} ${n === 1 ? 'hatch is' : 'hatches are'} not connected: routing stopped early because this build is very large.`,
  pipesRouting: 'Routing pipes…',
  machineWorkerStopped: 'The background worker stopped; pipes and cables are off until you reload.',
  sharedPrompt: 'Open shared plan? It replaces your current one.',
  sharedOpen: 'Open',
  sharedKeep: 'Keep mine',
  sharedInvalid: 'Shared link could not be read.',
  saveFailed: 'This browser is not saving the plan. Download JSON to keep it.',
  dismiss: 'Dismiss',

  // A stored plan or template that could not be read
  recovery: {
    plan: (reason: string) => `Your saved plan could not be read (${reason}). It has not been changed.`,
    site: (reason: string) => `Your saved template could not be read (${reason}). It has not been changed.`,
    keptCopy: 'A copy is kept in this browser.',
    copyFailed: 'A copy could not be kept (browser storage is full or blocked). Download it now.',
    paused: 'Changes are not saved until you choose.',
    download: 'Download copy',
    retry: 'Try again',
    startNew: 'Start new',
    replaced: (n: number, kept: boolean) =>
      `${n} ${n === 1 ? 'machine no longer exists and is' : 'machines no longer exist and are'} shown as ${
        n === 1 ? 'a placeholder' : 'placeholders'
      }.${kept ? ' Your original is kept.' : ''}`,
  },

  // Mode switch
  modeMachine: 'Machine',
  modeSite: 'Template',
  modeLabel: 'Planner mode',

  site,
  importer,

  // Required blocks checklist
  bom: {
    toggle: 'Blocks',
    title: 'Required blocks',
    gathered: (done: number, total: number) => `${done} of ${total} gathered`,
    clear: 'Clear ticks',
    sort: (mode: SortMode) =>
      `Sort: ${{ grouped: 'by type', most: 'most first', fewest: 'fewest first' }[mode]}`,
    sortHint: 'Change the order of the list',
    blocks: 'Blocks',
    io: 'IO',
    anyTier: '(any tier)',
    ioOff: 'No pipes or cables shown. Turn on Pipes or Cables to list them.',
    empty: 'Nothing to build yet.',
    search: 'Search blocks',
    noMatches: 'No block matches.',
    tick: (name: string) => `Gathered: ${name}`,
    ioClass: {
      item: 'Item pipes',
      fluid: 'Fluid pipes',
      steam: 'Steam pipes',
      energy: 'Energy cables',
    } satisfies Record<IoClass, string>,
  },

  validity: {
    title: 'Buildability',
    forms: 'Will form',
    wontForm: (n: number) => `Won't form: ${n} ${n === 1 ? 'problem' : 'problems'}`,
    hints: 'Hints',
    unit: (n: number) => `Unit ${n}`,
    /** Per-group badge in the template view. */
    badge: "Won't form",
    badgeHint: 'GT would not form this machine as laid out. See Buildability below.',
    groupProblem: (name: string, n: number) =>
      `${name}: won't form, ${n} ${n === 1 ? 'problem' : 'problems'} (see its Buildability).`,
    glass: 'Glass',
    glassHint: 'Tier of the glass that limits the hatches. GT refuses to form when a hatch is above it.',
    glassDrawn: (tier: string) => `${tier} (drawn)`,
    /** What is wrong, without the unit; `casings` names the casing blocks GT counts. */
    text: (p: ValidityProblem, casings: string): string => {
      const kind = (k: HatchKind) => HATCH_KIND_NAMES[k].toLowerCase();
      switch (p.type) {
        case 'missingEnergy':
          return p.min > 1 ? `${p.have} of ${p.min} energy hatches` : 'no energy hatch';
        case 'missingMaintenance':
          return p.min > 1 ? `${p.have} of ${p.min} maintenance hatches` : 'no maintenance hatch';
        case 'hatchCount':
          return p.min !== undefined
            ? `${p.have} ${kind(p.kind)} ${p.have === 1 ? 'hatch' : 'hatches'}, GT needs ${p.min}`
            : `${p.have} ${kind(p.kind)} hatches, GT allows ${p.max}`;
        case 'requiredAny':
          return `${p.have} of ${p.min} needed hatches (${p.kinds.map(kind).join(' or ')})`;
        case 'casings':
          return `${casings} (${p.have} left after hatches, GT needs at least ${p.min})`;
        case 'forbiddenFace':
          return `${HATCH_KIND_NAMES[p.kind]} hatch faces ${FACE_NAMES[p.face]}, a side GT's auto-placement doesn't use (hint only; the machine still forms)`;
        case 'glassTier':
          return `${kind(p.kind)} hatch ${p.hatchTier} is above the glass (${p.glassTier})`;
        case 'orientation':
          return p.variant === 1
            ? "GT doesn't allow this machine mirrored"
            : p.variant === 2
              ? "GT doesn't allow this machine upside down"
              : "GT doesn't allow this machine flipped vertically";
        case 'sharedMaintenance':
          return 'shared maintenance hatch: a manual repair fixes one machine at a time; use an auto-maintenance hatch (hint only; the machine still forms)';
        case 'groundFace':
          return `${HATCH_KIND_NAMES[p.kind]} hatch faces the ground: feed it from below (Connect from below / template routing depth) (hint only; the machine still forms)`;
        case 'sharedEnergy':
          return 'shared energy hatch: 2 A for both machines, so each recipe must stay within 1 A (hint only; the machine still forms)';
      }
    },
  },

  hatchKinds: HATCH_KIND_NAMES,
};

export type Strings = typeof t;
