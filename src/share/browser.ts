/**
 * Browser helpers shared by plan and site persistence: guards for localStorage / location access,
 * parsing and editing of hash parameters, and file downloads. Every function takes its browser
 * dependency as an argument so it can be tested without a DOM.
 */

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
export type LocationLike = Pick<Location, 'hash' | 'pathname' | 'search' | 'href'>;
export interface WindowLike {
  location: LocationLike;
  history: Pick<History, 'replaceState' | 'state'>;
}

export function browserStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // Access can throw (blocked site data, sandboxed iframes).
    return null;
  }
}

export function browserWindow(): WindowLike | null {
  const g = globalThis as { location?: LocationLike; history?: WindowLike['history'] };
  return g.location && g.history ? { location: g.location, history: g.history } : null;
}

/** Splits a location hash (with or without `#`) into its `&`-separated parts. */
export function hashParts(hash: string): string[] {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  return body === '' ? [] : body.split('&');
}

/** Raw value of the hash parameter `name`, or null when it is absent. */
export function hashParam(hash: string, name: string): string | null {
  for (const part of hashParts(hash)) {
    if (part.startsWith(`${name}=`)) return part.slice(name.length + 1);
  }
  return null;
}

/** Whether the hash carries a parameter named `name` (even with an empty value). */
export function hasHashParam(hash: string, name: string): boolean {
  return hashParts(hash).some((p) => p.startsWith(`${name}=`));
}

/** Removes the hash parameters named in `drop` without adding a history entry. */
export function clearHashParams(win: WindowLike | null, drop: readonly string[]): void {
  if (!win || win.location.hash === '') return;
  const rest = hashParts(win.location.hash).filter((p) => !drop.some((name) => p.startsWith(`${name}=`)));
  const url = win.location.pathname + win.location.search + (rest.length ? `#${rest.join('&')}` : '');
  win.history.replaceState(win.history.state, '', url);
}

/** Full share URL: the current page (without its hash) plus `#<name>=<value>`. */
export function hashUrl(href: string, name: string, value: string): string {
  const base = href.split('#')[0] ?? '';
  return `${base}#${name}=${value}`;
}

/** Starts a browser download of `text` as a JSON file. */
export function downloadText(text: string, fileName: string, type: string = 'application/json'): void {
  const blob = new Blob([text], { type });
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
