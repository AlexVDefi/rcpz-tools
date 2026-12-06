// Interactive preview / adjust UI (Electron renderer, ES module).
// Live 3D preview + true 32px output for one icon, with per-item controls that
// save back to icons.config.json as overrides.

import { THREE, loadMesh, loadTexture, layoutIconScene } from '../renderWorker/renderCore.js';
import { applyDisplayPose, mountOnBone } from '../renderWorker/pose.js';

const ipc = window.ipc;
const $ = (id) => document.getElementById(id);

// --- boot overlay -------------------------------------------------------------
// The overlay is in the markup, so it is painted before this module even finishes
// loading. Main drives its text; we take it down once the first icon has rendered.
function bootMsg(msg) { const el = $('bootMsg'); if (el) el.textContent = msg; }
function showBoot(msg) {
  const b = $('boot');
  if (!b) return;
  b.classList.remove('hide', 'error');
  bootMsg(msg || 'Working…');
}
function hideBoot() { const b = $('boot'); if (b) b.classList.add('hide'); }
function bootError(msg) {
  const b = $('boot');
  if (!b) return;
  b.classList.remove('hide');
  b.classList.add('error');
  bootMsg(msg);
}
ipc.on('boot-status', (_e, msg) => bootMsg(msg));
ipc.on('boot-error', (_e, msg) => bootError(msg));

// --- persistent renderer for the big viewport ---
const view = $('view');
const renderer = new THREE.WebGLRenderer({ canvas: view, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(0x000000, 0);
renderer.setSize(480, 480, false);
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

let DEFAULTS = null;
let MEDIA_DIR = null;
let icons = [];
let cur = null;            // working params for the current icon
let copiedSettings = null; // session-only copy/paste buffer
let model = null, texture = null, tintMask = null, decalTex = null, prevMaterials = [];
let curClothing = null;    // resolved clothing render info (null for non-clothing icons)
let curIft = null;         // suggested IconsForTexture list when the script has none
let curIcon = null;
let curSlots = [];         // attachment slots for the current icon (weapons only)
let attachObjects = [];    // loaded { model, texture, parentAttachment, selfAttachment }

// Output sizes. The enabled set drives BOTH the live previews and what Batch writes.
const SIZES = [32, 64, 128, 256, 512];
const SS_CAP = 2048;       // never render a target bigger than this
const enabled = new Set([32]);
function enabledSizes() { return SIZES.filter((s) => enabled.has(s)); }
/** Supersample factor for a size, capped so the render target stays sane. */
function effSS(size) { return Math.max(1, Math.min(DEFAULTS.supersample, Math.floor(SS_CAP / size))); }

// --- helpers ---
// Worn views are framed for the right-handed rig, so they skip the game's flip.
const effMirror = (p, clothing) => (clothing && clothing.mode === 'worn' ? !p.mirror : !!p.mirror);
// The worn rig faces +Z once loaded.
const VIEWS = { iso: { pitch: 30, yaw: 45 }, front: { pitch: 0, yaw: 0 } };
function viewOf(p, clothing) {
  const v = p.view || (clothing && clothing.mode === 'worn' && clothing.wornKind !== 'static' ? 'front' : 'iso');
  return VIEWS[v] || VIEWS.iso;
}
const decalParam = (clothing, tex) => (clothing && clothing.decal && tex ? { texture: tex, rect: clothing.decal.rect } : null);
// Painted-on garments leave faint texels on the rest of the body atlas (hands, feet).
const alphaCutOf = (clothing) => (clothing && clothing.mode === 'worn' && clothing.wornKind === 'composite' ? 0.5 : undefined);
function layoutParams() {
  const v = curClothing ? viewOf(cur, curClothing) : { pitch: 30, yaw: 45 };
  return {
    pitch: v.pitch, yaw: v.yaw,
    extraYaw: cur.extraYaw, extraPitch: cur.extraPitch, extraRoll: cur.extraRoll,
    doubleSide: cur.doubleSide, leftHanded: effMirror(cur, curClothing),
    lighting: { ambient: cur.ambient, keyDir: cur.keyDir, keyColour: cur.keyColour },
    attachments: attachObjects,
    tint: curClothing ? cur.tint : undefined,
    tintMask: curClothing ? tintMask : null,
    decal: decalParam(curClothing, decalTex),
    alphaCut: alphaCutOf(curClothing),
  };
}
function postOptsFor(p, size, clothing = null) {
  return { outSize: size, downscale: p.downscale, mirror: effMirror(p, clothing), padding: p.padding, despeckle: alphaCutOf(clothing) !== undefined };
}
function status(msg, ok = true) { const s = $('status'); s.textContent = msg; s.style.color = ok ? '#7c9' : '#e88'; }

// --- rendering ---
let postTimer = null;
function scheduleRender() {
  drawViewport();
  if (postTimer) clearTimeout(postTimer);
  postTimer = setTimeout(updateOutput, 120);
}

function drawViewport() {
  if (!model) return;
  // The engine's X-flip is applied in post (sharp .flop()); mirror the canvas so the
  // big preview matches the actual output orientation.
  view.style.transform = cur && effMirror(cur, curClothing) ? 'scaleX(-1)' : '';
  for (const m of prevMaterials) m.dispose();
  const { scene, camera, materials } = layoutIconScene(model, texture, layoutParams());
  prevMaterials = materials;
  renderer.setRenderTarget(null);
  renderer.clear();
  renderer.render(scene, camera);
  scene.userData._cam = camera; // keep for output pass
  lastScene = scene; lastCam = camera;
}

let lastScene = null, lastCam = null;

const targetCache = new Map();
function getTarget(S) {
  let t = targetCache.get(S);
  if (!t) {
    t = new THREE.WebGLRenderTarget(S, S, {
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true,
    });
    targetCache.set(S, t);
  }
  return t;
}
/** Render a scene to an offscreen SxS target and read back raw RGBA. */
function readScene(scene, cam, S) {
  const t = getTarget(S);
  renderer.setRenderTarget(t);
  renderer.clear();
  renderer.render(scene, cam);
  const rgba = new Uint8Array(S * S * 4);
  renderer.readRenderTargetPixels(t, 0, 0, S, S, rgba);
  renderer.setRenderTarget(null);
  return rgba;
}

/** Refresh every enabled live output from the current scene. */
async function updateOutput() {
  if (!lastScene) return;
  for (const size of enabledSizes()) {
    const S = size * effSS(size);
    const rgba = readScene(lastScene, lastCam, S);
    try {
      const dataUrl = await ipc.invoke('post-process', { rgba, width: S, height: S, opts: postOptsFor(cur, size, curClothing) });
      const img = document.querySelector(`#outputs img[data-size="${size}"]`);
      if (img) img.src = dataUrl;
    } catch (e) { status('post-process failed: ' + e.message, false); }
  }
}

// Solid grayscale backdrop behind the outputs, so icons can be judged against any
// background brightness. Purely a viewing aid: it is never baked into the PNG.
function applyOutBg() {
  const v = parseInt($('outBg').value, 10);
  const c = `rgb(${v},${v},${v})`;
  $('outBgV').textContent = String(v);
  for (const img of document.querySelectorAll('#outputs img')) {
    img.style.backgroundColor = c;
    img.parentElement.style.backgroundColor = c;
  }
}

/** One preview box per enabled size, each shown at true 1:1 (never scaled). */
function buildOutputs() {
  const c = $('outputs');
  c.innerHTML = '';
  for (const s of enabledSizes()) {
    const box = document.createElement('div'); box.className = 'outbox';
    const frame = document.createElement('div'); frame.className = 'frame';
    const img = document.createElement('img'); img.dataset.size = String(s);
    img.addEventListener('load', () => {
      img.style.width = img.naturalWidth + 'px';
      img.style.height = img.naturalHeight + 'px';
    });
    frame.appendChild(img); box.appendChild(frame);
    const cap = document.createElement('small'); cap.textContent = `${s}x${s}`;
    box.appendChild(cap); c.appendChild(box);
  }
  applyOutBg();
}

function buildSizeRow() {
  const row = $('sizeRow');
  row.innerHTML = '<span style="color:#9aa">sizes:</span> ';
  for (const s of SIZES) {
    const lab = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = enabled.has(s);
    cb.addEventListener('change', () => {
      if (cb.checked) enabled.add(s); else enabled.delete(s);
      if (!enabled.size) { enabled.add(32); buildSizeRow(); } // never leave it empty
      buildOutputs(); refreshBatchUI(); scheduleRender();
    });
    lab.appendChild(cb); lab.appendChild(document.createTextNode(' ' + s));
    row.appendChild(lab);
  }
}

/** The mod writes a single icon PNG, so it needs one chosen size. */
function refreshIconSizes() {
  const sel = $('iconSize'); const prev = sel.value;
  sel.innerHTML = '';
  for (const s of enabledSizes()) {
    const o = document.createElement('option'); o.value = String(s); o.textContent = `${s}x${s}`;
    sel.appendChild(o);
  }
  if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  updateDestHint();
}

function updateDestHint() {
  const sz = $('iconSize').value || '32';
  $('iconSize').disabled = !$('namingItem').checked;
  const where = $('destMod').checked ? '<mod>/media/textures' : '<folder>';
  $('destHint').textContent = $('namingItem').checked
    ? `writes ${where}/Item_<icon>.png at ${sz}x${sz}`
    : `writes ${where}/<icon>_<size>.png for each enabled size (${enabledSizes().join(', ')})`;
}

// --- load an icon ---
async function loadIcon(icon) {
  status('loading ' + icon + ' ...');
  const info = await ipc.invoke('get-icon', icon);
  if (info.error) { status(info.error, false); return; }
  curIcon = icon;
  $('iconSelect').value = icon;
  syncIconListSelection(icon);
  const p = info.params;
  cur = {
    extraYaw: p.extraYaw ?? 0, extraPitch: p.extraPitch ?? 0, extraRoll: p.extraRoll ?? 0,
    padding: p.padding ?? DEFAULTS.padding, mirror: p.mirror ?? true, doubleSide: p.doubleSide ?? true,
    flipY: p.flipY ?? DEFAULTS.flipY ?? true,
    downscale: p.downscale ?? DEFAULTS.downscale,
    ambient: (p.ambient ?? DEFAULTS.ambient).slice(), keyDir: (p.keyDir ?? DEFAULTS.keyDir).slice(),
    keyColour: (p.keyColour ?? DEFAULTS.keyColour).slice(),
    model: p.model || null,
    attachments: { ...(info.attachments || {}) },
    clothingMode: p.clothingMode ?? null, textureChoice: p.textureChoice ?? 0,
    tint: (p.tint ?? [1, 1, 1]).slice(), gender: p.gender ?? 'male', view: p.view ?? null,
    armAngle: p.armAngle ?? 30, legAngle: p.legAngle ?? 3, decal: p.decal ?? null,
  };
  curClothing = info.clothing || null;
  curIft = info.suggestedIconsForTexture || null;
  curSlots = info.slots || [];
  $('modelName').textContent = info.modelName || '-';
  $('meshName').textContent = info.meshFile.split(/[\\/]/).pop();
  $('detailItem').textContent = info.itemNames && info.itemNames.length ? info.itemNames.join(', ') : '-';
  $('detailIcon').textContent = info.icon || icon;
  $('detailMesh').textContent = info.meshName || '-';
  $('detailTexture').textContent = info.textureName || '-';
  await loadMeshTexture(info.meshFile, info.meshFormat, info.textureFile, curClothing);
  syncControls();
  buildClothingUI();
  buildAttachUI();
  refreshBatchUI();
  await applyAttachments();
  status('loaded ' + icon);   // the Attachments tab badge already shows the slot count
}

// assimp's glb keeps the game's UV orientation, so worn meshes read it the other way up
function effFlipY(p, clothing) {
  const f = p.flipY ?? true;
  return clothing && clothing.mode === 'worn' ? !f : f;
}

/** Load a mesh; worn garments get the display pose, rigid accessories their attach bone. */
async function loadClothingAware(meshFile, meshFormat, clothing, p) {
  const mesh = await loadMesh(meshFile, meshFormat);
  if (!clothing || clothing.mode !== 'worn') return mesh;
  if (clothing.rig) {
    const rig = mountOnBone(await loadMesh(clothing.rig.meshFile, clothing.rig.meshFormat), mesh, clothing.rig.bone);
    if (!rig) return mesh;
    applyDisplayPose(rig, p);
    return rig;
  }
  if (clothing.skinned) applyDisplayPose(mesh, p);
  return mesh;
}

async function loadMeshTexture(meshFile, meshFormat, textureFile, clothing = null) {
  model = await loadClothingAware(meshFile, meshFormat, clothing, cur);
  if (texture) texture.dispose();
  if (tintMask) { tintMask.dispose(); tintMask = null; }
  if (decalTex) { decalTex.dispose(); decalTex = null; }
  const flip = effFlipY(cur, clothing);
  texture = textureFile ? await loadTexture(textureFile, flip) : null;
  if (clothing && clothing.tintMaskFile) tintMask = await loadTexture(clothing.tintMaskFile, flip);
  if (clothing && clothing.decal) decalTex = await loadTexture(clothing.decal.textureFile, flip);
}

// --- clothing ---
const MODE_LABEL = { ground: 'ground model', worn: 'worn, no body' };
const KIND_HINT = {
  mesh: 'Worn: the garment mesh on a bodiless rig in an A-pose.',
  composite: 'Worn: this garment is painted on the body, so only the painted part of a skinless body is drawn.',
  static: 'Worn: a rigid accessory mesh, shown as-is.',
};
const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
const unhex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

function buildClothingUI() {
  const grp = $('clothingGrp');
  if (!curClothing) { grp.style.display = 'none'; return; }
  grp.style.display = '';
  const sum = curClothing.summary;
  const worn = curClothing.mode === 'worn';
  const mode = $('clMode');
  mode.innerHTML = '';
  for (const m of sum.modes) {
    const o = document.createElement('option'); o.value = m; o.textContent = MODE_LABEL[m]; mode.appendChild(o);
  }
  mode.value = curClothing.mode;
  mode.disabled = sum.modes.length < 2;
  const tex = $('clTexture');
  tex.innerHTML = '';
  sum.textureChoices.forEach((name, i) => {
    const o = document.createElement('option'); o.value = String(i); o.textContent = name.split(/[\\/]/).pop(); o.title = name; tex.appendChild(o);
  });
  tex.value = String(curClothing.textureChoice);
  $('clTextureRow').style.display = sum.textureChoices.length > 1 ? '' : 'none';
  const dsel = $('clDecal');
  dsel.innerHTML = '<option value="">(none)</option>';
  for (const n of sum.decals) { const o = document.createElement('option'); o.value = n; o.textContent = n; dsel.appendChild(o); }
  dsel.value = curClothing.decal ? curClothing.decal.name : '';
  $('clDecalRow').style.display = sum.decals.length ? '' : 'none';
  $('clTint').value = hex(cur.tint);
  $('clGender').value = curClothing.gender;
  $('clGenderRow').style.display = worn && sum.hasFemale ? '' : 'none';
  $('clView').value = cur.view || '';
  const posable = worn && curClothing.skinned;
  $('clArmRow').style.display = posable ? '' : 'none';
  $('clLegRow').style.display = posable ? '' : 'none';
  $('clArm').value = cur.armAngle; $('clArmV').textContent = String(cur.armAngle);
  $('clLeg').value = cur.legAngle; $('clLegV').textContent = String(cur.legAngle);
  const hints = [];
  if (worn) hints.push(KIND_HINT[curClothing.wornKind] || '');
  else if (sum.modes.includes('worn')) hints.push('Ground: the dropped-item model the game draws on the floor.');
  if (!worn && curClothing.decal) hints.push('The game leaves the print off the floor model; it is added here for the icon.');
  if (sum.decals.length > 1) hints.push('The game rolls a random print from the group per item; the icon shows the one picked here.');
  if (sum.allowTint) hints.push("The game multiplies this icon by the garment's random tint, so keep it white.");
  if (curClothing.tintMaskFile) hints.push("Tint goes through the texture's TINT overlay, like in game.");
  $('clHint').textContent = hints.filter(Boolean).join(' ');
  $('clIft').style.display = curIft ? '' : 'none';
  if (curIft) $('clIftLine').value = `IconsForTexture = ${curIft.join(';')},`;
}

/** Re-resolve the garment for the current mode/texture/gender and reload its assets. */
async function reloadClothing() {
  if (!curClothing) return;
  const sel = { clothingMode: cur.clothingMode, textureChoice: cur.textureChoice, gender: cur.gender, decal: cur.decal };
  const res = await ipc.invoke('resolve-clothing', { icon: curIcon, sel });
  if (res.error) { status(res.error, false); return; }
  curClothing = res;
  $('meshName').textContent = res.meshFile.split(/[\\/]/).pop();
  $('detailMesh').textContent = res.meshName || '-';
  $('detailTexture').textContent = res.textureName || '-';
  await loadMeshTexture(res.meshFile, res.meshFormat, res.textureFile, res);
  buildClothingUI();
  scheduleRender();
}

function wireClothing() {
  const change = (fn) => async () => { fn(); markDirty(); await reloadClothing(); };
  $('clMode').addEventListener('change', change(() => { cur.clothingMode = $('clMode').value; }));
  $('clTexture').addEventListener('change', change(() => { cur.textureChoice = parseInt($('clTexture').value, 10) || 0; }));
  $('clDecal').addEventListener('change', change(() => { cur.decal = $('clDecal').value; }));
  $('clGender').addEventListener('change', change(() => { cur.gender = $('clGender').value; }));
  $('clView').addEventListener('change', () => { cur.view = $('clView').value || null; markDirty(); scheduleRender(); });
  $('clTint').addEventListener('input', () => { cur.tint = unhex($('clTint').value); markDirty(); scheduleRender(); });
  $('clIftCopy').addEventListener('click', () => { $('clIftLine').select(); document.execCommand('copy'); status('copied the IconsForTexture line'); });
  $('clTintReset').addEventListener('click', () => { cur.tint = [1, 1, 1]; $('clTint').value = '#ffffff'; markDirty(); scheduleRender(); });
  const pose = (id, key) => $(id).addEventListener('input', () => {
    cur[key] = parseFloat($(id).value);
    $(id + 'V').textContent = String(cur[key]);
    if (model && curClothing && (curClothing.skinned || curClothing.rig)) applyDisplayPose(model, cur);
    markDirty(); scheduleRender();
  });
  pose('clArm', 'armAngle');
  pose('clLeg', 'legAngle');
}

// --- attachments (weapon parts) ---
function showTab(name) {
  const panel = $('settingsPanel');
  for (const t of panel.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.tab === name);
  for (const p of panel.querySelectorAll('.tabpane')) p.classList.toggle('active', p.dataset.tab === name);
}

function buildAttachUI() {
  const tab = $('attachTab'), rows = $('attachRows');
  rows.innerHTML = '';
  const renderable = curSlots.filter((s) => s.options.some((o) => o.available));
  if (!renderable.length) {           // non-weapon: hide the tab entirely
    tab.style.display = 'none';
    const active = $('settingsPanel').querySelector('.tab.active');
    if (active && active.dataset.tab === 'attach') showTab('adjust');
    return;
  }
  tab.style.display = '';
  $('attachCount').textContent = `(${renderable.length})`;

  for (const s of renderable) {
    const row = document.createElement('div');
    row.className = 'arow';
    const lab = document.createElement('label');
    lab.textContent = s.slot;
    const sel = document.createElement('select');
    const none = document.createElement('option');
    none.value = ''; none.textContent = '(none)';
    sel.appendChild(none);
    for (const o of s.options.filter((x) => x.available)) {
      const op = document.createElement('option');
      op.value = o.partType; op.textContent = o.partType;
      sel.appendChild(op);
    }
    sel.value = cur.attachments[s.slot] || '';
    row.classList.toggle('off', !sel.value);
    sel.addEventListener('change', async () => {
      if (sel.value) cur.attachments[s.slot] = sel.value; else delete cur.attachments[s.slot];
      row.classList.toggle('off', !sel.value);
      markDirty();
      await applyAttachments();
    });
    row.appendChild(lab); row.appendChild(sel);
    rows.appendChild(row);
  }
}

/** Ask main for the attachment specs, load their meshes/textures, re-render. */
async function applyAttachments() {
  for (const a of attachObjects) if (a.texture) a.texture.dispose();
  attachObjects = [];
  const sel = cur.attachments || {};
  if (Object.keys(sel).length) {
    status('loading attachments ...');
    const res = await ipc.invoke('resolve-attachments', { icon: curIcon, selection: sel });
    for (const w of (res.warnings || [])) status(w, false);
    for (const spec of (res.specs || [])) {
      attachObjects.push({
        model: await loadMesh(spec.meshFile, spec.meshFormat),
        texture: spec.textureFile ? await loadTexture(spec.textureFile, cur.flipY ?? true) : null,
        parentAttachment: spec.parentAttachment, selfAttachment: spec.selfAttachment,
      });
    }
  }
  scheduleRender();
  status(`${attachObjects.length} attachment(s)`);
}

function setAllAttachments(on) {
  cur.attachments = {};
  if (on) {
    for (const s of curSlots) {
      const first = s.options.find((o) => o.available);
      if (first) cur.attachments[s.slot] = first.partType;
    }
  }
  buildAttachUI();
  markDirty();
  applyAttachments();
}

// --- controls wiring ---
const ranges = [
  ['extraYaw', 'extraYaw', 0], ['extraPitch', 'extraPitch', 0], ['extraRoll', 'extraRoll', 0],
  ['padding', 'padding', 3],
];
function syncControls() {
  for (const [id, key, dp] of ranges) { $(id).value = cur[key]; $(id + 'V').textContent = Number(cur[key]).toFixed(dp); }
  $('mirror').checked = !!cur.mirror;
  $('doubleSide').checked = !!cur.doubleSide;
  $('flipY').checked = !!cur.flipY;
  $('downscale').value = cur.downscale;
  $('ambient').value = cur.ambient[0]; $('ambientV').textContent = cur.ambient[0].toFixed(2);
  $('keyBright').value = cur.keyColour[0]; $('keyBrightV').textContent = cur.keyColour[0].toFixed(2);
  $('keyX').value = cur.keyDir[0]; $('keyXV').textContent = cur.keyDir[0].toFixed(1);
  $('keyY').value = cur.keyDir[1]; $('keyYV').textContent = cur.keyDir[1].toFixed(1);
  $('keyZ').value = cur.keyDir[2]; $('keyZV').textContent = cur.keyDir[2].toFixed(1);
  $('modelOverride').value = cur.model || '';
}

function wire() {
  for (const [id, key, dp] of ranges) {
    $(id).addEventListener('input', () => { cur[key] = parseFloat($(id).value); $(id + 'V').textContent = Number(cur[key]).toFixed(dp); markDirty(); scheduleRender(); });
  }
  $('mirror').addEventListener('change', () => { cur.mirror = $('mirror').checked; markDirty(); scheduleRender(); });
  $('doubleSide').addEventListener('change', () => { cur.doubleSide = $('doubleSide').checked; markDirty(); scheduleRender(); });
  $('flipY').addEventListener('change', () => {
    cur.flipY = $('flipY').checked;
    if (texture) { texture.flipY = effFlipY(cur, curClothing); texture.needsUpdate = true; }
    if (tintMask) { tintMask.flipY = effFlipY(cur, curClothing); tintMask.needsUpdate = true; }
    if (decalTex) { decalTex.flipY = effFlipY(cur, curClothing); decalTex.needsUpdate = true; }
    for (const a of attachObjects) {
      if (a.texture) { a.texture.flipY = cur.flipY; a.texture.needsUpdate = true; }
    }
    markDirty(); scheduleRender();
  });
  $('downscale').addEventListener('change', () => { cur.downscale = $('downscale').value; markDirty(); scheduleRender(); });
  $('ambient').addEventListener('input', () => { const v = parseFloat($('ambient').value); cur.ambient = [v, v, v]; $('ambientV').textContent = v.toFixed(2); markDirty(); scheduleRender(); });
  $('keyBright').addEventListener('input', () => { const v = parseFloat($('keyBright').value); cur.keyColour = [v, v, v]; $('keyBrightV').textContent = v.toFixed(2); markDirty(); scheduleRender(); });
  for (const [id, idx] of [['keyX', 0], ['keyY', 1], ['keyZ', 2]]) {
    $(id).addEventListener('input', () => { cur.keyDir[idx] = parseFloat($(id).value); $(id + 'V').textContent = cur.keyDir[idx].toFixed(1); markDirty(); scheduleRender(); });
  }
  // per-slider reset: click a value label to restore that control's default
  const resets = [
    ['ambientV', () => { cur.ambient = (DEFAULTS.ambient || [0.6, 0.6, 0.6]).slice(); }],
    ['keyBrightV', () => { cur.keyColour = (DEFAULTS.keyColour || [0.5, 0.5, 0.5]).slice(); }],
    ['keyXV', () => { cur.keyDir[0] = (DEFAULTS.keyDir || [0, -2, 5])[0]; }],
    ['keyYV', () => { cur.keyDir[1] = (DEFAULTS.keyDir || [0, -2, 5])[1]; }],
    ['keyZV', () => { cur.keyDir[2] = (DEFAULTS.keyDir || [0, -2, 5])[2]; }],
    ['extraYawV', () => { cur.extraYaw = 0; }], ['extraPitchV', () => { cur.extraPitch = 0; }],
    ['extraRollV', () => { cur.extraRoll = 0; }], ['paddingV', () => { cur.padding = DEFAULTS.padding ?? 0.03; }],
  ];
  for (const [valId, reset] of resets) {
    const v = $(valId); if (!v) continue;
    v.style.cursor = 'pointer'; v.title = 'click to reset to default';
    v.addEventListener('click', () => { reset(); syncControls(); markDirty(); scheduleRender(); });
  }
  $('iconSelect').addEventListener('change', () => loadIcon($('iconSelect').value));
  $('prevBtn').addEventListener('click', () => step(-1));
  $('nextBtn').addEventListener('click', () => step(1));
  $('resetBtn').addEventListener('click', () => loadIcon(curIcon));
  $('saveBtn').addEventListener('click', save);
  $('applyModel').addEventListener('click', applyModelOverride);
  $('copySettings').addEventListener('click', copyCurrentSettings);
  $('pasteSettings').addEventListener('click', pasteCopiedSettings);
  $('applyToMesh').addEventListener('click', applyCurrentSettingsToMesh);
  $('applyFramingAll').addEventListener('click', applyFramingToAll);
  $('attachAll').addEventListener('click', () => setAllAttachments(true));
  $('attachNone').addEventListener('click', () => setAllAttachments(false));
  $('outBg').addEventListener('input', applyOutBg); // viewing aid; no re-render needed
  $('openMod').addEventListener('click', openMod);
  $('gameDirBtn').addEventListener('click', chooseGameDir);

  wireClothing();

  $('attachTab').addEventListener('click', () => {
    const open = $('attachTab').classList.contains('active');
    showTab(open ? 'adjust' : 'attach');
  });

  $('openBatch').addEventListener('click', openBatch);
  $('closeBatch').addEventListener('click', closeBatch);
  $('batchBackdrop').addEventListener('click', closeBatch);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeBatch(); return; }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.target && e.target.closest && e.target.closest('input, select, textarea, button')) return;
    if ($('batchDrawer').classList.contains('open')) return;
    e.preventDefault();
    step(e.key === 'ArrowLeft' ? -1 : 1);
  });
  $('runBatch').addEventListener('click', generate);
  $('cancelBatch').addEventListener('click', () => {
    cancelRequested = true;
    $('cancelBatch').disabled = true;
    $('cancelBatch').textContent = 'Cancelling\u2026';
  });
  $('destMod').addEventListener('change', updateDestHint);
  $('destFolder').addEventListener('change', updateDestHint);
  $('namingItem').addEventListener('change', updateDestHint);
  $('namingSized').addEventListener('change', updateDestHint);
  $('iconSize').addEventListener('change', updateDestHint);
  $('browseOut').addEventListener('click', async () => {
    const f = await ipc.invoke('choose-folder');
    if (f) { $('destPath').value = f; $('destFolder').checked = true; updateDestHint(); }
  });
}

let dirty = false;
function markDirty() { dirty = true; $('dirtyFlag').textContent = '● unsaved'; }
function clearDirty() { dirty = false; $('dirtyFlag').textContent = ''; }

const COPY_SETTING_KEYS = [
  'extraYaw', 'extraPitch', 'extraRoll',
  'padding', 'mirror', 'doubleSide', 'flipY', 'downscale',
  'ambient', 'keyDir', 'keyColour',
  'clothingMode', 'gender', 'view', 'armAngle', 'legAngle',
];

const APPLY_ALL_KEYS = [
  'extraYaw', 'extraPitch', 'extraRoll',
  'padding', 'mirror', 'doubleSide', 'downscale',
  'ambient', 'keyDir', 'keyColour',
];

function copyCurrentSettings() {
  if (!cur) return;
  copiedSettings = currentSettingsSnapshot();
  $('pasteSettings').disabled = false;
  status('settings copied from ' + curIcon);
}

function currentSettingsSnapshot() {
  const snapshot = {};
  for (const key of COPY_SETTING_KEYS) {
    const value = cur[key];
    snapshot[key] = Array.isArray(value) ? value.slice() : value;
  }
  return snapshot;
}

function pasteCopiedSettings() {
  if (!cur || !copiedSettings) return;
  for (const key of COPY_SETTING_KEYS) {
    const value = copiedSettings[key];
    cur[key] = Array.isArray(value) ? value.slice() : value;
  }
  if (copiedSettings.clothingMode !== undefined && curClothing) reloadClothing();
  if (texture) { texture.flipY = effFlipY(cur, curClothing); texture.needsUpdate = true; }
  for (const a of attachObjects) {
    if (a.texture) { a.texture.flipY = cur.flipY; a.texture.needsUpdate = true; }
  }
  syncControls();
  markDirty();
  scheduleRender();
  status('settings pasted to ' + curIcon + '; save to config to keep them');
}

async function applyCurrentSettingsToMesh() {
  if (!cur || !curIcon) return;
  const res = await ipc.invoke('apply-to-mesh', { icon: curIcon, settings: currentSettingsSnapshot() });
  if (res && res.error) { status(res.error, false); return; }
  icons = res.icons;
  buildIconList();
  syncIconListSelection(curIcon);
  clearDirty();
  status(`applied settings to ${res.count} icon(s) using mesh ${res.meshName}`);
}

async function applyFramingToAll() {
  if (!cur) return;
  const ok = window.confirm(
    `Give every icon the rotation, framing and lighting of ${curIcon}?\n\n` +
    'Per-icon and per-mesh values for those settings are replaced. Clothing settings, model overrides and attachments stay as they are.'
  );
  if (!ok) return;
  const settings = {};
  for (const key of APPLY_ALL_KEYS) settings[key] = Array.isArray(cur[key]) ? cur[key].slice() : cur[key];
  const res = await ipc.invoke('apply-framing-all', { settings });
  if (res && res.error) { status(res.error, false); return; }
  DEFAULTS = res.defaults;
  icons = res.icons;
  buildIconList();
  syncIconListSelection(curIcon);
  status(res.replaced
    ? `applied to all ${res.count} icons, replaced ${res.replaced} per-icon or per-mesh value(s)`
    : `applied to all ${res.count} icons; open another icon to see it`);
}

const VARIANT_ORDER = { base: 0, cooked: 1, burnt: 2, rotten: 3, cookedRotten: 4 };
const VARIANT_LABEL = { cooked: 'Cooked', burnt: 'Burnt', rotten: 'Rotten', cookedRotten: 'CookedRotten' };

function orderedIcons() {
  const groups = new Map();
  for (const it of icons) {
    const key = it.baseIcon || it.icon;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  const ordered = [];
  for (const [, entries] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    entries.sort((a, b) =>
      (VARIANT_ORDER[a.variant] ?? 99) - (VARIANT_ORDER[b.variant] ?? 99) || a.icon.localeCompare(b.icon));
    ordered.push(...entries);
  }
  return ordered;
}

function buildIconSelect() {
  const sel = $('iconSelect');
  sel.innerHTML = '';
  const groups = new Map();
  for (const it of icons) {
    const key = it.baseIcon || it.icon;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  for (const [, entries] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    entries.sort((a, b) =>
      (VARIANT_ORDER[a.variant] ?? 99) - (VARIANT_ORDER[b.variant] ?? 99) || a.icon.localeCompare(b.icon));
    for (const it of entries) {
      const option = document.createElement('option');
      option.value = it.icon;
      option.textContent = it.variant && it.variant !== 'base' ? `\u00a0\u00a0${it.icon}` : it.icon;
      sel.appendChild(option);
    }
  }
}

function buildIconList() {
  const list = $('iconList');
  if (!list) return;
  list.innerHTML = '';
  const groups = new Map();
  for (const it of icons) {
    const key = it.baseIcon || it.icon;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }

  for (const [, entries] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const group = document.createElement('div');
    group.className = 'icon-group';
    entries.sort((a, b) =>
      (VARIANT_ORDER[a.variant] ?? 99) - (VARIANT_ORDER[b.variant] ?? 99) || a.icon.localeCompare(b.icon));

    for (const it of entries) {
      const row = document.createElement('div');
      row.className = 'icon-row' + (it.variant && it.variant !== 'base' ? ' variant' : '');
      row.dataset.icon = it.icon;
      row.title = it.icon;

      const check = document.createElement('input');
      check.type = 'checkbox';
      applyConfiguredState(check, it);
      check.addEventListener('click', (e) => e.stopPropagation());
      check.addEventListener('change', async (e) => {
        e.stopPropagation();
        const res = await ipc.invoke('set-configured', { icon: it.icon, configured: check.checked });
        if (res && res.error) { applyConfiguredState(check, it); status(res.error, false); return; }
        it.configured = check.checked;
        applyConfiguredState(check, it);
      });

      const name = document.createElement('span');
      name.className = 'icon-name';
      name.textContent = it.variant && it.variant !== 'base'
        ? (VARIANT_LABEL[it.variant] || it.icon.slice(it.baseIcon.length).replace(/^_/, '') || it.icon)
        : it.icon;
      row.appendChild(check);
      row.appendChild(name);
      row.addEventListener('click', () => loadIcon(it.icon));
      group.appendChild(row);
    }
    list.appendChild(group);
  }
  syncIconListSelection(curIcon);
}

function applyConfiguredState(check, entry) {
  check.checked = !!entry.configured;
  check.indeterminate = !entry.configured && !!entry.inherited;
  check.classList.toggle('inherited', check.indeterminate);
  check.title = entry.configured
    ? 'Configured specifically for this icon'
    : entry.inherited
      ? `Uses settings shared by mesh: ${entry.meshName || ''}`
      : 'Mark as configured';
}

function syncIconListSelection(icon) {
  let selected = null;
  for (const row of document.querySelectorAll('.icon-row')) {
    const on = !!icon && row.dataset.icon === icon;
    row.classList.toggle('selected', on);
    if (on) selected = row;
  }
  if (selected) selected.scrollIntoView({ block: 'nearest' });
}

function setIconConfiguredInList(icon, configured) {
  const entry = icons.find((it) => it.icon === icon);
  if (entry) entry.configured = configured;
  for (const row of document.querySelectorAll('.icon-row')) {
    if (row.dataset.icon !== icon) continue;
    const check = row.querySelector('input[type=checkbox]');
    if (check && entry) applyConfiguredState(check, entry);
  }
}

function step(d) {
  const sel = $('iconSelect');
  let i = sel.selectedIndex + d;
  while (i >= 0 && i < sel.options.length && sel.options[i].disabled) i += d;
  if (i < 0 || i >= sel.options.length) return;
  sel.selectedIndex = i;
  loadIcon(sel.value);
}

async function applyModelOverride() {
  const name = $('modelOverride').value.trim();
  if (!name) { cur.model = null; markDirty(); return; }
  status('resolving model ' + name + ' ...');
  const res = await ipc.invoke('resolve-override', { model: name });
  if (res.error) { status(res.error, false); return; }
  cur.model = name;
  $('modelName').textContent = name;
  $('meshName').textContent = res.meshFile.split(/[\\/]/).pop();
  $('detailMesh').textContent = res.meshName || '-';
  $('detailTexture').textContent = res.textureName || '-';
  curClothing = null;
  buildClothingUI();
  await loadMeshTexture(res.meshFile, res.meshFormat, res.textureFile);
  markDirty(); scheduleRender(); status('applied model ' + name);
}

// Build the minimal override object (only values that differ from defaults).
function buildOverride() {
  const o = {};
  const d = DEFAULTS;
  if (cur.extraYaw) o.extraYaw = cur.extraYaw;
  if (cur.extraPitch) o.extraPitch = cur.extraPitch;
  if (cur.extraRoll) o.extraRoll = cur.extraRoll;
  if (cur.padding !== d.padding) o.padding = cur.padding;
  if (cur.mirror !== d.mirror) o.mirror = cur.mirror;
  if (cur.doubleSide !== d.doubleSide) o.doubleSide = cur.doubleSide;
  if (cur.flipY !== d.flipY) o.flipY = cur.flipY;
  if (cur.downscale !== d.downscale) o.downscale = cur.downscale;
  if (JSON.stringify(cur.ambient) !== JSON.stringify(d.ambient)) o.ambient = cur.ambient;
  if (JSON.stringify(cur.keyDir) !== JSON.stringify(d.keyDir)) o.keyDir = cur.keyDir;
  if (JSON.stringify(cur.keyColour) !== JSON.stringify(d.keyColour)) o.keyColour = cur.keyColour;
  if (cur.model) o.model = cur.model;
  if (cur.attachments && Object.keys(cur.attachments).length) o.attachments = { ...cur.attachments };
  if (curClothing) {
    for (const k of ['clothingMode', 'textureChoice', 'gender', 'view', 'armAngle', 'legAngle', 'decal']) {
      if (cur[k] !== (d[k] ?? null)) o[k] = cur[k];
    }
    if (JSON.stringify(cur.tint) !== JSON.stringify(d.tint || [1, 1, 1])) o.tint = cur.tint;
  }
  return o;
}

async function save() {
  const override = buildOverride();
  const res = await ipc.invoke('save-config', { icon: curIcon, override, markConfigured: true });
  if (res.error) { status(res.error, false); return; }
  setIconConfiguredInList(curIcon, true);
  clearDirty();
  status('saved override for ' + curIcon + ' -> ' + res.file);
}

// --- batch: render any icon, independent of the current preview state ---
/** Loads an icon's own assets and returns a ready scene (caller must dispose). */
async function buildSceneFor(info) {
  const p = info.params;
  const cl = info.clothing;
  const flipY = effFlipY(p, cl);
  const mdl = await loadClothingAware(info.meshFile, info.meshFormat, cl, p);
  const tex = info.textureFile ? await loadTexture(info.textureFile, flipY) : null;
  const mask = cl && cl.tintMaskFile ? await loadTexture(cl.tintMaskFile, flipY) : null;
  const decal = cl && cl.decal ? await loadTexture(cl.decal.textureFile, flipY) : null;
  const v = cl ? viewOf(p, cl) : { pitch: p.pitch, yaw: p.yaw };

  const atts = [];
  const sel = info.attachments || {};
  if (Object.keys(sel).length) {
    const res = await ipc.invoke('resolve-attachments', { icon: info.icon, selection: sel });
    for (const a of (res.specs || [])) {
      atts.push({
        model: await loadMesh(a.meshFile, a.meshFormat),
        texture: a.textureFile ? await loadTexture(a.textureFile, flipY) : null,
        parentAttachment: a.parentAttachment, selfAttachment: a.selfAttachment,
      });
    }
  }

  const { scene, camera, materials } = layoutIconScene(mdl, tex, {
    pitch: v.pitch, yaw: v.yaw, extraYaw: p.extraYaw, extraPitch: p.extraPitch, extraRoll: p.extraRoll,
    doubleSide: p.doubleSide, leftHanded: effMirror(p, cl),
    lighting: { ambient: p.ambient, keyDir: p.keyDir, keyColour: p.keyColour },
    attachments: atts,
    tint: cl ? p.tint : undefined, tintMask: mask, alphaCut: alphaCutOf(cl), decal: decalParam(cl, decal),
  });
  const dispose = () => {
    for (const m of materials) m.dispose();
    if (tex) tex.dispose();
    if (mask) mask.dispose();
    if (decal) decal.dispose();
    for (const a of atts) if (a.texture) a.texture.dispose();
  };
  return { scene, camera, dispose, params: p, clothing: cl };
}

// ---- batch drawer ----
let batchRunning = false, cancelRequested = false;

function refreshBatchUI() {
  const chips = $('batchSizes');
  chips.innerHTML = '';
  for (const s of enabledSizes()) {
    const c = document.createElement('span');
    c.className = 'chip';
    c.textContent = s + '\u00d7' + s;
    chips.appendChild(c);
  }
  $('scopeOneLbl').textContent = curIcon ? `This icon (${curIcon})` : 'This icon';
  $('scopeModifiedLbl').textContent = `All Modified Icons (${icons.filter((it) => it.configured || it.inherited).length})`;
  $('scopeAllLbl').textContent = `All icons (${icons.length})`;
  refreshIconSizes();
}

function openBatch() {
  refreshBatchUI();
  $('batchDrawer').classList.add('open');
  $('batchDrawer').setAttribute('aria-hidden', 'false');
  $('batchBackdrop').classList.add('open');
}

function closeBatch() {
  if (batchRunning) return;          // don't hide a run in progress
  $('batchDrawer').classList.remove('open');
  $('batchDrawer').setAttribute('aria-hidden', 'true');
  $('batchBackdrop').classList.remove('open');
}

/**
 * Render one icon or all icons using the independently selected destination and
 * naming format.
 */
async function generate() {
  const scope = $('scopeOne').checked ? 'one' : ($('scopeModified').checked ? 'modified' : 'all');
  const bs = $('buildStatus'), bar = $('batchBar');
  const setBar = (f) => { bar.style.width = Math.round(f * 100) + '%'; };
  batchRunning = true; cancelRequested = false;
  $('runBatch').disabled = true; $('cancelBatch').disabled = false;
  setBar(0);
  try {
    const sizes = enabledSizes();
    if (!sizes.length) { bs.style.color = '#e88'; bs.textContent = 'enable at least one size'; return; }
    const toMod = $('destMod').checked;
    const itemNaming = $('namingItem').checked;
    const folder = $('destPath').value.trim();
    if (!toMod && !folder) { bs.style.color = '#e88'; bs.textContent = 'choose an output folder'; return; }
    if (dirty) await save(); // the saved config drives the render

    const iconList = scope === 'one'
      ? [curIcon]
      : scope === 'modified'
        ? icons.filter((it) => it.configured || it.inherited).map((it) => it.icon)
        : (await ipc.invoke('build-plan')).map((x) => x.icon);
    if (!iconList.length) { bs.style.color = '#e88'; bs.textContent = 'no modified icons to generate'; return; }
    const iconSize = parseInt($('iconSize').value, 10) || sizes[0];
    const outDir = toMod ? `${MEDIA_DIR}/textures` : folder;

    const jobs = [];
    for (const icon of iconList) {
      if (itemNaming) jobs.push({ icon, size: iconSize, outPath: `${outDir}/Item_${icon}.png` });
      else for (const sz of sizes) jobs.push({ icon, size: sz, outPath: `${outDir}/${icon}_${sz}.png` });
    }

    const exists = await ipc.invoke('check-exists', jobs.map((j) => j.outPath));
    const overwrite = $('overwrite').checked;
    const todo = jobs.filter((j, i) => overwrite || !exists[i]);
    const skipped = jobs.length - todo.length;
    if (!todo.length) { bs.style.color = '#7c9'; bs.textContent = `nothing to do (${skipped} already exist; tick overwrite)`; return; }

    // group by icon so each icon's assets load once
    const byIcon = new Map();
    for (const j of todo) { if (!byIcon.has(j.icon)) byIcon.set(j.icon, []); byIcon.get(j.icon).push(j); }

    let done = 0, failed = 0, n = 0;
    outer:
    for (const [icon, js] of byIcon) {
      let sc = null;
      try {
        const info = await ipc.invoke('get-icon', icon);
        if (info.error) throw new Error(info.error);
        sc = await buildSceneFor(info);
        for (const j of js) {
          if (cancelRequested) { sc.dispose(); sc = null; break outer; }
          n++;
          bs.style.color = '#9aa';
          bs.textContent = `${icon} @${j.size}  (${n}/${todo.length})`;
          setBar(n / todo.length);
          await new Promise((r) => setTimeout(r, 0)); // let the UI paint
          const S = j.size * effSS(j.size);
          const rgba = readScene(sc.scene, sc.camera, S);
          await ipc.invoke('write-png', {
            rgba, width: S, height: S, opts: postOptsFor(sc.params, j.size, sc.clothing), outPath: j.outPath,
          });
          done++;
        }
      } catch (e) { failed += js.length; n += js.length; console.error('[generate]', icon, e); }
      finally { if (sc) sc.dispose(); }
    }
    setBar(1);
    const where = toMod ? MEDIA_DIR + '/textures' : folder;
    bs.style.color = failed ? '#e88' : '#7c9';
    bs.textContent = cancelRequested
      ? `cancelled after ${done} written`
      : `${done} written, ${failed} failed, ${skipped} skipped -> ${where}`;
    await loadIcon(curIcon); // restore the preview
  } finally {
    batchRunning = false; cancelRequested = false;
    $('runBatch').disabled = false;
    $('cancelBatch').disabled = true;
    $('cancelBatch').textContent = 'Cancel';
  }
}

/** Show whether a Project Zomboid install is configured (vanilla assets). */
function setGameDirBadge(dir) {
  const b = $('gameDirBtn');
  b.textContent = dir ? 'Game folder ✓' : 'Game folder …';
  b.title = dir
    ? `Project Zomboid: ${dir}
Click to change.`
    : 'No Project Zomboid install set. Vanilla assets that mods reuse will not resolve. Click to set it.';
  b.style.borderColor = dir ? '' : '#8a6d3b';
}

/** Pick the Project Zomboid install; it is remembered across runs. */
async function chooseGameDir() {
  const res = await ipc.invoke('choose-game-dir');
  if (!res || res.canceled) return;
  if (res.error) { status(res.error, false); return; }
  showBoot('Re-indexing assets…');
  setGameDirBadge(res.gameDir);
  icons = res.icons;
  const sel = $('iconSelect');
  const keep = sel.value;
  buildIconSelect();
  buildIconList();
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  await loadIcon(sel.value || (icons[0] && icons[0].icon));
  hideBoot();
  status('game folder set; assets re-resolved');
}

/** Point the UI at a different mod folder. */
async function openMod() {
  const res = await ipc.invoke('open-mod');
  if (!res || res.canceled) return;
  if (res.error) { status(res.error, false); return; }
  showBoot('Reading mod…');
  DEFAULTS = res.defaults; MEDIA_DIR = res.mediaDir; icons = res.icons;
  $('modLabel').textContent = res.modPath;
  const sel = $('iconSelect');
  buildIconSelect();
  buildIconList();
  clearDirty();
  $('buildStatus').textContent = '';
  if (icons.length) {
    const first = orderedIcons()[0];
    sel.value = first.icon;
    await loadIcon(first.icon);
  }
  else { curSlots = []; buildAttachUI(); status('no renderable icons in that mod', false); }
  hideBoot();
}

// --- boot (main signals when the mod is picked and indexed) ---
async function boot() {
  const data = await ipc.invoke('get-data');
  DEFAULTS = data.defaults; MEDIA_DIR = data.mediaDir; icons = data.icons;
  $('modLabel').textContent = data.modPath;
  setGameDirBadge(data.gameDir);
  const sel = $('iconSelect');
  buildIconSelect();
  buildIconList();
  icons = orderedIcons();
  wire();
  buildSizeRow();
  buildOutputs();
  refreshBatchUI();
  applyOutBg();
  if (icons.length) {
    let idx = 0;
    if (data.startIcon) { const i = icons.findIndex((it) => it.icon === data.startIcon); if (i >= 0) idx = i; }
    sel.value = icons[idx].icon;
    bootMsg(`Loading ${icons[idx].icon}…`);
    await loadIcon(icons[idx].icon);
    await updateOutput();          // don't drop the overlay before pixels exist
  } else status('no renderable icons found for this mod', false);
  hideBoot();
  setTimeout(() => ipc.send('ui-ready'), 300); // signal for debug capture
}

ipc.on('boot-ready', () => { boot().catch((e) => bootError(String(e && e.message || e))); });
