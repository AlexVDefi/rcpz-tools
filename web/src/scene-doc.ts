// The autosaved scene: several survivors plus the props, tiles and scene settings around them.
// Named presets in `pz-char-presets` stay exactly v1 (one CharPreset each), so an existing library
// keeps working and "add from a saved preset" has something to read.
import type { PropSave, TileSave, ActorPlacement, AttachOption, SerCamKey, PairCfg } from './render/character-engine';
import type { CameraShot, SavedView } from './render/camera-shot';

export type Vec3 = [number, number, number];

export type ScenePreset = {
  bg: { mode: 'transparent' | 'solid' | 'gradient'; color1: string; color2: string; angle: number };
  turntable: boolean; camPreset: 'orbit' | 'iso' | 'front' | 'portrait';
  studioAspect: number | null; facing: number | null; floor: string | null;
  light: { ambient: number; keyBright: number; kx: number; ky: number; kz: number };
  grid: boolean; shadow: boolean; names?: boolean;
};

export type CharPreset = {
  name: string; gender: 'male' | 'female'; skin: string; thumb?: string;
  scale?: number; heldWorldSize?: boolean;
  bodyShape?: string; // a PLZ body code (body/plz-body.ts pack); absent = the default body
  hair: { sel: string; color: string }; beard: { sel: string; color: string };
  clothing: { name: string; tint: number[] | null; hidden: boolean; textureChoice?: number | null; baseTexture?: number | null }[];
  held: { name: string; hand: 'right' | 'left'; hidden: boolean; attachments: { slot: string; option: AttachOption }[]; tint?: number[] | null }[];
  bodyAttachments?: { slot: string; name: string; tint?: number[] | null }[];
  props?: PropSave[];
  tiles?: TileSave[];
  scene: ScenePreset;
};

// One survivor in a scene IS a CharPreset plus its placement, so a single builder serves both the
// document and the preset library, and applyPresetLook works on either unchanged.
export type ActorSave = CharPreset & Partial<ActorPlacement>;

export type SceneDoc = {
  version: 2;
  characters: ActorSave[];
  activeId?: string;
  // Hoisted to the top level: in a multi-survivor scene these are scene objects, not a property of
  // one character. A v1 preset keeps them nested, and migrate() performs the lift.
  props?: PropSave[];
  tiles?: TileSave[];
  scene: ScenePreset;
  timeline?: { fps: number; frames: number | null };
  camera?: CameraShot;     // absent in older documents: the camera then stays where the first survivor put it
  cameras?: SavedView[];
  cameraKeys?: SerCamKey[];
  pair?: PairCfg; // holder/held are character ids from this document
};

export const AUTOSAVE_KEY = 'pz-char-autosave';
const CAP = 1_500_000; // the anim project autosave shares the ~5MB quota, so leave it room

export function migrate(raw: unknown): SceneDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.version === 2 && Array.isArray(o.characters)) {
    const d = raw as SceneDoc;
    const lead = d.characters.findIndex((c) => !c.animal); // the restore dresses characters[0] as the survivor every scene keeps
    const characters = lead > 0 ? [d.characters[lead], ...d.characters.filter((_, i) => i !== lead)] : d.characters;
    return { ...d, characters, props: d.props ?? [], tiles: d.tiles ?? [], activeId: d.activeId ?? characters[0]?.id };
  }
  if (typeof o.gender !== 'string' || !o.scene) return null;
  const v1 = raw as CharPreset; // a pre-multi-survivor autosave: one character at the origin
  return {
    version: 2,
    characters: [{ ...v1, id: 'a1', pos: [0, 0, 0], facing: 0 }],
    activeId: 'a1',
    props: v1.props ?? [],
    tiles: v1.tiles ?? [],
    scene: v1.scene,
  };
}

export function readScene(): SceneDoc | null {
  try { const r = localStorage.getItem(AUTOSAVE_KEY); return r ? migrate(JSON.parse(r)) : null; } catch { return null; }
}

export function writeScene(doc: SceneDoc): boolean {
  try {
    const s = JSON.stringify(doc);
    if (s.length > CAP) return false;
    localStorage.setItem(AUTOSAVE_KEY, s);
    return true;
  } catch { return false; }
}
