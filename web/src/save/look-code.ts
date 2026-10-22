// Decodes the look code the Survivor Studio Export mod copies in game (PZSS1), for players whose
// character lives on a server they joined. PLZ's server lookbook writes the same code plus u/ph/sh/a.
import type { ParsedChar } from './save-import';
import { unpack, pack, isDefault, findBodyCode } from '../body/plz-body.ts';

const PREFIX = 'PZSS1;';

const unescape = (s: string) => s.replace(/%([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
const num = (s: string | undefined) => {
  if (s == null || s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const rgb = (r?: string, g?: string, b?: string) => {
  const c = [num(r), num(g), num(b)];
  return c.every((v) => v != null) ? c.map((v) => Math.min(255, Math.max(0, Math.round(v as number)))) : null;
};

export const looksLikeLookCode = (text: string) => text.includes(PREFIX);

export function parseLookCode(text: string): ParsedChar {
  const at = text.indexOf(PREFIX);
  if (at < 0) return { ok: false, warnings: ['that is not a Survivor Studio look code (it should start with PZSS1)'] };
  const body = text.slice(at + PREFIX.length).split(/[\r\n]/)[0].trim();
  const out: ParsedChar = { ok: false, warnings: [], clothing: [] };
  for (const field of body.split(';')) {
    const eq = field.indexOf('=');
    if (eq <= 0) continue;
    const key = field.slice(0, eq);
    const parts = field.slice(eq + 1).split(',').map(unescape);
    switch (key) {
      case 'n': out.name = parts[0]; break;
      case 'u': if (parts[0]) out.username = parts[0]; break;
      case 'ph': case 'sh':
        if (parts[0]) (out.held ??= []).push({ fullType: parts[0], model: parts[1] ?? '', hand: key === 'ph' ? 'right' : 'left', tint: rgb(parts[2], parts[3], parts[4]) });
        break;
      case 'a': if (parts[0] && parts[1]) (out.attached ??= []).push({ location: parts[0], fullType: parts[1], model: parts[2] ?? '', tint: rgb(parts[3], parts[4], parts[5]) }); break;
      case 'g': out.gender = parts[0] === 'f' ? 'female' : 'male'; break;
      case 'st': out.skinTexture = num(parts[0]) ?? undefined; break;
      case 'sn': if (parts[0]) out.skinTextureName = parts[0]; break;
      case 'bh': out.bodyHair = num(parts[0]) ?? undefined; break;
      case 'h': out.hair = { model: parts[0], color: rgb(parts[1], parts[2], parts[3]) }; break;
      case 'b': out.beard = { model: parts[0], color: rgb(parts[1], parts[2], parts[3]) }; break;
      case 'bt': { const code = findBodyCode(parts[0] ?? ''), rig = code ? unpack(code) : null; if (rig && !isDefault(rig)) out.bodyShape = pack(rig); break; }
      case 'c':
        if (parts[0]) out.clothing!.push({ fullType: parts[0], clothingItemName: parts[1] ?? '', tint: rgb(parts[2], parts[3], parts[4]), textureChoice: num(parts[5]), hue: num(parts[6]), baseTexture: num(parts[7]) });
        break;
    }
  }
  out.ok = !!out.gender;
  if (!out.ok) out.warnings.push('the look code is incomplete. Copy it again in game and paste the whole thing');
  return out;
}
