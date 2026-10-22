import type { Quat, Vec3 } from './xedit';

export const CONVERTIBLE_CLIP_FORMATS = new Set(['fbx', 'glb', 'gltf']);
export const isEditableClipFormat = (fmt: string) => { const f = String(fmt).toLowerCase(); return f === 'x' || CONVERTIBLE_CLIP_FORMATS.has(f); };

/** Inverse of what assimpjs does to .x keys on import (verified against every key of vanilla clips). */
export const appQuatToX = (x: number, y: number, z: number, w: number): Quat => [w, x, y, -z];
export const appVecToX = (x: number, y: number, z: number): Vec3 => [x, y, -z];

export type XNodeKeys = { name: string; ticks: number[]; r: Quat[]; s: Vec3[]; t: Vec3[] };
export type XTemplateNode = { name: string; r: Quat; s: Vec3; t: Vec3 };

const TPS_BLOCK_RE = /(^|\n)AnimTicksPerSecond\s*\{/;
const NUM = '-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?';

/** Everything a clip .x carries ahead of its animation: templates, materials, frame hierarchy, mesh. */
export function xTemplateHeader(text: string): string {
  const m = TPS_BLOCK_RE.exec(text);
  if (!m) throw new Error('template .x has no AnimTicksPerSecond block');
  return text.slice(0, m.index + m[1].length);
}

/** The template's animated nodes in file order, each with its first R/S/T key. */
export function xTemplateNodes(text: string): XTemplateNode[] {
  const set = /\nAnimationSet\s+\S+\s*\{/.exec(text);
  if (!set) throw new Error('template .x has no AnimationSet');
  const seg = text.slice(set.index);
  const refs = [...seg.matchAll(/\{\s*([A-Za-z0-9_]+)\s*\}/g)];
  const first = (body: string, letter: string, n: number): number[] | null => {
    const m = new RegExp(`AnimationKey\\s+${letter}\\s*\\{\\s*\\d+\\s*;\\s*\\d+\\s*;\\s*\\d+\\s*;\\s*${n}\\s*;((?:\\s*${NUM}\\s*,?){${n}})`).exec(body);
    return m ? m[1].split(',').map((v) => parseFloat(v)) : null;
  };
  return refs.map((r, i) => {
    const body = seg.slice(r.index! + r[0].length, i + 1 < refs.length ? refs[i + 1].index : seg.length);
    return { name: r[1], r: (first(body, 'R', 4) ?? [1, 0, 0, 0]) as Quat, s: (first(body, 'S', 3) ?? [1, 1, 1]) as Vec3, t: (first(body, 'T', 3) ?? [0, 0, 0]) as Vec3 };
  });
}

const f6 = (v: number) => v.toFixed(6);

/** A complete PZ clip .x: the template's header, then one AnimationSet keyed R/S/T per node like vanilla. */
export function writeXClip(header: string, setName: string, nodes: XNodeKeys[], tps = 4800): string {
  const nl = header.includes('\r\n') ? '\r\n' : '\n';
  const out: string[] = [header.replace(/\s*$/, '') + nl, '', 'AnimTicksPerSecond  {', ` ${tps};`, '}', '', `AnimationSet ${setName} {`, ' '];
  const key = (letter: string, type: number, ticks: number[], vals: number[][]) => {
    out.push('', `  AnimationKey ${letter} {`, `   ${type};`, `   ${ticks.length};`);
    ticks.forEach((tk, i) => out.push(`   ${Math.round(tk)};${vals[i].length};${vals[i].map(f6).join(',')};;${i < ticks.length - 1 ? ',' : ';'}`));
    out.push('  }');
  };
  for (const n of nodes) {
    out.push('', ' Animation {', '  ', `  { ${n.name} }`);
    key('R', 0, n.ticks, n.r);
    key('S', 1, n.ticks, n.s);
    key('T', 2, n.ticks, n.t);
    out.push(' }');
  }
  out.push('}', '');
  return out.join(nl);
}
