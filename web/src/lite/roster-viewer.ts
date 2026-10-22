import { CharacterEngine, type Ctx, type PartStyle } from '../render/character-engine';
import { THREE } from '../render/three-core';
import { unpack } from '../body/plz-body';
import { createHostedAssetSource, type HostedManifest } from '../platform/hosted-source';
import { createResolver } from '@shared/path-resolve.js';
import { SKIN_TONES } from '@shared/character-core.js';
import { SLOTS, bodyAttachOptions, slotsFromWorn } from '@shared/attachments.js';
import { parseLookCode } from '../save/look-code';
import type { ParsedChar } from '../save/save-import';

type Item = { name: string; layer?: number; hatCategory?: string | null; masks?: number[]; attachmentType?: string | null; [k: string]: unknown };
type HeldItem = Item & { mesh: string };
type Catalog = {
  clothing: Record<string, Item>;
  held: Record<string, HeldItem>;
  hair: { male: Record<string, PartStyle>; female: Record<string, PartStyle> };
  beards: Record<string, PartStyle>;
  providers: Record<string, { provided: string[]; replacement: string | null }>;
  names: Record<string, { name: string | null; mod: string | null; hide?: boolean }>;
  clip: { id: string; name: string; format: string; rel: string; [k: string]: unknown };
  hideModel?: string[];
};
type Data = HostedManifest & { catalog: Catalog; builtAt: string };
type BodyOpt = { slotType: string; attachmentName: string; transform: { bone: string; offset: number[]; rotate: number[]; scale?: number } };

export interface Equipped { slot: 'worn' | 'right hand' | 'left hand' | 'on body'; name: string; mod: string | null }
export interface TurntableOptions { width?: number; height?: number; frames?: number; startYaw?: number; quality?: number }
export interface Turntable { still: Blob; strip: Blob }
export interface RosterViewer {
  equipped(look: string): Equipped[];
  turntable(look: string, opts?: TurntableOptions): Promise<Turntable>;
  dispose(): void;
}

const STILL_YAW = -28;
// BloodClothingType -> body parts (zombie.characterTextures.BloodClothingType), for what a garment covers.
const TORSO = ['torso_upper', 'torso_lower', 'back'], ARMS_UP = ['upperarm_l', 'upperarm_r'], ARMS_FORE = ['forearm_l', 'forearm_r'];
const SHORTS = ['groin', 'upperleg_l', 'upperleg_r'], SLEEVES = [...TORSO, ...ARMS_UP, ...ARMS_FORE];
const BLOOD_PARTS: Record<string, string[]> = {
  apron: ['torso_upper', 'torso_lower', 'upperleg_l', 'upperleg_r'], shirtnosleeves: TORSO, jumpernosleeves: TORSO,
  shirt: [...TORSO, ...ARMS_UP], shirtlongsleeves: SLEEVES, jumper: SLEEVES, jacket: [...SLEEVES, 'neck'],
  longjacket: [...SLEEVES, 'neck', ...SHORTS], shortsshort: SHORTS, trousers: [...SHORTS, 'lowerleg_l', 'lowerleg_r'],
  shoes: ['foot_l', 'foot_r'], fullhelmet: ['head'], bag: ['back'], hands: ['hand_l', 'hand_r'], head: ['head'], neck: ['neck'],
  groin: ['groin'], upperbody: ['torso_upper'], lowerbody: ['torso_lower'], lowerlegs: ['lowerleg_l', 'lowerleg_r'],
  upperlegs: ['upperleg_l', 'upperleg_r'], lowerarms: ARMS_FORE, upperarms: ARMS_UP,
};
const partsOf = (blood: unknown) => (Array.isArray(blood) ? blood : []).flatMap((b) => BLOOD_PARTS[String(b).toLowerCase()] ?? [String(b).toLowerCase()]);
// 3D undergarments the game draws even under 3D trousers (AuthenticZ long johns); skipped when fully covered.
const UNDERLAYERS = new Set(['torso1legs1', 'legs1', 'torso1']);
const locKey = (s: unknown) => String(s ?? '').split(/[.:]/).pop()!.replace(/[^a-z0-9]/gi, '').toLowerCase();

/** Worn items the game would not draw (BodyLocationGroup.isHideModel), plus undergarment meshes nothing would show. */
function hiddenWorn(worn: Item[], hideModel: Set<string>): string[] {
  const out = new Set<string>();
  for (const a of worn) for (const b of worn) if (a !== b && hideModel.has(`${locKey(b.location)}>${locKey(a.location)}`)) out.add(a.name);
  for (const a of worn) {
    if (a.kind !== 'mesh' || !UNDERLAYERS.has(locKey(a.location))) continue;
    const need = partsOf(a.blood);
    if (!need.length) continue;
    const cover = new Set(worn.filter((b) => b !== a && !out.has(b.name) && (b.layer ?? -1) > (a.layer ?? -1)).flatMap((b) => partsOf(b.blood)));
    if (need.every((p) => cover.has(p))) out.add(a.name);
  }
  return [...out];
}

const RECYCLE_STAGE = 80;
const rgb01 = (c: number[]) => [c[0] / 255, c[1] / 255, c[2] / 255];
const bare = (s: string) => (s.split('.').pop() ?? '').toLowerCase();
const prettify = (s: string) => s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
const isGlb = (b: Uint8Array) => b.length > 4 && b[0] === 0x67 && b[1] === 0x6c && b[2] === 0x54 && b[3] === 0x46;

const SUPERSAMPLE = 1.5;
const HEADROOM = 1.3;
const MEASURE_ANGLES = 8;
const CROP_MARGIN = 0.04;

/** One crop for every frame: the union of the character's pixels across the turn, widened to the output aspect.
 *  `shrink` < 1 (a body type's overall size) keeps the survivor that much smaller than a full-size one, feet on the floor. */
function cropBox(img: ImageData, fw: number, fh: number, frames: number, aspect: number, shrink = 1) {
  let x0 = fw, y0 = fh, x1 = -1, y1 = -1;
  const d = img.data, stride = img.width * 4;
  for (let y = 0; y < fh; y++) {
    const row = y * stride;
    for (let f = 0; f < frames; f++) {
      for (let x = 0; x < fw; x++) {
        if (d[row + (f * fw + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w: fw, h: fh };
  const bodyH = y1 - y0 + 1, margin = 1 + 2 * CROP_MARGIN;
  let bw = (x1 - x0 + 1) * margin, bh = Math.max(bodyH, shrink < 1 ? bodyH / shrink : 0) * margin;
  if (bw / bh < aspect) bw = bh * aspect; else bh = bw / aspect;
  if (bw > fw) { bw = fw; bh = fw / aspect; }
  if (bh > fh) { bh = fh; bw = fh * aspect; }
  const cx = (x0 + x1 + 1) / 2, bottom = y1 + 1 + bodyH * CROP_MARGIN;
  const x = Math.min(Math.max(cx - bw / 2, 0), fw - bw), y = Math.min(Math.max(bottom - bh, 0), fh - bh);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(bw), h: Math.round(bh) };
}

// Port of the idea in PLZ's PLZArmClearance: turn each arm out at the shoulder just enough that hands and
// forearms clear the (body-type shaped) hips and thighs. Arms that already clear are left alone.
const ARM_CLEAR = 0.012, ARM_MAX_TURN = 0.35, ARM_PASSES = 4;
const LEFT_ARM = /^Bip01_L_(Fore|Hand|Finger)/, RIGHT_ARM = /^Bip01_R_(Fore|Hand|Finger)/, FLESH = /^Bip01_(Pelvis|Spine|Spine1|L_Thigh|R_Thigh)$/;

function clearArms(eng: CharacterEngine) {
  const meshes = ((eng as unknown as { active: { bodyMeshes: THREE.SkinnedMesh[] } }).active?.bodyMeshes ?? []).filter((m) => m.skeleton);
  if (!meshes.length) return;
  const bones = meshes[0].skeleton.bones, bone = (n: string) => bones.find((b) => b.name === n);
  const pelvis = bone('Bip01_Pelvis'), upper = { left: bone('Bip01_L_UpperArm'), right: bone('Bip01_R_UpperArm') };
  const hand = { left: bone('Bip01_L_Hand'), right: bone('Bip01_R_Hand') };
  if (!pelvis || !upper.left || !upper.right || !hand.left || !hand.right) return;
  const groups = meshes.map((sm) => {
    const si = sm.geometry.getAttribute('skinIndex'), sw = sm.geometry.getAttribute('skinWeight');
    const left: number[] = [], right: number[] = [], flesh: number[] = [];
    for (let v = 0; v < si.count; v++) {
      let best = -1, bw = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bw) { bw = w; best = si.getComponent(v, k); } }
      const name = sm.skeleton.bones[best]?.name ?? '';
      if (LEFT_ARM.test(name)) left.push(v); else if (RIGHT_ARM.test(name)) right.push(v); else if (FLESH.test(name)) flesh.push(v);
    }
    return { sm, left, right, flesh };
  });
  const p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const at = (sm: THREE.SkinnedMesh, i: number) => { p.fromBufferAttribute(sm.geometry.getAttribute('position') as THREE.BufferAttribute, i); sm.applyBoneTransform(i, p); return p.applyMatrix4(sm.matrixWorld); };
  const turned = { left: 0, right: 0 };
  for (let pass = 0; pass < ARM_PASSES; pass++) {
    eng.renderFrame();
    const c = pelvis.getWorldPosition(new THREE.Vector3());
    const side = upper.left.getWorldPosition(new THREE.Vector3()).sub(upper.right.getWorldPosition(new THREE.Vector3())).setY(0).normalize();
    const fwd = new THREE.Vector3().crossVectors(up, side).normalize();
    const flesh: { s: number; y: number; f: number }[] = [];
    for (const g of groups) for (const i of g.flesh) { const q = at(g.sm, i).sub(c); flesh.push({ s: q.dot(side), y: q.y, f: q.dot(fwd) }); }
    let moved = false;
    for (const key of ['left', 'right'] as const) {
      const sign = key === 'left' ? 1 : -1;
      let need = 0;
      for (const g of groups) for (const i of g[key]) {
        const q = at(g.sm, i).sub(c), s = sign * q.dot(side), y = q.y, f = q.dot(fwd);
        for (const fl of flesh) if (Math.abs(fl.y - y) < 0.03 && Math.abs(fl.f - f) < 0.05 && sign * fl.s > 0) need = Math.max(need, sign * fl.s + ARM_CLEAR - s);
      }
      if (need < 0.002 || turned[key] >= ARM_MAX_TURN) continue;
      const shoulder = upper[key]!.getWorldPosition(new THREE.Vector3()), reach = hand[key]!.getWorldPosition(new THREE.Vector3()).sub(shoulder);
      const len = Math.max(0.05, reach.length());
      const out = new THREE.Vector3().crossVectors(fwd, reach).dot(side) * sign > 0 ? 1 : -1;
      const angle = Math.min(Math.asin(Math.min(1, need / len)), ARM_MAX_TURN - turned[key]);
      const parentQ = upper[key]!.parent!.getWorldQuaternion(new THREE.Quaternion());
      const turn = new THREE.Quaternion().setFromAxisAngle(fwd, out * angle);
      upper[key]!.quaternion.premultiply(parentQ.clone().invert().multiply(turn).multiply(parentQ));
      turned[key] += angle;
      moved = true;
    }
    if (!moved) break;
  }
}

const converter = {
  ready: async () => {},
  convertToGlb: async (bytes: Uint8Array) => {
    if (isGlb(bytes)) return bytes;
    throw new Error('the roster bundle holds a mesh that was not baked to glb');
  },
};

function slotOfLocation(location: string): string | null {
  for (const [slot, def] of Object.entries(SLOTS as Record<string, { attach: Record<string, string> }>)) if (Object.values(def.attach).includes(location)) return slot;
  return null;
}

function skinTone(p: ParsedChar, g: 'male' | 'female') {
  const tones = (SKIN_TONES as Record<string, string[]>)[g];
  if (p.skinTextureName && tones.includes(p.skinTextureName)) return p.skinTextureName;
  let idx = p.skinTexture ?? 0;
  if (g === 'male' && p.bodyHair != null && p.bodyHair !== 255 && idx < 5) idx += 5;
  return tones[Math.min(Math.max(idx, 0), tones.length - 1)] || tones[0];
}

class Stage {
  readonly host: HTMLDivElement;
  readonly eng: CharacterEngine;
  private readonly hideModel: Set<string>;
  private bodyGender: 'male' | 'female' | null = null;
  private clipOn = false;
  private seq = 0;

  constructor(private cat: Catalog, ctx: Ctx, opts: { offscreen?: { width: number; height: number } } = {}) {
    this.host = document.createElement('div');
    const off = opts.offscreen;
    Object.assign(this.host.style, off
      ? { position: 'fixed', left: '-10000px', top: '0', width: `${off.width}px`, height: `${off.height}px`, pointerEvents: 'none', visibility: 'hidden' }
      : { position: 'absolute', inset: '0', opacity: '0', transition: 'opacity .25s' });
    const canvas = document.createElement('canvas');
    Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block' });
    this.host.appendChild(canvas);
    document.body.appendChild(this.host);
    this.eng = new CharacterEngine(canvas, ctx);
    this.eng.setGridVisible(false);
    this.hideModel = new Set(cat.hideModel ?? []);
    this.eng.setHairCatalog({ male: Object.values(cat.hair.male), female: Object.values(cat.hair.female) });
  }

  async dress(p: ParsedChar): Promise<boolean> {
    this.eng.holdLiveLoop(true);
    try { return await this.dressInner(p); } finally { this.eng.holdLiveLoop(false); }
  }

  private async dressInner(p: ParsedChar): Promise<boolean> {
    const seq = ++this.seq, eng = this.eng, cat = this.cat;
    const stale = () => seq !== this.seq;
    const g = p.gender || 'male';
    if (this.bodyGender !== g) { await eng.loadBody(g); this.bodyGender = g; }
    if (stale()) return false;
    if (!this.clipOn) { await eng.playClip(cat.clip as never).catch(() => {}); this.clipOn = true; }
    await eng.setSkin(skinTone(p, g)).catch(() => {});
    eng.setBodyShape(p.bodyShape ?? null);
    const hairList = cat.hair[g];
    const findPart = (list: Record<string, PartStyle>, model: string) => Object.values(list).find((s) => s.model === model || s.name === model);
    const hair = p.hair ? findPart(hairList, p.hair.model) : undefined;
    await eng.applyPart('hair', hair ?? { name: 'None' }, hair && p.hair?.color ? rgb01(p.hair.color) : null).catch(() => {});
    const beard = p.beard?.model ? findPart(cat.beards, p.beard.model) : undefined;
    await eng.applyPart('beard', beard ?? { name: 'None' }, beard && p.beard?.color ? rgb01(p.beard.color) : null).catch(() => {});
    if (stale()) return false;
    await eng.clearAllClothing();
    const equipped = new Set<string>();
    for (const c of p.clothing ?? []) {
      const item = cat.clothing[c.clothingItemName] ?? Object.values(cat.clothing).find((it) => it.name.toLowerCase() === bare(c.fullType));
      // Two item types can share one clothing item (Base and PLZ SpiffoTail); equipping it twice would toggle it off.
      if (!item || equipped.has(item.name)) continue;
      equipped.add(item.name);
      try { await eng.toggleClothing(item, c.tint ? rgb01(c.tint) : null, { textureChoice: c.textureChoice, baseTexture: c.baseTexture }); } catch { /* a garment that fails to load is left off */ }
      if (stale()) return false;
    }
    const wornItems = eng.clothingState().map((c) => cat.clothing[c.name]).filter(Boolean);
    for (const name of hiddenWorn(wornItems, this.hideModel)) await eng.setItemHidden(name, true);
    if (stale()) return false;
    await eng.clearAllHeld();
    eng.clearItemTints();
    const heldOf = (h: { fullType: string; model: string }) => cat.held[bare(h.model)] ?? cat.held[bare(h.fullType)];
    for (const h of p.held ?? []) {
      const item = heldOf(h);
      if (!item) continue;
      eng.setItemTint(item.name, h.tint ? rgb01(h.tint) : null);
      try { await eng.toggleHeld(item, h.hand); } catch { /* skip */ }
    }
    eng.clearBodyAttachments();
    const providers = new Map(Object.entries(cat.providers));
    const worn = slotsFromWorn(eng.clothingState().map((c) => c.name), providers) as { provided: Set<string>; hasBag: boolean };
    worn.provided.add('SmallBeltLeft'); worn.provided.add('SmallBeltRight');
    for (const a of p.attached ?? []) {
      const item = heldOf(a), slot = slotOfLocation(a.location);
      if (!item || !slot || !item.attachmentType) continue;
      eng.setItemTint(item.name, a.tint ? rgb01(a.tint) : null);
      const opt = (bodyAttachOptions(item.attachmentType, { provided: worn.provided, hasBag: worn.hasBag, gender: g }) as BodyOpt[]).find((o) => o.slotType === slot);
      if (opt) { try { await eng.attachToBody(item as never, slot, opt.attachmentName, opt.transform); } catch { /* skip */ } }
    }
    return !stale();
  }

  dispose() { this.seq++; this.eng.dispose(); this.host.remove(); }
}

export async function createRosterViewer(opts: { bundleUrl: string }): Promise<RosterViewer> {
  const base = opts.bundleUrl.endsWith('/') ? opts.bundleUrl : opts.bundleUrl + '/';
  const bundle = await (await fetch(`${base}bundle.json`, { cache: 'no-cache' })).json() as { data: string };
  const res = await fetch(new URL(bundle.data, base).href);
  if (!res.ok) throw new Error(`roster data ${res.status}`);
  const data = await res.json() as Data;
  const cat = data.catalog;
  const makeCtx = (): Ctx => ({ resolver: createResolver([createHostedAssetSource(data, base, { id: `roster:${data.builtAt}` })]), converter });

  const newStage = (o?: { offscreen?: { width: number; height: number } }) => {
    try { return new Stage(cat, makeCtx(), o); } catch (e) { const err = new Error(`WebGL is unavailable: ${(e as Error).message}`); err.name = 'WebGLUnavailable'; throw err; }
  };
  const parsed = new Map<string, ParsedChar>();
  const parse = (look: string) => { let p = parsed.get(look); if (!p) { p = parseLookCode(look); parsed.set(look, p); } return p; };

  let stage: Stage | null = null, renders = 0, tail: Promise<unknown> = Promise.resolve();
  const toBlob = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the render produced no image'))), 'image/webp', quality));

  const shoot = async (look: string, o: Required<TurntableOptions>): Promise<Turntable> => {
    const { width: w, height: h, frames } = o;
    const rw = Math.round(w * SUPERSAMPLE), rh = Math.round(h * SUPERSAMPLE);
    if (stage && renders >= RECYCLE_STAGE) { stage.dispose(); stage = null; }
    stage ??= newStage({ offscreen: { width: rw, height: rh } });
    const eng = stage.eng;
    renders++;
    const parsedLook = parse(look);
    await stage.dress(parsedLook);
    if (eng.playing) eng.togglePlay();
    eng.seek(0);
    clearArms(eng);
    const raw = document.createElement('canvas'); raw.width = rw * frames; raw.height = rh;
    const rctx = raw.getContext('2d', { willReadFrequently: true })!;
    const measure = document.createElement('canvas');
    const mctx = measure.getContext('2d', { willReadFrequently: true })!;
    const restore = eng.beginExport(rw, rh);
    try {
      eng.applyCameraPreset('front');
      eng.setShot({ distance: eng.getShot().distance * HEADROOM });
      // Measure the crop without the floor shadow: it keeps its size when a body type shrinks the survivor.
      eng.setShadowVisible(false);
      const step = Math.max(1, Math.floor(frames / MEASURE_ANGLES)), angles = Math.ceil(frames / step);
      measure.width = rw * angles; measure.height = rh;
      for (let k = 0; k < angles; k++) {
        eng.setFacing(o.startYaw + (k * step * 360) / frames);
        eng.renderFrame();
        mctx.drawImage(eng.webglCanvas, 0, 0, rw, rh, k * rw, 0, rw, rh);
      }
      eng.setShadowVisible(true);
      for (let i = 0; i < frames; i++) {
        eng.setFacing(o.startYaw + (i * 360) / frames);
        eng.renderFrame();
        rctx.drawImage(eng.webglCanvas, 0, 0, rw, rh, i * rw, 0, rw, rh);
      }
    } finally { restore(); }
    const shape = parsedLook.bodyShape ? unpack(parsedLook.bodyShape) : null;
    const box = cropBox(mctx.getImageData(0, 0, measure.width, rh), rw, rh, measure.width / rw, w / h, shape?.overall ?? 1);
    const strip = document.createElement('canvas'); strip.width = w * frames; strip.height = h;
    const sctx = strip.getContext('2d')!;
    sctx.imageSmoothingQuality = 'high';
    for (let i = 0; i < frames; i++) sctx.drawImage(raw, i * rw + box.x, box.y, box.w, box.h, i * w, 0, w, h);
    const still = document.createElement('canvas'); still.width = w; still.height = h;
    still.getContext('2d')!.drawImage(strip, 0, 0, w, h, 0, 0, w, h);
    return { still: await toBlob(still, o.quality), strip: await toBlob(strip, o.quality) };
  };

  const equipped = (look: string): Equipped[] => {
    const p = parse(look), out: Equipped[] = [];
    const label = (fullType: string) => { const n = cat.names[fullType.toLowerCase()]; return { hide: !!n?.hide, name: n?.name || prettify(fullType.split('.').pop() ?? fullType), mod: n?.mod ?? null }; };
    for (const c of p.clothing ?? []) { const l = label(c.fullType); if (!l.hide) out.push({ slot: 'worn', name: l.name, mod: l.mod }); }
    for (const h of p.held ?? []) { const l = label(h.fullType); out.push({ slot: h.hand === 'left' ? 'left hand' : 'right hand', name: l.name, mod: l.mod }); }
    for (const a of p.attached ?? []) { const l = label(a.fullType); out.push({ slot: 'on body', name: l.name, mod: l.mod }); }
    return out;
  };

  return {
    equipped,
    turntable(look, opts = {}) {
      const o: Required<TurntableOptions> = { width: 360, height: 480, frames: 24, startYaw: STILL_YAW, quality: 0.86, ...opts };
      const job = tail.then(() => shoot(look, o));
      tail = job.catch(() => {});
      return job;
    },
    dispose() { stage?.dispose(); stage = null; },
  };
}
