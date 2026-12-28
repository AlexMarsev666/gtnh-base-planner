import type { HatchKind } from '../model/multiblock/types';
import type { WallshareFallback } from '../model/layout/types';
import type { WallshareMode } from '../model/plan/types';

export const HATCH_KIND_NAMES: Record<HatchKind, string> = {
  itemIn: 'Item in',
  itemOut: 'Item out',
  fluidIn: 'Fluid in',
  fluidOut: 'Fluid out',
  energy: 'Energy',
  dynamo: 'Dynamo',
  maintenance: 'Maintenance',
  muffler: 'Muffler',
  steamIn: 'Steam in',
  dataAccess: 'Data access',
  dataOrb: 'Data Orb Repository',
};
export const WALLSHARE_NAMES: Record<WallshareMode, string> = {
  auto: 'Auto',
  side: 'Side walls',
  stack: 'Stack',
  back: 'Back walls',
  separate: 'Separate',
};
export const WALLSHARE_REASONS: Record<WallshareFallback['reason'], string> = {
  'no-wallshare': 'this machine cannot share walls',
  limits: 'limits too tight',
  geometry: 'no valid layout',
};
