import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { listClips, listClothing, listHeldItems, listHair, clothingGroup, CLOTHING_GROUP_ORDER, HELD_GROUP_ORDER, SKIN_TONES, attachmentProviders, listZombieSkins, listBodySources, listBodyTextureSources, clothingBodyFit } from '@shared/character-core.js';
import { SLOTS, BAG_REPLACEMENT, bodyAttachOptions, slotsFromWorn } from '@shared/attachments.js';
import { CharacterEngine, type Ctx, type AttachOption, type TileBrushPart, type PropSave, type TileSave, type ActorInfo, type CameraView, type AnimProject, type SeqItem, type PhysicsSummary } from './render/character-engine';
import { SequencePanel, SEQ_STORE, sigOf, type SeqEntry } from './SequencePanel';
import { parseCrowdFile, layoutCrowd, pickPoses, pickPosesFor, pickOutfit, rng, seedOf, DEFAULT_LAYOUT, type CrowdLayout, type CrowdEntry, type CrowdSlot, type PoseChoice, type Garment } from './crowd/crowd';
import { PosePickerModal } from './crowd/PosePicker';
import { Dopesheet, keyId, splitKeySel } from './Dopesheet';
import { usePoseEditor, type PoseData } from './usePoseEditor';
import { PoseEditorPanel } from './PoseEditorPanel';
import { ModelPanel } from './ModelPanel';
import { PhysicsPanel } from './physics/PhysicsSection';
import { PanelLayoutContext, Panel, Tool, usePanelLayout, type PanelId } from './ui/Panel';
import { IcoBlocks, IcoExport, IcoFilm, IcoShirt, IcoSideCollapse, IcoSideExpand, IcoSword, IcoUser } from './ui/icons';
import BodyTypePanel from './BodyTypePanel';
import type { BodyRig } from './body/plz-body';
import { readScene, writeScene, type SceneDoc, type ActorSave, type CharPreset, type ScenePreset } from './scene-doc';
import { CameraPanel, createCamStore, type CameraCtl } from './CameraPanel';
import { cleanShot, type CameraShot, type SavedView } from './render/camera-shot';
import { AnimEditsModal } from './AnimEditsModal';
import { AnimExportModal } from './AnimExportModal';
import { PairExportModal } from './pair/PairExportModal';
import { WorklistModal } from './WorklistModal';
import { STATUS_COLOR, STATUS_LABEL, STATUS_MARK, nextStatus, worklistProgress } from './anim-worklist';
import { useAnimProject, type AnimProjectApi } from './useAnimProject';
import { GunworksBar, type BarClip } from './link/GunworksBar';
import { GunSetup, type GwPick, type GwSetup, type ModelChoice } from './link/GunSetup';
import { listModelScripts } from '@shared/character-core.js';
import type { LinkItem, LinkMarker, LinkPalm } from './link/contract';
import { eventLabel, gunStateAt } from './link/gun-events';
import type { LinkEvent } from './link/contract';
import type { GunworksLink } from './link/session';
import type { LinkResultClip } from './link/contract';
import { xLengthSeconds } from './link/memory-source';
import { PROJECT_KIND, workspaceFingerprint, projectLibrary, projectStats, newProjectId, readCurrentProject, readExportNaming, writeCurrentProject, writeExportNaming, type CurrentProject, type ProjectFile, type ProjectRecord } from './projects';
import { ProjectsModal, type ProjectInfo } from './ProjectsModal';
import { listAnimals, listAnimalTextures, animalTextures, animalIdleClip, resolveAnimal } from '@shared/animals.js';
import { AnimalTab, type AnimalDef, type AnimalTex, type AnimalClip } from './AnimalPanel';
import { listVehicles, loadVehicleNames, resolveVehicle, randomVehiclePaint } from '@shared/vehicles.js';
import type { VehicleAsset } from './render/vehicle-model';
import { VehiclePaint } from './VehiclePaint';

type AttachSlot = { slot: string; options: AttachOption[] };
import { ThumbnailProvider } from './render/thumbnail-provider';
import { ClipPreview, type PreviewEdit } from './render/clip-preview';
import { getSettings, subscribeSettings, matchBind, bindLabel, hexToInt, type Settings } from './settings';
import { FloorLibrary } from './render/floor';
import { TileLibrary, type TileCategory, type TileSet, type TilePiece } from './render/tiles-lib';
import { parseMod, resolveIconAssets } from '@shared/icon-core.js';
import { AssetGrid, type GridItem } from './AssetGrid';
import { Thumb } from './Thumb';
import { exportPng, exportGif, exportVideo, download, codecSupported, type BgConfig, type Content, type VideoCodec, type VideoQuality } from './render/export-media';
import { discoverSaves, importCharacter, type SaveEntry, type ParsedChar } from './save/save-import';
import { parseLookCode, looksLikeLookCode } from './save/look-code';
import { hasPermission, requestPermission } from './platform/idb';
import { pickDirectory, saveDir, loadDir } from './platform/platform';
import { type AuthState } from './cloud/auth';
import { type UploadRow, type CloudUploads } from './cloud/uploads';
import { uploadRender, playerUrl } from './cloud/api';
import type { ShareMeta } from './cloud/share-meta';
import type { DisplayNames } from './item-names';
import { cloudConfigured, fmtBytes } from './cloud/config';
import { useIsMobile } from './useIsMobile';
const SAVES_KEY = 'pz-saves-folder'; // remembered Zomboid folder for the import dialog (session-scoped, like the game/mods handles)
const TOUR_KEY = 'pz-viewer-tour-done'; // set once the first-time guided tour has been seen

type TourStep = { target: string; title: string; body: string; interactive?: boolean };

const rgb01 = (rgb: number[]) => [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
const rgbHex = (rgb: number[]) => '#' + rgb.map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('');
const rgb01Hex = (rgb: number[]) => rgbHex(rgb.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255)));

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const hexToRgb255 = (hex: string): number[] => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgb255Hex = (rgb: number[]) => '#' + rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('');
function rgbToHsv([r, g, b]: number[]): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) { if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  return [h, max ? d / max : 0, max];
}
function hsvToRgb([h, s, v]: number[]): number[] {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
// Drag over an element -> fractional (x,y) in [0,1], with pointer capture so it keeps tracking outside.
function startDrag(e: React.PointerEvent, onFrac: (fx: number, fy: number) => void) {
  const el = e.currentTarget as HTMLElement, rect = el.getBoundingClientRect();
  const at = (cx: number, cy: number) => onFrac(clamp01((cx - rect.left) / rect.width), clamp01((cy - rect.top) / rect.height));
  at(e.clientX, e.clientY);
  try { el.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
  const mv = (ev: PointerEvent) => at(ev.clientX, ev.clientY);
  const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}
function LinkIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1" />
      <path d="M15 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1" />
    </svg>
  );
}

// A compact colour picker. The trigger is just the swatch; clicking opens a popover with a
// saturation/value box, a hue slider, and a HEX field shown by DEFAULT (one tap toggles to RGB) - the
// point being the value reads as hex the moment it opens, not buried in the OS dialog. An optional
// "match" checkbox lives inside the popover (the beard uses it to follow the hair): while on, the colour
// controls lock and follow their source, but the checkbox stays live so you can unlock them.
function ColorPicker({ value, onChange, title, match }: { value: string; onChange: (hex: string) => void; title?: string; match?: { on: boolean; onToggle: (on: boolean) => void; label: string } }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', h);
    return () => document.removeEventListener('pointerdown', h);
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <button type="button" title={title} onClick={() => setOpen((o) => !o)}
        style={{ position: 'relative', width: 30, height: 30, borderRadius: 6, border: '1px solid var(--line)', background: value, cursor: 'pointer', padding: 0 }}>
        {match?.on && <span style={{ position: 'absolute', right: -4, bottom: -4, width: 15, height: 15, borderRadius: '50%', background: 'var(--accent)', color: '#fff', display: 'grid', placeItems: 'center', border: '1px solid var(--panel)' }}><LinkIcon size={9} /></span>}
      </button>
      {open && <ColorPopover value={value} onChange={onChange} match={match} />}
    </div>
  );
}
function ColorPopover({ value, onChange, match }: { value: string; onChange: (hex: string) => void; match?: { on: boolean; onToggle: (on: boolean) => void; label: string } }) {
  const [hsv, setHsv] = useState<[number, number, number]>(() => rgbToHsv(hexToRgb255(value)));
  const [mode, setMode] = useState<'hex' | 'rgb'>('hex'); // HEX shown by default
  const [hexText, setHexText] = useState(value);
  const locked = !!match?.on;
  useEffect(() => { setHexText(rgb255Hex(hsvToRgb(hsv))); }, [hsv]);
  const emit = (next: [number, number, number]) => { setHsv(next); onChange(rgb255Hex(hsvToRgb(next))); };
  const [h, s, v] = hsv;
  const rgb = hsvToRgb(hsv).map((c) => Math.round(c));
  const commitHex = (raw: string) => { let t = raw.trim(); if (t && t[0] !== '#') t = '#' + t; if (/^#[0-9a-fA-F]{6}$/.test(t)) emit(rgbToHsv(hexToRgb255(t))); else setHexText(rgb255Hex(hsvToRgb(hsv))); };
  const setChan = (i: number, val: number) => { const n = [...rgb]; n[i] = Math.max(0, Math.min(255, Math.round(val) || 0)); emit(rgbToHsv(n)); };
  const numStyle: React.CSSProperties = { width: 44, fontSize: 12, fontFamily: 'ui-monospace, monospace', color: 'var(--text)', background: '#14141a', border: '1px solid var(--line)', borderRadius: 4, padding: '3px 4px', textAlign: 'center' };
  return (
    <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 40, width: 196, padding: 10, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px #000a' }}>
      {match && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', marginBottom: 9 }}>
          <input type="checkbox" checked={match.on} onChange={(e) => match.onToggle(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          {match.label}
        </label>
      )}
      <div style={{ opacity: locked ? 0.4 : 1, pointerEvents: locked ? 'none' : 'auto' }}>
        <div onPointerDown={(e) => startDrag(e, (fx, fy) => emit([h, fx, 1 - fy]))}
          style={{ position: 'relative', width: '100%', height: 120, borderRadius: 6, cursor: 'crosshair', touchAction: 'none',
            background: `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, hsl(${h}, 100%, 50%))` }}>
          <span style={{ position: 'absolute', left: `${s * 100}%`, top: `${(1 - v) * 100}%`, width: 12, height: 12, transform: 'translate(-50%,-50%)', borderRadius: '50%', border: '2px solid #fff', boxShadow: '0 0 0 1px #0008', pointerEvents: 'none' }} />
        </div>
        <div onPointerDown={(e) => startDrag(e, (fx) => emit([fx * 360, s, v]))}
          style={{ position: 'relative', width: '100%', height: 14, marginTop: 9, borderRadius: 7, cursor: 'ew-resize', touchAction: 'none',
            background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}>
          <span style={{ position: 'absolute', left: `${(h / 360) * 100}%`, top: '50%', width: 12, height: 12, transform: 'translate(-50%,-50%)', borderRadius: '50%', border: '2px solid #fff', boxShadow: '0 0 0 1px #0008', pointerEvents: 'none' }} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 9 }}>
          <button type="button" onClick={() => setMode((m) => (m === 'hex' ? 'rgb' : 'hex'))} title="Switch HEX / RGB"
            style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.03em', padding: '4px 6px', borderRadius: 4, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--muted)', cursor: 'pointer', flexShrink: 0 }}>{mode.toUpperCase()}</button>
          {mode === 'hex' ? (
            <input value={hexText} spellCheck={false} maxLength={7} aria-label="Hex color"
              onChange={(e) => setHexText(e.target.value)} onBlur={(e) => commitHex(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              style={{ flex: 1, minWidth: 0, fontSize: 12, fontFamily: 'ui-monospace, monospace', color: 'var(--text)', background: '#14141a', border: '1px solid var(--line)', borderRadius: 4, padding: '3px 6px' }} />
          ) : (
            <div style={{ display: 'flex', gap: 4 }}>
              {[0, 1, 2].map((i) => (
                <input key={i} type="number" min={0} max={255} value={rgb[i]} aria-label={['red', 'green', 'blue'][i]}
                  onChange={(e) => setChan(i, Number(e.target.value))} style={numStyle} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type CamPreset = 'orbit' | 'iso' | 'front' | 'portrait';
const ASPECTS: [string, number | null][] = [['Fit', null], ['1:1', 1], ['4:5', 4 / 5], ['3:4', 3 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16]];
const evenDims = (aspect: number, base: number): [number, number] => {
  let w = base, h = Math.round(base / aspect);
  if (aspect < 1) { h = base; w = Math.round(base * aspect); }
  return [w - (w % 2), h - (h % 2)];
};
const bgStyle = (b: BgConfig): React.CSSProperties =>
  b.mode === 'transparent' ? { backgroundImage: 'repeating-conic-gradient(#3a3a44 0% 25%, #23232b 0% 50%)', backgroundSize: '22px 22px' }
  : b.mode === 'solid' ? { background: b.color1 }
  : { background: `linear-gradient(${b.angle}deg, ${b.color1}, ${b.color2})` };

type Tab = 'animate' | 'clothing' | 'held' | 'character' | 'build' | 'export';
type FavKind = 'clothing' | 'held' | 'hair' | 'beard';
type ExportOpts = { pngRes: number; gifRes: number; gifColors: number; gifFps: number; mp4Res: number; mp4Fps: number; mp4Codec: VideoCodec; mp4Quality: VideoQuality };
type Light = { ambient: number; keyBright: number; kx: number; ky: number; kz: number };
// The React-side look of one survivor. Nothing here drives an engine effect: the setters push to the
// engine imperatively, so swapping these on an actor switch is a display sync, never a reload.
type LookMirror = { gender: 'male' | 'female'; skin: string; charScale: number; heldWorldSize: boolean; hairSel: string; beardSel: string; hairColor: string; beardColor: string; currentClipId: string | null };
// ScenePreset and CharPreset now live in scene-doc.ts, which the autosave document shares.
// Auto-saved working character (localStorage). Stored WITHOUT the thumb data-URL, so it stays a few
// KB - no bloat - and a single key that's overwritten, never accumulated. Restored on next open.
const readAutosaveScene = (): SceneDoc | null => readScene();
const favKey = (kind: FavKind, name: string) => `${kind}:${name}`;
// Curated material presets: each scatters random variants into a baked, non-repetitive floor.
// blends_natural_01 is grouped in 16-index material blocks; the SOLID tiles are at offsets
// {0,5,6,7} per block (the others are transparent edge blends). Blocks: 0=sand, 16&32=grass,
// 48=dry grass, 64=dirt, 112=mud (verified from the in-game lawn reference).
const P = (base: string, ...idx: number[]) => idx.map((i) => `${base}_${i}`);
const NB = (b: number) => [b, b + 5, b + 6, b + 7].map((i) => `blends_natural_01_${i}`);
const FLOOR_PRESETS: [string, string[]][] = [
  ['Grass', [...NB(16), ...NB(32)]],
  ['Dry grass', NB(48)],
  ['Dirt', NB(64)],
  ['Sand', NB(0)],
  ['Asphalt', P('floors_exterior_street_01', 0, 1, 2, 3, 4, 5, 6, 7, 8)],
  ['Wood', P('floors_interior_tilesandwood_01', 47)],
];
// Named size anchors. The child/teen figures are the height curve child mods build on (a PZ child
// reads at about three quarters of an adult, a mid-teen at about nine tenths); the slider covers
// everything between and either side of them.
const SCALE_PRESETS: [string, number][] = [['Child', 0.75], ['Teen', 0.9], ['Adult', 1]];
const SCALE_MIN = 0.1, SCALE_MAX = 2;
interface Clip { id: string; name: string; actor: string; format: string; isMod: boolean; rel: string; modName?: string | null }
type AnimClipItem = Clip & GridItem & { savedPose?: { name: string; data: PoseData; base: Clip } };
type AnimalClipItem = AnimalClip & GridItem;
interface HairStyle { name: string; model?: string; texture?: string; isMod?: boolean; modName?: string | null }
interface HairData { hair: { male: HairStyle[]; female: HairStyle[] }; beards: HairStyle[] }
type HairItem = HairStyle & GridItem;

const firstLetter = (s: string) => (/[a-z]/i.test(s[0]) ? s[0].toUpperCase() : '#');

// Coarse clip category from the name (for the animation-grid facet).
function clipCategory(name: string): string {
  const n = name.toLowerCase();
  if (/aim/.test(n)) return 'Aim';
  if (/attack|swipe|stab|shoot|melee|slash|\bhit/.test(n)) return 'Attack';
  if (/reload|rack|chamber|bolt/.test(n)) return 'Reload';
  if (/walk/.test(n)) return 'Walk';
  if (/\brun/.test(n)) return 'Run';
  if (/sneak|crouch/.test(n)) return 'Sneak';
  if (/\bsit/.test(n)) return 'Sit';
  if (/climb|vault|fence/.test(n)) return 'Climb';
  if (/fall|trip/.test(n)) return 'Fall';
  if (/death|die|dead/.test(n)) return 'Death';
  if (/react|damage|bitten|bite/.test(n)) return 'React';
  if (/idle/.test(n)) return 'Idle';
  if (/turn/.test(n)) return 'Turn';
  return 'Other';
}

// Lucide icons for the mobile canvas overlay buttons (Equipped = shirt, Scene = sun).
function ShirtIcon({ size = 18 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z" /></svg>;
}
function SunIcon({ size = 18 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" /></svg>;
}
function BoxIcon({ size = 18 }: { size?: number }) { // Props (3D objects) overlay button
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></svg>;
}
function EyeIcon({ size = 20 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0" /><circle cx="12" cy="12" r="3" /></svg>;
}
function EyeOffIcon({ size = 20 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" /><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" /><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" /><line x1="2" x2="22" y1="2" y2="22" /></svg>;
}
function BodyIcon({ size = 16 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="4.5" r="1.6" /><path d="m9 20 3-6 3 6" /><path d="m5.5 8.5 6.5 2 6.5-2" /><path d="M12 10.5v3.5" /></svg>;
}
function GearIcon({ size = 16 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>;
}
function ChevronIcon({ dir, size = 16 }: { dir: 'up' | 'down'; size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={dir === 'up' ? 'm18 15-6-6-6 6' : 'm6 9 6 6 6-6'} /></svg>;
}
function RestartIcon({ size = 16 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>;
}

export function CharacterViewer({ proMode, onExitProMode, ctx, index, onCharacterName, auth, onRequestSignIn, uploads, displayNames, onOpenShared, projectsOpen, onProjectsClose, onProjectInfo, gunworks = null, gunworksReady = false }: { gunworks?: GunworksLink | null; gunworksReady?: boolean; ctx: Ctx; index: unknown; onCharacterName?: (name: string | null) => void; auth: AuthState; onRequestSignIn: () => void; uploads: CloudUploads; displayNames: DisplayNames | null; onOpenShared?: () => void; projectsOpen?: boolean; onProjectsClose?: () => void; onProjectInfo?: (p: ProjectInfo) => void; proMode?: boolean; onExitProMode?: () => void }) {
  const isMobile = useIsMobile();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CharacterEngine | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef(false);
  const pendingImportRef = useRef<ParsedChar | null>(null);
  const applyLookRef = useRef<((p: ParsedChar) => Promise<void>) | null>(null);
  // current character name (from an import or a saved preset), tracked so a share can record it
  const charNameRef = useRef<string | null>(null);
  const emitCharName = (n: string | null) => { charNameRef.current = n; onCharacterName?.(n); };
  const [importOpen, setImportOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const sceneLoadRef = useRef<Promise<void> | null>(null); // the boot restore of the autosaved scene, which a group build must not overlap
  const lookErrorsRef = useRef<string[] | null>(null); // set during a group build: garments that failed to load
  const restoreAbortRef = useRef(false); // a group build replaces the scene, so it stops the boot restore rather than waiting it out
  // Restore the last worked-on character: seed gender/skin from the autosave so the first body load
  // frames the right body, and queue the full look as a pending preset the load effect applies.
  const bootScene = useRef<SceneDoc | null>(readAutosaveScene());
  const bootChar = useRef<ActorSave | null>(bootScene.current?.characters[0] ?? null);
  const [gender, setGender] = useState<'male' | 'female'>(bootChar.current?.gender || 'male');
  const [skin, setSkin] = useState<string>(bootChar.current?.skin || (SKIN_TONES as Record<string, string[]>)[bootChar.current?.gender || 'male'][0]);
  // Character size. Seeded from the autosave so a scaled-down character comes back scaled down, and
  // pushed into the engine through applyCharScale so the two never drift.
  const [charScale, setCharScale] = useState<number>(bootChar.current?.scale ?? 1);
  const [heldWorldSize, setHeldWorldSize] = useState<boolean>(bootChar.current?.heldWorldSize ?? true);
  const [bodyTick, setBodyTick] = useState(0); // the body type lives on the engine's actor; this re-renders + autosaves
  const tones = (SKIN_TONES as Record<string, string[]>)[gender];
  // Zombie ("Zed") body skins, discovered from the assets (vanilla + mods) for the current gender.
  const [zombieSkins, setZombieSkins] = useState<string[]>([]);
  useEffect(() => { let ok = true; (async () => { try { const z = await listZombieSkins(ctx, gender); if (ok) setZombieSkins(z as string[]); } catch { /* ignore */ } })(); return () => { ok = false; }; }, [ctx, gender]);
  // Body model source: a "body mod" replaces the default MaleBody/FemaleBody (same file name), so more
  // than one source can provide it. Let the user pick which body to use (Vanilla vs the mod's), and
  // remember it globally (it's a viewing preference, not part of a saved character).
  type BodySource = { id: string; label: string; isMod: boolean; srcRef: unknown; realPath: string; format: string };
  const [bodySources, setBodySources] = useState<BodySource[]>([]);
  const [bodySourceId, setBodySourceId] = useState<string>(() => localStorage.getItem('pz-body-source') || '');
  // Tier-2 UV verdict for the loaded body: null when vanilla, else { score, compatible } comparing its UV
  // layout to vanilla's. compatible=false means painted (composite) clothing and stock skins may not align.
  const [uvVerdict, setUvVerdict] = useState<{ score: number; compatible: boolean } | null>(null);
  useEffect(() => { localStorage.setItem('pz-body-source', bodySourceId); }, [bodySourceId]);
  useEffect(() => { let ok = true; (async () => { try { const b = await listBodySources(ctx, gender); if (ok) setBodySources(b as BodySource[]); } catch { /* ignore */ } })(); return () => { ok = false; }; }, [ctx, gender]);
  // Skin-texture source: a texture/skin mod ships its own Body/<tone>.png, so the same tone can come
  // from Vanilla or a mod. Pick which one to paint; remembered globally (a viewing preference). Switching
  // is live (setSkin recomposites), so it is NOT a dep of the body-load effect - a ref feeds the boot path.
  type TexSource = { id: string; label: string; isMod: boolean; srcRef: unknown };
  const [texSources, setTexSources] = useState<TexSource[]>([]);
  const [texSourceId, setTexSourceId] = useState<string>(() => localStorage.getItem('pz-texture-source') || '');
  const texSourceIdRef = useRef(texSourceId);
  useEffect(() => { texSourceIdRef.current = texSourceId; localStorage.setItem('pz-texture-source', texSourceId); }, [texSourceId]);
  useEffect(() => { let ok = true; (async () => { try { const t = await listBodyTextureSources(ctx, gender); if (ok) setTexSources(t as TexSource[]); } catch { /* ignore */ } })(); return () => { ok = false; }; }, [ctx, gender]);
  const skinUrlCache = useRef<Map<string, string>>(new Map());
  useEffect(() => () => { for (const u of skinUrlCache.current.values()) URL.revokeObjectURL(u); }, []);
  const skinThumbUrl = async (name: string): Promise<string> => {
    const cache = skinUrlCache.current;
    const cached = cache.get(name); if (cached) return cached;
    const t = await (ctx.resolver as { resolveTexture(n: string): Promise<{ src: { readBytes(p: string): Promise<Uint8Array> }; realPath: string } | null> }).resolveTexture(`Body/${name}`);
    if (!t) return '';
    const b = await t.src.readBytes(t.realPath);
    const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([ab], { type: 'image/png' }));
    cache.set(name, url); return url;
  };
  const [status, setStatus] = useState('loading body…');
  const [nowPlaying, setNowPlaying] = useState('');
  const [animBrowser, setAnimBrowser] = useState(false); // animations browser: hop between clips + bulk-paste copied node edits
  const [worklistOpen, setWorklistOpen] = useState(false); // the clips-to-author list and its progress
  const [pairExportOpen, setPairExportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);     // save & bulk-export
  const [animScope, setAnimScope] = useState<'all' | 'worklist'>('all'); // which set the Animate tab lists
  const [restoreDismissed, setRestoreDismissed] = useState(false); // hides the restore nag for this session; the offer stays in the animations browser
  const [resetConfirm, setResetConfirm] = useState<{ name: string } | null>(null); // "save edited animation before resetting to idle?" prompt
  const [loadConfirm, setLoadConfirm] = useState<{ clip: AnimClipItem; name: string } | null>(null); // "save edits before loading a different animation?" prompt
  const [playing, setPlaying] = useState(true);
  const [tab, setTab] = useState<Tab>('character');
  const [equipTick, setEquipTick] = useState(0);
  const [, setBusy] = useState('');
  const [panelW, setPanelW] = useState(() => Number(localStorage.getItem('pz-panel-w')) || 480);
  const [sideCollapsed, setSideCollapsed] = useState(() => { try { return localStorage.getItem('pz-side-collapsed') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('pz-side-collapsed', sideCollapsed ? '1' : '0'); } catch { /* per-viewer convenience only */ } }, [sideCollapsed]);
  // mobile: the tabbed panel is a bottom drawer over a full-height canvas; keep the latest isMobile in
  // a ref so the async body-load can frame the camera for the current form factor without re-running.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [peeking, setPeeking] = useState(false); // press-and-hold to momentarily hide the drawer and see the character
  useEffect(() => { if (!drawerOpen) setPeeking(false); }, [drawerOpen]);
  const [mobileViewH, setMobileViewH] = useState(0);
  const isMobileRef = useRef(isMobile); isMobileRef.current = isMobile;
  const [clothOnBody, setClothOnBody] = useState(true);
  const [hidePainted, setHidePainted] = useState(false); // Tier-2: on a custom-UV body, drop composite (painted) items that won't align
  // A colour chosen for a tintable garment before it is worn. The thumbnail swatch is always shown for
  // tintable items (so it's clear what's tintable while browsing); picking a colour on an un-worn item
  // stashes it here and it's applied the moment the garment is equipped.
  const [pendingTints, setPendingTints] = useState<Record<string, number[]>>({});
  const [favs, setFavs] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('pz-favorites') || '[]') as string[]); } catch { return new Set(); } });
  useEffect(() => { localStorage.setItem('pz-favorites', JSON.stringify([...favs])); }, [favs]);
  const toggleFav = (kind: FavKind, name: string) => setFavs((s) => { const n = new Set(s); const k = favKey(kind, name); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // hair/beard selection lifted here so the Character tab and the Favorites tab agree on it
  const [hairSel, setHairSel] = useState('None');
  const [beardSel, setBeardSel] = useState('None');
  const [hairColor, setHairColor] = useState('#5a3a20');
  const [beardColor, setBeardColor] = useState('#5a3a20');
  const [equipOpen, setEquipOpen] = useState(false);
  const [sceneOpen, setSceneOpen] = useState(false); // the scene/lighting menu over the display view
  const [camOpen, setCamOpen] = useState(false);
  const [physicsOn, setPhysicsOn] = useState(false);
  const [physics, setPhysics] = useState<PhysicsSummary | null>(null);
  const [camViews, setCamViews] = useState<SavedView[]>([]);
  const [focusPicking, setFocusPicking] = useState(false);
  const [camTick, setCamTick] = useState(0); // the camera moved: drives the autosave, well behind the per-frame store
  const camStore = useMemo(createCamStore, []);
  const camTimer = useRef(0);
  const camSig = useRef('');
  const focusPickOff = useRef<(() => void) | null>(null);
  const [attachOpen, setAttachOpen] = useState<string | null>(null); // held item whose attachment picker is expanded
  // studio / export
  const [camPreset, setCamPreset] = useState<CamPreset>('orbit');
  const [studioAspect, setStudioAspect] = useState<number | null>(null);
  const [bg, setBg] = useState<BgConfig>(BG_DEFAULT);
  const [turntable, setTurntable] = useState(false);
  const [gifMode, setGifMode] = useState<'clip' | 'fixed'>('clip');
  const [mp4Seconds, setMp4Seconds] = useState(10);
  const [exp, setExp] = useState<ExportOpts>({ pngRes: 1080, gifRes: 512, gifColors: 256, gifFps: 24, mp4Res: 1080, mp4Fps: 30, mp4Codec: 'auto', mp4Quality: 'high' }); // advanced per-format export knobs
  const [viewfinder, setViewfinder] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [exporting, setExporting] = useState<{ label: string; progress: number } | null>(null);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [camMode, setCamMode] = useState<'orbit' | 'iso'>('orbit');
  const [isoMenuOpen, setIsoMenuOpen] = useState(true); // mobile: whether the iso facing compass is expanded
  const [facing, setFacing] = useState<number | null>(0);
  const [light, setLight] = useState<Light>({ ...LIGHT_DEFAULT });
  const [grid, setGrid] = useState(true);
  const [shadow, setShadow] = useState(true);
  const [names, setNames] = useState(false);
  const setL = (k: keyof Light, v: number) => { setLight((s) => ({ ...s, [k]: v })); engineRef.current?.setLight(k, v); };
  const [presets, setPresets] = useState<Record<string, CharPreset>>(() => { try { return JSON.parse(localStorage.getItem('pz-char-presets') || '{}'); } catch { return {}; } });
  useEffect(() => { localStorage.setItem('pz-char-presets', JSON.stringify(presets)); }, [presets]);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const quickSaveRef = useRef<() => void>(() => {}); // Ctrl+S target (kept fresh each render)
  const saveAsRef = useRef<() => void>(() => {});
  const markDirtyRef = useRef<() => void>(() => {}); // flags the pose dirty from the (set-once) onBoneEdit callback
  const poseDirtyRef = useRef(false);                // latest unsaved-edits flag for the beforeunload guard
  const settingsRef = useRef<Settings>(getSettings()); // current keybinds for the keydown handler (kept fresh via subscription)
  const [devMode, setDevMode] = useState(getSettings().devMode); // reactive: reveals developer/debug buttons
  useEffect(() => subscribeSettings((st) => { settingsRef.current = st; setDevMode(st.devMode); }), []);
  // Warn before the tab/window closes or reloads with unsaved pose edits (browser dialog; Electron's renderer
  // honours the same beforeunload cancel, so the desktop window won't quietly discard edits either).
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (poseDirtyRef.current && engineRef.current?.hasCurrentEdits()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
  const pendingPresetRef = useRef<CharPreset | null>(bootChar.current); // restore the autosaved look on first load
  const applyPresetLookRef = useRef<((p: CharPreset) => Promise<void>) | null>(null);
  const initedGenderRef = useRef<string | null>(null); // gender whose body has had its look applied (avoids a re-run wiping it)
  const bootedRef = useRef(false); // first body load + restore done -> safe to start auto-saving
  const scrubRef = useRef<HTMLInputElement>(null);
  const scrubbingRef = useRef(false);
  const playheadRef = useRef<HTMLDivElement>(null); // dopesheet playhead, positioned by onFrame without a re-render
  const trackGeomRef = useRef({ pad: 6, usable: 1, frames: 1 }); // dopesheet scene-frame->px mapping (inset so edge diamonds do not overflow), read by onSceneFrame + the Dopesheet

  const clips: Clip[] = useMemo(() => listClips(index), [index]);
  const clipItems = useMemo(() => clips.map((c) => ({ ...c, key: c.id, label: c.name, facet: clipCategory(c.name), source: c.modName || 'Vanilla' })), [clips]);
  const clipNames = useMemo(() => clips.map((c) => c.name), [clips]);
  const [currentClipId, setCurrentClipId] = useState<string | null>(null);
  // Each item's shown label is its translated display name when one is available (else the raw
  // item/model name). `search` keeps the raw name (and mod) matchable so people can still search by
  // the internal name. `display` is the translated name (or undefined) for capturing into a share.
  // The modded bodies in play (Vanilla excluded): used to tag clothing that is made for a given body,
  // so a "fits <body>" filter appears. Empty when no body mod is loaded, so the tag/filter stays hidden.
  const bodyMods = useMemo(() => bodySources.filter((b) => b.isMod).map((b) => ({ label: b.label, modId: (b as { modId?: string | null }).modId || null, infoId: (b as { infoId?: string | null }).infoId || null })), [bodySources]);
  const clothing = useMemo(() => (listClothing(index) as Array<{ name: string; kind: string; location: string; isMod: boolean; modName?: string | null; allowTint?: boolean; allowHue?: boolean; modId?: string | null; requires?: string[]; maleModel?: string; femaleModel?: string }>)
    .map((c) => { const display = displayNames?.get(c.name, c.modName) || undefined; const label = display || c.name;
      const bodyFit = clothingBodyFit(c, bodyMods) as string[]; // modded bodies this garment is made for
      return { ...c, key: c.name, label, display, bodyFit, search: `${label} ${c.name} ${c.modName || ''}`.toLowerCase(), facet: clothingGroup(c), source: c.modName || 'Vanilla' }; }), [index, displayNames, bodyMods]);
  // A garment is tintable exactly when the game says so: AllowRandomTint or AllowRandomHue (its base
  // texture is greyscale/white and takes a colour multiply). Only these get a colour picker.
  const tintableClothing = useMemo(() => new Set(clothing.filter((c) => c.allowTint || c.allowHue).map((c) => c.name)), [clothing]);
  // On a custom-UV body, painted-on (composite) clothing is drawn through the body's UV map and won't
  // line up; offer to hide it. Only meaningful when the current body's UV layout diverges from vanilla.
  const uvIncompatible = !!uvVerdict && !uvVerdict.compatible;
  const clothingShown = useMemo(() => (uvIncompatible && hidePainted ? clothing.filter((c) => c.kind !== 'composite') : clothing), [clothing, uvIncompatible, hidePainted]);
  const held = useMemo(() => (listHeldItems(index) as Array<{ name: string; mesh: string; texture?: string; scale?: number; isMod?: boolean; modName?: string | null; group: string; tags: string[]; attachSlots?: AttachSlot[]; attachmentType?: string | null; allAttachments?: Record<string, { offset: number[]; rotate: number[]; scale?: number }> }>)
    .map((h) => { const display = displayNames?.get(h.name, h.modName) || undefined; const label = display || h.name;
      return { ...h, key: h.name, label, display, search: `${label} ${h.name} ${h.modName || ''} ${(h.tags || []).join(' ')}`.toLowerCase(), facet: h.group, isMod: !!h.isMod, source: h.modName || 'Vanilla' }; }), [index, displayNames]);
  // raw item/model name -> shown label, so the Equipped panel and shares can display translated names too
  const nameToLabel = useMemo(() => { const m = new Map<string, string>(); for (const c of clothing) m.set(c.name, c.label); for (const h of held) m.set(h.name, h.label); return m; }, [clothing, held]);
  const heldSlots = useMemo(() => { const m = new Map<string, AttachSlot[]>(); for (const h of held) if (h.attachSlots?.length) m.set(h.name, h.attachSlots); return m; }, [held]);

  // ---- body attachments (weapons/gear on the player: bat on back, gun in a worn holster, ...) ----
  // A held-capable item can sit in a hand OR at a body location. The placement control lives on the
  // item itself (Equipped panel + Held browser), mirroring the L/R hand toggle - there is no separate
  // "attach" panel; picking a location just moves the item there.
  type HeldItem = (typeof held)[number];
  type BodyOpt = { slotType: string; slotName: string; location: string; attachmentName: string; transform: { bone: string; offset: number[]; rotate: number[]; scale?: number } };
  const [cardLoc, setCardLoc] = useState<{ item: HeldItem; x: number; y: number } | null>(null); // Held-card location popout
  const providers = useMemo(() => attachmentProviders(index) as Map<string, { provided: string[]; replacement: string | null }>, [index]);
  // Which slots are on the body: Back always, the rest only when the worn clothing provides them.
  // Studio deviation: the small-belt slots are always available too. In the game they need a worn belt
  // (only ~7 belt/tool-rig items provide them), but for a posing tool we always allow belt-valid tools
  // (hammer/knife/screwdriver/wrench/...) on the belt. Item-type validity still applies (a bat can't
  // belt), and holster/webbing/bedroll stay gated behind their items.
  const worn = useMemo(() => {
    const w = slotsFromWorn((engineRef.current?.clothingState() || []).map((c: { name: string }) => c.name), providers);
    w.provided.add('SmallBeltLeft'); w.provided.add('SmallBeltRight');
    return w;
  }, [providers, equipTick]);
  const availableSlots = useMemo(() => Object.entries(SLOTS).filter(([type, s]) => (s as { always?: boolean }).always || worn.provided.has(type)) as [string, { name: string; always?: boolean }][], [worn]);
  const heldByName = useMemo(() => { const m = new Map<string, HeldItem>(); for (const h of held) m.set(h.name, h); return m; }, [held]);
  // Valid body locations for each held item under the currently-worn clothing (items with none omitted).
  const optsByItem = useMemo(() => {
    const m = new Map<string, BodyOpt[]>();
    for (const h of held) {
      if (!h.attachmentType) continue;
      const opts = bodyAttachOptions(h.attachmentType, { provided: worn.provided, hasBag: worn.hasBag, gender }) as BodyOpt[];
      if (opts.length) m.set(h.name, opts);
    }
    return m;
  }, [held, worn, gender]);
  // Taking off the clothing that provided a slot removes whatever was attached there (like the game).
  useEffect(() => {
    const avail = new Set(availableSlots.map(([t]) => t));
    for (const b of engineRef.current?.bodyAttachState() ?? []) if (!avail.has(b.slotType)) engineRef.current?.detachFromBody(b.slotType);
  }, [availableSlots]);
  // Move an item to a body location (leaving the hand if it was held there, like the game).
  const placeOnBody = (item: HeldItem, slotType: string) => guard(async () => {
    const opt = (optsByItem.get(item.name) || (bodyAttachOptions(item.attachmentType!, { provided: worn.provided, hasBag: worn.hasBag, gender }) as BodyOpt[])).find((o) => o.slotType === slotType);
    if (!opt) return;
    if (engineRef.current!.isHeld(item.name)) await engineRef.current!.toggleHeld(item); // take it out of the hand first
    await engineRef.current!.attachToBody(item, slotType, opt.attachmentName, opt.transform);
  });
  // Return a body-attached item to the hand.
  const returnToHand = (item: HeldItem, slotType: string) => guard(async () => {
    engineRef.current!.detachFromBody(slotType);
    if (!engineRef.current!.isHeld(item.name)) await engineRef.current!.toggleHeld(item);
  });
  const detachBody = (slotType: string) => guard(async () => { engineRef.current!.detachFromBody(slotType); });
  const hairData = useMemo(() => listHair(index) as HairData, [index]);

  const idleClip = useMemo(() =>
    clips.find((c) => c.name === 'Bob_Idle') || clips.find((c) => /^bob_idle\b/i.test(c.name)) || clips.find((c) => c.actor.toLowerCase() === 'bob' && /idle/i.test(c.name)),
    [clips]);
  const thumbs = useMemo(() => new ThumbnailProvider(ctx, idleClip), [ctx, idleClip]);
  useEffect(() => () => thumbs.dispose(), [thumbs]);
  const preview = useMemo(() => new ClipPreview(ctx), [ctx]);
  useEffect(() => () => preview.dispose(), [preview]);
  const floorLib = useMemo(() => new FloorLibrary(ctx.resolver as ConstructorParameters<typeof FloorLibrary>[0]), [ctx]);
  const [floorSel, setFloorSel] = useState<string | null>(null);
  // Scene builder: curated vanilla tiles (needs the packs, so local game-files mode). Indexed lazily
  // the first time the Build tab opens. selectedTile is the brush for the (upcoming) placement step.
  const tileLib = useMemo(() => new TileLibrary(ctx.resolver as ConstructorParameters<typeof TileLibrary>[0]), [ctx]);
  const [tileReady, setTileReady] = useState<boolean | 'error'>(false);
  const [tileErr, setTileErr] = useState('');
  const [tileCat, setTileCat] = useState<TileCategory>('floor');
  const [selectedTile, setSelectedTile] = useState<string | null>(null); // the exact piece placed (the brush)
  const [selectedSet, setSelectedSet] = useState<string | null>(null);    // the material set whose pieces are shown
  // build modes: erase (touch has no right-click) and rectangle-fill (touch has no shift) as explicit
  // toggles; desktop keeps right-click-erase and shift-drag-rectangle too
  const [buildMode, setBuildModeState] = useState<'place' | 'erase'>('place');
  const [rectMode, setRectMode] = useState(false);
  const [eraseDepth, setEraseDepth] = useState(0); // phone erase-depth stepper (0 = top layer)
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [sceneTick, setSceneTick] = useState(0); // built tiles/props changed: drives the autosave + unsaved flag
  const applyBuildMode = (m: 'place' | 'erase') => { setBuildModeState(m); if (m === 'erase') { setEraseDepth(0); engineRef.current?.setEraseLayer(0); } engineRef.current?.setBuildMode(m); };
  const applyRectMode = (on: boolean) => { setRectMode(on); engineRef.current?.setRectMode(on); };
  const applyEraseDepth = (d: number) => { const v = Math.max(0, d); setEraseDepth(v); engineRef.current?.setEraseLayer(v); };
  useEffect(() => {
    if (tab !== 'build' || tileReady) return;
    let ok = true;
    tileLib.ensure().then(() => { if (ok) setTileReady(true); }).catch((e) => { if (ok) { setTileErr(e instanceof Error ? e.message : String(e)); setTileReady('error'); } });
    return () => { ok = false; };
  }, [tab, tileLib, tileReady]);
  // Browse by material set (walls collapse to one card per colour/wallpaper; other tiles are single-piece
  // sets). Picking a set selects its default piece; multi-piece sets reveal a piece picker.
  const tileSets = useMemo(() => (tileReady === true ? tileLib.sets(tileCat) : []), [tileReady, tileLib, tileCat]);
  const tileItems = useMemo(() => tileSets.map((s) => ({ key: s.id, label: s.label, facet: s.sheet, isMod: false, name: s.rep.name, setId: s.id, defaultPiece: s.defaultPiece, pieceCount: s.pieces.length, thumbTiles: (s.pieces.find((p) => p.tile.name === s.defaultPiece) ?? s.pieces[0]).tiles })), [tileSets]);
  const selectedSetObj = useMemo(() => tileSets.find((s) => s.id === selectedSet) ?? null, [tileSets, selectedSet]);
  const selPieceTiles = useMemo(() => selectedSetObj?.pieces.find((p) => p.tile.name === selectedTile)?.tiles ?? null, [selectedSetObj, selectedTile]);
  // 3D props: parse the item catalog for records that carry a 3D world/static model.
  type PropRec = { item: string; variant: string; mesh: string | null; hasModelBlock: boolean; displayCategory?: string; textureName: string | null; scale: number; wornBone?: string | null };
  type VehicleDef = { key: string; name: string; label: string; facet: string; nameKey: string; isMod: boolean; modName: string | null; skins: string[]; forced: number[] | null };
  const [buildTab, setBuildTab] = useState<'2d' | '3d' | 'vehicles'>('2d'); // Build sub-tab: 2D tile builder vs 3D-props browser
  const [inspectorOpen, setInspectorOpen] = useState(false);   // selected-prop controls popover (anchored to the Props button)
  const [actors, setActors] = useState<ActorInfo[]>([]);       // the cast, mirrored from the engine
  const [activeId, setActiveId] = useState('a1');              // sticky active survivor: every tab targets it
  const [sceneSel, setSceneSel] = useState<{ actors: string[]; props: number }>({ actors: [], props: 0 });
  const [modelOpen, setModelOpen] = useState(false);
  // Animals: the catalog comes from the model scripts, coats from media/textures/Body.
  const animals = useMemo(() => listAnimals(index) as AnimalDef[], [index]);
  const animalByKey = useMemo(() => new Map(animals.map((a) => [a.key, a])), [animals]);
  const animalTexAll = useMemo(() => (listAnimalTextures(ctx) as Promise<AnimalTex[]>).catch(() => [] as AnimalTex[]), [ctx]);
  const [animalTex, setAnimalTex] = useState<AnimalTex[]>([]);
  useEffect(() => { let ok = true; void animalTexAll.then((t) => { if (ok) setAnimalTex(t); }); return () => { ok = false; }; }, [animalTexAll]);
  const coatsOfDef = useCallback((def: AnimalDef) => animalTextures(def, animalTex, animals) as AnimalTex[], [animalTex, animals]);
  const animalBodies = useRef(new Map<string, Promise<{ meshGlb: Uint8Array; texture: Uint8Array | null }>>());
  const animalBody = (def: AnimalDef, texture: string | null) => {
    const k = `${def.key}|${texture ?? ''}`;
    let p = animalBodies.current.get(k);
    if (!p) { p = resolveAnimal(ctx, def, texture) as Promise<{ meshGlb: Uint8Array; texture: Uint8Array | null }>; p.catch(() => animalBodies.current.delete(k)); animalBodies.current.set(k, p); }
    return p;
  };
  const activeAnimal = actors.find((x) => x.id === activeId)?.animal ?? null;
  const activeAnimalDef = activeAnimal ? animalByKey.get(activeAnimal.key) ?? null : null;
  const animalClipItems = useMemo(() => (activeAnimalDef?.clips ?? []).map((c) => ({ ...c, key: c.id, label: c.name, facet: clipCategory(c.name), source: c.modName || 'Vanilla' })) as AnimalClipItem[], [activeAnimalDef]);
  // Per-survivor look mirrors. These states drive no engine effect on their own (the setters push
  // imperatively), so switching survivors is a pure display swap, not a reload.
  const lookByActor = useRef(new Map<string, LookMirror>());
  const buildPresetRef = useRef<((name: string) => CharPreset) | null>(null);
  const loadedSig = useRef(new Map<string, string>());         // actorId -> the body signature already loaded for it
  const sceneRestoredRef = useRef(false);                      // the saved cast is restored once, after the first body lands
  const bodyWaiters = useRef<(() => void)[]>([]);              // resolved when a body load settles, so a scene restore can sequence
  const prevActiveRef = useRef('a1');
  const [propMore, setPropMore] = useState(false);             // mobile prop sheet: reveal texture + attachments
  const propRecords = useMemo<PropRec[]>(() => { try { return (parseMod(index as never).records as PropRec[]).filter((r) => r.variant === 'base' && !!r.mesh && r.hasModelBlock); } catch { return []; } }, [index]);
  // Browser = every held item / weapon (their 3D model, categorised by held group) UNION the world-object props,
  // deduped by name. Held come first so weapons keep their friendly labels + weapon categories.
  const propItems = useMemo(() => {
    const seen = new Set<string>();
    const out: { key: string; label: string; facet: string; isMod: boolean; search?: string; rec: PropRec; worn?: typeof clothing[number] }[] = [];
    for (const h of held) {
      if (!h.mesh) continue; const k = h.name.toLowerCase(); if (seen.has(k)) continue; seen.add(k);
      out.push({ key: h.name, label: h.label, facet: h.facet || 'Held', isMod: !!h.isMod, search: h.search, rec: { item: h.name, variant: 'base', mesh: h.mesh, textureName: h.texture ?? null, scale: h.scale ?? 1, hasModelBlock: true, displayCategory: h.facet } });
    }
    for (const c of clothing as (typeof clothing[number] & { attachBone?: string | null; textureChoices?: string[] })[]) {
      if (!(c.kind === 'static' || (c.kind === 'mesh' && c.attachBone))) continue;
      const mesh = c.maleModel || c.femaleModel; if (!mesh) continue;
      const key = `worn:${c.name}`;
      out.push({ key, label: c.label, facet: c.facet === 'head' ? 'Hats & masks' : 'Worn accessories', isMod: c.isMod, search: c.search, worn: c,
        rec: { item: key, variant: 'base', mesh, textureName: c.textureChoices?.[0] ?? null, scale: 1, hasModelBlock: true, wornBone: c.attachBone || 'Bip01_Head' } });
    }
    for (const r of propRecords) { const k = r.item.toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push({ key: r.item, label: r.item, facet: r.displayCategory || 'Other', isMod: false, rec: r }); }
    return out;
  }, [held, clothing, propRecords]);
  const placeProp = async (rec: PropRec) => {
    try {
      const a = await resolveIconAssets(ctx, rec) as { meshGlb: Uint8Array | null; texture: Uint8Array | null; scale: number; subMesh: string | null };
      if (a.meshGlb) { await engineRef.current?.beginPropPlacement(a.meshGlb, a.texture, a.scale, rec.item, a.subMesh, rec.wornBone); if (isMobile) setDrawerOpen(false); } // prop rides the cursor; click to drop
    } catch (e) { console.warn('prop place failed', e); }
  };
  const vehicles = useMemo<VehicleDef[]>(() => { try { return listVehicles(index) as VehicleDef[]; } catch { return []; } }, [index]);
  const vehicleByKey = useMemo(() => new Map(vehicles.map((v) => [v.key, v])), [vehicles]);
  const [vehicleNames, setVehicleNames] = useState<Map<string, string>>(() => new Map());
  useEffect(() => { let ok = true; void (loadVehicleNames(ctx) as Promise<Map<string, string>>).then((m) => { if (ok) setVehicleNames(m); }, () => {}); return () => { ok = false; }; }, [ctx]);
  const vehicleLabel = useCallback((v: VehicleDef) => vehicleNames.get(v.nameKey.toLowerCase()) ?? v.label, [vehicleNames]);
  const vehicleItems = useMemo(() => vehicles.map((v) => ({ key: v.key, label: vehicleLabel(v), facet: v.facet, isMod: v.isMod, source: v.modName ?? undefined, search: `${v.name} ${vehicleLabel(v)}`.toLowerCase(), def: v })), [vehicles, vehicleLabel]);
  const vehicleAssets = useRef(new Map<string, Promise<VehicleAsset>>());
  const vehicleAsset = (v: VehicleDef, skin: number) => {
    const k = `${v.key}|${skin}`;
    let p = vehicleAssets.current.get(k);
    if (!p) { p = resolveVehicle(ctx, v, skin) as Promise<VehicleAsset>; p.catch(() => vehicleAssets.current.delete(k)); vehicleAssets.current.set(k, p); }
    return p;
  };
  const placeVehicle = async (v: VehicleDef) => {
    try {
      await engineRef.current?.beginVehiclePlacement(await vehicleAsset(v, 0), randomVehiclePaint(v) as number[]);
      if (isMobile) setDrawerOpen(false);
    } catch (e) { console.warn('vehicle place failed', e); }
  };
  const paintVehicle = (paint: number[], commit: boolean) => engineRef.current?.setSelectedVehiclePaint(paint, commit);
  const skinVehicle = async (v: VehicleDef, skin: number) => {
    const r = ctx.resolver as { resolveTexture(n: string): Promise<{ src: { readBytes(p: string): Promise<Uint8Array> }; realPath: string } | null> };
    const hit = v.skins[skin] ? await r.resolveTexture(v.skins[skin]) : null;
    await engineRef.current?.setSelectedVehicleSkin(skin, hit ? await hit.src.readBytes(hit.realPath) : null);
  };
  // Rehydrate placed props from a preset: re-resolve each by item name, restore transform + sticky + weapon parts.
  const loadProps = async (saves: PropSave[] | undefined) => {
    const eng = engineRef.current; if (!eng) return;
    eng.clearProps();
    if (!saves?.length) return;
    for (const s of saves) {
      try {
        if (s.vehicle) { const v = vehicleByKey.get(s.item); if (v) await eng.addSavedVehicle(await vehicleAsset(v, s.vehicle.skin), s); continue; }
        const it = propItems.find((p) => p.key === s.item); if (!it) continue; // item no longer in the loaded mod set
        const a = await resolveIconAssets(ctx, it.rec) as { meshGlb: Uint8Array | null; texture: Uint8Array | null; scale: number; subMesh: string | null };
        if (!a.meshGlb) continue;
        const slots = heldSlots.get(s.item);
        const attachments = s.attachments.map((sa) => { const opt = slots?.find((x) => x.slot === sa.slot)?.options.find((o) => o.partName === sa.partName); return opt ? { slot: sa.slot, option: opt } : null; }).filter(Boolean) as { slot: string; option: AttachOption }[];
        await eng.addSavedProp({ glb: a.meshGlb, texture: a.texture, subMesh: a.subMesh, baseScale: a.scale, save: s, attachments, wornBone: it.rec.wornBone });
      } catch (e) { console.warn('prop load failed', s.item, e); }
    }
    eng.relinkPropAttachments();
  };
  // Rehydrate placed 2D tiles from a preset: re-resolve each tile's texture by name and rebuild it at its cell.
  const loadTiles = async (saves: TileSave[] | undefined) => {
    const eng = engineRef.current; if (!eng) return;
    eng.clearTiles();
    if (!saves?.length) return;
    try { await tileLib.ensure(); } catch { return; } // the tile index is otherwise only built when the Build tab opens
    for (const t of saves) {
      try {
        if (t.slot === 'floor' || t.slot === 'rug') {
          const tex = await tileLib.flatTexture(t.name);
          if (tex) eng.addSavedTile(t.gx, t.gy, { tex, kind: t.slot === 'rug' ? 'rug' : 'floor', name: t.name });
        } else {
          const s = await tileLib.spriteTexture(t.name);
          if (s) eng.addSavedTile(t.gx, t.gy, { tex: s.tex, kind: 'object', objectSlot: t.slot, name: t.name, fullW: s.full.w, fullH: s.full.h });
        }
      } catch (e) { console.warn('tile load failed', t.name, e); }
    }
  };
  type PropTexXf = { flipU: boolean; flipV: boolean; rot: number };
  const [selectedProp, setSelectedProp] = useState<{ name: string; count: number; texXf: PropTexXf; sticky: boolean; align: boolean; attached: string | null; attachments: { slot: string; partName: string }[]; vehicle: { key: string; skin: number; paint: number[] } | null } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null); // shift-drag selection box, drawn over the canvas
  const [twistInfo, setTwistInfo] = useState<{ x: number; y: number; axis: 'view' | 'x' | 'y' | 'z'; dir: { x: number; y: number }; tilt: number } | null>(null); // scroll-rotate axis gizmo over the dragged bone
  const [editState, setEditState] = useState<{ active: boolean; clip: string | null; editable: boolean; bones: string[] }>({ active: false, clip: null, editable: false, bones: [] }); // animation pose editor
  const [editOpen, setEditOpen] = useState(false); // editor panel popover visibility (toggled from the top-right button)
  const [dressState, setDressState] = useState<{ worn: boolean; shown: boolean }>({ worn: false, shown: false }); // skirt/dress bones + mesh: worn = a garment forces it on
  const bottomBarRef = useRef<HTMLDivElement>(null); // dopesheet + transport bar, so the editor panel can sit above it
  const [bottomBarH, setBottomBarH] = useState(0);
  const [physPanelOpen, setPhysPanelOpen] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null), toolbarRef = useRef<HTMLDivElement>(null);
  const panelLayout = usePanelLayout(viewportRef, toolbarRef, bottomBarH, isMobile);
  const floatingRef = useRef(panelLayout.floating); floatingRef.current = panelLayout.floating;
  /** Show a panel in the dock (replacing whatever docked panel was there) or in its own window if it was torn off. */
  const openPanel = (id: PanelId, open = true) => {
    const set: Record<PanelId, (v: boolean) => void> = { equip: setEquipOpen, scene: setSceneOpen, camera: setCamOpen, pose: setEditOpen, physics: setPhysPanelOpen, model: setModelOpen, prop: setInspectorOpen };
    if (open && !floatingRef.current[id]) for (const k of Object.keys(set) as PanelId[]) if (k !== id && !floatingRef.current[k]) set[k](false);
    if (open) lastSheetTab.current = id;
    set[id](open);
  };
  const lastSheetTab = useRef<PanelId>('equip');
  useEffect(() => { if (editState.active && isMobile) openPanel('pose'); }, [editState.active, isMobile]); // a phone has no Pose button: editing brings its tab up
  const [timelineOpen, setTimelineOpen] = useState(false); // the scene timeline outside pose editing (position keys, follow, paths)
  const [seqOpen, setSeqOpen] = useState(false);
  const [seqEntries, setSeqEntriesState] = useState<SeqEntry[]>(() => { try { return JSON.parse(localStorage.getItem(SEQ_STORE) || '[]'); } catch { return []; } });
  const setSeqEntries = (e: SeqEntry[]) => { setSeqEntriesState(e); try { localStorage.setItem(SEQ_STORE, JSON.stringify(e)); } catch { /* storage off: the sequence lives for this session */ } };
  const [seqBuilt, setSeqBuilt] = useState<string | null>(null);
  const [seqBuilding, setSeqBuilding] = useState(false);
  useEffect(() => { const el = bottomBarRef.current; if (!el) { setBottomBarH(0); return; } const ro = new ResizeObserver(() => setBottomBarH(el.offsetHeight)); ro.observe(el); setBottomBarH(el.offsetHeight); return () => ro.disconnect(); }, [editState.active, isMobile]);
  const [keySel, setKeySel] = useState<Set<string>>(() => new Set()); // selected keyframes as "bone@tick" ids (shared with the Dopesheet + the keydown handler)
  const keySelRef = useRef(keySel); keySelRef.current = keySel; // for the global keydown handler
  const [selectedBones, setSelectedBones] = useState<string[]>([]);
  const [boneTick, setBoneTick] = useState(0); // bump after setBoneEdit so the panel re-reads engine values
  const [, setBoneSearch] = useState('');
  const [saveAsName, setSaveAsName] = useState('');
  const capturePreview = (): string | undefined => { try { return engineRef.current?.snapshotFront(260, 340, '#1b1d24'); } catch { return undefined; } };
  const pose = usePoseEditor({ engineRef, editState, contextKey: activeId, saveAsName, capture: capturePreview, bump: () => setBoneTick((t) => t + 1), toast: setNowPlaying, onSavedAs: (n) => { setSaveAsName(n); setCurrentClipId(`saved-pose:${n}`); } });
  const animProject = useAnimProject({ engineRef, boneTick, bump: () => setBoneTick((t) => t + 1), toast: setNowPlaying });
  const savedPoseClips = useMemo<AnimClipItem[]>(() => {
    const out: AnimClipItem[] = [];
    for (const [name, data] of Object.entries(pose.posePresets)) {
      const base = clips.find((c) => (data.rel && c.rel === data.rel) || (data.id && c.id === data.id))
        ?? clips.find((c) => c.name === data.clip);
      if (!base) continue;
      out.push({ ...base, id: `saved-pose:${name}`, key: `saved-pose:${name}`, name, label: name,
        rel: `saved-pose:${name}`, format: data.format || base.format, facet: 'Saved animations',
        source: 'Saved animations', isMod: false, search: `${name} ${data.clip}`.toLowerCase(),
        savedPose: { name, data, base } });
    }
    return out;
  }, [clips, pose.posePresets]);

  // Animation-browsing state read back out of the engine after every edit: which clips carry edits,
  // when each was last touched (the "last modified" sort), and the worklist slice of the clip list.
  const clipEditMap = useMemo(() => engineRef.current?.clipEditMap() ?? new Map<string, string[]>(), [boneTick, index]); // eslint-disable-line react-hooks/exhaustive-deps
  const editedCount = useMemo(() => engineRef.current?.editedClipRels().size ?? 0, [boneTick, index]); // eslint-disable-line react-hooks/exhaustive-deps
  const clipEditedAt = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of engineRef.current?.editedClips() ?? []) m.set(c.rel, c.editedAt);
    return m;
  }, [boneTick, index]); // eslint-disable-line react-hooks/exhaustive-deps
  const crowdPoseItems = useMemo(() => [...savedPoseClips, ...clipItems] as AnimClipItem[], [savedPoseClips, clipItems]);
  const renderClipThumb = (it: AnimClipItem) => (it.savedPose?.data.thumb
    ? <img src={it.savedPose.data.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
    : <ClipThumb clip={it} thumbs={thumbs} preview={preview} />);
  const animClips = useMemo(() => {
    const eng = engineRef.current;
    if (animScope !== 'worklist' || !eng?.worklist()) return [...savedPoseClips, ...clipItems] as AnimClipItem[];
    // in worklist mode the list's own groups replace the name-derived category, so the facet dropdown
    // becomes the tier picker
    const out: typeof clipItems = [];
    for (const c of clipItems) { const w = eng.worklistItem(c.name); if (w) out.push({ ...c, facet: w.group }); }
    return out;
  }, [clipItems, savedPoseClips, animScope, boneTick]); // eslint-disable-line react-hooks/exhaustive-deps
  quickSaveRef.current = pose.requestSave;
  saveAsRef.current = pose.requestSaveAs;
  markDirtyRef.current = pose.markDirty; // onBoneEdit (set once) flags the pose dirty through this
  poseDirtyRef.current = pose.dirty;      // read by the beforeunload guard (registered once)
  const [placeHint, setPlaceHint] = useState<'character' | 'held' | 'prop' | 'floor' | null>(null); // live target while a prop rides the cursor
  const [placingProp, setPlacingProp] = useState<string | null>(null); // the prop item riding the cursor, so its grid thumbnail stays highlighted until placed
  const [gizmoMode, setGizmoModeState] = useState<'translate' | 'rotate' | 'scale'>('translate');
  const applyGizmoMode = (m: 'translate' | 'rotate' | 'scale') => { setGizmoModeState(m); engineRef.current?.setGizmoMode(m); };
  const [showGizmo, setShowGizmoFlag] = useState(false); // Blender-style: handles hidden by default, G/R/S transform
  const toggleGizmo = (on: boolean) => { setShowGizmoFlag(on); engineRef.current?.setShowGizmo(on); };
  const [camLock, setCamLockFlag] = useState(false); // mobile: two-finger gestures move the camera even with a prop selected
  const toggleCamLock = (on: boolean) => { setCamLockFlag(on); engineRef.current?.setCameraLock(on); };
  const [selectMode, setSelectModeFlag] = useState(false); // mobile: tap toggles a prop / drag draws a marquee
  const toggleSelectMode = (on: boolean) => { setSelectModeFlag(on); engineRef.current?.setSelectMode(on); };
  const [stickyDefault, setStickyDefaultFlag] = useState(true); // new props start sticky-armed
  const [alignDefault, setAlignDefaultFlag] = useState(true);   // new props align to the surface (+ live preview)
  const toggleStickyDefault = (on: boolean) => { setStickyDefaultFlag(on); engineRef.current?.setStickyDefault(on); };
  const toggleAlignDefault = (on: boolean) => { setAlignDefaultFlag(on); engineRef.current?.setAlignDefault(on); };
  const [modalLabel, setModalLabel] = useState<string | null>(null); // active modal-transform readout ("Move X")
  // entering the 3D-props browser sub-tab: free-orbit camera for placing (the tile brush is dropped by the brush effect).
  // prop clicks stay enabled on every tab (engine setPropMode(true) at boot); they just yield to an active tile brush.
  useEffect(() => {
    const eng = engineRef.current; if (!eng) return;
    if (tab === 'build' && buildTab !== '2d') eng.applyCameraPreset('orbit');
  }, [tab, buildTab]);
  // exports render the live scene, so deselect (drop the selection rim + close the inspector) before an export
  useEffect(() => { if (tab === 'export') { engineRef.current?.selectProp(null); setInspectorOpen(false); } }, [tab]);
  // per-prop UV fix for the selected prop (the rare mesh whose texture maps wrong, e.g. Battery)
  const applyPropTexXf = (xf: PropTexXf) => { setSelectedProp((s) => (s ? { ...s, texXf: xf } : s)); engineRef.current?.setSelectedPropTexXf(xf); };
  // sticky controls (the engine echoes new state back through onPropSelect, which updates selectedProp)
  const setPropSticky = (on: boolean) => engineRef.current?.setSelectedPropSticky(on);
  const setPropAlign = (on: boolean) => engineRef.current?.setSelectedPropAlign(on);
  const detachProp = () => engineRef.current?.detachSelectedProp();
  const setPropAttach = (slot: string, option: AttachOption | null) => { void engineRef.current?.setPropAttachment(slot, option); };
  // pick a set: select its default piece; on mobile collapse the drawer only when there's no piece to choose
  const pickSet = (item: { setId: string; defaultPiece: string; pieceCount: number }) => {
    if (item.setId === selectedSet) { setSelectedSet(null); setSelectedTile(null); return; }
    setSelectedSet(item.setId); setSelectedTile(item.defaultPiece);
    if (isMobile) setDrawerOpen(false); // the piece picker rides on the compact bar, so free the canvas
  };
  const pickPiece = (name: string) => { setSelectedTile(name); }; // stay put; the picker is always in reach
  // R / Shift+R step through the open set's pieces; number keys 1-9 jump straight to one. A ref keeps the
  // key handler (registered once) reading the current set/selection without re-binding on every change.
  const kb = useRef<{ buildMode: 'place' | 'erase'; set: TileSet | null; tile: string | null; hasSel: boolean; tilesActive: boolean; editing: boolean; anim: boolean }>({ buildMode, set: selectedSetObj, tile: selectedTile, hasSel: sceneSel.actors.length + sceneSel.props > 0, tilesActive: tab === 'build' && buildTab === '2d', editing: editState.active, anim: tab === 'animate' });
  kb.current = { buildMode, set: selectedSetObj, tile: selectedTile, hasSel: sceneSel.actors.length + sceneSel.props > 0, tilesActive: tab === 'build' && buildTab === '2d', editing: editState.active, anim: tab === 'animate' };
  const cyclePiece = (dir: number) => {
    const s = kb.current.set; if (!s || s.pieces.length < 2) return;
    const i = s.pieces.findIndex((p) => p.tile.name === kb.current.tile); const n = s.pieces.length;
    setSelectedTile(s.pieces[(((i < 0 ? 0 : i) + dir) % n + n) % n].tile.name);
  };
  const selectPieceByNumber = (idx: number) => { const s = kb.current.set; if (s && idx >= 0 && idx < s.pieces.length) setSelectedTile(s.pieces[idx].tile.name); };
  // The placement brush for the selected tile: floors/rugs become flat de-sheared tiles; walls/furniture
  // become camera-facing standing sprites. Leaving the Build tab clears it. Snap to the PZ-iso camera
  // so what you place reads correctly.
  const selectedTileInfo = selectedTile ? tileLib.get(selectedTile) : undefined;
  useEffect(() => {
    const eng = engineRef.current; if (!eng) return;
    const info = selectedTile ? tileLib.get(selectedTile) : undefined;
    if (tab !== 'build' || buildTab !== '2d' || !selectedTile || !info) { eng.setBuildBrush(null); return; }
    let ok = true;
    if (eng.camMode !== 'iso') eng.applyCameraPreset('iso');
    (async () => {
      if (info.category === 'floor' || info.category === 'overlay') {
        const tex = await tileLib.flatTexture(selectedTile);
        if (ok && tex) eng.setBuildBrush({ tex, kind: info.category === 'overlay' ? 'rug' : 'floor', name: selectedTile });
      } else {
        // wall or furniture (standing sprite). A multi-tile furniture facing carries sibling sprites as
        // `parts` (offset cells) so the whole couch/bed places together and previews together.
        const piece = selectedSetObj?.pieces.find((p) => p.tile.name === selectedTile);
        const s = await tileLib.spriteTexture(selectedTile);
        if (!ok || !s) return;
        const objectSlot = info.category === 'wall' ? 'wall' as const : 'furniture' as const;
        const parts: TileBrushPart[] = [];
        for (const pt of (piece ? piece.tiles.slice(1) : [])) {
          const ps = await tileLib.spriteTexture(pt.tile.name);
          if (ps) parts.push({ tex: ps.tex, fullW: ps.full.w, fullH: ps.full.h, dx: pt.dx, dy: pt.dy, name: pt.tile.name });
        }
        if (ok) eng.setBuildBrush({ tex: s.tex, kind: 'object', objectSlot, name: selectedTile, fullW: s.full.w, fullH: s.full.h, parts: parts.length ? parts : undefined });
      }
    })();
    return () => { ok = false; };
  }, [tab, buildTab, selectedTile, selectedSetObj, tileLib]);
  // Desktop keyboard shortcuts while on the Build tab: E toggles erase. In PLACE mode R / Shift+R step
  // through the open set's pieces and 1-9 jump to one; in ERASE mode R cycles which stacked item is
  // targeted. Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) undo/redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const eng = engineRef.current; if (!eng) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const hasSel = kb.current.hasSel, tiles = kb.current.tilesActive, editing = kb.current.editing;
      const kbd = settingsRef.current.keys; // user-configurable binds
      if (matchBind(e, kbd.toggleSidebar)) { e.preventDefault(); setSideCollapsed((v) => !v); return; }
      // Clip transport (animate tab or pose editor): space play/pause, arrows step a frame, shift+arrows to the ends.
      if ((kb.current.anim || editing) && !eng.boneModalActive()) {
        if (matchBind(e, kbd.playPause)) { e.preventDefault(); setPlaying(eng.togglePlay()); return; }
        if (matchBind(e, kbd.clipStart)) { e.preventDefault(); eng.seekClipEdge(false); return; }
        if (matchBind(e, kbd.clipEnd)) { e.preventDefault(); eng.seekClipEdge(true); return; }
        if (matchBind(e, kbd.stepPrev)) { e.preventDefault(); eng.stepFrame(-1); return; }
        if (matchBind(e, kbd.stepNext)) { e.preventDefault(); eng.stepFrame(1); return; }
      }
      if (!tiles && !eng.boneModalActive()) {
        const views: [string, CameraView][] = [['viewFrame', 'frame'], ['viewFront', 'front'], ['viewBack', 'back'], ['viewRight', 'right'], ['viewLeft', 'left'], ['viewTop', 'top'], ['viewBottom', 'bottom'], ['viewOpposite', 'opposite'], ['orbitLeft', 'orbitLeft'], ['orbitRight', 'orbitRight'], ['orbitUp', 'orbitUp'], ['orbitDown', 'orbitDown']];
        const hit = views.find(([id]) => matchBind(e, kbd[id]));
        if (hit) { e.preventDefault(); eng.viewNumpad(hit[1]); return; }
        if (matchBind(e, kbd.viewIso)) { e.preventDefault(); eng.setCamMode('iso'); return; }
      }
      if (!hasSel && !tiles && !editing) return; // no build/edit context: leave the remaining keys alone
      // Deselect / cancel: clear a keyframe selection first, else drop a modal transform / placement.
      if (matchBind(e, kbd.deselect)) { if (eng.boneModalActive()) { e.preventDefault(); eng.cancelBoneModal(); return; } if (keySelRef.current.size) { e.preventDefault(); setKeySel(new Set()); return; } eng.modalCancel(); eng.cancelPropPlacement(); eng.clearSelection(); return; } // never clears the ACTIVE survivor, only the transform selection
      // Delete: selected keyframes, else the selected prop. Backspace stays an alias while Delete is the default bind.
      if (matchBind(e, kbd.delete) || (kbd.delete?.key === 'Delete' && e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey)) {
        if (keySelRef.current.size) { e.preventDefault(); const { bones, scene } = splitKeySel(keySelRef.current); if (bones.length) eng.deleteKeys(bones); if (scene.length) eng.deleteSceneKeys(scene); setKeySel(new Set()); setBoneTick((t) => t + 1); return; }
        if (hasSel) { e.preventDefault(); eng.deleteSelectedProp(); return; }
        return;
      }
      if (editing && matchBind(e, kbd.saveAs)) { e.preventDefault(); saveAsRef.current(); return; }
      if (editing && matchBind(e, kbd.savePose)) { e.preventDefault(); quickSaveRef.current(); return; } // save the current pose
      if (hasSel && matchBind(e, kbd.duplicate)) { e.preventDefault(); eng.duplicateSelectedProp(); return; } // duplicate selected prop
      if (editing && matchBind(e, kbd.copyKeys) && keySelRef.current.size) { e.preventDefault(); eng.copyKeys(splitKeySel(keySelRef.current).bones); return; } // copy selected bone keyframes
      if (editing && matchBind(e, kbd.pasteKeys) && eng.keyClipboardSize()) { e.preventDefault(); const p = eng.pasteKeysAt(eng.currentTick()); setKeySel(new Set(p.map((m) => keyId(m.bone, m.tick)))); setBoneTick((t) => t + 1); return; } // paste at playhead
      if (editing && eng.pointerOverCanvas() && !eng.boneModalActive()) { // over the 3D view A takes every pose node; over the timeline the dopesheet takes it first
        if (matchBind(e, kbd.selectAll)) { e.preventDefault(); eng.selectAllHandles(); return; }
        if (matchBind(e, kbd.deselectAll)) { e.preventDefault(); eng.selectBones([]); return; }
      }
      if (matchBind(e, kbd.undo)) { e.preventDefault(); eng.undo(); return; }
      if (matchBind(e, kbd.redo) || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z')) { e.preventDefault(); eng.redo(); return; } // Ctrl+Shift+Z stays a redo alias
      if (e.ctrlKey || e.metaKey) return; // an unbound command combo: don't let it fall through to the single-key shortcuts below
      if (editing && e.key.toLowerCase() === 'r' && eng.isDraggingBone()) { e.preventDefault(); eng.cycleTwistAxis(); return; } // R while scroll-rotating a bone: cycle the twist axis
      if (editing) { // Blender-style modal transform of the selected pose node(s): G move, R rotate, X/Y/Z lock axis, Enter confirm
        if (eng.boneModalActive()) {
          if (e.key === 'Enter') { e.preventDefault(); eng.confirmBoneModal(); return; }
          const ax = e.key.toLowerCase();
          if (ax === 'x' || ax === 'y' || ax === 'z') { e.preventDefault(); eng.boneModalAxis(ax); return; }
        }
        const gk = e.key.toLowerCase();
        if (gk === 'g') { e.preventDefault(); eng.startBoneModal('move'); return; }
        if (gk === 'r' && !eng.isDraggingBone()) { e.preventDefault(); eng.startBoneModal('rotate'); return; }
      }
      if (hasSel) { // a selected model or prop (any tab): Blender-style G move, R rotate, S scale, X/Y/Z lock axis, Enter confirm
        if (e.key === 'Enter') { e.preventDefault(); eng.modalConfirm(); return; }
        const gk = e.key.toLowerCase();
        if (gk === 'g') { e.preventDefault(); eng.startModalTransform('move'); return; }
        if (gk === 'r') { e.preventDefault(); eng.startModalTransform('rotate'); return; }
        if (gk === 's') { e.preventDefault(); eng.startModalTransform('scale'); return; }
        if (gk === 'x' || gk === 'y' || gk === 'z') { e.preventDefault(); eng.modalSetAxis(gk); return; }
        return;
      }
      if (!tiles || e.altKey) return; // tile keybindings only while the 2D tile builder is active
      const mode = kb.current.buildMode;
      const k = e.key.toLowerCase();
      if (k === 'e') { e.preventDefault(); applyBuildMode(mode === 'erase' ? 'place' : 'erase'); }
      else if (k === 'r') {
        e.preventDefault();
        if (mode === 'erase') { eng.cycleEraseLayer(1); setEraseDepth(eng.eraseLayerInfo().index); }
        else cyclePiece(e.shiftKey ? -1 : 1);
      } else if (mode === 'place' && e.key >= '1' && e.key <= '9') { e.preventDefault(); selectPieceByNumber(Number(e.key) - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // single-tile floor, used when loading a saved character whose floor was a specific tile
  const pickFloor = async (name: string) => { setFloorSel(name); try { engineRef.current?.setFloor(await floorLib.texture(name), 1); } catch { /* ignore */ } };
  const pickPreset = async (name: string, tiles: string[]) => {
    setFloorSel('preset:' + name);
    try {
      // a single-variant preset (e.g. Wood) needs no variation/blend - use the clean single-tile path
      if (tiles.length === 1) engineRef.current?.setFloor(await floorLib.texture(tiles[0]), 1);
      else engineRef.current?.setFloor(await floorLib.presetTexture(tiles, name, 8), 8);
    } catch { /* ignore */ }
  };
  const clearFloor = () => { setFloorSel(null); engineRef.current?.setFloor(null); };
  // scrolling detaches the fixed-position hover preview from its cell - hide it
  useEffect(() => { const off = () => preview.stop(); window.addEventListener('wheel', off, { passive: true }); return () => window.removeEventListener('wheel', off); }, [preview]);
  useEffect(() => { localStorage.setItem('pz-panel-w', String(panelW)); }, [panelW]);


  // engine once; refit the canvas whenever its container resizes (window OR splitter drag)
  useEffect(() => {
    const eng = new CharacterEngine(canvasRef.current!, ctx);
    eng.onClipName = setNowPlaying;
    eng.onFrame = (t, dur) => { const frac = dur ? Math.min(t, dur) / dur : 0; const el = scrubRef.current; if (el && !scrubbingRef.current) el.value = String(frac * 1000); const pf = gwPreview.current ? eng.playheadFrac() : 0; gwFrac.current = pf; gwPreview.current?.(pf); }; // events sit on the edit timeline, which retime, trim and freeze all move away from the base clip's clock
    eng.onSceneFrame = (frame, total) => { const ph = playheadRef.current; if (!ph) return; const g = trackGeomRef.current; ph.style.left = `${g.pad + Math.max(0, Math.min(1, frame / Math.max(1, total))) * g.usable}px`; };
    eng.onPlaying = setPlaying; // a one-shot clip finishing flips the play/pause button back to play
    eng.onCamMode = setCamMode; // keep the Scene-tab toggle in sync with auto-switches
    eng.onShot = (info) => {
      camStore.set(info);
      const sig = JSON.stringify(info.shot); // not the whole info: its blur progress changes every frame while sharpening
      if (sig === camSig.current) return;
      camSig.current = sig;
      clearTimeout(camTimer.current); camTimer.current = window.setTimeout(() => setCamTick((t) => t + 1), 400);
    };
    eng.onViewfinder = setViewfinder; // studio letterbox rect (CSS px)
    eng.onPhysics = (s) => { setPhysics(s); setPhysicsOn(eng.physicsViewOn()); setBoneTick((t) => t + 1); };
    eng.onHistory = (u, r) => { setCanUndo(u); setCanRedo(r); setSceneTick((t) => t + 1); }; // every tile/prop commit, undo and redo passes here
    eng.onPropSelect = (info) => { setSelectedProp(info); if (info) { if (isMobileRef.current) { setDrawerOpen(false); setSceneOpen(false); setEquipOpen(false); } else openPanel('prop'); } }; // desktop: open the detail popover. mobile: the bottom bar owns it, so just free the canvas
    eng.onActors = (list, id) => { setActors(list); setActiveId(id); };
    eng.onSceneSelect = (sel) => { setSceneSel(sel); if (sel.actors.length && !isMobileRef.current) openPanel('model'); }; // a phone's sheet would cover the body the tap was aimed at
    eng.onActorWarn = (m) => setNowPlaying(m);
    eng.onDuplicateActor = (srcId) => { void addSurvivorRef.current?.('duplicate', undefined, srcId); };
    eng.onMarquee = (r) => setMarqueeRect(r); // shift-drag box: draw it over the canvas
    eng.onTwist = (info) => setTwistInfo(info); // scroll-rotate: show the live angle + active axis over the bone
    eng.onEditState = (s) => { setEditState(s); setEditOpen(s.active); if (s.active) { setSaveAsName(s.clip ? s.clip + '_Edited' : ''); setSceneOpen(false); setEquipOpen(false); setInspectorOpen(false); } else { setSelectedBones([]); setBoneSearch(''); } };
    eng.onBoneSelect = setSelectedBones;
    eng.onDressState = setDressState; // skirt/dress toggle reflects worn-garment auto-show
    setDressState({ worn: eng.dressWornNow(), shown: eng.dressVisible() }); // seed from the already-loaded body
    eng.onBoneEdit = () => { setBoneTick((t) => t + 1); markDirtyRef.current(); }; // a gizmo drag changed a bone: refresh the panel readouts + flag unsaved
    eng.onProjectChange = () => setBoneTick((t) => t + 1); // worklist progress: re-render + autosave, without flagging the pose unsaved
    eng.onPlacementHint = setPlaceHint; // live "will drop on: character/prop/floor" hint while placing
    eng.onPlacing = setPlacingProp; // highlight the placing item's thumbnail until it drops
    eng.onModalChange = setModalLabel; // Blender-style modal-transform status ("Move X")
    eng.setPropMode(true); // prop clicks enabled on every tab (the engine yields to an active tile brush)
    eng.tileDepth = (name) => tileLib.depthTexture(name);
    engineRef.current = eng;
    if (import.meta.env.DEV) (window as { __survivorEngine?: unknown }).__survivorEngine = eng; // lets a test measure the running app
    eng.refreshActors();
    const applyEngineSettings = (st: Settings) => { eng.setCameraControls(st.camera); eng.setNodeStyle({ scale: st.nodes.scale, opacity: st.nodes.opacity, selectedOpacity: st.nodes.selectedOpacity, colors: Object.fromEntries(Object.entries(st.nodes.colors).map(([k, v]) => [k, hexToInt(v)])) }); };
    applyEngineSettings(getSettings());
    const unsubSettings = subscribeSettings(applyEngineSettings); // live camera-control + node-style updates from the settings modal
    const ro = new ResizeObserver(() => eng.resize());
    if (canvasRef.current?.parentElement) ro.observe(canvasRef.current.parentElement);
    return () => { unsubSettings(); ro.disconnect(); eng.dispose(); engineRef.current = null; };
  }, [ctx, tileLib]);
  useEffect(() => { engineRef.current?.setHairCatalog(hairData.hair); }, [ctx, tileLib, hairData]);

  // Mobile: size the whole character view to the visible viewport below the header, tracking the
  // address-bar show/hide (visualViewport) so the canvas + bottom tab bar always fill the screen.
  useEffect(() => {
    if (!isMobile) { setMobileViewH(0); return; }
    const vv = window.visualViewport;
    const update = () => {
      const top = containerRef.current?.getBoundingClientRect().top ?? 56;
      const vh = vv?.height ?? window.innerHeight;
      setMobileViewH(Math.max(360, Math.round(vh - Math.max(0, top) - 16))); // leave room for the app's bottom padding
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    vv?.addEventListener('resize', update);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('orientationchange', update); vv?.removeEventListener('resize', update); };
  }, [isMobile]);
  // On mobile, keep the whole body auto-framed as the canvas/layout/device-mode changes (until the user
  // adjusts the camera or picks a preset). Off on desktop. Re-applies when the form factor flips.
  useEffect(() => { engineRef.current?.setAutoFrame(isMobile); }, [isMobile]);
  // Active survivor changed: stash the outgoing look and restore the incoming one. The stash is the look
  // as last committed: adding a survivor batches its setGender into this same render.
  useEffect(() => {
    const prev = prevActiveRef.current;
    if (prev === activeId) return;
    const eng = engineRef.current;
    if (!eng?.actorById(prev)?.animal) lookByActor.current.set(prev, committedLookRef.current ?? { gender, skin, charScale, heldWorldSize, hairSel, beardSel, hairColor, beardColor, currentClipId });
    prevActiveRef.current = activeId;
    if (eng?.actorById(activeId)?.animal) return; // an animal has no survivor look; the last survivor's stays in the tabs
    const n = lookByActor.current.get(activeId);
    if (!n) return;   // a brand new survivor keeps the defaults its body load will apply
    setGender(n.gender); setSkin(n.skin); setCharScale(n.charScale); setHeldWorldSize(n.heldWorldSize);
    setHairSel(n.hairSel); setBeardSel(n.beardSel); setHairColor(n.hairColor); setBeardColor(n.beardColor);
    setCurrentClipId(n.currentClipId);
    setEquipTick((t) => t + 1);
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const committedLookRef = useRef<LookMirror | null>(null);
  const bodyEffectActiveRef = useRef<string | null>(null);
  useEffect(() => { committedLookRef.current = { gender, skin, charScale, heldWorldSize, hairSel, beardSel, hairColor, beardColor, currentClipId }; });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const eng = engineRef.current; if (!eng) return;
      if (eng.actorById(activeId)?.animal) return; // addAnimal loads its own mesh and clip
      // One signature per survivor: switching back to one already loaded must not reload it (which
      // would clear its body attachments and reset its skin through the fresh-gender branch below).
      const sig = `${gender}|${bodySourceId ?? ''}|${idleClip?.id ?? ''}`;
      const switched = bodyEffectActiveRef.current !== activeId;
      bodyEffectActiveRef.current = activeId;
      const pending = !!pendingImportRef.current || !!pendingPresetRef.current;
      // Selecting a survivor that already has a body never reloads it: this render still holds the previous
      // survivor's gender, and a load started from it landed after the restore and swapped the body.
      if (switched && !pending && eng.activeHasBody() && loadedSig.current.has(activeId)) {
        const own = eng.actorById(activeId)?.gender;
        if (own && own !== gender) setGender(own);
        eng.cancelBodyLoad(); setStatus(''); return;
      }
      if (loadedSig.current.get(activeId) === sig && eng.activeHasBody() && !pending) { eng.cancelBodyLoad(); setStatus(''); return; } // a load cancelled by this switch left its status behind
      setStatus('loading body…');
      try {
        // a picked body-model source (a body mod that replaced the default) - discover it fresh for the
        // current gender so gender + body stay in sync; undefined falls back to the mod-over-vanilla default.
        let bodySrc: unknown = undefined;
        if (bodySourceId) { try { const srcs = await listBodySources(ctx, gender); bodySrc = (srcs as { id: string }[]).find((s) => s.id === bodySourceId); } catch { /* default */ } }
        // pin the picked skin-texture source (Vanilla vs a texture mod) before loading so the body paints
        // with it from the first frame. Read via ref (a texture switch is applied live, not by reloading).
        let texSrc: unknown = undefined;
        if (texSourceIdRef.current) { try { const srcs = await listBodyTextureSources(ctx, gender); texSrc = (srcs as { id: string }[]).find((s) => s.id === texSourceIdRef.current); } catch { /* default */ } }
        eng.setTextureSource(texSrc);
        await eng.loadBody(gender, bodySrc);
        if (cancelled) return;
        setUvVerdict(eng.uvVerdict()); // Tier-2: how this body's UV layout compares to vanilla (null when vanilla)
        eng.setAutoFrame(isMobileRef.current); // phone default: whole character centered + fitted, kept on resize
        setStatus(''); setEquipTick((t) => t + 1);
        if (pendingImportRef.current) { const p = pendingImportRef.current; pendingImportRef.current = null; await applyLookRef.current?.(p); }
        else if (pendingPresetRef.current) { const p = pendingPresetRef.current; pendingPresetRef.current = null; await applyPresetLookRef.current?.(p); }
        else if (initedGenderRef.current !== gender) setSkin((SKIN_TONES as Record<string, string[]>)[gender][0]); // fresh gender -> default tone
        // (same gender re-run, e.g. when the idle clip finishes loading, leaves the current look alone)
        initedGenderRef.current = gender; bootedRef.current = true;
        loadedSig.current.set(activeId, sig);
        if ((!startedRef.current || !eng.activeHasClip()) && idleClip) { // every survivor needs a clip of its own
          startedRef.current = true;
          try { await eng.playClip(idleClip); setPlaying(true); setCurrentClipId(idleClip.id); setEditState({ active: false, clip: idleClip.name, editable: !!eng.canEditClip(), bones: [] }); } catch { /* non-fatal */ }
        }
        bodyWaiters.current.splice(0).forEach((f) => f()); // after the idle, or a restore replaying the saved clip races it
        // Only once this survivor is fully set up: the restore adds the next one and makes it active,
        // so starting it any earlier hands this one's clip to its successor.
        if (!sceneRestoredRef.current) {
          sceneRestoredRef.current = true;
          const d = bootScene.current;
          // a lone survivor's edits stay behind the explicit "restore" offer, as before multi-survivor scenes
          if (d) sceneLoadRef.current = restoreRef.current(d.characters.length > 1 ? d : { ...d, characters: [{ ...d.characters[0], anim: undefined }] }).catch(() => {});
        }
        // Frame the POSED character on mobile: wait two frames so the idle clip's pose is actually
        // applied (the silhouette fit measures the rendered body, not the un-posed bind geometry).
        if (isMobileRef.current) requestAnimationFrame(() => requestAnimationFrame(() => { if (!cancelled) engineRef.current?.frameToBody(); }));
      } catch (e) { bodyWaiters.current.splice(0).forEach((f) => f()); if (!cancelled) setStatus('body error: ' + (e instanceof Error ? e.message : String(e))); }
    })();
    return () => { cancelled = true; };
  }, [gender, idleClip, bodySourceId, activeId]);

  // Add a survivor. A duplicate or a saved preset rides pendingPresetRef, which the body-load effect
  // already consumes: the same path loading a preset has always taken.
  const addSurvivor = async (kind: 'blank' | 'preset' | 'duplicate', presetName?: string, srcId?: string) => {
    const eng = engineRef.current; if (!eng) return;
    const src = srcId ?? activeId;
    const srcAnimal = kind === 'duplicate' ? eng.actorById(src)?.animal : null;
    if (srcAnimal) {
      const id = await addAnimal(srcAnimal.key, { texture: srcAnimal.texture, name: eng.actorById(src)!.name + ' copy', clip: eng.actorById(src)?.currentClip ?? null });
      if (id) { eng.copyPlacement(src, id); eng.setActorScale(id, eng.actorById(src)!.charScale); }
      return;
    }
    let preset: CharPreset | null = null;
    if (kind === 'duplicate') { if (src !== activeId) eng.setActiveActorId(src); preset = buildPresetRef.current?.(eng.actorById(src)?.name + ' copy') ?? null; }
    else if (kind === 'preset' && presetName) preset = presets[presetName] ?? null;
    const before = eng.activeActorId();
    const a = eng.addActor(preset?.name);
    if (kind === 'duplicate') eng.copyPlacement(before, a.id);
    if (preset) { pendingPresetRef.current = preset; setGender(preset.gender); }
    openPanel('model');
  };
  const addSurvivorRef = useRef(addSurvivor); addSurvivorRef.current = addSurvivor;
  /** Add an animal and give it its mesh, a coat (its best match unless one is given) and a clip
   *  (its idle unless one is given). Resolves to the new actor's id, or null when the model is gone. */
  const addAnimal = async (key: string, opt: { texture?: string | null; name?: string; clip?: { id: string; rel: string } | null } = {}): Promise<string | null> => {
    const eng = engineRef.current, def = animalByKey.get(key);
    if (!eng || !def) return null;
    if (eng.isEditing()) eng.exitEditMode();
    const texture = opt.texture !== undefined ? opt.texture : (animalTextures(def, await animalTexAll, animals) as AnimalTex[]).find((t) => !t.dead)?.name ?? null;
    const a = eng.addActor(opt.name, { key: def.key, label: def.label, texture });
    openPanel('model');
    setStatus(`loading ${def.label}…`);
    try {
      await eng.loadAnimal(a.id, await animalBody(def, texture));
      const clip = (opt.clip && def.clips.find((c) => c.id === opt.clip!.id || c.rel === opt.clip!.rel)) || animalIdleClip(def);
      if (clip) { await eng.playActorClip(a.id, clip); setPlaying(true); }
      setStatus('');
    } catch (e) { setStatus(`${def.label}: ${e instanceof Error ? e.message : String(e)}`); }
    setBoneTick((t) => t + 1);
    return a.id;
  };
  const setAnimalCoat = (id: string, texture: string | null) => guard(async () => {
    const eng = engineRef.current!, a = eng.actorById(id); if (!a?.animal) return;
    const def = animalByKey.get(a.animal.key);
    const bytes = def ? (await animalBody(def, texture)).texture : null;
    await eng.setAnimalTexture(id, texture, bytes);
  });
  const playAnimalClip = (id: string, clip: AnimalClip) => guard(async () => { await engineRef.current!.playActorClip(id, clip); setPlaying(true); setBoneTick((t) => t + 1); });
  const animalThumb = (def: AnimalDef, texture: string | null, clip: AnimalClip | null) =>
    <Thumb depKey={`animal:${def.key}:${texture ?? ''}:${clip?.id ?? ''}`} getUrl={() => thumbs.animal(def.key, texture, clip, () => animalBody(def, texture))} />;
  const defaultCoat = (def: AnimalDef) => coatsOfDef(def).find((t) => !t.dead)?.name ?? null;

  async function guard(fn: () => Promise<unknown>) {
    try { await fn(); } catch (e) { setNowPlaying('error: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(''); setEquipTick((t) => t + 1); }
  }
  const playClip = (c: Clip) => guard(async () => { const wasEditing = editState.active; const eng = engineRef.current!; await eng.playClip(c); setPlaying(true); setCurrentClipId(c.id); setEditState({ active: false, clip: c.name, editable: !!eng.canEditClip(), bones: [] }); if (wasEditing && eng.canEditClip()) { eng.enterEditMode(); openPanel('pose'); } }); // keep editing when browsing to another clip
  const discardCurrentClip = () => {
    engineRef.current?.forgetCurrentClipEdits();
    pose.resetSession();
    setBoneTick((t) => t + 1);
  };
  const playAnimItem = async (c: AnimClipItem) => {
    if (!c.savedPose) { await playClip(c); return; }
    await playClip(c.savedPose.base);
    pose.loadPose(c.savedPose.name);
    setCurrentClipId(c.id);
    setSaveAsName(c.savedPose.name);
  };
  // Only genuinely unsaved changes need a prompt. Clicking the active entry means "reload it": clear
  // the source clip's project entry first, then load either vanilla or the named saved animation.
  const tryLoadClip = (clip: AnimClipItem) => {
    const eng = engineRef.current, hasEdits = !!eng?.hasCurrentEdits(), same = clip.id === currentClipId;
    if (hasEdits && pose.dirty) {
      setLoadConfirm({ clip, name: pose.savedName || (editState.clip || 'anim') + '_Edited' });
      return;
    }
    if (hasEdits && (same || !!pose.savedName)) discardCurrentClip();
    void playAnimItem(clip);
  };
  const discardAndLoad = (clip: AnimClipItem) => { discardCurrentClip(); void playAnimItem(clip); };
  const playSequence = async () => {
    const eng = engineRef.current; if (!eng || !seqEntries.length) return;
    const items: SeqItem[] = [];
    for (const e of seqEntries) {
      const base = clips.find((c) => c.rel === e.rel) ?? clips.find((c) => c.id === e.id);
      if (!base) { setNowPlaying(`${e.name}: not in the loaded animations (is its mod active?)`); return; }
      const data = e.savedName ? pose.posePresets[e.savedName] : null;
      if (e.savedName && !data) { setNowPlaying(`${e.name}: that saved animation no longer exists`); return; }
      items.push({ clip: base, edit: data, label: e.name, loops: e.loops, blend: e.blend });
    }
    setSeqBuilding(true);
    try {
      await eng.playSequence(items);
      setSeqBuilt(sigOf(seqEntries)); setPlaying(true); setCurrentClipId(null);
      setEditState({ active: false, clip: 'Sequence', editable: false, bones: [] });
    } catch (err) { setNowPlaying(String((err as Error)?.message ?? err)); } finally { setSeqBuilding(false); }
  };
  const saveAndLoad = (name: string, clip: AnimClipItem) => { pose.savePose(name); discardCurrentClip(); void playAnimItem(clip); };
  /** A new animation is the normal editing flow on a held pose: Idle's first frame, or the frame on screen. */
  const newAnimation = async (from: 'idle' | 'frame', frames: number, name: string) => {
    const eng = engineRef.current; if (!eng) return;
    if (from === 'idle' && idleClip && currentClipId !== idleClip.id) await playClip(idleClip);
    if (!eng.isEditing() && eng.canEditClip()) { eng.enterEditMode(); openPanel('pose'); }
    if (!eng.startFromPose(from === 'idle' ? null : eng.currentTick(), frames)) { setStatus('Open an editable animation first'); return; }
    pose.resetSession();
    pose.savePose(name, true);
    setBoneTick((t) => t + 1);
  };
  const resetToIdle = (saveName?: string) => {
    if (!idleClip) return;
    if (saveName) pose.savePose(saveName);
    discardCurrentClip();
    void playClip(idleClip);
  };
  const toggleCloth = (it: { name: string }) => guard(() => engineRef.current!.toggleClothing(it, pendingTints[it.name] ?? null));
  const setClothTint = (name: string, tint: number[] | null) => guard(() => engineRef.current!.setClothingTint(name, tint));
  // The colour shown on a tintable garment's swatch: the live tint if it's worn, else the pending pick.
  const shownClothTint = (name: string): number[] | null =>
    (engineRef.current?.isEquipped(name) ? engineRef.current?.clothingTint(name) : pendingTints[name]) ?? null;
  // Pick a colour from a thumbnail swatch: remember it, and if the garment is already worn, recolour live.
  const pickClothTint = (name: string, tint: number[]) => {
    setPendingTints((p) => ({ ...p, [name]: tint }));
    if (engineRef.current?.isEquipped(name)) setClothTint(name, tint);
  };
  const toggleHeld = (it: { name: string }) => guard(() => engineRef.current!.toggleHeld(it));
  const setHeldHand = (name: string, hand: 'right' | 'left') => guard(() => engineRef.current!.setHeldHand(name, hand));
  const setAttachment = (name: string, slot: string, option: AttachOption | null) => guard(() => engineRef.current!.setHeldAttachment(name, slot, option));
  const togglePlay = () => { const e = engineRef.current; if (e) setPlaying(e.togglePlay()); };
  // hair/beard apply + recolour (shared by the Character and Favorites tabs)
  const applyHairPart = (kind: 'hair' | 'beard', style: HairStyle) => {
    (kind === 'hair' ? setHairSel : setBeardSel)(style.name);
    engineRef.current?.applyPart(kind, { name: style.name, model: style.model, texture: style.texture }, hexRgb(kind === 'hair' ? hairColor : beardColor)).catch(() => {});
  };
  const recolourPart = (kind: 'hair' | 'beard', hex: string) => {
    (kind === 'hair' ? setHairColor : setBeardColor)(hex);
    engineRef.current?.setPartTint(kind, hexRgb(hex));
    // when the beard is being matched to the hair, a hair recolour drags the beard along
    if (kind === 'hair' && matchBeardRef.current) { setBeardColor(hex); engineRef.current?.setPartTint('beard', hexRgb(hex)); }
  };
  // "match hair" for the beard: keep the beard colour in sync with the hair colour. A ref lets
  // recolourPart read the latest value without being re-created. Turning it on snaps the beard now.
  const [matchBeard, setMatchBeard] = useState(false);
  const matchBeardRef = useRef(matchBeard); matchBeardRef.current = matchBeard;
  const toggleMatchBeard = (on: boolean) => { setMatchBeard(on); if (on) recolourPart('beard', hairColor); };
  // equipped-panel actions
  const toggleHide = (name: string, hidden: boolean) => guard(() => engineRef.current!.setItemHidden(name, hidden));
  const removeEquip = (name: string, type: 'clothing' | 'held') => guard(() => engineRef.current!.removeEquipped(name, type));

  // studio: push camera preset / aspect / turntable into the engine (aspect first so presets reframe)
  useEffect(() => { const e = engineRef.current; if (!e) return; e.setExportAspect(studioAspect); e.applyCameraPreset(camPreset); }, [studioAspect]);
  useEffect(() => {
    const e = engineRef.current; if (!e) return;
    e.applyCameraPreset(camPreset);
    e.setFacing(camPreset === 'iso' ? (facing ?? 0) : 0); // only the iso camera uses the facing compass; every other view faces the character at the camera
  }, [camPreset]); // eslint-disable-line react-hooks/exhaustive-deps
  // Overlay camera buttons apply imperatively (not just via the camPreset effect): dragging in iso
  // silently drifts the engine back to orbit, so re-picking 'iso' must re-apply even though the React
  // camPreset value is unchanged - a plain setCamPreset('iso') would be a no-op and nothing would happen.
  const applyCam = (p: CamPreset) => {
    setCamPreset(p);
    const e = engineRef.current; if (!e) return;
    if (p === 'orbit') { e.setAutoFrame(isMobile); e.recenter(); } // orbit always snaps to the default front view, independent of any iso angle/facing
    else e.applyCameraPreset(p);
    e.setFacing(p === 'iso' ? (facing ?? 0) : 0); // iso keeps its own compass facing; orbit/front/portrait face the character at the camera
  };
  // The orbit button always snaps back to the default centred front view (a quick reset after panning/
  // zooming, and a clean exit from iso that ignores its facing/angle). Restores mobile auto-framing.
  const recenterView = () => applyCam('orbit');
  const cancelFocusPick = () => { focusPickOff.current?.(); focusPickOff.current = null; setFocusPicking(false); };
  const leaveIso = () => { setCamPreset('orbit'); const e = engineRef.current; if (e) { e.applyCameraPreset('orbit'); e.setFacing(0); } };
  const camCtl: CameraCtl = {
    store: camStore,
    set: (patch, opt) => engineRef.current?.setShot(patch, opt),
    setPosition: (p) => engineRef.current?.setCameraPosition(p),
    fit: () => engineRef.current?.frameCrowd(),
    aim: () => engineRef.current?.aimAtActive(),
    reset: () => { cancelFocusPick(); engineRef.current?.setShot({ lens: null, fstop: null, focus: null, focusActor: null, roll: 0 }); applyCam('orbit'); },
    free: leaveIso,
    pickFocus: () => {
      const e = engineRef.current; if (!e) return;
      cancelFocusPick(); setFocusPicking(true);
      focusPickOff.current = e.armFocusPick((hit) => { focusPickOff.current = null; setFocusPicking(false); if (!hit) setNowPlaying('nothing to focus on there'); });
    },
    cancelPick: cancelFocusPick,
    nameOf: (id) => actors.find((a) => a.id === id)?.name ?? null,
    views: camViews,
    saveView: (name) => {
      const e = engineRef.current; if (!e) return;
      setCamViews((list) => {
        let n = name.trim();
        for (let i = list.length + 1; !n; i++) if (!list.some((v) => v.name === `View ${i}`)) n = `View ${i}`;
        const view = { name: n, shot: e.getShot() };
        return list.some((v) => v.name === n) ? list.map((v) => (v.name === n ? view : v)) : [...list, view];
      });
    },
    applyView: (v) => { if (engineRef.current?.camMode === 'iso') leaveIso(); engineRef.current?.applyShot(v.shot); },
    deleteView: (name) => setCamViews((list) => list.filter((v) => v.name !== name)),
    keys: {
      add: () => { const e = engineRef.current; if (!e) return; const f = e.keyCameraAtPlayhead(); setBoneTick((t) => t + 1); setNowPlaying(`camera keyed at frame ${f}`); },
      remove: () => { if (engineRef.current?.deleteCameraKeyAtPlayhead()) setBoneTick((t) => t + 1); },
      clear: () => { engineRef.current?.clearCameraKeys(); setBoneTick((t) => t + 1); },
      step: (dir) => { engineRef.current?.stepCameraKey(dir); },
    },
  };
  useEffect(() => { engineRef.current?.setTurntable(turntable); }, [turntable]);

  // ---- first-time guided tour ----
  const [tourStep, setTourStep] = useState<number | null>(null);
  const tourStartedRef = useRef(false);
  const tourEquippedRef = useRef(false);
  // a recognisable weapon to equip for the demo step, falling back to the first held item
  const tourItem = useMemo(() => held.length
    ? held.find((h) => /baseball ?bat|\bbat\b|\baxe\b|hammer|pistol|revolver|rifle|shotgun|knife|crowbar|\bpan\b|machete/i.test(h.name)) || held[0]
    : null, [held]);
  const tourSteps = useMemo<TourStep[]>(() => [
    { target: '[data-tour="tabs"]', title: 'Build your character here',
      body: 'Body and skin are under Character. Clothing, held items and animations each have a tab. Export has the camera and render options.' },
    { target: '[data-tour="camera"]', title: 'Orbit or PZ isometric', interactive: true,
      body: 'Free orbit (drag to rotate, scroll to zoom) or the fixed PZ iso camera with a facing compass. Try both.' },
    { target: '[data-tour="idle"]', title: 'Back to idle',
      body: 'Puts the character back in the idle pose.' },
    { target: '[data-tour="equipmenu"]', title: tourItem ? `Equipped ${tourItem.label}` : 'The Equipped panel',
      body: 'We equipped an item for you. Switch hands, add attachments, hide or unequip anything here.' },
    { target: '[data-tour="scenemenu"]', title: 'Scene, lighting & floor',
      body: 'Lighting, floor, grid and shadow.' },
  ], [tourItem]);

  // start the tour once, for first-time visitors, after the scene is ready. The started latch is
  // set inside the timer (not before it) so StrictMode's mount cleanup can't cancel the only
  // scheduled start - the second mount simply reschedules.
  useEffect(() => {
    if (tourStartedRef.current || localStorage.getItem(TOUR_KEY)) return;
    if (status !== '' || !idleClip || !held.length) return;
    const t = window.setTimeout(() => { if (!tourStartedRef.current) { tourStartedRef.current = true; setTourStep(0); } }, 700);
    return () => clearTimeout(t);
  }, [status, idleClip, held.length]);

  // when the equip step is reached, actually equip the demo item and open the Equipped panel
  useEffect(() => {
    if (tourStep === null || tourSteps[tourStep]?.target !== '[data-tour="equipmenu"]') return;
    if (!tourEquippedRef.current && tourItem && !engineRef.current?.isHeld(tourItem.name)) {
      tourEquippedRef.current = true;
      toggleHeld(tourItem);
    }
    openPanel('equip');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourStep, tourSteps, tourItem]);

  // when the scene step is reached, open the Scene menu (and close the Equipped panel) so it's shown
  useEffect(() => {
    if (tourStep === null || tourSteps[tourStep]?.target !== '[data-tour="scenemenu"]') return;
    openPanel('scene');
  }, [tourStep, tourSteps]);

  // remember the tour was seen once it closes (finished or skipped)
  useEffect(() => { if (tourStep === null && tourStartedRef.current) localStorage.setItem(TOUR_KEY, '1'); }, [tourStep]);

  const advanceTour = useCallback(() => setTourStep((s) => (s === null || s + 1 >= tourSteps.length ? null : s + 1)), [tourSteps.length]);
  const skipTour = useCallback(() => setTourStep(null), []);

  // Render the current view to a blob for the chosen format (shared by local export + online share).
  const renderBlob = async (kind: 'png' | 'gif' | 'mp4', onProgress: (p: number) => void): Promise<{ blob: Blob; ext: string }> => {
    const eng = engineRef.current!;
    const aspect = studioAspect ?? eng.getCurrentAspect();
    const content: Content = turntable ? 'turntable' : 'anim';
    if (kind === 'png') { const [w, h] = evenDims(aspect, exp.pngRes); onProgress(1); return { blob: await exportPng(eng, w, h, bg), ext: 'png' }; }
    if (kind === 'gif') { const [w, h] = evenDims(aspect, exp.gifRes); return { blob: await exportGif(eng, w, h, bg, { mode: gifMode, seconds: 5, fps: exp.gifFps, speed, content, colors: exp.gifColors, onProgress }), ext: 'gif' }; }
    const [w, h] = evenDims(aspect, exp.mp4Res); return exportVideo(eng, w, h, bg, { seconds: mp4Seconds, fps: exp.mp4Fps, content, codec: exp.mp4Codec, quality: exp.mp4Quality, onProgress });
  };

  const runExport = async (kind: 'png' | 'gif' | 'mp4') => {
    const eng = engineRef.current; if (!eng || exporting || sharing) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const label = kind === 'png' ? 'PNG' : kind === 'gif' ? 'GIF' : 'video';
    try {
      setExporting({ label, progress: 0 });
      const { blob, ext } = await renderBlob(kind, (p) => setExporting({ label, progress: p }));
      download(blob, `pz-character-${stamp}.${ext}`);
    } catch (e) { setNowPlaying('export error: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setExporting(null); }
  };

  // Developer-mode export: a compact, human-readable JSON of the whole current character + scene - what's
  // equipped, its meshes/textures/sources, hair/beard/body/skin, the animation and scene. Joins the engine's
  // live equipped state with the React catalogs (which carry the mod source + mesh/texture names). Deliberately
  // omits bulky data (per-keyframe pose data, raw texture bytes) so it stays readable.
  const buildCharacterData = () => {
    const eng = engineRef.current;
    const g = eng?.gender ?? gender;
    const clothingByName = new Map(clothing.map((c) => [c.name, c]));
    const heldByName = new Map(held.map((h) => [h.name, h]));
    const disp = (name: string) => { const d = nameToLabel.get(name); return d && d !== name ? d : undefined; };
    const worn = eng?.clothingState() ?? [];
    const carried = eng?.heldState() ?? [];
    const hairStyle = hairSel !== 'None' ? findHairByName(hairSel, g) : null;
    const beardStyle = beardSel !== 'None' ? findBeardByName(beardSel) : null;
    const bodySrc = bodySources.find((b) => b.id === bodySourceId) ?? null;
    const bodyMod = bodySrc ? (bodySrc as { modId?: string | null }).modId ?? null : null;
    return {
      exportedAt: new Date().toISOString(),
      generator: 'PZ Survivor Studio (pz-icon-maker)',
      character: {
        gender: g,
        skinTone: skin,
        body: bodySrc ? { source: bodySrc.label, mod: bodyMod, id: bodySrc.id } : { source: 'Vanilla (default body)' },
        uvCompatibility: eng?.uvVerdict() ?? null,
        hair: hairStyle ? { name: hairStyle.name, model: hairStyle.model ?? null, texture: hairStyle.texture ?? null, source: hairStyle.modName ?? 'Vanilla', color: hairColor } : null,
        beard: beardStyle ? { name: beardStyle.name, model: beardStyle.model ?? null, texture: beardStyle.texture ?? null, source: beardStyle.modName ?? 'Vanilla', color: beardColor } : null,
      },
      clothing: worn.map((w) => { const c = clothingByName.get(w.name); return {
        name: w.name, display: disp(w.name), source: c?.source ?? c?.modName ?? 'Vanilla', mod: c?.modId ?? null,
        kind: c?.kind ?? null, bodyLocation: c?.location ?? null, model: (g === 'female' ? c?.femaleModel : c?.maleModel) ?? null,
        tintable: c?.allowTint ?? false, tint: w.tint, hidden: w.hidden,
      }; }),
      held: carried.map((h) => { const it = heldByName.get(h.name); return {
        name: h.name, display: disp(h.name), hand: h.hand, source: it?.source ?? it?.modName ?? 'Vanilla',
        mesh: it?.mesh ?? null, texture: it?.texture ?? null, scale: it?.scale ?? null, tags: it?.tags ?? [],
        attachments: h.attachments?.map((a) => ({ slot: a.slot, option: a.option })) ?? [], hidden: h.hidden,
      }; }),
      animation: { clip: editState.clip, editable: editState.editable, hasUnsavedEdits: eng?.hasCurrentEdits() ?? false, editedBones: eng?.editedBoneNames() ?? [] },
      scene: { camera: camPreset, aspect: studioAspect, turntable, floor: floorSel, background: bg, lighting: light },
    };
  };
  const runCharacterDataExport = () => {
    try {
      const json = JSON.stringify(buildCharacterData(), null, 2);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      download(new Blob([json], { type: 'application/json' }), `pz-character-data-${stamp}.json`);
      setNowPlaying('exported character data (JSON)');
    } catch (e) { setNowPlaying('character data export failed: ' + (e instanceof Error ? e.message : String(e))); }
  };

  // ---- online sharing (optional; only when signed in) ----
  // The uploads store is owned by App and shared with the Shared tab, so a render shared here shows
  // up there immediately (no page refresh).
  const cloudUploads = uploads;
  const [sharing, setSharing] = useState<{ phase: 'render' | 'upload'; progress: number } | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareKey, setShareKey] = useState<string | null>(null);
  const [shareErr, setShareErr] = useState('');
  // Snapshot what the render depicts - the visible equipped items and which mod each comes from -
  // so the share viewer can show it. Hidden items are excluded since they aren't in the picture.
  const buildShareMeta = (): ShareMeta => {
    const list = (engineRef.current?.equippedList() ?? []).filter((e) => !e.hidden);
    const modOfClothing = (name: string) => clothing.find((c) => c.name === name)?.modName ?? null;
    const modOfHeld = (name: string) => held.find((h) => h.name === name)?.modName ?? null;
    const disp = (name: string) => { const d = nameToLabel.get(name); return d && d !== name ? d : undefined; };
    const cl = list.filter((e) => e.type === 'clothing').map((e) => ({ name: e.name, display: disp(e.name), mod: modOfClothing(e.name) }));
    const hl = list.filter((e) => e.type === 'held').map((e) => ({ name: e.name, display: disp(e.name), hand: e.hand ?? 'right', mod: modOfHeld(e.name) }));
    const mods = [...new Set([...cl, ...hl].map((x) => x.mod).filter((m): m is string => !!m))];
    return { v: 1, character: charNameRef.current || undefined, gender, clothing: cl, held: hl, mods };
  };
  const shareExport = async (kind: 'png' | 'gif' | 'mp4') => {
    const eng = engineRef.current; if (!eng || sharing || exporting || !auth.session) return;
    setShareErr(''); setShareUrl(null); setShareKey(null);
    try {
      setSharing({ phase: 'render', progress: 0 });
      const meta = buildShareMeta();
      const { blob, ext } = await renderBlob(kind, (p) => setSharing({ phase: 'render', progress: p }));
      setSharing({ phase: 'upload', progress: 0 });
      const res = await uploadRender(auth.session.access_token, blob, { kind, ext, meta, onProgress: (f) => setSharing({ phase: 'upload', progress: f }) });
      setShareUrl(res.url); setShareKey(res.key);
      await cloudUploads.refresh();
    } catch (e) { setShareErr(e instanceof Error ? e.message : String(e)); }
    finally { setSharing(null); }
  };
  const cloud: CloudCtl = {
    signedIn: !!auth.user, ready: auth.ready, onSignIn: onRequestSignIn,
    share: shareExport, sharing, shareUrl, shareKey, sharePlayerUrl: shareKey ? playerUrl(shareKey) : null,
    shareErr, clearResult: () => { setShareUrl(null); setShareKey(null); setShareErr(''); },
    used: cloudUploads.used, limit: cloudUploads.limit, rows: cloudUploads.rows, removeUpload: cloudUploads.remove,
    openShared: onOpenShared,
  };

  // ---- import a character look from a save ----
  const mapSkinTone = (p: ParsedChar, g: 'male' | 'female') => {
    const tones = (SKIN_TONES as Record<string, string[]>)[g];
    if (p.skinTextureName && tones.includes(p.skinTextureName)) return p.skinTextureName;
    let idx = p.skinTexture ?? 0;
    if (g === 'male' && p.bodyHair != null && p.bodyHair !== 255 && idx < 5) idx += 5; // body-hair variant
    return tones[Math.min(Math.max(idx, 0), tones.length - 1)] || tones[0];
  };
  const findHairStyle = (model: string, g: 'male' | 'female') => (g === 'female' ? hairData.hair.female : hairData.hair.male).find((s) => s.model === model || s.name === model);
  const findBeardStyle = (model: string) => hairData.beards.find((s) => s.model === model || s.name === model);
  const findClothingItem = (c: { clothingItemName: string; fullType: string }) =>
    clothing.find((it) => it.name === c.clothingItemName) || clothing.find((it) => c.fullType.toLowerCase().endsWith('.' + it.name.toLowerCase()));

  const applyLook = async (p: ParsedChar) => {
    const eng = engineRef.current; if (!eng) return;
    const g = p.gender || gender;
    const tone = mapSkinTone(p, g);
    if (tone) { setSkin(tone); await eng.setSkin(tone).catch(() => {}); }
    applyBodyShape(p.bodyShape ?? null);
    let hairSelName = 'None', hairColorHex = hairColor;
    if (p.hair) {
      const hs = findHairStyle(p.hair.model, g);
      hairSelName = hs?.name || 'None'; setHairSel(hairSelName);
      if (p.hair.color) { hairColorHex = rgbHex(p.hair.color); setHairColor(hairColorHex); }
      await eng.applyPart('hair', hs || { name: 'None' }, p.hair.color ? rgb01(p.hair.color) : null).catch(() => {});
    }
    let beardSelName = 'None', beardColorHex = beardColor;
    if (p.beard && p.beard.model) {
      const bs = findBeardStyle(p.beard.model);
      beardSelName = bs?.name || 'None'; setBeardSel(beardSelName);
      if (p.beard.color) { beardColorHex = rgbHex(p.beard.color); setBeardColor(beardColorHex); }
      await eng.applyPart('beard', bs || { name: 'None' }, p.beard.color ? rgb01(p.beard.color) : null).catch(() => {});
    } else { setBeardSel('None'); await eng.applyPart('beard', { name: 'None' }, null).catch(() => {}); }
    await eng.clearAllClothing();
    let worn = 0;
    for (const c of p.clothing || []) {
      const item = findClothingItem(c);
      if (item) { try { await eng.toggleClothing(item, c.tint ? rgb01(c.tint) : null, { textureChoice: c.textureChoice, baseTexture: c.baseTexture }); worn++; } catch { /* skip */ } }
    }
    let gearNote = '';
    if (p.held || p.attached) {
      const missing: string[] = [], { hands, onBody } = gearFromParsed(p, missing);
      await applyGear(eng, hands, onBody, g);
      gearNote = `, ${hands.length + onBody.length}/${(p.held?.length ?? 0) + (p.attached?.length ?? 0)} gear`;
    }
    setEquipTick((t) => t + 1);
    // an imported save auto-becomes a named saved character, using the survivor's name
    const nm = (p.name || '').trim();
    if (nm) {
      const thumb = capturePreview();
      const preset: CharPreset = {
        name: nm, gender: g, skin: tone || skin, thumb, bodyShape: eng.bodyShapeCode() ?? undefined,
        hair: { sel: hairSelName, color: hairColorHex }, beard: { sel: beardSelName, color: beardColorHex },
        clothing: eng.clothingState(), held: eng.heldState(),
        bodyAttachments: eng.bodyAttachState().map((b) => ({ slot: b.slotType, name: b.itemName, tint: b.tint })),
        props: eng.propsState(), tiles: eng.tilesState(),
        scene: { bg, turntable, camPreset, studioAspect, facing, floor: floorSel, light, grid, shadow, names },
      };
      setPresets((pr) => ({ ...pr, [nm]: preset }));
      emitCharName(nm);
    } else emitCharName(null);
    setNowPlaying(`imported${nm ? ' & saved ' + nm : ''}: ${worn}/${p.clothing?.length || 0} clothing` + gearNote + (eng.bodyShapeCode() ? ', PLZ body type' : '') + (p.warnings.length ? '. ' + p.warnings.join('; ') : ''));
  };
  applyLookRef.current = applyLook;

  const applyGear = async (eng: CharacterEngine, hands: CharPreset['held'], onBody: NonNullable<CharPreset['bodyAttachments']>, g: 'male' | 'female') => {
    await eng.clearAllHeld();
    eng.clearItemTints();
    for (const x of [...hands, ...onBody]) eng.setItemTint(x.name, x.tint ?? null);
    for (const h of hands) { const item = held.find((x) => x.name === h.name); if (item) { try { await eng.toggleHeld(item, h.hand); for (const a of h.attachments) await eng.setHeldAttachment(h.name, a.slot, a.option); if (h.hidden) await eng.setItemHidden(h.name, true); } catch { /* skip */ } } }
    // body attachments (gun in holster, weapon on back/belt, light on webbing, ...). Slots depend on the
    // just-restored clothing, so read it straight off the engine (the `worn` memo is stale in this async
    // flow) and recompute each item's location/transform for the restored gender.
    eng.clearBodyAttachments();
    const wornNow = slotsFromWorn((eng.clothingState() || []).map((c: { name: string }) => c.name), providers);
    wornNow.provided.add('SmallBeltLeft'); wornNow.provided.add('SmallBeltRight'); // studio: belt always available
    for (const b of onBody) {
      const item = heldByName.get(b.name);
      if (!item || !item.attachmentType) continue;
      const opt = (bodyAttachOptions(item.attachmentType, { provided: wornNow.provided, hasBag: wornNow.hasBag, gender: g }) as BodyOpt[]).find((o) => o.slotType === b.slot);
      if (opt) { try { await eng.attachToBody(item, b.slot, opt.attachmentName, opt.transform); } catch { /* skip */ } }
    }
  };
  /** A look code's hands and belt/back gear as preset entries; anything the loaded mods lack goes to `missing`. */
  const gearFromParsed = (p: ParsedChar, missing: string[]) => {
    const hands: CharPreset['held'] = [];
    for (const h of p.held ?? []) { const item = findHeldItem(h); if (item) hands.push({ name: item.name, hand: h.hand, hidden: false, attachments: [], tint: h.tint ? rgb01(h.tint) : null }); else missing.push(h.fullType); }
    const onBody: NonNullable<CharPreset['bodyAttachments']> = [];
    for (const a of p.attached ?? []) { const item = findHeldItem(a), slot = slotOfLocation(a.location); if (item && slot) onBody.push({ slot, name: item.name, tint: a.tint ? rgb01(a.tint) : null }); else missing.push(a.fullType); }
    return { hands, onBody };
  };

  // ---- save / load a full character preset (looks + equipment + scene) ----
  const applyFloor = async (floor: string | null) => {
    if (!floor) { clearFloor(); return; }
    if (floor.startsWith('preset:')) { const nm = floor.slice(7); const p = FLOOR_PRESETS.find(([n]) => n === nm); if (p) await pickPreset(nm, p[1] as string[]); else clearFloor(); }
    else await pickFloor(floor);
  };
  const applyScene = (s: ScenePreset) => {
    const eng = engineRef.current;
    setBg(s.bg); setTurntable(s.turntable); setStudioAspect(s.studioAspect); setCamPreset(s.camPreset);
    setFacing(s.facing); eng?.setFacing(s.camPreset === 'iso' && s.facing != null ? s.facing : 0); // the facing compass only applies under iso; other cameras face the character forward
    setLight({ ...s.light }); (['ambient', 'keyBright', 'kx', 'ky', 'kz'] as const).forEach((k) => eng?.setLight(k, s.light[k]));
    setGrid(s.grid); eng?.setGridVisible(s.grid);
    setShadow(s.shadow); eng?.setShadowVisible(s.shadow);
    setNames(!!s.names); eng?.setNameLabels(!!s.names);
    void applyFloor(s.floor);
  };
  const resetScene = () => applyScene({ ...SCENE_DEFAULT, light: { ...LIGHT_DEFAULT } });

  const findHairByName = (name: string, g: 'male' | 'female') => (g === 'female' ? hairData.hair.female : hairData.hair.male).find((s) => s.name === name);
  const findBeardByName = (name: string) => hairData.beards.find((s) => s.name === name);
  // Character size + the held-item exemption. The engine owns the clamp, so read back what it
  // actually applied rather than trusting the slider value.
  const applyCharScale = (v: number) => { const eng = engineRef.current; eng?.setCharScale(v); setCharScale(eng ? eng.charScaleValue() : v); };
  const applyHeldWorldSize = (on: boolean) => { engineRef.current?.setHeldWorldSize(on); setHeldWorldSize(on); };
  const applyBodyShape = (shape: BodyRig | string | null) => { engineRef.current?.setBodyShape(shape); setBodyTick((t) => t + 1); };
  const buildPreset = (name: string): CharPreset => ({
    name, gender, skin, scale: charScale, heldWorldSize,
    bodyShape: engineRef.current?.bodyShapeCode() ?? undefined,
    hair: { sel: hairSel, color: hairColor }, beard: { sel: beardSel, color: beardColor },
    clothing: engineRef.current?.clothingState() ?? [],
    held: engineRef.current?.heldState() ?? [],
    bodyAttachments: (engineRef.current?.bodyAttachState() ?? []).map((b) => ({ slot: b.slotType, name: b.itemName, tint: b.tint })),
    props: engineRef.current?.propsState() ?? [],
    tiles: engineRef.current?.tilesState() ?? [],
    scene: { bg, turntable, camPreset, studioAspect, facing, floor: floorSel, light, grid, shadow, names },
  });
  buildPresetRef.current = buildPreset;
  // One survivor's full save: the look half comes from React (the active one's live state, or the
  // stashed mirror for anyone else) and the placement half from the engine.
  const buildActorSave = (id: string): ActorSave => {
    const eng = engineRef.current!;
    const animal = eng.actorById(id);
    if (animal?.animal) {
      return {
        name: animal.name, gender: 'male', skin: '', scale: animal.charScale, heldWorldSize: true,
        hair: { sel: 'None', color: '' }, beard: { sel: 'None', color: '' }, clothing: [], held: [],
        scene: { bg, turntable, camPreset, studioAspect, facing, floor: floorSel, light, grid, shadow, names },
        ...(eng.actorPlacement(id) ?? {}),
      } as ActorSave;
    }
    const live = { gender, skin, charScale, heldWorldSize, hairSel, beardSel, hairColor, beardColor };
    const l = id === activeId ? live : (lookByActor.current.get(id) ?? live);
    const st = eng.lookStateOf(id);
    const place = eng.actorPlacement(id);
    return {
      name: place?.name ?? '', gender: l.gender, skin: l.skin, scale: l.charScale, heldWorldSize: l.heldWorldSize, bodyShape: st?.bodyShape ?? undefined,
      hair: { sel: l.hairSel, color: l.hairColor }, beard: { sel: l.beardSel, color: l.beardColor },
      clothing: st?.clothing ?? [], held: st?.held ?? [], bodyAttachments: st?.bodyAttachments ?? [],
      scene: { bg, turntable, camPreset, studioAspect, facing, floor: floorSel, light, grid, shadow, names },
      ...(place ?? {}),
    } as ActorSave;
  };
  const buildScene = (): SceneDoc => {
    const eng = engineRef.current!;
    return {
      version: 2,
      characters: eng.listActors().map((a) => buildActorSave(a.id)),
      activeId,
      props: eng.propsState(), tiles: eng.tilesState(),
      scene: { bg, turntable, camPreset, studioAspect, facing, floor: floorSel, light, grid, shadow, names },
      timeline: { fps: eng.sceneFps(), frames: eng.sceneFramesValue() },
      camera: isMobile ? undefined : eng.getShot(), // a phone keeps the whole body fitted to its own screen instead
      cameras: camViews.length ? camViews : undefined,
      cameraKeys: eng.cameraKeysState().length ? eng.cameraKeysState() : undefined, // absent when unused, so older projects keep their fingerprint
      pair: eng.pairConfig() ?? undefined,
    };
  };
  /** Wait for the body-load effect to settle for whichever survivor is active. */
  const waitBody = () => new Promise<void>((res) => {
    bodyWaiters.current.push(res);
    setTimeout(() => { const i = bodyWaiters.current.indexOf(res); if (i >= 0) { bodyWaiters.current.splice(i, 1); res(); } }, 25000);
  });
  // Let React commit what was just set. The timeout covers a minimised window, where rAF never fires.
  const settle = () => new Promise<void>((r) => { let done = false; const go = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(() => requestAnimationFrame(go)); setTimeout(go, 120); });
  /** Play a saved survivor's clip on the active survivor. Its placement (timing + edits) goes on after. */
  const replayClip = async (c: ActorSave) => {
    const s = c.clip; if (!s) return;
    const clip = clips.find((x) => x.id === s.id) ?? clips.find((x) => x.rel === s.rel);
    if (clip && clip.id !== engineRef.current?.actorPlacement(engineRef.current.activeActorId())?.clip?.id) await playClip(clip);
  };
  /** Restore the rest of a scene document once its first survivor's look is on: every other survivor,
   *  each one's clip and placement, then the scene's tiles and props. */
  const restoreRestOfScene = async (doc: SceneDoc) => {
    const eng = engineRef.current; if (!eng) return;
    eng.holdLiveLoop(true);
    try { await restoreSceneActors(eng, doc); } finally { eng.holdLiveLoop(false); }
  };
  const restoreSceneActors = async (eng: CharacterEngine, doc: SceneDoc) => {
    if (doc.timeline) { eng.setSceneFps(doc.timeline.fps); eng.setSceneFrames(doc.timeline.frames); }
    const first = doc.characters[0];
    const liveIds: (string | null)[] = [];
    if (first) { await replayClip(first); eng.applyActorPlacement(eng.activeActorId(), { ...first, id: eng.activeActorId() }); liveIds.push(eng.activeActorId()); }
    for (const c of doc.characters.slice(1)) {
      if (restoreAbortRef.current) break;
      await settle(); // the outgoing survivor's clip + look must be committed before it is stashed
      if (c.animal) {
        const id = await addAnimal(c.animal.key, { texture: c.animal.texture, name: c.name, clip: c.clip ?? null });
        if (id) { if (c.scale) eng.setActorScale(id, c.scale); eng.applyActorPlacement(id, { ...c, id }); }
        liveIds.push(id);
        continue;
      }
      const a = eng.addActor(c.name);
      pendingPresetRef.current = c as CharPreset;
      setGender(c.gender);
      await waitBody();
      await replayClip(c);
      eng.applyActorPlacement(a.id, { ...c, id: a.id });
      liveIds.push(a.id);
    }
    // Follow targets are ids from the saved document, and addActor mints fresh ones, so re-point them.
    const idMap = new Map<string, string>();
    doc.characters.forEach((c, i) => { if (c.id && liveIds[i]) idMap.set(c.id, liveIds[i]!); });
    for (let i = 0; i < doc.characters.length; i++) {
      const c = doc.characters[i], live = liveIds[i];
      if (!c.follow || !live) continue;
      const target = idMap.get(c.follow.target);
      eng.setActorFollow(live, target ? { ...c.follow, target } : null);
    }
    const pr = doc.pair, ph = pr && idMap.get(pr.holder), pd = pr && idMap.get(pr.held);
    eng.restorePair(pr && ph && pd ? { ...pr, holder: ph, held: pd } : null);
    await loadTiles(doc.tiles);
    await loadProps(doc.props?.map((p) => (p.attach && p.attach.kind !== 'prop' && p.attach.actorId && idMap.get(p.attach.actorId) ? { ...p, attach: { ...p.attach, actorId: idMap.get(p.attach.actorId) } } : p)));
    const act = idMap.get(doc.activeId ?? '') ?? eng.listActors()[0]?.id;
    if (act) eng.setActiveActorId(act);
    const reshot = (raw: unknown): CameraShot | null => { const s = cleanShot(raw); return s && { ...s, focusActor: s.focusActor ? idMap.get(s.focusActor) ?? null : null }; };
    setCamViews((doc.cameras ?? []).flatMap((v) => { const shot = reshot(v?.shot); return shot && typeof v.name === 'string' ? [{ name: v.name, shot }] : []; }));
    const cam = reshot(doc.camera);
    if (cam && !isMobileRef.current) eng.applyShot(cam); // last, after every body load that could claim the camera
    eng.setCameraKeys(doc.cameraKeys);
    eng.resetHistory();
    setEquipTick((t) => t + 1); // tiles/props change no React state, and the autosave must see the finished scene
  };
  const restoreRef = useRef(restoreRestOfScene); restoreRef.current = restoreRestOfScene;

  // ---- projects: the whole workspace (scene, per-survivor edits + worklist, saved animations) ----
  const [currentProject, setCurrentProject] = useState<CurrentProject | null>(() => readCurrentProject());
  const [projectDirty, setProjectDirty] = useState(false);
  const projectBusyRef = useRef(false);
  const genderRef = useRef(gender); genderRef.current = gender;
  useEffect(() => { writeCurrentProject(currentProject); }, [currentProject]);
  useEffect(() => { onProjectInfo?.({ name: currentProject?.name ?? null, dirty: projectDirty }); }, [currentProject, projectDirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const projectSig = () => workspaceFingerprint(buildScene(), pose.posePresets, readExportNaming());
  const projectSigRef = useRef(projectSig); projectSigRef.current = projectSig;
  /** Everything the project references that the loaded game + mods do not have. */
  const missingRefs = (f: ProjectFile): string[] => {
    const out = new Set<string>();
    const cl = new Set(clothing.map((c) => c.name)), pr = new Set([...propItems.map((p) => p.key), ...vehicles.map((v) => v.key)]);
    const cids = new Set(clips.map((c) => c.id)), crels = new Set(clips.map((c) => c.rel));
    for (const c of f.scene.characters) {
      if (c.animal) {
        const def = animalByKey.get(c.animal.key);
        if (!def) out.add(c.animal.label);
        else if (c.clip && !def.clips.some((x) => x.id === c.clip!.id || x.rel === c.clip!.rel)) out.add(c.clip.name);
        continue;
      }
      if (c.hair.sel !== 'None' && !findHairByName(c.hair.sel, c.gender)) out.add(c.hair.sel);
      if (c.beard.sel !== 'None' && !findBeardByName(c.beard.sel)) out.add(c.beard.sel);
      for (const x of c.clothing) if (!cl.has(x.name)) out.add(x.name);
      for (const x of c.held) if (!heldByName.has(x.name)) out.add(x.name);
      for (const x of c.bodyAttachments ?? []) if (!heldByName.has(x.name)) out.add(x.name);
      if (c.clip && !cids.has(c.clip.id) && !crels.has(c.clip.rel)) out.add(c.clip.name);
    }
    for (const p of f.scene.props ?? []) if (!pr.has(p.item)) out.add(p.item);
    return [...out];
  };
  /** Replace the whole scene in place: down to one survivor, dress it, then restore the rest. */
  const openSceneDoc = async (doc: SceneDoc) => {
    const eng = engineRef.current; if (!eng) return;
    if (editState.active) eng.exitEditMode();
    setEditOpen(false); setModelOpen(false); setInspectorOpen(false);
    eng.cancelPropPlacement(); eng.clearSelection();
    eng.clearProps(); eng.clearTiles();
    eng.resetActors();
    for (const k of [...loadedSig.current.keys()]) if (!eng.actorById(k)) loadedSig.current.delete(k);
    for (const k of [...lookByActor.current.keys()]) if (!eng.actorById(k)) lookByActor.current.delete(k);
    await settle(); // the cast mirror + active-survivor effect must land before the first survivor is dressed
    const first = doc.characters[0];
    if (first.gender !== genderRef.current) { pendingPresetRef.current = first; setGender(first.gender); await waitBody(); }
    else await applyPresetLookRef.current?.(first);
    await restoreRef.current(doc);
  };
  const openProjectFile = async (f: ProjectFile, rec: ProjectRecord | null): Promise<boolean> => {
    if (!engineRef.current || projectBusyRef.current) return false;
    projectBusyRef.current = true;
    try {
      const missing = missingRefs(f);
      pose.replaceLibrary(f.savedAnimations);
      if (f.exportNaming) writeExportNaming(f.exportNaming);
      await openSceneDoc(f.scene);
      animProject.dismissRestore(); setRestoreDismissed(true);
      await settle(); await settle();
      setCurrentProject(rec ? { id: rec.id, name: rec.name, sig: projectSigRef.current() } : null);
      setProjectDirty(false);
      if (rec && !rec.thumb) { const thumb = capturePreview(); if (thumb) await projectLibrary.put({ ...rec, thumb }).catch(() => {}); } // an imported file carries no thumbnail
      setNowPlaying((rec ? `opened "${rec.name}"` : 'new project') + (missing.length ? ` - not in the loaded game/mods: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` +${missing.length - 4} more` : ''}` : ''));
      return true;
    } catch (e) {
      setNowPlaying('could not open the project: ' + (e instanceof Error ? e.message : String(e)));
      return false;
    } finally { projectBusyRef.current = false; setEquipTick((t) => t + 1); }
  };
  const saveProject = async (asName?: string): Promise<boolean> => {
    if (!engineRef.current || projectBusyRef.current) return false;
    const asNew = asName != null || !currentProject;
    const name = (asName ?? currentProject?.name ?? '').trim() || 'Untitled';
    const now = Date.now();
    const prev = asNew || !currentProject ? undefined : await projectLibrary.get(currentProject.id).catch(() => undefined);
    const data: ProjectFile = { kind: PROJECT_KIND, version: 1, name, savedAt: now, scene: buildScene(), savedAnimations: pose.posePresets, exportNaming: readExportNaming() };
    const rec: ProjectRecord = { id: asNew || !currentProject ? newProjectId() : currentProject.id, name, createdAt: prev?.createdAt ?? now, savedAt: now, thumb: capturePreview(), stats: projectStats(data), data };
    try { await projectLibrary.put(rec); }
    catch (e) { setNowPlaying('could not save the project: ' + (e instanceof Error ? e.message : String(e))); return false; }
    setCurrentProject({ id: rec.id, name, sig: projectSig() }); setProjectDirty(false);
    setNowPlaying(`saved project "${name}"`);
    return true;
  };
  const newProject = () => openProjectFile({
    kind: PROJECT_KIND, version: 1, name: '', savedAt: 0, savedAnimations: {},
    scene: {
      version: 2, props: [], tiles: [], scene: { ...SCENE_DEFAULT, light: { ...LIGHT_DEFAULT } }, timeline: { fps: 30, frames: null },
      characters: [{
        name: 'Survivor 1', gender, skin: (SKIN_TONES as Record<string, string[]>)[gender][0], scale: 1, heldWorldSize: true,
        hair: { sel: 'None', color: '#5a3a20' }, beard: { sel: 'None', color: '#5a3a20' }, clothing: [], held: [], bodyAttachments: [],
        scene: { ...SCENE_DEFAULT, light: { ...LIGHT_DEFAULT } },
        clip: idleClip ? { id: idleClip.id, name: idleClip.name, format: idleClip.format, rel: idleClip.rel } : null,
        anim: { version: 1, clips: [], setDeltas: [], worklist: null },
      }],
    },
  }, null);
  // ---- a Gunworks Studio session: its own project, one survivor holding the gun, the steps as a worklist ----
  const gwJob = gunworks?.job ?? null;
  const gwOpened = useRef<string | null>(null);
  const [gwBusy, setGwBusy] = useState<string | null>(null);
  const [, setGwTick] = useState(0); // re-reads the bar's step status after an edit or a send
  const [gwEvents, setGwEvents] = useState<Record<string, LinkEvent[]>>({});
  const gwFrac = useRef(0);
  const [gwLoaded, setGwLoaded] = useState<string | null>(null); // nothing is stored for a session until it has been read back
  const gwPreview = useRef<((t: number) => void) | null>(null);
  const gwLocalKey = (job: NonNullable<typeof gwJob>) => `gw-session:${job.id}`;
  // Work not yet sent back, kept per session so a reload of this tab, or a new revision from Gunworks, never throws it away.
  type GwLocal = { basedOn: number; anim: AnimProject; events: Record<string, LinkEvent[]>; setup?: GwSetup; unsent?: boolean };
  const gwLocal = (job: NonNullable<typeof gwJob>): GwLocal | null => {
    try { const v = JSON.parse(localStorage.getItem(gwLocalKey(job)) || 'null') as GwLocal | null; return v && (v.basedOn === job.revision || v.unsent) ? v : null; } catch { return null; }
  };
  const [gwSetup, setGwSetup] = useState<GwSetup>({ props: [] });
  const gwSentSig = useRef<string | null>(null);
  const gwUnsentAtLoad = useRef(false);
  /** What Gunworks last stored of the setup, minus what the pack now has for itself. */
  const gwSetupFromState = (job: NonNullable<typeof gwJob>): GwSetup => {
    const s = (job.state as { gwSetup?: GwSetup } | null)?.gwSetup;
    if (!s) return { props: [] };
    const hasOpen = job.items.some((i) => i.role === 'open');
    const packPalm = (ft: string) => { const it = job.items.find((i) => i.fullType === ft); return !!it && !!gwAttachmentsOf(it.held)?.GunworksReloadHand; };
    const palm = Object.fromEntries(Object.entries(s.palm ?? {}).filter(([ft]) => !packPalm(ft)));
    return { ...(s.open !== undefined && !hasOpen ? { open: s.open } : {}), props: (s.props ?? []).filter((p) => !job.items.some((i) => i.fullType === p.fullType)), ...(Object.keys(palm).length ? { palm } : {}) };
  };
  /** A held model's own sockets, as the session's scripts declare them. */
  const gwAttachmentsOf = (held: string) => (heldByName.get(held) as { attachments?: Record<string, { offset: number[]; rotate: number[] }> } | undefined)?.attachments;
  const clipByRel = (rel: string) => clips.find((c) => c.rel.toLowerCase() === rel.toLowerCase());
  const gwSessionAnim = (job: NonNullable<typeof gwJob>): AnimProject => {
    const prev = job.state && typeof job.state === 'object' && Array.isArray((job.state as AnimProject).clips) ? job.state as AnimProject : null;
    const status = new Map((prev?.worklist?.items ?? []).map((i) => [i.name, i.status]));
    return {
      version: 1, clips: prev?.clips ?? [], setDeltas: prev?.setDeltas ?? [],
      worklist: { name: job.title, items: job.clips.map((c) => ({ name: c.animName, group: c.group, status: c.done ? 'done' : status.get(c.animName) ?? 'todo' })) },
    };
  };
  const openGunworksSession = async (job: NonNullable<typeof gwJob>) => {
    for (let i = 0; i < 400 && !sceneRestoredRef.current; i++) await settle(); // the boot restore of the autosaved scene would land on top of the session
    await sceneLoadRef.current;
    const first = clipByRel(job.clips[0].base);
    if (!first || !heldByName.has(job.gun.held)) { setNowPlaying('Gunworks session: the gun or its clips did not load. Send it again from Gunworks Studio.'); return; }
    if (projectDirty) await saveProject(currentProject ? undefined : `Before Gunworks ${new Date().toLocaleString()}`);
    const now = Date.now(), id = `gw:${job.id}`;
    const prev = await projectLibrary.get(id).catch(() => undefined);
    const data: ProjectFile = {
      kind: PROJECT_KIND, version: 1, name: `Gunworks · ${job.title}`, savedAt: now, savedAnimations: prev?.data.savedAnimations ?? {},
      scene: {
        version: 2, props: [], tiles: [], scene: { ...SCENE_DEFAULT, light: { ...LIGHT_DEFAULT } }, timeline: { fps: 30, frames: null },
        characters: [{
          name: 'Survivor 1', gender: 'male', skin: (SKIN_TONES as Record<string, string[]>).male[0], scale: 1, heldWorldSize: true,
          hair: { sel: 'None', color: '#5a3a20' }, beard: { sel: 'None', color: '#5a3a20' }, clothing: [], bodyAttachments: [],
          held: job.items.filter((i) => heldByName.has(i.held)).map((i) => ({ name: i.held, hand: i.role === 'gun' || i.role === 'open' ? 'right' as const : 'left' as const, hidden: i.role !== 'gun', attachments: [] })),
          scene: { ...SCENE_DEFAULT, light: { ...LIGHT_DEFAULT } },
          clip: { id: first.id, name: first.name, format: first.format, rel: first.rel },
          anim: (() => { const l = gwLocal(job), fresh = gwSessionAnim(job); if (!l) return fresh; const st = new Map((l.anim.worklist?.items ?? []).map((i) => [i.name, i.status])); return { ...l.anim, worklist: fresh.worklist ? { ...fresh.worklist, items: fresh.worklist.items.map((i) => ({ ...i, status: st.get(i.name) ?? i.status })) } : l.anim.worklist }; })(),
        }],
      },
    };
    const rec: ProjectRecord = { id, name: data.name, createdAt: prev?.createdAt ?? now, savedAt: now, stats: projectStats(data), data };
    const local = gwLocal(job);
    setGwEvents(local?.events ?? Object.fromEntries(job.clips.map((c) => [c.animName, c.events])));
    setGwSetup(local?.setup ?? gwSetupFromState(job));
    gwSentSig.current = null; gwUnsentAtLoad.current = !!local?.unsent;
    await projectLibrary.put(rec).catch(() => {});
    if (await openProjectFile(data, rec)) {
      const eng = engineRef.current, gun = heldByName.get(job.gun.held);
      if (eng && gun && !eng.isHeld(gun.name)) await eng.toggleHeld(gun, 'right').catch(() => {});
      setTab('animate'); setDrawerOpen(true);
      if (job.task === 'grip') setAnimScope('worklist');
      if (eng?.canEditClip()) { eng.enterEditMode(); openPanel('pose'); }
      setNowPlaying(`Gunworks: ${job.title}, ${job.clips.length} step${job.clips.length === 1 ? '' : 's'} to animate`);
      setGwLoaded(job.id);
    }
    setGwTick((t) => t + 1);
  };
  useEffect(() => {
    if (!gwJob || !gunworksReady || !engineRef.current) return;
    const key = `${gwJob.id}#${gwJob.revision}`;
    if (gwOpened.current === key) return;
    const sameJob = gwOpened.current?.startsWith(`${gwJob.id}#`);
    gwOpened.current = key;
    if (!sameJob) { void openGunworksSession(gwJob); return; }
    // Already open here: the edits in this tab are newer than any copy Gunworks holds, so only new steps join the list.
    const eng = engineRef.current, list = eng.worklist();
    const have = new Set((list?.items ?? []).map((i) => i.name.toLowerCase()));
    const added = gwJob.clips.filter((c) => !have.has(c.animName.toLowerCase()));
    if (list && added.length) eng.loadWorklist({ ...list, items: [...list.items, ...added.map((c) => ({ name: c.animName, group: c.group, status: 'todo' as const }))] });
    setNowPlaying(added.length ? `Gunworks added ${added.length} step${added.length === 1 ? '' : 's'}` : 'Gunworks: this session is already open here');
    setGwTick((t) => t + 1);
  }, [gwJob, gunworksReady, clips, held]); // eslint-disable-line react-hooks/exhaustive-deps
  const gwClips = (): BarClip[] => {
    const eng = engineRef.current;
    if (!gwJob || !eng) return [];
    const proj = eng.exportProject();
    return gwJob.clips.map((c) => {
      const e = proj.clips.find((x) => x.rel.toLowerCase() === c.base.toLowerCase());
      const edited = !!e && (Object.keys(e.bones).length > 0 || !!e.grips?.length || (e.lengthScale ?? 1) !== 1 || e.clipEnd != null || e.freezeAt != null || !!(e.boneFreeze && Object.keys(e.boneFreeze).length));
      return { animName: c.animName, label: c.label, rel: c.base, status: eng.worklistItem(c.animName)?.status ?? 'todo', edited };
    });
  };
  const sendToGunworks = () => guard(async () => {
    const eng = engineRef.current;
    if (!gwJob || !eng || !gunworks) return;
    setGwBusy('Baking…');
    try {
      const rels = gwJob.clips.map((c) => clipByRel(c.base)?.rel).filter((r): r is string => !!r);
      const available = gwJob.clips.map((c) => clipByRel(c.base)).filter((c): c is Clip => !!c);
      const { files, errors } = await eng.bakeAll(available, { only: rels }); // with the set-wide layers, which reach clips that have no edits of their own
      if (errors.length) throw new Error(errors.join('; '));
      const proj = eng.exportProject();
      const out: LinkResultClip[] = gwJob.clips.map((c) => {
        const rel = clipByRel(c.base)?.rel ?? c.base;
        const baked = files.find((f) => f.rel.toLowerCase() === rel.toLowerCase());
        const base = gwJob.files.find((f) => f.path.toLowerCase() === c.base.toLowerCase());
        const x = baked ? baked.text : base ? new TextDecoder('latin1').decode(base.bytes) : '';
        return { key: c.key, animName: c.animName, x, lengthSeconds: xLengthSeconds(x, c.animName), edited: !!baked, done: eng.worklistItem(c.animName)?.status === 'done', events: gwEvents[c.animName] ?? c.events };
      });
      const wanted = new Set(rels.map((r) => r.toLowerCase()));
      const state = { ...proj, clips: proj.clips.filter((e) => wanted.has(e.rel.toLowerCase())), gwSetup };
      const palm = gwSetup.palm && Object.keys(gwSetup.palm).length ? gwSetup.palm : undefined;
      const setup = gwSetup.open !== undefined || gwSetup.props.length || palm ? { ...(gwSetup.open !== undefined ? { open: gwSetup.open } : {}), props: gwSetup.props, ...(palm ? { palm } : {}) } : undefined;
      if (!gunworks.send({ jobId: gwJob.id, revision: gwJob.revision, sentAt: Date.now(), clips: out, state, ...(setup ? { setup } : {}) })) throw new Error('Gunworks Studio is no longer open.');
      gwSentSig.current = gwSig(); gwUnsentAtLoad.current = false;
      if (currentProject) void saveProject();
      setNowPlaying(`sent ${out.filter((c) => c.edited).length} edited step${out.filter((c) => c.edited).length === 1 ? '' : 's'} to Gunworks Studio`);
    } finally { setGwBusy(null); setGwTick((t) => t + 1); }
  });

  const resetGwStep = () => {
    const eng = engineRef.current, label = gwCurrent?.label ?? 'this step';
    if (!eng) return;
    setNowPlaying(eng.resetCurrentClip() ? `Reset ${label}. Ctrl+Z brings it back.` : `${label} has no edits`);
    setBoneTick((t) => t + 1); setGwTick((t) => t + 1);
  };
  /** Key this step's first frame to where another step ends, so the two play on from each other. */
  const matchGwStepStart = (fromRel: string, blend: number) => guard(async () => {
    const eng = engineRef.current, dest = clips.find((c) => c.id === currentClipId), src = clipByRel(fromRel);
    if (!eng || !dest || !src || src.id === dest.id) return;
    const srcLabel = gwJob?.clips.find((c) => c.base.toLowerCase() === fromRel.toLowerCase())?.label ?? src.name;
    setBusy(`Reading the end of ${srcLabel}…`);
    await playClip(src);
    const pose = eng.captureEndPose();
    await playClip(dest);
    if (!pose) { setNowPlaying(`Could not read the end of ${srcLabel}`); return; }
    const n = eng.matchStartPose(pose, blend);
    eng.seekClipEdge(false);
    setBoneTick((t) => t + 1); setGwTick((t) => t + 1);
    setNowPlaying(n ? `Starts where ${srcLabel} ends (${n} bones keyed). Ctrl+Z undoes it.` : `Already starts where ${srcLabel} ends`);
  });
  const gwCurrent = gwJob?.clips.find((c) => c.animName.toLowerCase() === (clips.find((x) => x.id === currentClipId)?.name ?? '').toLowerCase()) ?? null;
  const gwCurrentEvents = gwCurrent ? gwEvents[gwCurrent.animName] ?? gwCurrent.events : [];
  // ---- the gun setup picked here: open model and hand props, layered over what the job brought ----
  const gwModels = useMemo<ModelChoice[]>(() => (gwJob?.task === 'reload'
    ? (listModelScripts(index) as Array<{ name: string; module: string; mesh: string; texture?: string; scale: number; isMod: boolean; attachments: Record<string, { offset: number[]; rotate: number[]; scale?: number }> }>)
      .filter((m) => !m.isMod || m.module === 'GunworksLink')
      .map((m) => ({ key: `${m.module}.${m.name}`, name: m.name, module: m.module, mesh: m.mesh, texture: m.texture, scale: m.scale, pack: m.module === 'GunworksLink', attachments: m.attachments }))
    : []), [index, gwJob?.task]);
  const gwModule = gwJob ? gwJob.gun.fullType.split('.')[0] : '';
  const gwOpenType = gwJob ? gwJob.items.find((i) => i.role === 'open')?.fullType ?? `${gwModule}.${gwJob.gun.held.replace(/^GW_/, '')}_OPEN` : '';
  const gwItems = useMemo<LinkItem[]>(() => {
    if (!gwJob) return [];
    const out = gwJob.items.filter((i) => !(i.role === 'open' && gwSetup.open !== undefined)).map((i) => { const o = gwSetup.props.find((p) => p.fullType === i.fullType); return o ? { ...i, held: o.model.held } : i; });
    if (gwSetup.open) out.push({ fullType: gwOpenType, label: `${gwJob.gun.label}, open`, role: 'open', held: gwSetup.open.held });
    for (const p of gwSetup.props) if (!gwJob.items.some((i) => i.fullType === p.fullType)) out.push({ fullType: p.fullType, label: p.label, role: 'prop', held: p.model.held });
    return out;
  }, [gwJob, gwSetup, gwOpenType]);
  const gwMarkers = useMemo<LinkMarker[]>(() => {
    if (!gwJob) return [];
    const job = gwJob.markers.filter((m) => !(m.event === 'changeWeaponSprite' && gwSetup.open !== undefined));
    const action = gwSetup.open
      ? [{ label: 'Open the action', group: 'Action', event: 'changeWeaponSprite', value: gwOpenType }, { label: 'Close the action', group: 'Action', event: 'changeWeaponSprite', value: 'original' }]
      : job.filter((m) => m.event === 'changeWeaponSprite');
    const mine = gwSetup.props.flatMap((p) => [{ label: 'In the left hand', group: p.label, event: 'gwSetProp', value: p.fullType }, { label: 'In the right hand', group: p.label, event: 'gwSetHandProp', value: p.fullType }]);
    const shown = new Set(gwItems.map((i) => i.fullType));
    // An item Survivor Studio has no model for shows nothing here, so it is said so and listed last.
    const rest = job.filter((m) => m.event !== 'changeWeaponSprite' && !mine.some((x) => x.value === m.value))
      .map((m) => (m.value && !shown.has(m.value) ? { ...m, group: `${m.group} (no model)` } : m));
    const blind = (m: LinkMarker) => m.group.endsWith('(no model)');
    return [...action, ...mine, ...rest.filter((m) => m.group === 'Hands'), ...rest.filter((m) => m.group !== 'Hands' && !blind(m)), ...rest.filter(blind)];
  }, [gwJob, gwSetup, gwOpenType, gwItems]);

  const gwPickOf = (m: ModelChoice): GwPick => ({ name: m.name, mesh: m.mesh, ...(m.texture ? { texture: m.texture } : {}), scale: m.scale, ...(m.pack ? { packModel: m.name.replace(/^GW_/, '') } : {}), held: m.pack ? m.name : `gw:${m.module}.${m.name}` });
  /** A picked model as something the survivor can hold: it sits on the hand bone when the model names no hand socket. */
  const gwHeldOf = (held: string, palm: LinkPalm | null = null) => {
    const withPalm = <T extends { attachments?: object }>(o: T): T => (palm ? { ...o, attachments: { ...(o.attachments ?? {}), GunworksReloadHand: { offset: [...palm.offset], rotate: [...palm.rotate], scale: 1 } } } : o);
    const known = heldByName.get(held);
    if (known) return withPalm(known as typeof known & { attachments?: object });
    const m = gwModels.find((x) => `gw:${x.key}` === held);
    if (!m) return null;
    const zero = { offset: [0, 0, 0], rotate: [0, 0, 0], scale: 1 };
    return withPalm({ name: held, mesh: m.mesh, texture: m.texture, scale: m.scale, prop: 'Bip01_Prop1', attachments: { Bip01_Prop1: m.attachments?.Bip01_Prop1 ?? zero, Bip01_Prop2: m.attachments?.Bip01_Prop2 ?? m.attachments?.Bip01_Prop1 ?? zero, ...(m.attachments?.GunworksReloadHand ? { GunworksReloadHand: m.attachments.GunworksReloadHand } : {}) } });
  };
  // ---- the right-palm socket each prop is held by (its model's GunworksReloadHand attachment) ----
  const [gwPalmEdit, setGwPalmEdit] = useState<string | null>(null);
  const gwPalmOf = (ft: string): LinkPalm => {
    const own = gwSetup.palm?.[ft]; if (own) return own;
    const it = gwItems.find((i) => i.fullType === ft);
    const a = it ? gwAttachmentsOf(it.held)?.GunworksReloadHand ?? gwModels.find((x) => `gw:${x.key}` === it.held)?.attachments?.GunworksReloadHand : undefined;
    return a ? { offset: [a.offset[0] ?? 0, a.offset[1] ?? 0, a.offset[2] ?? 0], rotate: [a.rotate[0] ?? 0, a.rotate[1] ?? 0, a.rotate[2] ?? 0] } : { offset: [0, 0, 0], rotate: [0, 0, 0] };
  };
  const gwSetPalm = (ft: string, palm: LinkPalm) => setGwSetup((s) => ({ ...s, palm: { ...(s.palm ?? {}), [ft]: palm } }));
  const gwPalmTop = (ft: string) => { const d = engineRef.current?.palmSocketDefault(); if (d) gwSetPalm(ft, { offset: d, rotate: gwPalmOf(ft).rotate }); };
  /** The palm override a held model carries in this session, from the first item using it that has one. */
  const gwPalmForHeld = (held: string): LinkPalm | null => { for (const i of gwItems) if (i.held === held && gwSetup.palm?.[i.fullType]) return gwSetup.palm[i.fullType]; return null; };
  const gwSig = () => {
    const eng = engineRef.current;
    if (!eng || !gwJob) return '';
    const rels = new Set(gwJob.clips.map((c) => c.base.toLowerCase()));
    return JSON.stringify([eng.exportProject().clips.filter((e) => rels.has(e.rel.toLowerCase())), gwEvents, gwSetup]);
  };
  const gwStripEvents = (drop: (e: LinkEvent) => boolean) => setGwEvents((all) => {
    if (!gwJob) return all;
    const next = { ...all };
    for (const c of gwJob.clips) next[c.animName] = (all[c.animName] ?? c.events).filter((e) => !drop(e));
    return next;
  });
  const gwSetOpen = (m: ModelChoice | null) => {
    if (!m) { setGwSetup((s) => ({ ...s, open: null })); gwStripEvents((e) => e.event === 'changeWeaponSprite'); return; }
    setGwSetup((s) => ({ ...s, open: gwPickOf(m) }));
  };
  const gwAddProp = (label: string, m: ModelChoice) => {
    if (!gwJob) return;
    const gunName = gwJob.gun.fullType.split('.').slice(1).join('.'), slug = label.replace(/[^A-Za-z0-9]+/g, '') || 'Prop';
    const taken = new Set([...gwJob.items.map((i) => i.fullType), ...gwSetup.props.map((p) => p.fullType)]);
    let ft = `${gwModule}.${gunName}_${slug}`;
    for (let n = 2; taken.has(ft); n++) ft = `${gwModule}.${gunName}_${slug}${n}`;
    const d = engineRef.current?.palmSocketDefault();
    setGwSetup((s) => ({ ...s, props: [...s.props, { fullType: ft, label, model: gwPickOf(m) }], ...(d ? { palm: { ...(s.palm ?? {}), [ft]: { offset: d, rotate: [0, 0, 0] } } } : {}) }));
  };
  const gwPropModel = (ft: string, m: ModelChoice) => setGwSetup((s) => ({ ...s, props: s.props.map((p) => (p.fullType === ft ? { ...p, model: gwPickOf(m) } : p)) }));
  const gwRemoveProp = (ft: string) => {
    setGwSetup((s) => { const palm = { ...(s.palm ?? {}) }; delete palm[ft]; return { ...s, props: s.props.filter((p) => p.fullType !== ft), palm }; });
    gwStripEvents((e) => e.value === ft);
    if (gwPalmEdit === ft) setGwPalmEdit(null);
  };
  // Hold every item the session shows, hidden until an event brings it out.
  const [gwHeldTick, setGwHeldTick] = useState(0);
  const gwHeldBySync = useRef(new Set<string>());
  const gwHeldPalm = useRef(new Map<string, string>());
  const gwItemsSig = gwItems.map((i) => `${i.role}:${i.held}:${JSON.stringify(gwPalmForHeld(i.held))}`).join('|');
  useEffect(() => {
    const eng = engineRef.current;
    if (!gwJob || !eng || gwLoaded !== gwJob.id) return;
    let live = true;
    void (async () => {
      const want = new Set(gwItems.map((i) => i.held));
      for (const n of [...gwHeldBySync.current]) if (!want.has(n)) { if (eng.isHeld(n)) eng.unequipHeld(n); gwHeldBySync.current.delete(n); }
      for (const i of gwItems) {
        if (!live) break;
        const palm = i.role === 'gun' || i.role === 'open' ? null : gwPalmForHeld(i.held), sig = JSON.stringify(palm);
        let hand: 'right' | 'left' | 'palm' = i.role === 'gun' || i.role === 'open' ? 'right' : 'left';
        if (eng.isHeld(i.held)) {
          if ((gwHeldPalm.current.get(i.held) ?? 'null') === sig) continue;
          hand = eng.heldHand(i.held) ?? hand;
          eng.unequipHeld(i.held); // a new palm socket only takes on a fresh attach
        }
        const obj = gwHeldOf(i.held, palm); if (!obj) continue;
        try { await eng.toggleHeld(obj, hand); } catch { continue; }
        if (i.role !== 'gun') await eng.setItemHidden(i.held, true);
        gwHeldBySync.current.add(i.held);
        gwHeldPalm.current.set(i.held, sig);
      }
      if (live) setGwHeldTick((t) => t + 1);
    })();
    return () => { live = false; };
  }, [gwJob, gwLoaded, gwItemsSig, gwModels]); // eslint-disable-line react-hooks/exhaustive-deps
  // Trimming or extending the clip end keeps each event on its frame; a retime stretches them with the animation.
  const gwSpan = useRef<{ clip: string; span: number; scale: number } | null>(null);
  useEffect(() => {
    const eng = engineRef.current;
    if (!gwCurrent || !eng) return;
    const tl = eng.keyframeTimeline(), span = Math.max(1, tl.range[1] - tl.range[0]), prev = gwSpan.current;
    gwSpan.current = { clip: gwCurrent.animName, span, scale: tl.lengthScale };
    if (!prev || prev.clip !== gwCurrent.animName || prev.span === span || prev.scale !== tl.lengthScale) return;
    const k = prev.span / span, name = gwCurrent.animName;
    setGwEvents((all) => ({ ...all, [name]: (all[name] ?? gwCurrent.events).map((e) => ({ ...e, timePc: Math.min(1, Math.round(e.timePc * k * 10000) / 10000) })) }));
  }, [boneTick, gwCurrent]); // eslint-disable-line react-hooks/exhaustive-deps
  // The held models the session attached, shown or hidden as the playhead crosses each moment.
  useEffect(() => {
    const eng = engineRef.current;
    if (!gwJob || !eng || !gwCurrent) { gwPreview.current = null; return; }
    const gun = gwItems.find((i) => i.role === 'gun'), open = gwItems.find((i) => i.role === 'open');
    let last = '';
    gwPreview.current = (t) => {
      const at = gunStateAt(gwCurrentEvents, t);
      const s = gwPalmEdit ? { ...at, right: gwPalmEdit, left: at.left === gwPalmEdit ? null : at.left } : at; // the prop being placed stays in the palm
      const sig = `${s.open}|${s.left}|${s.right}`;
      if (sig === last) return;
      last = sig;
      if (gun && open && eng.isHeld(open.held)) { void eng.setItemHidden(gun.held, s.open); void eng.setItemHidden(open.held, !s.open); }
      for (const i of gwItems) {
        if (i.role === 'gun' || i.role === 'open' || i.held === open?.held || !eng.isHeld(i.held)) continue;
        const hand = s.right === i.fullType ? 'palm' : s.left === i.fullType ? 'left' : null;
        if (hand && eng.heldHand(i.held) !== hand) void eng.setHeldHand(i.held, hand);
        void eng.setItemHidden(i.held, !hand);
      }
    };
    gwPreview.current(gwFrac.current);
    return () => { gwPreview.current = null; };
  }, [gwJob, gwCurrent, gwCurrentEvents, gwItems, gwHeldTick, gwPalmEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!gwJob || gwLoaded !== gwJob.id) return;
    const id = setTimeout(() => {
      const eng = engineRef.current; if (!eng) return;
      const rels = new Set(gwJob.clips.map((c) => c.base.toLowerCase()));
      const proj = eng.exportProject();
      const sig = gwSig();
      if (gwSentSig.current === null) gwSentSig.current = sig;
      const unsent = gwUnsentAtLoad.current || sig !== gwSentSig.current;
      try { localStorage.setItem(gwLocalKey(gwJob), JSON.stringify({ basedOn: gwJob.revision, events: gwEvents, setup: gwSetup, unsent, anim: { ...proj, clips: proj.clips.filter((e) => rels.has(e.rel.toLowerCase())) } })); } catch { /* storage full: the session still works, it just will not survive a reload */ }
    }, 700);
    return () => clearTimeout(id);
  }, [gwJob, gwEvents, gwSetup, boneTick, gwLoaded]); // eslint-disable-line react-hooks/exhaustive-deps


  // Front-35mm portrait snapshot of the current character (facing the camera), for the preset card.
  // Switch which body model to use (Vanilla vs a body mod's). Capture the current look first so the
  // body-reload effect re-applies clothing/held/attachments/skin onto the freshly-loaded body.
  const changeBody = (id: string) => {
    if (id === (bodySourceId || bodySources[0]?.id || '')) return;
    pendingPresetRef.current = buildPreset(charNameRef.current || '');
    setBodySourceId(id);
  };
  // Switch which source paints the skin texture (Vanilla vs a texture mod). Applied live - just re-run
  // setSkin with the new source pinned, so no body reload and the clothing/pose stay put.
  const changeTexture = (id: string) => {
    if (id === (texSourceId || texSources[0]?.id || '')) return;
    setTexSourceId(id);
    const eng = engineRef.current; if (!eng) return;
    (async () => {
      try {
        const src = (await listBodyTextureSources(ctx, gender) as { id: string }[]).find((s) => s.id === id);
        eng.setTextureSource(src);
        await eng.setSkin(skin);
      } catch { /* keep the current texture on failure */ }
    })();
  };
  const savePreset = async (name: string) => { const n = name.trim(); if (!n) return; const thumb = capturePreview(); setPresets((p) => ({ ...p, [n]: { ...buildPreset(n), thumb } })); emitCharName(n); };
  const deletePreset = (name: string) => setPresets((p) => { const n = { ...p }; delete n[name]; return n; });
  const duplicatePreset = (preset: CharPreset) => setPresets((p) => {
    const base = preset.name.replace(/ copy( \d+)?$/, '') + ' copy';
    let name = base, i = 2; while (p[name]) name = `${base} ${i++}`;
    return { ...p, [name]: { ...preset, name } };
  });
  // Auto-save the working character (debounced) after any change, once the initial load/restore is
  // done. buildPreset carries no thumb, so the payload is small and the single key is overwritten.
  useEffect(() => {
    if (!bootedRef.current || status) return;
    const id = setTimeout(() => {
      if (projectBusyRef.current) return; // a half-opened project is neither the old workspace nor the new one
      if (!writeScene(buildScene())) setNowPlaying('scene too large to autosave'); // once, not per keystroke
      setProjectDirty(!!currentProject && projectSig() !== currentProject.sig);
    }, 500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actors, activeId, gender, skin, charScale, heldWorldSize, bodyTick, hairSel, hairColor, beardSel, beardColor, equipTick, boneTick, bg, turntable, camPreset, studioAspect, facing, floorSel, light, grid, shadow, names, status, pose.posePresets, currentProject, sceneTick, camTick, camViews]);
  // Clear the current character to a clean default (keeps gender + scene): the "New character" button.
  const newCharacter = async () => {
    const eng = engineRef.current; if (!eng) return;
    setHairSel('None'); setHairColor('#5a3a20'); setBeardSel('None'); setBeardColor('#5a3a20');
    await eng.applyPart('hair', { name: 'None' }, null).catch(() => {});
    await eng.applyPart('beard', { name: 'None' }, null).catch(() => {});
    await eng.clearAllClothing().catch(() => {});
    await eng.clearAllHeld().catch(() => {});
    eng.clearBodyAttachments();
    eng.clearItemTints();
    applyBodyShape(null);
    const tone0 = (SKIN_TONES as Record<string, string[]>)[gender][0];
    setSkin(tone0); await eng.setSkin(tone0).catch(() => {});
    setEquipTick((t) => t + 1); emitCharName(null); setNowPlaying('new character');
  };
  const applyPresetLook = async (preset: CharPreset) => {
    const eng = engineRef.current; if (!eng) return;
    applyHeldWorldSize(preset.heldWorldSize ?? true);
    applyCharScale(preset.scale ?? 1); // before the props load: their bone offsets bake against the scaled rig
    applyBodyShape(preset.bodyShape ?? null);
    setSkin(preset.skin); await eng.setSkin(preset.skin).catch(() => {});
    const hs = findHairByName(preset.hair.sel, preset.gender);
    setHairSel(preset.hair.sel); setHairColor(preset.hair.color);
    await eng.applyPart('hair', hs || { name: 'None' }, preset.hair.sel === 'None' ? null : hexRgb(preset.hair.color)).catch(() => {});
    const bs = findBeardByName(preset.beard.sel);
    setBeardSel(preset.beard.sel); setBeardColor(preset.beard.color);
    await eng.applyPart('beard', bs || { name: 'None' }, preset.beard.sel === 'None' ? null : hexRgb(preset.beard.color)).catch(() => {});
    eng.beginDressHold();
    try {
      await eng.clearAllClothing();
      for (const cl of preset.clothing) {
        const item = clothing.find((x) => x.name === cl.name);
        if (!item) continue;
        try { await eng.toggleClothing(item, cl.tint, { textureChoice: cl.textureChoice, baseTexture: cl.baseTexture }); if (cl.hidden) await eng.setItemHidden(cl.name, true); }
        catch (e) { lookErrorsRef.current?.push(`${cl.name}: ${e instanceof Error ? e.message : String(e)}`); }
      }
    } finally { await eng.endDressHold(); }
    await applyGear(eng, preset.held, preset.bodyAttachments ?? [], preset.gender);
    applyScene(preset.scene);
    // A survivor inside a scene document carries no tiles/props (they are scene-level), so it must leave them alone.
    if (preset.tiles) await loadTiles(preset.tiles);
    if (preset.props) await loadProps(preset.props); // after the body + scene exist (bone attachments need the skeleton)
    engineRef.current?.resetHistory(); // a loaded preset is a fresh start, not undo steps back into the old scene
    setEquipTick((t) => t + 1);
    setNowPlaying(preset.name ? `loaded ${preset.name}` : ''); // an unnamed look is the restored working char
    emitCharName(preset.name || null);
  };
  applyPresetLookRef.current = applyPresetLook;
  const applyPreset = async (preset: CharPreset) => {
    if (preset.gender !== gender) { pendingPresetRef.current = preset; setGender(preset.gender); return; } // effect reloads body, then applies
    await applyPresetLook(preset);
  };

  const applyImport = async (p: ParsedChar) => {
    if (!p.ok && !(p.gender || p.hair || p.clothing?.length)) { setNowPlaying('import failed: ' + (p.warnings.join('; ') || 'could not read character')); return; }
    if (p.gender && p.gender !== gender) { pendingImportRef.current = p; setGender(p.gender); } // effect reloads body, then applies
    else await applyLook(p);
  };

  // ---- group photo: a ranked crowd file of look codes as one posed crowd ----
  const heldLowerRef = useRef<{ src: typeof held; map: Map<string, HeldItem> } | null>(null);
  const findHeldItem = (h: { fullType: string; model: string }) => {
    if (heldLowerRef.current?.src !== held) heldLowerRef.current = { src: held, map: new Map(held.map((x) => [x.name.toLowerCase(), x as HeldItem])) };
    const bare = (s: string) => (s.split('.').pop() ?? '').toLowerCase(), map = heldLowerRef.current.map;
    return map.get(bare(h.model)) ?? map.get(bare(h.fullType));
  };
  const slotOfLocation = (location: string): string | null => {
    for (const [slot, def] of Object.entries(SLOTS as Record<string, { attach: Record<string, string> }>)) if (Object.values(def.attach).includes(location)) return slot;
    return Object.values(BAG_REPLACEMENT as Record<string, string | null>).includes(location) ? 'Back' : null;
  };
  const presetFromParsed = (p: ParsedChar, name: string, scene: ScenePreset): { preset: CharPreset; missing: string[] } => {
    const g = p.gender ?? 'male', missing: string[] = [];
    const hs = p.hair?.model ? findHairStyle(p.hair.model, g) : undefined;
    if (p.hair?.model && !hs) missing.push(p.hair.model);
    const bs = g === 'male' && p.beard?.model ? findBeardStyle(p.beard.model) : undefined;
    if (g === 'male' && p.beard?.model && !bs) missing.push(p.beard.model);
    const worn: CharPreset['clothing'] = [];
    for (const c of p.clothing ?? []) { const item = findClothingItem(c); if (item) worn.push({ name: item.name, tint: c.tint ? rgb01(c.tint) : null, hidden: false, textureChoice: c.textureChoice, baseTexture: c.baseTexture }); else missing.push(c.fullType); }
    const { hands, onBody } = gearFromParsed(p, missing);
    return {
      missing,
      preset: {
        name, gender: g, skin: mapSkinTone(p, g), scale: 1, heldWorldSize: true, bodyShape: p.bodyShape,
        hair: { sel: hs?.name ?? 'None', color: p.hair?.color ? rgbHex(p.hair.color) : '#5a3a20' },
        beard: { sel: bs?.name ?? 'None', color: p.beard?.color ? rgbHex(p.beard.color) : '#5a3a20' },
        clothing: worn, held: hands, bodyAttachments: onBody, scene,
      },
    };
  };
  /** The clip a crowd member plays for a saved pose (null = the idle), plus that pose's edits. */
  const crowdPose = (name: string | null) => {
    if (name?.startsWith(CROWD_CLIP)) {
      const id = name.slice(CROWD_CLIP.length);
      return { clip: clips.find((c) => c.id === id) ?? idleClip ?? null, edit: [] as AnimProject['clips'] };
    }
    const pd: (PoseData & { baked?: AnimProject['clips'][number]['baked'] }) | null = name ? pose.posePresets[name] ?? null : null;
    const base = pd ? (clips.find((c) => (pd.rel && c.rel === pd.rel) || (pd.id && c.id === pd.id)) ?? clips.find((c) => c.name === pd.clip)) : null;
    const clip = base ?? idleClip ?? null;
    const edit = pd && base ? [{ rel: base.rel, name: base.name, format: base.format, id: base.id, lengthScale: pd.lengthScale, clipEnd: pd.clipEnd, ...(pd.freezeAt != null ? { freezeAt: pd.freezeAt } : {}), ...(pd.boneFreeze ? { boneFreeze: pd.boneFreeze } : {}), bones: pd.bones as AnimProject['clips'][number]['bones'], ...(pd.grips?.length ? { grips: pd.grips } : {}), ...(pd.baked ? { baked: pd.baked } : {}) }] : [];
    return { clip, edit };
  };
  /** Deal the picked poses to the survivors already in the scene, without rebuilding anyone. Roll 0 repeats the build's deal. */
  const reposeCrowd = async (opt: { seed: string; poses: PoseChoice[]; roll: number }): Promise<string> => {
    const eng = engineRef.current;
    if (!eng || projectBusyRef.current) return 'the studio is busy, try again in a moment';
    const people = eng.listActors().filter((a) => !a.animal);
    if (!people.length) return 'no survivors in the scene';
    const rand = rng(seedOf(opt.roll ? `${opt.seed}|poses|${opt.roll}` : `${opt.seed}|poses`));
    const picks = pickPosesFor(people.map((a) => (eng.lookStateOf(a.id)?.held.length ?? 0) > 0), opt.poses, rand);
    const wasPlaying = eng.playing;
    projectBusyRef.current = true;
    eng.holdLiveLoop(true);
    try {
      for (let i = 0; i < people.length; i++) {
        const { clip, edit } = crowdPose(picks[i]);
        if (clip) await eng.playActorClip(people[i].id, clip);
        eng.applyActorPlacement(people[i].id, { startOffset: edit.length ? 0 : rand() * 4, anim: { version: 1, clips: edit, setDeltas: [], worklist: null } });
      }
    } finally { eng.holdLiveLoop(false); projectBusyRef.current = false; }
    if (!wasPlaying && eng.playing) setPlaying(eng.togglePlay());
    setBoneTick((t) => t + 1);
    const msg = opt.poses.length ? `re-posed ${people.length} survivors from ${opt.poses.length} pose${opt.poses.length === 1 ? '' : 's'}` : `put ${people.length} survivors back on the idle`;
    setNowPlaying(msg);
    return msg;
  };
  const garmentsRef = useRef<{ src: typeof clothing; map: Map<string, Garment> } | null>(null);
  /** One crowd-file entry as a scene survivor: its look, spare clothes when it came undressed, a slot and a pose. */
  const crowdSurvivor = (e: CrowdEntry, id: string, slot: CrowdSlot, pick: string | null, scene: ScenePreset, opt: GroupPhotoOptions, rand: () => number, missing: Map<string, number>, dressed: string[]): ActorSave => {
    if (garmentsRef.current?.src !== clothing) { const map = new Map<string, Garment>(); for (const c of clothing) if (!map.has(c.name)) map.set(c.name, c); garmentsRef.current = { src: clothing, map }; }
    const garments = garmentsRef.current.map;
    const { preset, missing: miss } = presetFromParsed(e.look, e.account, scene);
    for (const m of miss) missing.set(m, (missing.get(m) ?? 0) + 1);
    const extra = pickOutfit(preset.gender, preset.clothing.flatMap((w) => garments.get(w.name) ?? []), (n) => garments.get(n), rng(seedOf(`${opt.seed}|wardrobe|${e.account}`)));
    if (extra.length) { dressed.push(e.account); preset.clothing.push(...extra.map((x) => ({ ...x, hidden: false }))); }
    const { clip, edit } = crowdPose(pick);
    return {
      ...preset, id, pos: slot.pos, facing: slot.facing,
      hidden: false, locked: false, stick: opt.layout.rise === 0, autoFace: false, follow: null,
      startOffset: edit.length ? 0 : rand() * 4, clipSpeed: 1, clipLoop: true,
      clip: clip ? { id: clip.id, name: clip.name, format: clip.format, rel: clip.rel } : null,
      posKeys: [], anim: { version: 1, clips: edit, setDeltas: [], worklist: null },
    };
  };
  const buildGroupPhoto = async (opt: GroupPhotoOptions): Promise<string> => {
    const eng = engineRef.current;
    if (sceneLoadRef.current) { restoreAbortRef.current = true; setNowPlaying('stopping the last scene load…'); await sceneLoadRef.current; restoreAbortRef.current = false; sceneLoadRef.current = null; }
    if (!eng || projectBusyRef.current) return 'the studio is busy, try again in a moment';
    const entries = parseCrowdFile(opt.text).entries.slice(0, Math.max(1, opt.max));
    if (!entries.length) return 'no look codes found in that file';
    const rand = rng(seedOf(opt.seed + '|poses'));
    const slots = layoutCrowd(entries.length, opt.layout, layoutRng(opt.seed, opt.scatter));
    const picks = pickPoses(entries, opt.poses, rand);
    const scene: ScenePreset = { bg, turntable: false, camPreset: 'orbit', studioAspect: opt.aspect > 0 ? opt.aspect : studioAspect, facing: null, floor: floorSel, light, grid: false, shadow, names };
    const missing = new Map<string, number>();
    const dressed: string[] = [];
    const characters: ActorSave[] = entries.map((e, i) => crowdSurvivor(e, `g${i + 1}`, slots[i], picks[i], scene, opt, rand, missing, dressed));
    const doc: SceneDoc = { version: 2, characters, activeId: 'g1', props: [], tiles: [], scene, timeline: { fps: eng.sceneFps(), frames: null } };
    const started = performance.now();
    projectBusyRef.current = true;
    eng.holdLiveLoop(true);
    lookErrorsRef.current = [];
    try { await openSceneDoc(doc); }
    finally { eng.holdLiveLoop(false); projectBusyRef.current = false; setEquipTick((t) => t + 1); }
    const failed = new Map<string, number>();
    for (const e of lookErrorsRef.current ?? []) failed.set(e, (failed.get(e) ?? 0) + 1);
    lookErrorsRef.current = null;
    await settle();
    if (eng.playing) setPlaying(eng.togglePlay()); // a hundred animated rigs drop the live view to a few fps; a still needs no playback
    eng.frameCrowd({ downDeg: opt.downDeg, yawDeg: 0, fill: opt.fill });
    const secs = Math.round((performance.now() - started) / 1000);
    const top = [...missing.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} (${c})`);
    const broken = [...failed.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} (${c})`);
    const msg = `built ${characters.length} survivors in ${secs}s` + (top.length ? `. Not in the loaded game/mods: ${top.slice(0, 6).join(', ')}${top.length > 6 ? ` +${top.length - 6} more` : ''}` : '')
      + (broken.length ? `. Failed to load: ${broken.slice(0, 6).join('; ')}${broken.length > 6 ? ` +${broken.length - 6} more` : ''}` : '')
      + (dressed.length ? `. Gave spare clothes to ${dressed.length} who came undressed: ${dressed.slice(0, 8).join(', ')}${dressed.length > 8 ? ` +${dressed.length - 8} more` : ''}` : '');
    (window as { __groupPhotoReport?: unknown }).__groupPhotoReport = { missing: Object.fromEntries(missing), failed: Object.fromEntries(failed), dressed };
    setNowPlaying(msg);
    return msg;
  };
  /** Add the crowd-file people who are not in the scene yet, without rebuilding anyone. They join the cast last, so they stand at the back. */
  const extendGroupPhoto = async (opt: GroupPhotoOptions & { scatter: number; reframe: boolean }): Promise<string> => {
    const eng = engineRef.current;
    if (!eng || projectBusyRef.current) return 'the studio is busy, try again in a moment';
    if (sceneLoadRef.current) { setNowPlaying('waiting for the scene to finish loading…'); await sceneLoadRef.current; sceneLoadRef.current = null; }
    const have = new Set(eng.listActors().map((a) => a.name));
    const entries = parseCrowdFile(opt.text).entries.slice(0, Math.max(1, opt.max)).filter((e) => !have.has(e.account));
    if (!entries.length) return 'everyone in that file is already in the scene';
    const scene: ScenePreset = { bg, turntable: false, camPreset: 'orbit', studioAspect, facing: null, floor: floorSel, light, grid: false, shadow, names };
    const missing = new Map<string, number>(), dressed: string[] = [];
    const shot = eng.getShot(), wasPlaying = eng.playing, started = performance.now();
    projectBusyRef.current = true;
    eng.holdLiveLoop(true);
    lookErrorsRef.current = [];
    try {
      for (const e of entries) {
        const rand = rng(seedOf(`${opt.seed}|poses|${e.account}`));
        const c = crowdSurvivor(e, '', { pos: [0, 0, 0], facing: 0, row: 0 }, pickPoses([e], opt.poses, rand)[0], scene, opt, rand, missing, dressed);
        await settle();
        const a = eng.addActor(c.name);
        pendingPresetRef.current = c as CharPreset;
        setGender(c.gender);
        await waitBody();
        await replayClip(c);
        eng.applyActorPlacement(a.id, { ...c, id: a.id });
      }
    } finally { eng.holdLiveLoop(false); projectBusyRef.current = false; setEquipTick((t) => t + 1); }
    const failed = [...new Set(lookErrorsRef.current ?? [])];
    lookErrorsRef.current = null;
    await settle();
    if (!wasPlaying && eng.playing) setPlaying(eng.togglePlay());
    eng.applyShot(shot);
    arrangeCrowd({ seed: opt.seed, scatter: opt.scatter, layout: opt.layout, fill: opt.fill, reframe: opt.reframe });
    const absent = [...missing.keys()];
    const msg = `added ${entries.map((e) => e.account).slice(0, 6).join(', ')}${entries.length > 6 ? ` +${entries.length - 6} more` : ''} in ${Math.round((performance.now() - started) / 1000)}s, at the back of the crowd`
      + (absent.length ? `. Not in the loaded game/mods: ${absent.slice(0, 6).join(', ')}${absent.length > 6 ? ` +${absent.length - 6} more` : ''}` : '')
      + (failed.length ? `. Failed to load: ${failed.slice(0, 6).join('; ')}` : '')
      + (dressed.length ? `. Gave spare clothes to ${dressed.join(', ')}` : '');
    setNowPlaying(msg);
    return msg;
  };
  /** Re-lay the scene's survivors (build order = rank order) with new layout settings, without rebuilding anyone. */
  const arrangeCrowd = (opt: ArrangeOptions) => {
    const eng = engineRef.current; if (!eng || projectBusyRef.current) return;
    const people = eng.listActors().filter((a) => !a.animal);
    const slots = layoutCrowd(people.length, opt.layout, layoutRng(opt.seed, opt.scatter));
    eng.arrangeActors(people.map((a, i) => ({ id: a.id, pos: slots[i].pos, facing: slots[i].facing, stick: opt.layout.rise === 0 })));
    if (opt.reframe) eng.frameCrowd({ fill: opt.fill });
  };

  function startDrag(e: React.MouseEvent) {
    e.preventDefault();
    const container = containerRef.current!;
    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      setPanelW(Math.max(300, Math.min(rect.width - 360, rect.right - ev.clientX)));
    };
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); document.body.style.userSelect = ''; };
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  const tabs: [Tab, string][] = [['character', 'Character'], ['clothing', 'Clothing'], ['held', 'Held'], ['build', 'Build'], ['animate', 'Animate'], ['export', 'Export']];
  const segBtn = (on: boolean) => ({ borderRadius: 0, padding: '6px 9px', background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--muted)' }) as const;
  void equipTick; // re-read equipped state on every equip change
  const equipList = engineRef.current?.equippedList() ?? [];
  void equipTick; // body-attach state below is read fresh each render; equipTick drives re-render
  const bodyEquip = engineRef.current?.bodyAttachState() ?? [];

  // the active tab's content - rendered in the side panel on desktop, in a bottom drawer on mobile
  const panelBody = (
    // Each tab stays MOUNTED and is toggled with display rather than conditionally rendered, so its
    // AssetGrid keeps its search/facet/sort/scroll when you leave and come back.
    <div style={{ flex: 1, minHeight: 0 }}>
      <div style={{ display: tab === 'animate' ? 'flex' : 'none', flexDirection: 'column', minHeight: 0, height: '100%' }}>
        {activeAnimalDef && (
          <AssetGrid<AnimalClipItem>
            key={`animal:${activeAnimalDef.key}`}
            items={animalClipItems}
            facetLabel="categories"
            viewKey="anim-animal"
            active={(it) => { void boneTick; return it.id === engineRef.current?.actorById(activeId)?.currentClip?.id; }}
            onPick={(it) => playAnimalClip(activeId, it)}
            renderThumb={(it) => animalThumb(activeAnimalDef, activeAnimal?.texture ?? null, it)} />
        )}
        <div style={{ display: activeAnimalDef ? 'none' : 'contents' }}>
        <WorklistBar engine={engineRef.current} boneTick={boneTick} scope={animScope} setScope={setAnimScope} onOpen={() => setWorklistOpen(true)} project={animProject} />
        <AssetGrid<AnimClipItem>
          key={animScope}
          items={animClips as AnimClipItem[]}
          facetLabel={animScope === 'worklist' ? 'groups' : 'categories'}
          viewKey="anim"
          active={(it) => it.id === currentClipId}
          onPick={(it) => tryLoadClip(it)}
          modifiedOf={(it) => it.savedPose?.data.saved ?? clipEditedAt.get(it.rel)}
          badge={(it) => <ClipStatusMark engine={engineRef.current} name={it.name} boneTick={boneTick} bump={() => setBoneTick((t) => t + 1)} />}
          listExtra={(it) => { const n = it.savedPose ? Object.keys(it.savedPose.data.bones || {}).length : clipEditMap.get(it.rel)?.length; return n ? <span style={{ fontSize: 10.5, color: '#33cc66', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>{n} node{n === 1 ? '' : 's'}{it.savedPose ? ' · saved' : ''}</span> : null; }}
          extraControls={(
            <>
              <button className="secondary" onClick={() => setExportOpen(true)}
                title="Save or bulk-export animations"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 10px', height: 30, borderRadius: 6, border: '1px solid var(--line)', whiteSpace: 'nowrap' }}>
                <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></svg>
                Export{editedCount + savedPoseClips.length ? ` (${editedCount + savedPoseClips.length})` : ''}
              </button>
              <button className="secondary" onClick={() => pose.setPosesOpen(true)}
                title="Apply a saved pose"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 10px', height: 30, borderRadius: 6, border: '1px solid var(--line)', whiteSpace: 'nowrap' }}>
                <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 3 7v10l9 5 9-5V7z" /><circle cx={12} cy={12} r={3} /></svg>
                Saved poses{Object.keys(pose.posePresets).length ? ` (${Object.keys(pose.posePresets).length})` : ''}
              </button>
            </>
          )}
          renderThumb={renderClipThumb} />
        </div>
      </div>
      {activeAnimal && (tab === 'clothing' || tab === 'held') && (
        <div style={{ padding: 16, fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>
          <b style={{ color: 'var(--text)' }}>{actors.find((x) => x.id === activeId)?.name}</b> is an animal and can't wear or hold items. Pick a survivor to dress.
        </div>
      )}
      <div style={{ display: tab === 'clothing' && !activeAnimal ? 'contents' : 'none' }}>{(
        <AssetGrid<typeof clothing[number] & GridItem>
          items={clothingShown as (typeof clothing[number] & GridItem)[]}
          facetLabel="groups"
          facetOrder={CLOTHING_GROUP_ORDER as string[]}
          active={(it) => { void equipTick; return !!engineRef.current?.isEquipped(it.name); }}
          onPick={(it) => toggleCloth(it)}
          favActive={(it) => favs.has(favKey('clothing', it.name))}
          onToggleFav={(it) => toggleFav('clothing', it.name)}
          tagsOf={(it) => it.bodyFit || []}
          overlay={(it) => {
            void equipTick;
            // A "made for <body mod>" badge (top-left, clear of the MOD badge) whenever this garment is
            // associated with a loaded modded body - so it reads at a glance, and the tag dropdown filters by it.
            const fit = it.bodyFit as string[] | undefined;
            const badge = fit && fit.length ? (
              <span title={`Made for: ${fit.join(', ')}`}
                style={{ position: 'absolute', top: 4, left: 4, background: '#5a3e8fcc', color: '#fff', fontSize: 9, padding: '1px 4px', borderRadius: 3, maxWidth: '78%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {fit.length > 1 ? `${fit.length} bodies` : fit[0]}
              </span>
            ) : null;
            // A colour picker in the corner (same spot as the held items' L/R), shown for every garment
            // the game marks tintable - always, not just once worn - so it's clear at a glance while
            // browsing what is and isn't tintable. Picking a colour before wearing is remembered and
            // applied on equip; if it's already worn, the recolour is live.
            const tintable = tintableClothing.has(it.name);
            const cur = tintable ? shownClothTint(it.name) : null;
            const picker = tintable ? (
              <span onClick={(e) => e.stopPropagation()} title={engineRef.current?.isEquipped(it.name) ? 'Tint' : 'Tint (applies when worn)'}
                style={{ position: 'absolute', bottom: 4, right: 4, width: 24, height: 24, borderRadius: 5, overflow: 'hidden', border: '1px solid #000a', boxShadow: '0 1px 2px #000' }}>
                <input type="color" value={cur ? rgb01Hex(cur) : '#ffffff'} onChange={(e) => pickClothTint(it.name, hexRgb(e.target.value))} onClick={(e) => e.stopPropagation()}
                  style={{ position: 'absolute', top: -6, left: -6, width: 36, height: 36, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }} />
              </span>
            ) : null;
            if (!badge && !picker) return null;
            return <>{badge}{picker}</>;
          }}
          extraControls={(
            <>
              <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }} title="Thumbnail style">
                <button className="secondary" onClick={() => setClothOnBody(true)} style={segBtn(clothOnBody)}>on body</button>
                <button className="secondary" onClick={() => setClothOnBody(false)} style={segBtn(!clothOnBody)}>item</button>
              </div>
              {uvIncompatible && (
                <button className="secondary" onClick={() => setHidePainted((v) => !v)} style={segBtn(hidePainted)}
                  title="Painted-on clothing won't line up on this body">
                  hide painted-on
                </button>
              )}
            </>
          )}
          renderThumb={(it) => <Thumb depKey={`c:${it.name}:${gender}:${clothOnBody}`} getUrl={() => thumbs.clothing(it, gender, clothOnBody)} />} />
      )}</div>
      <div style={{ display: tab === 'held' && !activeAnimal ? 'contents' : 'none' }}>{(
        <AssetGrid<typeof held[number] & GridItem>
          items={held as (typeof held[number] & GridItem)[]}
          facetLabel="types"
          facetOrder={HELD_GROUP_ORDER as string[]}
          active={(it) => { void equipTick; return !!engineRef.current?.isHeld(it.name) || bodyEquip.some((b) => b.itemName === it.name); }}
          onPick={(it) => toggleHeld(it)}
          favActive={(it) => favs.has(favKey('held', it.name))}
          onToggleFav={(it) => toggleFav('held', it.name)}
          tagsOf={(it) => it.tags}
          overlay={(it) => {
            void equipTick;
            const hand = engineRef.current?.heldHand(it.name);
            const hasLoc = optsByItem.has(it.name); // has valid body location(s) under the worn clothing
            const onBody = bodyEquip.some((b) => b.itemName === it.name);
            if (!hand && !hasLoc) return null;
            return (
              <>
                {hasLoc && (
                  <span role="button" title="Attach to a body location"
                    onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setCardLoc({ item: it, x: r.left, y: r.bottom + 4 }); }}
                    style={{ position: 'absolute', bottom: 4, left: 4, display: 'grid', placeItems: 'center', width: 24, height: 24, borderRadius: 5, cursor: 'pointer', background: onBody ? 'var(--accent)' : '#0e0e13cc', color: '#fff', border: '1px solid ' + (onBody ? 'var(--accent)' : 'var(--line)'), boxShadow: '0 1px 2px #000' }}>
                    <BodyIcon size={15} />
                  </span>
                )}
                {hand && (
                  <span role="button" title="Switch hand"
                    onClick={(e) => { e.stopPropagation(); setHeldHand(it.name, hand === 'left' ? 'right' : 'left'); }}
                    style={{ position: 'absolute', bottom: 4, right: 4, display: 'grid', placeItems: 'center', width: 24, height: 24, fontSize: 13, fontWeight: 700, lineHeight: 1, borderRadius: 5, cursor: 'pointer', background: 'var(--accent)', color: '#fff', textShadow: '0 1px 2px #000' }}>
                    {hand === 'left' ? 'L' : 'R'}
                  </span>
                )}
              </>
            );
          }}
          renderThumb={(it) => <Thumb depKey={`h:${it.name}`} getUrl={() => thumbs.held(it)} />} />
      )}</div>
      <div style={{ display: tab === 'build' ? 'flex' : 'none', flexDirection: 'column', height: '100%', minHeight: 0 }}>
        <div style={{ display: 'flex', gap: 4, padding: 6, borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
          {(['2d', '3d', 'vehicles'] as const).map((t) => (
            <button key={t} className="secondary" onClick={() => setBuildTab(t)}
              style={{ flex: 1, padding: '7px 10px', fontSize: 12.5, fontWeight: 600, borderRadius: 7, cursor: 'pointer', background: buildTab === t ? 'var(--accent)' : 'transparent', color: buildTab === t ? '#fff' : 'var(--text)', border: `1px solid ${buildTab === t ? 'var(--accent)' : 'var(--line)'}` }}>{t === '2d' ? '2D Tiles' : t === '3d' ? '3D Props' : 'Vehicles'}</button>
          ))}
        </div>
        <div style={{ display: buildTab === '2d' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>{(
        tileReady === 'error' ? (
          <div style={{ padding: 20, color: 'var(--muted)', fontSize: 13, lineHeight: 1.55 }}>
            Couldn't read the tile packs from your game files: <code>{tileErr}</code>
          </div>
        ) : tileReady === true && !tileLib.list().length ? (
          <div style={{ padding: 20, color: 'var(--muted)', fontSize: 13, lineHeight: 1.55 }}>
            Tiles need your game files. Switch to <b>use my game files</b> to place them.
          </div>
        ) : tileReady !== true ? (
          <div style={{ padding: 20, color: 'var(--muted)' }}>Indexing tiles…</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
            <div style={{ padding: 8, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid var(--line)' }}>
              {tileLib.categories().map((c) => (
                <button key={c} className="secondary" onClick={() => setTileCat(c)}
                  style={{ padding: '6px 12px', borderRadius: 6, textTransform: 'capitalize', background: tileCat === c ? 'var(--accent)' : 'var(--panel)', color: tileCat === c ? '#fff' : 'var(--text)', border: '1px solid var(--line)' }}>
                  {c === 'overlay' ? 'rugs' : c}
                </button>
              ))}
              <button className="secondary" onClick={() => engineRef.current?.clearTiles()} style={{ marginLeft: 'auto', padding: '6px 12px', borderRadius: 6, border: '1px solid var(--line)' }}>Clear tiles</button>
            </div>
            <div style={{ padding: '6px 8px', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid var(--line)' }}>
              <span style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.05em' }}>mode</span>
              <BuildModeChips buildMode={buildMode} rectMode={rectMode} onMode={applyBuildMode} onRect={applyRectMode} showRect={isMobile} />
              {buildMode === 'erase' && <EraseDepthStepper depth={eraseDepth} onChange={applyEraseDepth} />}
              <div style={{ marginLeft: 'auto' }}>
                <HistoryButtons canUndo={canUndo} canRedo={canRedo} onUndo={() => engineRef.current?.undo()} onRedo={() => engineRef.current?.redo()} />
              </div>
            </div>
            <div style={{ flex: 1, minHeight: 0 }}>
              <AssetGrid<typeof tileItems[number] & GridItem>
                key={tileCat}
                items={tileItems as (typeof tileItems[number] & GridItem)[]}
                facetLabel="sheets"
                active={(it) => it.setId === selectedSet}
                onPick={(it) => pickSet(it)}
                renderThumb={(it) => <Thumb depKey={`grp:${it.thumbTiles.map((t) => t.tile.name).join(',')}`} getUrl={() => tileLib.compositeThumb(it.thumbTiles)} />} />
            </div>
            <div style={{ padding: '8px 12px', borderTop: '1px solid var(--line)', fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>
              {selectedTileInfo ? <><b style={{ color: 'var(--text)' }}>Click or drag</b> to place, Shift+drag for a rectangle. Right-click erases the red item. <b>E</b> erase, <b>R</b> next piece, <b>1-9</b> pick piece.</>
                : 'Pick a tile, then click the ground in PZ iso view.'}
            </div>
          </div>
        )
      )}</div>
        <div style={{ display: buildTab === '3d' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          {propItems.length === 0 ? (
            <div style={{ padding: 20, color: 'var(--muted)', fontSize: 13, lineHeight: 1.55 }}>
              Props need your game files. Switch to <b>use my game files</b> to place them.
            </div>
          ) : (
            <AssetGrid<typeof propItems[number] & GridItem>
              items={propItems as (typeof propItems[number] & GridItem)[]}
              facetLabel="categories"
              active={(it) => it.rec.item === placingProp}
              onPick={(it) => placeProp(it.rec)}
              renderThumb={(it) => <Thumb depKey={`prop:${it.rec.item}`} getUrl={() => it.worn ? thumbs.clothing(it.worn, 'male', false) : thumbs.prop(it.rec)} />} />
          )}
          <div style={{ padding: '8px 12px', borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 14, fontSize: 12, color: 'var(--muted)' }}>
            <span style={{ fontSize: 10, letterSpacing: '.04em' }}>NEW PROPS</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }} title="Stick to what they're dropped on"><input type="checkbox" checked={stickyDefault} onChange={(e) => toggleStickyDefault(e.target.checked)} />sticky</label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }} title="Turn to match the surface"><input type="checkbox" checked={alignDefault} onChange={(e) => toggleAlignDefault(e.target.checked)} />align to surface</label>
          </div>
          <div style={{ padding: '8px 12px', borderTop: '1px solid var(--line)', fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>
            Pick an item, then <b style={{ color: 'var(--text)' }}>click</b> to drop it. Esc cancels. Select a prop, then <b style={{ color: 'var(--text)' }}>G</b> move, <b style={{ color: 'var(--text)' }}>R</b> rotate, <b style={{ color: 'var(--text)' }}>S</b> scale.
          </div>
        </div>
        <div style={{ display: buildTab === 'vehicles' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          {vehicleItems.length === 0 ? (
            <div style={{ padding: 20, color: 'var(--muted)', fontSize: 13, lineHeight: 1.55 }}>
              Vehicles need your game files. Switch to <b>use my game files</b> to park them.
            </div>
          ) : (
            <AssetGrid<typeof vehicleItems[number] & GridItem>
              items={vehicleItems as (typeof vehicleItems[number] & GridItem)[]}
              facetLabel="types"
              active={(it) => it.key === placingProp}
              onPick={(it) => placeVehicle(it.def)}
              renderThumb={(it) => <Thumb depKey={`veh:${it.key}`} getUrl={() => thumbs.vehicle(it.key, it.def.forced ?? [0.58, 0.85, 0.7], () => vehicleAsset(it.def, 0))} />} />
          )}
          <div style={{ padding: '8px 12px', borderTop: '1px solid var(--line)', fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>
            Pick a vehicle, then <b style={{ color: 'var(--text)' }}>click</b> the floor to park it. Scroll turns it, Esc cancels. Select one to repaint, <b style={{ color: 'var(--text)' }}>G</b> move or <b style={{ color: 'var(--text)' }}>R</b> rotate.
          </div>
        </div>
      </div>
      {activeAnimal && tab === 'character' && (
        <AnimalTab def={activeAnimalDef} texture={activeAnimal.texture} coats={activeAnimalDef ? coatsOfDef(activeAnimalDef) : []}
          scale={actors.find((x) => x.id === activeId)?.scale ?? 1}
          thumb={(t) => (activeAnimalDef ? animalThumb(activeAnimalDef, t, null) : null)}
          onCoat={(t) => setAnimalCoat(activeId, t)}
          onScale={(v) => { engineRef.current?.setActorScale(activeId, v); setBoneTick((t) => t + 1); }} />
      )}
      <div style={{ display: tab === 'character' && !activeAnimal ? 'contents' : 'none' }}><CharacterTab hairData={hairData} gender={gender} setGender={setGender} charScale={charScale} onCharScale={applyCharScale} heldWorldSize={heldWorldSize} onHeldWorldSize={applyHeldWorldSize} skin={skin} tones={tones} zombieSkins={zombieSkins} skinThumbUrl={skinThumbUrl} bodyOptions={bodySources.map((b) => ({ id: b.id, label: b.label }))} bodySel={bodySourceId || bodySources[0]?.id || ''} onBody={changeBody} uvVerdict={uvVerdict} textureOptions={texSources.map((t) => ({ id: t.id, label: t.label }))} textureSel={texSourceId || texSources[0]?.id || ''} onTexture={changeTexture} onSkin={(t) => { setSkin(t); engineRef.current?.setSkin(t); }} thumbs={thumbs} hairSel={hairSel} beardSel={beardSel} hairColor={hairColor} beardColor={beardColor} matchBeard={matchBeard} onToggleMatchBeard={toggleMatchBeard} onPickPart={applyHairPart} onRecolour={recolourPart} favs={favs} onToggleFav={toggleFav} onImport={() => setImportOpen(true)} onGroupPhoto={() => setGroupOpen(true)} onNew={() => { void newCharacter(); }}
        savedCount={Object.keys(presets).length} onOpenSaved={() => setPresetsOpen(true)}
        dressShown={dressState.shown} dressWorn={dressState.worn} onToggleDress={(on) => engineRef.current?.setDressVisible(on)}
        bodyType={<BodyTypePanel shape={engineRef.current?.bodyShapeValue() ?? null} gender={gender} charScale={charScale} onChange={applyBodyShape} />} /></div>
      <div style={{ display: tab === 'export' ? 'contents' : 'none' }}>{(
        <div style={{ padding: 12, overflow: 'auto', height: '100%' }}>
          <ExportSection cloud={cloud}
            studio={{ camPreset, setCamPreset, openCamera: isMobile ? undefined : () => openPanel('camera'), studioAspect, setStudioAspect, bg, setBg, turntable, setTurntable, gifMode, setGifMode, mp4Seconds, setMp4Seconds, exp, setExp, devMode, onExportCharacterData: runCharacterDataExport, exporting, runExport }} />
        </div>
      )}</div>
    </div>
  );

  const sheetTabs: { id: PanelId; label: string }[] = [
    ...(editState.active ? [{ id: 'pose' as const, label: 'Pose' }] : []),
    { id: 'physics', label: 'Physics' },
    { id: 'model', label: actors.length > 1 ? `Models ${actors.length}` : 'Model' },
    { id: 'equip', label: `Equip${equipList.length + bodyEquip.length ? ` ${equipList.length + bodyEquip.length}` : ''}` },
    { id: 'scene', label: 'Scene' },
  ];
  const sheetShown = equipOpen || sceneOpen || (editState.active && editOpen) || physPanelOpen || modelOpen;

  return (
    <div ref={containerRef} style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: isMobile ? 8 : 0, height: isMobile ? (mobileViewH || '80vh') : proMode ? '100vh' : 'calc(100vh - 128px)', minHeight: isMobile ? 0 : 460 }}>
      {importOpen && <ImportModal onClose={() => setImportOpen(false)} onImport={applyImport} />}
      {groupOpen && <GroupPhotoModal poses={pose.posePresets} clips={clips} poseItems={crowdPoseItems} renderPoseThumb={renderClipThumb} onAdd={extendGroupPhoto} sceneNames={actors.filter((a) => !a.animal).map((a) => a.name)} onClose={() => setGroupOpen(false)} onBuild={buildGroupPhoto} onFrame={(o) => engineRef.current?.frameCrowd(o)} cam={camCtl} picking={focusPicking} people={actors.filter((a) => !a.animal).length} onArrange={arrangeCrowd} onRepose={reposeCrowd} />}
      {resetConfirm && idleClip && (
        <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setResetConfirm(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: 430, maxWidth: '92vw', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 18 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Unsaved animation edits</div>
            <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 14 }}>Save your edits as a pose before going back to idle?</div>
            <input value={resetConfirm.name} onChange={(e) => setResetConfirm({ name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && resetConfirm.name.trim()) { resetToIdle(resetConfirm.name.trim()); setResetConfirm(null); } }} placeholder="animation name" style={{ width: '100%', boxSizing: 'border-box', background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '8px 10px', fontSize: 13, marginBottom: 14 }} />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button className="secondary" onClick={() => setResetConfirm(null)} style={{ padding: '8px 14px' }}>Cancel</button>
              <button className="secondary" onClick={() => { resetToIdle(); setResetConfirm(null); }} style={{ padding: '8px 14px' }}>Discard & reset</button>
              <button disabled={!resetConfirm.name.trim()} onClick={() => { resetToIdle(resetConfirm.name.trim()); setResetConfirm(null); }} style={{ padding: '8px 14px' }}>Save & reset</button>
            </div>
          </div>
        </div>
      )}
      {loadConfirm && (
        <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setLoadConfirm(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: 440, maxWidth: '92vw', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 18 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Unsaved animation edits</div>
            <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 14 }}>You have unsaved edits to <b>{editState.clip}</b>. Save them as a named animation before {loadConfirm.clip.id === currentClipId ? 'reloading it' : <>loading <b>{loadConfirm.clip.name}</b></>}?</div>
            <input value={loadConfirm.name} onChange={(e) => setLoadConfirm((c) => c && { ...c, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && loadConfirm.name.trim()) { saveAndLoad(loadConfirm.name.trim(), loadConfirm.clip); setLoadConfirm(null); } }} placeholder="animation name" style={{ width: '100%', boxSizing: 'border-box', background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '8px 10px', fontSize: 13, marginBottom: 14 }} />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button className="secondary" onClick={() => setLoadConfirm(null)} style={{ padding: '8px 14px' }}>Cancel</button>
              <button className="secondary" onClick={() => { discardAndLoad(loadConfirm.clip); setLoadConfirm(null); }} style={{ padding: '8px 14px' }}>Discard & {loadConfirm.clip.id === currentClipId ? 'reload' : 'load'}</button>
              <button disabled={!loadConfirm.name.trim()} onClick={() => { saveAndLoad(loadConfirm.name.trim(), loadConfirm.clip); setLoadConfirm(null); }} style={{ padding: '8px 14px' }}>Save & {loadConfirm.clip.id === currentClipId ? 'reload' : 'load'}</button>
            </div>
          </div>
        </div>
      )}
      {projectsOpen && (
        <ProjectsModal current={currentProject} dirty={projectDirty} onClose={() => onProjectsClose?.()}
          onSave={saveProject} onOpen={(r) => openProjectFile(r.data, r)} onNew={newProject}
          onCurrentRenamed={(name) => setCurrentProject((c) => c && { ...c, name })} onCurrentDeleted={() => { setCurrentProject(null); setProjectDirty(false); }}
          toast={setNowPlaying} />
      )}
      {presetsOpen && <PresetsModal presets={presets} onClose={() => setPresetsOpen(false)} onSave={savePreset} onLoad={(p) => { void applyPreset(p); setPresetsOpen(false); }} onDelete={deletePreset} onDuplicate={duplicatePreset} />}
      {animBrowser && engineRef.current && (
        <AnimEditsModal
          engine={engineRef.current}
          items={clipItems}
          currentClipId={currentClipId}
          boneTick={boneTick}
          onOpen={(c) => playClip(c)}
          onClose={() => setAnimBrowser(false)}
          initialQuery={gwJob?.task === 'grip' ? gwJob.clips[0]?.animName.replace(/[^_]+$/, '') : undefined}
          project={animProject}
          renderThumb={(it) => <ClipThumb clip={it} thumbs={thumbs} preview={preview} />}
          bump={() => setBoneTick((t) => t + 1)}
          toast={setNowPlaying}
        />
      )}
      {pairExportOpen && engineRef.current && (
        <PairExportModal engine={engineRef.current} onClose={() => setPairExportOpen(false)} toast={setNowPlaying} />
      )}
      {exportOpen && engineRef.current && (
        <AnimExportModal
          engine={engineRef.current}
          clips={clipItems}
          savedPoses={pose.posePresets}
          currentClip={editState.clip}
          saveAsName={saveAsName}
          setSaveAsName={setSaveAsName}
          savable={!!engineRef.current.hasCurrentEdits()}
          boneTick={boneTick}
          renderThumb={(it) => <ClipThumb clip={it} thumbs={thumbs} preview={preview} />}
          onDownloadX={pose.downloadEditedX}
          onSaveToFolder={() => void pose.saveToFolder()}
          onClose={() => setExportOpen(false)}
          bump={() => setBoneTick((t) => t + 1)}
          toast={setNowPlaying}
        />
      )}
      {worklistOpen && engineRef.current && (
        <WorklistModal
          engine={engineRef.current}
          clipNames={clipNames}
          boneTick={boneTick}
          onClose={() => setWorklistOpen(false)}
          bump={() => setBoneTick((t) => t + 1)}
          toast={setNowPlaying}
        />
      )}
      {pose.posesOpen && <PosesModal poses={pose.posePresets} currentClip={editState.clip} clips={clipItems} preview={preview} onClose={() => pose.setPosesOpen(false)} onSave={(n) => pose.savePose(n)} onLoad={(n) => { const c = savedPoseClips.find((x) => x.savedPose?.name === n); if (c) tryLoadClip(c); }} onDelete={(n) => pose.deletePose(n)} />}
      {/* Held-browser location popout: a small menu anchored to the card's attach badge. Fixed-position
          so it never clips inside the grid; a backdrop catches outside clicks. */}
      {cardLoc && (() => {
        const opts = optsByItem.get(cardLoc.item.name) || [];
        const attachedSlot = bodyEquip.find((b) => b.itemName === cardLoc.item.name)?.slotType || null;
        const menuW = 190, rowH = 38;
        const left = Math.max(6, Math.min(cardLoc.x, window.innerWidth - menuW - 6));
        const top = Math.max(6, Math.min(cardLoc.y, window.innerHeight - (opts.length + 1) * rowH - 40));
        return (
          <div onClick={() => setCardLoc(null)} style={{ position: 'fixed', inset: 0, zIndex: 80 }}>{/* above the mobile drawer (z70) so the popout isn't hidden under it */}
            <div onClick={(ev) => ev.stopPropagation()} style={{ position: 'fixed', left, top, width: menuW, background: '#0e0e13f5', border: '1px solid var(--line)', borderRadius: 8, padding: 6, boxShadow: '0 6px 24px #000a' }}>
              <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', padding: '2px 4px 6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Attach {nameToLabel.get(cardLoc.item.name) ?? cardLoc.item.name}</div>
              <button className="secondary" onClick={() => { if (attachedSlot) void returnToHand(cardLoc.item, attachedSlot); setCardLoc(null); }}
                style={{ width: '100%', textAlign: 'left', padding: '9px 10px', marginBottom: 4, fontSize: 12.5, background: attachedSlot ? 'var(--panel)' : 'var(--accent)', color: attachedSlot ? 'var(--text)' : '#fff' }}>In hands</button>
              {opts.map((o) => (
                <button key={o.slotType} className="secondary" title={o.location} onClick={() => { void placeOnBody(cardLoc.item, o.slotType); setCardLoc(null); }}
                  style={{ width: '100%', textAlign: 'left', padding: '9px 10px', marginBottom: 4, fontSize: 12.5, background: o.slotType === attachedSlot ? 'var(--accent)' : 'var(--panel)', color: o.slotType === attachedSlot ? '#fff' : 'var(--text)' }}>{o.slotName}</button>
              ))}
            </div>
          </div>
        );
      })()}
      <div ref={viewportRef} style={{ flex: 1, minHeight: 0, minWidth: isMobile ? 0 : 320, position: 'relative', background: 'var(--well)', border: proMode ? 'none' : '1px solid var(--line)', borderRadius: proMode ? 0 : 8, overflow: 'hidden' }}>
        {/* studio layer: background sits behind the (transparent) WebGL canvas. With a framing
            aspect it's clipped to the viewfinder rect (outside stays the neutral letterbox); in
            "Fit" mode there's no viewfinder, so it fills the whole view. */}
        <div style={{ position: 'absolute', inset: 0 }}>
          <div style={viewfinder
            ? { position: 'absolute', left: viewfinder.left, top: viewfinder.top, width: viewfinder.width, height: viewfinder.height, outline: '1px solid #ffffff2a', ...bgStyle(bg) }
            : { position: 'absolute', inset: 0, ...bgStyle(bg) }} />
          <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', touchAction: 'none' }} />
        </div>
        {gwJob && gunworks && (
          <GunworksBar job={gwJob} status={gunworks.status} ack={gunworks.ack} clips={gwClips()} busy={gwBusy}
            current={clips.find((c) => c.id === currentClipId)?.rel ?? null}
            onPick={(rel) => { const c = clipByRel(rel); if (c) playClip(c); setGwTick((t) => t + 1); }}
            onSend={sendToGunworks} onEnd={() => gunworks.end()}
            onReset={resetGwStep} onMatch={(rel, blend) => { void matchGwStepStart(rel, blend); }}
            gun={gwJob.task === 'reload' ? (
              <GunSetup setup={gwSetup} openLabel={gwJob.items.find((i) => i.role === 'open')?.held.replace(/^GW_/, '') ?? null}
                fixedProps={gwJob.items.filter((i) => i.role !== 'gun' && i.role !== 'open' && !gwSetup.props.some((p) => p.fullType === i.fullType)).map((i) => ({ fullType: i.fullType, label: i.label, role: i.role }))}
                models={gwModels} onOpen={gwSetOpen} onAddProp={gwAddProp} onPropModel={gwPropModel} onRemoveProp={gwRemoveProp}
                palmOf={gwPalmOf} onPalm={gwSetPalm} onPalmTop={gwPalmTop} palmEdit={gwPalmEdit} onPalmEdit={setGwPalmEdit} />
            ) : undefined}
          onList={gwJob.task === 'grip' ? () => { setTab('animate'); setDrawerOpen(true); setAnimScope('worklist'); } : undefined}
 />
        )}
        {exporting && (
          <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', background: '#000000cc', color: '#fff', padding: '10px 16px', borderRadius: 8, fontSize: 13, zIndex: 5, textAlign: 'center' }}>
            Exporting {exporting.label}… {Math.round(exporting.progress * 100)}%
            {exporting.label === 'video' && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>recording in real time</div>}
          </div>
        )}
        {proMode && onExitProMode && (
          <button className="secondary" title="Show the header again" aria-label="Exit pro mode" onClick={onExitProMode}
            style={{ position: 'absolute', left: 12, top: 48, display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 6, padding: '7px 11px', fontSize: 13, lineHeight: 1 }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /></svg>
            Exit pro
          </button>
        )}
        <div style={{ position: 'absolute', left: isMobile ? 8 : 12, top: isMobile ? 8 : 12, display: 'flex', gap: isMobile ? 6 : 8, alignItems: 'center', flexWrap: isMobile ? 'wrap' : undefined, maxWidth: isMobile ? 'calc(100% - 140px)' : undefined }}>
          {status && !isMobile && <span style={{ color: 'var(--muted)', background: '#00000099', padding: '4px 8px', borderRadius: 6 }}>{status}</span>}
          <span title={nowPlaying || undefined} style={{ color: 'var(--muted)', background: '#00000099', padding: '4px 8px', borderRadius: 6, fontSize: isMobile ? 11.5 : undefined, maxWidth: isMobile ? '100%' : 340, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{nowPlaying || 'pick a clip →'}</span>
          {(() => { void boneTick; return !editState.active && pose.dirty && engineRef.current?.hasCurrentEdits(); })() && (
            <span title="Save from the pose editor" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#ffd23f', background: '#00000099', padding: '4px 8px', borderRadius: 6, fontSize: isMobile ? 11 : 12, whiteSpace: 'nowrap', flexShrink: 0 }}>
              <span style={{ width: 7, height: 7, borderRadius: 999, background: '#ffd23f', flexShrink: 0 }} />Unsaved edits
            </span>
          )}
          {animProject.restorable && !restoreDismissed && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#ffd23f', background: '#00000099', padding: '4px 6px 4px 8px', borderRadius: 6, fontSize: isMobile ? 11 : 12, whiteSpace: 'nowrap', flexShrink: 0 }}>
              <span role="button" onClick={() => animProject.restore()} title="Load last session's edits" style={{ cursor: 'pointer' }}>
                ↻ Restore {animProject.restorable.clips}{isMobile ? '' : ` edited animation${animProject.restorable.clips === 1 ? '' : 's'}`}
              </span>
              <span role="button" onClick={() => setRestoreDismissed(true)} title="Not now" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 2px' }}>✕</span>
            </span>
          )}
          {idleClip && <button data-tour="idle" className="secondary" title="Reset to idle" onClick={() => { const e = engineRef.current; if (e?.hasCurrentEdits() && pose.dirty) setResetConfirm({ name: pose.savedName || (editState.clip || 'anim') + '_Edited' }); else resetToIdle(); }} style={{ padding: isMobile ? '9px 14px' : '4px 10px', fontSize: isMobile ? 14 : 12, lineHeight: 1, flexShrink: 0 }}>↺ Idle</button>}
        </div>
        <div ref={toolbarRef} style={{ position: 'absolute', right: isMobile ? 8 : 12, top: isMobile ? 8 : 12, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', gap: isMobile ? 6 : 8, alignItems: 'flex-start', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {isMobile && (
              <button className="secondary" title="Panels" aria-label="Panels" aria-pressed={sheetShown}
                onClick={() => { if (sheetShown) { for (const t of sheetTabs) openPanel(t.id, false); return; } openPanel(sheetTabs.some((t) => t.id === lastSheetTab.current) ? lastSheetTab.current : sheetTabs[0].id); panelLayout.setSheetOpen(true); }}
                style={{ width: 36, height: 36, padding: 0, display: 'grid', placeItems: 'center', borderRadius: 6, border: '1px solid var(--line)', background: sheetShown ? 'var(--accent)' : 'var(--panel)', color: sheetShown ? '#fff' : 'var(--text)' }}>
                <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx={16} cy={7} r={2} /><circle cx={10} cy={17} r={2} /></svg>
              </button>
            )}
            {!isMobile && (<>
            <button className="secondary" title="Equipped items" aria-label="Equipped items" onClick={() => openPanel('equip', !equipOpen)}
              style={{ position: 'relative', borderRadius: 6, padding: isMobile ? 0 : '7px 12px', width: isMobile ? 36 : undefined, height: isMobile ? 36 : undefined, display: isMobile ? 'grid' : undefined, placeItems: isMobile ? 'center' : undefined, fontSize: 13, lineHeight: 1, border: '1px solid var(--line)', background: equipOpen ? 'var(--accent)' : 'var(--panel)', color: equipOpen ? '#fff' : 'var(--text)' }}>
              {isMobile ? (<><ShirtIcon />{(equipList.length + bodyEquip.length) > 0 && <span style={{ position: 'absolute', top: -6, right: -6, minWidth: 16, height: 16, padding: '0 4px', borderRadius: 999, background: 'var(--accent)', color: '#fff', fontSize: 10.5, fontWeight: 700, display: 'grid', placeItems: 'center', border: '1.5px solid #0e0e13' }}>{equipList.length + bodyEquip.length}</span>}</>) : `Equipped${(equipList.length + bodyEquip.length) ? ` (${equipList.length + bodyEquip.length})` : ''}`}
            </button>
            <button data-tour="scenebtn" className="secondary" title="Scene, lighting & floor" aria-label="Scene, lighting and floor" onClick={() => openPanel('scene', !sceneOpen)}
              style={{ borderRadius: 6, padding: isMobile ? 0 : '7px 12px', width: isMobile ? 36 : undefined, height: isMobile ? 36 : undefined, display: isMobile ? 'grid' : undefined, placeItems: isMobile ? 'center' : undefined, fontSize: 13, lineHeight: 1, border: '1px solid var(--line)', background: sceneOpen ? 'var(--accent)' : 'var(--panel)', color: sceneOpen ? '#fff' : 'var(--text)' }}>
              {isMobile ? <SunIcon /> : 'Scene'}
            </button>
            </>)}
            {!isMobile && (
              <button className="secondary" title="Camera settings" aria-label="Camera settings"
                onClick={() => openPanel('camera', !camOpen)}
                style={{ borderRadius: 6, padding: '7px 12px', fontSize: 13, lineHeight: 1, border: '1px solid var(--line)', background: camOpen ? 'var(--accent)' : 'var(--panel)', color: camOpen ? '#fff' : 'var(--text)' }}>Camera</button>
            )}
            {!isMobile && (
              <button title="Pose editor" aria-label="Pose editor" onClick={() => { const e = engineRef.current; if (!e) return; if (editState.active && editOpen) { e.exitEditMode(); return; } if (editState.active) { openPanel('pose'); return; } setTab('animate'); setDrawerOpen(true); if (editState.editable) { e.enterEditMode(); openPanel('pose'); } }}
                style={{ position: 'relative', borderRadius: 6, padding: '7px 12px', fontSize: 13, lineHeight: 1, border: `1px solid ${editState.active && editOpen ? 'var(--accent)' : 'var(--line)'}`, background: editState.active && editOpen ? 'var(--accent)' : 'var(--panel)', color: editState.active && editOpen ? '#fff' : 'var(--text)' }}>
                Pose{editState.active && !editOpen && <span title="Still editing" style={{ position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: 999, background: 'var(--accent)', border: '1.5px solid var(--well)' }} />}
              </button>
            )}
            {!isMobile && (
              <button title={physicsOn && !physPanelOpen ? 'Physics (shown on the body)' : 'Centre of mass, spin and supports'} aria-label="Physics" aria-pressed={physPanelOpen}
                onClick={() => { if (physPanelOpen) { openPanel('physics', false); return; } openPanel('physics'); if (!physicsOn) { setPhysicsOn(true); engineRef.current?.setPhysicsView(true); } }}
                style={{ position: 'relative', borderRadius: 6, padding: '7px 12px', fontSize: 13, lineHeight: 1, border: `1px solid ${physPanelOpen ? 'var(--accent)' : 'var(--line)'}`, background: physPanelOpen ? 'var(--accent)' : 'var(--panel)', color: physPanelOpen ? '#fff' : 'var(--text)' }}>
                Physics{physicsOn && !physPanelOpen && <span style={{ position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: 999, background: 'var(--ok)', border: '1.5px solid var(--well)' }} />}
              </button>
            )}
            {!isMobile && (
              <button title="Survivors in the scene" aria-label="Model panel"
                onClick={() => openPanel('model', !modelOpen)}
                style={{ borderRadius: 6, padding: '7px 12px', fontSize: 13, lineHeight: 1, border: '1px solid var(--line)', background: modelOpen ? 'var(--accent)' : 'var(--panel)', color: modelOpen ? '#fff' : 'var(--text)' }}>
                {actors.length > 1 ? `Models (${actors.length})` : 'Model'}
              </button>
            )}
            {selectedProp && !isMobile && (
              <button title="Selected prop controls" aria-label="Selected prop controls" onClick={() => openPanel('prop', !inspectorOpen)}
                style={{ borderRadius: 6, padding: isMobile ? 0 : '7px 12px', width: isMobile ? 36 : undefined, height: isMobile ? 36 : undefined, display: isMobile ? 'grid' : undefined, placeItems: isMobile ? 'center' : undefined, fontSize: 13, lineHeight: 1, border: '1px solid var(--line)', background: inspectorOpen ? 'var(--accent)' : 'var(--panel)', color: inspectorOpen ? '#fff' : 'var(--text)' }}>
                {isMobile ? <BoxIcon /> : (selectedProp.count > 1 ? `Props (${selectedProp.count})` : 'Prop')}
              </button>
            )}
            <div data-tour="camera" style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden', height: isMobile ? 36 : undefined }}>
              <button className="secondary" title={camMode === 'orbit' ? 'Recenter view' : 'Free orbit'} onClick={recenterView}
                style={{ borderRadius: 0, padding: isMobile ? 0 : '5px 11px', width: isMobile ? 36 : undefined, height: isMobile ? '100%' : undefined, display: isMobile ? 'grid' : undefined, placeItems: isMobile ? 'center' : undefined, fontSize: isMobile ? 20 : 24, lineHeight: 1, ...(isMobile ? { border: 'none' } : null), background: camMode === 'orbit' ? 'var(--accent)' : 'var(--panel)', color: camMode === 'orbit' ? '#fff' : 'var(--text)' }}>⟳</button>
              <button className="secondary" title={camMode === 'iso' && isMobile ? (isoMenuOpen ? 'Hide compass' : 'Show compass') : 'PZ iso'}
                onClick={() => { if (camMode !== 'iso') { applyCam('iso'); } else if (isMobile) { setIsoMenuOpen((v) => !v); } else { applyCam('iso'); } }}
                style={{ borderRadius: 0, padding: isMobile ? 0 : '5px 11px', width: isMobile ? 36 : undefined, height: isMobile ? '100%' : undefined, display: isMobile ? 'grid' : undefined, placeItems: isMobile ? 'center' : undefined, fontSize: isMobile ? 20 : 24, lineHeight: 1, ...(isMobile ? { border: 'none', borderLeft: '1px solid var(--line)' } : null), background: camMode === 'iso' ? 'var(--accent)' : 'var(--panel)', color: camMode === 'iso' ? '#fff' : 'var(--text)' }}>◈</button>
            </div>
          </div>
          {/* Mobile: a chevron handle under the iso button, mirroring that tapping the ◈ button
              collapses/expands the compass. Tapping the chevron itself toggles it too. */}
          {isMobile && camMode === 'iso' && (
            <button className="secondary" onClick={() => setIsoMenuOpen((v) => !v)}
              aria-label={isoMenuOpen ? 'Collapse facing compass' : 'Expand facing compass'} title={isoMenuOpen ? 'Collapse facing compass' : 'Expand facing compass'}
              style={{ width: 36, height: 20, padding: 0, display: 'grid', placeItems: 'center', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--muted)' }}>
              <ChevronIcon dir={isoMenuOpen ? 'up' : 'down'} size={14} />
            </button>
          )}
          {/* Facing compass: only meaningful under the fixed PZ iso camera, so it appears
              beneath the iso button and hides in free orbit (or when collapsed on mobile). */}
          {camMode === 'iso' && (!isMobile || isoMenuOpen) && (
            <div title="Facing" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 34px)', gap: 3, background: '#0e0e13cc', border: '1px solid var(--line)', borderRadius: 8, padding: 5, position: 'relative', zIndex: 30 }}>
              {FACING_GRID.map((cell, i) => cell === null ? <span key={i} /> : (
                <button key={i} className="secondary" onClick={() => { setFacing(cell[1]); engineRef.current?.setFacing(cell[1]); }}
                  style={{ padding: '6px 0', fontSize: 11, lineHeight: 1, background: facing === cell[1] ? 'var(--accent)' : 'var(--panel)', color: facing === cell[1] ? '#fff' : 'var(--text)' }}>{cell[0]}</button>
              ))}
            </div>
          )}
        </div>
        <PanelLayoutContext.Provider value={{ ...panelLayout, tabs: sheetTabs, show: (id) => openPanel(id)}}>
        {modelOpen && (
          <ModelPanel engine={engineRef.current} actors={actors} activeId={activeId} selActors={sceneSel.actors} selProps={sceneSel.props}
            boneTick={boneTick} presetNames={Object.keys(presets)}
            onAdd={(kind, name) => { void addSurvivor(kind, name); }} bump={() => setBoneTick((t) => t + 1)} onClose={() => setModelOpen(false)}
            onExportPair={() => setPairExportOpen(true)}
            animals={{
              list: animals,
              thumb: (def) => animalThumb(def, defaultCoat(def), null),
              onAdd: (key) => { void addAnimal(key); },
              coatsOf: (id) => { const k = actors.find((x) => x.id === id)?.animal?.key; const def = k ? animalByKey.get(k) : null; return def ? coatsOfDef(def) : []; },
              onCoat: (id, t) => { void setAnimalCoat(id, t); },
              clipsOf: (id) => { const k = actors.find((x) => x.id === id)?.animal?.key; return (k ? animalByKey.get(k)?.clips : null) ?? []; },
              onClip: (id, c) => { void playAnimalClip(id, c); },
            }} />
        )}
        {equipOpen && (
          <Panel id="equip" tour="equipmenu" title="Equipped" sub={String(equipList.length + bodyEquip.length)} width={280} onClose={() => setEquipOpen(false)}>
            {!equipList.length && !bodyEquip.length && <div style={{ color: 'var(--muted)', fontSize: 12, padding: '8px 4px' }}>Nothing equipped.</div>}
            {equipList.map((e) => {
              const slots = e.type === 'held' ? heldSlots.get(e.name) : undefined;
              const locs = e.type === 'held' ? optsByItem.get(e.name) : undefined;
              const open = attachOpen === e.name;
              const chip = (active: boolean): React.CSSProperties => ({ padding: isMobile ? '9px 13px' : '2px 8px', fontSize: isMobile ? 13 : 11, maxWidth: isMobile ? 190 : 118, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', background: active ? 'var(--accent)' : 'var(--panel)', color: active ? '#fff' : 'var(--text)' });
              const actBtn: React.CSSProperties = isMobile ? { padding: '8px 11px', fontSize: 13, lineHeight: 1, borderRadius: 6, flexShrink: 0 } : { padding: '2px 8px', fontSize: 11, flexShrink: 0 };
              const iconBtn: React.CSSProperties = { ...actBtn, display: 'grid', placeItems: 'center', width: isMobile ? 36 : 28, height: isMobile ? 34 : 24, padding: 0 };
              const secLabel: React.CSSProperties = { fontSize: isMobile ? 11 : 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: isMobile ? 7 : 3 };
              const chipRow: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: isMobile ? 8 : 4 };
              return (
                <div key={e.type + ':' + e.name} style={isMobile ? { borderBottom: '1px solid var(--line)', paddingBottom: 5, marginBottom: 5 } : undefined}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 7 : 6, padding: isMobile ? '6px 2px' : '4px 2px' }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: isMobile ? 13 : 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', opacity: e.hidden ? 0.45 : 1 }} title={e.name}>{nameToLabel.get(e.name) ?? e.name}</span>
                    <span style={{ fontSize: 9, color: 'var(--muted)', border: '1px solid var(--line)', borderRadius: 3, padding: '0 3px', flexShrink: 0 }}>{e.type === 'held' ? 'held' : 'worn'}</span>
                    {e.type === 'held' && (
                      <button className="secondary" title="Placement and attachments" aria-label="Options" onClick={() => setAttachOpen(open ? null : e.name)}
                        style={{ ...iconBtn, background: open ? 'var(--accent)' : 'var(--panel)', color: open ? '#fff' : 'var(--text)' }}><GearIcon size={isMobile ? 16 : 14} /></button>
                    )}
                    {e.type === 'clothing' && tintableClothing.has(e.name) && (() => {
                      void equipTick;
                      const cur = engineRef.current?.clothingTint(e.name);
                      return (
                        <span title="Tint" style={{ ...iconBtn, position: 'relative', overflow: 'hidden', borderRadius: 6, border: '1px solid var(--line)' }}>
                          <input type="color" value={cur ? rgb01Hex(cur) : '#ffffff'} onChange={(ev) => setClothTint(e.name, hexRgb(ev.target.value))}
                            style={{ position: 'absolute', top: -8, left: -8, width: 'calc(100% + 16px)', height: 'calc(100% + 16px)', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }} />
                        </span>
                      );
                    })()}
                    <button className="secondary" title={e.hidden ? 'Show' : 'Hide'} aria-label={e.hidden ? 'show' : 'hide'} onClick={() => toggleHide(e.name, !e.hidden)}
                      style={{ ...iconBtn, color: e.hidden ? 'var(--muted)' : 'var(--text)' }}>{e.hidden ? <EyeOffIcon size={isMobile ? 16 : 14} /> : <EyeIcon size={isMobile ? 16 : 14} />}</button>
                    <button className="secondary" title="Unequip" aria-label="remove" onClick={() => removeEquip(e.name, e.type)} style={{ ...iconBtn, fontSize: isMobile ? 14 : 12, color: '#ff6b6b' }}>✕</button>
                  </div>
                  {open && e.type === 'held' && (
                    <div style={{ padding: isMobile ? '2px 2px 12px 10px' : '2px 2px 8px 8px', margin: '0 0 4px 4px', borderLeft: '2px solid var(--accent)' }}>
                      <div style={{ marginTop: isMobile ? 4 : 2 }}>
                        <div style={secLabel}>Hand</div>
                        <div style={chipRow}>
                          <button className="secondary" onClick={() => setHeldHand(e.name, 'right')} style={chip(e.hand !== 'left')}>Right</button>
                          <button className="secondary" onClick={() => setHeldHand(e.name, 'left')} style={chip(e.hand === 'left')}>Left</button>
                        </div>
                      </div>
                      {locs && locs.length > 0 && (
                        <div style={{ marginTop: isMobile ? 11 : 6 }}>
                          <div style={secLabel}>Body location</div>
                          <div style={chipRow}>
                            <button className="secondary" onClick={() => setAttachOpen(null)} style={chip(true)}>In hands</button>
                            {locs.map((o) => (
                              <button key={o.slotType} className="secondary" title={o.location} onClick={() => { const item = heldByName.get(e.name); if (item) void placeOnBody(item, o.slotType); setAttachOpen(null); }} style={chip(false)}>{o.slotName}</button>
                            ))}
                          </div>
                        </div>
                      )}
                      {slots && slots.map((s) => {
                        void equipTick;
                        const cur = engineRef.current?.heldAttachment(e.name, s.slot) ?? null;
                        return (
                          <div key={s.slot} style={{ marginTop: isMobile ? 11 : 6 }}>
                            <div style={secLabel}>{s.slot}</div>
                            <div style={chipRow}>
                              <button className="secondary" onClick={() => setAttachment(e.name, s.slot, null)} style={chip(cur === null)}>None</button>
                              {s.options.map((o) => (
                                <button key={o.partName} className="secondary" title={o.partName} onClick={() => setAttachment(e.name, s.slot, o)} style={chip(cur === o.partName)}>{o.partName}</button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {bodyEquip.map((b) => {
              const it = heldByName.get(b.itemName);
              const slotName = (SLOTS as Record<string, { name: string }>)[b.slotType]?.name || b.slotType;
              const open = attachOpen === 'body:' + b.slotType;
              const chip = (active: boolean): React.CSSProperties => ({ padding: isMobile ? '9px 13px' : '2px 8px', fontSize: isMobile ? 13 : 11, maxWidth: isMobile ? 190 : 118, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', background: active ? 'var(--accent)' : 'var(--panel)', color: active ? '#fff' : 'var(--text)' });
              const actBtn: React.CSSProperties = isMobile ? { padding: '8px 11px', fontSize: 13, lineHeight: 1, borderRadius: 6, flexShrink: 0 } : { padding: '2px 8px', fontSize: 11, flexShrink: 0 };
              const iconBtn: React.CSSProperties = { ...actBtn, display: 'grid', placeItems: 'center', width: isMobile ? 36 : 28, height: isMobile ? 34 : 24, padding: 0 };
              const secLabel: React.CSSProperties = { fontSize: isMobile ? 11 : 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: isMobile ? 7 : 3 };
              const chipRow: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: isMobile ? 8 : 4 };
              return (
                <div key={'body:' + b.slotType} style={isMobile ? { borderBottom: '1px solid var(--line)', paddingBottom: 5, marginBottom: 5 } : undefined}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 7 : 6, padding: isMobile ? '6px 2px' : '4px 2px' }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: isMobile ? 13 : 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={b.itemName}>{nameToLabel.get(b.itemName) ?? b.itemName}</span>
                    <span title={slotName} style={{ fontSize: 9, color: 'var(--muted)', border: '1px solid var(--line)', borderRadius: 3, padding: '0 3px', flexShrink: 0, maxWidth: 96, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{slotName}</span>
                    {it && optsByItem.has(b.itemName) && (
                      <button className="secondary" title="Move to hand or body" aria-label="Placement" onClick={() => setAttachOpen(open ? null : 'body:' + b.slotType)}
                        style={{ ...iconBtn, background: open ? 'var(--accent)' : 'var(--panel)', color: open ? '#fff' : 'var(--text)' }}><GearIcon size={isMobile ? 16 : 14} /></button>
                    )}
                    <button className="secondary" title="Detach" aria-label="remove" onClick={() => detachBody(b.slotType)} style={{ ...iconBtn, fontSize: isMobile ? 14 : 12, color: '#ff6b6b' }}>✕</button>
                  </div>
                  {open && it && (
                    <div style={{ padding: isMobile ? '2px 2px 12px 10px' : '2px 2px 8px 8px', margin: '0 0 4px 4px', borderLeft: '2px solid var(--accent)' }}>
                      <div style={{ marginTop: isMobile ? 4 : 2 }}>
                        <div style={secLabel}>Placement</div>
                        <div style={chipRow}>
                          <button className="secondary" onClick={() => { void returnToHand(it, b.slotType); setAttachOpen(null); }} style={chip(false)}>In hands</button>
                          {(optsByItem.get(b.itemName) || []).map((o) => (
                            <button key={o.slotType} className="secondary" title={o.location} onClick={() => { void placeOnBody(it, o.slotType); setAttachOpen(null); }} style={chip(o.slotType === b.slotType)}>{o.slotName}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </Panel>
        )}
        {sceneOpen && (
          <Panel id="scene" tour="scenemenu" title="Scene" sub="lighting and floor" width={290} onClose={() => setSceneOpen(false)}>
            <SceneControls floorSel={floorSel} onPreset={pickPreset} onClear={clearFloor}
              scene={{ light, setL, grid, setGrid: (v) => { setGrid(v); engineRef.current?.setGridVisible(v); }, shadow, setShadow: (v) => { setShadow(v); engineRef.current?.setShadowVisible(v); }, names, setNames: (v) => { setNames(v); engineRef.current?.setNameLabels(v); }, onReset: resetScene }} />
          </Panel>
        )}
        {camOpen && !isMobile && !groupOpen && (
          <Panel id="camera" title="Camera" width={340} onClose={() => setCamOpen(false)}>
            <CameraPanel cam={camCtl} picking={focusPicking} />
          </Panel>
        )}
        {/* Selected-prop inspector: same panel style as Scene/Equipped, anchored under the Prop button. */}
        {selectedProp && inspectorOpen && !isMobile && (() => {
          const sp = selectedProp;
          const multi = sp.count > 1; // several props selected: shared actions only (texture/attachments are single-prop)
          const secLabel: React.CSSProperties = { fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 };
          const btn = (accent = false, danger = false): React.CSSProperties => ({ padding: '4px 9px', fontSize: 11, borderRadius: 6, cursor: 'pointer', border: `1px solid ${danger ? '#c0392b' : accent ? 'var(--accent)' : 'var(--line)'}`, background: accent ? 'var(--accent)' : 'var(--panel)', color: danger ? '#e74c3c' : accent ? '#fff' : 'var(--text)' });
          const chip = (active: boolean): React.CSSProperties => ({ padding: '2px 8px', fontSize: 11, borderRadius: 6, cursor: 'pointer', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', border: '1px solid var(--line)', background: active ? 'var(--accent)' : 'var(--panel)', color: active ? '#fff' : 'var(--text)' });
          const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11, color: 'var(--muted)' };
          const slots = heldSlots.get(sp.name);
          const cur = (slot: string) => sp.attachments.find((a) => a.slot === slot)?.partName ?? null;
          const veh = sp.vehicle ? vehicleByKey.get(sp.vehicle.key) ?? null : null;
          return (
            <Panel id="prop" title={multi ? 'Props' : 'Prop'} sub={multi ? `${sp.count} selected` : veh ? vehicleLabel(veh) : sp.name} width={290} onClose={() => setInspectorOpen(false)}>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {!multi && <button className="secondary" onClick={() => toggleGizmo(!showGizmo)} title="Show drag handles (or use G, R, S)" style={btn(showGizmo)}>gizmos</button>}
                <button className="secondary" onClick={() => engineRef.current?.duplicateSelectedProp()} title={multi ? 'Duplicate all selected (Ctrl+D)' : 'Duplicate (Ctrl+D)'} style={btn()}>duplicate</button>
                <button className="secondary" onClick={() => engineRef.current?.resetSelectedProp()} title="Reset rotation and scale" style={btn()}>reset</button>
                <button className="secondary" onClick={() => engineRef.current?.deleteSelectedProp()} title={multi ? 'Delete all selected (Del)' : 'Delete (Del)'} style={btn(false, true)}>delete</button>
                <button className="secondary" onClick={() => engineRef.current?.selectProp(null)} title="Deselect" style={btn()}>deselect</button>
              </div>
              {multi && <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 6 }}>{isMobile ? 'Edits apply to all selected.' : 'G, R and S act on all selected.'}</div>}
              {showGizmo && !multi && (
                <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
                  {(['translate', 'rotate', 'scale'] as const).map((m) => (
                    <button key={m} className="secondary" onClick={() => applyGizmoMode(m)} style={btn(gizmoMode === m)}>{m === 'translate' ? 'move' : m}</button>
                  ))}
                </div>
              )}
              <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
                <div style={secLabel}>Sticky</div>
                <div style={row}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 3 }} title="Stick to what it's dropped on"><input type="checkbox" checked={sp.sticky} onChange={(e) => setPropSticky(e.target.checked)} />sticky</label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 3, opacity: sp.sticky ? 1 : 0.4 }} title="Turn to match the surface"><input type="checkbox" checked={sp.align} disabled={!sp.sticky} onChange={(e) => setPropAlign(e.target.checked)} />align</label>
                  {multi
                    ? <button className="secondary" onClick={detachProp} title="Props stay where they are" style={btn()}>detach all</button>
                    : sp.attached
                    ? <button className="secondary" onClick={detachProp} title="Prop stays where it is" style={btn()}>detach</button>
                    : <span style={{ opacity: 0.6 }}>{sp.sticky ? 'drag onto a target' : 'grounded'}</span>}
                </div>
                {!multi && sp.attached && (
                  <div style={{ marginTop: 6, fontSize: 11, color: 'var(--accent)', wordBreak: 'break-all', lineHeight: 1.35 }}>on {sp.attached}</div>
                )}
              </div>
              {!multi && sp.vehicle && veh && (
                <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
                  <div style={secLabel}>Paint</div>
                  <VehiclePaint paint={sp.vehicle.paint} onPaint={paintVehicle} onRandom={() => paintVehicle(randomVehiclePaint({ ...veh, forced: null }) as number[], true)} />
                  {veh.skins.length > 1 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 8 }}>
                      {veh.skins.map((s, i) => (<button key={s + i} className="secondary" title={s} onClick={() => { void skinVehicle(veh, i); }} style={chip(sp.vehicle!.skin === i)}>{s.split('/').pop()}</button>))}
                    </div>
                  )}
                </div>
              )}
              {!multi && !sp.vehicle && (
              <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
                <div style={secLabel}>Texture</div>
                <div style={row}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 3 }}><input type="checkbox" checked={sp.texXf.flipU} onChange={(e) => applyPropTexXf({ ...sp.texXf, flipU: e.target.checked })} />flip U</label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 3 }}><input type="checkbox" checked={sp.texXf.flipV} onChange={(e) => applyPropTexXf({ ...sp.texXf, flipV: e.target.checked })} />flip V</label>
                  <button className="secondary" onClick={() => applyPropTexXf({ ...sp.texXf, rot: (sp.texXf.rot + 90) % 360 })} title="Rotate texture 90 degrees" style={btn()}>rot {sp.texXf.rot}</button>
                </div>
              </div>
              )}
              {!multi && slots?.length ? (
                <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
                  <div style={secLabel}>Attachments</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {slots.map((s) => (
                      <div key={s.slot} style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', fontSize: 11 }}>
                        <span style={{ minWidth: 50, color: 'var(--text)' }}>{s.slot}</span>
                        <button className="secondary" onClick={() => setPropAttach(s.slot, null)} style={chip(cur(s.slot) === null)}>None</button>
                        {s.options.map((o) => (<button key={o.partName} className="secondary" title={o.partName} onClick={() => setPropAttach(s.slot, o)} style={chip(cur(s.slot) === o.partName)}>{o.partName}</button>))}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </Panel>
          );
        })()}
        {marqueeRect && marqueeRect.w > 1 && marqueeRect.h > 1 && (
          <div style={{ position: 'absolute', left: marqueeRect.x, top: marqueeRect.y, width: marqueeRect.w, height: marqueeRect.h, border: '1px solid var(--accent)', background: '#5b8cff22', pointerEvents: 'none', zIndex: 6 }} />
        )}
        {twistInfo && (() => {
          const col: Record<string, string> = { view: '#ffffff', x: '#ff5b5b', y: '#5bff8c', z: '#5b8cff' }; // Screen is white so it never collides with the blue Z axis
          const c = col[twistInfo.axis];
          const R = 26, min = 0.16;
          const ang = Math.atan2(twistInfo.dir.y, twistInfo.dir.x) * 180 / Math.PI; // orient the ring's edge-on axis along the projected axle
          const rx = R * Math.max(twistInfo.tilt, min); // squash toward an edge-on ellipse as the axle lies in the screen plane
          const axleLen = R * 1.5 * (1 - twistInfo.tilt); // the axle only sticks out when it is not pointing at the camera
          return (
            <svg width={80} height={80} viewBox="-40 -40 80 80" style={{ position: 'absolute', left: twistInfo.x - 40, top: twistInfo.y - 40, pointerEvents: 'none', zIndex: 7, overflow: 'visible' }}>
              <g transform={`rotate(${ang})`}>
                {axleLen > 3 && <line x1={-axleLen} y1={0} x2={axleLen} y2={0} stroke={c} strokeWidth={2} strokeLinecap="round" opacity={0.85} />}
                <ellipse cx={0} cy={0} rx={rx} ry={R} fill="none" stroke={c} strokeWidth={2.5} opacity={0.95} />
              </g>
              <circle cx={0} cy={0} r={2.5} fill={c} />
            </svg>
          );
        })()}
        {editState.active && editOpen && (
          <PoseEditorPanel
            pose={pose}
            engine={engineRef.current}
            editState={editState}
            selectedBones={selectedBones}

            boneTick={boneTick}
            onBrowseAnims={() => setAnimBrowser(true)}
            onExport={() => setExportOpen(true)}
            idleName={idleClip?.name ?? null}
            onNewAnimation={(from, frames, name) => { void newAnimation(from, frames, name); }}
            bump={() => setBoneTick((t) => t + 1)}
          />
        )}
        {physPanelOpen && engineRef.current && (
          <PhysicsPanel eng={engineRef.current} editing={editState.active} bump={() => setBoneTick((t) => t + 1)} onClose={() => openPanel('physics', false)} />
        )}
        </PanelLayoutContext.Provider>
        <div ref={bottomBarRef} style={{ position: 'absolute', left: 12, bottom: 12, right: 12, background: '#0e0e13f2', border: '1px solid rgba(255,255,255,.08)', borderRadius: 10, overflow: 'hidden', boxShadow: '0 12px 34px -14px rgba(0,0,0,.7)' }}>
          {(editState.active || timelineOpen) && (() => {
            void boneTick; const eng = engineRef.current; if (!eng) return null;
            return (
              <Dopesheet
                engine={eng}
                physics={physicsOn ? physics : null}
                events={gwJob && gwCurrent && gwMarkers.length ? {
                  label: 'Events',
                  items: gwCurrentEvents.map((e) => ({ label: eventLabel(e, gwMarkers, gwItems), title: `${eventLabel(e, gwMarkers, gwItems)} at ${Math.round(e.timePc * 100)}% of the clip`, timePc: e.timePc })),
                  palette: gwMarkers.map((m) => ({ group: m.group, label: m.label })),
                  onAdd: (i, t) => { const m = gwMarkers[i]; const tp = Math.round(t * 10000) / 10000; setGwEvents((all) => { const cur = all[gwCurrent.animName] ?? gwCurrent.events; const same = cur.findIndex((e) => e.event === m.event && Math.abs(e.timePc - tp) < 1e-3); const next = { event: m.event, timePc: tp, value: m.value }; return { ...all, [gwCurrent.animName]: same >= 0 ? cur.map((e, j) => (j === same ? next : e)) : [...cur, next] }; }); },
                  onMove: (i, t) => setGwEvents((all) => ({ ...all, [gwCurrent.animName]: (all[gwCurrent.animName] ?? gwCurrent.events).map((e, j) => (j === i ? { ...e, timePc: t } : e)) })),
                  onRemove: (i) => setGwEvents((all) => ({ ...all, [gwCurrent.animName]: (all[gwCurrent.animName] ?? gwCurrent.events).filter((_, j) => j !== i) })),
                } : null}
                boneTick={boneTick}
                bump={() => setBoneTick((t) => t + 1)}
                keySel={keySel}
                setKeySel={setKeySel}
                scrubbingRef={scrubbingRef}
                playheadRef={playheadRef}
                trackGeomRef={trackGeomRef}
                onToast={setNowPlaying}
                isMobile={isMobile}
                playing={playing} onTogglePlay={togglePlay} onReplay={() => { engineRef.current?.replay(); setPlaying(true); }}
                loop={loop} onToggleLoop={() => { const n = !loop; setLoop(n); engineRef.current?.setLoop(n); }}
                speed={speed} onSpeed={(s) => { setSpeed(s); engineRef.current?.setSpeed(s); }}
                onClose={editState.active ? undefined : () => setTimelineOpen(false)}
              />
            );
          })()}
          {seqOpen && !editState.active && !timelineOpen && engineRef.current && (
            <SequencePanel engine={engineRef.current} entries={seqEntries} setEntries={setSeqEntries} catalog={crowdPoseItems} currentId={currentClipId}
              builtSig={seqBuilt} building={seqBuilding} onPlay={() => { void playSequence(); }} onClose={() => setSeqOpen(false)} isMobile={isMobile} />
          )}
          {!editState.active && !timelineOpen && ( // the dopesheet toolbar carries the transport while it is open; this standalone bar is for plain playback
          <div style={{ display: 'flex', gap: isMobile ? 6 : 8, alignItems: 'center', padding: isMobile ? '6px 8px' : '6px 10px' }}>
          <button className="secondary" onClick={togglePlay} style={{ padding: isMobile ? '4px 10px' : '4px 12px', flexShrink: 0 }}>{playing ? '❚❚' : '▶'}</button>
          <button className="secondary" title="Replay" aria-label="Replay from start" onClick={() => { engineRef.current?.replay(); setPlaying(true); }}
            style={{ padding: 0, width: isMobile ? 32 : 30, height: isMobile ? 30 : 28, display: 'grid', placeItems: 'center', flexShrink: 0 }}><RestartIcon size={isMobile ? 16 : 15} /></button>
          <button className="secondary" title="Play clips in a row" aria-label="Sequence" onClick={() => setSeqOpen((v) => !v)}
            style={{ padding: 0, width: isMobile ? 32 : 30, height: isMobile ? 30 : 28, display: 'grid', placeItems: 'center', flexShrink: 0, background: seqOpen ? 'var(--accent)' : undefined, color: seqOpen ? '#fff' : undefined }}>
            <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><rect x="1.5" y="5" width="4.2" height="6" rx="1" /><rect x="10.3" y="5" width="4.2" height="6" rx="1" /><path d="M6.4 8h3.2M8.4 6.6 9.8 8l-1.4 1.4" /></svg>
          </button>
          <button className="secondary" title="Scene timeline" aria-label="Scene timeline" onClick={() => { setTimelineOpen(true); setSeqOpen(false); }}
            style={{ padding: 0, width: isMobile ? 32 : 30, height: isMobile ? 30 : 28, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
            <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round"><path d="M2 5h12M2 8.5h12M2 12h12" /><rect x="4" y="3.2" width="3.6" height="3.6" rx="0.6" fill="currentColor" stroke="none" /><rect x="8" y="10.2" width="3.6" height="3.6" rx="0.6" fill="currentColor" stroke="none" /></svg>
          </button>
          {editState.active && !isMobile
            ? <span style={{ flex: 1 }} /> // in edit mode the dopesheet strip above is the scrubber
            : <input ref={scrubRef} type="range" min={0} max={1000} defaultValue={0}
                onMouseDown={() => { scrubbingRef.current = true; }} onMouseUp={() => { scrubbingRef.current = false; }}
                onInput={(e) => engineRef.current?.seek(Number((e.target as HTMLInputElement).value) / 1000)}
                style={{ flex: 1, minWidth: 0, accentColor: '#5b8cff' }} />}
          <button className="secondary" onClick={() => { const n = !loop; setLoop(n); engineRef.current?.setLoop(n); }}
            style={{ padding: isMobile ? '4px 9px' : '4px 10px', flexShrink: 0, background: loop ? 'var(--accent)' : 'var(--panel)', color: loop ? '#fff' : 'var(--text)' }}>loop</button>
          {editState.editable && isMobile && (
            <button className="secondary" title={editState.active ? 'Stop editing' : 'Edit pose'} onClick={() => { const e = engineRef.current; if (!e) return; if (editState.active) e.exitEditMode(); else e.enterEditMode(); }}
              style={{ padding: '4px 9px', flexShrink: 0, background: editState.active ? 'var(--accent)' : 'var(--panel)', color: editState.active ? '#fff' : 'var(--text)' }}>edit</button>
          )}
          <select value={speed} onChange={(e) => { const s = Number(e.target.value); setSpeed(s); engineRef.current?.setSpeed(s); }}
            style={{ background: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '4px 6px', flexShrink: 0 }}>
            {[0.25, 0.5, 1, 2].map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
          </div>
          )}
        </div>
      </div>

      {!isMobile && !sideCollapsed && (
        <div onMouseDown={startDrag} onDoubleClick={() => setSideCollapsed(true)} title="Drag to resize, double-click to collapse" style={{ width: proMode ? 6 : 12, cursor: 'col-resize', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <div style={{ width: 4, height: 44, borderRadius: 2, background: 'var(--line)' }} />
        </div>
      )}
      {!isMobile && sideCollapsed && <div style={{ width: proMode ? 6 : 12, flexShrink: 0 }} />}

      {isMobile ? (
        // bottom tab bar: tapping a tab opens the drawer with that tab's content
        <div data-tour="tabs" style={{ display: 'flex', gap: 5, flexShrink: 0, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 5 }}>
          {tabs.map(([t, label]) => (
            <button key={t} onClick={() => { setTab(t); setDrawerOpen(true); }}
              style={{ flex: 1, minWidth: 0, padding: '9px 2px', fontSize: 11.5, fontWeight: 600, borderRadius: 7, background: 'transparent', color: 'var(--text)', border: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</button>
          ))}
        </div>
      ) : sideCollapsed ? (
        <div data-tour="tabs" style={{ width: 44, flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: '6px 0', background: 'var(--panel)', border: proMode ? 'none' : '1px solid var(--line)', borderRadius: proMode ? 0 : 8 }}>
          <Tool onClick={() => setSideCollapsed(false)} title={`Show the side panel (${bindLabel(settingsRef.current.keys.toggleSidebar)})`}><IcoSideExpand size={16} /></Tool>
          <span style={{ width: 22, height: 1, background: 'var(--line)', margin: '4px 0' }} />
          {tabs.map(([t, label]) => (
            <Tool key={t} active={tab === t} onClick={() => { setTab(t); setSideCollapsed(false); }} title={label}>{TAB_ICON[t]}</Tool>
          ))}
        </div>
      ) : (
        <div style={{ width: panelW, flexShrink: 0, minWidth: 300, display: 'flex', flexDirection: 'column', minHeight: 0, background: 'var(--panel)', border: proMode ? 'none' : '1px solid var(--line)', borderRadius: proMode ? 0 : 8 }}>
          <TabStrip tabs={tabs} active={tab} onSelect={setTab} onCollapse={() => setSideCollapsed(true)} collapseTitle={`Hide the side panel (${bindLabel(settingsRef.current.keys.toggleSidebar)})`} />
          {panelBody}
        </div>
      )}

      {isMobile && drawerOpen && (
        <>
        {/* Press-and-hold to momentarily hide the whole drawer and see the character (e.g. the item you
            just equipped); releasing brings it back. Pointer-captured so the release always lands here. */}
        <button
          onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not supported */ } setPeeking(true); }}
          onPointerUp={() => setPeeking(false)} onPointerCancel={() => setPeeking(false)} onLostPointerCapture={() => setPeeking(false)}
          aria-label="Hold to peek at your character" title="Hold to peek"
          style={{ position: 'fixed', right: 14, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 14px)', zIndex: 72, width: 42, height: 42, padding: 0, borderRadius: 999, display: 'grid', placeItems: 'center', touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', opacity: peeking ? 1 : 0.55, background: peeking ? 'var(--accent)' : '#0e0e13e6', color: peeking ? '#fff' : 'var(--text)', border: '1px solid var(--line)', boxShadow: '0 6px 20px #000a', transition: 'opacity .12s ease, background .12s ease' }}>
          <EyeIcon size={18} />
        </button>
        <div onClick={() => setDrawerOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 70, background: '#0007', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', opacity: peeking ? 0 : 1, pointerEvents: peeking ? 'none' : 'auto', transition: 'opacity .12s ease' }}>
          <div onClick={(e) => e.stopPropagation()} style={{ height: 'min(80vh, 680px)', display: 'flex', flexDirection: 'column', background: 'var(--panel)', borderTop: '1px solid var(--line)', borderRadius: '14px 14px 0 0', overflow: 'hidden', boxShadow: '0 -14px 44px #000a', paddingBottom: 'env(safe-area-inset-bottom)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: 8, borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
              <div className="tabstrip" style={{ display: 'flex', gap: 4, flex: 1, overflowX: 'auto' }}>
                {tabs.map(([t, label]) => (
                  <button key={t} onClick={() => setTab(t)}
                    style={{ flexShrink: 0, padding: '7px 11px', fontSize: 12.5, borderRadius: 7, whiteSpace: 'nowrap', cursor: 'pointer', background: tab === t ? 'var(--accent)' : 'transparent', color: tab === t ? '#fff' : 'var(--muted)', border: `1px solid ${tab === t ? 'var(--accent)' : 'var(--line)'}` }}>{label}</button>
                ))}
              </div>
              <button className="secondary" onClick={() => setDrawerOpen(false)} aria-label="Close" style={{ width: 32, height: 32, padding: 0, display: 'grid', placeItems: 'center', fontSize: 15, flexShrink: 0 }}>✕</button>
            </div>
            {panelBody}
          </div>
        </div>
        </>
      )}


      {/* Placement hint: while a prop rides the cursor, show what a click will drop it onto. */}
      {placeHint && (
        <div style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 10px)', left: '50%', transform: 'translateX(-50%)', zIndex: 67, pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', fontSize: 12, background: 'var(--panel)', border: `1px solid ${placeHint === 'floor' ? 'var(--line)' : 'var(--accent)'}`, borderRadius: 999, boxShadow: '0 8px 28px #000a' }}>
          <span style={{ color: 'var(--muted)' }}>click to place</span>
          {placeHint === 'floor'
            ? <span style={{ color: 'var(--text)' }}>on the floor</span>
            : <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{placeHint === 'character' ? 'on the character (sticks)' : placeHint === 'held' ? 'on the held item (sticks)' : 'on the prop (sticks)'}</span>}
        </div>
      )}

      {/* Active Blender-style modal transform: status + how to confirm/cancel/lock. */}
      {modalLabel && (
        <div style={{ position: 'fixed', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)', left: '50%', transform: 'translateX(-50%)', zIndex: 67, pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '7px 14px', fontSize: 12, background: 'var(--panel)', border: '1px solid var(--accent)', borderRadius: 999, boxShadow: '0 8px 28px #000a' }}>
          <span style={{ color: 'var(--accent)', fontWeight: 700 }}>{modalLabel}</span>
          <span style={{ color: 'var(--muted)' }}>X Y Z lock axis · click or Enter confirm · Esc cancel</span>
        </div>
      )}

      {/* Desktop: the open set's pieces as a draggable hotbar over the canvas (1-9 shortcuts), with a
          Place/Erase toggle stacked at its left. */}
      {!isMobile && tab === 'build' && selectedSetObj && selectedSetObj.pieces.length > 1 && (
        <BuildHotbar set={selectedSetObj} selected={selectedTile} onPick={pickPiece} thumb={(p) => tileLib.compositeThumb(p.tiles)} buildMode={buildMode} onMode={applyBuildMode} />
      )}

      {/* Mobile build: floating undo/redo, top-left, out of the way of the camera compass (top-right). */}
      {isMobile && tab === 'build' && !drawerOpen && (
        <div style={{ position: 'fixed', left: 10, top: 'calc(env(safe-area-inset-top, 0px) + 10px)', zIndex: 65 }}>
          <HistoryButtons big canUndo={canUndo} canRedo={canRedo} onUndo={() => engineRef.current?.undo()} onRedo={() => engineRef.current?.redo()} />
        </div>
      )}

      {/* Mobile build: once a tile is picked the browser drawer collapses so the canvas is reachable.
          A slim floating bar keeps the selected tile, the mode chips (+ erase-layer stepper), and a way back. */}
      {isMobile && tab === 'build' && buildTab === '2d' && selectedTile && !drawerOpen && (
        <div style={{ position: 'fixed', left: 10, right: 10, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 66px)', zIndex: 65, display: 'flex', flexDirection: 'column', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: '0 8px 28px #000a', overflow: 'hidden' }}>
          {selectedSetObj && selectedSetObj.pieces.length > 1 && buildMode === 'place' && (
            <PiecePicker set={selectedSetObj} selected={selectedTile} onPick={pickPiece} thumb={(p) => tileLib.compositeThumb(p.tiles)} bordered={false} />
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8, borderTop: selectedSetObj && selectedSetObj.pieces.length > 1 && buildMode === 'place' ? '1px solid var(--line)' : undefined }}>
            <div style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 6, overflow: 'hidden', background: '#101014', border: '1px solid var(--line)' }}>
              {selPieceTiles ? <Thumb depKey={`grp:${selPieceTiles.map((t) => t.tile.name).join(',')}`} getUrl={() => tileLib.compositeThumb(selPieceTiles)} /> : <Thumb depKey={`tile:${selectedTile}`} getUrl={() => tileLib.thumbUrl(selectedTile)} />}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1, overflowX: 'auto' }}>
              <BuildModeChips buildMode={buildMode} rectMode={rectMode} onMode={applyBuildMode} onRect={applyRectMode} showRect={isMobile} />
              {buildMode === 'erase' && <EraseDepthStepper depth={eraseDepth} onChange={applyEraseDepth} />}
            </div>
            <button className="secondary" onClick={() => engineRef.current?.clearTiles()} title="Clear all tiles" style={{ flexShrink: 0, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line)' }}>Clear</button>
            <button className="secondary" onClick={() => setDrawerOpen(true)} style={{ flexShrink: 0, padding: '6px 12px', borderRadius: 6, border: '1px solid var(--accent)', background: 'var(--accent)', color: '#fff' }}>Tiles</button>
          </div>
        </div>
      )}

      {/* Mobile 3D-prop controls: one bottom sheet. Persistent on the 3D-props tab (Select mode reachable before
          anything is picked) and whenever a prop is selected on any tab. Keeps the scene live below it. */}
      {isMobile && !drawerOpen && (tab === 'build' ? buildTab !== '2d' : !!selectedProp) && (() => {
        const sp = selectedProp;
        const multi = (sp?.count ?? 0) > 1;
        const veh = sp?.vehicle ? vehicleByKey.get(sp.vehicle.key) ?? null : null;
        const slots = sp && !multi ? heldSlots.get(sp.name) : undefined;
        const cur = (slot: string) => sp?.attachments.find((a) => a.slot === slot)?.partName ?? null;
        const act = (o: { danger?: boolean; accent?: boolean } = {}): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 46, padding: '0 12px', fontSize: 13.5, fontWeight: 600, borderRadius: 12, cursor: 'pointer', border: `1px solid ${o.danger ? '#b23b30' : o.accent ? 'var(--accent)' : 'var(--line)'}`, background: o.accent ? 'var(--accent)' : '#16161d', color: o.danger ? '#ff7a6b' : o.accent ? '#fff' : 'var(--text)' });
        const pill = (on: boolean, disabled = false): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7, minHeight: 40, padding: '0 16px', fontSize: 13, fontWeight: 500, borderRadius: 999, cursor: disabled ? 'default' : 'pointer', border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`, background: on ? 'var(--accent)' : '#16161d', color: on ? '#fff' : (disabled ? 'var(--muted)' : 'var(--text)'), opacity: disabled ? 0.45 : 1 });
        const dot = (on: boolean) => <span style={{ width: 13, height: 13, borderRadius: 999, flexShrink: 0, background: on ? '#fff' : 'transparent', border: `2px solid ${on ? '#fff' : 'var(--muted)'}` }} />;
        const secLabel: React.CSSProperties = { fontSize: 10, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--muted)', margin: '2px 0 7px' };
        const chip = (active: boolean): React.CSSProperties => ({ minHeight: 34, padding: '0 12px', fontSize: 12.5, borderRadius: 8, cursor: 'pointer', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`, background: active ? 'var(--accent)' : '#16161d', color: active ? '#fff' : 'var(--text)' });
        return (
          <div style={{ position: 'fixed', left: 8, right: 8, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 66px)', zIndex: 65, background: '#0d0d12f7', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', border: '1px solid var(--line)', borderRadius: 18, boxShadow: '0 -8px 34px #000c', padding: '10px 12px 12px', maxHeight: '66vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 11 }}>
            <div style={{ alignSelf: 'center', width: 38, height: 4, borderRadius: 999, background: 'rgba(255,255,255,.18)', marginBottom: 1 }} />
            {sp ? (<>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ display: 'grid', placeItems: 'center', width: 30, height: 30, borderRadius: 8, background: '#5b8cff22', color: 'var(--accent)', flexShrink: 0 }}><BoxIcon size={17} /></span>
                <span style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{multi ? `${sp.count} props selected` : veh ? vehicleLabel(veh) : sp.name}</span>
                <button className="secondary" onClick={() => { setPropMore(false); engineRef.current?.selectProp(null); }} style={{ ...act(), minHeight: 38, padding: '0 16px' }}>Done</button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <button className="secondary" onClick={() => engineRef.current?.duplicateSelectedProp()} style={act()}>Duplicate</button>
                <button className="secondary" onClick={() => engineRef.current?.resetSelectedProp()} style={act()}>Reset</button>
                <button className="secondary" onClick={() => engineRef.current?.deleteSelectedProp()} style={act({ danger: true })}>Delete</button>
              </div>
              <div>
                <div style={secLabel}>Attach</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button className="secondary" onClick={() => setPropSticky(!sp.sticky)} style={pill(sp.sticky)}>{dot(sp.sticky)}Sticky</button>
                  <button className="secondary" disabled={!sp.sticky} onClick={() => setPropAlign(!sp.align)} style={pill(sp.align, !sp.sticky)}>{dot(sp.align && sp.sticky)}Align</button>
                  {(multi || sp.attached) && <button className="secondary" onClick={detachProp} style={{ ...act(), minHeight: 40, padding: '0 16px' }}>{multi ? 'Detach all' : 'Detach'}</button>}
                </div>
                {!multi && sp.attached && <div style={{ marginTop: 7, fontSize: 12, color: 'var(--accent)', wordBreak: 'break-all', lineHeight: 1.35 }}>on {sp.attached}</div>}
                {!multi && !sp.attached && <div style={{ marginTop: 7, fontSize: 11.5, color: 'var(--muted)' }}>{sp.sticky ? 'Drag onto the character or a prop to stick it.' : 'Grounded.'}</div>}
              </div>
              {!multi && sp.vehicle && veh && (
                <div>
                  <div style={secLabel}>Paint</div>
                  <VehiclePaint big paint={sp.vehicle.paint} onPaint={paintVehicle} onRandom={() => paintVehicle(randomVehiclePaint({ ...veh, forced: null }) as number[], true)} />
                  {veh.skins.length > 1 && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                      {veh.skins.map((s, i) => (<button key={s + i} className="secondary" onClick={() => { void skinVehicle(veh, i); }} style={chip(sp.vehicle!.skin === i)}>{s.split('/').pop()}</button>))}
                    </div>
                  )}
                </div>
              )}
              {!multi && !sp.vehicle && (
                <button className="secondary" onClick={() => setPropMore((v) => !v)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, borderRadius: 10, border: '1px solid var(--line)', background: '#16161d', color: 'var(--text)', fontSize: 12.5, cursor: 'pointer' }}>
                  {propMore ? 'Hide' : 'Texture & attachments'} <ChevronIcon dir={propMore ? 'up' : 'down'} size={13} />
                </button>
              )}
              {!multi && !sp.vehicle && propMore && (<>
                <div>
                  <div style={secLabel}>Texture</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="secondary" onClick={() => applyPropTexXf({ ...sp.texXf, flipU: !sp.texXf.flipU })} style={pill(sp.texXf.flipU)}>{dot(sp.texXf.flipU)}Flip U</button>
                    <button className="secondary" onClick={() => applyPropTexXf({ ...sp.texXf, flipV: !sp.texXf.flipV })} style={pill(sp.texXf.flipV)}>{dot(sp.texXf.flipV)}Flip V</button>
                    <button className="secondary" onClick={() => applyPropTexXf({ ...sp.texXf, rot: (sp.texXf.rot + 90) % 360 })} style={{ ...act(), minHeight: 40, padding: '0 16px' }}>Rotate {sp.texXf.rot}&deg;</button>
                  </div>
                </div>
                {slots?.length ? (
                  <div>
                    <div style={secLabel}>Attachments</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {slots.map((s) => (
                        <div key={s.slot} style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <span style={{ minWidth: 52, fontSize: 12, color: 'var(--muted)' }}>{s.slot}</span>
                          <button className="secondary" onClick={() => setPropAttach(s.slot, null)} style={chip(cur(s.slot) === null)}>None</button>
                          {s.options.map((o) => (<button key={o.partName} className="secondary" title={o.partName} onClick={() => setPropAttach(s.slot, o)} style={chip(cur(s.slot) === o.partName)}>{o.partName}</button>))}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>)}
              <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.4, borderTop: '1px solid var(--line)', paddingTop: 9 }}>
                Drag to move. Twist to rotate, pinch to scale.
              </div>
            </>) : (
              <div style={{ fontSize: 13, color: 'var(--text)', textAlign: 'center', padding: '4px 0 2px' }}>{selectMode ? 'Tap props to select, or drag a box around them.' : 'Tap a prop to select it.'}</div>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
              <button className="secondary" onClick={() => toggleSelectMode(!selectMode)} title="Select several props" style={{ ...act(selectMode ? { accent: true } : {}), flex: 1, minHeight: 42 }}>Select</button>
              <button className="secondary" onClick={() => toggleCamLock(!camLock)} title="Two fingers move the camera, not the prop" style={{ ...act(camLock ? { accent: true } : {}), flex: 1, minHeight: 42 }}>{dot(camLock)}Cam lock</button>
              <button className="secondary" onClick={() => { setTab('build'); setBuildTab('3d'); setDrawerOpen(true); }} title="Browse props" style={{ ...act({ accent: true }), flex: 1.2, minHeight: 42 }}><BoxIcon size={15} />Browse</button>
            </div>
          </div>
        );
      })()}

      {tourStep !== null && <ViewerTour steps={tourSteps} step={tourStep} onNext={advanceTour} onSkip={skipTour} />}
    </div>
  );
}

// First-time guided tour: dims the page, spotlights one anchored element per step, and shows a
// tooltip card next to it. Anchors are found by their data-tour attribute and re-measured every
// frame (via rAF) so the spotlight stays glued as the layout shifts (e.g. the Equipped panel
// opening). Clicks on the dimmed area are swallowed so the walkthrough drives the interaction.
function ViewerTour({ steps, step, onNext, onSkip }: { steps: TourStep[]; step: number; onNext: () => void; onSkip: () => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const cur = steps[step];
  const last = step >= steps.length - 1;
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = cur ? document.querySelector(cur.target) : null;
      const r = el ? el.getBoundingClientRect() : null;
      setRect((prev) => (prev && r && prev.left === r.left && prev.top === r.top && prev.width === r.width && prev.height === r.height ? prev : r));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cur]);

  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  const vw = window.innerWidth, vh = window.innerHeight;
  const cardW = Math.min(320, vw - 24);
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(200); // real measured height, so placement never crops the card
  useLayoutEffect(() => { const h = cardRef.current?.offsetHeight; if (h) setCardH(h); }, [cur, cardW]);
  let cardLeft = vw / 2 - cardW / 2, cardTop = vh / 2 - cardH / 2;
  if (rect) {
    const cx = rect.left + rect.width / 2, gap = 22;
    if (vh - rect.bottom >= cardH + gap) { cardTop = rect.bottom + 14; cardLeft = cx - cardW / 2; }          // below the target
    else if (rect.left >= cardW + gap) { cardLeft = rect.left - cardW - 14; cardTop = rect.top; }            // left
    else if (vw - rect.right >= cardW + gap) { cardLeft = rect.right + 14; cardTop = rect.top; }             // right
    else if (rect.top >= cardH + gap) { cardTop = rect.top - 14 - cardH; cardLeft = cx - cardW / 2; }        // above the target
    else { cardTop = vh - cardH - 12; cardLeft = cx - cardW / 2; }                                           // tall target (Scene menu): pin near the bottom
    cardLeft = clamp(cardLeft, 12, vw - cardW - 12);
    cardTop = clamp(cardTop, 12, Math.max(12, vh - cardH - 12));               // always fully on-screen
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 500, pointerEvents: 'none' }}>
      {/* Swallow clicks over the dimmed area so the app stays put while the tour runs. On an
          interactive step, leave a hole over the spotlighted control (a four-rect frame) so the
          user can operate it - e.g. toggle the camera - without the click closing the tour. */}
      {cur?.interactive && rect ? (
        ([
          { left: 0, top: 0, width: vw, height: Math.max(0, rect.top) },
          { left: 0, top: rect.bottom, width: vw, height: Math.max(0, vh - rect.bottom) },
          { left: 0, top: rect.top, width: Math.max(0, rect.left), height: rect.height },
          { left: rect.right, top: rect.top, width: Math.max(0, vw - rect.right), height: rect.height },
        ] as const).map((r, i) => (
          <div key={i} style={{ position: 'fixed', left: r.left, top: r.top, width: r.width, height: r.height, pointerEvents: 'auto' }} onClick={(e) => e.stopPropagation()} />
        ))
      ) : (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }} onClick={(e) => e.stopPropagation()} />
      )}
      {rect && <div style={{ position: 'fixed', left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12,
        borderRadius: 10, boxShadow: '0 0 0 9999px rgba(8, 9, 13, 0.66)', outline: '2px solid var(--accent)', outlineOffset: 2,
        pointerEvents: 'none', transition: 'left .2s ease, top .2s ease, width .2s ease, height .2s ease' }} />}
      <div style={{ position: 'fixed', left: cardLeft, top: cardTop, width: cardW, pointerEvents: 'auto' }}>
        <div ref={cardRef} className="tour-card" style={{ background: 'linear-gradient(180deg, #23232b, #1b1b21)', border: '1px solid var(--line)', borderRadius: 12, padding: '16px 16px 12px', boxShadow: '0 18px 50px #000000aa' }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', letterSpacing: '.04em', marginBottom: 6 }}>STEP {step + 1} OF {steps.length}</div>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>{cur?.title}</div>
          <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.55 }}>{cur?.body}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
            <button className="secondary" onClick={onSkip} style={{ padding: '6px 12px', fontSize: 12 }}>Skip</button>
            <button onClick={onNext} style={{ padding: '6px 18px', fontSize: 13, fontWeight: 600 }}>{last ? 'Done' : 'Next'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Panel tab bar. Tabs grow to fill the panel when it's wide enough; when the panel is narrower
// than all tabs they keep their size and the row scrolls horizontally, with a fade + chevron on
// each overflowing edge (click to scroll) so it's obvious there are more tabs off-screen.
const TAB_ICON: Record<Tab, ReactNode> = { character: <IcoUser size={16} />, clothing: <IcoShirt size={16} />, held: <IcoSword size={16} />, build: <IcoBlocks size={16} />, animate: <IcoFilm size={16} />, export: <IcoExport size={16} /> };

function TabStrip({ tabs, active, onSelect, onCollapse, collapseTitle }: { tabs: [Tab, string][]; active: Tab; onSelect: (t: Tab) => void; onCollapse: () => void; collapseTitle: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const el = ref.current; if (!el) return;
    setEdges({ left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
  }, []);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', update); };
  }, [update]);
  // keep the selected tab in view when it changes (e.g. via the guided tour)
  useEffect(() => { ref.current?.querySelector<HTMLButtonElement>(`[data-tab="${active}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }, [active]);
  const nudge = (dir: -1 | 1) => { const el = ref.current; if (el) el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: 'smooth' }); };
  return (
    <div data-tour="tabs" style={{ position: 'relative', display: 'flex', alignItems: 'stretch', borderBottom: '1px solid var(--line)' }}>
      <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
      <div ref={ref} className="tabstrip" style={{ display: 'flex', overflowX: 'auto' }}>
        {tabs.map(([t, label]) => (
          <button key={t} data-tab={t} onClick={() => onSelect(t)} className="secondary"
            style={{ flex: '1 0 auto', whiteSpace: 'nowrap', borderRadius: 0, padding: '8px 12px', fontSize: 12.5, background: active === t ? 'var(--accent)' : 'transparent', color: active === t ? '#fff' : 'var(--text)' }}>{label}</button>
        ))}
      </div>
      {edges.left && <button className="tabfade tabfade-l" title="More tabs" aria-label="scroll tabs left" onClick={() => nudge(-1)}>‹</button>}
      {edges.right && <button className="tabfade tabfade-r" title="More tabs" aria-label="scroll tabs right" onClick={() => nudge(1)}>›</button>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', padding: '0 4px', borderLeft: '1px solid var(--line)' }}>
        <Tool onClick={onCollapse} title={collapseTitle}><IcoSideCollapse size={16} /></Tool>
      </div>
    </div>
  );
}

// Clip grid cell: static thumbnail + hover to play the animation live over the cell.
// The Animate tab's worklist header: which set the grid lists, and how far through it you are.
function WorklistBar({ engine, boneTick, scope, setScope, onOpen, project }: {
  engine: CharacterEngine | null; boneTick: number; scope: 'all' | 'worklist'; setScope: (s: 'all' | 'worklist') => void; onOpen: () => void; project: AnimProjectApi;
}) {
  void boneTick;
  const work = engine?.worklist() ?? null;
  const p = worklistProgress(work);
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  const chip = (on: boolean) => ({ padding: '4px 10px', fontSize: 11, borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap' as const, border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`, background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--text)' });
  if (!work) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 8px', borderBottom: '1px solid var(--line)' }}>
        <span style={{ fontSize: 11, color: 'var(--muted)', flex: 1 }}>
          {project.restorable?.items ? `Last session's ${project.restorable.items}-clip worklist is saved.` : 'No worklist.'}
        </span>
        {!!project.restorable?.items && <button className="secondary" onClick={project.restore} title="Load last session's worklist" style={chip(true)}>↻ restore</button>}
        <button className="secondary" onClick={onOpen} style={chip(false)}>Import worklist…</button>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 8px', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
      <button className="secondary" onClick={() => setScope('all')} style={chip(scope === 'all')}>All clips</button>
      <button className="secondary" onClick={() => setScope('worklist')} title={work.name} style={chip(scope === 'worklist')}>Worklist ({p.total})</button>
      <div style={{ flex: '1 1 60px', height: 5, borderRadius: 999, background: '#ffffff14', overflow: 'hidden', minWidth: 40 }}>
        <div style={{ width: `${pct}%`, height: '100%', background: STATUS_COLOR.done, transition: 'width .2s' }} />
      </div>
      <span role="button" onClick={onOpen} title="Manage worklist" style={{ fontSize: 11, color: 'var(--muted)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
        <b style={{ color: STATUS_COLOR.done }}>{p.done}</b>/{p.total} done{p.wip ? ` · ${p.wip} wip` : ''}
      </span>
    </div>
  );
}

// The worklist status mark beside a clip's name. Click cycles to do -> in progress -> done.
function ClipStatusMark({ engine, name, boneTick, bump }: { engine: CharacterEngine | null; name: string; boneTick: number; bump: () => void }) {
  void boneTick;
  const w = engine?.worklistItem(name);
  if (!w) return null;
  return (
    <span role="button" title={`${STATUS_LABEL[w.status]} (click to change)`}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); engine!.setClipStatus(name, nextStatus(w.status)); bump(); }}
      style={{ color: STATUS_COLOR[w.status], fontSize: 12, lineHeight: 1, cursor: 'pointer', flexShrink: 0 }}>{STATUS_MARK[w.status]}</span>
  );
}

function ClipThumb({ clip, thumbs, preview }: { clip: { id: string; rel: string; format: string }; thumbs: ThumbnailProvider; preview: ClipPreview }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}
      onMouseEnter={() => { const el = ref.current; if (!el) return; const r = el.getBoundingClientRect(); preview.play(clip, { left: r.left, top: r.top, width: r.width, height: r.height }); }}
      onMouseLeave={() => preview.stop()}>
      <Thumb depKey={`clip:${clip.id}`} getUrl={() => thumbs.clip(clip)} />
    </div>
  );
}

// Build-tool mode chips (shared by the desktop panel toolbar and the mobile compact bar): Place/Erase
// (touch has no right-click) and a Rect toggle (touch has no shift). Desktop keeps its shortcuts too.
function BuildModeChips({ buildMode, rectMode, onMode, onRect, showRect }: {
  buildMode: 'place' | 'erase'; rectMode: boolean; onMode: (m: 'place' | 'erase') => void; onRect: (on: boolean) => void; showRect?: boolean;
}) {
  const chip = (on: boolean) => ({ padding: '6px 12px', borderRadius: 6, border: '1px solid var(--line)', background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--text)', cursor: 'pointer' }) as const;
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <button className="secondary" onClick={() => onMode('place')} style={chip(buildMode === 'place')}>Place</button>
      <button className="secondary" onClick={() => onMode('erase')} style={chip(buildMode === 'erase')}>Erase</button>
      {/* desktop uses Shift-drag for rectangles, so the toggle is only offered on touch */}
      {showRect && <button className="secondary" onClick={() => onRect(!rectMode)} title="Drag to fill a rectangle" style={chip(rectMode)}>Rect</button>}
    </div>
  );
}

// Undo / redo pair. `big` renders the touch-sized floating version for phones.
function HistoryButtons({ canUndo, canRedo, onUndo, onRedo, big }: {
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; big?: boolean;
}) {
  const s = big ? 22 : 15, pad = big ? 10 : 6;
  const btn = (on: boolean) => ({ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: pad, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', opacity: on ? 1 : 0.35, cursor: on ? 'pointer' : 'default' }) as const;
  const arrow = (redo: boolean) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {redo ? <><path d="M15 14l5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h4" /></> : <><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10H11" /></>}
    </svg>
  );
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <button className="secondary" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)" aria-label="Undo" style={btn(canUndo)}>{arrow(false)}</button>
      <button className="secondary" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl+Y)" aria-label="Redo" style={btn(canRedo)}>{arrow(true)}</button>
    </div>
  );
}

// Erase-depth stepper (phone, no hover): which stacked item to delete, counted from the top.
function EraseDepthStepper({ depth, onChange }: { depth: number; onChange: (d: number) => void }) {
  const btn = { padding: '6px 11px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', fontSize: 15, lineHeight: 1 } as const;
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexShrink: 0 }} title="Stack layer to erase">
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>layer</span>
      <button className="secondary" onClick={() => onChange(depth - 1)} style={btn}>-</button>
      <span style={{ fontSize: 12, minWidth: 38, textAlign: 'center', whiteSpace: 'nowrap' }}>{depth === 0 ? 'top' : `top-${depth}`}</span>
      <button className="secondary" onClick={() => onChange(depth + 1)} style={btn}>+</button>
    </div>
  );
}

// The pieces of the selected wall set (N/W walls, corner, pillar, window + door frames): pick which one
// to place while keeping the same material/colour. A horizontal strip of labelled thumbnails.
function PiecePicker({ set, selected, onPick, thumb, bordered = true, numbered = false, orientation = 'row' }: {
  set: TileSet; selected: string | null; onPick: (name: string) => void; thumb: (p: TilePiece) => Promise<string>; bordered?: boolean; numbered?: boolean; orientation?: 'row' | 'column';
}) {
  const col = orientation === 'column';
  return (
    <div style={{ padding: 8, borderTop: bordered ? '1px solid var(--line)' : undefined, display: 'flex', flexDirection: col ? 'column' : 'row', gap: 6, overflowX: col ? undefined : 'auto', overflowY: col ? 'auto' : undefined, alignItems: col ? 'center' : 'flex-end' }}>
      {set.pieces.map((p, i) => {
        const on = selected === p.tile.name;
        return (
          <button key={p.tile.name} className="secondary" onClick={() => onPick(p.tile.name)} title={numbered && i < 9 ? `${p.label} (${i + 1})` : p.label}
            style={{ position: 'relative', flexShrink: 0, width: 62, padding: 4, borderRadius: 6, border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`, background: on ? '#5b8cff22' : '#14141a', display: 'flex', flexDirection: 'column', gap: 3, cursor: 'pointer' }}>
            <div style={{ width: '100%', height: 48, background: '#101014', borderRadius: 4, overflow: 'hidden' }}>
              <Thumb depKey={`grp:${p.tiles.map((t) => t.tile.name).join(',')}`} getUrl={() => thumb(p)} />
            </div>
            {numbered && i < 9 && <span style={{ position: 'absolute', top: 2, left: 2, fontSize: 9, fontWeight: 700, background: '#000a', color: '#fff', borderRadius: 3, padding: '0 4px', lineHeight: '14px' }}>{i + 1}</span>}
            <div style={{ fontSize: 9.5, textAlign: 'center', color: on ? 'var(--text)' : 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.label}</div>
          </button>
        );
      })}
    </div>
  );
}

// Desktop place-mode hotbar: the open set's pieces as a draggable bar floating over the canvas, numbered
// to match the 1-9 shortcuts. Its position is remembered; default is bottom-centre.
function BuildHotbar({ set, selected, onPick, thumb, buildMode, onMode }: {
  set: TileSet; selected: string | null; onPick: (name: string) => void; thumb: (p: TilePiece) => Promise<string>;
  buildMode: 'place' | 'erase'; onMode: (m: 'place' | 'erase') => void;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => { try { return JSON.parse(localStorage.getItem('pz-hotbar-pos') || 'null'); } catch { return null; } });
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false); // settings popout
  const grab = useRef<{ dx: number; dy: number } | null>(null);
  useEffect(() => { if (pos) try { localStorage.setItem('pz-hotbar-pos', JSON.stringify(pos)); } catch { /* ignore */ } }, [pos]);
  const onDown = (e: React.PointerEvent) => {
    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    grab.current = { dx: e.clientX - box.left, dy: e.clientY - box.top }; setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!grab.current) return;
    setPos({ x: Math.max(4, Math.min(window.innerWidth - 90, e.clientX - grab.current.dx)), y: Math.max(4, Math.min(window.innerHeight - 40, e.clientY - grab.current.dy)) });
  };
  const onUp = () => { grab.current = null; setDragging(false); };
  const [cfg, setCfg] = useState<{ autoFade: boolean; vertical: boolean }>(() => { try { return { autoFade: false, vertical: false, ...JSON.parse(localStorage.getItem('pz-hotbar-cfg') || '{}') }; } catch { return { autoFade: false, vertical: false }; } });
  useEffect(() => { try { localStorage.setItem('pz-hotbar-cfg', JSON.stringify(cfg)); } catch { /* ignore */ } }, [cfg]);
  const vert = cfg.vertical;
  const place: React.CSSProperties = pos ? { left: pos.x, top: pos.y } : (vert ? { left: 16, top: '50%', transform: 'translateY(-50%)' } : { left: '50%', bottom: 22, transform: 'translateX(-50%)' });
  const faded = cfg.autoFade && !hovered && !dragging && !open;
  const trailing = vert ? { borderBottom: '1px solid var(--line)' } : { borderRight: '1px solid var(--line)' };
  const modeBtn = (on: boolean, last = false) => ({ display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 1, padding: '5px 8px', border: 'none', ...(last ? {} : (vert ? { borderRight: '1px solid var(--line)' } : { borderBottom: '1px solid var(--line)' })), background: on ? 'var(--accent)' : 'transparent', color: on ? '#fff' : 'var(--muted)', cursor: 'pointer' }) as const;
  const toggle = (label: string, val: boolean, set: () => void) => (
    <button onClick={set} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 9, padding: '7px 6px', background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', fontSize: 12.5, textAlign: 'left' }}>
      <span style={{ width: 16, height: 16, flexShrink: 0, borderRadius: 4, border: `1px solid ${val ? 'var(--accent)' : 'var(--line)'}`, background: val ? 'var(--accent)' : 'transparent', display: 'grid', placeItems: 'center', color: '#fff' }}>{val && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}</span>
      {label}
    </button>
  );
  return (
    <div onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
      style={{ position: 'fixed', zIndex: 60, maxWidth: vert ? undefined : 'calc(100vw - 16px)', maxHeight: vert ? 'calc(100vh - 16px)' : undefined, display: 'flex', flexDirection: vert ? 'column' : 'row', alignItems: 'stretch', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 28px #000a', opacity: faded ? 0.25 : 1, transition: 'opacity .18s ease', ...place }}>
      <div onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} title="Drag to move"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: vert ? '5px 0' : '0 7px', cursor: 'grab', color: 'var(--muted)', touchAction: 'none', ...trailing }}>
        <svg width={vert ? 18 : 8} height={vert ? 8 : 18} viewBox={vert ? '0 0 18 8' : '0 0 8 18'} fill="currentColor" aria-hidden="true">{vert ? <><circle cx="3" cy="2" r="1.3" /><circle cx="3" cy="6" r="1.3" /><circle cx="9" cy="2" r="1.3" /><circle cx="9" cy="6" r="1.3" /><circle cx="15" cy="2" r="1.3" /><circle cx="15" cy="6" r="1.3" /></> : <><circle cx="2" cy="3" r="1.3" /><circle cx="6" cy="3" r="1.3" /><circle cx="2" cy="9" r="1.3" /><circle cx="6" cy="9" r="1.3" /><circle cx="2" cy="15" r="1.3" /><circle cx="6" cy="15" r="1.3" /></>}</svg>
      </div>
      {/* Place / Erase / settings, perpendicular to the bar, at the left (or top) of the first piece */}
      <div style={{ display: 'flex', flexDirection: vert ? 'row' : 'column', ...trailing }}>
        <button onClick={() => onMode('place')} title="Place (E)" aria-label="Place" style={modeBtn(buildMode === 'place')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9.06 11.9l8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08" /><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z" /></svg>
        </button>
        <button onClick={() => onMode('erase')} title="Erase (E)" aria-label="Erase" style={modeBtn(buildMode === 'erase')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" /><path d="M22 21H7" /><path d="m5 11 9 9" /></svg>
        </button>
        <button onClick={() => setOpen((o) => !o)} title="Hotbar settings" aria-label="Hotbar settings" style={modeBtn(open, true)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
        </button>
      </div>
      <div style={{ display: 'flex', minHeight: 0, minWidth: 0, opacity: buildMode === 'erase' ? 0.5 : 1 }}>
        <PiecePicker set={set} selected={selected} onPick={onPick} thumb={thumb} bordered={false} numbered orientation={vert ? 'column' : 'row'} />
      </div>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 59 }} />
          <div style={{ position: 'absolute', zIndex: 61, ...(vert ? { left: '100%', top: 0, marginLeft: 8 } : { bottom: '100%', left: 0, marginBottom: 8 }), width: 210, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 28px #000a', padding: 6 }}>
            <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.05em', padding: '2px 6px 4px' }}>Hotbar</div>
            {toggle('Auto-fade when idle', cfg.autoFade, () => setCfg((c) => ({ ...c, autoFade: !c.autoFade })))}
            {toggle('Vertical bar', cfg.vertical, () => setCfg((c) => ({ ...c, vertical: !c.vertical })))}
          </div>
        </>
      )}
    </div>
  );
}

// 3x3 compass; degrees are the character's Y facing. Positions are rotated one step
// clockwise from the cardinal layout so the buttons line up with what's seen in the viewer.
const FACING_GRID: ([string, number] | null)[] = [
  ['W', 90], ['NW', 135], ['N', 180],
  ['SW', 45], null, ['NE', 225],
  ['S', 0], ['SE', 315], ['E', 270],
];
const LIGHT_DEFAULT: Light = { ambient: 0.55, keyBright: 0.5, kx: 0.12, ky: 0.28, kz: 1.0 };
const BG_DEFAULT: BgConfig = { mode: 'solid', color1: '#0d0d0d', color2: '#0a0b10', angle: 90 };
const SCENE_DEFAULT: ScenePreset = { bg: BG_DEFAULT, turntable: false, camPreset: 'orbit', studioAspect: null, facing: 0, floor: null, light: LIGHT_DEFAULT, grid: true, shadow: true };

interface StudioCtl {
  camPreset: CamPreset; setCamPreset: (p: CamPreset) => void;
  openCamera?: () => void;
  studioAspect: number | null; setStudioAspect: (a: number | null) => void;
  bg: BgConfig; setBg: (b: BgConfig) => void;
  turntable: boolean; setTurntable: (v: boolean) => void;
  gifMode: 'clip' | 'fixed'; setGifMode: (m: 'clip' | 'fixed') => void;
  mp4Seconds: number; setMp4Seconds: (n: number) => void;
  exp: ExportOpts; setExp: (u: (e: ExportOpts) => ExportOpts) => void;
  devMode: boolean; onExportCharacterData: () => void;
  exporting: { label: string; progress: number } | null;
  runExport: (kind: 'png' | 'gif' | 'mp4') => void;
}

interface SceneCtl {
  light: Light; setL: (k: keyof Light, v: number) => void;
  grid: boolean; setGrid: (v: boolean) => void;
  shadow: boolean; setShadow: (v: boolean) => void;
  names: boolean; setNames: (v: boolean) => void;
  onReset: () => void;
}

// Optional online-sharing controls. Only meaningful when the cloud feature is configured (the
// whole block is hidden otherwise, since the Scene tab passes cloud through unconditionally).
interface CloudCtl {
  signedIn: boolean; ready: boolean; onSignIn: () => void;
  share: (kind: 'png' | 'gif' | 'mp4') => void;
  sharing: { phase: 'render' | 'upload'; progress: number } | null;
  shareUrl: string | null; shareKey: string | null; sharePlayerUrl: string | null; shareErr: string; clearResult: () => void;
  used: number; limit: number; rows: UploadRow[]; removeUpload: (key: string) => void;
  openShared?: () => void;
}

// Scene / lighting / floor controls, shown in the pop-over menu over the display view. Compact and
// self-contained (the pop-over supplies its own padding + heading).
function SceneControls({ floorSel, onPreset, onClear, scene }: {
  floorSel: string | null; onPreset: (name: string, tiles: string[]) => void; onClear: () => void; scene: SceneCtl;
}) {
  const { light, setL, grid, setGrid, shadow, setShadow, names, setNames } = scene;
  const label = { color: 'var(--muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em', display: 'block', margin: '12px 0 6px' } as const;
  const slider = (k: keyof Light, name: string, min: number, max: number) => {
    const atDefault = Math.abs(light[k] - LIGHT_DEFAULT[k]) < 1e-6;
    return (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 5 }}>
        <span style={{ width: 62, fontSize: 12, color: 'var(--muted)' }}>{name}</span>
        <input type="range" min={min} max={max} step={0.01} value={light[k]} onChange={(e) => setL(k, Number(e.target.value))} style={{ flex: 1, accentColor: '#5b8cff' }} />
        <span style={{ width: 34, fontSize: 11, textAlign: 'right', fontFamily: 'monospace', color: 'var(--muted)' }}>{light[k].toFixed(2)}</span>
        <button className="secondary" onClick={() => setL(k, LIGHT_DEFAULT[k])} disabled={atDefault}
          title={`Reset ${name} to ${LIGHT_DEFAULT[k]}`} aria-label={`Reset ${name}`}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 3, opacity: atDefault ? 0.3 : 1, cursor: atDefault ? 'default' : 'pointer' }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v4h4" />
          </svg>
        </button>
      </div>
    );
  };
  const toggle = (on: boolean) => ({ padding: '6px 12px', fontSize: 12, background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--text)' }) as const;
  return (
    <div>
      <label style={{ ...label, marginTop: 0 }}>Lighting</label>
      {slider('ambient', 'ambient', 0, 1)}
      {slider('keyBright', 'key light', 0, 1)}
      {slider('kx', 'key X', -2, 2)}
      {slider('ky', 'key Y', -2, 2)}
      {slider('kz', 'key Z', -2, 2)}

      <label style={label}>Floor</label>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button className="secondary" onClick={onClear} style={toggle(!floorSel)}>None</button>
        {FLOOR_PRESETS.map(([name, tiles]) => (
          <button key={name} className="secondary" onClick={() => onPreset(name, tiles)} style={toggle(floorSel === 'preset:' + name)}>{name}</button>
        ))}
      </div>

      <label style={label}>Display</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="secondary" onClick={() => setGrid(!grid)} style={toggle(grid)}>Floor grid</button>
        <button className="secondary" onClick={() => setShadow(!shadow)} style={toggle(shadow)}>Shadow</button>
        <button className="secondary" onClick={() => setNames(!names)} style={toggle(names)} title="Names over heads (also in exports)">Names</button>
      </div>

      <button className="secondary" onClick={scene.onReset} title="Reset lighting, floor and camera"
        style={{ width: '100%', padding: '8px', marginTop: 14, fontSize: 12 }}>↺ Reset scene</button>
    </div>
  );
}

// Studio / export controls: camera presets, framing aspect (letterboxed viewfinder in the
// live view), background, and the PNG/GIF/MP4 exporters.
function ExportSection({ studio, cloud }: { studio: StudioCtl; cloud: CloudCtl }) {
  const s = studio;
  const [advanced, setAdvanced] = useState(false);
  const busy = !!s.exporting || !!cloud.sharing;
  const label = { color: 'var(--muted)', fontSize: 12, display: 'block', margin: '14px 0 6px' } as const;
  const seg = (on: boolean) => ({ borderRadius: 0, padding: '6px 10px', background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--muted)', fontSize: 12 }) as const;
  const chip = (on: boolean) => ({ padding: '6px 11px', borderRadius: 6, background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--text)', fontSize: 12 }) as const;
  const CAMS: [CamPreset, string][] = [['orbit', 'Free'], ['iso', 'PZ iso'], ['front', 'Front 35mm'], ['portrait', 'Portrait 60mm']];

  return (
    <div>
      <div style={{ color: 'var(--muted)', fontSize: 12, lineHeight: 1.5, marginBottom: 2 }}>Lighting and floor are in the <b style={{ color: 'var(--text)' }}>Scene</b> menu.</div>

      <label style={label}>Camera</label>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {CAMS.map(([p, name]) => <button key={p} className="secondary" onClick={() => s.setCamPreset(p)} style={chip(s.camPreset === p)}>{name}</button>)}
        {s.openCamera && <button className="secondary" onClick={s.openCamera} title="Open camera settings" style={chip(false)}>Lens, position and blur…</button>}
      </div>

      <label style={label}>Framing</label>
      <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden', width: 'fit-content', flexWrap: 'wrap' }}>
        {ASPECTS.map(([name, a]) => <button key={name} className="secondary" onClick={() => s.setStudioAspect(a)} style={seg(s.studioAspect === a)}>{name}</button>)}
      </div>

      <label style={label}>Background</label>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
          {(['transparent', 'solid', 'gradient'] as const).map((m) => <button key={m} className="secondary" onClick={() => s.setBg({ ...s.bg, mode: m })} style={seg(s.bg.mode === m)}>{m}</button>)}
        </div>
        {s.bg.mode !== 'transparent' && <ColorPicker value={s.bg.color1} onChange={(hex) => s.setBg({ ...s.bg, color1: hex })} title="Color 1" />}
        {s.bg.mode === 'gradient' && <ColorPicker value={s.bg.color2} onChange={(hex) => s.setBg({ ...s.bg, color2: hex })} title="Color 2" />}
        {s.bg.mode === 'gradient' && <input type="range" min={0} max={360} value={s.bg.angle} onChange={(e) => s.setBg({ ...s.bg, angle: Number(e.target.value) })} title="Angle" style={{ width: 90, accentColor: '#5b8cff' }} />}
      </div>

      <label style={label}>Motion</label>
      <button className="secondary" onClick={() => s.setTurntable(!s.turntable)} style={chip(s.turntable)}>Turntable spin {s.turntable ? 'on' : 'off'}</button>
      <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 4 }}>{s.turntable ? '360° spin over the clip length' : 'records the current animation'}</div>

      <label style={label}>Export</label>
      {(() => { const selStyle = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', fontSize: 12 } as const; const grp = { display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' } as const; return (
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="secondary" disabled={busy} onClick={() => s.runExport('png')} style={{ padding: '7px 12px', opacity: busy ? 0.5 : 1 }}>PNG</button>
        <div style={grp}>
          <button className="secondary" disabled={busy} onClick={() => s.runExport('gif')} style={{ borderRadius: 0, border: 0, padding: '7px 12px', opacity: busy ? 0.5 : 1 }}>GIF</button>
          <select value={s.gifMode} onChange={(e) => s.setGifMode(e.target.value as 'clip' | 'fixed')} title="GIF length" style={{ ...selStyle, border: 0, borderLeft: '1px solid var(--line)', borderRadius: 0 }}>
            <option value="clip">Whole scene</option>
            <option value="fixed">5s</option>
          </select>
        </div>
        <div style={grp}>
          <button className="secondary" disabled={busy} onClick={() => s.runExport('mp4')} style={{ borderRadius: 0, border: 0, padding: '7px 12px', opacity: busy ? 0.5 : 1 }}>MP4</button>
          <select value={s.mp4Seconds} onChange={(e) => s.setMp4Seconds(Number(e.target.value))} title="Video length" style={{ ...selStyle, border: 0, borderLeft: '1px solid var(--line)', borderRadius: 0 }}>
            {[5, 10, 15, 20, 30].map((n) => <option key={n} value={n}>{n}s</option>)}
          </select>
        </div>
      </div>
      ); })()}
      <button className="secondary" onClick={() => setAdvanced((a) => !a)} style={{ marginTop: 8, padding: '5px 10px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 6 }}>
        <span style={{ fontSize: 8, display: 'inline-block', width: 9, transform: advanced ? 'none' : 'rotate(-90deg)', transition: 'transform .12s' }}>▼</span>
        Advanced export options
      </button>
      {advanced && (() => {
        const e = s.exp; const setE = (patch: Partial<ExportOpts>) => s.setExp((o) => ({ ...o, ...patch }));
        const sel = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '5px 7px', fontSize: 12 } as const;
        const hdr = { fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '10px 0 2px' } as const;
        const row = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 5 } as const;
        const lab = { fontSize: 11.5, color: 'var(--text)' } as const;
        const resOpts = (vals: number[]) => vals.map((v) => <option key={v} value={v}>{v}p</option>);
        return (
          <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '2px 12px 12px', marginTop: 8 }}>
            <div style={hdr}>PNG (still)</div>
            <div style={row}><span style={lab}>Resolution</span><select value={e.pngRes} onChange={(ev) => setE({ pngRes: Number(ev.target.value) })} style={sel}>{resOpts([720, 1080, 1440, 2160, 2880, 4320])}</select></div>

            <div style={hdr}>GIF</div>
            <div style={row}><span style={lab}>Resolution</span><select value={e.gifRes} onChange={(ev) => setE({ gifRes: Number(ev.target.value) })} style={sel}>{resOpts([256, 360, 512, 720])}</select></div>
            <div style={row}><span style={lab}>Colours</span><select value={e.gifColors} onChange={(ev) => setE({ gifColors: Number(ev.target.value) })} style={sel}>{[32, 64, 128, 256].map((v) => <option key={v} value={v}>{v}</option>)}</select></div>
            <div style={row}><span style={lab}>Frame rate</span><select value={e.gifFps} onChange={(ev) => setE({ gifFps: Number(ev.target.value) })} style={sel}>{[10, 12, 15, 20, 24, 30].map((v) => <option key={v} value={v}>{v} fps</option>)}</select></div>

            <div style={hdr}>MP4 / video</div>
            <div style={row}><span style={lab}>Resolution</span><select value={e.mp4Res} onChange={(ev) => setE({ mp4Res: Number(ev.target.value) })} style={sel}>{resOpts([480, 720, 1080, 1440, 2160])}</select></div>
            <div style={row}><span style={lab}>Frame rate</span><select value={e.mp4Fps} onChange={(ev) => setE({ mp4Fps: Number(ev.target.value) })} style={sel}>{[24, 30, 60].map((v) => <option key={v} value={v}>{v} fps</option>)}</select></div>
            <div style={row}><span style={lab}>Codec</span><select value={e.mp4Codec} onChange={(ev) => setE({ mp4Codec: ev.target.value as VideoCodec })} style={sel}>
              {(['auto', 'h264', 'h265', 'vp9'] as VideoCodec[]).map((c) => { const ok = codecSupported(c); const nm = { auto: 'Auto (best available)', h264: 'H.264 / AVC', h265: 'H.265 / HEVC', vp9: 'VP9 (WebM)' }[c]; return <option key={c} value={c} disabled={!ok}>{nm}{ok ? '' : ' - unsupported'}</option>; })}
            </select></div>
            <div style={row}><span style={lab}>Quality</span><select value={e.mp4Quality} onChange={(ev) => setE({ mp4Quality: ev.target.value as VideoQuality })} style={sel}>{(['low', 'medium', 'high'] as VideoQuality[]).map((q) => <option key={q} value={q}>{q[0].toUpperCase() + q.slice(1)}</option>)}</select></div>
            <div style={{ color: 'var(--muted)', fontSize: 10.5, marginTop: 8, lineHeight: 1.5 }}>Unsupported codecs fall back automatically. Higher settings mean bigger files and slower exports.</div>
          </div>
        );
      })()}
      <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 6 }}>
        Transparent background works for PNG and GIF only. Renders stay on your device.
      </div>

      {s.devMode && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px dashed var(--line)' }}>
          <label style={{ ...label, marginTop: 0, color: '#ffd23f' }}>Developer</label>
          <button className="secondary" onClick={s.onExportCharacterData} title="Download character and scene as JSON" style={{ padding: '7px 12px' }}>Export character data (JSON)</button>
          <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 6 }}>Hide this in Settings, Developer mode.</div>
        </div>
      )}

      {cloudConfigured && <ShareSection cloud={cloud} busy={busy} label={label} />}
    </div>
  );
}

// Optional "Share online" block under the exporter: sign-in prompt when logged out; otherwise a
// usage meter, one-click render-and-upload buttons, the resulting share link, the 100 MB
// explainer, and the user's list of shares.
function ShareSection({ cloud, busy, label }: { cloud: CloudCtl; busy: boolean; label: React.CSSProperties }) {
  const over = cloud.used >= cloud.limit;
  // The most recent share: the one just made this session, else the newest stored row (rows are
  // newest-first), so its links persist across reloads. The full history lives in the Shared tab.
  const latest = cloud.shareUrl
    ? { url: cloud.shareUrl, player: cloud.sharePlayerUrl, key: cloud.shareKey }
    : cloud.rows[0]
      ? { url: cloud.rows[0].url, player: playerUrl(cloud.rows[0].key), key: cloud.rows[0].key }
      : null;
  return (
    <div style={{ marginTop: 20, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ color: 'var(--text)', fontSize: 13, fontWeight: 600 }}>Share online</div>
        <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.05em', color: 'var(--accent)', border: '1px solid var(--line)', borderRadius: 4, padding: '1px 5px' }}>OPTIONAL</span>
      </div>

      {!cloud.ready ? null : !cloud.signedIn ? (
        <div style={{ marginTop: 8 }}>
          <div style={{ color: 'var(--muted)', fontSize: 12, lineHeight: 1.55, marginBottom: 8 }}>
            Sign in to share renders as a link. Everything else works offline.
          </div>
          <button onClick={cloud.onSignIn} style={{ padding: '8px 14px' }}>Sign in to upload &amp; share</button>
        </div>
      ) : (
        <>
          <UsageBar used={cloud.used} limit={cloud.limit} />

          <label style={label}>Upload &amp; share (uses current settings)</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {(['png', 'gif', 'mp4'] as const).map((k) => (
              <button key={k} disabled={busy || over} onClick={() => cloud.share(k)}
                style={{ padding: '7px 14px', fontWeight: 600, opacity: (busy || over) ? 0.5 : 1 }}>{k.toUpperCase()}</button>
            ))}
            {cloud.sharing && (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                <span className="spinner" /> {cloud.sharing.phase === 'render' ? 'Rendering' : 'Uploading'} {Math.round(cloud.sharing.progress * 100)}%
              </span>
            )}
          </div>
          {over && <div style={{ color: '#ffb454', fontSize: 11.5, marginTop: 6 }}>You are at your storage limit. Delete a share to free space.</div>}
          {cloud.shareErr && <div style={{ color: '#ff8a8a', fontSize: 12, marginTop: 6 }}>{cloud.shareErr}</div>}
          {latest && <ShareResult url={latest.url} playerUrl={latest.player} onDelete={async () => { if (latest.key) await cloud.removeUpload(latest.key); cloud.clearResult(); }} />}

          {cloud.openShared && (
            <button className="secondary" onClick={cloud.openShared} style={{ marginTop: 12, padding: '8px 14px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              View all your shares →
            </button>
          )}

          <div style={{ color: 'var(--muted)', fontSize: 11, lineHeight: 1.55, marginTop: 10 }}>
            100 MB per account. It's a free app and I can't afford much storage.
          </div>
        </>
      )}
    </div>
  );
}

function UsageBar({ used, limit }: { used: number; limit: number }) {
  const pct = Math.min(100, limit ? (used / limit) * 100 : 0);
  const warn = pct > 85;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--muted)', marginBottom: 4 }}>
        <span>Cloud storage used</span>
        <span><b style={{ color: warn ? '#ffb454' : 'var(--text)' }}>{fmtBytes(used)}</b> of {fmtBytes(limit)}</span>
      </div>
      <div style={{ height: 7, background: '#0e0e13', border: '1px solid var(--line)', borderRadius: 999, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: pct + '%', background: warn ? 'linear-gradient(90deg,#e0913a,#ffb454)' : 'linear-gradient(90deg,#4b7bff,#7ea6ff)', transition: 'width .3s' }} />
      </div>
    </div>
  );
}

function ShareResult({ url, playerUrl, onDelete }: { url: string; playerUrl: string | null; onDelete: () => Promise<void> }) {
  const [copied, setCopied] = useState<'' | 'file' | 'player'>('');
  const [deleting, setDeleting] = useState(false);
  const copy = async (which: 'file' | 'player', value: string) => { try { await navigator.clipboard.writeText(value); setCopied(which); setTimeout(() => setCopied(''), 1500); } catch { /* clipboard blocked */ } };
  const del = async () => { setDeleting(true); try { await onDelete(); } catch { setDeleting(false); } };
  const openBtn = { padding: '6px 10px', fontSize: 12, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' } as const;
  const inputStyle = { flex: 1, minWidth: 0, background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', fontSize: 12 } as const;
  const linkLabel = { width: 92, flexShrink: 0, whiteSpace: 'nowrap', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.02em' } as const;
  return (
    <div style={{ marginTop: 10, background: '#0e1524', border: '1px solid #2a3a5a', borderRadius: 8, padding: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--accent)' }}>Most recent share</span>
        <button className="secondary" disabled={deleting} onClick={del} style={{ padding: '2px 8px', fontSize: 11, color: '#ff6b6b', flexShrink: 0 }}>{deleting ? '…' : 'Delete'}</button>
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <span style={{ ...linkLabel, color: 'var(--muted)' }} title="Just the image or video">File</span>
        <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} style={inputStyle} />
        <button className="secondary" onClick={() => copy('file', url)} style={{ padding: '6px 10px', fontSize: 12 }}>{copied === 'file' ? 'Copied' : 'Copy'}</button>
        <a href={url} target="_blank" rel="noopener noreferrer" className="secondary" style={openBtn}>Open</a>
      </div>
      {playerUrl && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}>
          <span style={{ ...linkLabel, color: 'var(--accent)' }} title="Page with the render, name and gear">Detailed view</span>
          <input readOnly value={playerUrl} onFocus={(e) => e.currentTarget.select()} style={inputStyle} />
          <button className="secondary" onClick={() => copy('player', playerUrl)} style={{ padding: '6px 10px', fontSize: 12 }}>{copied === 'player' ? 'Copied' : 'Copy'}</button>
          <a href={playerUrl} target="_blank" rel="noopener noreferrer" className="secondary" style={openBtn}>Open</a>
        </div>
      )}
    </div>
  );
}

const hexRgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const toHairItem = (s: HairStyle): HairItem => ({ ...s, key: s.name, label: s.name, facet: firstLetter(s.name), isMod: !!s.isMod, source: s.modName || 'Vanilla' });
const NONE_HAIR: HairItem = { name: 'None', key: 'None', label: 'None', facet: '·', isMod: false };

// Character tab: identity (gender + skin texture) as a compact header, then a browsable
// thumbnail grid for the active appearance kind (Hair or Beard) filling the rest. Selection
// and colour are lifted to the parent so the Favorites tab stays in sync.
// Commits on Enter/blur, not per keystroke: a live commit would clamp a half-typed "0." back to the minimum.
function ScaleInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const v = Number(draft);
    if (draft !== null && draft.trim() !== '' && Number.isFinite(v)) onCommit(Math.min(SCALE_MAX, Math.max(SCALE_MIN, v)));
    setDraft(null);
  };
  return (
    <input type="number" min={SCALE_MIN} max={SCALE_MAX} step={0.01} value={draft ?? value.toFixed(3)}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setDraft(null); }}
      title={`${SCALE_MIN} to ${SCALE_MAX}, 1 is a normal adult`}
      style={{ width: 64, fontSize: 11.5, textAlign: 'right', fontFamily: 'monospace', color: value === 1 ? 'var(--muted)' : 'var(--text)' }} />
  );
}

function CharacterTab({ hairData, gender, setGender, charScale, onCharScale, heldWorldSize, onHeldWorldSize, skin, tones, zombieSkins, skinThumbUrl, bodyOptions, bodySel, onBody, uvVerdict, textureOptions, textureSel, onTexture, onSkin, thumbs, hairSel, beardSel, hairColor, beardColor, matchBeard, onToggleMatchBeard, onPickPart, onRecolour, favs, onToggleFav, onImport, onGroupPhoto, onNew, savedCount, onOpenSaved, dressShown, dressWorn, onToggleDress, bodyType }: {
  hairData: HairData;
  gender: 'male' | 'female';
  setGender: (g: 'male' | 'female') => void;
  charScale: number;
  onCharScale: (v: number) => void;
  heldWorldSize: boolean;
  onHeldWorldSize: (on: boolean) => void;
  skin: string;
  tones: string[];
  zombieSkins: string[];
  skinThumbUrl: (name: string) => Promise<string>;
  bodyOptions: { id: string; label: string }[];
  bodySel: string;
  onBody: (id: string) => void;
  uvVerdict: { score: number; compatible: boolean } | null;
  textureOptions: { id: string; label: string }[];
  textureSel: string;
  onTexture: (id: string) => void;
  onSkin: (tone: string) => void;
  thumbs: ThumbnailProvider;
  hairSel: string;
  beardSel: string;
  hairColor: string;
  beardColor: string;
  matchBeard: boolean;
  onToggleMatchBeard: (on: boolean) => void;
  onPickPart: (kind: 'hair' | 'beard', style: HairStyle) => void;
  onRecolour: (kind: 'hair' | 'beard', hex: string) => void;
  favs: Set<string>;
  onToggleFav: (kind: FavKind, name: string) => void;
  onImport: () => void;
  onGroupPhoto: () => void;
  onNew: () => void;
  savedCount: number;
  onOpenSaved: () => void;
  dressShown: boolean;
  dressWorn: boolean;
  onToggleDress: (on: boolean) => void;
  bodyType: React.ReactNode;
}) {
  const [kind, setKind] = useState<'hair' | 'beard'>('hair');
  const isMobile = useIsMobile(); // phones can't reach local PZ saves, so hide the save-import action

  const hairItems = useMemo(() => [NONE_HAIR, ...(gender === 'female' ? hairData.hair.female : hairData.hair.male).map(toHairItem)], [hairData, gender]);
  const beardItems = useMemo(() => [NONE_HAIR, ...hairData.beards.map(toHairItem)], [hairData]);
  const items = kind === 'hair' ? hairItems : beardItems;
  const selected = kind === 'hair' ? hairSel : beardSel;
  const color = kind === 'hair' ? hairColor : beardColor;

  // 'MaleBody03a' -> '3h' (body-hair variant), 'FemaleBody02' -> '2'
  const toneLabel = (t: string) => { const m = t.match(/(\d+)(a?)$/); return m ? String(parseInt(m[1], 10)) + (m[2] ? 'h' : '') : t; };
  const seg = (on: boolean) => ({ borderRadius: 0, padding: '6px 14px', background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--muted)' }) as const;
  const chip = (on: boolean) => ({ minWidth: 34, borderRadius: 6, padding: '7px 8px', background: on ? 'var(--accent)' : '#14141a', color: on ? '#fff' : 'var(--text)', border: '1px solid var(--line)' }) as const;
  // Zombie skins get a sickly-green look so they read clearly as separate from the human tones.
  const [zModal, setZModal] = useState(false);
  const ZOMBIE_BUTTONS_MAX = 8; // few -> inline buttons; more (usually modded) -> a browsable modal
  // Label the real B42 zombie skins by rot stage + body variant, e.g. M_ZedBody02_level1 -> "Rot 1 · 2".
  const zombieLabel = (n: string) => {
    const lm = /^[mf]_zedbody0*(\d+)_level([123])$/i.exec(n);
    if (lm) return `Rot ${lm[2]} · ${Number(lm[1])}`;
    const s = n.toLowerCase();
    if (s === 'skeleton') return 'Skeleton';
    if (s === 'skeletonburned') return 'Skeleton (burned)';
    if (s === 'skeletonmuscle') return 'Skeleton (muscle)';
    return n.replace(/^[mf]_/i, '').replace(/body/i, '').replace(/_/g, ' ').replace(/([a-z])(\d)/i, '$1 $2').replace(/\s+/g, ' ').trim() || n;
  };
  const zChip = (on: boolean) => ({ minWidth: 34, borderRadius: 6, padding: '7px 8px', background: on ? '#4f7a3a' : '#14141a', color: on ? '#fff' : '#9cc77a', border: '1px solid ' + (on ? '#5a8a42' : '#3a5a2a') }) as const;
  const zombieSelected = zombieSkins.includes(skin);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflowY: 'auto' }}>
      <div style={{ padding: 12, borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button className="secondary" onClick={onOpenSaved} style={{ flex: 1, minWidth: 0, padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <span style={{ fontSize: 14 }}>★</span> Saved{savedCount ? ` (${savedCount})` : ''}
          </button>
          <button className="secondary" onClick={onNew} style={{ flex: 1, minWidth: 0, padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <span style={{ fontSize: 15, lineHeight: 1 }}>＋</span> New character
          </button>
        </div>
        {!isMobile && <button className="secondary" onClick={onImport} style={{ width: '100%', padding: '8px 12px', marginBottom: 12, background: 'var(--accent)', color: '#fff' }}>Import from a PZ save file…</button>}
        {!isMobile && <button className="secondary" onClick={onGroupPhoto} style={{ width: '100%', padding: '8px 12px', marginBottom: 12 }}>Group photo from a crowd file…</button>}
        <label style={{ color: 'var(--muted)', fontSize: 12 }}>Gender</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0 12px' }}>
          <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
            {(['male', 'female'] as const).map((g) => (
              <button key={g} className="secondary" onClick={() => setGender(g)} style={seg(gender === g)}>{g}</button>
            ))}
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '0 0 12px', fontSize: 12.5, color: dressShown ? 'var(--text)' : 'var(--muted)', cursor: dressWorn ? 'default' : 'pointer' }}
          title={dressWorn ? undefined : 'Off by default so props fit between the legs'}>
          <input type="checkbox" checked={dressShown} disabled={dressWorn} onChange={(e) => onToggleDress(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          Show dress / skirt bones + mesh
          {dressWorn && <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>(auto: dress worn)</span>}
        </label>
        {/* Character size, applied the way the game applies it: one uniform factor over the whole
            model. The floor, tiles and placed props stay world-size, so a scaled character can be
            posed and animated against real furniture and doorways. */}
        <label style={{ color: 'var(--muted)', fontSize: 12 }}>Body scale</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0 6px' }}>
          <input type="range" min={SCALE_MIN} max={SCALE_MAX} step={0.005} value={charScale}
            onChange={(e) => onCharScale(Number(e.target.value))} title="Character size"
            style={{ flex: 1, accentColor: 'var(--accent)' }} />
          <ScaleInput value={charScale} onCommit={onCharScale} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 0 8px' }}>
          {SCALE_PRESETS.map(([name, v]) => (
            <button key={name} className="secondary" onClick={() => onCharScale(v)}
              style={{ ...chip(Math.abs(charScale - v) < 1e-6), minWidth: 0, padding: '7px 10px' }}>{name} {v.toFixed(2)}</button>
          ))}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '0 0 12px', fontSize: 12.5, color: charScale === 1 ? 'var(--muted)' : 'var(--text)', cursor: 'pointer' }}
          title="Off makes items scale with the character">
          <input type="checkbox" checked={heldWorldSize} onChange={(e) => onHeldWorldSize(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          Held items keep their real size
        </label>
        {bodyType}
        {bodyOptions.length > 1 && (
          <>
            <label style={{ color: 'var(--muted)', fontSize: 12 }}>Body</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '4px 0 6px' }}>
              {bodyOptions.map((b) => (
                <button key={b.id} className="secondary" title={b.label} onClick={() => onBody(b.id)} style={{ ...chip(bodySel === b.id), minWidth: 0, maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.label}</button>
              ))}
            </div>
            {uvVerdict && (
              uvVerdict.compatible ? (
                <div title={`UV overlap with vanilla: ${Math.round(uvVerdict.score * 100)}%`} style={{ fontSize: 11, color: '#6ea06e', margin: '0 0 12px' }}>
                  Standard clothing and skins fit this body.
                </div>
              ) : (
                <div title={`UV overlap with vanilla: ${Math.round(uvVerdict.score * 100)}%`} style={{ fontSize: 11, color: '#c9a24b', margin: '0 0 12px', lineHeight: 1.35 }}>
                  Painted-on clothing and stock skins may not line up. Use this mod&apos;s own skins and clothing.
                </div>
              )
            )}
          </>
        )}
        {textureOptions.length > 1 && (
          <>
            <label style={{ color: 'var(--muted)', fontSize: 12 }}>Skin texture</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '4px 0 12px' }}>
              {textureOptions.map((t) => (
                <button key={t.id} className="secondary" title={t.label} onClick={() => onTexture(t.id)} style={{ ...chip(textureSel === t.id), minWidth: 0, maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.label}</button>
              ))}
            </div>
          </>
        )}
        <label style={{ color: 'var(--muted)', fontSize: 12 }}>Skin</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
          {tones.map((t) => (
            <button key={t} className="secondary" title={t} onClick={() => onSkin(t)} style={chip(skin === t)}>{toneLabel(t)}</button>
          ))}
        </div>
        {zombieSkins.length > 0 && (
          <>
            <label style={{ color: '#9cc77a', fontSize: 12, display: 'block', marginTop: 12 }}>Zombie skin</label>
            {zombieSkins.length <= ZOMBIE_BUTTONS_MAX ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                {zombieSkins.map((z) => (
                  <button key={z} className="secondary" title={z} onClick={() => onSkin(z)} style={zChip(skin === z)}>{zombieLabel(z)}</button>
                ))}
              </div>
            ) : (
              <button className="secondary" onClick={() => setZModal(true)} style={{ ...zChip(zombieSelected), width: '100%', marginTop: 4, padding: '8px 12px' }}>
                Browse zombie skins ({zombieSkins.length}){zombieSelected ? `: ${zombieLabel(skin)}` : ''}
              </button>
            )}
          </>
        )}
      </div>
      {zModal && (
        <div onClick={() => setZModal(false)} style={{ position: 'fixed', inset: 0, background: '#000d', display: 'grid', placeItems: 'center', zIndex: 620, padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} className="card" style={{ maxWidth: 560, width: '100%', maxHeight: '82vh', overflow: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <b style={{ fontSize: 16, color: '#9cc77a' }}>Zombie skins <span style={{ color: 'var(--muted)', fontWeight: 400, fontSize: 12 }}>({zombieSkins.length})</span></b>
              <button className="secondary" onClick={() => setZModal(false)} aria-label="Close" style={{ width: 30, height: 30, padding: 0, display: 'grid', placeItems: 'center', flexShrink: 0 }}>✕</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(94px, 1fr))', gap: 8 }}>
              {zombieSkins.map((z) => (
                <button key={z} className="secondary" title={z} onClick={() => { onSkin(z); setZModal(false); }}
                  style={{ padding: 0, borderRadius: 8, overflow: 'hidden', border: `2px solid ${skin === z ? '#5a8a42' : 'var(--line)'}`, display: 'flex', flexDirection: 'column', cursor: 'pointer', background: '#0e0e12' }}>
                  <div style={{ aspectRatio: '1', width: '100%', background: '#0e0e12' }}><Thumb depKey={`skin:${z}`} getUrl={() => skinThumbUrl(z)} /></div>
                  <span style={{ fontSize: 10.5, padding: '4px 3px', color: skin === z ? '#9cc77a' : 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{zombieLabel(z)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* The hair/beard grid keeps a usable floor even when the pickers above stack up (body, texture,
          zombie skin). The wrapper's min-height is a reliable definite box (so the whole panel scrolls
          rather than squeezing the grid), and minRows floors the scroll area to 2 actual card rows at
          the current thumbnail size. */}
      <div style={{ flex: 1, minHeight: isMobile ? 240 : 340 }}>
        <AssetGrid<HairItem>
          key={kind}
          minRows={2}
          items={items}
          facetLabel="letters"
          active={(it) => it.name === selected}
          onPick={(it) => onPickPart(kind, it)}
          favActive={(it) => it.name !== 'None' && favs.has(favKey(kind, it.name))}
          onToggleFav={(it) => { if (it.name !== 'None') onToggleFav(kind, it.name); }}
          extraControls={(
            <>
              <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }} title="Hair or beard">
                <button className="secondary" onClick={() => setKind('hair')} style={seg(kind === 'hair')}>hair</button>
                <button className="secondary" onClick={() => setKind('beard')} style={seg(kind === 'beard')}>beard</button>
              </div>
              <ColorPicker value={color} onChange={(hex) => onRecolour(kind, hex)} title="Color"
                match={kind === 'beard' ? { on: matchBeard, onToggle: onToggleMatchBeard, label: 'Match hair colour' } : undefined} />
            </>
          )}
          renderThumb={(it) => it.name === 'None'
            ? <span style={{ color: 'var(--muted)', fontSize: 13 }}>None</span>
            : <Thumb depKey={`hair:${kind}:${it.name}:${gender}`} getUrl={() => thumbs.hair(it, kind, gender)} />} />
      </div>
    </div>
  );
}

// Modal: gallery of saved characters, each with a preview snapshot; save the current one, load or delete.
function PresetsModal({ presets, onClose, onSave, onLoad, onDelete, onDuplicate }: {
  presets: Record<string, CharPreset>;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
  onLoad: (preset: CharPreset) => void;
  onDelete: (name: string) => void;
  onDuplicate: (preset: CharPreset) => void;
}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const saved = Object.values(presets).sort((a, b) => a.name.localeCompare(b.name));
  const doSave = async () => { const n = name.trim(); if (!n || saving) return; setSaving(true); try { await onSave(n); setName(''); } finally { setSaving(false); } };
  const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '8px 10px', fontSize: 13 } as const;
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 640, maxWidth: '92vw', maxHeight: '84vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600 }}>Saved characters{saved.length ? ` (${saved.length})` : ''}</span>
          <span role="button" onClick={onClose} title="Close" style={{ cursor: 'pointer', color: 'var(--muted)' }}>✕</span>
        </div>
        <div style={{ padding: '12px 14px', display: 'flex', gap: 8, borderBottom: '1px solid var(--line)' }}>
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doSave(); }} placeholder="Name the current character…" style={{ ...input, flex: 1 }} />
          <button disabled={!name.trim() || saving} onClick={doSave} style={{ padding: '8px 16px' }}>{saving ? 'Saving…' : 'Save current'}</button>
        </div>
        <div style={{ padding: 14, overflow: 'auto' }}>
          {!saved.length
            ? <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '44px 12px', lineHeight: 1.6 }}>No saved characters yet.<br />Name your survivor above and hit <b>Save current</b>.</div>
            : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))', gap: 12 }}>
                {saved.map((p) => (
                  <div key={p.name} className="preset-card">
                    <button className="preset-thumb" onClick={() => onLoad(p)} title={`Load ${p.name}`}>
                      {p.thumb ? <img src={p.thumb} alt="" /> : <span className="preset-noimg">◈</span>}
                      <span className="preset-badge">{p.gender === 'female' ? 'F' : 'M'}</span>
                      <span className="preset-load">Load</span>
                    </button>
                    <div className="preset-foot">
                      <span className="preset-name" title={p.name}>{p.name}</span>
                      <button className="preset-del" title="Duplicate" onClick={() => onDuplicate(p)} style={{ color: 'var(--muted)' }}>⧉</button>
                      <button className="preset-del" title="Delete" onClick={() => onDelete(p.name)}>✕</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
        </div>
      </div>
    </div>
  );
}

// Modal: browse saved animation poses as a thumbnail gallery; save the current, load or delete.
function PosesModal({ poses, currentClip, clips, preview, onClose, onSave, onLoad, onDelete }: {
  poses: Record<string, PoseData>; currentClip: string | null;
  clips: { id: string; rel: string; format: string; name: string }[]; preview: ClipPreview;
  onClose: () => void;
  onSave: (name: string) => void; onLoad: (name: string) => void; onDelete: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  // Resolve a saved pose to a playable clip (+ its bone-delta edit) so its thumbnail can auto-play the edited motion on hover.
  const resolvePreview = (d: PoseData): { clip: { id: string; rel: string; format: string }; edit: PreviewEdit | null } | null => {
    let clip: { id: string; rel: string; format: string } | null = d.rel && d.format ? { id: d.id ?? d.rel, rel: d.rel, format: d.format } : null;
    if (!clip) { const m = clips.find((c) => c.name === d.clip || c.rel === d.clip); if (m) clip = { id: m.id, rel: m.rel, format: m.format }; }
    if (!clip) return null;
    const bones = d.bones || {};
    const ticks = Object.values(bones).flat().map((k) => k.tick);
    const lo = d.lo ?? (ticks.length ? Math.min(...ticks) : 0), hi = d.hi ?? (ticks.length ? Math.max(...ticks) : 1);
    const edit = Object.keys(bones).length ? { bones, lo, hi: hi > lo ? hi : lo + 1 } : null;
    return { clip, edit };
  };
  const list = Object.entries(poses).sort((a, b) => (b[1].saved || 0) - (a[1].saved || 0))
    .filter(([n, d]) => { const s = q.trim().toLowerCase(); return !s || n.toLowerCase().includes(s) || (d.clip || '').toLowerCase().includes(s); });
  const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '8px 10px', fontSize: 13 } as const;
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 680, maxWidth: '92vw', maxHeight: '84vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600 }}>Saved poses{Object.keys(poses).length ? ` (${Object.keys(poses).length})` : ''}</span>
          <span role="button" onClick={onClose} title="Close" style={{ cursor: 'pointer', color: 'var(--muted)' }}>✕</span>
        </div>
        <div style={{ padding: '12px 14px', display: 'flex', gap: 8, borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { onSave(name.trim()); setName(''); } }} placeholder="Name the current pose..." style={{ ...input, flex: 1, minWidth: 160 }} />
          <button disabled={!name.trim()} onClick={() => { onSave(name.trim()); setName(''); }} style={{ padding: '8px 16px' }}>Save current</button>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search..." style={{ ...input, width: 160 }} />
        </div>
        <div style={{ padding: 14, overflow: 'auto' }}>
          {!list.length
            ? <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '44px 12px', lineHeight: 1.6 }}>{Object.keys(poses).length ? 'No poses match your search.' : <>No saved poses yet.<br />Edit an animation, name it above and hit <b>Save current</b> (Ctrl+S).</>}</div>
            : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))', gap: 12 }}>
                {list.map(([n, d]) => (
                  <div key={n} style={{ display: 'flex', flexDirection: 'column', border: `1px solid ${d.clip && d.clip === currentClip ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 8, overflow: 'hidden', background: '#0e0e12' }}>
                    <button onClick={() => { onLoad(n); onClose(); }} title={`Load ${n}`}
                      onMouseEnter={(e) => { const p = resolvePreview(d); if (!p) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); preview.play(p.clip, { left: r.left, top: r.top, width: r.width, height: r.height }, p.edit); }}
                      onMouseLeave={() => preview.stop()}
                      style={{ position: 'relative', padding: 0, border: 'none', cursor: 'pointer', aspectRatio: '0.76', background: '#1b1d24', display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
                      {d.thumb ? <img src={d.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ color: 'var(--muted)', fontSize: 24 }}>&#9672;</span>}
                    </button>
                    <div style={{ padding: '5px 7px', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 11.5, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={n}>{n}</div>
                        <div style={{ fontSize: 9.5, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.clip || ''}>{(d.clip || '').replace(/^Bob_/, '') || 'pose'}</div>
                      </div>
                      <button className="secondary" onClick={() => onDelete(n)} title="Delete" style={{ flexShrink: 0, padding: '2px 6px', fontSize: 11, borderRadius: 5, border: '1px solid var(--line)', color: 'var(--muted)' }}>✕</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
        </div>
      </div>
    </div>
  );
}

// Modal: pick the Zomboid saves folder, list saves + their character, import a look.
const relTime = (ms: number) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return 'just now';
  const m = s / 60; if (m < 60) return `${Math.round(m)} min ago`;
  const h = m / 60; if (h < 24) return `${Math.round(h)} hr ago`;
  const d = h / 24; if (d < 30) return `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'} ago`;
  const mo = d / 30; if (mo < 12) return `${Math.round(mo)} month${Math.round(mo) === 1 ? '' : 's'} ago`;
  return `${Math.round(mo / 12)} yr ago`;
};

type GroupPhotoOptions = { text: string; max: number; seed: string; scatter: number; layout: CrowdLayout; poses: PoseChoice[]; downDeg: number; fill: number; aspect: number };
type ArrangeOptions = { seed: string; scatter: number; layout: CrowdLayout; fill: number; reframe: boolean };
type CrowdFrame = { downDeg?: number; yawDeg?: number; fill?: number };
// Layout and poses draw from separate streams, so re-rolling the scatter never changes anyone's pose.
const layoutRng = (seed: string, scatter: number) => rng(seedOf(`${seed}|layout|${scatter}`));
type GroupPhotoPrefs = { max: number; seed: string; scatter: number; layout: CrowdLayout; downDeg: number; fill: number; aspect: number; keepFramed: boolean; picked: Record<string, { use: boolean; armed: boolean }>; clipIds: string[] };
// A crowd pool entry that is a plain animation rather than a saved pose: `clip:<clip id>`.
const CROWD_CLIP = 'clip:';
const HOLDING_CLIP = /rifle|_2h|2handed|hgun|handgun|pistol|shotgun|aim|spear|bat\b|axe|knife|weapon|holding|carry/i;
const GROUP_PREFS_KEY = 'pz-group-photo';
const GROUP_PREFS_BASE: GroupPhotoPrefs = { max: 100, seed: 'plz', scatter: 0, layout: { ...DEFAULT_LAYOUT }, downDeg: 18, fill: 0.92, aspect: 3, keepFramed: true, picked: {}, clipIds: [] };

// Side panel (no backdrop, so the crowd stays in view): build a crowd from a crowd file, then re-arrange it live.
function GroupPhotoModal({ poses, clips, poseItems, renderPoseThumb, onClose, onBuild, onAdd, sceneNames, onFrame, cam, picking, people, onArrange, onRepose }: {
  poses: Record<string, PoseData>; clips: Clip[]; poseItems: AnimClipItem[]; renderPoseThumb: (it: AnimClipItem) => ReactNode; onClose: () => void; onBuild: (o: GroupPhotoOptions) => Promise<string>; onAdd: (o: GroupPhotoOptions & { reframe: boolean }) => Promise<string>; sceneNames: string[]; onFrame: (o: CrowdFrame) => void;
  cam: CameraCtl; picking: boolean;
  people: number; onArrange: (o: ArrangeOptions) => void; onRepose: (o: { seed: string; poses: PoseChoice[]; roll: number }) => Promise<string>;
}) {
  const canArrange = people > 0;
  const [roll, setRoll] = useState(0);
  const [prefs, setPrefs] = useState<GroupPhotoPrefs>(() => {
    try { const raw = localStorage.getItem(GROUP_PREFS_KEY); if (raw) { const p = JSON.parse(raw) as Partial<GroupPhotoPrefs>; const picked = p.picked ?? {}; return { ...GROUP_PREFS_BASE, ...p, layout: { ...GROUP_PREFS_BASE.layout, ...p.layout }, picked, clipIds: (p.clipIds ?? []).filter((id) => picked[CROWD_CLIP + id]?.use !== false) }; } } catch { /* defaults */ }
    return GROUP_PREFS_BASE;
  });
  useEffect(() => { try { localStorage.setItem(GROUP_PREFS_KEY, JSON.stringify(prefs)); } catch { /* per-viewer convenience only */ } }, [prefs]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const parsed = useMemo(() => parseCrowdFile(text), [text]);
  const clipById = useMemo(() => new Map(clips.map((c) => [c.id, c])), [clips]);
  const poseKey = (it: AnimClipItem) => (it.savedPose ? it.savedPose.name : CROWD_CLIP + it.id);
  const labelOf = (n: string) => (n.startsWith(CROWD_CLIP) ? clipById.get(n.slice(CROWD_CLIP.length))?.name ?? n : n);
  const [posesOpen, setPosesOpen] = useState(false);
  const pickedSet = useMemo(() => { const have = new Set(poseItems.map(poseKey)); return new Set([...Object.keys(poses).filter((n) => prefs.picked[n]?.use), ...prefs.clipIds.map((id) => CROWD_CLIP + id)].filter((k) => have.has(k))); }, [poseItems, poses, prefs.picked, prefs.clipIds]);
  const armedByDefault = (n: string) => (n.startsWith(CROWD_CLIP) ? HOLDING_CLIP.test(clipById.get(n.slice(CROWD_CLIP.length))?.name ?? '') : !!poses[n]?.grips?.length);
  const armedOf = useMemo(() => (n: string) => prefs.picked[n]?.armed ?? armedByDefault(n), [prefs.picked, poses, clipById]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPosesPicked = (keys: string[], on: boolean) => setPrefs((p) => {
    const picked = { ...p.picked }, ids = new Set(p.clipIds);
    for (const k of keys) {
      if (k.startsWith(CROWD_CLIP)) { if (on) ids.add(k.slice(CROWD_CLIP.length)); else ids.delete(k.slice(CROWD_CLIP.length)); }
      else picked[k] = { use: on, armed: picked[k]?.armed ?? armedByDefault(k) };
    }
    return { ...p, picked, clipIds: [...ids] };
  });
  const setPosesArmed = (keys: string[], on: boolean) => setPrefs((p) => {
    const picked = { ...p.picked };
    for (const k of keys) {
      const clip = k.startsWith(CROWD_CLIP);
      if (clip && on === armedByDefault(k)) delete picked[k]; // only a changed animation is stored: there are thousands
      else picked[k] = { use: clip ? true : !!picked[k]?.use, armed: on };
    }
    return { ...p, picked };
  });
  const setLayout = (k: keyof CrowdLayout, v: number) => setPrefs((p) => ({ ...p, layout: { ...p.layout, [k]: v } }));
  const chosen = poseItems.map(poseKey).filter((k) => pickedSet.has(k));
  const loadFile = async (f: File | undefined) => { if (f) setText(await f.text()); };
  const build = async () => {
    setBusy(true); setMsg('Building… this loads every survivor one by one.');
    try { setMsg(await onBuild({ text, max: prefs.max, seed: prefs.seed, scatter: prefs.scatter, layout: prefs.layout, downDeg: prefs.downDeg, fill: prefs.fill, aspect: prefs.aspect, poses: chosen.map((n) => ({ name: n, armed: armedOf(n) })) })); }
    catch (e) { setMsg('error: ' + (e as Error).message); }
    finally { setBusy(false); }
  };
  const absent = useMemo(() => { const have = new Set(sceneNames); return parsed.entries.slice(0, Math.max(1, prefs.max)).filter((e) => !have.has(e.account)); }, [parsed, sceneNames.join('\n'), prefs.max]); // eslint-disable-line react-hooks/exhaustive-deps
  const addAbsent = async () => {
    setBusy(true); setMsg(`Adding ${absent.length}… nobody else is rebuilt.`);
    try { setMsg(await onAdd({ text, max: prefs.max, seed: prefs.seed, scatter: prefs.scatter, layout: prefs.layout, downDeg: prefs.downDeg, fill: prefs.fill, aspect: prefs.aspect, reframe: prefs.keepFramed, poses: chosen.map((n) => ({ name: n, armed: armedOf(n) })) })); }
    catch (e) { setMsg('error: ' + (e as Error).message); }
    finally { setBusy(false); }
  };
  const repose = async (nextRoll: number) => {
    setRoll(nextRoll); setBusy(true); setMsg('Re-posing… every survivor reloads its animation.');
    try { setMsg(await onRepose({ seed: prefs.seed, roll: nextRoll, poses: chosen.map((n) => ({ name: n, armed: armedOf(n) })) })); }
    catch (e) { setMsg('error: ' + (e as Error).message); }
    finally { setBusy(false); }
  };
  // Live re-arrange, at most once per frame while a slider is dragged. Opening the panel must not move a hand-placed scene.
  const arrangeRef = useRef(onArrange); arrangeRef.current = onArrange;
  const arrangeKey = JSON.stringify([prefs.seed, prefs.scatter, prefs.layout, prefs.keepFramed]);
  const openedKey = useRef<string | null>(arrangeKey);
  useEffect(() => {
    if (arrangeKey === openedKey.current) return;
    openedKey.current = null;
    if (!canArrange || busy) return;
    const id = requestAnimationFrame(() => arrangeRef.current({ seed: prefs.seed, scatter: prefs.scatter, layout: prefs.layout, fill: prefs.fill, reframe: prefs.keepFramed }));
    return () => cancelAnimationFrame(id);
  }, [canArrange, busy, prefs.seed, prefs.scatter, prefs.layout, prefs.keepFramed]);
  // The fill is the camera's alone: it re-fits, and must not re-lay a crowd someone placed by hand.
  const fillSeen = useRef(prefs.fill);
  useEffect(() => {
    if (fillSeen.current === prefs.fill) return;
    fillSeen.current = prefs.fill;
    if (canArrange && !busy) onFrame({ fill: prefs.fill });
  }, [prefs.fill]); // eslint-disable-line react-hooks/exhaustive-deps
  // With keep framed on the fit owns distance and target, so a change of angle or lens is followed by a new fit.
  const crowdCam: CameraCtl = {
    ...cam,
    set: (patch, opt) => {
      cam.set(patch, opt);
      if (patch.pitch != null) setPrefs((p) => ({ ...p, downDeg: patch.pitch! }));
      if (prefs.keepFramed && canArrange && (patch.yaw != null || patch.pitch != null || patch.roll != null || patch.lens !== undefined)) onFrame({ fill: prefs.fill });
    },
    fit: () => onFrame({ fill: prefs.fill }),
    applyView: (v) => { cam.applyView(v); setPrefs((p) => ({ ...p, downDeg: v.shot.pitch })); },
  };

  const lay = { ...DEFAULT_LAYOUT, ...prefs.layout };
  const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '5px 7px', fontSize: 12.5, width: '100%', boxSizing: 'border-box' } as const;
  const num = (label: string, value: number, set: (v: number) => void, step: number, title: string) => (
    <label title={title} style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--muted)' }}>{label}
      <input type="number" value={value} step={step} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) set(v); }} style={input} />
    </label>
  );
  const slider = (label: string, value: number, min: number, max: number, step: number, set: (v: number) => void, title: string, unit = '') => (
    <label title={title} style={{ display: 'grid', gridTemplateColumns: '96px 1fr 52px', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--muted)', opacity: canArrange ? 1 : 0.45 }}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={!canArrange || busy} onChange={(e) => set(Number(e.target.value))} />
      <span style={{ textAlign: 'right', color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{+value.toFixed(2)}{unit}</span>
    </label>
  );
  const section = { borderTop: '1px solid var(--line)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 } as const;
  return (
    <div style={{ position: 'fixed', top: 72, right: 16, width: 400, maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 96px)', zIndex: 400, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 10px 30px #00000080' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontWeight: 600 }}>Group photo</span>
        {!busy && <span role="button" onClick={onClose} title="Close" style={{ cursor: 'pointer', color: 'var(--muted)' }}>✕</span>}
      </div>
      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, overflow: 'auto', minHeight: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label className="secondary" style={{ padding: '6px 11px', border: '1px solid var(--line)', borderRadius: 6, cursor: 'pointer', fontSize: 12.5, whiteSpace: 'nowrap' }}>
            Choose crowd file…
            <input type="file" accept=".txt,text/plain" style={{ display: 'none' }} onChange={(e) => void loadFile(e.target.files?.[0])} />
          </label>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{parsed.entries.length ? `${parsed.entries.length} looks${parsed.skipped ? `, ${parsed.skipped} unreadable` : ''}` : 'or paste the codes below'}</span>
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={'one look code per line, best first\naccount<TAB>score<TAB>PZSS1;…'} spellCheck={false} rows={2} style={{ ...input, fontFamily: 'ui-monospace, monospace', resize: 'vertical' }} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {num('People', prefs.max, (v) => setPrefs((p) => ({ ...p, max: Math.max(1, Math.round(v)) })), 1, 'How many from the top of the file')}
          {num('Aspect (w/h)', prefs.aspect, (v) => setPrefs((p) => ({ ...p, aspect: Math.max(0, v) })), 0.1, 'Width over height, 0 keeps the current shape')}
          <label title="Same file and seed, same photo" style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--muted)' }}>Seed
            <input value={prefs.seed} onChange={(e) => setPrefs((p) => ({ ...p, seed: e.target.value }))} style={input} />
          </label>
        </div>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Poses ({chosen.length} picked)</div>
          <div style={{ color: 'var(--muted)', fontSize: 11, marginBottom: 6, lineHeight: 1.45 }}>Each person gets a random ticked pose. People holding items get "holding" poses when there are any.</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="secondary" disabled={busy} onClick={() => setPosesOpen(true)} style={{ padding: '6px 11px' }}>Choose poses…</button>
            <span style={{ flex: 1, fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={chosen.map(labelOf).join(', ')}>{chosen.length ? chosen.slice(0, 4).map(labelOf).join(', ') + (chosen.length > 4 ? ` +${chosen.length - 4} more` : '') : 'none picked, everyone idles'}</span>
          </div>
          {posesOpen && <PosePickerModal<AnimClipItem> items={poseItems} keyOf={poseKey} picked={pickedSet} armed={armedOf} onPick={setPosesPicked} onArm={setPosesArmed} renderThumb={renderPoseThumb} onClose={() => setPosesOpen(false)} />}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
            <button className="secondary" disabled={busy || !people} onClick={() => void repose(roll)} title="Repose the current crowd" style={{ padding: '6px 11px' }}>Apply to current crowd</button>
            <button className="secondary" disabled={busy || !people || !chosen.length} onClick={() => void repose(roll + 1)} title="Shuffle poses, nobody moves" style={{ padding: '6px 11px' }}>New poses</button>
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>{people ? `${people} in the scene` : ''}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, fontSize: 11, color: 'var(--muted)' }}>Replaces the current scene. Save your project first.</span>
          {people > 1 && absent.length > 0 && absent.length < parsed.entries.length && <button className="secondary" onClick={() => void addAbsent()} disabled={busy} title={`Add at the back: ${absent.map((e) => e.account).join(', ')}`} style={{ padding: '7px 12px', whiteSpace: 'nowrap' }}>Add {absent.length} missing</button>}
          <button onClick={() => void build()} disabled={busy || !parsed.entries.length} style={{ padding: '7px 16px' }}>{busy ? 'Building…' : `Build ${Math.min(prefs.max, parsed.entries.length) || ''} survivors`}</button>
        </div>
        {msg && <div style={{ fontSize: 12, color: msg.startsWith('error') ? '#ff8a8a' : 'var(--muted)', lineHeight: 1.45 }}>{msg}</div>}

        <div style={section}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, flex: 1 }}>Arrange</span>
            <label style={{ fontSize: 11.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }} title="Refit the camera after each change">
              <input type="checkbox" checked={prefs.keepFramed} onChange={(e) => setPrefs((p) => ({ ...p, keepFramed: e.target.checked }))} />keep framed
            </label>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.45 }}>
            {canArrange ? 'Any change here replaces hand-placed spots.' : 'Build a crowd or add survivors first.'}
          </div>
          {slider('Rows', lay.rows, 1, 20, 1, (v) => setLayout('rows', v), 'Best ranked stand in front')}
          {slider('Spacing', lay.spacing, 0.2, 1.5, 0.01, (v) => setLayout('spacing', v), 'Side gap, under 0.5 overlaps', ' m')}
          {slider('Row depth', lay.rowDepth, 0.2, 1.5, 0.01, (v) => setLayout('rowDepth', v), 'Gap between rows', ' m')}
          {slider('Stagger', lay.stagger!, 0, 1, 0.01, (v) => setLayout('stagger', v), 'Shift every other row sideways')}
          {slider('Curve', lay.curve!, 0, 1.5, 0.01, (v) => setLayout('curve', v), 'Bend rows into an arc')}
          {slider('Riser', lay.rise, 0, 0.5, 0.01, (v) => setLayout('rise', v), 'Height step per row', ' m')}
          {slider('Scatter', lay.jitter, 0, 0.6, 0.01, (v) => setLayout('jitter', v), 'Random offset from the grid')}
          {slider('Turn', lay.turnDeg, 0, 60, 1, (v) => setLayout('turnDeg', v), 'Random turn per person', '°')}
          {slider('Face camera', lay.faceCamera!, 0, 1, 0.01, (v) => setLayout('faceCamera', v), '0 faces ahead, 1 faces the camera')}
          {slider('Rotation', lay.yawDeg!, -180, 180, 1, (v) => setLayout('yawDeg', v), 'Turn the whole crowd', '°')}
          {slider('Move X', lay.offsetX!, -10, 10, 0.05, (v) => setLayout('offsetX', v), 'Slide the crowd sideways', ' m')}
          {slider('Move Z', lay.offsetZ!, -10, 10, 0.05, (v) => setLayout('offsetZ', v), 'Slide the crowd forward or back', ' m')}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="secondary" disabled={!canArrange || busy} onClick={() => setPrefs((p) => ({ ...p, scatter: p.scatter + 1 }))} title="Reroll scatter and turns" style={{ padding: '6px 11px' }}>New scatter</button>
            <button className="secondary" disabled={!canArrange || busy} onClick={() => setPrefs((p) => ({ ...p, layout: { ...DEFAULT_LAYOUT } }))} style={{ padding: '6px 11px' }}>Reset layout</button>
          </div>
        </div>

        <div style={section}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, flex: 1 }}>Camera</span>
            <button className="secondary" disabled={!canArrange || busy} onClick={() => { cam.set({ yaw: 0, pitch: GROUP_PREFS_BASE.downDeg, roll: 0 }); setPrefs((p) => ({ ...p, downDeg: GROUP_PREFS_BASE.downDeg, fill: GROUP_PREFS_BASE.fill })); onFrame({ fill: GROUP_PREFS_BASE.fill }); }} title="Front, 18° down, fitted to the crowd" style={{ padding: '5px 9px', fontSize: 12 }}>Front view</button>
            <button className="secondary" disabled={!canArrange || busy} onClick={() => onFrame({ fill: prefs.fill })} title="Refit the camera to the crowd" style={{ padding: '5px 9px', fontSize: 12 }}>Re-frame</button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.45 }}>
            {prefs.keepFramed ? 'Distance and aim follow the crowd.' : 'Camera is fully manual.'}
          </div>
          {slider('Frame fill', prefs.fill, 0.5, 1, 0.01, (v) => setPrefs((p) => ({ ...p, fill: v })), 'How much of the frame the crowd fills')}
          <CameraPanel cam={crowdCam} picking={picking} solved={prefs.keepFramed && canArrange} />
        </div>
      </div>
    </div>
  );
}

function ImportModal({ onClose, onImport }: { onClose: () => void; onImport: (p: ParsedChar) => Promise<void> }) {
  const [saves, setSaves] = useState<SaveEntry[] | null>(null);
  const [joinedServers, setJoinedServers] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'recent' | 'name' | 'save'>('recent');
  const [needReconnect, setNeedReconnect] = useState<FileSystemDirectoryHandle | null>(null);
  const [code, setCode] = useState('');
  const [codeErr, setCodeErr] = useState('');
  const scan = async (dir: FileSystemDirectoryHandle) => {
    setBusy('Scanning saves…');
    try {
      const d = await discoverSaves(dir);
      setSaves(d.entries); setJoinedServers(d.joinedServers);
      setBusy(d.entries.length ? '' : 'No saves with a character were found in that folder.');
    } catch (e) { setBusy('error: ' + (e as Error).message); }
  };
  const importCode = async () => {
    const parsed = parseLookCode(code);
    if (!parsed.ok) { setCodeErr(parsed.warnings.join('. ')); return; }
    setCodeErr('');
    try { await onImport(parsed); onClose(); }
    catch (e) { setCodeErr('error applying the look: ' + (e as Error).message); }
  };
  // remember the Zomboid folder for the session: auto-scan if we still have permission, else offer a one-click reconnect
  useEffect(() => {
    (async () => {
      const h = await loadDir(SAVES_KEY);
      if (!h) return;
      if (await hasPermission(h)) scan(h); else setNeedReconnect(h);
    })();
  }, []);
  const reconnect = async () => {
    if (!needReconnect) return;
    if (await requestPermission(needReconnect)) { setNeedReconnect(null); scan(needReconnect); }
    else setBusy('Permission denied.');
  };
  const pick = async () => {
    setBusy('Opening folder…');
    try {
      const dir = await pickDirectory('pz-saves');
      if (!dir) { setBusy(''); return; } // cancelled
      await saveDir(SAVES_KEY, dir); setNeedReconnect(null);
      await scan(dir);
    } catch (e) { setBusy('error: ' + (e as Error).message); }
  };
  const doImport = async (entry: SaveEntry) => {
    setBusy('Reading ' + entry.name + '…');
    try { const parsed = await importCharacter(entry); await onImport(parsed); onClose(); }
    catch (e) { setBusy('error reading save: ' + (e as Error).message); }
  };
  const shown = useMemo(() => {
    if (!saves) return [];
    const f = q.trim().toLowerCase();
    const rows = f ? saves.filter((s) => (s.name + ' ' + s.save + ' ' + s.mode + ' ' + (s.username ?? '')).toLowerCase().includes(f)) : saves.slice();
    rows.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'save' ? (a.mode.localeCompare(b.mode) || b.save.localeCompare(a.save)) : b.lastModified - a.lastModified);
    return rows;
  }, [saves, q, sort]);
  const row = { display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', margin: '4px 0', borderRadius: 6 } as const;
  const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', fontSize: 12.5 } as const;
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 540, maxWidth: '92vw', maxHeight: '82vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600 }}>Import character look from a save</span>
          <span role="button" onClick={onClose} title="Close" style={{ cursor: 'pointer', color: 'var(--muted)' }}>✕</span>
        </div>
        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {needReconnect && !saves && (
              <button onClick={reconnect} style={{ padding: '8px 14px' }}>Reconnect “{needReconnect.name}”</button>
            )}
            <button className="secondary" onClick={pick} style={{ padding: '8px 14px', background: saves || needReconnect ? 'var(--panel)' : 'var(--accent)', color: saves || needReconnect ? 'var(--text)' : '#fff' }}>{saves || needReconnect ? 'Choose another folder' : 'Choose your Zomboid folder…'}</button>
            {saves && saves.length > 0 && (
              <>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${saves.length} characters…`} style={{ ...input, flex: '1 1 140px', minWidth: 120 }} />
                <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} style={input} title="Sort">
                  <option value="recent">Last played</option>
                  <option value="name">Character name</option>
                  <option value="save">Save</option>
                </select>
              </>
            )}
          </div>
          {!saves && <div style={{ color: 'var(--muted)', fontSize: 11, margin: '8px 0 4px' }}>Pick your Zomboid folder (usually in Documents) or its Saves folder. Nothing is uploaded.</div>}
          {busy && <div style={{ color: 'var(--muted)', fontSize: 13, padding: '6px 2px' }}>{busy}</div>}
          <div style={{ overflow: 'auto', marginTop: 8, minHeight: 0 }}>
            {shown.map((s, i) => (
              <button key={i} className="secondary" onClick={() => doImport(s)} style={row}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontSize: 13, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</span>
                  {s.isDead && <span style={{ fontSize: 10.5, color: 'var(--muted)', border: '1px solid var(--line)', borderRadius: 4, padding: '0 5px', flexShrink: 0 }}>dead</span>}
                  <span style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>{relTime(s.lastModified)}</span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.mode} · {s.save}{s.username ? ` · ${s.username}` : ''} · v{s.worldVersion}</div>
              </button>
            ))}
            {saves && saves.length > 0 && !shown.length && <div style={{ color: 'var(--muted)', fontSize: 13, padding: 12, textAlign: 'center' }}>No saves match “{q}”.</div>}
            {saves && joinedServers.length > 0 && !q && (
              <div style={{ color: 'var(--muted)', fontSize: 11.5, padding: '8px 2px', lineHeight: 1.45 }}>
                You also joined {joinedServers.length === 1 ? 'a server' : `${joinedServers.length} servers`} ({joinedServers.slice(0, 3).join(', ')}{joinedServers.length > 3 ? ` +${joinedServers.length - 3} more` : ''}). Server characters aren't on your PC, so use a look code below.
              </div>
            )}
          </div>
          <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 10 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Playing on someone else's server?</div>
            <div style={{ color: 'var(--muted)', fontSize: 11, marginBottom: 6, lineHeight: 1.45 }}>Needs the Survivor Studio Export mod on the server. In game, open Info (C), press “Copy look for Survivor Studio” and paste the code here.</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={code} onChange={(e) => { setCode(e.target.value); setCodeErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) void importCode(); }} placeholder="PZSS1;…" spellCheck={false} style={{ ...input, flex: 1, minWidth: 0, fontFamily: 'ui-monospace, monospace' }} />
              <button onClick={() => void importCode()} disabled={!looksLikeLookCode(code)} style={{ padding: '6px 14px' }}>Import</button>
            </div>
            {codeErr && <div style={{ color: '#ff8a8a', fontSize: 11.5, marginTop: 6 }}>{codeErr}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
