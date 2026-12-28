import { coilById } from '../data/coils';
import { TIERS, type Tier } from '../model/core/types';
import { HATCH_KINDS, isHatchKind, type HatchKind } from '../model/multiblock/types';
import { WALLSHARE_MODES, type HatchTiers, type WallshareMode } from '../model/plan/types';
import { PlanFormatError } from './binary';

export const MIN_COUNT = 1;
export const MAX_COUNT = 2000;
/** Limits count units per axis, so they never need to exceed the unit count. */
export const MAX_LIMIT = MAX_COUNT;
export const MAX_COORD = 4096;
export const MAX_UNIT_ID = 1_000_000;
/** Largest `size` accepted from input; the multiblock's own `resize.max` clamps it further. */
export const MAX_SIZE = 256;

export { HATCH_KINDS } from '../model/multiblock/types';

export const ID_RE = /^[a-z0-9_-]+$/;
export const COLOR_RE = /^#[0-9a-f]{6}$/i;

type PlainObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is PlainObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function expectObject(value: unknown, what: string): PlainObject {
  if (!isPlainObject(value)) throw new PlanFormatError(`${what} must be an object.`);
  return value;
}

export function expectArray(value: unknown, what: string, maxLength: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new PlanFormatError(`${what} must be a list.`);
  }
  if (value.length > maxLength) throw new PlanFormatError(`${what} has too many entries.`);
  return value;
}

/** Reads an own data property; rejects getters and other non-data descriptors. */
export function field(obj: object, key: string): unknown {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return undefined;
  if (!('value' in desc)) throw new PlanFormatError(`"${key}" is not plain data.`);
  return desc.value;
}

export function expectInt(value: unknown, what: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new PlanFormatError(`${what} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function expectHatchKind(value: unknown, what: string): HatchKind {
  if (!isHatchKind(value)) {
    throw new PlanFormatError(`${what} is not a known hatch kind.`);
  }
  return value;
}

export function expectTier(value: unknown, what: string): Tier {
  if (typeof value !== 'string' || !(TIERS as readonly string[]).includes(value)) {
    throw new PlanFormatError(`${what} is not a known tier.`);
  }
  return value as Tier;
}

export function expectCoil(value: unknown, what: string): string {
  if (typeof value !== 'string' || !coilById(value)) {
    throw new PlanFormatError(`${what} is not a known heating coil.`);
  }
  return value;
}

export function expectWallshare(value: unknown, what: string): WallshareMode {
  if (typeof value !== 'string' || !(WALLSHARE_MODES as readonly string[]).includes(value)) {
    throw new PlanFormatError(`${what} is not a known wall sharing mode.`);
  }
  return value as WallshareMode;
}

/** `true` stays, `false` and absent mean "off" and are not stored. */
export function expectFlag(value: unknown, what: string): true | undefined {
  if (value === undefined || value === null || value === false) return undefined;
  if (value !== true) throw new PlanFormatError(`${what} must be true or false.`);
  return true;
}

const MAX_HATCH_TIERS = 512;
const PLAN_HATCH_TIER_KEY_RE = new RegExp(`^(${HATCH_KINDS.join('|')}):\\d{1,4}$`);

/**
 * Hatch tier overrides: an object of `key -> tier`. `keyOk` decides which keys are valid (plans and site
 * groups use different key shapes). Returns keys in sorted order, or `undefined` when there are none.
 */
export function validateHatchTiers(
  value: unknown,
  what: string,
  keyOk: (key: string) => boolean = (k) => PLAN_HATCH_TIER_KEY_RE.test(k),
): HatchTiers | undefined {
  if (value === undefined || value === null) return undefined;
  const obj = expectObject(value, what);
  const keys = Object.keys(obj);
  if (keys.length > MAX_HATCH_TIERS) throw new PlanFormatError(`${what} has too many entries.`);
  const out: HatchTiers = {};
  for (const key of keys.sort()) {
    if (!keyOk(key)) throw new PlanFormatError(`${what} has an invalid hatch key "${key.slice(0, 40)}".`);
    out[key] = expectTier(field(obj, key), `${what} tier for "${key.slice(0, 40)}"`);
  }
  return keys.length > 0 ? out : undefined;
}
