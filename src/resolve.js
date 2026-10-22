'use strict';

const fs = require('fs');
const path = require('path');
const { parseScriptText, walkBlocks, prop } = require('./scriptParser');
const { buildVfs, resolveMesh, resolveTexture } = require('./vfs');
const { readClothingItem, resolveClothingTexture, textureOptions } = require('./clothing');

const MODEL_FIELD_PRIORITY_DEFAULT = ['WorldStaticModel', 'WeaponSprite', 'StaticModel'];

/** "0.0000 0.1659 -0.3877" -> [0, 0.1659, -0.3877] */
function parseVec3(s) {
  if (!s) return [0, 0, 0];
  const p = s.trim().split(/\s+/).map(Number);
  return [p[0] || 0, p[1] || 0, p[2] || 0];
}

/** Script names may be module-qualified ("Base.Foo"); models are keyed bare. */
function stripModule(n) { return String(n).includes('.') ? String(n).split('.').pop() : String(n); }

/** Conventional inventory-icon suffixes implied by an item's food parameters. */
function foodVariantSuffixes(isCookable, daysFresh) {
  const hasDaysFresh = daysFresh !== undefined && daysFresh !== '' &&
    Number.isFinite(Number(daysFresh));
  const out = [];
  if (isCookable) out.push(['cooked', 'Cooked'], ['burnt', 'Burnt']);
  if (hasDaysFresh) out.push(['rotten', 'Rotten']);
  if (isCookable && hasDaysFresh) out.push(['cookedRotten', 'CookedRotten']);
  return out;
}

/**
 * Parse one `ModelWeaponPart = <partType> <modelName> <attachmentNameSelf> <attachmentParent>`
 * line, as the game does: whitespace separated, "none" means null, and a bare name
 * is qualified with the declaring module.
 */
function parseModelWeaponPart(line) {
  const ss = String(line).trim().split(/\s+/);
  if (ss.length < 2) return null;
  const nz = (v) => (v && v.toLowerCase() !== 'none' ? v : null);
  return { partType: ss[0], modelName: ss[1], attachSelf: nz(ss[2]), attachParent: nz(ss[3]) };
}

/** "clothes/x/ridingboots_black", ".._brown" -> ["Black", "Brown"]: texture basenames minus their shared prefix. */
function distinctSuffixes(textures) {
  const bases = textures.map((t) => String(t).split(/[\\/]/).pop().replace(/[^\w]/g, ''));
  let n = 0;
  while (bases.length > 1 && bases.every((b) => b.length > n && b[n].toLowerCase() === bases[0][n].toLowerCase())) n++;
  if (!bases.every((b) => b.length === n || b[n] === '_')) n = bases[0].lastIndexOf('_', n - 1) + 1;
  return bases.map((b) => {
    const s = b.slice(n).replace(/^_+/, '');
    return s ? s[0].toUpperCase() + s.slice(1) : 'Default';
  });
}

/** Recursively list files under dir (returns absolute paths). Missing dir -> []. */
function listFilesRecursive(dir) {
  const out = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFilesRecursive(p));
    else out.push(p);
  }
  return out;
}

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

/** A version-named mod subdirectory: "42", "42.13", "41.78". */
const VERSION_DIR = /^\d+(\.\d+)*$/;

/** Compare "42.13" > "42.12" > "42" numerically, segment by segment. */
function compareVersionNames(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Version-named subdirectories of `abs` that actually ship a media/ folder. */
function versionDirsOf(abs) {
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => e.isDirectory() && VERSION_DIR.test(e.name) && isDir(path.join(abs, e.name, 'media')))
    .map((e) => e.name)
    .sort(compareVersionNames);
}

function hasBareVersionDir(abs) {
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return false; }
  return entries.some((e) => e.isDirectory() && VERSION_DIR.test(e.name) && isFile(path.join(abs, e.name, 'mod.info')));
}

/**
 * Work out which directories make up a mod, the way the game does.
 *
 * A Build 42 mod root holds `common/` plus one or more version directories
 * (`42`, `42.13`, ...), with `mod.info` inside the version directory. The game
 * picks the highest version directory that its build supports, then reads
 * `common/media` first and the version's `media` second, so the version
 * directory overrides `common`. Older mods are flat: `<mod>/mod.info` + `<mod>/media`.
 *
 * Accepts the mod root (preferred, so `common/` is picked up), a version
 * directory, or any directory that simply contains `media/` (e.g. a game install).
 * Only `common` and version-named directories are ever considered, so unrelated
 * siblings -- stray `media/` folders, symlinks to a game install -- are ignored.
 *
 * @returns {{roots: string[], versionDir: string|null, commonDir: string|null}}
 *          `roots` are directories containing `media/`, highest priority first.
 */
function resolveModLayout(modPath) {
  const abs = path.resolve(modPath);
  const roots = [];
  let versionDir = null, commonDir = null;

  const addCommon = (base) => {
    const c = path.join(base, 'common');
    if (isDir(path.join(c, 'media'))) { commonDir = c; return true; }
    return false;
  };

  const versions = versionDirsOf(abs);
  if (versions.length) {
    // `abs` is a mod root: newest version wins, common sits underneath it
    versionDir = path.join(abs, versions[versions.length - 1]);
    roots.push(versionDir);
    if (addCommon(abs)) roots.push(commonDir);
    return { roots, versionDir, commonDir };
  }

  // A version dir holding only mod.info still makes this a Build 42 mod: the game reads common/ and never the leftover root media/.
  if (hasBareVersionDir(abs) && addCommon(abs)) {
    roots.push(commonDir);
    return { roots, versionDir, commonDir };
  }

  if (isDir(path.join(abs, 'media'))) {
    roots.push(abs);
    // `abs` may itself be a version dir -- pick up its sibling common/
    if (isFile(path.join(abs, 'mod.info')) && VERSION_DIR.test(path.basename(abs))) {
      if (addCommon(path.dirname(abs))) roots.push(commonDir);
      versionDir = abs;
    }
    return { roots, versionDir, commonDir };
  }

  // last resort: a bare `common/` with no version dir
  if (addCommon(abs)) roots.push(commonDir);
  return { roots, versionDir, commonDir };
}

/** Back-compat: the primary media dir (the one icons are written into). */
function findMediaDir(modPath) {
  const { roots } = resolveModLayout(modPath);
  if (!roots.length) return null;
  // prefer a root that already has textures/, else the highest-priority one
  const withTextures = roots.find((r) => isDir(path.join(r, 'media', 'textures')));
  return path.join(withTextures || roots[0], 'media');
}

/**
 * Scan a mod for item + model definitions and resolve each renderable item to a
 * mesh file + texture file.
 *
 * Assets are resolved exactly as the engine does, by their script-declared path
 * relative to `media/` (see vfs.js). `extraRoots` are additional directories that
 * contain a `media/` dir, searched AFTER the mod's own (so the mod always wins) --
 * typically the Project Zomboid install, for vanilla assets a mod reuses.
 *
 * @param {string} modPath
 * @param {{modelFieldPriority?: string[], extraRoots?: string[]}} [opts]
 */
function resolveMod(modPath, opts = {}) {
  const layout = resolveModLayout(modPath);
  if (!layout.roots.length) throw new Error(`Could not find a media/ directory under: ${modPath}`);
  const mediaDir = findMediaDir(modPath);

  // Extra roots get the same treatment, so a cross-mod root can be given as the
  // mod's parent folder and still contribute both its version dir and common/.
  const extraRoots = [];
  for (const r of (opts.extraRoots || [])) {
    const e = resolveModLayout(r);
    extraRoots.push(...(e.roots.length ? e.roots : [path.resolve(r)].filter(isDir)));
  }
  const vfs = buildVfs([...layout.roots, ...extraRoots]);

  // Parse scripts from every mod root, highest priority first: a version dir's
  // definition of an item or model wins over the same name in common/.
  const items = [];
  const seenItems = new Set();
  const models = new Map(); // lowercased model name -> {name, mesh, texture, scale, file}
  const scriptFiles = layout.roots
    .flatMap((r) => listFilesRecursive(path.join(r, 'media', 'scripts')))
    .filter((f) => f.toLowerCase().endsWith('.txt'));
  const addModel = (b, file) => {
    const key = b.name.toLowerCase();
    if (models.has(key)) return;
    const attachments = {};
    for (const c of b.children) {
      if (c.type !== 'attachment') continue;
      attachments[c.name] = {
        offset: parseVec3(prop(c, 'offset')),
        rotate: parseVec3(prop(c, 'rotate')),
        scale: parseFloat(prop(c, 'scale')) || 1,
      };
    }
    models.set(key, {
      name: b.name,
      mesh: prop(b, 'mesh'),
      texture: prop(b, 'texture'),
      scale: parseFloat(prop(b, 'scale')) || 1,
      attachments,
      file,
    });
  };
  for (const file of scriptFiles) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const blocks = parseScriptText(text);
    walkBlocks(blocks, (b) => {
      if (b.type === 'item') {
        const key = b.name.toLowerCase();
        if (seenItems.has(key)) return;   // version dir already defined it
        seenItems.add(key);
        items.push({ name: b.name, block: b, file });
      } else if (b.type === 'model') {
        addModel(b, file);
      }
    });
  }
  // Mods routinely point WorldStaticModel at vanilla model blocks (Shirt_Ground and co.).
  const MODEL_BLOCK = /^\s*model\s+\w/m;
  for (const file of extraRoots.flatMap((r) => listFilesRecursive(path.join(r, 'media', 'scripts')))) {
    if (!file.toLowerCase().endsWith('.txt')) continue;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (!MODEL_BLOCK.test(text)) continue;
    walkBlocks(parseScriptText(text), (b) => { if (b.type === 'model') addModel(b, file); });
  }

  const fieldPriority = opts.modelFieldPriority || MODEL_FIELD_PRIORITY_DEFAULT;
  const records = [];
  const unresolved = [];

  for (const it of items) {
    const icon = prop(it.block, 'Icon');
    // pick the first model field present, in priority order
    let modelField = null, modelName = null;
    for (const f of fieldPriority) {
      const v = prop(it.block, f);
      if (v) { modelField = f; modelName = v; break; }
    }
    const clothingItem = prop(it.block, 'ClothingItem');
    const clothing = clothingItem ? readClothingItem(vfs, stripModule(clothingItem)) : null;
    const listOf = (key) => String(prop(it.block, key) || '').split(';').map((s) => s.trim()).filter(Boolean);
    const perTexture = listOf('IconsForTexture');
    const byIndexModels = listOf('WorldStaticModelsByIndex');
    if (!modelName && byIndexModels.length) { modelField = 'WorldStaticModelsByIndex'; modelName = byIndexModels[0]; }
    if (!modelName && !clothing) continue; // no 3D model -> nothing to render

    const rec = {
      item: it.name, icon, modelField, modelName,
      baseIcon: icon, variant: 'base',
      isCookable: String(prop(it.block, 'IsCookable') || '').trim().toLowerCase() === 'true',
      daysFresh: prop(it.block, 'DaysFresh'),
      file: it.file,
      mesh: null, meshFile: null, meshFormat: null,
      textureName: null, textureFile: null, scale: 1,
      // weapon attachment points (empty for non-weapons)
      parts: (it.block.props.get('ModelWeaponPart') || []).map(parseModelWeaponPart).filter(Boolean),
      clothing,
      issues: [],
    };

    const applyModel = (r, name, texIndex) => {
      Object.assign(r, { modelName: name, mesh: null, meshFile: null, meshFormat: null, textureName: null, textureFile: null, textureFromClothing: false, scale: 1 });
      const model = name ? models.get(stripModule(name).toLowerCase()) : null;
      if (!name) { r.issues.push('no ground model (worn view only)'); return; }
      if (!model) { r.issues.push(`model block "${name}" not found`); return; }
      r.mesh = model.mesh;
      r.textureName = model.texture;
      r.scale = model.scale;
      const m = model.mesh ? resolveMesh(vfs, model.mesh) : null;
      if (m && !m.unsupported) { r.meshFile = m.file; r.meshFormat = m.format; }
      else if (m && m.unsupported) r.issues.push(`mesh "${model.mesh}" is a ${m.format} mesh (unsupported)`);
      else if (model.mesh) r.issues.push(`no mesh media/models_x/${model.mesh.toLowerCase()}.fbx|.x`);

      r.textureFile = model.texture ? resolveTexture(vfs, model.texture) : null;
      if (model.texture && !r.textureFile) r.issues.push(`no texture media/textures/${model.texture.toLowerCase()}.png`);
      // ItemModelRenderer: a clothing ground model without its own texture wears the garment's
      if (!model.texture && clothing) {
        const t = resolveClothingTexture(vfs, clothing, texIndex);
        r.textureName = t ? t.name : null;
        r.textureFile = t ? t.file : null;
        r.textureFromClothing = true;
        if (!r.textureFile) r.issues.push(`clothing item "${clothing.name}" has no resolvable texture`);
      }
    };
    applyModel(rec, modelName, 0);

    // InventoryItem.getIcon: IconsForTexture[i] is the icon for texture/model index i
    const perIndex = (texIcon, i, extra) => {
      const v = { ...rec, icon: texIcon, textureChoice: i, variantIndex: i, ...extra, issues: rec.issues.filter((s) => !/no Icon field|model block|no mesh|no texture|has no resolvable/.test(s)) };
      if (byIndexModels[i]) applyModel(v, byIndexModels[i], i);
      else if (rec.textureFromClothing) applyModel(v, modelName, i);
      return v;
    };
    if (perTexture.length) {
      perTexture.forEach((texIcon, i) => records.push(perIndex(texIcon, i, { baseIcon: texIcon })));
      if (!icon) continue;
    } else if (icon && clothing && textureOptions(clothing).length > 1) {
      // The game shows one icon for every texture here; these only take effect once the script lists them.
      const names = distinctSuffixes(textureOptions(clothing)).map((s, i) => `${icon}_${s || i + 1}`);
      const unique = names.map((n, i) => (names.indexOf(n) === i ? n : `${n}${i + 1}`));
      rec.suggestedIconsForTexture = unique;
      unique.forEach((n, i) => records.push(perIndex(n, i, {
        baseIcon: icon, variant: 'texture', generatedVariant: true, suggestedIconsForTexture: unique,
      })));
    }

    if (!icon) rec.issues.push('item has no Icon field');
    if (rec.issues.length) unresolved.push(rec);
    records.push(rec);
  }

  // Food-state inventory icons use the base Icon plus a conventional suffix.
  // Keep explicit item records first so a real item whose Icon happens to match
  // a generated variant wins during icon de-duplication.
  const variants = [];
  for (const rec of records) {
    if (!rec.icon) continue;
    for (const [variant, suffix] of foodVariantSuffixes(rec.isCookable, rec.daysFresh)) {
      const out = {
        ...rec,
        icon: `${rec.icon}${suffix}`,
        variant,
        generatedVariant: true,
        issues: rec.issues.slice(),
      };

      // Prefer an exact <base model><state> block so a state can change its mesh,
      // texture, scale, and attachments. Do not interpret state-specific item
      // fields or accept underscore/other naming variations.
      const variantModelName = rec.modelName ? `${stripModule(rec.modelName)}${suffix}` : null;
      const variantModel = variantModelName ? models.get(variantModelName.toLowerCase()) : null;
      if (variantModel) {
        const mesh = variantModel.mesh ? resolveMesh(vfs, variantModel.mesh) : null;
        const textureFile = variantModel.texture ? resolveTexture(vfs, variantModel.texture) : null;
        out.modelName = variantModel.name;
        out.modelField = 'model suffix';
        out.mesh = variantModel.mesh;
        out.meshFile = mesh && !mesh.unsupported ? mesh.file : null;
        out.meshFormat = mesh && !mesh.unsupported ? mesh.format : null;
        out.textureName = variantModel.texture;
        out.textureFile = textureFile;
        out.scale = variantModel.scale;
        if (!out.meshFile) out.issues.push(`exact variant model "${variantModel.name}" has no loadable mesh`);
        if (!out.textureFile) out.issues.push(`exact variant model "${variantModel.name}" has no texture`);
      } else {
        // Some state variants change only the texture and intentionally reuse
        // the base model. This fallback is also exact and has no underscore form.
        const variantTextureName = rec.textureName ? `${rec.textureName}${suffix}` : null;
        const variantTextureFile = variantTextureName ? resolveTexture(vfs, variantTextureName) : null;
        if (variantTextureFile) {
          out.textureName = variantTextureName;
          out.textureFile = variantTextureFile;
          out.modelField = 'texture suffix';
        } else {
          out.textureName = variantTextureName;
          out.textureFile = null;
          out.issues.push(`no exact ${variant} model or texture variant found`);
        }
      }
      if (out.issues.length) unresolved.push(out);
      variants.push(out);
    }
  }
  records.push(...variants);

  return { mediaDir, layout, roots: vfs.roots, records, unresolved, models, vfs, counts: {
    items: items.length, models: models.size,
    variants: variants.length,
    renderable: records.filter((r) => r.meshFile && r.textureFile && r.icon).length,
  } };
}

/**
 * Build the attachment slots for a weapon item record.
 *
 * Mirrors the game's placement maths:
 *   partTransform = A(parentAttachment) * A(selfAttachment)
 * where A = T(offset) * Rx * Ry * Rz * S(uniform scale). The part's own attachment
 * transform is composed directly, not inverted.
 * A part is only placeable if the PARENT model declares the named attachment.
 *
 * @returns {Array<{slot:string, parentAttachment:object|null, options:Array}>}
 */
function buildAttachmentSlots(rec, models, vfs) {
  if (!rec || !rec.parts || !rec.parts.length || !rec.modelName) return [];
  const parent = models.get(stripModule(rec.modelName).toLowerCase());
  if (!parent) return [];

  const slots = new Map();
  for (const p of rec.parts) {
    if (!p.attachParent) continue; // nothing to hang it on
    const parentAttachment = parent.attachments[p.attachParent] || null;

    const m = models.get(stripModule(p.modelName).toLowerCase());
    const mesh = m && m.mesh ? resolveMesh(vfs, m.mesh) : null;
    const meshFile = mesh && !mesh.unsupported ? mesh.file : null;
    const textureFile = m && m.texture ? resolveTexture(vfs, m.texture) : null;
    const selfAttachment = m && p.attachSelf ? (m.attachments[p.attachSelf] || null) : null;

    const missing = [];
    if (!parentAttachment) missing.push(`parent has no attachment "${p.attachParent}"`);
    if (!m) missing.push(`model "${p.modelName}" not found`);
    else {
      if (mesh && mesh.unsupported) missing.push(`mesh "${m.mesh}" is a ${mesh.format} mesh (unsupported)`);
      else if (!meshFile) missing.push(`no mesh media/models_x/${String(m.mesh).toLowerCase()}.fbx|.x`);
      if (!textureFile) missing.push(`no texture media/textures/${String(m.texture).toLowerCase()}.png`);
    }

    const option = {
      partType: stripModule(p.partType), modelName: stripModule(p.modelName),
      attachSelf: p.attachSelf, selfAttachment,
      meshFile, meshFormat: meshFile ? mesh.format : null,
      textureFile, available: missing.length === 0, missing,
    };
    if (!slots.has(p.attachParent)) slots.set(p.attachParent, { slot: p.attachParent, parentAttachment, options: [] });
    slots.get(p.attachParent).options.push(option);
  }
  return [...slots.values()];
}

module.exports = {
  resolveMod, findMediaDir, resolveModLayout, buildAttachmentSlots,
  parseModelWeaponPart, parseVec3, stripModule, foodVariantSuffixes, MODEL_FIELD_PRIORITY_DEFAULT,
};
