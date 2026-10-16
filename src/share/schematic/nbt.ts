/**
 * A minimal NBT writer for the `.schematic` export: the tags a MCEdit "Alpha" schematic uses, big-endian, and
 * gzip through the platform's `CompressionStream` (browsers and Node 18+). No dependencies.
 */

export type NbtTag =
  | { type: 'byte'; value: number }
  | { type: 'short'; value: number }
  | { type: 'int'; value: number }
  | { type: 'string'; value: string }
  | { type: 'byteArray'; value: Uint8Array }
  /** A list of tags of one type (`of`); an empty list still names its element type. */
  | { type: 'list'; of: NbtTag['type']; items: NbtTag[] }
  /** Entries are written in insertion order. */
  | { type: 'compound'; value: Record<string, NbtTag> };

export const nbt = {
  byte: (value: number): NbtTag => ({ type: 'byte', value }),
  short: (value: number): NbtTag => ({ type: 'short', value }),
  int: (value: number): NbtTag => ({ type: 'int', value }),
  string: (value: string): NbtTag => ({ type: 'string', value }),
  byteArray: (value: Uint8Array): NbtTag => ({ type: 'byteArray', value }),
  list: (of: NbtTag['type'], items: NbtTag[]): NbtTag => ({ type: 'list', of, items }),
  compound: (value: Record<string, NbtTag>): NbtTag => ({ type: 'compound', value }),
};

/** Tag ids of the NBT format. */
export const TAG = {
  end: 0,
  byte: 1,
  short: 2,
  int: 3,
  byteArray: 7,
  string: 8,
  list: 9,
  compound: 10,
} as const;

/**
 * Java's modified UTF-8 (`DataOutput.writeUTF`, what NBT strings are): NUL is C0 80, and each UTF-16 code unit
 * is encoded on its own, so a supplementary character is two 3-byte surrogates (not one 4-byte sequence).
 */
export function modifiedUtf8(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 0 && c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return Uint8Array.from(out);
}

class Writer {
  private buf = new Uint8Array(1024);
  private view = new DataView(this.buf.buffer);
  private len = 0;

  private room(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length;
    while (size < this.len + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.room(1);
    this.view.setUint8(this.len++, v);
  }

  i16(v: number): void {
    this.room(2);
    this.view.setInt16(this.len, v);
    this.len += 2;
  }

  i32(v: number): void {
    this.room(4);
    this.view.setInt32(this.len, v);
    this.len += 4;
  }

  bytes(b: Uint8Array): void {
    this.room(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }

  /** A string tag payload: unsigned short length, then Java's modified UTF-8 (see `modifiedUtf8`). */
  text(s: string): void {
    const b = modifiedUtf8(s);
    if (b.length > 0xffff) throw new Error('NBT string too long');
    this.i16(b.length);
    this.bytes(b);
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

function payload(w: Writer, tag: NbtTag): void {
  switch (tag.type) {
    case 'byte':
      w.u8(tag.value & 0xff);
      break;
    case 'short':
      w.i16(tag.value);
      break;
    case 'int':
      w.i32(tag.value);
      break;
    case 'string':
      w.text(tag.value);
      break;
    case 'byteArray':
      w.i32(tag.value.length);
      w.bytes(tag.value);
      break;
    case 'list':
      w.u8(TAG[tag.of]);
      w.i32(tag.items.length);
      for (const item of tag.items) {
        if (item.type !== tag.of) throw new Error(`NBT list of ${tag.of} holds a ${item.type}`);
        payload(w, item);
      }
      break;
    case 'compound':
      for (const [name, child] of Object.entries(tag.value)) {
        w.u8(TAG[child.type]);
        w.text(name);
        payload(w, child);
      }
      w.u8(TAG.end);
      break;
  }
}

/** The named root compound as uncompressed NBT bytes. */
export function writeNbt(name: string, root: Record<string, NbtTag>): Uint8Array {
  const w = new Writer();
  w.u8(TAG.compound);
  w.text(name);
  payload(w, nbt.compound(root));
  return w.result();
}

/** gzip of `data` (what `.schematic` files and level files are). */
export async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
