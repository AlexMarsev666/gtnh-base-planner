import {
  LinkTooLargeError,
  MAX_LINK_CODE_CHARS,
  PlanFormatError,
  deflateRaw,
  fromBase64Url,
  inflateRaw,
  toBase64Url,
  type CompressOptions,
} from './binary';

/** Enforce both the decompressed byte budget and the final URL length. */
export async function encodeLinkJson(value: unknown, limit: number, opts: CompressOptions): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  if (bytes.length > limit) throw new LinkTooLargeError();
  const code = toBase64Url(await deflateRaw(bytes, opts));
  if (code.length > MAX_LINK_CODE_CHARS) throw new LinkTooLargeError();
  return code;
}

export async function decodeLinkJson(
  encoded: string,
  limit: number,
  label: 'Plan' | 'Site',
  opts: CompressOptions,
): Promise<unknown> {
  const bytes = await inflateRaw(fromBase64Url(encoded), { ...opts, limit });
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new PlanFormatError(label + ' link is damaged (not text).');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new PlanFormatError(label + ' link is damaged (not JSON).');
  }
}
