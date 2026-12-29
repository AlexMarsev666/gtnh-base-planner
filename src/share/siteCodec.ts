import type { SiteRouting, SiteState } from '../model/site/types';
import { MAX_SITE_JSON_BYTES, PlanFormatError, type CompressOptions } from './binary';
import { encodeLinkJson, decodeLinkJson } from './linkJson';
import {
  DEFAULT_SITE_SIZE,
  DEFAULT_CORRIDOR,
  validateSiteState,
  validateSiteStateWithReport,
  type SiteLoad,
} from './siteValidation';

export * from './siteValidation';

/**
 * Site file format (localStorage, JSON files and `#s=` links). `validateSiteState` is the only way in:
 * strict, readable errors, returns a fresh normalised copy. Links carry the validated JSON deflated (the
 * site is small: no recipes; resources keep only a checked gtnhplanner.com icon path), under the same
 * 64 KB cap as plan links.
 */

/**
 * Routing in effect: the site's own setting, or - for sites saved before it existed - the classic router
 * with the depth the browser-wide "connect below" switch gave (one layer when on, none when off).
 */
export function effectiveRouting(site: Pick<SiteState, 'routing'>, connectBelow: boolean): SiteRouting {
  return site.routing ?? { style: 'classic', depth: connectBelow ? 1 : 0 };
}

export function emptySite(): SiteState {
  return {
    v: 1,
    kind: 'site',
    size: [...DEFAULT_SITE_SIZE],
    corridor: DEFAULT_CORRIDOR,
    groups: [],
    links: [],
    ports: [],
    resources: {},
    colors: {},
  };
}

export function sitesEqual(a: SiteState, b: SiteState): boolean {
  try {
    return JSON.stringify(validateSiteState(a)) === JSON.stringify(validateSiteState(b));
  } catch {
    return JSON.stringify(a) === JSON.stringify(b);
  }
}

export function siteToJson(site: SiteState): string {
  const json = JSON.stringify(validateSiteState(site), null, 2) + '\n';
  if (new TextEncoder().encode(json).length > MAX_SITE_FILE_BYTES)
    throw new PlanFormatError('Site file is too large.');
  return json;
}

/** Alias of the one site JSON limit (files, stored copies and decompressed links). */
export const MAX_SITE_FILE_BYTES = MAX_SITE_JSON_BYTES;

export function siteFromJson(text: string): SiteState {
  return siteFromJsonWithReport(text).site;
}

export function siteFromJsonWithReport(text: string): SiteLoad {
  if (typeof text !== 'string') throw new PlanFormatError('Site file is not text.');
  if (text.length > MAX_SITE_JSON_BYTES || new TextEncoder().encode(text).length > MAX_SITE_JSON_BYTES)
    throw new PlanFormatError('Site file is too large.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new PlanFormatError('Site file is not valid JSON.');
  }
  return validateSiteStateWithReport(data);
}

export async function encodeSite(site: SiteState, opts: CompressOptions = {}): Promise<string> {
  return encodeLinkJson(validateSiteState(site), MAX_SITE_JSON_BYTES, opts);
}

export async function decodeSite(encoded: string, opts: CompressOptions = {}): Promise<SiteState> {
  return (await decodeSiteWithReport(encoded, opts)).site;
}

export async function decodeSiteWithReport(encoded: string, opts: CompressOptions = {}): Promise<SiteLoad> {
  if (typeof encoded !== 'string' || encoded.length === 0) throw new PlanFormatError('Site link is empty.');
  return validateSiteStateWithReport(await decodeLinkJson(encoded, MAX_SITE_JSON_BYTES, 'Site', opts));
}
