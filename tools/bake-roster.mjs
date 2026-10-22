#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { createNodeAssetSource } from '../shared/asset-source.js';
import { buildAssetIndex } from '../shared/asset-index.js';
import { createMeshConverter } from '../shared/mesh-converter.js';
import { loadItemNames } from '../shared/translations.js';
import {
  listClothing, listHair, listHeldItems, listClips, attachmentProviders,
  resolveBody, resolveSkinTexture, resolveClothing, resolveHairStyle, resolveHeldItem, resolveClip,
  SKIN_TONES, MASK_PART,
} from '../shared/character-core.js';
import { optimizeGlb } from './glb-optimize.mjs';
import { modRoots, workshopMods } from './mod-layout.mjs';

const MESH_EXTS = new Set(['.x', '.fbx', '.glb', '.gltf']);
const IDLE_CLIPS = ['Bob_Idle', 'Bob_IdleLoop', 'Bob_Idle01'];
const ext = (p) => { const i = p.lastIndexOf('.'); return i < 0 ? '' : p.slice(i).toLowerCase(); };
const sha16 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const unesc = (s) => s.replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const bare = (s) => (String(s).split('.').pop() || '').toLowerCase();

export function parseLook(code) {
  const at = code.indexOf('PZSS1;');
  if (at < 0) return null;
  const out = { gender: 'male', clothing: [], held: [], attached: [] };
  for (const field of code.slice(at + 6).split(/[\r\n]/)[0].split(';')) {
    const eq = field.indexOf('=');
    if (eq <= 0) continue;
    const key = field.slice(0, eq), p = field.slice(eq + 1).split(',').map(unesc);
    if (key === 'g') out.gender = p[0] === 'f' ? 'female' : 'male';
    else if (key === 'st') out.skinTexture = Number(p[0]);
    else if (key === 'sn') out.skinTextureName = p[0];
    else if (key === 'bh') out.bodyHair = Number(p[0]);
    else if (key === 'h') out.hair = p[0];
    else if (key === 'b') out.beard = p[0];
    else if (key === 'c' && p[0]) out.clothing.push({ fullType: p[0], clothingItemName: p[1] || '', textureChoice: p[5] === '' ? null : Number(p[5]), baseTexture: p[7] === '' || p[7] == null ? null : Number(p[7]) });
    else if ((key === 'ph' || key === 'sh') && p[0]) out.held.push({ fullType: p[0], model: p[1] || '' });
    else if (key === 'a' && p[1]) out.attached.push({ location: p[0], fullType: p[1], model: p[2] || '' });
  }
  return out;
}

export function skinToneOf(look) {
  const tones = SKIN_TONES[look.gender];
  if (look.skinTextureName && tones.includes(look.skinTextureName)) return look.skinTextureName;
  let idx = Number.isFinite(look.skinTexture) ? look.skinTexture : 0;
  if (look.gender === 'male' && Number.isFinite(look.bodyHair) && look.bodyHair !== 255 && idx < 5) idx += 5;
  return tones[Math.min(Math.max(idx, 0), tones.length - 1)] || tones[0];
}

function modsFromIni(iniPath) {
  const line = fs.readFileSync(iniPath, 'utf8').split(/\r?\n/).find((l) => l.startsWith('Mods='));
  return (line ? line.slice(5) : '').split(';').map((s) => s.trim().replace(/^\\/, '')).filter(Boolean);
}

const BODY_LOCATIONS = new Set(['stubblebeard', 'stubblehead', 'muscle', 'bodyhair', 'face', 'wound', 'urineoverlay_pants']);

function scriptDisplayNames(scriptFiles) {
  const out = new Map();
  for (const f of scriptFiles) {
    if (!f.text.includes('DisplayName')) continue;
    const mod = (/\bmodule\s+([\w.]+)/.exec(f.text) || [])[1] || 'Base';
    for (const m of f.text.matchAll(/\bitem\s+([\w.]+)\s*\{([\s\S]*?)\n\s*\}/g)) {
      const dn = (/\bDisplayName\s*=\s*([^,\r\n]+)/.exec(m[2]) || [])[1]?.trim();
      const key = `${mod}.${m[1]}`.toLowerCase();
      if (dn && !out.has(key)) out.set(key, dn);
    }
  }
  return out;
}

const locKey = (s) => String(s).split(/[.:]/).pop().replace(/[^a-z0-9]/gi, '').toLowerCase();

function hideModelPairs(roots) {
  const pairs = new Set();
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.toLowerCase().endsWith('.lua')) {
        const text = fs.readFileSync(full, 'utf8').replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, '').replace(/--[^\n]*/g, '');
        if (!text.includes('setHideModel')) continue;
        const arg = String.raw`\s*(ItemBodyLocation\.\w+|"[^"]+"|'[^']+')\s*`;
        for (const m of text.matchAll(new RegExp(String.raw`setHideModel\(${arg},${arg}\)`, 'g'))) {
          pairs.add(`${locKey(m[1].replace(/["']/g, ''))}>${locKey(m[2].replace(/["']/g, ''))}`);
        }
      }
    }
  };
  for (const r of roots) walk(path.join(r, 'media', 'lua'));
  return [...pairs].sort();
}

const prettify = (s) => s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();

function plain(obj) {
  return JSON.parse(JSON.stringify(obj, (k, v) => (k === 'src' || k === 'srcRef' || typeof v === 'function' ? undefined : v)));
}

function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function copyViewer(viewerDir, outRoot) {
  const files = [];
  const walk = (d, rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else files.push(r); } };
  walk(viewerDir);
  files.sort();
  const h = crypto.createHash('sha256');
  for (const f of files) { h.update(f); h.update(fs.readFileSync(path.join(viewerDir, f))); }
  const dirName = h.digest('hex').slice(0, 12);
  const dest = path.join(outRoot, 'viewer', dirName);
  if (!fs.existsSync(path.join(dest, 'roster-viewer.js'))) {
    for (const f of files) { fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true }); fs.copyFileSync(path.join(viewerDir, f), path.join(dest, f)); }
  }
  return `viewer/${dirName}/roster-viewer.js`;
}

function prune(outRoot, keep) {
  const datas = fs.readdirSync(outRoot).filter((n) => /^data\.[0-9a-f]+\.json$/.test(n))
    .map((n) => ({ n, t: fs.statSync(path.join(outRoot, n)).mtimeMs })).sort((a, b) => b.t - a.t);
  const kept = datas.slice(0, keep), dropped = datas.slice(keep);
  const live = new Set();
  for (const d of kept) for (const e of Object.values(JSON.parse(fs.readFileSync(path.join(outRoot, d.n), 'utf8')).files)) if (e.kind === 'bin') live.add(`${e.hash}.${e.ext}`);
  let removed = 0;
  for (const name of fs.readdirSync(path.join(outRoot, 'assets'))) if (!live.has(name)) { fs.rmSync(path.join(outRoot, 'assets', name)); removed++; }
  for (const d of dropped) fs.rmSync(path.join(outRoot, d.n));
  return { removed, droppedData: dropped.length };
}

async function main() {
  const looksPath = arg('--looks'), vanilla = arg('--vanilla'), workshop = arg('--workshop'), outRoot = arg('--out');
  if (!looksPath || !vanilla || !outRoot) throw new Error('usage: bake-roster.mjs --looks <file> --vanilla <dir with media/> [--workshop <content/108600>] [--ini <pzserver.ini> | --mods "a;b"] --out <dir> [--cache <dir>] [--viewer <dist dir>] [--keep 3]');
  const cacheDir = path.resolve(arg('--cache', path.join(outRoot, '..', 'cache')));
  const modIds = arg('--mods') ? arg('--mods').split(';').map((s) => s.trim()).filter(Boolean) : arg('--ini') ? modsFromIni(arg('--ini')) : [];
  const keep = Math.max(1, Number(arg('--keep', 3)));
  const started = Date.now();

  const looks = fs.readFileSync(looksPath, 'utf8').split(/\r?\n/).map(parseLook).filter(Boolean);
  console.log(`looks   : ${looks.length} from ${looksPath}`);

  let tracing = false;
  const refs = new Map(), texts = new Map();
  const capture = (base) => ({
    ...base,
    async readBytes(rel) { const b = await base.readBytes(rel); if (tracing && !refs.has(rel.toLowerCase())) refs.set(rel.toLowerCase(), { realPath: rel, bytes: b }); return b; },
    async readText(rel) { const t = await base.readText(rel); if (tracing && !texts.has(rel.toLowerCase())) texts.set(rel.toLowerCase(), { realPath: rel, text: t }); return t; },
  });

  const installed = workshop ? workshopMods(workshop) : new Map();
  const sources = [], absent = [], luaRoots = [vanilla];
  for (const id of [...modIds].reverse()) {
    const m = installed.get(id);
    if (!m) { absent.push(id); continue; }
    modRoots(m.dir).forEach((r, i) => luaRoots.push(r) && sources.push(capture(createNodeAssetSource(r, { id: `mod:${id}:${i}`, isMod: true, modName: m.name }))));
  }
  sources.push(capture(createNodeAssetSource(vanilla, { id: 'pz-install' })));
  console.log(`mods    : ${modIds.length} listed, ${modIds.length - absent.length} found${absent.length ? `, not on disk: ${absent.slice(0, 8).join(', ')}${absent.length > 8 ? ` +${absent.length - 8}` : ''}` : ''}`);

  const index = await buildAssetIndex(sources);
  const clothing = listClothing(index), { hair, beards } = listHair(index), held = listHeldItems(index), clips = listClips(index);
  const providers = attachmentProviders(index);
  const names = await loadItemNames(index, 'EN');
  const scriptNames = scriptDisplayNames(index.scriptFiles);
  console.log(`catalog : ${clothing.length} clothing, ${held.length} held, ${hair.male.length + hair.female.length} hair, ${clips.length} clips (${((Date.now() - started) / 1000).toFixed(0)} s)`);

  const clothByName = new Map(clothing.map((c) => [c.name, c]));
  const clothByLower = new Map(clothing.map((c) => [c.name.toLowerCase(), c]));
  const heldByLower = new Map(held.map((h) => [h.name.toLowerCase(), h]));
  const findCloth = (c) => clothByName.get(c.clothingItemName) || clothByLower.get(bare(c.fullType));
  const findHeld = (h) => heldByLower.get(bare(h.model)) || heldByLower.get(bare(h.fullType));
  const findHair = (g, model) => (g === 'female' ? hair.female : hair.male).find((s) => s.model === model || s.name === model);
  const findBeard = (model) => beards.find((s) => s.model === model || s.name === model);
  const idle = IDLE_CLIPS.map((n) => clips.find((c) => !c.isMod && c.name.toLowerCase() === n.toLowerCase())).find(Boolean)
    || clips.find((c) => !c.isMod && /^bob_idle/i.test(c.name));
  if (!idle) throw new Error('no vanilla idle clip found');

  const stub = { ready: async () => {}, convertToGlb: async (b, f) => (f === 'glb' || f === 'gltf' ? b : new Uint8Array(0)) };
  const ctx = { resolver: index.resolver, converter: stub };
  const errors = [], missing = new Map();
  const miss = (what) => missing.set(what, (missing.get(what) || 0) + 1);
  const tryEach = async (label, fn) => { try { const r = await fn(); if (r && r.error) errors.push(`${label}: ${r.error}`); } catch (e) { errors.push(`${label}: ${e.message}`); } };

  const cat = { clothing: {}, held: {}, hair: { male: {}, female: {} }, beards: {}, providers: {}, names: {}, clip: plain(idle), hideModel: hideModelPairs(luaRoots) };
  const nameOf = (fullType, item) => {
    const key = fullType.toLowerCase();
    if (cat.names[key]) return;
    const shown = names.get(fullType.split('.').pop(), item?.modName ?? null) || scriptNames.get(key) || (item && names.get(item.name, item.modName ?? null));
    cat.names[key] = { name: shown || prettify(fullType.split('.').pop()), mod: item?.isMod ? (item.modName || null) : null, ...(BODY_LOCATIONS.has(item?.location) ? { hide: true } : {}) };
  };
  const done = new Set();
  const once = (key, fn) => (done.has(key) ? null : (done.add(key), fn()));

  tracing = true;
  for (const g of ['male', 'female']) await once(`body|${g}`, () => tryEach(`body ${g}`, () => resolveBody(ctx, { gender: g })));
  for (let m = 0; m < 16; m++) { const nm = MASK_PART[m]; if (!nm) continue; const hit = await index.resolver.resolveMediaPath(`media/textures/body/masks/${nm.toLowerCase()}.png`); if (hit) await hit.src.readBytes(hit.realPath); }
  await tryEach(`clip ${idle.name}`, () => resolveClip(ctx, idle));

  for (const look of looks) {
    const g = look.gender;
    const tone = skinToneOf(look);
    await once(`skin|${tone}`, () => tryEach(`skin ${tone}`, () => resolveSkinTexture(ctx, tone)));
    if (look.hair) {
      const s = findHair(g, look.hair);
      if (!s) miss(`hair:${look.hair}`);
      else {
        const list = g === 'female' ? hair.female : hair.male;
        const styles = [s, ...Object.values(s.alternates || {}).map((alt) => list.find((x) => x.name.toLowerCase() === String(alt).toLowerCase())).filter(Boolean)];
        for (const st of styles) { cat.hair[g][st.name] = plain(st); await once(`hair|${g}|${st.name}`, () => tryEach(`hair ${st.name}`, () => resolveHairStyle(ctx, st))); }
      }
    }
    if (look.beard) {
      const s = findBeard(look.beard);
      if (!s) miss(`beard:${look.beard}`);
      else { cat.beards[s.name] = plain(s); await once(`beard|${s.name}`, () => tryEach(`beard ${s.name}`, () => resolveHairStyle(ctx, s))); }
    }
    for (const c of look.clothing) {
      const item = findCloth(c);
      if (!item) { miss(c.fullType); continue; }
      cat.clothing[item.name] = plain(item);
      const p = providers.get(item.name.toLowerCase());
      if (p) cat.providers[item.name.toLowerCase()] = plain(p);
      nameOf(c.fullType, item);
      const v = { textureChoice: c.textureChoice, baseTexture: c.baseTexture };
      await once(`cloth|${item.name}|${g}|${v.textureChoice}|${v.baseTexture}`, () => tryEach(`clothing ${item.name}`, () => resolveClothing(ctx, item, g, v)));
    }
    for (const h of [...look.held, ...look.attached]) {
      const item = findHeld(h);
      if (!item) { miss(h.fullType); continue; }
      cat.held[item.name.toLowerCase()] = plain(item);
      nameOf(h.fullType, item);
      await once(`held|${item.name}`, () => tryEach(`held ${item.name}`, () => resolveHeldItem(ctx, item)));
    }
  }
  tracing = false;
  console.log(`traced  : ${refs.size} binaries, ${texts.size} text files, ${missing.size} item kinds not in the loaded mods, ${errors.length} resolve errors`);

  const assetsDir = path.join(outRoot, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(path.join(cacheDir, 'glb'), { recursive: true });
  let converter = null;
  const toGlb = async (bytes, format, optimise) => {
    const key = `${sha16(bytes)}-${format}${optimise ? '-opt' : ''}`;
    const cached = path.join(cacheDir, 'glb', `${key}.glb`);
    if (fs.existsSync(cached)) return fs.readFileSync(cached);
    converter ??= createMeshConverter();
    let glb = await converter.convertToGlb(bytes, format);
    if (optimise) glb = (await optimizeGlb(glb)).bytes;
    const buf = ArrayBuffer.isView(glb) ? Buffer.from(glb.buffer, glb.byteOffset, glb.byteLength) : Buffer.from(glb);
    writeAtomic(cached, buf);
    return buf;
  };

  const files = {};
  const stat = { mesh: 0, clip: 0, texture: 0, other: 0, written: 0, bytes: 0, failed: 0 };
  const put = (virtualPath, buf, outExt, kind) => {
    const hash = sha16(buf), dest = path.join(assetsDir, `${hash}.${outExt}`);
    if (!fs.existsSync(dest)) { writeAtomic(dest, buf); stat.written++; }
    stat.bytes += buf.length;
    files[virtualPath] = { kind: 'bin', hash, ext: outExt, size: buf.length };
    stat[kind]++;
  };
  let n = 0;
  for (const { realPath, bytes } of refs.values()) {
    const e = ext(realPath), isClip = realPath.toLowerCase().includes('/anims_x/');
    try {
      if (MESH_EXTS.has(e) && !isClip) put(realPath.slice(0, -e.length) + '.glb', await toGlb(bytes, e.slice(1), true), 'glb', 'mesh');
      else if (isClip && MESH_EXTS.has(e)) put(realPath, await toGlb(bytes, e.slice(1), false), 'glb', 'clip');
      else put(realPath, Buffer.from(bytes), e.slice(1) || 'bin', e === '.png' ? 'texture' : 'other');
    } catch (err) { stat.failed++; errors.push(`convert ${realPath}: ${err.message}`); }
    if (++n % 100 === 0) process.stdout.write(`  converted ${n}/${refs.size}\r`);
  }
  for (const { realPath, text } of texts.values()) if (!files[realPath]) files[realPath] = { kind: 'text', text };

  const looksHash = sha16(fs.readFileSync(looksPath));
  const data = JSON.stringify({ schema: 1, builtAt: new Date().toISOString(), looksHash, assetBase: 'assets/', meshopt: true, kind: 'vanilla', files, catalog: cat });
  const dataName = `data.${sha16(Buffer.from(data))}.json`;
  writeAtomic(path.join(outRoot, dataName), data);

  const bundlePath = path.join(outRoot, 'bundle.json');
  let viewer = null;
  if (arg('--viewer')) viewer = copyViewer(path.resolve(arg('--viewer')), outRoot);
  else if (fs.existsSync(bundlePath)) viewer = JSON.parse(fs.readFileSync(bundlePath, 'utf8')).viewer ?? null;
  const missingTop = [...missing.entries()].sort((a, b) => b[1] - a[1]);
  writeAtomic(bundlePath, JSON.stringify({ schema: 1, builtAt: new Date().toISOString(), data: dataName, viewer, looks: looks.length, looksHash, missing: missingTop.length }, null, 1));
  fs.writeFileSync(path.join(outRoot, 'bake-report.txt'), [
    `built ${new Date().toISOString()} from ${looks.length} looks`,
    `missing (not in the loaded mods), wearers:`, ...missingTop.map(([k, c]) => `  ${c}\t${k}`),
    `resolve/convert errors:`, ...errors.map((e) => `  ${e}`), '',
  ].join('\n'));
  const pr = prune(outRoot, keep);

  console.log(`baked   : ${stat.mesh} meshes, ${stat.clip} clips, ${stat.texture} textures, ${stat.other} other; ${stat.written} new files, ${mb(stat.bytes)} referenced${stat.failed ? `, ${stat.failed} FAILED` : ''}`);
  console.log(`data    : ${dataName} (${mb(data.length)}), viewer ${viewer ?? '(none)'}; pruned ${pr.removed} assets, ${pr.droppedData} old data files`);
  if (missingTop.length) console.log(`missing : ${missingTop.slice(0, 10).map(([k, c]) => `${k} (${c})`).join(', ')}${missingTop.length > 10 ? ` +${missingTop.length - 10} more` : ''}`);
  console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)} s -> ${path.resolve(outRoot)}`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('bake-roster.mjs')) {
  main().catch((e) => { console.error('bake-roster failed:', e.stack || e.message); process.exit(1); });
}
