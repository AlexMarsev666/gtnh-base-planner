import { get, writable } from 'svelte/store';
import type { ImportReport } from '../import/gtnhplanner';
import type { SiteState } from '../model/site/types';
import type { Bom } from '../model/bom';
type Kind = 'machine' | 'site';
export interface ProjectProgress {
  id: string;
  counts: Record<string, number>;
  installed: Record<string, string>;
  report?: ImportReport;
}
const prefix = 'gtnh-planner:progress:v2:';
const memory = new Map<string, ProjectProgress>();
const owner = new WeakMap<SiteState, string>();
export const storageFailed = writable(false);
function read(key: string) {
  try {
    return globalThis.localStorage?.getItem(prefix + key);
  } catch {
    return null;
  }
}
function save(key: string, s: string) {
  try {
    globalThis.localStorage?.setItem(prefix + key, s);
  } catch {
    storageFailed.set(true);
  }
}
function load(id: string): ProjectProgress {
  const session = memory.get(id);
  if (session) return session;
  try {
    const raw = JSON.parse(read(id) ?? 'null');
    if (raw?.id === id && raw.counts && raw.installed) {
      const counts = Object.fromEntries(
        Object.entries(raw.counts as Record<string, number>).filter(
          ([, n]) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0,
        ),
      );
      return {
        id,
        counts,
        installed: Object.fromEntries(
          Object.entries(raw.installed).filter(
            (entry): entry is [string, string] => /^-?\d+$/.test(entry[0]) && typeof entry[1] === 'string',
          ),
        ),
        report:
          Array.isArray(raw.report?.events) &&
          raw.report.events.every(
            (e: unknown) =>
              e &&
              typeof e === 'object' &&
              'reason' in e &&
              typeof e.reason === 'string' &&
              'source' in e &&
              typeof e.source === 'string',
          )
            ? raw.report
            : undefined,
      };
    }
  } catch {
    storageFailed.set(true);
  }
  return { id, counts: {}, installed: {} };
}
export function project(kind: Kind) {
  const active = read('active:' + kind) ?? kind + '-initial';
  const store = writable(load(active));
  const select = (id: string) => {
    if (get(store).id !== id) store.set(load(id));
  };
  const change = (patch: Partial<Omit<ProjectProgress, 'id'>>) => {
    const next = { ...get(store), ...patch };
    memory.set(next.id, next);
    store.set(next);
    save(next.id, JSON.stringify(next));
  };
  const start = (report?: ImportReport) => {
    const id = kind + '-' + (globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random());
    select(id);
    if (report) change({ report });
    return id;
  };
  return {
    ...store,
    start,
    select,
    change,
    commit: () => save('active:' + kind, get(store).id),
    quantity(key: string, n: number) {
      if (!Number.isSafeInteger(n) || n < 0) return;
      const counts = { ...get(store).counts };
      if (n) counts[key] = n;
      else delete counts[key];
      change({ counts });
    },
  };
}
export const siteProject = project('site'),
  machineProject = project('machine');
export function beginProject(next: SiteState, report?: ImportReport) {
  owner.set(next, siteProject.start(report));
}
export function followProject(next: SiteState) {
  const id = owner.get(next);
  if (id) siteProject.select(id);
  else owner.set(next, get(siteProject).id);
}
export function gathered(bom: Bom, counts: Record<string, number>) {
  let done = 0,
    total = 0;
  const checked = new Set<string>();
  for (const r of [...bom.blocks, ...bom.io]) {
    const n = counts[r.key] ?? 0;
    total += r.count;
    done += Math.min(n, r.count);
    if (n >= r.count) checked.add(r.key);
  }
  return { done, total, checked };
}
export const migrated = writable(read('legacy-migrated') === 'yes');
export function finishMigration() {
  save('legacy-migrated', 'yes');
  migrated.set(true);
}
