import { parseScriptText, prop } from './script-parser.js';
import { pzTxtMeshToGlb } from './pz-txt-mesh.js';

const vec3 = (s) => { const p = String(s || '').trim().split(/\s+/).map(Number); return [p[0] || 0, p[1] || 0, p[2] || 0]; };
const bare = (n) => String(n || '').split('.').pop().trim();
const sourceMod = (index, si) => index.sources?.[si]?.modName || null;

function prettyName(name) {
  return String(name).replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function facetOf(name) {
  if (/burnt|smashed|wreck|crash/i.test(name)) return 'Wrecks';
  if (/trailer/i.test(name)) return 'Trailers';
  if (/police|sheriff|ranger|ambulance|fire|state|military|prison/i.test(name)) return 'Emergency & service';
  if (/van|truck|pickup|suv|offroad|stepvan/i.test(name)) return 'Trucks & vans';
  return 'Cars';
}

const emptyAcc = () => ({ model: { file: null, scale: 1, offset: [0, 0, 0], rotate: [0, 0, 0] }, skins: [], wheels: new Map(), parts: new Map(), restLength: 0.2, stiffness: 20, travelCm: 500, forced: null, carModelName: null });

const globRe = (pattern) => new RegExp(`^${String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');

function loadPart(acc, block, id) {
  const part = acc.parts.get(id) || { wheel: null, modelFile: null, modelScale: 1, modelOffset: [0, 0, 0], modelRotate: [0, 0, 0] };
  const w = prop(block, 'wheel'); if (w) part.wheel = w.trim();
  for (const c of block.children) {
    if (c.type !== 'model') continue;
    const f = prop(c, 'file'); if (f) part.modelFile = f.trim();
    const s = prop(c, 'scale'); if (s) part.modelScale = parseFloat(s) || 1;
    if (prop(c, 'offset')) part.modelOffset = vec3(prop(c, 'offset'));
    if (prop(c, 'rotate')) part.modelRotate = vec3(prop(c, 'rotate'));
  }
  acc.parts.set(id, part);
}

function copyWheels(from, to, pattern) { const re = globRe(pattern); for (const [id, w] of from.wheels) if (re.test(id)) to.wheels.set(id, { ...w, offset: [...w.offset] }); }
function copyParts(from, to, pattern) { const re = globRe(pattern); for (const [id, p] of from.parts) if (re.test(id)) to.parts.set(id, { ...p, modelOffset: [...(p.modelOffset || [0, 0, 0])], modelRotate: [...(p.modelRotate || [0, 0, 0])] }); }

/** One vehicle (or template) body merged the way VehicleScript.Load does, with templates already resolved. */
function loadInto(acc, block, ctx, depth) {
  if (depth > 8) return;
  for (const v of block.props.get('template!') || []) { const t = ctx.templates.get(bare(v).toLowerCase()); if (t) loadInto(acc, t.block, ctx, depth + 1); }
  for (const v of block.props.get('template') || []) {
    const ss = v.split('/').map((s) => s.trim());
    const t = ctx.resolvedTemplate(ss[0], depth + 1); if (!t) continue;
    if (ss.length === 1) { copyWheels(t, acc, '*'); copyParts(t, acc, '*'); }
    else if (ss[1] === 'wheel' && ss[2]) copyWheels(t, acc, ss[2]);
    else if (ss[1] === 'part' && ss[2]) copyParts(t, acc, ss[2]);
  }
  const rest = prop(block, 'suspensionRestLength'); if (rest) acc.restLength = parseFloat(rest) || acc.restLength;
  const k = parseFloat(prop(block, 'suspensionStiffness')); if (k > 0) acc.stiffness = k;
  const travel = parseFloat(prop(block, 'maxSuspensionTravelCm')); if (travel >= 0) acc.travelCm = travel;
  const forced = prop(block, 'forcedColor'); if (forced) { const h = forced.trim().split(/\s+/).map(Number); if (h.length >= 3 && h.every(Number.isFinite)) acc.forced = h.slice(0, 3); }
  const cm = prop(block, 'carModelName'); if (cm) acc.carModelName = cm.trim();
  for (const c of block.children) {
    if (c.type === 'model' && !c.name) {
      const f = prop(c, 'file'); if (f) acc.model.file = f.trim();
      const s = prop(c, 'scale'); if (s) acc.model.scale = parseFloat(s) || 1;
      if (prop(c, 'offset')) acc.model.offset = vec3(prop(c, 'offset'));
      if (prop(c, 'rotate')) acc.model.rotate = vec3(prop(c, 'rotate'));
    } else if (c.type === 'skin') {
      const t = prop(c, 'texture'); if (t && t.trim()) acc.skins.push(t.trim());
    } else if (c.type === 'wheel' && c.name) {
      const w = acc.wheels.get(c.name) || { offset: [0, 0, 0], radius: 0.5, width: 0.4, front: false };
      if (prop(c, 'offset')) w.offset = vec3(prop(c, 'offset'));
      if (prop(c, 'radius')) w.radius = parseFloat(prop(c, 'radius')) || w.radius;
      if (prop(c, 'width')) w.width = parseFloat(prop(c, 'width')) || w.width;
      if (prop(c, 'front')) w.front = String(prop(c, 'front')).trim().toLowerCase() === 'true';
      acc.wheels.set(c.name, w);
    } else if (c.type === 'part' && c.name) {
      if (c.name.includes('*')) { const re = globRe(c.name); for (const id of [...acc.parts.keys()]) if (re.test(id)) loadPart(acc, c, id); }
      else loadPart(acc, c, c.name);
    }
  }
}

/** Every placeable vehicle the loaded scripts define, mods first (same first-wins layering as items). */
export function listVehicles(index) {
  const templates = new Map(), vehicles = [], models = new Map(), seen = new Set();
  for (const f of index.scriptFiles) {
    const hasVehicle = /\bvehicle\s/i.test(f.text), hasModel = /\bmodel\s/i.test(f.text);
    if (!hasVehicle && !hasModel) continue;
    let blocks; try { blocks = parseScriptText(f.text); } catch { continue; }
    for (const mod of blocks) {
      if (mod.type !== 'module') continue;
      for (const b of mod.children) {
        if (b.type === 'model' && b.name) {
          const k = b.name.toLowerCase();
          if (!models.has(k)) models.set(k, { mesh: prop(b, 'mesh') || null, texture: prop(b, 'texture') || null, scale: parseFloat(prop(b, 'scale')) || 1, invertX: String(prop(b, 'invertX') || '').trim().toLowerCase() === 'true' });
        } else if (b.type === 'template' && /^vehicle\s+/i.test(b.name)) {
          const name = b.name.replace(/^vehicle\s+/i, '').trim(), k = name.toLowerCase();
          if (!templates.has(k)) templates.set(k, { name, block: b });
        } else if (b.type === 'vehicle' && b.name) {
          const key = `${mod.name}.${b.name}`;
          if (seen.has(key.toLowerCase())) continue;
          seen.add(key.toLowerCase());
          vehicles.push({ key, name: b.name, module: mod.name, block: b, isMod: f.isMod, sourceIndex: f.sourceIndex });
        }
      }
    }
  }
  const resolved = new Map();
  const ctx = {
    templates,
    resolvedTemplate(name, depth) {
      const k = bare(name).toLowerCase();
      if (resolved.has(k)) return resolved.get(k);
      const t = templates.get(k); if (!t) return null;
      resolved.set(k, null);
      const acc = emptyAcc(); loadInto(acc, t.block, ctx, depth); resolved.set(k, acc);
      return acc;
    },
  };
  const out = [];
  for (const v of vehicles) {
    const acc = emptyAcc();
    loadInto(acc, v.block, ctx, 0);
    const body = acc.model.file ? models.get(bare(acc.model.file).toLowerCase()) : null;
    if (!body || !body.mesh) continue;
    const wheels = [];
    for (const [id, w] of acc.wheels) {
      const part = [...acc.parts.values()].find((p) => p.wheel === id && p.modelFile);
      const file = part?.modelFile || 'Vehicles_Wheel';
      const wm = models.get(bare(file).toLowerCase());
      if (wm && wm.mesh) wheels.push({ id, ...w, mesh: wm.mesh, texture: wm.texture, meshScale: wm.scale, invertX: wm.invertX,
        partScale: part?.modelScale ?? 1, partOffset: part?.modelOffset ?? [0, 0, 0], partRotate: part?.modelRotate ?? [0, 0, 0] });
    }
    out.push({
      key: v.key, name: v.name, module: v.module, label: prettyName(v.name), facet: v.isMod ? 'Modded' : facetOf(v.name),
      nameKey: acc.carModelName || v.name, isMod: v.isMod, modName: sourceMod(index, v.sourceIndex),
      body: { mesh: body.mesh, texture: body.texture, meshScale: body.scale, invertX: body.invertX },
      scale: acc.model.scale, offset: acc.model.offset, rotate: acc.model.rotate,
      skins: acc.skins.length ? acc.skins : (body.texture ? [body.texture] : []),
      wheels, restLength: acc.restLength, stiffness: acc.stiffness, travelCm: acc.travelCm, forced: acc.forced,
    });
  }
  out.sort((a, b) => a.facet.localeCompare(b.facet) || a.label.localeCompare(b.label));
  return out;
}

/** IGUI_VehicleName<carModelName|name> -> English display name, mods first. */
export async function loadVehicleNames(ctx) {
  const names = new Map();
  for (const src of ctx.resolver.sources) {
    for (const rel of ['media/lua/shared/translate/en/ig_ui.json', 'media/lua/shared/translate/en/ig_ui_en.txt']) {
      const real = await ctx.resolver.realPathIn(src, rel); if (!real) continue;
      let text; try { text = await src.readText(real); } catch { continue; }
      const re = /"?IGUI_VehicleName([A-Za-z0-9_]+)"?\s*[:=]\s*"((?:\\.|[^"\\])*)"/g;
      let m;
      while ((m = re.exec(text))) { const k = m[1].toLowerCase(); if (!names.has(k)) names.set(k, m[2].replace(/\\"/g, '"')); }
    }
  }
  return names;
}

/** The game's random paint for a freshly spawned vehicle (BaseVehicle.doVehicleColor), as [h, s, v]. */
export function randomVehiclePaint(v, rnd = Math.random) {
  if (v.forced) return [...v.forced];
  const r = (a, b) => a + (b - a) * rnd();
  const roll = Math.floor(rnd() * 100);
  if (roll < 20) return [r(0, 0.03), r(0.85, 1), r(0.55, 0.85)];
  if (roll < 32) return [r(0.55, 0.61), r(0.85, 1), r(0.65, 0.75)];
  if (roll < 67) return [0.15, r(0, 0.1), r(0.7, 0.8)];
  if (roll < 89) return [r(0, 1), r(0, 0.1), r(0.1, 0.25)];
  return [r(0, 1), r(0.6, 0.75), r(0.3, 0.7)];
}

async function meshGlb(ctx, mesh) {
  const m = await ctx.resolver.resolveMesh(mesh);
  if (!m) throw new Error(`vehicle mesh not found: ${mesh}`);
  const bytes = await m.src.readBytes(m.realPath);
  if (m.format === 'txt') return pzTxtMeshToGlb(new TextDecoder().decode(bytes), bare(mesh));
  if (m.unsupported) throw new Error(`vehicle mesh ${mesh} is an unsupported ${m.format}`);
  return ctx.converter.convertToGlb(bytes, m.format);
}

async function textureBytes(ctx, name) {
  if (!name) return null;
  const hit = await ctx.resolver.resolveTexture(name);
  return hit ? hit.src.readBytes(hit.realPath) : null;
}

/** Meshes, textures and part placement for one vehicle, in PZ units (BaseVehicle.updateTransform on a car settled on its springs).
 *  VehicleScript.Loaded() has already multiplied the model and wheel offsets by the model scale before updateTransform reads them. */
export async function resolveVehicle(ctx, v, skin = 0) {
  const S = v.scale, o = v.offset, root = [-o[0] * S, o[1] * S, o[2] * S];
  const sag = Math.min(9.8 / (4 * (v.stiffness || 20)), (v.travelCm ?? 500) * S / 100); // bullet's raycast springs at rest under the car's own weight
  const bs = S * v.body.meshScale, bodyMesh = await ctx.resolver.resolveMesh(v.body.mesh);
  const body = {
    glb: await meshGlb(ctx, v.body.mesh), texture: await textureBytes(ctx, v.skins[skin] ?? v.skins[0] ?? v.body.texture),
    pos: [root[0], root[1] - sag, root[2]], rot: v.rotate, scale: [bs * (v.body.invertX ? -1 : 1), bs, bs],
    turn: !!bodyMesh && bodyMesh.format !== 'txt', // a converted fbx/x body faces the other way to the txt wheels and the script offsets
  };
  const glbs = new Map(), texs = new Map(), wheels = [];
  for (const w of v.wheels) {
    if (!glbs.has(w.mesh)) glbs.set(w.mesh, await meshGlb(ctx, w.mesh).catch(() => null));
    if (!texs.has(w.texture)) texs.set(w.texture, await textureBytes(ctx, w.texture));
    const glb = glbs.get(w.mesh); if (!glb) continue;
    const ws = S * (w.partScale ?? 1) * w.meshScale, po = w.partOffset ?? [0, 0, 0];
    wheels.push({
      id: w.id, glb, texture: texs.get(w.texture),
      pos: [root[0] - (w.offset[0] + po[0]) * S, root[1] + (w.offset[1] + po[1]) * S, root[2] + (w.offset[2] + po[2]) * S],
      rot: w.partRotate ?? [0, 0, 0],
      scale: [ws * (w.invertX ? -1 : 1), ws, ws],
    });
  }
  return { key: v.key, skin, body, wheels };
}
