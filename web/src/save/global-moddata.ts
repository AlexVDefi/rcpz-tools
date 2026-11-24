export type LuaValue = string | number | boolean | LuaTable;
export type LuaTable = { [key: string]: LuaValue };

const utf8 = new TextDecoder();

class Reader {
  private bytes: Uint8Array; private v: DataView; pos = 0;
  constructor(bytes: Uint8Array) { this.bytes = bytes; this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  int() { const n = this.v.getInt32(this.pos); this.pos += 4; return n; }
  byte() { return this.v.getInt8(this.pos++); }
  double() { const n = this.v.getFloat64(this.pos); this.pos += 8; return n; }
  str() { const n = this.v.getInt16(this.pos); this.pos += 2; if (n <= 0) return ''; const s = utf8.decode(this.bytes.subarray(this.pos, this.pos + n)); this.pos += n; return s; }
  value(type: number): LuaValue {
    if (type === 0) return this.str();
    if (type === 1) return this.double();
    if (type === 3) return this.byte() !== 0;
    if (type === 2) return this.table();
    throw new Error("the save has data this app can't read (Lua table type " + type + ')');
  }
  // Numeric keys become their decimal string, which is how Lua would print them back.
  table(): LuaTable {
    const out: LuaTable = {};
    for (let n = this.int(); n > 0; n--) { const k = this.value(this.byte()); out[String(k)] = this.value(this.byte()); }
    return out;
  }
}

/** One table out of global_mod_data.bin (GlobalModData.save: each table is length-prefixed, so the rest are
 *  skipped unread). Null when the file does not carry it; throws on a corrupt file. */
export function readGlobalModData(bytes: Uint8Array, name: string): LuaTable | null {
  const r = new Reader(bytes);
  r.int();
  for (let n = r.int(); n > 0; n--) {
    const size = r.int(), start = r.pos;
    if (r.str() === name) return r.table();
    r.pos = start + size;
  }
  return null;
}
