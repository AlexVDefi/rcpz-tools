'use strict';

const fs = require('fs');
const { lookup, resolveMesh, resolveTexture } = require('./vfs');

const BODY_MESH = { male: 'Skinned/MaleBody', female: 'Skinned/FemaleBody' };

function scalar(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  const v = m ? m[1].trim() : '';
  return v.toLowerCase() === 'null' ? '' : v;
}
function scalarAll(xml, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g');
  const out = []; let m;
  while ((m = re.exec(xml))) { const v = m[1].trim(); if (v && v.toLowerCase() !== 'null') out.push(v); }
  return out;
}
const boolTag = (xml, tag) => scalar(xml, tag).toLowerCase() === 'true';

/** Parse a clothingItems/<name>.xml from the vfs, or null when the item has no XML. */
function readClothingItem(vfs, name) {
  if (!name) return null;
  const file = lookup(vfs, `media/clothing/clothingitems/${String(name).toLowerCase()}.xml`);
  if (!file) return null;
  let xml;
  try { xml = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const maleModel = scalar(xml, 'm_MaleModel');
  const femaleModel = scalar(xml, 'm_FemaleModel');
  const isStatic = boolTag(xml, 'm_Static');
  return {
    name, file, maleModel, femaleModel, isStatic,
    kind: !maleModel && !femaleModel ? 'composite' : (isStatic ? 'static' : 'mesh'),
    attachBone: scalar(xml, 'm_AttachBone') || null,
    textureChoices: scalarAll(xml, 'textureChoices'),
    baseTextures: scalarAll(xml, 'm_BaseTextures'),
    allowTint: boolTag(xml, 'm_AllowRandomTint'),
    decalGroup: scalar(xml, 'm_DecalGroup') || null,
  };
}

const decalGroupCache = new WeakMap();
/** ClothingDecals.init: every clothingDecals.xml, a mod's group replacing a same-named vanilla one. */
function decalGroups(vfs) {
  if (decalGroupCache.has(vfs)) return decalGroupCache.get(vfs);
  const groups = new Map();
  for (const layer of vfs.layers) {
    const file = layer.get('media/clothing/clothingdecals.xml');
    if (!file) continue;
    let xml;
    try { xml = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const flat = xml.replace(/<group>\s*([^<\s][^<]*?)\s*<\/group>/g, '<groupRef>$1</groupRef>');
    for (const m of flat.matchAll(/<group>([\s\S]*?)<\/group>/g)) {
      const name = scalar(m[1], 'name');
      if (!name || groups.has(name.toLowerCase())) continue;
      groups.set(name.toLowerCase(), { decals: scalarAll(m[1], 'decal'), groups: scalarAll(m[1], 'groupRef') });
    }
  }
  decalGroupCache.set(vfs, groups);
  return groups;
}

/** Decal names a group can roll, nested groups flattened (ClothingDecalGroup.getRandomDecal). */
function listDecals(vfs, groupName, seen = new Set()) {
  const key = String(groupName || '').toLowerCase();
  if (!key || seen.has(key)) return [];
  seen.add(key);
  const g = decalGroups(vfs).get(key);
  if (!g) return [];
  return [...g.decals, ...g.groups.flatMap((n) => listDecals(vfs, n, seen))];
}

/** A decal placed at x/y/width/height in a 256x256 space over the base texture (TextureCombiner). */
function resolveDecal(vfs, name) {
  if (!name) return null;
  const file = lookup(vfs, `media/clothing/clothingdecals/${String(name).toLowerCase()}.xml`);
  if (!file) return null;
  let xml;
  try { xml = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const num = (tag) => parseInt(scalar(xml, tag), 10);
  const d = { name, texture: scalar(xml, 'texture'), x: num('x'), y: num('y'), width: num('width'), height: num('height') };
  if (!d.texture || !(d.x >= 0) || !(d.y >= 0) || !(d.width > 0) || !(d.height > 0)) return null;
  d.textureFile = resolveTexture(vfs, d.texture);
  // the combiner's y counts up from the bottom; rect is top-left based, as fractions of the image
  d.rect = [d.x / 256, 1 - (d.y + d.height) / 256, d.width / 256, d.height / 256];
  return d.textureFile ? d : null;
}

/** The decal an icon shows: the configured one, none for '', else the group's first. */
function pickDecal(vfs, ci, wanted) {
  if (wanted === '' || !ci.decalGroup) return null;
  const names = listDecals(vfs, ci.decalGroup);
  const name = names.find((n) => n.toLowerCase() === String(wanted || '').toLowerCase()) || names.find((n) => resolveDecal(vfs, n));
  return name ? resolveDecal(vfs, name) : null;
}

/** Texture + TINT overlay for a ground model: its own texture, else the garment's chosen one. */
function groundSurface(vfs, rec, textureChoice = 0) {
  const tex = resolveClothingTexture(vfs, rec.clothing, textureChoice);
  const own = !rec.textureFromClothing;
  const useChoice = !own && tex && tex.file;
  const textureName = useChoice ? tex.name : rec.textureName;
  return {
    textureName,
    textureFile: useChoice ? tex.file : rec.textureFile,
    tintMaskFile: useChoice ? tex.tintMaskFile : (textureName ? resolveTexture(vfs, `${textureName}TINT`) : null),
  };
}

/** The textures IconsForTexture indexes into: several base textures win over texture choices (InventoryItem.getIcon). */
function textureOptions(ci) {
  if (ci.baseTextures.length > 1) return ci.baseTextures;
  return ci.textureChoices.length ? ci.textureChoices : ci.baseTextures;
}

/** Resolve the chosen texture plus its optional `<tex>TINT.png` mask (ItemModelRenderer). */
function resolveClothingTexture(vfs, ci, choice = 0) {
  const opts = textureOptions(ci);
  if (!opts.length) return null;
  const idx = Math.max(0, Math.min(opts.length - 1, choice | 0));
  const name = opts[idx];
  const file = resolveTexture(vfs, name);
  if (!file) return { name, file: null, tintMaskFile: null, index: idx };
  const tintMaskFile = resolveTexture(vfs, `${String(name).replace(/\.png$/i, '')}TINT`);
  return { name, file, tintMaskFile, index: idx };
}

/** Worn assets: a skinned garment, the bare body wearing only a painted-on garment, or a rigid accessory. */
function resolveWorn(vfs, ci, gender = 'male') {
  if (ci.kind === 'composite') {
    const mesh = resolveMesh(vfs, BODY_MESH[gender] || BODY_MESH.male);
    if (!mesh || mesh.unsupported) return { error: `body mesh ${BODY_MESH[gender]} not found (set the game folder)` };
    return { kind: 'composite', meshFile: mesh.file, meshFormat: mesh.format, meshName: BODY_MESH[gender], skinned: true };
  }
  const modelName = gender === 'female' ? (ci.femaleModel || ci.maleModel) : (ci.maleModel || ci.femaleModel);
  const mesh = resolveMesh(vfs, modelName);
  if (!mesh || mesh.unsupported) return { error: `worn mesh not found: ${modelName}` };
  const out = { kind: ci.kind, meshFile: mesh.file, meshFormat: mesh.format, meshName: modelName, skinned: ci.kind === 'mesh' };
  if (ci.kind === 'static' && ci.attachBone) {
    const body = resolveMesh(vfs, BODY_MESH[gender] || BODY_MESH.male);
    if (body && !body.unsupported) out.rig = { meshFile: body.file, meshFormat: body.format, bone: ci.attachBone };
  }
  return out;
}

/** UI summary of a garment: what can be rendered and which textures it offers. */
function clothingSummary(vfs, ci, hasGround) {
  const worn = resolveWorn(vfs, ci, 'male');
  return {
    name: ci.name, kind: ci.kind,
    modes: [hasGround && 'ground', !worn.error && 'worn'].filter(Boolean),
    textureChoices: textureOptions(ci),
    hasFemale: ci.kind === 'composite' || (!!ci.femaleModel && ci.femaleModel !== ci.maleModel),
    allowTint: ci.allowTint,
    wornError: worn.error || null,
    decals: ci.decalGroup ? listDecals(vfs, ci.decalGroup).filter((n) => resolveDecal(vfs, n)) : [],
  };
}

module.exports = {
  readClothingItem, textureOptions, resolveClothingTexture, resolveWorn, clothingSummary,
  listDecals, resolveDecal, pickDecal, groundSurface, BODY_MESH,
};
