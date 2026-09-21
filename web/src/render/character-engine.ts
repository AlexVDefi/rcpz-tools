// Imperative character engine: renderer + scene + rigs, plus dress/arm/animate. Faithful
// browser port of src/characterApp/character.js's equip logic, driven by the async
// resolve* fns (which return glb/png BYTES) and the Canvas body compositor. The React
// viewer creates one of these and calls its methods; all Three.js lives here.
import { resolveBody, resolveSkinTexture, resolveClip, resolveClipSource, resolveClothing, resolveHeldItem, resolveHairStyle, resolveAttachmentPart } from '@shared/character-core.js';
import { THREE, makeSkinnedMaterial, makeMaterial, CHAR_LIGHTING, partMatrix, makeOrbit } from './three-core';
import { glbToGltf, isolateSubMesh, bytesToTexture, sourceToTexture } from './loaders';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { normaliseClip, retargetAttachments, boneRestMap, normalizeClothingRig, captureSkeletonBind, type SkeletonBind } from './anim';
import { applyDelta, applyTranslationDelta, applyRotTimeline, applyPosTimeline, renameSet, appDeltaToX, appPosToX, clipTickSpan, clipFrameTicks, scaleSetTicks, trimSetEnd, ticksPerSecond } from '../anim-edit/xedit';
import { composeBody } from './canvas-image-ops';
import { RigSet } from './rigset';
import type { Worklist, WorklistItem, WorklistStatus } from '../anim-worklist';

export interface Ctx { resolver: unknown; converter: unknown; }
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);
// The rigs face -Z at facing 0 and setFacing negates compass degrees, so travel yaw needs a half turn.
const FORWARD_BIAS = Math.PI;
function catmullRom(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, u: number) {
  const u2 = u * u, u3 = u2 * u;
  const c = (a0: number, a1: number, a2: number, a3: number) =>
    0.5 * ((2 * a1) + (-a0 + a2) * u + (2 * a0 - 5 * a1 + 4 * a2 - a3) * u2 + (-a0 + 3 * a1 - 3 * a2 + a3) * u3);
  return new THREE.Vector3(c(p0.x, p1.x, p2.x, p3.x), c(p0.y, p1.y, p2.y, p3.y), c(p0.z, p1.z, p2.z, p3.z));
}
type Clip = { id: string; name: string; format: string; rel: string };
type BoneKey = { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean }; // one app-space delta keyframe; auto = an auto-propagated pin key (applied to the pose but hidden from the dopesheet)
type EditSnap = { keys: BoneKey[] | null; pending: { rot: THREE.Quaternion; pos: THREE.Vector3 } | null }; // undo snapshot of a bone's edit state
type HandleRole = 'ik' | 'pole' | 'aim' | 'move' | 'free';
type Handle = { bone: string; role: HandleRole; chain?: string[] };
// A co-selected pose node riding along with the grabbed one: everything needed to re-solve it toward
// (its grab-time position + the grab's world delta), so a multi-selection moves as one rigid group.
type SecDrag = { bone: string; role: HandleRole; chain?: string[]; affected: string[]; p0: THREE.Vector3; l1: number; l2: number; pole0?: THREE.Vector3; axis0?: THREE.Vector3; handTarget?: THREE.Vector3; endQuat?: THREE.Quaternion; tip0?: THREE.Vector3 };
type SerKey = { tick: number; rot: [number, number, number, number]; pos: [number, number, number] }; // JSON-serialisable keyframe
type ProjEntry = { clip: Clip; keys: Map<string, BoneKey[]>; lengthScale: number; clipEnd: number | null; editedAt: number }; // one clip's stored edits
// The cross-clip transfer clipboard. `nodes` is what the user picked (handles, with the bones each one
// drives) so the UI can talk in "R hand" rather than three Bip01 names; `keys` carries the data.
type NodeXfer = {
  clip: string; tick: number; span: [number, number];
  nodes: { bone: string; label: string; bones: string[]; animated: boolean }[];
  keys: Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3; keys: BoneKey[] }>;
};
export type AnimProject = { version: 1; clips: { rel: string; name: string; format: string; id?: string; lengthScale?: number; clipEnd?: number | null; editedAt?: number; bones: Record<string, SerKey[]> }[]; setDeltas: { match: string; bones: Record<string, SerKey[]> }[]; worklist?: Worklist | null };

interface Equip { kind: string; maskTextures: Uint8Array[]; baseTextures: Uint8Array[]; tint: number[] | null; hatCategory: string | null; layer: number; }
type Socket = { offset: number[]; rotate: number[]; scale?: number };
// A body attachment location's transform (shared/attachments.js): a target bone + the PZ-space
// offset/rotate/scale that positions the item there (bat on back, gun in holster, ...).
export type BodyTransform = { bone: string; offset: number[]; rotate: number[]; scale?: number };
// A held item descriptor as far as body-attaching needs it (what resolveHeldItem reads + its sockets).
export type BodyAttachItem = { name: string; mesh: string; texture?: string; scale?: number; prop?: string; allAttachments?: Record<string, Socket> };
// One weapon-part option from a held item's attachSlots (shared/character-core.js).
export type AttachOption = { partName: string; mesh: string; texture?: string; parentAttachment: Socket; selfAttachment: Socket | null };
// `gripMatrix` is the item's authored attachment offset in the hand (Bone x A_parent x A_self), kept
// so the world-size exemption can be re-composed in front of it whenever the character is resized.
type HeldEntry = { holder: THREE.Object3D; prop: string; item: { name: string }; gunObj: THREE.Object3D; gripMatrix: THREE.Matrix4; parts: Map<string, THREE.Object3D>; attachSel: Map<string, AttachOption> };

type IsoCam = THREE.OrthographicCamera & { __aspect?: number };
// The scene-builder brush: a flat floor/rug (de-sheared texture) or a standing object (full sprite
// texture + its authored px size, rendered as a camera-facing billboard).
// kind 'object' covers both walls and furniture (identical billboard render); `objectSlot` decides how it
// stacks in a cell - walls accumulate (a corner is two walls) and never get displaced by furniture, which
// has its own single slot. `name` lets a re-placed wall replace its own copy instead of stacking duplicates.
// `parts` are extra standing sprites at cell offsets (dx,dy) from the anchor - a 2-tile couch or 2x2 bed
// places them all together in one action, and the ghost previews all of them.
export type TileBrushPart = { tex: THREE.Texture; fullW: number; fullH: number; dx: number; dy: number; name?: string };
export type TileBrush = { tex: THREE.Texture; kind: 'floor' | 'rug' | 'object'; objectSlot?: 'wall' | 'furniture'; name?: string; fullW?: number; fullH?: number; parts?: TileBrushPart[] };
// One grid cell's stacked contents. walls + furniture are ordered lists (a corner is two walls, a lamp
// stacks on a table). A snapshot is a shallow copy of this (mesh refs kept alive) for undo/redo.
type Cell = { floor?: THREE.Mesh; rug?: THREE.Mesh; walls: THREE.Mesh[]; furniture: THREE.Mesh[] };
// A placed 3D prop: its object, model scale, per-mesh original UVs (to re-bake a UV fix from), and its
// per-prop UV fix (flip U / flip V / rotate) for the rare mesh whose texture maps wrong.
export type PropXf = { flipU: boolean; flipV: boolean; rot: number };
// "Sticky" attachment: the prop follows a moving target each frame at a fixed target-local offset.
//  - 'bone': follows a character skeleton bone (e.g. cigarette on the head) - moves with animation/facing.
//  - 'prop': follows another placed prop (moves when that prop is moved/rotated/scaled).
// (grounded/floor = no attachment at all -> attach:null.) offset = targetWorld^-1 * propWorld at attach time.
// `charScale` is the character size the offset was baked at: a bone offset is expressed in the scaled
// rig's frame, so a later resize must not drag the prop's own size along with the body.
type PropAttach = { kind: 'bone' | 'prop'; boneName?: string; actorId?: string; targetObj?: THREE.Object3D | null; offset: THREE.Matrix4; charScale: number };
type PlacedProp = {
  id: string;        // stable per-prop id (for save/load links between a prop and its sticky-target prop)
  obj: THREE.Object3D; baseScale: number; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[]; uvXf: PropXf;
  sticky: boolean;   // armed: the next drag-release attaches to the surface under it
  align: boolean;    // orient to the surface normal on attach (vs keep current rotation)
  attach: PropAttach | null;
  parts?: Map<string, THREE.Object3D>;   // weapon-part attachments (scope/canon/...) mounted on this prop: slot -> holder
  attachSel?: Map<string, AttachOption>; // slot -> chosen option (for highlight + duplicate)
  posKeys?: PosKey[];                    // scene-timeline position keys; an attached prop follows its target instead
  home?: THREE.Vector3;                  // authored position the keys are relative to
};
// Serialized placed prop (into a preset). The mesh is NOT stored - it's re-resolved from `item` on load, so
// presets stay small. Sticky-attach keeps the exact follow offset (16-float matrix) + a bone name / target id.
export type PropSave = {
  item: string; id: string; pos: number[]; quat: number[]; scl: number[]; uvXf: PropXf; sticky: boolean; align: boolean;
  attach: null | { kind: 'bone'; boneName: string; actorId?: string; offset: number[] } | { kind: 'prop'; targetId: string; offset: number[] };
  attachments: { slot: string; partName: string }[];
};
// One resolved weapon-part to re-mount on load (React resolves the option from the item's slots by part name).
export type SavedPropAttachment = { slot: string; option: AttachOption };
// A serialized placed tile: cell + tile name + which slot. The texture is re-resolved from the name on load.
export type TileSave = { gx: number; gy: number; name: string; slot: 'floor' | 'rug' | 'wall' | 'furniture' };
// Everything React must hand the engine to rebuild one saved prop.
export type SavedPropInput = { glb: Uint8Array; texture: Uint8Array | null; subMesh: string | null; baseScale: number; save: PropSave; attachments: SavedPropAttachment[] };
// Full reversible state of a prop's placement (transform + attachment), for one undo entry per move/attach.
type PropState = { kind: 'prop'; xform: Xform; attach: PropAttach | null };
// An actor's reversible placement. charScale is here rather than on the root, because the root must
// never carry scale (stick-to-floor and the closed-form re-ground both read local Y off it).
type ActorState = { kind: 'actor'; pos: THREE.Vector3; facing: number; charScale: number; stick: boolean; autoFace: boolean; follow: FollowCfg | null };
type ObjState = PropState | ActorState;
/** The engine-owned half of one survivor in a saved scene: where it stands and how it moves. */
export type ActorPlacement = {
  id: string; name: string;
  pos: [number, number, number]; facing: number;
  hidden: boolean; locked: boolean; stick: boolean; autoFace: boolean;
  follow: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null;
  startOffset: number; clipSpeed: number; clipLoop: boolean;
  clip: { id: string; name: string; format: string; rel: string } | null;
  posKeys: { f: number; p: [number, number, number]; e: 'linear' | 'smooth' }[];
  anim: AnimProject;
};
export type ActorInfo = {
  id: string; name: string; gender: 'male' | 'female'; scale: number; heldWorldSize: boolean;
  pos: [number, number, number]; driven: boolean; facing: number;
  hidden: boolean; locked: boolean; stick: boolean; autoFace: boolean;
  follow: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null;
  clip: { name: string | null; start: number; speed: number; loop: boolean };
  keys: number;
};
// Models and props are one selection: marquee, group drag and the G/R/S modals all span both.
export type SceneObject = { kind: 'actor'; actor: Actor } | { kind: 'prop'; prop: PlacedProp };
// What the cursor is over while placing/dragging a prop: the character body, another prop, or the ground.
type SurfacePick = { point: THREE.Vector3; onBody: boolean; actor: Actor | null; propRoot: THREE.Object3D | null; normal: THREE.Vector3 | null; mesh?: THREE.SkinnedMesh | null; face?: { a: number; b: number; c: number } | null };
// A live Blender-style modal transform (grab/rotate/scale following the mouse until click/Esc). Everything is
// captured relative to the state when the key was pressed, so an axis constraint or cancel re-derives cleanly.
// One prop in a modal transform: its start transform + reversible state. Rotate/scale pivot on the shared centre.
type ModalItem = { o: SceneObject; startPos: THREE.Vector3; startQuat: THREE.Quaternion; startScale: THREE.Vector3; startFacing: number; startCharScale: number; before: ObjState };
type ModalXform = {
  mode: 'move' | 'rotate' | 'scale'; axis: 'x' | 'y' | 'z' | null;
  items: ModalItem[]; pivot: THREE.Vector3;
  plane: THREE.Plane; planeStart: THREE.Vector3; center: { x: number; y: number };
  startAngle: number; startDist: number; axisT0: number;
};
// Two-finger touch transform of the selection: twist rotates + pinch scales around the shared centroid.
type TouchGesture = { items: ModalItem[]; pivot: THREE.Vector3; startAngle: number; startDist: number };
// A rigid transform snapshot (clones), used to undo/redo prop moves + gizmo edits.
type Xform = { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 };
// One entry on the shared undo timeline: either a tile-cell transaction (before/after cell snapshots) or a
// prop command (do/undo closures over live Object3Ds). undo()/redo() dispatch on `kind`.
type HistoryEntry =
  | { kind: 'cells'; before: Map<string, Cell | null>; after: Map<string, Cell | null> }
  | { kind: 'props'; undo: () => void; redo: () => void };

// One survivor in the scene: its rigs plus every piece of state that used to be a single global on
// CharacterEngine. `root` carries world position + facing; it must NEVER carry scale or an X/Z
// rotation, because stick-to-floor and the closed-form re-ground both read local Y off it.
export type FollowCfg = { targetId: string; boneName: string | null; offset: THREE.Vector3; lagFrames: number };
export type PosKey = { f: number; pos: THREE.Vector3; ease: 'linear' | 'smooth' };

export class Actor {
  readonly id: string;
  name: string;
  root = new THREE.Group();
  rigs: RigSet;
  shadow: THREE.Mesh | null = null;
  ring: THREE.Mesh | null = null;          // ground selection ring (a skinned hull outline would render in bind pose)

  pos = new THREE.Vector3();
  facing = 0;
  travelYaw = 0;
  autoFace = false;
  stickToFloor = false;
  locked = false;
  visible = true;
  follow: FollowCfg | null = null;
  posKeys: PosKey[] = [];

  startOffset = 0;                          // scene seconds before this actor's clip begins
  clipSpeed = 1;
  clipLoop = true;
  finished = false;
  spanSecCache: number | null = null;

  gender: 'male' | 'female' = 'male';
  charScale = 1;
  heldWorldSize = true;
  currentBody: { skinTexture: Uint8Array } | null = null;
  textureSource: unknown = null;
  uvVerdictVal: { score: number; compatible: boolean } | null = null;
  equipped = new Map<string, Equip>();
  statics = new Map<string, THREE.Object3D>();
  held = new Map<string, HeldEntry>();
  bodyAttached = new Map<string, { obj: THREE.Object3D; itemName: string; attachmentName: string; transform: BodyTransform }>();
  hidden = new Set<string>();

  bodyMeshes: THREE.SkinnedMesh[] = [];
  bodyBones = new Map<string, THREE.Bone>();
  bodyRest = new Map<string, THREE.Quaternion>();
  bodySkel: SkeletonBind | null = null;
  bodyBounds: { minY: number; maxY: number; cx: number; cz: number } | null = null;
  dressMeshes: THREE.SkinnedMesh[] = [];
  showDressUser = false;
  dressWorn = false;

  boneKeys = new Map<string, BoneKey[]>();
  boneBase = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
  liveEdits = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
  poleTargets = new Map<string, THREE.Vector3>();
  selectedBones: string[] = [];
  propRest = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
  propFollow = new Map<string, boolean>();
  propClipRel = new Map<string, THREE.Matrix4>();
  project = new Map<string, ProjEntry>();
  editClipKey: string | null = null;
  currentClip: Clip | null = null;
  editText: string | null = null;
  editClipName: string | null = null;
  lengthScale = 1;
  clipEnd: number | null = null;
  holdTick: number | null = null;
  framesCache: number[] | null = null;

  constructor(id: string, name: string, parent: THREE.Object3D) {
    this.id = id; this.name = name;
    this.root.name = 'actor:' + id;
    parent.add(this.root);
    this.rigs = new RigSet(this.root);
  }

  bodyRoot() { return this.rigs.bodyRig()?.root ?? null; }
  dressVisibleNow() { return this.showDressUser || this.dressWorn; }
  /** Every mesh a click can land on. Clothing counts, or a fully dressed survivor is unclickable. */
  hitMeshes(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const rig of this.rigs.rigs) rig.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o); });
    for (const o of this.statics.values()) out.push(o);
    for (const h of this.held.values()) out.push(h.holder);
    return out;
  }
}

export class CharacterEngine {
  actors: Actor[] = [];
  active: Actor;                       // the sticky active survivor: every UI-facing method below targets it
  private actorSeq = 0;
  private loadDepth = 0;                // > 0 while a body or clip is loading
  private pendingActive: Actor | null = null; // a switch asked for during a load, applied when it settles
  // The whole single-character surface of this class reads through the active actor. Per-frame work that
  // must touch every actor wraps itself in withActor(), so no method needs an explicit actor argument.
  private get rigs() { return this.active.rigs; }
  get gender() { return this.active.gender; } set gender(v: 'male' | 'female') { this.active.gender = v; }
  private get finished() { return this.active.finished; } private set finished(v) { this.active.finished = v; }
  private get shadow() { return this.active.shadow; } private set shadow(v) { this.active.shadow = v; }
  private get bodyBounds() { return this.active.bodyBounds; } private set bodyBounds(v) { this.active.bodyBounds = v; }
  private get bodyMeshes() { return this.active.bodyMeshes; } private set bodyMeshes(v) { this.active.bodyMeshes = v; }
  private get charScale() { return this.active.charScale; } private set charScale(v) { this.active.charScale = v; }
  private get heldWorldSize() { return this.active.heldWorldSize; } private set heldWorldSize(v) { this.active.heldWorldSize = v; }
  private get bodyRest() { return this.active.bodyRest; } private set bodyRest(v) { this.active.bodyRest = v; }
  private get bodySkel() { return this.active.bodySkel; } private set bodySkel(v) { this.active.bodySkel = v; }
  private get editText() { return this.active.editText; } private set editText(v) { this.active.editText = v; }
  private get editClipName() { return this.active.editClipName; } private set editClipName(v) { this.active.editClipName = v; }
  private get boneKeys() { return this.active.boneKeys; } private set boneKeys(v) { this.active.boneKeys = v; }
  private get project() { return this.active.project; } private set project(v) { this.active.project = v; }
  private get lengthScale() { return this.active.lengthScale; } private set lengthScale(v) { this.active.lengthScale = v; }
  private get clipEnd() { return this.active.clipEnd; } private set clipEnd(v) { this.active.clipEnd = v; }
  private get holdTick() { return this.active.holdTick; } private set holdTick(v) { this.active.holdTick = v; }
  private get framesCache() { return this.active.framesCache; } private set framesCache(v) { this.active.framesCache = v; }
  private get editClipKey() { return this.active.editClipKey; } private set editClipKey(v) { this.active.editClipKey = v; }
  private get currentClip() { return this.active.currentClip; } private set currentClip(v) { this.active.currentClip = v; }
  private get liveEdits() { return this.active.liveEdits; } private set liveEdits(v) { this.active.liveEdits = v; }
  private get boneBase() { return this.active.boneBase; } private set boneBase(v) { this.active.boneBase = v; }
  private get bodyBones() { return this.active.bodyBones; } private set bodyBones(v) { this.active.bodyBones = v; }
  private get selectedBones() { return this.active.selectedBones; } private set selectedBones(v) { this.active.selectedBones = v; }
  private get dressMeshes() { return this.active.dressMeshes; } private set dressMeshes(v) { this.active.dressMeshes = v; }
  private get showDressUser() { return this.active.showDressUser; } private set showDressUser(v) { this.active.showDressUser = v; }
  private get dressWorn() { return this.active.dressWorn; } private set dressWorn(v) { this.active.dressWorn = v; }
  private get propRest() { return this.active.propRest; } private set propRest(v) { this.active.propRest = v; }
  private get propFollow() { return this.active.propFollow; } private set propFollow(v) { this.active.propFollow = v; }
  private get propClipRel() { return this.active.propClipRel; } private set propClipRel(v) { this.active.propClipRel = v; }
  private get poleTargets() { return this.active.poleTargets; } private set poleTargets(v) { this.active.poleTargets = v; }
  private get currentBody() { return this.active.currentBody; } private set currentBody(v) { this.active.currentBody = v; }
  private get textureSource() { return this.active.textureSource; } private set textureSource(v) { this.active.textureSource = v; }
  private get uvVerdictVal() { return this.active.uvVerdictVal; } private set uvVerdictVal(v) { this.active.uvVerdictVal = v; }
  private get equipped() { return this.active.equipped; } private set equipped(v) { this.active.equipped = v; }
  private get statics() { return this.active.statics; } private set statics(v) { this.active.statics = v; }
  private get held() { return this.active.held; } private set held(v) { this.active.held = v; }
  private get bodyAttached() { return this.active.bodyAttached; } private set bodyAttached(v) { this.active.bodyAttached = v; }
  private get hidden() { return this.active.hidden; } private set hidden(v) { this.active.hidden = v; }
  /** Run fn with `a` as the active actor. The per-frame pose pipeline uses this to drive every actor
   *  through the same single-character code, so no method needs to be actor-parameterised. */
  private withActor<T>(a: Actor, fn: () => T): T {
    const prev = this.active; this.active = a;
    try { return fn(); } finally { this.active = prev; }
  }
  /** withActor for a body that awaits. The survivor stays active across every await, so a load cannot
   *  have its writes redirected part way, and a switch asked for meanwhile is applied once it settles
   *  rather than landing half of the load on the wrong survivor. */
  private async withActorAsync<T>(a: Actor, fn: () => Promise<T>): Promise<T> {
    const prev = this.active;
    this.active = a; this.loadDepth++;
    try { return await fn(); } finally {
      this.loadDepth--;
      if (this.loadDepth === 0 && this.pendingActive) { const n = this.pendingActive; this.pendingActive = null; this.active = prev; this.setActiveActor(n); }
      else this.active = this.actors.includes(prev) ? prev : a;
    }
  }
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  perspCam = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  isoCam: IsoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  camera: THREE.Camera = this.perspCam;
  camMode: 'orbit' | 'iso' = 'orbit';
  orbit: ReturnType<typeof makeOrbit>;
  clock = new THREE.Clock();
  ctx: Ctx;
  playing = true;
  speed = 1;
  // live-adjustable lighting (matches the desktop app's defaults)
  light = { ambient: CHAR_LIGHTING.ambient[0], keyBright: CHAR_LIGHTING.keyColour[0], keyDir: [...CHAR_LIGHTING.keyDir] as number[] };

  private grid: THREE.GridHelper;
  private fitBuf: Uint8Array | null = null; // scratch for the silhouette-based framing readback
  private floorMat: THREE.MeshBasicMaterial | null = null;
  private raf = 0;
  private disposed = false;
  // viewfinder: when exportAspect is set, the live view renders into a centered rect of that
  // aspect (letterboxed), so what you see is exactly what exports. In drawing-buffer pixels.
  private vw = 1; private vh = 1;
  private viewRect: { x: number; y: number; w: number; h: number } | null = null;
  private exportAspect: number | null = null;
  private autoFrame = false; // when set, canvas resizes re-fit the whole body (mobile default until the user adjusts the camera)
  // Character size. The game applies this as one uniform `FinalScale` on the whole rendered character,
  // so here it is one uniform scale on every rig root (body, hair, beard, clothing) plus the shadow.
  // It is a VIEW setting only: bone tracks stay rig-local, so an exported clip is unaffected by it.
  private turntable = false;
  private spin = 0; // live turntable angle (rad)
  private preset: 'orbit' | 'iso' | 'front' | 'portrait' = 'orbit';
  private paused = false; // while an export drives the frames itself
  private t = 0;                                   // master scene playhead, seconds
  private fps = 30;                                // scene timeline frames per second
  private sceneFramesOverride: number | null = null; // explicit scene length in frames (null = auto)
  private editActor: Actor | null = null;          // the actor the pose overlay belongs to
  private followOrder: Actor[] | null = null;      // cached topological order, invalidated on a follow edit
  private brokenFollows = new Set<string>();       // actors whose follow edge was dropped (a cycle)
  private pathLines = new Map<string, THREE.Line>(); // viewport preview of each actor's key path
  private showPaths = true;
  private shadowOn = true;
  onViewfinder?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  // --- animation editor: edit a loaded .x clip's pose (Phase 1+) ---
  private editMode = false;                         // pose editing active: playback paused, joints pickable, overrides applied
  private editDownEmpty: { x: number; y: number } | null = null; // a left-press on empty space in edit mode: clears the bone selection on release if it stays a click (not an orbit drag)
  private editToggleOff: string | null = null;     // shift-pressed an already-selected node: drops it from the selection on release, unless the press became a drag
  private boneClipboard = new Map<string, BoneKey[]>(); // copied bone timelines for paste onto other bones
  private nodeXfer: NodeXfer | null = null;          // cross-clip node-edit clipboard (copy hands here, paste on 20 other anims)
  private lastBulk: { label: string; before: Map<string, ProjEntry | null>; setDeltas?: { match: string; keys: Map<string, BoneKey[]> }[]; worklist?: Worklist | null } | null = null; // one-step undo for a bulk paste / clear / project load
  private worklistDoc: Worklist | null = null;       // the imported "clips to author" list, with per-clip progress
  private worklistIdx = new Map<string, WorklistItem>(); // lowercased clip name -> its worklist item
  private spanCache = new Map<string, [number, number] | null>(); // clip rel -> its .x tick span (read once, for timeline remapping)
  private setDeltas: { match: string; keys: Map<string, BoneKey[]> }[] = []; // set-wide layers applied to clips whose name starts with `match` (per-clip keys override)
  private autoKey = true;                            // on: posing writes/updates a key at the current time; off: pose is live until Add Key
  private autoEndpoints = true;                       // on: a bone's first edit also anchors rest keys at the clip's first + last frame
  private static readonly PROP_HAND: [string, string][] = [['Bip01_Prop1', 'Bip01_R_Hand'], ['Bip01_Prop2', 'Bip01_L_Hand']];
  onDressState?: (info: { worn: boolean; shown: boolean }) => void; // notify the UI toggle
  onEditState?: (info: { active: boolean; clip: string | null; editable: boolean; bones: string[] }) => void;
  onBoneSelect?: (names: string[]) => void;
  onBoneEdit?: () => void;                          // fired after a drag/gizmo changes a bone's delta
  onProjectChange?: () => void;                     // fired on worklist changes: a re-render + autosave, but NOT an unsaved-pose flag
  private hoverBone: string | null = null;         // handle under the cursor (highlighted)
  private boneOverlay: THREE.Group | null = null;  // the curated IK/pose handle markers
  private nodeStyle: { scale: number; opacity: number; selectedOpacity: number; colors: Record<string, number> } = { scale: 1, opacity: 0.5, selectedOpacity: 1, colors: { ik: 0x5b8cff, pole: 0xff3db1, aim: 0x33cc99, move: 0xcc66ff, free: 0xffb034 } }; // user-tunable pose-node size/opacity/colour
  private drag: { mode: 'ik' | 'pole' | 'aim' | 'move' | 'free'; grab: string; affected: string[]; chain?: string[]; l1: number; l2: number; twistDir?: number; handTarget?: THREE.Vector3; endQuat?: THREE.Quaternion; planePt?: THREE.Vector3; offset?: THREE.Vector3; pins?: { chain: string[]; target: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number; footQuat: THREE.Quaternion }[]; headHold?: THREE.Quaternion; lastX?: number; lastY?: number; axisLock?: THREE.Vector3; ikAxis0?: THREE.Vector3; downX?: number; downY?: number; moved?: boolean; p0?: THREE.Vector3; secs?: SecDrag[] } | null = null; // moved: the grab actually dragged (only then commit a keyframe); axisLock: constrain the target to a world axis (G X/Y/Z); p0/secs: the grab's node position at down + the co-selected nodes that move with it
  private twistAxis: 'view' | 'x' | 'y' | 'z' = 'view'; // scroll-to-rotate axis while a bone is grabbed (R cycles it)
  onTwist?: (info: { x: number; y: number; axis: 'view' | 'x' | 'y' | 'z'; dir: { x: number; y: number }; tilt: number } | null) => void; // grabbed-bone rotate gizmo: screen center + projected axle dir + how edge-on the ring is
  private dragBefore: Map<string, EditSnap> | null = null; // affected bones' edits at grab, for undo
  private dragMove: { x: number; y: number } | null = null; // latest pointer during a bone drag/modal; processed ONCE per rendered frame (coalesced) so high-Hz mice don't flood the heavy pose path
  private vanillaUvSig = new Map<'male' | 'female', Set<number>>(); // cached vanilla UV-occupancy signature per gender
  // body-attached items (bat on back, gun in holster, ...), keyed by slot type; one item per slot.
  private static readonly SCALE_MIN = 0.3;
  private static readonly SCALE_MAX = 2;
  private static readonly RIGHT_PROP = 'Bip01_Prop1';
  private static readonly LEFT_PROP = 'Bip01_Prop2';
  private whiteTex: THREE.Texture | null = null;
  onClipName?: (s: string) => void;
  onFrame?: (time: number, duration: number) => void;
  onPlaying?: (playing: boolean) => void; // fires when playback auto-stops at the end of a one-shot clip
  onCamMode?: (mode: 'orbit' | 'iso') => void;

  constructor(canvas: HTMLCanvasElement, ctx: Ctx) {
    this.ctx = ctx;
    // alpha:true + transparent clear so the HTML background layer shows through (studio
    // backdrop / transparent export). autoClear off: we clear the full buffer then render
    // the (optionally letterboxed) viewfinder region ourselves.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.grid = new THREE.GridHelper(4, 16, 0x2b2b34, 0x24242c);
    this.scene.add(this.grid);
    this.active = new Actor('a1', 'Survivor 1', this.scene);
    this.actors.push(this.active);
    this.addShadow();
    this.buildActorRing(this.active);
    this.orbit = makeOrbit(() => this.camera as THREE.PerspectiveCamera, canvas);
    // dragging the mouse in the locked PZ-iso view drops back to free orbit
    this.orbit.onInteract = () => { this.autoFrame = false; if (this.camMode === 'iso') this.setCamMode('orbit'); };
    this.orbit.onAdjust = () => { this.autoFrame = false; }; // any pan/zoom/touch also ends auto-framing
    this.orbit.suspendTouch = (n) => this.propMode && !this.camLock && n >= 2 && this.selection.length > 0; // two fingers transform the selected prop(s), not the camera
    this.initTileInput(canvas);
    this.fit();
    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      if (this.paused) return; // an export is driving the frames
      const dt = this.clock.getDelta();
      if (this.turntable) this.spin = (this.spin + dt * 0.6) % (Math.PI * 2);
      if (this.playing) { this.advanceMaster(dt); this.poseAllActors(); }
      this.updateSceneTransforms();
      this.onSceneFrame?.(this.t * this.fps, this.sceneFrameCount());
      if (this.dragMove && !this.paused) { const mv = this.dragMove; this.dragMove = null; if (this.boneModal) this.updateBoneModal(mv.x, mv.y); else if (this.drag) this.updateDrag({ clientX: mv.x, clientY: mv.y }); } // coalesced bone drag/modal: one heavy pose update per rendered frame, not per pointer event
      if (this.rigs.clip) this.onFrame?.(this.rigs.time(), this.rigs.duration());
      if (this.billboards.length) { const q = this.camera.quaternion; for (const m of this.billboards) m.quaternion.copy(q); } // standing tiles face the camera
      this.updateStickyProps(); // sticky props follow their bone/prop target after the pose is updated
      if (this.outline.length) this.updateOutline(); // keep the selection rim glued to the (posed) prop
      if (this.editMode) this.updateBoneHighlight(); // keep the hover/selected markers glued to the (posed) bones
      this.drawFrame();
    };
    loop();
  }

  /** Clear the whole buffer (transparent), then render the scene - full-canvas, or into the
   *  centered viewfinder rect when an export aspect is active. vw/vh/viewRect are in drawing-buffer
   *  pixels (for readPixels), but renderer.setViewport/setScissor take CSS pixels and re-multiply by
   *  the pixelRatio internally - so divide by pr here, or the viewport is pr x too big (which zooms and
   *  shifts the whole scene on any hi-dpi / mobile display, pr>1). */
  /** Every actor's clip is a pure function of the master playhead, so live playback, scrubbing and
   *  export land on the same frame. Replaces the old per-mixer update(dt) integration. */
  private poseAllActors() {
    for (const a of this.actors) {
      if (!a.rigs.clip) continue;
      this.withActor(a, () => {
        const posing = this.editMode || this.previewActive();
        if (posing) this.restoreBase(); // undo the override so the mixer re-poses from a clean base
        this.applyTick(this.tickOf(a, this.t));
        if (posing) { this.captureBoneBase(); this.applyBoneOverrides(); } // re-base so the edit rides the motion
      });
    }
  }
  private advanceMaster(dt: number) {
    if (!this.actors.some((a) => a.rigs.clip)) return; // nothing loaded: never auto-stop, as before
    const end = this.sceneDuration();
    this.t += dt * this.speed;
    if (this.t < end - 1e-9) return;
    if (this.actors.some((a) => a.clipLoop && a.rigs.clip)) { this.t = end > 1e-9 ? this.t % end : 0; return; }
    this.t = end; this.playing = false;
    for (const a of this.actors) a.finished = true;
    this.onPlaying?.(false);
  }
  /** Seconds the whole edit range [lo, hi] spans at 1x. Inverse of the old extend-branch tick rate. */
  private editSpanSec(a: Actor): number {
    if (a.spanSecCache != null) return a.spanSecCache;
    const v = this.withActor(a, () => {
      const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), dur = this.rigs.duration();
      return (se > lo && dur > 1e-6) ? (hi - lo) * dur * this.lengthScale / (se - lo) : 0;
    });
    a.spanSecCache = v; return v;
  }
  private tickOf(a: Actor, T: number): number {
    return this.withActor(a, () => {
      const [lo, hi] = this.clipTickRange(), span = this.editSpanSec(a);
      if (span <= 1e-9) return lo;
      let u = (T - a.startOffset) * a.clipSpeed;
      if (u < 0) u = a.clipLoop ? ((u % span) + span) % span : 0; // before its start: hold frame 0
      else if (u >= span) { if (a.clipLoop) u %= span; else { u = span; a.finished = true; } }
      return lo + (u / span) * (hi - lo);
    });
  }
  /** Map an edit-timeline tick onto the active actor's mixer + holdTick (the mapping seek() uses). */
  private applyTick(tick: number) {
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), dur = this.rigs.duration();
    const af = se > lo ? Math.max(0, Math.min(1, (tick - lo) / (se - lo))) : 0;
    this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6))); // under duration, so a looping action never wraps early
    this.holdTick = tick > se + 1e-6 ? Math.min(tick, hi) : null;
  }
  sceneDuration(): number {
    let d = 0;
    for (const a of this.actors) if (a.rigs.clip) d = Math.max(d, a.startOffset + this.editSpanSec(a) / Math.max(1e-6, a.clipSpeed));
    return d || 1;
  }
  // --- scene timeline ----------------------------------------------------------------------------
  /** Everything the dopesheet needs to draw the scene lanes on the shared scene-frame ruler, plus
   *  where the active survivor's clip sits on that ruler (so bone keys can be remapped onto it). */
  sceneTimeline(): {
    frames: number; fps: number; frame: number;
    lanes: { kind: 'actor' | 'prop'; id: string; label: string; locked: boolean; hidden: boolean; follow: boolean; keys: { frame: number; ease: 'linear' | 'smooth' }[] }[];
    clip: { start: number; len: number; loops: number; lo: number; hi: number } | null;
  } {
    const frames = this.sceneFrameCount();
    const lanes = [
      ...this.actors.map((a) => ({ kind: 'actor' as const, id: a.id, label: a.name, locked: a.locked, hidden: !a.visible, follow: !!a.follow, keys: a.posKeys.map((k) => ({ frame: k.f, ease: k.ease })) })),
      ...this.props.filter((p) => p.posKeys?.length).map((p) => ({ kind: 'prop' as const, id: p.id, label: (p.obj.userData.propName as string) || 'prop', locked: false, hidden: false, follow: !!p.attach, keys: p.posKeys!.map((k) => ({ frame: k.f, ease: k.ease })) })),
    ];
    const a = this.active;
    let clip: { start: number; len: number; loops: number; lo: number; hi: number } | null = null;
    if (a.rigs.clip) {
      const [lo, hi] = this.clipTickRange();
      const len = this.editSpanSec(a) / Math.max(1e-6, a.clipSpeed) * this.fps;
      const start = a.startOffset * this.fps;
      if (len > 1e-6) clip = { start, len, loops: a.clipLoop ? Math.max(1, Math.ceil((frames - start) / len)) : 1, lo, hi };
    }
    return { frames, fps: this.fps, frame: this.t * this.fps, lanes, clip };
  }
  private laneKeys(kind: 'actor' | 'prop', id: string): PosKey[] | null {
    if (kind === 'actor') return this.actorById(id)?.posKeys ?? null;
    const p = this.props.find((x) => x.id === id);
    if (!p) return null;
    if (!p.posKeys) { p.posKeys = []; p.home = p.obj.position.clone(); }
    return p.posKeys;
  }
  private laneChanged(kind: 'actor' | 'prop', id: string) {
    if (kind === 'actor') { const a = this.actorById(id); if (a) this.rebuildPathLine(a); }
    this.onProjectChange?.();
  }
  /** Key the CURRENT world position of every selected object (or the active survivor) at the playhead. */
  addSceneKeyAtPlayhead() {
    const frame = Math.round(this.t * this.fps);
    const targets: SceneObject[] = this.selection.length ? this.selection : [{ kind: 'actor', actor: this.active }];
    for (const o of targets) {
      if (o.kind === 'actor') this.setPosKey(o.actor, frame, o.actor.root.position.clone());
      else {
        const keys = this.laneKeys('prop', o.prop.id)!;
        const i = keys.findIndex((k) => k.f === frame);
        const v = o.prop.obj.position.clone();
        if (i >= 0) keys[i] = { f: frame, pos: v, ease: keys[i].ease }; else { keys.push({ f: frame, pos: v, ease: 'linear' }); keys.sort((x, y) => x.f - y.f); }
      }
    }
    this.onProjectChange?.();
  }
  deleteSceneKeys(refs: { kind: 'actor' | 'prop'; id: string; frame: number }[]) {
    for (const r of refs) {
      const keys = this.laneKeys(r.kind, r.id); if (!keys) continue;
      const i = keys.findIndex((k) => k.f === r.frame); if (i >= 0) keys.splice(i, 1);
      this.laneChanged(r.kind, r.id);
    }
  }
  moveSceneKeys(refs: { kind: 'actor' | 'prop'; id: string; frame: number }[], d: number): { kind: 'actor' | 'prop'; id: string; frame: number }[] {
    if (!d) return refs;
    const out: { kind: 'actor' | 'prop'; id: string; frame: number }[] = [];
    // Move the furthest key first, so a shift never lands on one it is about to move.
    const order = [...refs].sort((a, b) => (d > 0 ? b.frame - a.frame : a.frame - b.frame));
    for (const r of order) {
      const keys = this.laneKeys(r.kind, r.id); if (!keys) continue;
      const i = keys.findIndex((k) => k.f === r.frame); if (i < 0) continue;
      const nf = Math.max(0, Math.round(r.frame + d));
      const clash = keys.findIndex((k) => k.f === nf);
      if (clash >= 0 && clash !== i) keys.splice(clash, 1);
      const j = keys.findIndex((k) => k.f === r.frame);
      keys[j] = { ...keys[j], f: nf };
      keys.sort((x, y) => x.f - y.f);
      out.push({ ...r, frame: nf });
      this.laneChanged(r.kind, r.id);
    }
    return out;
  }
  setSceneKeyEase(refs: { kind: 'actor' | 'prop'; id: string; frame: number }[], ease: 'linear' | 'smooth') {
    for (const r of refs) {
      const keys = this.laneKeys(r.kind, r.id); if (!keys) continue;
      const k = keys.find((x) => x.f === r.frame); if (k) k.ease = ease;
      this.laneChanged(r.kind, r.id);
    }
  }
  sceneKeyEaseOf(refs: { kind: 'actor' | 'prop'; id: string; frame: number }[]): 'linear' | 'smooth' | 'mixed' | null {
    const seen = new Set<string>();
    for (const r of refs) { const k = this.laneKeys(r.kind, r.id)?.find((x) => x.f === r.frame); if (k) seen.add(k.ease); }
    return seen.size === 0 ? null : seen.size > 1 ? 'mixed' : ([...seen][0] as 'linear' | 'smooth');
  }
  clearSceneKeys(kind: 'actor' | 'prop', id: string) { const k = this.laneKeys(kind, id); if (k) { k.length = 0; this.laneChanged(kind, id); } }
  showPathsOn() { return this.showPaths; }
  // --- scene document ------------------------------------------------------------------------------
  /** One survivor's placement, timing, constraints and position keys. The look half of the document
   *  is a plain CharPreset, built and applied by React, which owns the asset catalog. */
  actorPlacement(id: string): ActorPlacement | null {
    const a = this.actorById(id); if (!a) return null;
    return {
      id: a.id, name: a.name,
      pos: [a.pos.x, a.pos.y, a.pos.z], facing: a.facing,
      hidden: !a.visible, locked: a.locked, stick: a.stickToFloor, autoFace: a.autoFace,
      follow: a.follow ? { target: a.follow.targetId, bone: a.follow.boneName, offset: [a.follow.offset.x, a.follow.offset.y, a.follow.offset.z], lag: a.follow.lagFrames } : null,
      startOffset: a.startOffset, clipSpeed: a.clipSpeed, clipLoop: a.clipLoop,
      clip: a.currentClip ? { ...a.currentClip } : null,
      posKeys: a.posKeys.map((k) => ({ f: k.f, p: [k.pos.x, k.pos.y, k.pos.z] as [number, number, number], e: k.ease })),
      anim: this.withActor(a, () => this.exportProject()),
    };
  }
  applyActorPlacement(id: string, v: Partial<ActorPlacement>) {
    const a = this.actorById(id); if (!a) return;
    if (v.name) a.name = v.name;
    if (v.pos) a.pos.set(v.pos[0], v.pos[1], v.pos[2]);
    if (v.facing != null) a.facing = v.facing;
    if (v.hidden != null) { a.visible = !v.hidden; a.root.visible = !v.hidden; }
    if (v.locked != null) a.locked = v.locked;
    if (v.stick != null) a.stickToFloor = v.stick;
    if (v.autoFace != null) a.autoFace = v.autoFace;
    if (v.startOffset != null) a.startOffset = v.startOffset;
    if (v.clipSpeed != null) a.clipSpeed = Math.max(0.05, v.clipSpeed);
    if (v.clipLoop != null) { a.clipLoop = v.clipLoop; a.rigs.setLoop(v.clipLoop); }
    if (v.posKeys) a.posKeys = v.posKeys.map((k) => ({ f: k.f, pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]), ease: k.e ?? 'linear' }));
    if (v.anim) this.withActor(a, () => this.importProject(v.anim!));
    if (v.follow !== undefined) a.follow = v.follow ? { targetId: v.follow.target, boneName: v.follow.bone, offset: new THREE.Vector3(...v.follow.offset), lagFrames: v.follow.lag } : null;
    this.followOrder = null;
    a.spanSecCache = null;
    this.applyActorTransform(a); this.solveScene(); this.rebuildPathLine(a); this.emitActors();
  }
  /** Clothing, held items and body attachments of a survivor that is not the active one. */
  lookStateOf(id: string) {
    const a = this.actorById(id); if (!a) return null;
    return this.withActor(a, () => ({
      clothing: this.clothingState(),
      held: this.heldState(),
      bodyAttachments: this.bodyAttachState().map((b) => ({ slot: b.slotType, name: b.itemName })),
    }));
  }
  sceneFramesValue() { return this.sceneFramesOverride; }
  /** Strip the scene back to one empty survivor, ready for a document to load into. */
  resetActors() {
    for (const a of this.actors.slice(1)) this.removeActor(a);
    const a = this.actors[0];
    a.pos.set(0, 0, 0); a.facing = 0; a.travelYaw = 0; a.posKeys = []; a.follow = null;
    a.stickToFloor = false; a.autoFace = false; a.locked = false; a.visible = true; a.root.visible = true;
    a.startOffset = 0; a.clipSpeed = 1; a.clipLoop = true;
    this.followOrder = null;
    this.applyActorTransform(a); this.rebuildPathLine(a); this.emitActors();
  }
  sceneFps() { return this.fps; }
  sceneFrameCount(): number { return this.sceneFramesOverride ?? Math.max(1, Math.round(this.sceneDuration() * this.fps)); }
  private applyActorYaw(a: Actor) { a.root.rotation.y = (a.autoFace ? a.travelYaw : a.facing) + this.spin; }
  /** Resolve every actor's world transform for the master playhead: follow, own keys, auto-face, floor.
   *  Runs before updateStickyProps, or a bone-attached prop lags its actor by a frame. */
  private updateSceneTransforms() {
    // A full updateMatrixWorld walks every bone of every rig, and the renderer does it again a moment
    // later, so only pay for it when a bone-follow actually needs a leader's posed skeleton.
    const deepMatrices = this.actors.some((x) => x.follow?.boneName);
    for (const a of this.followOrderCached()) {
      const p = this.actorWorldAt(a, this.t, 0);
      a.root.position.set(p.x, p.y, p.z);
      if (a.autoFace) a.travelYaw = this.travelYawOf(a, this.t);
      this.applyActorYaw(a);
      if (a.stickToFloor) a.root.position.y = this.floorYUnder(a);
      if (deepMatrices) a.root.updateMatrixWorld(true); else a.root.updateWorldMatrix(false, false);
      if (a.ring) a.ring.visible = a.visible && this.selection.some((o) => o.kind === 'actor' && o.actor === a);
    }
  }
  private followOrderCached(): Actor[] {
    if (this.followOrder) return this.followOrder;
    const byId = new Map(this.actors.map((a) => [a.id, a] as const));
    const mark = new Map<string, number>(); // 0 unvisited, 1 on the stack, 2 done
    const out: Actor[] = [];
    this.brokenFollows.clear();
    const visit = (a: Actor) => {
      const m = mark.get(a.id) ?? 0;
      if (m === 2) return;
      if (m === 1) { this.brokenFollows.add(a.id); return; } // a cycle: drop this edge, never recurse
      mark.set(a.id, 1);
      const tg = a.follow ? byId.get(a.follow.targetId) : undefined;
      if (tg) visit(tg);
      mark.set(a.id, 2); out.push(a);
    };
    for (const a of this.actors) visit(a);
    this.followOrder = out;
    if (this.brokenFollows.size) this.onActorWarn?.('follow loop broken: ' + [...this.brokenFollows].join(', '));
    return out;
  }
  private posKeyAt(a: Actor, t: number): THREE.Vector3 { return this.sampleKeys(a.posKeys, t, a.pos); }
  private sampleKeys(k: PosKey[], t: number, home: THREE.Vector3): THREE.Vector3 {
    if (!k.length) return home.clone();
    const f = t * this.fps;
    if (f <= k[0].f) return k[0].pos.clone();
    if (f >= k[k.length - 1].f) return k[k.length - 1].pos.clone();
    let i = 0; while (i < k.length - 1 && k[i + 1].f <= f) i++;
    const k0 = k[i], k1 = k[i + 1];
    const span = k1.f - k0.f, u = span > 1e-9 ? (f - k0.f) / span : 0;
    if (k0.ease === 'smooth' || k1.ease === 'smooth') {
      const p0 = k[Math.max(0, i - 1)].pos, p3 = k[Math.min(k.length - 1, i + 2)].pos;
      return catmullRom(p0, k0.pos, k1.pos, p3, u);
    }
    return k0.pos.clone().lerp(k1.pos, u);
  }
  private yawOf(a: Actor, t: number): number { return (a.autoFace ? this.travelYawOf(a, t) : a.facing) + this.spin; }
  /** Where an actor is at scene time t: its follow target sampled at t - lag plus a facing-space offset,
   *  with its own position keys added on top. Pure, so scrub and export resolve exactly like playback. */
  private actorWorldAt(a: Actor, t: number, depth: number): THREE.Vector3 {
    const own = this.posKeyAt(a, t);
    const f = a.follow;
    if (!f || depth > 8 || this.brokenFollows.has(a.id)) return own;
    const target = this.actors.find((x) => x.id === f.targetId);
    if (!target || target === a) return own;
    const tl = t - f.lagFrames / this.fps;
    const base = this.actorWorldAt(target, tl, depth + 1);
    if (f.boneName) { // the posed skeleton only exists for now, so lag covers the root component only
      const bone = target.bodyBones.get(f.boneName);
      if (bone) { const w = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld); base.add(w).sub(target.root.position); }
    }
    const off = f.offset.clone().applyAxisAngle(UP_AXIS, this.yawOf(target, tl));
    return base.add(off).add(own).sub(a.pos); // the follower's own keys ride on top of the follow result
  }
  private travelYawOf(a: Actor, t: number): number {
    if (!a.posKeys.length && !a.follow) return a.travelYaw;
    const h = 1 / this.fps;
    const p0 = this.actorWorldAt(a, t - h, 0), p1 = this.actorWorldAt(a, t + h, 0);
    const dx = p1.x - p0.x, dz = p1.z - p0.z;
    if (dx * dx + dz * dz < 1e-8) return a.travelYaw; // stopped: hold, never snap
    return Math.atan2(dx, dz) + FORWARD_BIAS;
  }
  /** Rest the feet on whatever is directly below. One raycast: the rig-local ground offset already puts
   *  the posed sole at actor-local y = 0, so the world sole IS root.position.y. */
  private floorYUnder(a: Actor): number {
    const o = a.root.position;
    this.raycaster.set(new THREE.Vector3(o.x, o.y + 3, o.z), DOWN_AXIS);
    this.raycaster.far = 12;
    const targets: THREE.Object3D[] = [];
    for (const p of this.props) if (!(p.attach?.kind === 'bone' && p.attach.actorId === a.id)) targets.push(p.obj);
    targets.push(this.tileGroup);
    if (this.floorMesh) targets.push(this.floorMesh);
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    this.raycaster.far = Infinity;
    return hit ? hit.point.y : 0;
  }
  /** The one place scene state is resolved. Called from the live loop and from renderFrame(), so an
   *  exported frame re-follows and re-sticks exactly like the live one. */
  private solveScene() { this.updateSceneTransforms(); this.updatePropKeys(); this.updateStickyProps(); }
  /** Keyed props ride the scene timeline. An attached prop ignores its keys: it follows its target. */
  private updatePropKeys() {
    for (const p of this.props) {
      if (!p.posKeys?.length || p.attach || p.obj === this.propDragging) continue;
      p.obj.position.copy(this.sampleKeys(p.posKeys, this.t, p.home ?? p.obj.position));
      p.obj.updateMatrixWorld(true);
    }
  }
  private drawFrame() {
    const r = this.renderer, pr = r.getPixelRatio();
    r.setScissorTest(false);
    r.setViewport(0, 0, this.vw / pr, this.vh / pr);
    r.clear();
    if (this.viewRect) {
      const v = this.viewRect;
      r.setViewport(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      r.setScissor(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      r.setScissorTest(true);
    }
    r.render(this.scene, this.camera);
  }

  fit() {
    const canvas = this.renderer.domElement;
    const wrap = canvas.parentElement!;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.vw = Math.round(w * pr); this.vh = Math.round(h * pr);
    const aspect = this.exportAspect;
    if (aspect) {
      // largest centered rect of `aspect` fitting the viewport (CSS px), then to buffer px
      let rw = w, rh = w / aspect;
      if (rh > h) { rh = h; rw = h * aspect; }
      const left = (w - rw) / 2, top = (h - rh) / 2;
      this.viewRect = { x: Math.round(left * pr), y: Math.round((h - top - rh) * pr), w: Math.round(rw * pr), h: Math.round(rh * pr) };
      this.perspCam.aspect = aspect; this.isoCam.__aspect = aspect;
      this.onViewfinder?.({ left, top, width: rw, height: rh });
    } else {
      this.viewRect = null;
      this.perspCam.aspect = w / h; this.isoCam.__aspect = w / h;
      this.onViewfinder?.(null);
    }
    this.perspCam.updateProjectionMatrix();
    this.orbit.apply();
  }

  /** Set the export/viewfinder aspect (w/h), or null for the full viewport. */
  setExportAspect(aspect: number | null) { this.exportAspect = aspect; this.fit(); }

  /** Canvas resized (viewport / layout / device-mode change): re-fit the projection and, while
   *  auto-framing is on, re-frame the whole body to the new size. Called by the ResizeObserver. */
  resize() { this.fit(); if (this.autoFrame && this.bodyMeshes.length) this.frameToBody(); }

  /** Turn on/off "keep the whole body framed as the canvas resizes" (the mobile default). Framing
   *  once immediately if a body is loaded; the user adjusting the camera or picking a preset ends it. */
  setAutoFrame(on: boolean) { this.autoFrame = on; } // framing is driven explicitly / by resize(), once the body is posed

  // ---- scene controls (port of character.js setCamMode / bindView / bindLighting) ----

  /** Switch between free perspective orbit and the vanilla PZ iso camera (pitch 30, yaw 45). */
  setCamMode(mode: 'orbit' | 'iso') {
    this.camMode = mode;
    this.preset = mode;
    this.camera = mode === 'iso' ? this.isoCam : this.perspCam;
    if (mode === 'iso') { this.orbit.state.theta = Math.PI / 4; this.orbit.state.phi = Math.PI / 3; }
    this.fit();
    this.onCamMode?.(mode);
  }

  /** Studio camera presets. `front` (35mm) and `portrait` (60mm) use the perspective camera at
   *  a real focal length, framed on the body from its measured bounds; `iso` is the PZ camera. */
  applyCameraPreset(preset: 'orbit' | 'iso' | 'front' | 'portrait') {
    if (preset === 'iso' || preset === 'orbit') { this.setCamMode(preset); return; }
    this.autoFrame = false; // an explicit front/portrait framing should stick, not be re-fit on resize
    this.preset = preset;
    this.camMode = 'orbit';
    this.camera = this.perspCam;
    const b = this.bodyBounds;
    const H = b ? b.maxY - b.minY : 1;
    this.perspCam.setFocalLength(preset === 'portrait' ? 60 : 35); // fov from 35mm film gauge + current aspect
    // Frame a bit looser than the body's measured bounds and bias the target upward, so tall hats
    // and big hair (which sit ABOVE the body's maxY - bodyBounds is the bare body) aren't cropped.
    const extent = preset === 'portrait' ? 0.40 * H : 1.28 * H;                  // head+shoulders vs full body
    const ty = preset === 'portrait' ? (b ? b.maxY : H) - 0.11 * H : (b ? b.minY : 0) + 0.54 * H;
    const fovV = this.perspCam.fov * Math.PI / 180;
    this.orbit.setTarget(new THREE.Vector3(b ? b.cx : 0, ty, b ? b.cz : 0));
    this.orbit.state.radius = (extent / 2) / Math.tan(fovV / 2);
    this.orbit.state.theta = Math.PI / 2; // straight-on front
    this.orbit.state.phi = Math.PI / 2;   // eye level
    this.orbit.apply();
    this.onCamMode?.('orbit');
  }

  /** Reset the free-orbit camera to the default centred framing (whole body, straight-on) - the same
   *  view a freshly loaded body gets. Re-clicking the orbit button uses this for a quick reset after
   *  panning / zooming / rotating. On mobile (autoFrame) it finishes with the tight silhouette fit. */
  recenter() {
    this.camMode = 'orbit'; this.preset = 'orbit'; this.camera = this.perspCam;
    const b = this.bodyBounds, st = this.orbit.state;
    const cy = b ? (b.minY + b.maxY) / 2 : 0.5, h = b ? b.maxY - b.minY : 1;
    st.theta = Math.PI / 2; st.phi = Math.PI * 0.42; st.radius = Math.max(h, 1) * 1.9;
    this.orbit.setTarget(new THREE.Vector3(b ? b.cx : 0, cy, b ? b.cz : 0)); // copies + applies
    this.onCamMode?.('orbit');
    if (this.autoFrame && this.bodyMeshes.length) this.frameToBody();
  }

  /** Fit the whole body in view, centered, keeping the current orbit angle. This rig's retarget
   *  skinning renders the mesh nowhere near what Box3/skeleton report (bind bounds are ~half height and
   *  the wrong centre; a plain offscreen render also mis-skins it), so we render the real frame
   *  (drawFrame), read back the character silhouette, and iterate pan+zoom until it's centred and fills
   *  the frame. Used for the mobile default; only meaningful for the perspective (orbit) camera. The
   *  intermediate frames aren't presented (all inside one JS turn), so there's no visible flicker. */
  frameToBody() {
    if (!this.bodyMeshes.length || this.camMode !== 'orbit') return;
    const cam = this.perspCam, orbit = this.orbit;
    const gl = this.renderer.getContext();
    const w = this.vw, h = this.vh, need = w * h * 4;
    if (!this.fitBuf || this.fitBuf.length < need) this.fitBuf = new Uint8Array(need);
    const buf = this.fitBuf;
    const STEP = Math.max(1, Math.floor(Math.min(w, h) / 200)); // subsample the scan for speed (~200px)
    // hide everything but the character so the alpha silhouette is the body (+ worn/held) only
    const gV = this.grid.visible, sV = this.shadow?.visible ?? false, fV = this.floorMesh?.visible ?? false;
    // Frame the ACTIVE actor only: every other body and every shadow is hidden for the silhouette read.
    const hidOthers = this.actors.filter((a) => a !== this.active && a.root.visible);
    for (const a of hidOthers) a.root.visible = false;
    this.grid.visible = false; for (const a of this.actors) if (a.shadow) a.shadow.visible = false;
    if (this.floorMesh) this.floorMesh.visible = false;
    const aspect = cam.aspect || 1, fovV = cam.fov * Math.PI / 180;
    const right = new THREE.Vector3(), up = new THREE.Vector3(), tmp = new THREE.Vector3();
    const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
    const WANT = 1.5; // target silhouette span (~75% of the frame)
    const measure = () => {
      this.drawFrame();
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1, cnt = 0;
      for (let y = 0; y < h; y += STEP) for (let x = 0; x < w; x += STEP) { if (buf[(y * w + x) * 4 + 3] > 40) { cnt++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; } }
      if (!cnt) return null;
      const xL = minX / w * 2 - 1, xR = maxX / w * 2 - 1, yB = minY / h * 2 - 1, yT = maxY / h * 2 - 1; // NDC (gl y is bottom-up)
      return { cx: (xL + xR) / 2, cy: (yB + yT) / 2, span: Math.max(xR - xL, yT - yB), edge: xL < -0.95 || xR > 0.95 || yB < -0.95 || yT > 0.95 };
    };
    const panToCentre = (cx: number, cy: number, gain: number) => {
      cam.updateMatrixWorld(true);
      right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
      const halfH = orbit.state.radius * Math.tan(fovV / 2), halfW = halfH * aspect;
      orbit.state.target.add(tmp.copy(right).multiplyScalar(cx * halfW * gain)).add(tmp.copy(up).multiplyScalar(cy * halfH * gain));
    };
    orbit.state.radius = 12; orbit.apply(); // start wide so the body is on-screen, then converge inward
    // phase 1: pan + zoom together until the body is roughly framed
    for (let i = 0; i < 16; i++) {
      const s = measure();
      if (!s) { orbit.state.radius = clamp(orbit.state.radius * 1.5, 0.6, 25); orbit.apply(); continue; }
      panToCentre(s.cx, s.cy, 0.7);
      const zf = s.edge ? Math.max(s.span / WANT, 1.2) : s.span / WANT;
      orbit.state.radius = clamp(orbit.state.radius * clamp(zf, 0.6, 1.6), 0.6, 25);
      orbit.apply();
      if (!s.edge && Math.abs(s.span - WANT) < 0.08 && Math.abs(s.cx) < 0.04 && Math.abs(s.cy) < 0.04) break;
    }
    // phase 2: zoom is set - a few pan-only passes (higher gain) to nail the centre
    for (let i = 0; i < 6; i++) {
      const s = measure();
      if (!s) break;
      if (Math.abs(s.cx) < 0.02 && Math.abs(s.cy) < 0.02) break;
      panToCentre(s.cx, s.cy, 0.9);
      orbit.apply();
    }
    for (const a of hidOthers) a.root.visible = true;
    this.grid.visible = gV; for (const a of this.actors) if (a.shadow) a.shadow.visible = sV; if (this.floorMesh) this.floorMesh.visible = fV;
    this.drawFrame();
  }

  setTurntable(on: boolean) { this.turntable = on; }
  setSpinAngle(rad: number) { this.spin = rad; for (const a of this.actors) this.applyActorYaw(a); }

  // ---- export ----
  get webglCanvas() { return this.renderer.domElement; }
  getCurrentAspect() { return this.exportAspect ?? this.perspCam.aspect; }

  /** Resize the renderer to a full-frame (w,h) export target and pause the live loop so the
   *  caller can drive frames. Returns a restore fn that reinstates the viewport + loop. */
  beginExport(w: number, h: number): () => void {
    const prev = { vw: this.vw, vh: this.vh, rect: this.viewRect, aspect: this.perspCam.aspect, pr: this.renderer.getPixelRatio(), playing: this.playing, turntable: this.turntable, t: this.t, spin: this.spin };
    this.paused = true;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.vw = w; this.vh = h; this.viewRect = null;
    this.perspCam.aspect = w / h;
    if (this.preset === 'front' || this.preset === 'portrait') this.perspCam.setFocalLength(this.preset === 'portrait' ? 60 : 35);
    this.perspCam.updateProjectionMatrix();
    this.isoCam.__aspect = w / h;
    this.orbit.apply();
    return () => {
      this.renderer.setPixelRatio(prev.pr);
      this.renderer.setSize(prev.vw / prev.pr, prev.vh / prev.pr, false);
      this.perspCam.aspect = prev.aspect; this.perspCam.updateProjectionMatrix();
      this.isoCam.__aspect = prev.aspect;
      this.playing = prev.playing; this.turntable = prev.turntable;
      this.t = prev.t; this.spin = prev.spin;
      this.paused = false;
      this.poseAllActors(); this.solveScene();
      this.fit();
    };
  }
  renderFrame() { this.solveScene(); this.drawFrame(); } // export drives frames via seek()+renderFrame() (the live loop is paused), so re-follow sticky props to the posed bones here, exactly like the live loop does

  /** One-off portrait snapshot (JPEG data-URL) from the Front-35mm preset facing the camera (S),
   *  for a saved-character preview. Restores the live camera, facing and viewport afterwards. */
  snapshotFront(w: number, h: number, bgColor: string): string {
    const cb = this.onCamMode; this.onCamMode = undefined; // don't perturb the UI's camera toggle
    const prev = {
      camera: this.camera, preset: this.preset, camMode: this.camMode, facing: this.actors.map((a) => [a.id, a.facing] as const),
      orbit: { radius: this.orbit.state.radius, theta: this.orbit.state.theta, phi: this.orbit.state.phi, target: this.orbit.state.target.clone() },
    };
    const restore = this.beginExport(w, h);        // sets the export aspect first...
    try {
      this.applyCameraPreset('front');             // ...so the front framing is computed for it
      for (const a of this.actors) { a.facing = 0; this.applyActorYaw(a); } // S: face the camera
      this.drawFrame();
      const cap = document.createElement('canvas'); cap.width = w; cap.height = h;
      const ctx = cap.getContext('2d')!;
      ctx.fillStyle = bgColor; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.webglCanvas, 0, 0, w, h);
      return cap.toDataURL('image/jpeg', 0.72);
    } finally {
      this.camera = prev.camera; this.preset = prev.preset; this.camMode = prev.camMode;
      this.orbit.state.radius = prev.orbit.radius; this.orbit.state.theta = prev.orbit.theta; this.orbit.state.phi = prev.orbit.phi;
      this.orbit.setTarget(prev.orbit.target);
      for (const [id, f] of prev.facing) { const a = this.actorById(id); if (a) { a.facing = f; this.applyActorYaw(a); } }
      restore();                                   // reinstates viewport + fit() (uses the restored camera)
      this.onCamMode = cb;
    }
  }

  // Negate: the compass degrees are mirrored east-west relative to three's Y rotation
  // (N/S sit on the axis, so they're unaffected; E/W and diagonals need the flip).
  setFacing(deg: number) { const r = -deg * Math.PI / 180; for (const a of this.actors) { a.facing = r; this.applyActorYaw(a); } this.emitActors(); } // the iso compass turns the whole cast, as it always did
  setGridVisible(on: boolean) { if (!this.floorMesh) this.grid.visible = on; }

  private floorMesh: THREE.Mesh | null = null;
  /** Lay a repeating floor texture on a ground plane (hides the grid), or null to clear.
   *  `tilesAcross` = how many game tiles the texture already contains (1 for a single tile,
   *  N for a baked N×N varied preset), so each tile still lands at ~0.45 world units. */
  setFloor(tex: THREE.Texture | null, tilesAcross = 1) {
    if (this.floorMesh) {
      this.scene.remove(this.floorMesh);
      this.floorMesh.geometry.dispose();
      (this.floorMesh.material as THREE.Material).dispose(); // not the texture (cached by FloorLibrary)
      this.floorMesh = null; this.floorMat = null;
    }
    if (!tex) { this.grid.visible = true; return; }
    // The body mesh is ~0.98 units tall (~2 game tiles), so a tile ≈ 0.45 units. Large plane
    // so the floor always fills the orbit view.
    const SIZE = 40, TILE = 0.45;
    const rep = SIZE / (TILE * tilesAcross);
    tex.repeat.set(rep, rep);
    // depthWrite off + a background renderOrder: nothing is ever below the ground, so the plane must not
    // depth-occlude standing build sprites whose footprints dip below the cell origin (else it clips their
    // bottom corners). The character still writes depth and sorts over it normally.
    const mat = new THREE.MeshBasicMaterial({ map: tex, depthWrite: false });
    mat.color.setScalar(this.light.ambient); // floor is lit by AMBIENT only, not the key light
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0;
    mesh.renderOrder = -1;
    this.scene.add(mesh);
    this.floorMesh = mesh; this.floorMat = mat;
    this.grid.visible = false;
  }

  // --- scene tile builder --------------------------------------------------------------------------
  // Flat tiles (floors + rugs) placed on an iso grid of TILE-sized cells, matching setFloor's scale
  // (1 game tile ~= 0.45 world units). A brush + a click on the ground drops a de-sheared tile at the
  // snapped cell; a floor is the base layer, a rug stacks just above it (PZ's rug-on-floor order). Only
  // meaningful at the pziso camera. Standing sprites (walls/furniture) come next.
  private static readonly TILE = 0.45;
  // world units per sprite pixel. A camera-facing billboard isn't foreshortened, but the flat floor tile
  // it stands on shows its DIAGONAL (0.45*sqrt2) as its on-screen width. Matching the two on screen (the
  // game draws the 128px wall sprite over the 128px floor-tile sprite 1:1) needs the sqrt2.
  private static readonly OBJ_PX = (0.45 * Math.SQRT2) / 128;
  // PZ's object cell origin: the footprint diamond centers 32px up in the 256px (2x) cell. Anchoring
  // this fixed point (not each sprite's opaque base) to the floor pins the cell origin to the ground, so
  // every sprite shows at its authored height - a chair sits low, a fridge stands tall - none float.
  private static readonly OBJ_ANCHOR = 32 / 256;
  private tileGroup = new THREE.Group();
  // Phase 0 (3D props): a group of placed prop meshes + a live world-scale multiplier for calibration.
  private propGroup = new THREE.Group();
  private props: PlacedProp[] = [];
  private propSeq = 0;                       // monotonic source of stable prop ids
  private pendingPropLinks: { rec: PlacedProp; targetId: string }[] = []; // prop->prop sticky links to resolve after a load
  private propMult = 0.6; // calibrated: model.scale * 0.6 reads life-sized next to the character
  private pending: { obj: THREE.Object3D; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[]; baseScale: number; dup?: { sticky: boolean; align: boolean; uvXf: PropXf; attachSel?: Map<string, AttachOption> } } | null = null; // prop riding the cursor (dup = a duplicate carrying the source's sticky/align/UV/parts)
  private pendingDown: { x: number; y: number } | null = null;
  private pendingSpin = 0;                            // scroll-to-rotate angle for the prop being placed (about the surface normal when stuck+aligned, else the camera axis)
  private pendingBaseQuat = new THREE.Quaternion();   // the placing prop's spin-free base orientation, re-applied each move so the scroll spin never compounds
  private pendingPick: SurfacePick | null = null;    // what the riding prop is currently hovering over (for auto-attach on drop)
  private propMode = false;                    // 3D Props sub-tab active: clicks select props / drag moves them
  private selectedProp: THREE.Object3D | null = null;   // the PRIMARY selection (last picked) - drives the per-prop inspector
  private selection: SceneObject[] = [];       // full multi-selection (shift-click / marquee); primary = last
  private marquee: { x0: number; y0: number; add: boolean; hit: SceneObject | null; moved: boolean; bones?: boolean } | null = null; // shift-drag box select (bones: pose-mode node box instead of props)
  private dragGroup: { o: SceneObject; start: THREE.Vector3; before: ObjState }[] | null = null; // >1 objects dragged together (ground delta)
  private dragGround: THREE.Vector3 | null = null;
  private touchGesture: TouchGesture | null = null;   // active two-finger prop transform
  private propPointers = new Map<number, { x: number; y: number }>(); // live touch points while manipulating props
  private camLock = false;                             // mobile: keep two-finger gestures on the camera even with a prop selected
  private selectMode = false;                          // mobile: a tap toggles a prop, a drag draws a marquee (no move/transform)
  private gizmo: TransformControls | null = null;
  private propDown: { x: number; y: number; sel: SceneObject | null } | null = null;
  private grabOffset = new THREE.Vector3();    // keeps the grab point stable while free-dragging
  private propDragging: THREE.Object3D | null = null; // prop being actively dragged (free-drag/gizmo/modal); sticky follow is suspended for it
  private dragBeforeState: ObjState | null = null;    // placement state at the start of a free-drag (for undo)
  private dragFrame = 0;                              // scene frame captured at grab time, so one drag is one key
  private gizmoBeforeState: PropState | null = null;  // prop placement state at the start of a gizmo drag (for undo)
  private showGizmo = false;                          // Blender-style: gizmo handles hidden by default (a toggle shows them)
  private stickyDefault = true;                        // new props start sticky-armed (user default)
  private alignDefault = true;                         // new props orient to the surface on attach + preview (user default)
  private lastPointer: { x: number; y: number } | null = null; // last cursor pos over the canvas, the reference point for a modal
  private modal: ModalXform | null = null;            // active G/R/S modal transform (follows the mouse, no visible gizmo)
  private boneModal: { mode: 'move' | 'rotate'; axis: 'view' | 'x' | 'y' | 'z'; bones: string[]; start: Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>; centerScreen: { x: number; y: number }; startAngle: number } | null = null; // G/R modal transform for the selected pose node(s); move rides this.drag, rotate uses start/centerScreen
  private static readonly MODAL_AXIS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) } as const;
  private outline: { src: THREE.Mesh; out: THREE.Mesh }[] = []; // inverted-hull shell mirroring the selected prop
  private outlineMat: THREE.ShaderMaterial | null = null;
  onPropSelect?: (info: { name: string; count: number; texXf: PropXf; sticky: boolean; align: boolean; attached: string | null; attachments: { slot: string; partName: string }[] } | null) => void;
  onActorWarn?: (msg: string) => void;          // a rejected follow cycle and similar scene-level complaints
  onActors?: (list: ActorInfo[], activeId: string) => void;
  onSceneSelect?: (sel: { actors: string[]; props: number }) => void;
  onSceneFrame?: (frame: number, total: number) => void;
  onMarquee?: (rect: { x: number; y: number; w: number; h: number } | null) => void; // shift-drag selection box in client px, for React to draw
  onPlacementHint?: (target: 'character' | 'prop' | 'floor' | null) => void; // live hint while a prop rides the cursor
  onPlacing?: (name: string | null) => void; // the prop item being placed (for the grid thumbnail highlight), null when placed/cancelled
  onModalChange?: (label: string | null) => void; // active modal-transform label for the status readout (e.g. "Move X")
  private cells = new Map<string, Cell>();
  private billboards: THREE.Mesh[] = []; // standing sprites that face the camera each frame
  private tileGrid: THREE.GridHelper | null = null;
  private ghost: THREE.Mesh | null = null;
  private ghostParts: { mesh: THREE.Mesh; dx: number; dy: number }[] = []; // preview sprites for a multi-tile brush
  private brush: TileBrush | null = null;
  private brushDown: { x: number; y: number } | null = null;
  private painting = false;                 // left button held: paint a stroke across cells
  private strokeCells = new Set<string>();   // cells already painted this stroke (skip re-placing)
  private shiftAnchor: { gx: number; gy: number } | null = null; // hold shift mid-stroke: lock to one grid axis from here
  private lastHover: { clientX: number; clientY: number } | null = null; // last mouse position, to refresh the ghost on a brush change
  private hovering = false;                  // mouse is over the canvas (so a keyboard brush change can re-show the ghost)
  private rectAnchor: { gx: number; gy: number } | null = null; // shift+left / rect mode: first corner of a fill rectangle
  private rectPreview: THREE.Mesh | null = null; // translucent highlight of the rectangle being dragged
  private static readonly RECT_MAX = 64;     // clamp a fill rectangle so a huge drag can't spawn 1000s of meshes
  private buildMode: 'place' | 'erase' = 'place'; // touch has no right-click, so erasing is an explicit mode
  private rectMode = false;                   // touch has no shift key, so rectangle-fill is an explicit toggle
  // Touch model (Option A): one finger acts (tap = place, drag = paint), two fingers navigate (makeOrbit
  // pans/zooms). We track pointers to cancel a place the moment a 2nd finger lands, and defer touch
  // placement until we know it is a single-finger gesture.
  private activePointers = new Set<number>();
  private multiTouch = false;
  private touchTap: { x: number; y: number; cell: { gx: number; gy: number } | null } | null = null;
  private static readonly TOUCH_AIM = 44;    // lift the aim point this many px above the fingertip (beat occlusion)
  private static readonly TOUCH_PICK_R = 22;  // radius of the fingertip forgiveness ring when tapping to select a prop
  private eraseLayer = 0;                     // which stacked item (0 = top) the erase highlight/target points at
  private eraseHover: { gx: number; gy: number } | null = null; // the cell whose target is currently highlighted
  private eraseTarget: THREE.Mesh | null = null;                // the mesh tinted red (would be deleted on click)
  private eraseTargetColor = new THREE.Color();                 // its colour before the red tint, to restore
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private txBefore: Map<string, Cell | null> | null = null;     // before-snapshots for the action being recorded
  private static readonly HISTORY_CAP = 100;
  onHistory?: (canUndo: boolean, canRedo: boolean) => void;     // UI enables/disables its undo/redo affordances
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  /** Build toolbar: erasing is a mode on touch (no right-click); right-click still erases on desktop. */
  setBuildMode(mode: 'place' | 'erase') { this.buildMode = mode; if (mode !== 'erase') this.clearEraseHighlight(); this.eraseLayer = 0; if (this.hovering && this.lastHover && this.brush) this.moveGhost(this.lastHover); }
  /** Build toolbar: rectangle-fill is a toggle on touch (no shift); shift+drag still works on desktop. */
  setRectMode(on: boolean) { this.rectMode = on; if (!on && !this.painting) { this.rectAnchor = null; this.clearRectPreview(); } }
  /** Step the erase target through the stacked items on the hovered cell (desktop keys / phone stepper). */
  cycleEraseLayer(dir: number) {
    const cell = this.eraseHover && this.cells.get(`${this.eraseHover.gx},${this.eraseHover.gy}`);
    const n = cell ? this.eraseOrder(cell).length : 0;
    if (n > 0) this.eraseLayer = ((this.eraseLayer + dir) % n + n) % n;
    if (this.eraseHover) this.updateEraseHighlight(this.eraseHover.gx, this.eraseHover.gy);
  }
  /** Phone stepper (no hover): set the erase depth directly; it is clamped to the cell's stack at delete time. */
  setEraseLayer(index: number) { this.eraseLayer = Math.max(0, index); if (this.eraseHover) this.updateEraseHighlight(this.eraseHover.gx, this.eraseHover.gy); }
  eraseLayerInfo(): { index: number; count: number } {
    const cell = this.eraseHover && this.cells.get(`${this.eraseHover.gx},${this.eraseHover.gy}`);
    return { index: this.eraseLayer, count: cell ? this.eraseOrder(cell).length : 0 };
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo() { const a = this.undoStack.pop(); if (!a) return; this.clearEraseHighlight(); if (a.kind === 'cells') { for (const [k, s] of a.before) this.applyCellSnapshot(k, s); } else a.undo(); this.redoStack.push(a); this.onHistory?.(this.canUndo(), this.canRedo()); }
  redo() { const a = this.redoStack.pop(); if (!a) return; this.clearEraseHighlight(); if (a.kind === 'cells') { for (const [k, s] of a.after) this.applyCellSnapshot(k, s); } else a.redo(); this.undoStack.push(a); this.onHistory?.(this.canUndo(), this.canRedo()); }

  // --- undo/redo transactions: each user action (place, erase, paint stroke, rectangle, clear) records a
  // before/after snapshot of every cell it touched; undo/redo swap the affected cells' meshes in the scene
  // (meshes are detached, never disposed, so they can be restored). ---
  private cloneCell(c: Cell | undefined): Cell | null { return c ? { floor: c.floor, rug: c.rug, walls: [...c.walls], furniture: [...c.furniture] } : null; }
  private cellMeshes(c: Cell): THREE.Mesh[] { return [c.floor, c.rug, ...c.walls, ...c.furniture].filter(Boolean) as THREE.Mesh[]; }
  private attachMesh(m: THREE.Mesh) { this.tileGroup.add(m); if (m.userData.billboard && this.billboards.indexOf(m) < 0) this.billboards.push(m); }
  private beginAction() { if (!this.txBefore) this.txBefore = new Map(); }
  private snapshotCell(key: string) { if (this.txBefore && !this.txBefore.has(key)) this.txBefore.set(key, this.cloneCell(this.cells.get(key))); }
  private commitAction() {
    const before = this.txBefore; this.txBefore = null; if (!before || !before.size) return;
    const after = new Map<string, Cell | null>();
    let changed = false;
    for (const key of before.keys()) { const snap = this.cloneCell(this.cells.get(key)); after.set(key, snap); if (!changed && !this.sameCell(before.get(key) ?? null, snap)) changed = true; }
    if (!changed) return; // a no-op interaction (e.g. erase on an empty cell) records nothing
    this.undoStack.push({ kind: 'cells', before, after });
    if (this.undoStack.length > CharacterEngine.HISTORY_CAP) this.undoStack.shift();
    this.redoStack = [];
    this.onHistory?.(this.canUndo(), this.canRedo());
  }
  private sameCell(a: Cell | null, b: Cell | null): boolean {
    if (!a || !b) return a === b;
    return a.floor === b.floor && a.rug === b.rug && a.walls.length === b.walls.length && a.furniture.length === b.furniture.length
      && a.walls.every((m, i) => m === b.walls[i]) && a.furniture.every((m, i) => m === b.furniture[i]);
  }
  private applyCellSnapshot(key: string, snap: Cell | null) {
    const cur = this.cells.get(key); if (cur) for (const m of this.cellMeshes(cur)) this.dropMesh(m);
    if (snap) { const cell: Cell = { floor: snap.floor, rug: snap.rug, walls: [...snap.walls], furniture: [...snap.furniture] }; this.cells.set(key, cell); for (const m of this.cellMeshes(cell)) this.attachMesh(m); }
    else this.cells.delete(key);
  }

  // place, or in erase mode delete a stacked item: `cycle` picks the highlighted layer (single click/tap),
  // otherwise the top (used while dragging across many cells)
  private act(gx: number, gy: number, cycle = false) { if (this.buildMode === 'erase') this.eraseAt(gx, gy, cycle ? this.eraseLayer : 0); else this.placeBrush(gx, gy); }
  // Holding shift mid-stroke locks placement to one grid axis (from the cell where shift engaged), so a row
  // of walls stays straight instead of jittering onto the squares above/below. The dominant drag delta from
  // that anchor chooses the axis; releasing shift resumes freehand.
  private axisLock(c: { gx: number; gy: number }, shift: boolean): { gx: number; gy: number } {
    if (!shift || !this.painting) { this.shiftAnchor = null; return c; }
    if (!this.shiftAnchor) this.shiftAnchor = c;
    const a = this.shiftAnchor;
    return Math.abs(c.gx - a.gx) >= Math.abs(c.gy - a.gy) ? { gx: c.gx, gy: a.gy } : { gx: a.gx, gy: c.gy };
  }
  private initTileInput(canvas: HTMLCanvasElement) {
    this.scene.add(this.tileGroup);
    const lift = (e: PointerEvent) => e.pointerType === 'touch' ? CharacterEngine.TOUCH_AIM : 0;
    // act on the cell under the pointer, but only once per cell per stroke so wiggling within a cell
    // (or crossing back over acted ones) doesn't churn meshes
    const actAt = (e: PointerEvent, cycle = false) => {
      let c = this.cellFromClient(e, lift(e)); if (!c) return;
      c = this.axisLock(c, e.shiftKey); // hold shift mid-drag to keep the line straight along one axis
      const key = `${c.gx},${c.gy}`;
      if (this.strokeCells.has(key)) return;
      this.strokeCells.add(key);
      this.act(c.gx, c.gy, cycle);
    };
    const startRect = (c: { gx: number; gy: number }) => { this.rectAnchor = c; if (this.ghost) this.ghost.visible = false; this.updateRectPreview(c.gx, c.gy, c.gx, c.gy); };
    const startPaint = () => { this.beginAction(); this.painting = true; this.strokeCells.clear(); }; // first cell honours the cycled layer; drag cells pass cycle=false = top

    canvas.addEventListener('pointerdown', (e) => {
      if (this.modal || this.boneModal) return; // a modal is active: a press does nothing - the RELEASE confirms (pointerup), so one click can't also deselect
      if (this.pending) { this.pendingDown = { x: e.clientX, y: e.clientY }; return; } // placing a 3D prop
      if (this.editMode) { // pose editing owns input: grab a handle to drag, right-click to reset it; empty space orbits
        const h = this.handleFromHit(e);
        this.editDownEmpty = null; this.editToggleOff = null;
        if (h) {
          if (e.button === 2) { this.resetHandle(h); return; } // right-click resets this limb/bone
          if (e.shiftKey) { // shift extends the selection instead of replacing it: add an unselected node, or drop an already-selected one on release
            if (!this.selectedBones.includes(h.bone)) this.selectBones([...this.selectedBones, h.bone]); // newest = primary, so the drag anchors on the node just clicked
            else this.editToggleOff = h.bone;
          } else if (!this.selectedBones.includes(h.bone)) this.selectBone(h.bone); // grabbing a member of a multi-selection keeps it, so the drag edits them all
          this.startDrag(h, e); this.renderer.domElement.style.cursor = 'grabbing';
        } else {
          // Handles always win the pick above (they draw with depthTest off), so a press here is either
          // another survivor's body, our own, or empty space.
          const pick = e.button === 0 ? this.pickSceneObject(e, e.pointerType === 'touch') : null;
          if (pick?.kind === 'actor' && pick.actor !== this.active) { this.applySelection([pick]); return; } // retarget pose editing, panel stays open
          if (e.shiftKey) { this.orbit.enabled = false; this.marquee = { x0: e.clientX, y0: e.clientY, add: true, hit: null, moved: false, bones: true }; } // shift-drag on empty space: box-select nodes (additive)
          else if (e.button === 0) { this.editDownEmpty = { x: e.clientX, y: e.clientY }; } // candidate to clear the bone selection on release
        }
        return;
      }
      if (this.propMode && !this.brush) { // select a prop (click) or grab it to free-drag on the ground (yields to a tile brush)
        if (this.gizmo?.axis) return; // a gizmo handle: let TransformControls own it
        const hit = this.pickSceneObject(e, e.pointerType === 'touch');
        if (e.shiftKey || this.selectMode) { this.orbit.enabled = false; this.marquee = { x0: e.clientX, y0: e.clientY, add: true, hit, moved: false }; return; } // shift / Select mode: drag a box (or tap one to toggle it)
        if (e.pointerType === 'touch') { // track fingers; a 2nd finger starts a twist/pinch transform (or hands both to the camera)
          this.propPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (this.propPointers.size >= 2) {
            if (this.selection.length && !this.camLock) { const [a, b] = [...this.propPointers.values()]; this.startTouchGesture(a, b); }
            else { this.propDown = null; this.orbit.enabled = true; } // nothing selected (or camera locked): release any 1-finger grab so both fingers pan/zoom
            return;
          }
        }
        this.propDown = { x: e.clientX, y: e.clientY, sel: hit };
        if (hit?.kind === 'actor') this.setActiveActor(hit.actor); // sticky active: set on press, so the tabs retarget immediately
        this.dragFrame = Math.round(this.t * this.fps);
        if (hit && !(hit.kind === 'actor' && hit.actor.locked)) {
          this.orbit.enabled = false;
          if (this.selection.length > 1 && this.inSel(hit)) { // grab a member of a multi-selection -> move the whole group by the ground delta
            this.dragGround = this.worldFromClient(e); // captured unlifted: on touch the group hops up to the lifted aim as the drag begins
            this.dragGroup = this.selection.map((o) => ({ o, start: this.objPos(o).clone(), before: this.captureObjState(o) }));
          } else {
            this.dragBeforeState = this.captureObjState(hit);
            const g = this.worldFromClient(e); this.grabOffset.copy(g ? this.objPos(hit).clone().sub(g) : new THREE.Vector3()); this.grabOffset.y = 0; // unlifted grab: it hops above the finger on the first move
          }
        } else if (hit) this.propDown.sel = null; // locked actor: select only, orbit stays live
        return; // no hit -> orbit stays enabled and rotates
      }
      if (!this.brush) return;
      this.activePointers.add(e.pointerId);
      if (this.activePointers.size >= 2) { // a 2nd finger = navigate (makeOrbit): commit + abort any place/paint
        this.painting = false; this.strokeCells.clear(); this.commitAction();
        this.multiTouch = true; this.rectAnchor = null; this.clearRectPreview(); this.touchTap = null;
        if (this.ghost) this.ghost.visible = false; return;
      }
      this.brushDown = { x: e.clientX, y: e.clientY };
      if (e.pointerType === 'touch') { // defer: wait to see if it is a single-finger tap or drag
        this.touchTap = { x: e.clientX, y: e.clientY, cell: this.cellFromClient(e, lift(e)) };
        this.moveGhost(e, lift(e)); // show the offset ghost / erase highlight where it will land
        return;
      }
      if (e.button !== 0) return; // mouse left only (right = erase on up)
      try { canvas.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
      if (this.rectMode || e.shiftKey) { const c = this.cellFromClient(e); if (c) startRect(c); }
      else { startPaint(); actAt(e, true); } // first cell honours the cycled erase layer
    });

    canvas.addEventListener('pointermove', (e) => {
      this.lastPointer = { x: e.clientX, y: e.clientY }; // reference for a modal transform started by a keypress
      if (this.modal) { this.updateModal(e.clientX, e.clientY); return; } // grab/rotate/scale follows the mouse
      if (this.boneModal) { this.dragMove = { x: e.clientX, y: e.clientY }; return; } // a pose-node G/R modal follows the mouse (coalesced to one update per rendered frame)
      if (this.marquee && (e.buttons & 1)) { // shift-drag: grow the selection box
        if (!this.marquee.moved && Math.hypot(e.clientX - this.marquee.x0, e.clientY - this.marquee.y0) >= 4) this.marquee.moved = true;
        const r = this.renderer.domElement.getBoundingClientRect();
        this.onMarquee?.({ x: Math.min(this.marquee.x0, e.clientX) - r.left, y: Math.min(this.marquee.y0, e.clientY) - r.top, w: Math.abs(e.clientX - this.marquee.x0), h: Math.abs(e.clientY - this.marquee.y0) });
        return;
      }
      if (this.pending) { if (e.pointerType === 'touch' || !(e.buttons & 3)) this.movePending(this.aimClient(e)); return; } // prop rides the cursor
      if (this.editMode) {
        if (this.drag && (e.buttons & 1)) { if (!this.drag.moved) { if (Math.hypot(e.clientX - (this.drag.downX ?? e.clientX), e.clientY - (this.drag.downY ?? e.clientY)) < 3) return; this.drag.moved = true; } this.dragMove = { x: e.clientX, y: e.clientY }; return; } // grabbing a bone: pose it once it actually moves (a click never keys); coalesced to one update per rendered frame
        if (!(e.buttons & 1)) this.setHoverFromPointer(e); // idle: highlight the bone under the cursor
        return;
      }
      if (this.propMode && !this.brush) {
        if (e.pointerType === 'touch' && this.propPointers.has(e.pointerId)) this.propPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.touchGesture) { const [a, b] = [...this.propPointers.values()]; if (a && b) this.updateTouchGesture(a, b); return; } // two-finger twist/pinch
        if (this.dragGroup && (e.buttons & 1)) { // move every selected prop by the same ground delta
          const g = this.worldFromClient(this.aimClient(e));
          if (g && this.dragGround) {
            const dx = g.x - this.dragGround.x, dz = g.z - this.dragGround.z;
            for (const it of this.dragGroup) {
              const np = new THREE.Vector3(it.start.x + dx, it.start.y, it.start.z + dz);
              if (it.o.kind === 'actor') { this.setObjPos(it.o, np, true); if (it.o.actor.stickToFloor) { it.o.actor.root.position.y = this.floorYUnder(it.o.actor); it.o.actor.root.updateMatrixWorld(true); } }
              else { it.o.prop.obj.position.copy(np); this.groundProp(it.o.prop.obj); this.propDragging = it.o.prop.obj; }
            }
          }
          return;
        }
        if (this.propDown?.sel?.kind === 'actor' && (e.buttons & 1)) { // an actor never uses the sticky-surface path: its height comes from stick-to-floor
          const a = this.propDown.sel.actor, g = this.worldFromClient(this.aimClient(e));
          if (g) { a.pos.set(g.x + this.grabOffset.x, a.pos.y, g.z + this.grabOffset.z); this.writeDragPos(a); this.applyActorTransform(a); if (a.stickToFloor) { a.root.position.y = this.floorYUnder(a); a.root.updateMatrixWorld(true); } }
          this.onPlacementHint?.('floor');
          return;
        }
        if (this.propDown?.sel?.kind === 'prop' && (e.buttons & 1)) {
          const rec = this.propDown.sel.prop, o = rec.obj; this.propDragging = o;
          if (rec.sticky) {
            const pick = this.pickSurface(this.aimClient(e), o);
            if (pick) {
              o.position.copy(pick.point);
              const onSurface = pick.onBody || pick.propRoot;
              if (rec.align) { if (onSurface && pick.normal) o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pick.normal); else if (this.dragBeforeState?.kind === 'prop') o.quaternion.copy(this.dragBeforeState.xform.quat); } // live align preview, reverting off-surface
              if (!onSurface) this.groundProp(o); else o.updateMatrixWorld(true);
              this.onPlacementHint?.(this.pickHint(pick));
            }
          }
          else { const g = this.worldFromClient(this.aimClient(e)); if (g) { o.position.set(g.x + this.grabOffset.x, o.position.y, g.z + this.grabOffset.z); this.groundProp(o); } } // free move on the ground
        }
        return;
      }
      if (!this.brush || this.multiTouch) return;
      if (this.rectAnchor) { const c = this.cellFromClient(e, lift(e)); if (c) this.updateRectPreview(this.rectAnchor.gx, this.rectAnchor.gy, c.gx, c.gy); return; }
      // touch: promote a held finger to a drag once it moves enough (a 2nd finger would have cancelled first)
      if (e.pointerType === 'touch' && this.touchTap && !this.painting && this.activePointers.size === 1
          && Math.hypot(e.clientX - this.touchTap.x, e.clientY - this.touchTap.y) >= 8) {
        try { canvas.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
        const c = this.touchTap.cell; this.touchTap = null;
        if (this.rectMode) { if (c) startRect(c); return; }
        startPaint();
        if (c) { this.strokeCells.add(`${c.gx},${c.gy}`); this.act(c.gx, c.gy, false); }
      }
      if (e.pointerType !== 'touch') { this.lastHover = { clientX: e.clientX, clientY: e.clientY }; this.hovering = true; } // remember where the mouse is, so R / 1-9 can refresh the ghost without a move
      this.moveGhost(e, lift(e), e.shiftKey);
      if (this.painting && (e.pointerType === 'touch' ? this.activePointers.size === 1 : (e.buttons & 1))) actAt(e);
    });
    canvas.addEventListener('pointerleave', () => { this.hovering = false; if (this.ghost) this.ghost.visible = false; this.clearEraseHighlight(); this.eraseHover = null; });
    canvas.addEventListener('pointercancel', (e) => { if (this.propPointers.delete(e.pointerId) && this.touchGesture && this.propPointers.size < 2) this.endTouchGesture(); }); // a cancelled finger commits/ends the gesture cleanly

    canvas.addEventListener('pointerup', (e) => {
      if (this.modal) { if (e.button === 2) this.modalCancel(); else this.modalConfirm(); return; } // the release confirms (or right-click cancels) and nothing else, so the prop stays selected
      if (this.boneModal) { if (this.dragMove) { this.updateBoneModal(this.dragMove.x, this.dragMove.y); this.dragMove = null; } if (e.button === 2) this.cancelBoneModal(); else this.confirmBoneModal(); return; } // apply the final cursor position before confirming (coalescing may have one pending), then release confirms / right-click cancels
      if (this.editMode) { // finish a pose drag (or a plain click that just selected)
        this.orbit.enabled = true;
        if (this.marquee?.bones) { // shift-drag box: add every node inside it to the selection
          const mq = this.marquee; this.marquee = null; this.onMarquee?.(null); this.editDownEmpty = null;
          if (mq.moved) { const inRect = this.handlesInRect(mq.x0, mq.y0, e.clientX, e.clientY); if (inRect.length) this.selectBones([...new Set([...this.selectedBones, ...inRect])]); }
          return;
        }
        if (this.drag?.moved && this.dragMove) this.updateDrag({ clientX: this.dragMove.x, clientY: this.dragMove.y }); // flush the final coalesced move so the node lands where the cursor released, not one frame behind
        this.dragMove = null;
        if (this.drag) { if (this.drag.moved) this.commitDrag(); else { this.dragBefore = null; if (this.editToggleOff) this.selectBones(this.selectedBones.filter((n) => n !== this.editToggleOff)); } this.drag = null; this.onTwist?.(null); } // a click that never dragged selects only - no keyframe (a shift-click on a selected node drops it)
        else if (this.editDownEmpty && Math.hypot(e.clientX - this.editDownEmpty.x, e.clientY - this.editDownEmpty.y) < 5 && this.selectedBones.length) { this.selectedBones = []; this.onBoneSelect?.([]); this.updateBoneHighlight(); } // a click (not an orbit drag) on empty space clears the bone selection
        this.editDownEmpty = null; this.editToggleOff = null;
        this.renderer.domElement.style.cursor = this.hoverBone ? 'grab' : '';
        return;
      }
      if (this.pending) { // drop the prop where it sits (a click/tap), or right-click to cancel
        const d = this.pendingDown; this.pendingDown = null;
        if (e.button === 2) { this.cancelPropPlacement(); return; }
        if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) { if (e.pointerType === 'touch') this.movePending(this.aimClient(e)); this.commitPending(); }
        return;
      }
      if (this.marquee) { // shift-drag box selects everything inside it; a shift-click toggles the one prop under the cursor
        const mq = this.marquee; this.marquee = null; this.orbit.enabled = true; this.onMarquee?.(null);
        if (mq.moved) this.selectObjs(this.objectsInRect(mq.x0, mq.y0, e.clientX, e.clientY), true); // additive: shift was held
        else if (mq.hit) this.toggleSelect(mq.hit);
        return;
      }
      if (this.propMode && !this.brush) { // click selects (or deselects on empty); a drag was a free-move / re-stick (keep selection)
        if (e.pointerType === 'touch') { this.propPointers.delete(e.pointerId); if (this.touchGesture) { if (this.propPointers.size < 2) this.endTouchGesture(); return; } } // a finger lifted mid twist/pinch
        const d = this.propDown; this.propDown = null; this.orbit.enabled = true; this.propDragging = null; this.onPlacementHint?.(null);
        const grp = this.dragGroup; this.dragGroup = null; this.dragGround = null;
        const moved = d ? Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 5 : false;
        if (grp) { // finish a group move (or a plain click on a member -> reselect just it)
          if (moved) {
            for (const it of grp) if (it.o.kind === 'prop') this.rebakeAttach(it.o.prop); // re-bake attached offsets at the new pose
            this.pushMultiState(grp.map((it) => ({ o: it.o, before: it.before, after: this.captureObjState(it.o) })));
            this.refreshSelPrimary();
          } else if (d?.sel) this.applySelection([d.sel]);
          this.dragBeforeState = null;
          return;
        }
        if (d) {
          if (d.sel && moved) {
            if (d.sel.kind === 'prop') { const rec = d.sel.prop; this.resolveStick(rec, this.aimClient(e)); this.writePropDragKey(rec); if (this.dragBeforeState) this.pushObjStateHistory(d.sel, this.dragBeforeState, this.captureObjState(d.sel)); this.refreshSel(rec); } // one drag = one undo entry
            else if (this.dragBeforeState) { this.pushObjStateHistory(d.sel, this.dragBeforeState, this.captureObjState(d.sel)); this.emitActors(); }
          }
          if (!moved || d.sel) this.applySelection(d.sel ? [d.sel] : []);
        }
        this.dragBeforeState = null;
        return;
      }
      const wasMulti = this.multiTouch;
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 0) this.multiTouch = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      const down = this.brushDown; this.brushDown = null;
      const wasPainting = this.painting; this.painting = false; this.strokeCells.clear();
      const rectAnchor = this.rectAnchor; this.rectAnchor = null; this.clearRectPreview();
      const tap = this.touchTap; this.touchTap = null;
      if (!this.brush || wasMulti) { if (this.ghost) this.ghost.visible = false; return; }
      if (rectAnchor) { const c = this.cellFromClient(e, lift(e)); if (c) { this.beginAction(); this.fillRect(rectAnchor.gx, rectAnchor.gy, c.gx, c.gy); } }
      else if (e.pointerType === 'touch') { if (!wasPainting && tap?.cell) { this.beginAction(); this.act(tap.cell.gx, tap.cell.gy, true); } } // a tap honours the cycled layer
      // mouse right-click erases the highlighted layer, but not when it was a pan-drag (right-drag pans)
      else if (down && e.button === 2 && !wasPainting && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
        const c = this.cellFromClient(e); if (c) { this.beginAction(); this.eraseAt(c.gx, c.gy, this.eraseLayer); }
      }
      this.commitAction(); // finalize this interaction as one undo entry
      if (e.pointerType === 'touch' && this.ghost) this.ghost.visible = false; // no hover on touch
    });
    canvas.addEventListener('contextmenu', (e) => { if (this.brush || this.pending || this.modal || this.editMode) e.preventDefault(); }); // right-click erases / cancels / resets a handle
    canvas.addEventListener('wheel', (e) => { // scroll while dragging a bone rotates it (orbit zoom is suspended mid-drag)
      if (this.pending && this.lastPointer) { // placing a prop: scroll rotates the prop about the surface normal (stuck+aligned) or the camera axis
        e.preventDefault();
        this.pendingSpin += (e.deltaY < 0 ? 1 : -1) * (e.ctrlKey ? 3 : 15) * Math.PI / 180; // Ctrl = fine-tune
        this.movePending({ clientX: this.lastPointer.x, clientY: this.lastPointer.y });
        return;
      }
      if (!this.editMode || !this.drag || !this.lastPointer) return;
      e.preventDefault();
      const step = (e.ctrlKey ? 3 : 12) * Math.PI / 180; // Ctrl = fine-tune
      this.drag.moved = true; // scroll-rotate is an edit, so it commits on release
      this.applyTwist(this.bodyBones.get(this.drag.grab), (e.deltaY < 0 ? 1 : -1) * step * (this.drag.twistDir ?? 1)); // scroll up = tip up; dir locked so continuous scroll never bounces
      this.updateDrag({ clientX: this.lastPointer.x, clientY: this.lastPointer.y }); // re-pin feet/hand so it holds
    }, { passive: false });
  }

  // Rectangle-fill preview + commit (shift+left drag). The rect spans the anchor cell to the current one
  // inclusive, clamped to RECT_MAX per axis so a runaway drag can't spawn thousands of meshes.
  private rectBounds(x0: number, y0: number, x1: number, y1: number) {
    const M = CharacterEngine.RECT_MAX - 1;
    const minX = Math.min(x0, x1), minY = Math.min(y0, y1);
    return { minX, minY, maxX: Math.min(Math.max(x0, x1), minX + M), maxY: Math.min(Math.max(y0, y1), minY + M) };
  }
  private updateRectPreview(x0: number, y0: number, x1: number, y1: number) {
    const T = CharacterEngine.TILE, { minX, minY, maxX, maxY } = this.rectBounds(x0, y0, x1, y1);
    if (!this.rectPreview) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x5b8cff, transparent: true, opacity: 0.28, depthWrite: false });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      m.rotation.x = -Math.PI / 2; m.renderOrder = 4; // above floors/rugs (1-3), below standing sprites (5)
      this.rectPreview = m; this.tileGroup.add(m);
    }
    const p = this.rectPreview;
    p.scale.set((maxX - minX + 1) * T, (maxY - minY + 1) * T, 1);
    p.position.set(((minX + maxX) / 2) * T, 0.011, ((minY + maxY) / 2) * T);
    p.visible = true;
  }
  private clearRectPreview() { if (this.rectPreview) this.rectPreview.visible = false; }
  private fillRect(x0: number, y0: number, x1: number, y1: number) {
    const { minX, minY, maxX, maxY } = this.rectBounds(x0, y0, x1, y1);
    for (let gx = minX; gx <= maxX; gx++) for (let gy = minY; gy <= maxY; gy++) this.act(gx, gy);
  }

  /** Set the tile to paint (null clears build mode). While active: show the tile-aligned iso grid
   *  (hiding the default one so there's a single grid), and lock left-drag rotate so clicks place
   *  tiles instead of dropping to orbit (right-drag pan + wheel zoom still work). */
  setBuildBrush(brush: TileBrush | null) {
    this.brush = brush;
    this.orbit.lockRotate = !!brush;
    this.rectAnchor = null; this.clearRectPreview(); // drop any in-progress rectangle drag
    this.painting = false; this.touchTap = null; this.strokeCells.clear(); this.activePointers.clear(); this.multiTouch = false;
    this.shiftAnchor = null; this.clearEraseHighlight(); this.eraseHover = null;
    if (this.ghost) { this.dropMesh(this.ghost); this.ghost = null; } // rebuilt for the new brush on next hover
    for (const g of this.ghostParts) this.dropMesh(g.mesh); this.ghostParts = [];
    if (!this.tileGrid) {
      const g = new THREE.GridHelper(CharacterEngine.TILE * 24, 24, 0x4a6a9a, 0x30425e);
      (g.material as THREE.Material).transparent = true; (g.material as THREE.Material).opacity = 0.5;
      // shift by half a cell so grid LINES fall on tile edges (tiles fill cells, not straddle crossings)
      g.position.set(CharacterEngine.TILE / 2, 0.0015, CharacterEngine.TILE / 2); this.scene.add(g); this.tileGrid = g;
    }
    this.tileGrid.visible = !!brush;
    this.grid.visible = brush ? false : !this.floorMesh; // one grid at a time
    // if the mouse is hovering a cell, re-show the ghost for the new brush immediately (so R / 1-9 update
    // the preview without needing a mouse move)
    if (brush && this.hovering && this.lastHover) this.moveGhost(this.lastHover);
  }
  clearTiles() {
    if (!this.cells.size) return;
    this.beginAction();
    for (const [key, c] of this.cells) { this.snapshotCell(key); for (const m of this.cellMeshes(c)) this.tileGroup.remove(m); }
    this.cells.clear();
    this.billboards = this.billboards.filter((m) => m === this.ghost || this.ghostParts.some((g) => g.mesh === m)); // keep only the hover ghost(s)
    this.clearEraseHighlight();
    this.commitAction();
  }
  /** Serialise every placed tile (floor/rug/walls/furniture) for a preset; textures are re-resolved by name on load. */
  tilesState(): TileSave[] {
    const out: TileSave[] = [];
    for (const [key, cell] of this.cells) {
      const [gx, gy] = key.split(',').map(Number);
      const nm = (m: THREE.Mesh) => m.userData.tileName as string | undefined;
      if (cell.floor && nm(cell.floor)) out.push({ gx, gy, name: nm(cell.floor)!, slot: 'floor' });
      if (cell.rug && nm(cell.rug)) out.push({ gx, gy, name: nm(cell.rug)!, slot: 'rug' });
      for (const w of cell.walls) if (nm(w)) out.push({ gx, gy, name: nm(w)!, slot: 'wall' });
      for (const f of cell.furniture) if (nm(f)) out.push({ gx, gy, name: nm(f)!, slot: 'furniture' }); // array order = stack order
    }
    return out;
  }
  /** Rebuild one saved tile (React resolves the texture + size from the name). No undo entry - see resetHistory(). */
  addSavedTile(gx: number, gy: number, brush: TileBrush) {
    if (!this.tileGroup.parent) this.scene.add(this.tileGroup);
    const prev = this.brush; this.brush = brush; this.placeBrush(gx, gy); this.brush = prev; // reuse the placement path (no parts on a saved brush)
  }
  /** Wipe the whole undo/redo timeline (tiles + props) - used after a preset load so it starts fresh. */
  resetHistory() { this.undoStack = []; this.redoStack = []; this.txBefore = null; this.onHistory?.(false, false); }

  // --- Phase 0: 3D prop preview + world-scale calibration (temporary, drives the browser/gizmo later) ---
  /** Load a resolved item model (glb + texture) into the scene, sitting on the ground beside the character. */
  // makeMaterial is a custom shader that samples raw UVs (it ignores texture.matrix), so a UV fix must be
  // baked into the geometry's uv attribute. Rebuild from the stored ORIGINAL uvs each time.
  private applyUvXf(uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[], xf: PropXf) {
    const { flipU, flipV, rot } = xf;
    const a = (rot * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
    for (const { geo, orig } of uvMeshes) {
      const uv = geo.getAttribute('uv'); if (!uv) continue; const arr = uv.array as Float32Array;
      for (let i = 0; i < orig.length; i += 2) {
        let u = orig[i], v = orig[i + 1];
        if (flipU) u = 1 - u; if (flipV) v = 1 - v;
        if (rot) { const du = u - 0.5, dv = v - 0.5; u = 0.5 + du * cos - dv * sin; v = 0.5 + du * sin + dv * cos; }
        arr[i] = u; arr[i + 1] = v;
      }
      uv.needsUpdate = true;
    }
  }
  /** Convert glb+texture into a ready prop object (material, normals, scale, UV fix) - not yet placed. */
  private async buildProp(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, subMesh?: string | null): Promise<{ obj: THREE.Object3D; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] }> {
    const obj = (await glbToGltf(glb)).scene;
    isolateSubMesh(obj, subMesh); // modular model file (e.g. one FBX of weapon parts): keep only the named part
    const tex = texture ? await bytesToTexture(texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = [];
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
      m.material = mat; m.frustumCulled = false;
      const uv = m.geometry.getAttribute('uv'); if (uv) uvMeshes.push({ geo: m.geometry, orig: (uv.array as Float32Array).slice() });
    });
    obj.scale.setScalar(baseScale * this.propMult);
    return { obj, uvMeshes };
  }
  private groundProp(obj: THREE.Object3D) { obj.position.y = 0; obj.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(obj); obj.position.y -= box.min.y; } // base rests on y=0
  private worldFromClient(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    this.setRayClient(e.clientX, e.clientY); // viewRect-aware
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }
  // --- prop undo/redo: each prop action pushes do/undo closures onto the shared history timeline ---
  private pushProp(undo: () => void, redo: () => void) {
    this.undoStack.push({ kind: 'props', undo, redo });
    if (this.undoStack.length > CharacterEngine.HISTORY_CAP) this.undoStack.shift();
    this.redoStack = [];
    this.onHistory?.(this.canUndo(), this.canRedo());
  }
  private captureXform(o: THREE.Object3D): Xform { return { pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone() }; }
  private applyXform(o: THREE.Object3D, x: Xform) { o.position.copy(x.pos); o.quaternion.copy(x.quat); o.scale.copy(x.scale); o.updateMatrixWorld(true); }
  private sameXform(a: Xform, b: Xform) { return a.pos.equals(b.pos) && a.quat.equals(b.quat) && a.scale.equals(b.scale); }
  private cloneAttach(a: PropAttach | null): PropAttach | null { return a ? { kind: a.kind, boneName: a.boneName, actorId: a.actorId, targetObj: a.targetObj, offset: a.offset.clone(), charScale: a.charScale } : null; }
  private sameAttach(a: PropAttach | null, b: PropAttach | null) { if (!a && !b) return true; if (!a || !b) return false; return a.kind === b.kind && a.boneName === b.boneName && a.actorId === b.actorId && a.targetObj === b.targetObj && a.offset.equals(b.offset); }
  private capturePropState(p: PlacedProp): PropState { return { kind: 'prop', xform: this.captureXform(p.obj), attach: this.cloneAttach(p.attach) }; }
  private selProps(): PlacedProp[] { return this.selection.filter((o) => o.kind === 'prop').map((o) => (o as { prop: PlacedProp }).prop); }
  private selActors(): Actor[] { return this.selection.filter((o) => o.kind === 'actor').map((o) => (o as { actor: Actor }).actor); }
  private sameObj(a: SceneObject, b: SceneObject) { return a.kind === b.kind && (a.kind === 'actor' ? a.actor === (b as { actor: Actor }).actor : a.prop === (b as { prop: PlacedProp }).prop); }
  private inSel(o: SceneObject) { return this.selection.some((x) => this.sameObj(x, o)); }
  /** An actor's authored home position, not root.position: updateSceneTransforms rewrites the root
   *  from this every frame, so a drag that wrote the root would be undone immediately. */
  private objPos(o: SceneObject): THREE.Vector3 { return o.kind === 'actor' ? o.actor.pos : o.prop.obj.position; }
  private setObjPos(o: SceneObject, v: THREE.Vector3, key = false) {
    if (o.kind === 'actor') { o.actor.pos.copy(v); if (key) this.writeDragPos(o.actor); this.applyActorTransform(o.actor); }
    else { o.prop.obj.position.copy(v); if (key) this.writePropDragKey(o.prop); o.prop.obj.updateMatrixWorld(true); }
  }
  private applyActorTransform(a: Actor) { a.root.position.copy(a.pos); this.applyActorYaw(a); a.root.updateMatrixWorld(true); }
  private captureObjState(o: SceneObject): ObjState {
    if (o.kind === 'prop') return this.capturePropState(o.prop);
    const a = o.actor;
    return { kind: 'actor', pos: a.pos.clone(), facing: a.facing, charScale: a.charScale, stick: a.stickToFloor, autoFace: a.autoFace, follow: a.follow ? { ...a.follow, offset: a.follow.offset.clone() } : null };
  }
  private applyObjState(o: SceneObject, st: ObjState) {
    if (o.kind === 'prop' && st.kind === 'prop') { this.applyPropState(o.prop, st); return; }
    if (o.kind !== 'actor' || st.kind !== 'actor') return;
    const a = o.actor;
    a.pos.copy(st.pos); a.facing = st.facing; a.stickToFloor = st.stick; a.autoFace = st.autoFace;
    a.follow = st.follow ? { ...st.follow, offset: st.follow.offset.clone() } : null;
    this.followOrder = null;
    if (a.charScale !== st.charScale) this.withActor(a, () => this.setCharScale(st.charScale));
    this.applyActorTransform(a);
    this.emitActors();
  }
  private sameObjState(a: ObjState, b: ObjState): boolean {
    if (a.kind === 'prop' && b.kind === 'prop') return this.sameXform(a.xform, b.xform) && this.sameAttach(a.attach, b.attach);
    if (a.kind === 'actor' && b.kind === 'actor') return a.pos.equals(b.pos) && a.facing === b.facing && a.charScale === b.charScale && a.stick === b.stick && a.autoFace === b.autoFace && JSON.stringify(a.follow) === JSON.stringify(b.follow);
    return false;
  }
  private pushObjStateHistory(o: SceneObject, before: ObjState, after: ObjState) {
    if (this.sameObjState(before, after)) return;
    this.pushProp(() => this.applyObjState(o, before), () => this.applyObjState(o, after));
  }
  private applyPropState(p: PlacedProp, s: PropState) { void 0; p.attach = this.cloneAttach(s.attach); this.applyXform(p.obj, s.xform); if (this.selectedProp === p.obj) this.onPropSelect?.(this.propInfo(p)); }
  private pushPropStateHistory(p: PlacedProp, before: PropState, after: PropState) {
    if (this.sameXform(before.xform, after.xform) && this.sameAttach(before.attach, after.attach)) return; // no-op
    this.pushProp(() => this.applyPropState(p, before), () => this.applyPropState(p, after));
  }
  /** Record adding a prop (place or duplicate): undo detaches + de-lists it, redo re-attaches. Object stays alive. */
  private pushPropAdd(rec: PlacedProp) {
    this.pushProp(
      () => { this.propGroup.remove(rec.obj); const i = this.props.indexOf(rec); if (i >= 0) this.props.splice(i, 1); if (this.selectedProp === rec.obj) this.selectProp(null); },
      () => { this.propGroup.add(rec.obj); if (this.props.indexOf(rec) < 0) this.props.push(rec); },
    );
  }
  // --- sticky follow: after the pose updates, drive each attached prop from its target's world matrix ---
  private _followM = new THREE.Matrix4();
  private boneByName(name: string, actor?: Actor): THREE.Object3D | null {
    const act = actor ?? this.active;
    // The bone map is only built once a survivor is posed, and prop bones are plain nodes rather than
    // skin joints, so fall back to its own rig subtree rather than to whoever happens to be active.
    return act.bodyBones.get(name) ?? act.bodyMeshes[0]?.skeleton?.bones.find((b) => b.name === name)
      ?? act.bodyRoot()?.getObjectByName(name) ?? null;
  }
  actorById(id: string | undefined): Actor | null { return id ? (this.actors.find((a) => a.id === id) ?? null) : null; }
  private attachTarget(a: PropAttach): THREE.Object3D | null {
    if (a.kind !== 'bone') return a.targetObj ?? null;
    return this.boneByName(a.boneName || '', this.actorById(a.actorId) ?? this.actors[0]);
  }
  private updateStickyProps() {
    if (!this.props.length) return;
    for (const p of this.props) {
      const a = p.attach; if (!a || p.obj === this.propDragging || this.dragGroup?.some((d) => d.o.kind === 'prop' && d.o.prop === p) || this.modal?.items.some((it) => it.o.kind === 'prop' && it.o.prop === p) || this.touchGesture?.items.some((it) => it.o.kind === 'prop' && it.o.prop === p)) continue; // skip props the user is actively moving (drag / group-drag / modal / gesture)
      const target = this.attachTarget(a);
      if (!target) continue;
      if (a.kind === 'prop' && !this.props.some((r) => r.obj === target)) continue; // target prop was deleted: freeze until it returns
      target.updateWorldMatrix(true, false); // refresh the target's world matrix from the freshly-posed skeleton / moved prop
      this._followM.multiplyMatrices(target.matrixWorld, a.offset); // propGroup is untransformed, so target-world == prop-local
      this._followM.decompose(p.obj.position, p.obj.quaternion, p.obj.scale);
      // A bone offset is baked in the scaled rig's frame. Resizing the character moves the prop in
      // toward the body (right: it stays on the mouth/hip) but must not resize the prop itself.
      const owner = a.kind === 'bone' ? (this.actorById(a.actorId) ?? this.actors[0]) : null;
      if (owner && a.charScale !== owner.charScale) p.obj.scale.multiplyScalar(a.charScale / owner.charScale);
      p.obj.updateMatrixWorld(true);
    }
  }
  private isDescendantOf(o: THREE.Object3D | null, anc: THREE.Object3D): boolean { let c = o; while (c) { if (c === anc) return true; c = c.parent; } return false; }
  /** The bone the hit surface is actually skinned to (dominant weight across the triangle). This maps a
   *  thigh-surface point to Bip01_*_Thigh, not the nearest joint pivot (which can be the knee/Calf). */
  private boneFromFace(mesh: THREE.SkinnedMesh, face: { a: number; b: number; c: number }): THREE.Object3D | null {
    const geo = mesh?.geometry, skel = mesh?.skeleton;
    const si = geo?.getAttribute('skinIndex'), sw = geo?.getAttribute('skinWeight');
    if (!si || !sw || !skel) return null;
    const acc = new Map<number, number>();
    for (const v of [face.a, face.b, face.c]) for (let k = 0; k < 4; k++) {
      const idx = si.getComponent(v, k), w = sw.getComponent(v, k);
      if (w > 0) acc.set(idx, (acc.get(idx) ?? 0) + w);
    }
    let best = -1, bestW = 0;
    for (const [idx, w] of acc) if (w > bestW) { bestW = w; best = idx; }
    return best >= 0 ? (skel.bones[best] ?? null) : null;
  }
  private nearestBone(point: THREE.Vector3, actor?: Actor): THREE.Object3D | null {
    const act = actor ?? this.active;
    const skel = act.bodyMeshes[0]?.skeleton; if (!skel) return null;
    const skipDress = !act.dressVisibleNow(); // with the skirt off, never attach to a dress bone - snap to the nearest real bone instead
    let best: THREE.Object3D | null = null, bd = Infinity; const wp = new THREE.Vector3();
    for (const b of skel.bones) {
      if (skipDress && CharacterEngine.DRESS_BONES.includes(b.name)) continue;
      b.getWorldPosition(wp); const d = wp.distanceToSquared(point); if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  /** Re-bake an attached prop's follow offset at its current pose, stamping the character scale it
   *  was taken at. Called after anything that moves the prop by hand (drag, gizmo, modal, reset). */
  private rebakeAttach(p: PlacedProp) {
    const a = p.attach; if (!a) return;
    const t = this.attachTarget(a); if (!t) return;
    a.offset.copy(this.offsetFrom(t, p.obj));
    a.charScale = (a.kind === 'bone' ? this.actorById(a.actorId) : null)?.charScale ?? this.charScale;
  }
  /** Offset that reproduces the prop's current world pose relative to a target (target-local -> prop world). */
  private offsetFrom(target: THREE.Object3D, obj: THREE.Object3D): THREE.Matrix4 {
    target.updateWorldMatrix(true, false); obj.updateMatrixWorld(true);
    return new THREE.Matrix4().copy(target.matrixWorld).invert().multiply(obj.matrixWorld);
  }
  /** What the cursor is over, in priority order: character body -> another prop -> the ground plane. */
  private pickSurface(e: { clientX: number; clientY: number }, exclude: THREE.Object3D): SurfacePick | null {
    this.setRayClient(e.clientX, e.clientY); // viewRect-aware
    const bodies: { m: THREE.SkinnedMesh; a: Actor }[] = [];
    for (const a of this.actors) if (a.visible) for (const m of a.bodyMeshes) bodies.push({ m, a });
    const targets: THREE.Object3D[] = bodies.map((b) => b.m);
    for (const q of this.props) if (q.obj !== exclude) targets.push(q.obj);
    // With a survivor's skirt off, let the ray pass THROUGH its dress faces (fused into the body mesh)
    // to the leg behind. The test is per survivor, since only some of them wear one.
    const hit = this.raycaster.intersectObjects(targets, true).find((h) => {
      if (this.isDescendantOf(h.object, exclude)) return false;
      const owner = bodies.find((b) => this.isDescendantOf(h.object, b.m));
      if (owner && !owner.a.dressVisibleNow() && h.face && this.withActor(owner.a, () => this.isDressFace(h.object as THREE.SkinnedMesh, h.face!))) return false;
      return true;
    });
    if (hit) {
      const owner = bodies.find((b) => this.isDescendantOf(hit.object, b.m));
      const onBody = !!owner;
      let propRoot: THREE.Object3D | null = null;
      if (!onBody) { let root: THREE.Object3D | null = hit.object; while (root && root.parent !== this.propGroup) root = root.parent; propRoot = root; }
      const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize() : null;
      return { point: hit.point.clone(), onBody, actor: owner?.a ?? null, propRoot, normal, mesh: onBody ? (hit.object as THREE.SkinnedMesh) : null, face: hit.face ?? null };
    }
    const g = this.worldFromClient(e); // nothing solid under the cursor: fall back to the floor
    return g ? { point: g, onBody: false, actor: null, propRoot: null, normal: new THREE.Vector3(0, 1, 0) } : null;
  }
  private pickHint(pick: SurfacePick | null): 'character' | 'prop' | 'floor' | null { return !pick ? null : pick.onBody ? 'character' : pick.propRoot ? 'prop' : 'floor'; }
  /** Position a prop at a surface pick (optionally surface-aligned) and return the attachment it implies (or null = grounded). */
  private attachFromPick(obj: THREE.Object3D, pick: SurfacePick, align: boolean, preserveOrient = false): PropAttach | null {
    obj.position.copy(pick.point);
    if (!preserveOrient && align && pick.normal) obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pick.normal); // orient +Y to the surface (skipped when the caller already set the final orientation, e.g. a scroll-rotated placement)
    if (!pick.onBody && !pick.propRoot) this.groundProp(obj); else obj.updateMatrixWorld(true);
    if (pick.onBody && pick.actor) { const bone = (pick.mesh && pick.face ? this.boneFromFace(pick.mesh, pick.face) : null) ?? this.nearestBone(pick.point, pick.actor); if (bone) return { kind: 'bone', boneName: bone.name, actorId: pick.actor.id, offset: this.offsetFrom(bone, obj), charScale: pick.actor.charScale }; }
    if (pick.propRoot) return { kind: 'prop', targetObj: pick.propRoot, offset: this.offsetFrom(pick.propRoot, obj), charScale: this.charScale };
    return null;
  }
  /** Resolve a sticky prop's drop: attach to whatever surface it was released over, else ground + detach. */
  private resolveStick(p: PlacedProp, e: { clientX: number; clientY: number }) {
    if (!p.sticky) { p.attach = null; return; } // free move: never attaches
    const pick = this.pickSurface(e, p.obj);
    p.attach = pick ? this.attachFromPick(p.obj, pick, p.align) : null;
  }
  private attachLabel(a: PropAttach | null): string | null {
    if (!a) return null;
    if (a.kind !== 'bone') return 'another prop';
    const who = this.actors.length > 1 ? (this.actorById(a.actorId)?.name ?? '?') + ' / ' : '';
    return `bone: ${who}${a.boneName}`;
  }
  private propInfo(p: PlacedProp) { return { name: (p.obj.userData.propName as string) || 'prop', count: this.selection.length,  texXf: { ...p.uvXf }, sticky: p.sticky, align: p.align, attached: this.attachLabel(p.attach), attachments: p.attachSel ? [...p.attachSel.entries()].map(([slot, o]) => ({ slot, partName: o.partName })) : [] }; }
  private refreshSel(p: PlacedProp) { if (this.selectedProp === p.obj) this.onPropSelect?.(this.propInfo(p)); }

  // --- selection outline: a back-face shell, expanded a hair in screen space, drawn as a thin rim ---
  private ensureOutlineMat(): THREE.ShaderMaterial {
    if (this.outlineMat) return this.outlineMat;
    this.outlineMat = new THREE.ShaderMaterial({
      uniforms: { thickness: { value: 0.006 }, color: { value: new THREE.Color(0x6ea8fe) } },
      vertexShader: 'uniform float thickness; void main(){ vec4 clip = projectionMatrix * modelViewMatrix * vec4(position,1.0); vec3 vn = normalize(normalMatrix * normal); vec2 dir = normalize((projectionMatrix * vec4(vn,0.0)).xy); clip.xy += dir * thickness * clip.w; gl_Position = clip; }',
      fragmentShader: 'uniform vec3 color; void main(){ gl_FragColor = vec4(color, 1.0); }',
      side: THREE.BackSide, depthTest: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    return this.outlineMat;
  }
  /** A geometry clone whose normals are averaged across coincident vertices, so a hard-edged mesh (a box)
   *  expands into one connected shell instead of tearing apart at the corners. */
  private smoothNormalsGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    const g = geo.clone();
    const pos = g.getAttribute('position'), nrm = g.getAttribute('normal');
    if (!pos || !nrm) return g;
    const sum = new Map<string, [number, number, number]>();
    const key = (i: number) => `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
    for (let i = 0; i < pos.count; i++) { const k = key(i); const a = sum.get(k) || [0, 0, 0]; a[0] += nrm.getX(i); a[1] += nrm.getY(i); a[2] += nrm.getZ(i); sum.set(k, a); }
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { const a = sum.get(key(i))!; const l = Math.hypot(a[0], a[1], a[2]) || 1; out[i * 3] = a[0] / l; out[i * 3 + 1] = a[1] / l; out[i * 3 + 2] = a[2] / l; }
    g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
    return g;
  }
  private rebuildOutline() {
    this.clearOutline();
    if (!this.selProps().length) return;
    const mat = this.ensureOutlineMat();
    for (const rec of this.selProps()) rec.obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry.getAttribute('normal')) return;
      const out = new THREE.Mesh(this.smoothNormalsGeometry(m.geometry), mat); // owns a smoothed-normal clone (disposed on clear)
      out.matrixAutoUpdate = false; out.matrixWorldAutoUpdate = false; out.matrixWorld.copy(m.matrixWorld);
      out.frustumCulled = false; out.renderOrder = -1; out.raycast = () => {}; // drawn under the prop, never picked
      this.scene.add(out);
      this.outline.push({ src: m, out });
    });
  }
  private clearOutline() { for (const { out } of this.outline) { this.scene.remove(out); out.geometry.dispose(); } this.outline = []; }
  private updateOutline() { for (const { src, out } of this.outline) out.matrixWorld.copy(src.matrixWorld); } // mirror the (possibly animated) prop each frame

  // --- Blender-style modal transforms: G/R/S grab the selected prop and it follows the mouse with no gizmo;
  //     X/Y/Z constrain to a world axis (press again to release); click / Enter confirm, right-click / Esc cancel ---
  /** Whether the interactive gizmo handles are drawn (off = Blender-style keyboard transforms only). */
  setShowGizmo(on: boolean) { this.showGizmo = on; const g = this.ensureGizmo(); if (on && this.selectedProp) g.attach(this.selectedProp); else g.detach(); }
  /** Defaults applied to newly placed props (sticky-armed / align-to-surface). */
  setStickyDefault(on: boolean) { this.stickyDefault = on; }
  setAlignDefault(on: boolean) { this.alignDefault = on; }
  /** The rendered viewport in canvas-relative CSS pixels. When an export aspect is active the scene renders into a
   *  centered sub-rect (letterboxed), so clicks/gizmo/projection must map to THIS rect, not the full canvas - else
   *  everything is offset by the letterbox margin. `viewRect` is buffer px (GL viewport, y bottom-up); convert. */
  private viewRectCss(): { x: number; y: number; w: number; h: number } {
    const r = this.renderer.domElement.getBoundingClientRect(), v = this.viewRect;
    if (!v || !this.vw || !this.vh) return { x: 0, y: 0, w: r.width, h: r.height };
    const sx = r.width / this.vw, sy = r.height / this.vh;
    return { x: v.x * sx, y: (this.vh - v.y - v.h) * sy, w: v.w * sx, h: v.h * sy };
  }
  private worldToScreen(v: THREE.Vector3): { x: number; y: number } {
    const p = v.clone().project(this.camera); const r = this.renderer.domElement.getBoundingClientRect(), vr = this.viewRectCss();
    return { x: r.left + vr.x + (p.x * 0.5 + 0.5) * vr.w, y: r.top + vr.y + (-p.y * 0.5 + 0.5) * vr.h };
  }
  private setRayClient(cx: number, cy: number) {
    const r = this.renderer.domElement.getBoundingClientRect(), vr = this.viewRectCss();
    this.raycaster.setFromCamera(new THREE.Vector2(((cx - r.left - vr.x) / vr.w) * 2 - 1, -((cy - r.top - vr.y) / vr.h) * 2 + 1), this.camera);
  }
  private axisIndex(a: 'x' | 'y' | 'z') { return a === 'x' ? 0 : a === 'y' ? 1 : 2; }
  /** Parameter t of the point on the line (P + t*u) closest to the mouse ray - lets an axis-locked grab track the cursor. */
  private axisParam(P: THREE.Vector3, u: THREE.Vector3, cx: number, cy: number): number {
    this.setRayClient(cx, cy); const ray = this.raycaster.ray;
    const w0 = P.clone().sub(ray.origin), b = u.dot(ray.direction), d = u.dot(w0), eDot = ray.direction.dot(w0), denom = 1 - b * b;
    return Math.abs(denom) < 1e-6 ? d : (b * eDot - d) / denom;
  }
  private modalItem(o: SceneObject): ModalItem {
    const isA = o.kind === 'actor';
    return {
      o,
      startPos: this.objPos(o).clone(),
      startQuat: isA ? new THREE.Quaternion() : o.prop.obj.quaternion.clone(),
      startScale: isA ? new THREE.Vector3(1, 1, 1) : o.prop.obj.scale.clone(),
      startFacing: isA ? o.actor.facing : 0,
      startCharScale: isA ? o.actor.charScale : 1,
      before: this.captureObjState(o),
    };
  }
  private modalLabel(): string | null {
    const m = this.modal; if (!m) return null;
    const name = m.mode === 'move' ? 'Move' : m.mode === 'rotate' ? 'Rotate' : 'Scale';
    return m.axis ? `${name} ${m.axis.toUpperCase()}` : name;
  }
  startModalTransform(mode: 'move' | 'rotate' | 'scale') {
    if (this.modal || !this.propMode) return;
    const recs = this.selection.filter((o) => !(o.kind === 'actor' && o.actor.locked)); const sp = this.lastPointer; if (!recs.length || !sp) return;
    this.dragFrame = Math.round(this.t * this.fps);
    const items: ModalItem[] = recs.map((o) => this.modalItem(o));
    const pivot = new THREE.Vector3();
    for (const it of items) pivot.add(it.startPos);
    pivot.multiplyScalar(1 / items.length);
    const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, pivot);
    this.setRayClient(sp.x, sp.y);
    const planeStart = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, planeStart)) planeStart.copy(pivot);
    const center = this.worldToScreen(pivot);
    this.modal = {
      mode, axis: null, items, pivot, plane, planeStart, center,
      startAngle: Math.atan2(sp.y - center.y, sp.x - center.x), startDist: Math.hypot(sp.x - center.x, sp.y - center.y) || 1, axisT0: 0,
    };
    this.propDragging = null; this.orbit.enabled = false; // sticky-follow is suspended for all modal items (see updateStickyProps)
    if (this.gizmo) this.gizmo.enabled = false; // don't let a gizmo handle also react to the confirming click
    this.onModalChange?.(this.modalLabel());
  }
  modalSetAxis(axis: 'x' | 'y' | 'z') {
    const m = this.modal; if (!m) return;
    m.axis = m.axis === axis ? null : axis; // pressing the same axis again clears the constraint
    if (m.axis && m.mode === 'move' && this.lastPointer) m.axisT0 = this.axisParam(m.pivot, CharacterEngine.MODAL_AXIS[m.axis], this.lastPointer.x, this.lastPointer.y);
    if (this.lastPointer) this.updateModal(this.lastPointer.x, this.lastPointer.y);
    this.onModalChange?.(this.modalLabel());
  }
  private updateModal(cx: number, cy: number) {
    const m = this.modal; if (!m) return;
    if (m.mode === 'move') {
      const delta = new THREE.Vector3();
      if (!m.axis) { this.setRayClient(cx, cy); const pt = new THREE.Vector3(); if (!this.raycaster.ray.intersectPlane(m.plane, pt)) return; delta.copy(pt).sub(m.planeStart); }
      else { const u = CharacterEngine.MODAL_AXIS[m.axis]; delta.copy(u).multiplyScalar(this.axisParam(m.pivot, u, cx, cy) - m.axisT0); }
      for (const it of m.items) this.setObjPos(it.o, new THREE.Vector3().copy(it.startPos).add(delta), true);
    } else if (m.mode === 'rotate') {
      const angle = Math.atan2(cy - m.center.y, cx - m.center.x) - m.startAngle;
      const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
      const axisDir = m.axis ? CharacterEngine.MODAL_AXIS[m.axis] : viewDir;
      const sign = m.axis ? (Math.sign(axisDir.dot(viewDir)) || 1) : 1; // keep screen-clockwise = clockwise as seen
      const q = new THREE.Quaternion().setFromAxisAngle(axisDir, angle * sign);
      const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
      for (const it of m.items) {
        const np = new THREE.Vector3().copy(it.startPos).sub(m.pivot).applyQuaternion(q).add(m.pivot); // orbit around the shared pivot
        // A tipped survivor breaks stick-to-floor and the local-Y ground measure, so an actor takes yaw only.
        if (it.o.kind === 'actor') { it.o.actor.facing = it.startFacing + yaw; this.setObjPos(it.o, np, true); }
        else { it.o.prop.obj.position.copy(np); it.o.prop.obj.quaternion.copy(q).multiply(it.startQuat); it.o.prop.obj.updateMatrixWorld(true); }
      }
    } else {
      const f = Math.hypot(cx - m.center.x, cy - m.center.y) / m.startDist;
      const i = m.axis ? this.axisIndex(m.axis) : -1;
      for (const it of m.items) {
        if (it.o.kind === 'actor') { // uniform only: charScale, never the root's scale
          this.setObjPos(it.o, new THREE.Vector3().copy(it.startPos).sub(m.pivot).multiplyScalar(f).add(m.pivot), true);
          const act = it.o.actor; this.withActor(act, () => this.setCharScale(it.startCharScale * f));
          continue;
        }
        const o = it.o.prop.obj;
        if (i < 0) { o.position.copy(it.startPos).sub(m.pivot).multiplyScalar(f).add(m.pivot); o.scale.copy(it.startScale).multiplyScalar(f); }
        else { o.position.copy(it.startPos); o.position.setComponent(i, m.pivot.getComponent(i) + (it.startPos.getComponent(i) - m.pivot.getComponent(i)) * f); o.scale.copy(it.startScale); o.scale.setComponent(i, it.startScale.getComponent(i) * f); }
        o.updateMatrixWorld(true);
      }
    }
  }
  private pushMultiState(entries: { o: SceneObject; before: ObjState; after: ObjState }[]) {
    const changed = entries.filter((e) => !this.sameObjState(e.before, e.after));
    if (!changed.length) return;
    this.pushProp(() => { for (const e of changed) this.applyObjState(e.o, e.before); }, () => { for (const e of changed) this.applyObjState(e.o, e.after); });
  }
  modalConfirm() {
    const m = this.modal; if (!m) return;
    this.modal = null; this.propDragging = null; this.orbit.enabled = true; if (this.gizmo) this.gizmo.enabled = true;
    for (const it of m.items) if (it.o.kind === 'prop') this.rebakeAttach(it.o.prop); // re-bake offsets for attached props
    this.pushMultiState(m.items.map((it) => ({ o: it.o, before: it.before, after: this.captureObjState(it.o) })));
    this.refreshSelPrimary(); this.emitActors(); this.onModalChange?.(null);
  }
  modalCancel() {
    const m = this.modal; if (!m) return;
    this.modal = null; this.propDragging = null; this.orbit.enabled = true; if (this.gizmo) this.gizmo.enabled = true;
    for (const it of m.items) this.applyObjState(it.o, it.before);
    this.refreshSelPrimary(); this.onModalChange?.(null);
    this.emitActors();
  }

  // --- Blender-style modal transform for pose nodes (G move / R rotate, X/Y/Z axis lock) ---
  boneModalActive(): boolean { return !!this.boneModal; }
  private boneModalLabel(): string { const m = this.boneModal!; return (m.mode === 'move' ? 'Move' : 'Rotate') + (m.axis === 'view' ? '' : ' ' + m.axis.toUpperCase()); }
  /** Start moving/rotating the selected node(s) with the mouse (no button held; a click confirms, Esc cancels).
   *  Move reuses the real handle drag, so it behaves exactly like click-dragging the node (IK bends the limb). */
  startBoneModal(mode: 'move' | 'rotate') {
    if (!this.editMode || this.boneModal || this.drag) return;
    const names = this.selectedBones.filter((n) => this.bodyBones.has(n)); const sp = this.lastPointer;
    if (!names.length || !sp) return;
    const primary = names[names.length - 1];
    if (mode === 'move') {
      const handle = this.activeHandles().find((h) => h.bone === primary); if (!handle) return;
      this.startDrag(handle, { clientX: sp.x, clientY: sp.y }); // full IK/aim/move drag, incl. co-selected nodes + undo snapshot
      if (!this.drag) return;
      this.boneModal = { mode, axis: 'view', bones: names, start: new Map(), centerScreen: { x: 0, y: 0 }, startAngle: 0 };
    } else {
      const start = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>(), pivot = new THREE.Vector3();
      for (const n of names) { const b = this.bodyBones.get(n)!; start.set(n, { quat: b.quaternion.clone(), pos: b.position.clone() }); pivot.add(b.getWorldPosition(new THREE.Vector3())); }
      pivot.multiplyScalar(1 / names.length);
      const centerScreen = this.worldToScreen(pivot);
      this.dragBefore = this.snapshotEdits(names); // one undo entry for the whole rotate
      this.boneModal = { mode, axis: 'view', bones: names, start, centerScreen, startAngle: Math.atan2(sp.y - centerScreen.y, sp.x - centerScreen.x) };
      this.orbit.enabled = false;
      this.emitTwist(this.bodyBones.get(primary)); // show the rotate gizmo right away
    }
    this.onModalChange?.(this.boneModalLabel());
  }
  boneModalAxis(axis: 'x' | 'y' | 'z') {
    const m = this.boneModal; if (!m) return;
    m.axis = m.axis === axis ? 'view' : axis; // pressing the same axis again frees it
    if (m.mode === 'move' && this.drag) this.drag.axisLock = m.axis === 'view' ? undefined : CharacterEngine.MODAL_AXIS[m.axis].clone();
    if (this.lastPointer) this.updateBoneModal(this.lastPointer.x, this.lastPointer.y);
    if (m.mode === 'rotate') this.emitTwist(this.bodyBones.get(m.bones[m.bones.length - 1])); // gizmo reflects the newly picked axis
    this.onModalChange?.(this.boneModalLabel());
  }
  private updateBoneModal(cx: number, cy: number) {
    const m = this.boneModal; if (!m) return;
    if (m.mode === 'move') { this.updateDrag({ clientX: cx, clientY: cy }); return; } // exactly the handle drag (IK/aim/move/free)
    const angle = Math.atan2(cy - m.centerScreen.y, cx - m.centerScreen.x) - m.startAngle;
    const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
    const axisDir = m.axis === 'view' ? viewDir : CharacterEngine.MODAL_AXIS[m.axis];
    const sign = m.axis === 'view' ? 1 : (Math.sign(axisDir.dot(viewDir)) || 1); // screen-clockwise stays clockwise
    const qWorld = new THREE.Quaternion().setFromAxisAngle(axisDir, angle * sign);
    for (const n of m.bones) { const b = this.bodyBones.get(n)!, st = m.start.get(n)!; const pq = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion(); const qLocal = pq.clone().invert().multiply(qWorld).multiply(pq); b.quaternion.copy(qLocal).multiply(st.quat); b.updateMatrixWorld(true); } // each node spins about its own origin
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    this.posePropFollow(); this.syncEditRigsToBody(); this.updateBoneHighlight();
    this.emitTwist(this.bodyBones.get(m.bones[m.bones.length - 1])); // keep the rotate gizmo on the node as it spins
  }
  confirmBoneModal() {
    const m = this.boneModal; if (!m) return;
    this.boneModal = null; this.orbit.enabled = true;
    if (m.mode === 'move') { this.commitDrag(); this.drag = null; this.onTwist?.(null); this.onModalChange?.(null); return; } // commitDrag writes the edit + pushes undo
    this.rigs.bodyRig()?.root.updateMatrixWorld(true); // once, so followPoseOf reads current world matrices
    for (const name of m.bones) { const bone = this.bodyBones.get(name), base = this.followPoseOf(name) ?? this.boneBase.get(name); if (!bone || !base) continue; this.writeEdit(name, base.quat.clone().invert().multiply(bone.quaternion), bone.position.clone().sub(base.pos)); }
    this.applyBoneOverrides(); this.onBoneEdit?.();
    if (this.dragBefore) { this.pushBoneHistory(this.dragBefore, this.snapshotEdits(m.bones)); this.dragBefore = null; }
    this.onTwist?.(null); // hide the rotate gizmo
    this.onModalChange?.(null);
  }
  cancelBoneModal() {
    const m = this.boneModal; if (!m) return;
    this.boneModal = null; this.orbit.enabled = true;
    if (m.mode === 'move') this.drag = null;
    this.onTwist?.(null); // hide the rotate gizmo (both modes)
    if (this.dragBefore) { this.restoreEdits(this.dragBefore); this.dragBefore = null; } // undo the in-progress transform
    this.applyBoneOverrides(); // re-pose from the restored edit -> back to the pre-modal pose
    this.onModalChange?.(null);
  }
  private refreshSelPrimary() { const ps = this.selProps(); const p = ps[ps.length - 1]; if (p) this.refreshSel(p); }

  // --- Two-finger touch transform: twist rotates + pinch scales the whole selection around its centroid ---
  /** Mobile: keep two-finger gestures on the camera even while a prop is selected (frame the shot without deselecting). */
  setCameraLock(on: boolean) { this.camLock = on; }
  /** Mobile: a tap toggles a prop in/out of the selection and a drag draws a marquee, instead of moving props. */
  setSelectMode(on: boolean) { this.selectMode = on; }
  private startTouchGesture(a: { x: number; y: number }, b: { x: number; y: number }) {
    const recs = this.selection.filter((o) => !(o.kind === 'actor' && o.actor.locked)); if (!recs.length) return;
    const items: ModalItem[] = recs.map((o) => this.modalItem(o));
    const pivot = new THREE.Vector3();
    for (const it of items) pivot.add(it.startPos);
    pivot.multiplyScalar(1 / items.length);
    this.touchGesture = { items, pivot, startAngle: Math.atan2(b.y - a.y, b.x - a.x), startDist: Math.hypot(b.x - a.x, b.y - a.y) || 1 };
    this.propDown = null; this.dragGroup = null; this.dragGround = null; this.propDragging = null; this.orbit.enabled = false; // drop any single-finger drag the first finger started
  }
  private updateTouchGesture(a: { x: number; y: number }, b: { x: number; y: number }) {
    const g = this.touchGesture; if (!g) return;
    const angle = Math.atan2(b.y - a.y, b.x - a.x) - g.startAngle;
    const f = (Math.hypot(b.x - a.x, b.y - a.y) || 1) / g.startDist;
    const q = new THREE.Quaternion().setFromAxisAngle(this.camera.getWorldDirection(new THREE.Vector3()), angle); // twist about the view axis
    const off = new THREE.Vector3();
    const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
    for (const it of g.items) {
      off.copy(it.startPos).sub(g.pivot).multiplyScalar(f).applyQuaternion(q); // scale + rotate the offset about the shared pivot
      const np = new THREE.Vector3().copy(g.pivot).add(off);
      if (it.o.kind === 'actor') {
        it.o.actor.facing = it.startFacing + yaw; this.setObjPos(it.o, np, true);
        const act = it.o.actor; this.withActor(act, () => this.setCharScale(it.startCharScale * f));
        continue;
      }
      it.o.prop.obj.position.copy(np);
      it.o.prop.obj.quaternion.copy(q).multiply(it.startQuat);
      it.o.prop.obj.scale.copy(it.startScale).multiplyScalar(f);
      it.o.prop.obj.updateMatrixWorld(true);
    }
  }
  private endTouchGesture() {
    const g = this.touchGesture; if (!g) return;
    this.touchGesture = null; this.orbit.enabled = true;
    for (const it of g.items) if (it.o.kind === 'prop') this.rebakeAttach(it.o.prop); // re-bake offsets for attached props
    this.pushMultiState(g.items.map((it) => ({ o: it.o, before: it.before, after: this.captureObjState(it.o) })));
    this.refreshSelPrimary(); this.emitActors();
  }
  /** Phase-0 helper: drop a prop in a row beside the character (used by the temp calibration buttons). */
  async addProp(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, name: string, subMesh?: string | null): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh);
    obj.position.set((this.props.length - 1.5) * 0.35, 0, 0.6);
    this.propGroup.add(obj); this.groundProp(obj);
    this.props.push({ id: this.nextPropId(), obj, baseScale, uvMeshes, uvXf: { flipU: false, flipV: false, rot: 0 }, sticky: false, align: false, attach: null });
    const s = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
    console.log(`[prop] ${name}: base=${baseScale} mult=${this.propMult.toFixed(3)} -> ${s.x.toFixed(3)}x${s.y.toFixed(3)}x${s.z.toFixed(3)} units`);
  }
  /** Start cursor-attach placement: the prop rides the cursor until a click drops it (right-click cancels). */
  async beginPropPlacement(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, name: string, subMesh?: string | null): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    this.cancelPropPlacement();
    this.selectProp(null); // clean state while placing: only the hint shows, no stale inspector/gizmo
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh);
    obj.userData.propName = name;
    this.propGroup.add(obj); this.groundProp(obj);
    this.pending = { obj, uvMeshes, baseScale };
    this.pendingSpin = 0; this.pendingBaseQuat.copy(obj.quaternion); this.orbit.enabled = false; // suspend orbit zoom so the wheel rotates the prop instead
    this.onPlacing?.(name); // highlight this item's thumbnail until it's placed
  }
  cancelPropPlacement() { if (this.pending) { this.propGroup.remove(this.pending.obj); this.pending.obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); this.pending = null; } this.pendingDown = null; this.pendingPick = null; this.pendingSpin = 0; this.orbit.enabled = true; this.onPlacementHint?.(null); this.onPlacing?.(null); }
  /** The riding prop tracks whatever is under the cursor (character surface -> prop -> floor), with a live hint. */
  private movePending(e: { clientX: number; clientY: number }) {
    if (!this.pending) return;
    const pick = this.pickSurface(e, this.pending.obj); if (!pick) return;
    const o = this.pending.obj; o.position.copy(pick.point);
    const onSurface = pick.onBody || pick.propRoot;
    const sticky = this.pending.dup ? this.pending.dup.sticky : this.stickyDefault;
    const align = this.pending.dup ? this.pending.dup.align : this.alignDefault;
    if (align && onSurface && pick.normal) o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pick.normal); // live align preview
    else o.quaternion.copy(this.pendingBaseQuat); // spin-free base (identity for a fresh prop, the source rotation for a duplicate) so the scroll spin below never compounds as the cursor moves
    if (!onSurface) this.groundProp(o);
    if (this.pendingSpin) { // scroll-to-rotate on top of the base: about the mesh's surface normal when stuck+aligned to it, else about the camera view axis
      const axis = (sticky && align && onSurface && pick.normal) ? pick.normal.clone() : this.camera.getWorldDirection(new THREE.Vector3());
      const parentQ = o.parent ? o.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.applyQuaternion(parentQ.invert()).normalize(), this.pendingSpin));
    }
    o.updateMatrixWorld(true);
    this.pendingPick = pick;
    this.onPlacementHint?.(this.pickHint(pick));
  }
  private commitPending() {
    if (!this.pending) return;
    const dup = this.pending.dup;
    const align = dup ? dup.align : this.alignDefault;
    const rec: PlacedProp = { id: this.nextPropId(), obj: this.pending.obj, baseScale: this.pending.baseScale, uvMeshes: this.pending.uvMeshes, uvXf: dup ? dup.uvXf : { flipU: false, flipV: false, rot: 0 }, sticky: dup ? dup.sticky : this.stickyDefault, align, attach: null };
    // dropped onto the character or another prop: auto-stick + follow, so it lands exactly where you aimed
    const pick = this.pendingPick;
    if (pick && (pick.onBody || pick.propRoot)) { rec.attach = this.attachFromPick(rec.obj, pick, align, true); rec.sticky = true; } // preserve the placement orientation (align + any scroll rotation) instead of re-aligning
    this.props.push(rec);
    this.pushPropAdd(rec);
    if (dup?.attachSel?.size) { rec.attachSel = dup.attachSel; const sel = [...dup.attachSel.entries()]; void (async () => { for (const [slot, opt] of sel) await this.mountPropPart(rec, slot, opt); if (this.selectedProp === rec.obj) { this.rebuildOutline(); this.refreshSel(rec); } })(); } // re-mount weapon parts on the duplicate
    this.pending = null; this.pendingDown = null; this.pendingPick = null; this.pendingSpin = 0; this.orbit.enabled = true; this.onPlacementHint?.(null); this.onPlacing?.(null);
    this.selectProp(rec.obj); // the just-placed prop is selected + ready to nudge
  }

  // --- prop selection + move/rotate/scale gizmo ---
  private ensureGizmo(): TransformControls {
    if (this.gizmo) return this.gizmo;
    const g = new TransformControls(this.camera, this.renderer.domElement);
    // strip TransformControls down to the 3 single-axis handles (drop the plane + centre + free handles):
    // remove them from the visual + picker groups once (they're built in the constructor, never rebuilt).
    const keep: Record<string, Set<string>> = { translate: new Set(['X', 'Y', 'Z']), rotate: new Set(['X', 'Y', 'Z']), scale: new Set(['X', 'Y', 'Z', 'XYZ']) };
    const inner = (g as unknown as { _gizmo?: { gizmo: Record<string, THREE.Object3D>; picker: Record<string, THREE.Object3D> } })._gizmo;
    if (inner) for (const mode of ['translate', 'rotate', 'scale']) for (const grp of [inner.gizmo[mode], inner.picker[mode]]) { if (grp) for (const c of [...grp.children]) if (!keep[mode].has(c.name)) grp.remove(c); }
    // pointerdown fires before makeOrbit's mousedown, so this flips orbit off before it can start a rotate.
    // Also bracket the drag with a transform snapshot so one gizmo drag = one undo entry.
    g.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      this.orbit.enabled = !dragging;
      const p = this.selectedProp ? this.props.find((r) => r.obj === this.selectedProp) : null;
      if (dragging) { this.gizmoBeforeState = p ? this.capturePropState(p) : null; this.propDragging = p ? p.obj : null; }
      else if (p && this.gizmoBeforeState) {
        this.propDragging = null;
        this.rebakeAttach(p); // re-bake fine-tuned offset
        this.pushPropStateHistory(p, this.gizmoBeforeState, this.capturePropState(p));
        this.gizmoBeforeState = null;
      } else this.propDragging = null;
    });
    this.scene.add(g.getHelper());
    this.gizmo = g;
    return g;
  }
  /** Entering/leaving the 3D Props sub-tab: enable prop clicks + point the gizmo at the current camera. */
  setPropMode(on: boolean) { this.propMode = on; this.propPointers.clear(); this.touchGesture = null; if (on) this.ensureGizmo().camera = this.camera; else { this.modalCancel(); this.selectProp(null); } }
  setGizmoMode(mode: 'translate' | 'rotate' | 'scale') { this.ensureGizmo().setMode(mode); }
  /** On touch, lift the aim above the fingertip (beat occlusion) so selection / drag / placement land where you look. */
  private aimClient(e: { clientX: number; clientY: number; pointerType?: string }): { clientX: number; clientY: number } {
    return e.pointerType === 'touch' ? { clientX: e.clientX, clientY: e.clientY - CharacterEngine.TOUCH_AIM } : { clientX: e.clientX, clientY: e.clientY };
  }
  /** One pick over props and survivors: nearest wins, so a prop in front of a body picks the prop by
   *  depth rather than by a category rule. Clothing meshes count, or a dressed survivor is unclickable. */
  private pickSceneObject(e: { clientX: number; clientY: number }, touch = false): SceneObject | null {
    const hit = this.raycastScene(e, touch);
    if (!hit) return null;
    let o: THREE.Object3D | null = hit;
    while (o) { if (o.parent === this.propGroup) { const rec = this.props.find((r) => r.obj === o); return rec ? { kind: 'prop', prop: rec } : null; } o = o.parent; }
    o = hit;
    while (o) { const a = this.actors.find((x) => x.root === o); if (a) return { kind: 'actor', actor: a }; o = o.parent; }
    return null;
  }
  private raycastScene(e: { clientX: number; clientY: number }, touch = false): THREE.Object3D | null {
    const targets: THREE.Object3D[] = this.props.map((p) => p.obj);
    for (const a of this.actors) if (a.visible && !a.locked) targets.push(...a.hitMeshes());
    if (!targets.length) return null;
    const cx = e.clientX, cy = e.clientY; // tap directly on the prop; the fingertip ring below forgives near-misses
    const tryAt = (px: number, py: number): { obj: THREE.Object3D; dist: number } | null => {
      this.setRayClient(px, py); // viewRect-aware
      const hit = this.raycaster.intersectObjects(targets, true)[0];
      return hit ? { obj: hit.object, dist: hit.distance } : null;
    };
    const center = tryAt(cx, cy);
    if (center || !touch) return center?.obj ?? null;
    let best: { obj: THREE.Object3D; dist: number } | null = null; // touch miss: sample a fingertip-radius ring, take the nearest
    const R = CharacterEngine.TOUCH_PICK_R;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const h = tryAt(cx + Math.cos(a) * R, cy + Math.sin(a) * R); if (h && (!best || h.dist < best.dist)) best = h; }
    return best?.obj ?? null;
  }
  /** Replace the selection with a single prop (or clear it). */
  selectProp(obj: THREE.Object3D | null) {
    const rec = obj ? this.props.find((p) => p.obj === obj) : null;
    this.applySelection(rec ? [{ kind: 'prop', prop: rec }] : []);
  }
  /** Clear the transform selection. Never touches the active actor: the tabs keep dressing it. */
  clearSelection() { this.applySelection([]); }
  selectActor(a: Actor | null) { this.applySelection(a ? [{ kind: 'actor', actor: a }] : []); }
  /** Shift-click: add the prop to the selection, or remove it if already selected. */
  toggleSelectProp(obj: THREE.Object3D) {
    const rec = this.props.find((p) => p.obj === obj); if (!rec) return;
    this.toggleSelect({ kind: 'prop', prop: rec });
  }
  private toggleSelect(o: SceneObject) {
    this.applySelection(this.inSel(o) ? this.selection.filter((x) => !this.sameObj(x, o)) : [...this.selection, o]);
  }
  /** Marquee: select these props (additive keeps the current selection). */
  selectObjs(objs: SceneObject[], additive: boolean) {
    if (!additive) { this.applySelection(objs); return; }
    const merged = [...this.selection];
    for (const o of objs) if (!merged.some((x) => this.sameObj(x, o))) merged.push(o);
    this.applySelection(merged);
  }
  /** Props whose bounding-box centre projects to a screen point inside the client-px box. */
  private objectsInRect(x0: number, y0: number, x1: number, y1: number): SceneObject[] {
    const r = this.renderer.domElement.getBoundingClientRect();
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1), minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const c = new THREE.Vector3(), box = new THREE.Box3(), out: SceneObject[] = [];
    const inBox = (v: THREE.Vector3) => {
      c.copy(v).project(this.camera); if (c.z >= 1) return false; // behind the camera
      const sx = r.left + (c.x * 0.5 + 0.5) * r.width, sy = r.top + (-c.y * 0.5 + 0.5) * r.height;
      return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
    };
    for (const p of this.props) { box.setFromObject(p.obj); if (!box.isEmpty() && inBox(box.getCenter(new THREE.Vector3()))) out.push({ kind: 'prop', prop: p }); }
    for (const a of this.actors) {
      if (!a.visible || a.locked) continue;
      const b = a.bodyBounds;
      const mid = new THREE.Vector3(a.root.position.x, a.root.position.y + (b ? (b.maxY - b.minY) * 0.5 : 0.85), a.root.position.z);
      if (inBox(mid)) out.push({ kind: 'actor', actor: a });
    }
    return out;
  }
  private applySelection(objs: SceneObject[]) {
    this.selection = objs;
    const primary = objs.length ? objs[objs.length - 1] : null;
    const primProp = [...objs].reverse().find((o) => o.kind === 'prop') as { prop: PlacedProp } | undefined;
    this.selectedProp = primProp ? primProp.prop.obj : null;
    if (primary?.kind === 'actor') this.setActiveActor(primary.actor);
    const g = this.ensureGizmo();
    if (primProp && objs.length === 1 && this.showGizmo) g.attach(primProp.prop.obj); else g.detach(); // draggable handles are single-select only
    this.rebuildOutline();
    for (const a of this.actors) if (a.ring) a.ring.visible = objs.some((o) => o.kind === 'actor' && o.actor === a);
    this.onPropSelect?.(primProp ? this.propInfo(primProp.prop) : null);
    this.onSceneSelect?.({ actors: this.selActors().map((a) => a.id), props: this.selProps().length });
  }
  deleteSelectedProp() {
    for (const a of this.selActors()) if (this.actors.length > 1) this.removeActor(a);
    const recs = this.selProps(); if (!recs.length) { this.applySelection([]); return; }
    this.applySelection([]);
    for (const rec of recs) { this.propGroup.remove(rec.obj); const i = this.props.indexOf(rec); if (i >= 0) this.props.splice(i, 1); } // detached, not disposed, so undo can restore them
    this.pushProp(
      () => { for (const rec of recs) { this.propGroup.add(rec.obj); if (this.props.indexOf(rec) < 0) this.props.push(rec); } },
      () => { for (const rec of recs) { this.propGroup.remove(rec.obj); const j = this.props.indexOf(rec); if (j >= 0) this.props.splice(j, 1); } this.applySelection(this.selection.filter((o) => o.kind !== 'prop' || !recs.includes(o.prop))); },
    );
  }
  /** Live-rescale every placed prop (calibration slider). */
  setPropMult(m: number) {
    this.propMult = m;
    for (const p of this.props) { p.obj.position.y = 0; p.obj.scale.setScalar(p.baseScale * m); p.obj.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(p.obj); p.obj.position.y -= box.min.y; }
  }
  /** Per-prop UV fix (flip U / flip V / rotate) baked into the selected prop's uv attribute, for outlier meshes. */
  setSelectedPropTexXf(xf: PropXf) {
    const o = this.selectedProp; if (!o) return;
    const p = this.props.find((r) => r.obj === o); if (!p) return;
    const before = { ...p.uvXf };
    const apply = (v: PropXf) => { p.uvXf = { ...v }; this.applyUvXf(p.uvMeshes, p.uvXf); this.refreshSel(p); };
    apply(xf);
    this.pushProp(() => apply(before), () => apply(xf));
  }
  /** Clone one prop (own geometry so a later UV fix stays independent) into the scene, nudged, with its parts re-mounted. */
  private cloneProp(src: PlacedProp): PlacedProp {
    const obj = src.obj.clone(true);
    const stale: THREE.Object3D[] = []; // drop the shared-clone weapon parts; the copy re-mounts its own below
    obj.traverse((o) => { if (o.userData.isAttachment) stale.push(o); });
    for (const s of stale) s.parent?.remove(s);
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = [];
    let k = 0;
    obj.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      m.geometry = m.geometry.clone(); // detach from the source so a later UV fix on either doesn't cross over
      if (m.geometry.getAttribute('uv')) { uvMeshes.push({ geo: m.geometry, orig: src.uvMeshes[k].orig.slice() }); k++; }
    });
    obj.userData.propName = src.obj.userData.propName;
    obj.position.copy(src.obj.position); obj.scale.copy(src.obj.scale); obj.rotation.copy(src.obj.rotation);
    this.propGroup.add(obj);
    obj.position.x += 0.2; obj.position.z += 0.2; // nudge so the copy is visible
    this.groundProp(obj);
    const rec: PlacedProp = { id: this.nextPropId(), obj, baseScale: src.baseScale, uvMeshes, uvXf: { ...src.uvXf }, sticky: src.sticky, align: src.align, attach: null }; // copy inherits toggles but starts detached
    this.props.push(rec);
    if (rec.uvXf.flipU || rec.uvXf.flipV || rec.uvXf.rot) this.applyUvXf(uvMeshes, rec.uvXf);
    if (src.attachSel?.size) { const sel = [...src.attachSel.entries()]; void (async () => { for (const [slot, opt] of sel) await this.mountPropPart(rec, slot, opt); if (this.selectedProp === rec.obj) { this.rebuildOutline(); this.refreshSel(rec); } })(); }
    return rec;
  }
  // --- survivors in the scene -----------------------------------------------------------------------
  private emitActors() {
    this.onActors?.(this.actors.map((a) => this.actorInfo(a)), this.active.id);
  }
  actorInfo(a: Actor): ActorInfo {
    return {
      id: a.id, name: a.name, gender: a.gender, scale: a.charScale, heldWorldSize: a.heldWorldSize,
      pos: (a.posKeys.length || a.follow) ? [a.root.position.x, a.root.position.y, a.root.position.z] : [a.pos.x, a.pos.y, a.pos.z],
      driven: a.posKeys.length > 0 || !!a.follow, facing: a.facing,
      hidden: !a.visible, locked: a.locked, stick: a.stickToFloor, autoFace: a.autoFace,
      follow: a.follow ? { target: a.follow.targetId, bone: a.follow.boneName, offset: [a.follow.offset.x, a.follow.offset.y, a.follow.offset.z], lag: a.follow.lagFrames } : null,
      clip: { name: a.editClipName, start: a.startOffset, speed: a.clipSpeed, loop: a.clipLoop },
      keys: a.posKeys.length,
    };
  }
  listActors(): ActorInfo[] { return this.actors.map((a) => this.actorInfo(a)); }
  activeActorId() { return this.active.id; }
  addActor(name?: string): Actor {
    const id = 'a' + (++this.actorSeq + 1);
    const a = new Actor(id, name || 'Survivor ' + (this.actors.length + 1), this.scene);
    this.actors.push(a);
    this.followOrder = null;
    a.pos.set((this.actors.length - 1) * 0.7, 0, 0);
    this.withActor(a, () => { this.addShadow(); this.buildActorRing(a); });
    this.applyActorTransform(a);
    this.setActiveActor(a);
    this.emitActors();
    return a;
  }
  removeActor(a: Actor) {
    if (this.actors.length <= 1) return;                    // a scene always keeps one survivor
    const i = this.actors.indexOf(a); if (i < 0) return;
    for (const p of this.props) if (p.attach?.kind === 'bone' && p.attach.actorId === a.id) p.attach = null; // its attached props stay where they are
    for (const x of this.actors) if (x.follow?.targetId === a.id) x.follow = null;
    const line = this.pathLines.get(a.id);
    if (line) { this.scene.remove(line); line.geometry.dispose(); this.pathLines.delete(a.id); }
    this.actors.splice(i, 1);
    this.followOrder = null;
    this.applySelection(this.selection.filter((o) => !(o.kind === 'actor' && o.actor === a)));
    if (this.active === a) this.setActiveActor(this.actors[Math.min(i, this.actors.length - 1)]);
    for (const kind of [...new Set(a.rigs.rigs.map((r) => r.kind))]) a.rigs.removeKind(kind);
    a.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    this.scene.remove(a.root);
    this.emitActors();
  }
  setActiveActor(a: Actor) {
    if (!this.actors.includes(a)) return;
    if (this.loadDepth > 0) { this.pendingActive = a === this.active ? null : a; return; } // a load owns the active slot until it finishes
    if (a === this.active) return;
    const prev = this.active;
    if (this.editMode || this.withActor(prev, () => this.previewActive())) this.withActor(prev, () => this.restoreBase());
    this.active = a;
    if (this.editMode) this.retargetEditTo(a);
    else if (this.previewActive()) { this.buildBoneMap(); this.captureBoneBase(); this.applyBoneOverrides(); }
    this.refreshRingColors();
    this.onClipName?.(a.editClipName ?? '');
    this.onBoneSelect?.(a.selectedBones);
    this.onDressState?.({ worn: a.dressWorn, shown: a.dressVisibleNow() });
    this.onEditState?.({ active: this.editMode, clip: a.editClipName, editable: !!a.editText, bones: this.editMode ? this.handleList().map((h) => h.bone) : [] });
    this.emitActors();
  }
  setActiveActorId(id: string) { const a = this.actorById(id); if (a) this.setActiveActor(a); }
  renameActor(id: string, name: string) { const a = this.actorById(id); if (!a) return; a.name = name; this.emitActors(); }
  setActorHidden(id: string, on: boolean) {
    const a = this.actorById(id); if (!a) return;
    a.visible = !on; a.root.visible = !on;
    if (on) this.applySelection(this.selection.filter((o) => !(o.kind === 'actor' && o.actor === a)));
    this.emitActors();
  }
  setActorLocked(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.locked = on; this.emitActors(); }
  setActorPos(id: string, x: number, y: number, z: number) {
    const a = this.actorById(id); if (!a) return;
    if (a.posKeys.length) { this.setPosKey(a, Math.round(this.t * this.fps), new THREE.Vector3(x, y, z)); this.solveScene(); this.emitActors(); return; }
    a.pos.set(x, y, z); this.solveScene(); this.emitActors();
  }
  setActorFacingDeg(id: string, deg: number) {
    const a = this.actorById(id); if (!a) return;
    a.facing = -deg * Math.PI / 180; this.solveScene(); this.emitActors();
  }
  setActorStick(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.stickToFloor = on; this.solveScene(); this.emitActors(); }
  setActorAutoFace(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.autoFace = on; this.solveScene(); this.emitActors(); }
  setActorClipTiming(id: string, start: number, speed: number, loop: boolean) {
    const a = this.actorById(id); if (!a) return;
    a.startOffset = start; a.clipSpeed = Math.max(0.05, speed); a.clipLoop = loop;
    a.rigs.setLoop(loop); a.finished = false;
    this.emitActors();
  }
  /** target '' clears the constraint. offset is in the TARGET's facing space, so "behind" stays behind. */
  setActorFollow(id: string, cfg: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null) {
    const a = this.actorById(id); if (!a) return;
    a.follow = cfg && cfg.target ? { targetId: cfg.target, boneName: cfg.bone, offset: new THREE.Vector3(...cfg.offset), lagFrames: Math.max(0, cfg.lag) } : null;
    this.followOrder = null;
    this.solveScene(); // resolve where everyone now stands, so the panel reports it rather than last frame
    this.emitActors();
  }
  /** A flat ring under the feet. The prop outline shader has no skinning, so a hull shell on a
   *  SkinnedMesh would render in bind pose: a T-posed ghost beside the animating body. */
  private buildActorRing(a: Actor) {
    if (a.ring) return;
    const geo = new THREE.RingGeometry(0.30, 0.345, 48);
    const mat = new THREE.MeshBasicMaterial({ color: 0x5b8cff, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2; m.position.y = 0.0075; m.renderOrder = 3; m.visible = false;
    a.root.add(m); a.ring = m;
  }
  private refreshRingColors() {
    for (const a of this.actors) if (a.ring) (a.ring.material as THREE.MeshBasicMaterial).color.setHex(a === this.active ? 0xffb034 : 0x5b8cff);
  }
  /** A drag on an actor that already carries position keys writes the key at the playhead instead of
   *  its home position, or the drag would be discarded the moment the keys are sampled again. */
  private writeDragPos(a: Actor) {
    if (!a.posKeys.length) return;
    this.setPosKey(a, this.dragFrame, a.pos.clone());
  }
  private writePropDragKey(p: PlacedProp) {
    if (!p.posKeys?.length) return;
    const f = this.dragFrame, i = p.posKeys.findIndex((k) => k.f === f);
    if (i >= 0) p.posKeys[i] = { f, pos: p.obj.position.clone(), ease: p.posKeys[i].ease };
    else { p.posKeys.push({ f, pos: p.obj.position.clone(), ease: 'linear' }); p.posKeys.sort((x, y) => x.f - y.f); }
  }
  setPosKey(a: Actor, frame: number, pos: THREE.Vector3, ease: 'linear' | 'smooth' = 'linear') {
    const i = a.posKeys.findIndex((k) => k.f === frame);
    if (i >= 0) a.posKeys[i] = { f: frame, pos, ease: a.posKeys[i].ease };
    else { a.posKeys.push({ f: frame, pos, ease }); a.posKeys.sort((x, y) => x.f - y.f); }
    this.rebuildPathLine(a);
  }
  private rebuildPathLine(a: Actor) {
    const old = this.pathLines.get(a.id);
    if (old) { this.scene.remove(old); old.geometry.dispose(); this.pathLines.delete(a.id); }
    if (a.posKeys.length < 2 || !this.showPaths) return;
    const pts: THREE.Vector3[] = [];
    const f0 = a.posKeys[0].f, f1 = a.posKeys[a.posKeys.length - 1].f;
    const steps = Math.max(2, Math.min(240, f1 - f0));
    for (let i = 0; i <= steps; i++) { const t = (f0 + (f1 - f0) * (i / steps)) / this.fps; pts.push(this.actorWorldAt(a, t, 0).setY(0.02)); }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffb034, transparent: true, opacity: 0.7, depthWrite: false }));
    line.renderOrder = 2;
    this.scene.add(line); this.pathLines.set(a.id, line);
  }
  setShowPaths(on: boolean) { this.showPaths = on; for (const a of this.actors) this.rebuildPathLine(a); }
  /** React owns the asset catalog, so it performs the clone (buildPreset + applyPresetLook) and we
   *  only carry the placement across. */
  onDuplicateActor?: (srcId: string) => void;
  /** Placement + timing copied onto a freshly added survivor, offset so the copy is not inside the original. */
  copyPlacement(srcId: string, dstId: string) {
    const src = this.actorById(srcId), dst = this.actorById(dstId);
    if (!src || !dst) return;
    dst.pos.copy(src.pos).add(new THREE.Vector3(0.7, 0, 0));
    dst.facing = src.facing; dst.stickToFloor = src.stickToFloor; dst.autoFace = src.autoFace;
    dst.startOffset = src.startOffset; dst.clipSpeed = src.clipSpeed; dst.clipLoop = src.clipLoop;
    dst.posKeys = src.posKeys.map((k) => ({ f: k.f, pos: k.pos.clone(), ease: k.ease }));
    this.applyActorTransform(dst); this.rebuildPathLine(dst); this.emitActors();
  }
  activeHasBody() { return !!this.rigs.bodyRig(); }
  activeHasClip() { return !!this.rigs.clip; }
  /** React calls this once its callbacks are wired, so the first cast list is not lost. */
  refreshActors() { this.emitActors(); this.onSceneSelect?.({ actors: [], props: 0 }); }
  /** Duplicate every selected prop and select the copies. */
  duplicateSelectedProp() {
    for (const a of this.selActors()) this.onDuplicateActor?.(a.id);
    const srcs = this.selProps(); if (!srcs.length) return;
    const primary = srcs[srcs.length - 1];
    if (srcs.length === 1 && (primary.sticky || primary.attach)) { this.beginDuplicatePlacement(primary); return; } // sticky/attached: the copy rides the cursor and re-attaches the same way on drop
    const copies = srcs.map((src) => this.cloneProp(src));
    this.pushProp(
      () => { for (const rec of copies) { this.propGroup.remove(rec.obj); const i = this.props.indexOf(rec); if (i >= 0) this.props.splice(i, 1); } this.applySelection(this.selection.filter((o) => o.kind !== 'prop' || !copies.includes(o.prop))); },
      () => { for (const rec of copies) { this.propGroup.add(rec.obj); if (this.props.indexOf(rec) < 0) this.props.push(rec); } },
    );
    this.applySelection(copies.map((prop) => ({ kind: 'prop', prop }) as SceneObject));
  }
  /** Duplicate a sticky/attached prop into cursor-placement mode: the clone rides the cursor and, on drop,
   *  attaches + aligns the same way the source did (like first placing a prop). */
  private beginDuplicatePlacement(src: PlacedProp) {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    this.cancelPropPlacement();
    this.selectProp(null); // clean state while placing (only the hint shows)
    const obj = src.obj.clone(true);
    const stale: THREE.Object3D[] = []; obj.traverse((o) => { if (o.userData.isAttachment) stale.push(o); }); for (const s of stale) s.parent?.remove(s); // drop shared-clone parts; re-mount our own on drop
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = []; let k = 0;
    obj.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; m.geometry = m.geometry.clone(); if (m.geometry.getAttribute('uv')) { uvMeshes.push({ geo: m.geometry, orig: src.uvMeshes[k].orig.slice() }); k++; } });
    obj.userData.propName = src.obj.userData.propName;
    obj.rotation.copy(src.obj.rotation); obj.scale.copy(src.obj.scale);
    this.propGroup.add(obj);
    if (src.uvXf.flipU || src.uvXf.flipV || src.uvXf.rot) this.applyUvXf(uvMeshes, src.uvXf);
    this.pending = { obj, uvMeshes, baseScale: src.baseScale, dup: { sticky: src.sticky, align: src.align, uvXf: { ...src.uvXf }, attachSel: src.attachSel ? new Map(src.attachSel) : undefined } };
    this.pendingSpin = 0; this.pendingBaseQuat.copy(obj.quaternion); this.orbit.enabled = false; // suspend orbit zoom so the wheel rotates the duplicate instead
    this.onPlacing?.((obj.userData.propName as string) ?? null); // highlight the source item's thumbnail while the duplicate rides the cursor
    if (this.lastPointer) this.movePending({ clientX: this.lastPointer.x, clientY: this.lastPointer.y }); // snap to the cursor right away (Ctrl+D), don't sit at the origin until the mouse moves
    else { this.groundProp(obj); this.onPlacementHint?.('floor'); }
  }
  /** Reset every selected prop's rotation to 0 and scale to its calibrated default, keeping its footprint position. */
  resetSelectedProp() {
    const recs = this.selProps(); if (!recs.length) return;
    const entries = recs.map((p) => {
      const before = this.captureObjState({ kind: 'prop', prop: p });
      p.obj.rotation.set(0, 0, 0); p.obj.scale.setScalar(p.baseScale * this.propMult); this.groundProp(p.obj);
      this.rebakeAttach(p); // keep following at the reset pose
      return { o: { kind: 'prop', prop: p } as SceneObject, before, after: this.captureObjState({ kind: 'prop', prop: p }) };
    });
    this.pushMultiState(entries);
    this.refreshSelPrimary();
  }
  /** Inspector: arm/disarm sticky on every selected prop. Disarming detaches. */
  setSelectedPropSticky(on: boolean) {
    const recs = this.selProps().filter((p) => p.sticky !== on); if (!recs.length) return;
    const prev = recs.map((p) => ({ p, attach: this.cloneAttach(p.attach) }));
    for (const p of recs) { p.sticky = on; if (!on) p.attach = null; }
    this.pushProp(
      () => { for (const e of prev) { e.p.sticky = !on; e.p.attach = this.cloneAttach(e.attach); } this.refreshSelPrimary(); },
      () => { for (const e of prev) { e.p.sticky = on; if (!on) e.p.attach = null; } this.refreshSelPrimary(); },
    );
    this.refreshSelPrimary();
  }
  /** Inspector: whether the next attach orients each selected prop to the surface normal (vs keeps its rotation). */
  setSelectedPropAlign(on: boolean) {
    const recs = this.selProps().filter((p) => p.align !== on); if (!recs.length) return;
    for (const p of recs) p.align = on;
    this.pushProp(() => { for (const p of recs) p.align = !on; this.refreshSelPrimary(); }, () => { for (const p of recs) p.align = on; this.refreshSelPrimary(); });
    this.refreshSelPrimary();
  }
  /** Inspector: release the attachment on every selected prop; the props stay where they are. */
  detachSelectedProp() {
    const recs = this.selProps().filter((p) => p.attach); if (!recs.length) return;
    const prev = recs.map((p) => ({ p, attach: this.cloneAttach(p.attach) }));
    for (const p of recs) p.attach = null;
    this.pushProp(() => { for (const e of prev) e.p.attach = this.cloneAttach(e.attach); this.refreshSelPrimary(); }, () => { for (const e of prev) e.p.attach = null; this.refreshSelPrimary(); });
    this.refreshSelPrimary();
  }
  /** Mount (option) or clear (null) a weapon part in a slot of the selected prop - a child of the prop mesh, so
   *  it inherits every transform + sticky-follow. Mirrors setHeldAttachment but keyed to the placed prop. */
  async setPropAttachment(slot: string, option: AttachOption | null) {
    const target = this.selectedProp; if (!target) return;
    const p = this.props.find((r) => r.obj === target); if (!p) return;
    const before = p.attachSel?.get(slot) ?? null; // prior part in this slot, for undo
    await this.applyPropAttachment(p, slot, option);
    if ((before?.partName ?? null) !== (option?.partName ?? null)) { // a real change: record it (re-mounts are async but self-consistent)
      this.pushProp(() => { void this.applyPropAttachment(p, slot, before); }, () => { void this.applyPropAttachment(p, slot, option); });
    }
  }
  /** Mount/clear a weapon part and refresh the selection rim + inspector (the undoable unit). */
  private async applyPropAttachment(p: PlacedProp, slot: string, option: AttachOption | null) {
    await this.mountPropPart(p, slot, option);
    if (this.selectedProp === p.obj) this.rebuildOutline();
    this.refreshSel(p);
  }
  private async mountPropPart(p: PlacedProp, slot: string, option: AttachOption | null) {
    if (!p.parts) p.parts = new Map(); if (!p.attachSel) p.attachSel = new Map();
    const prev = p.parts.get(slot);
    if (prev) { prev.parent?.remove(prev); prev.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); p.parts.delete(slot); p.attachSel.delete(slot); }
    if (!option) return;
    const r = await resolveAttachmentPart(this.ctx, option);
    if (r.error || !this.props.includes(p)) return; // failed, or the prop was deleted mid-load
    const obj = (await glbToGltf(r.meshGlb)).scene;
    isolateSubMesh(obj, r.subMesh);
    const mat = makeMaterial(r.texture ? await bytesToTexture(r.texture, false) : this.white(), this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false; holder.matrix.copy(partMatrix(r.parentAttachment, r.selfAttachment)); // socket transform in model space
    holder.userData.isAttachment = true; holder.add(obj);
    p.obj.add(holder); // child of the prop root: follows scale, sticky-follow, gizmo/modal edits
    p.parts.set(slot, holder); p.attachSel.set(slot, option);
  }
  clearProps() {
    for (const p of this.props) { this.propGroup.remove(p.obj); p.obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); }
    this.props = [];
    this.pendingPropLinks = [];
    this.selectProp(null);
    // prop commands now reference disposed/detached objects; drop them but keep the tile (cell) timeline
    this.undoStack = this.undoStack.filter((e) => e.kind !== 'props');
    this.redoStack = this.redoStack.filter((e) => e.kind !== 'props');
    this.onHistory?.(this.canUndo(), this.canRedo());
  }
  private nextPropId(): string { return 'p' + (++this.propSeq); }

  // --- prop persistence (into a preset): serialise every placed prop, and rebuild them on load ---
  /** Serialise all placed props (transform + flags + sticky-attach offset + weapon parts) for a preset. */
  propsState(): PropSave[] {
    const idOf = (obj: THREE.Object3D | null | undefined) => this.props.find((p) => p.obj === obj)?.id ?? '';
    return this.props.map((p) => ({
      item: (p.obj.userData.propName as string) || 'prop', id: p.id,
      pos: p.obj.position.toArray(), quat: p.obj.quaternion.toArray(), scl: p.obj.scale.toArray(),
      uvXf: { ...p.uvXf }, sticky: p.sticky, align: p.align,
      attach: !p.attach ? null : p.attach.kind === 'bone'
        ? { kind: 'bone', boneName: p.attach.boneName ?? '', actorId: p.attach.actorId, offset: p.attach.offset.toArray() }
        : { kind: 'prop', targetId: idOf(p.attach.targetObj), offset: p.attach.offset.toArray() },
      attachments: p.attachSel ? [...p.attachSel.entries()].map(([slot, o]) => ({ slot, partName: o.partName })) : [],
    }));
  }
  /** Rebuild one saved prop. Call relinkPropAttachments() once after loading them all (for prop->prop sticky). */
  async addSavedProp(input: SavedPropInput): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    const { glb, texture, subMesh, baseScale, save, attachments } = input;
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh);
    obj.userData.propName = save.item;
    obj.position.fromArray(save.pos); obj.quaternion.fromArray(save.quat); obj.scale.fromArray(save.scl); obj.updateMatrixWorld(true);
    this.propGroup.add(obj);
    const rec: PlacedProp = { id: save.id, obj, baseScale, uvMeshes, uvXf: { ...save.uvXf }, sticky: save.sticky, align: save.align, attach: null };
    if (save.uvXf.flipU || save.uvXf.flipV || save.uvXf.rot) this.applyUvXf(uvMeshes, rec.uvXf);
    this.props.push(rec);
    const n = parseInt(save.id.replace(/\D/g, ''), 10); if (n > this.propSeq) this.propSeq = n; // don't reuse a loaded id
    // A v1 save has no actorId: it predates multiple survivors, so it belongs to the first one.
    if (save.attach?.kind === 'bone') { const owner = this.actorById(save.attach.actorId) ?? this.actors[0]; rec.attach = { kind: 'bone', boneName: save.attach.boneName, actorId: owner.id, offset: new THREE.Matrix4().fromArray(save.attach.offset), charScale: owner.charScale }; }
    else if (save.attach?.kind === 'prop') { rec.attach = { kind: 'prop', targetObj: null, offset: new THREE.Matrix4().fromArray(save.attach.offset), charScale: this.charScale }; this.pendingPropLinks.push({ rec, targetId: save.attach.targetId }); }
    for (const a of attachments) await this.mountPropPart(rec, a.slot, a.option);
  }
  /** After a batch of addSavedProp, wire each prop->prop sticky-attach to its target by id (drop if missing). */
  relinkPropAttachments() {
    for (const link of this.pendingPropLinks) {
      const target = this.props.find((r) => r.id === link.targetId);
      if (target && link.rec.attach) link.rec.attach.targetObj = target.obj; else link.rec.attach = null;
    }
    this.pendingPropLinks = [];
  }
  private dropMesh(m: THREE.Mesh) { this.tileGroup.remove(m); const i = this.billboards.indexOf(m); if (i >= 0) this.billboards.splice(i, 1); }

  private cellFromClient(e: { clientX: number; clientY: number }, aimLift = 0): { gx: number; gy: number } | null {
    this.setRayClient(e.clientX, e.clientY - aimLift); // viewRect-aware
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    const T = CharacterEngine.TILE;
    return { gx: Math.round(hit.x / T), gy: Math.round(hit.z / T) };
  }
  private flatQuad(tex: THREE.Texture, y: number, order: number, opacity = 1): THREE.Mesh {
    const T = CharacterEngine.TILE;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.4, opacity, depthWrite: false });
    mat.color.setScalar(this.light.ambient);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(T, T), mat);
    m.rotation.x = -Math.PI / 2; m.position.y = y; m.renderOrder = order;
    return m;
  }
  // A standing sprite (wall/furniture): a camera-facing quad sized from the authored px, its footprint
  // anchored on the ground. Its base overhangs the tile's front half (below the cell origin), so it must
  // render OVER the floor/rug tiles (renderOrder 1-3) or the floor's near half clips its bottom corners.
  // We draw it in the transparent pass at a higher renderOrder but keep depthWrite (as an alphaTest
  // cutout) so it still depth-sorts against the character and other standing sprites.
  private makeBillboard(tex: THREE.Texture, fullW: number, fullH: number, anchor: number, opacity = 1): THREE.Mesh {
    const w = fullW * CharacterEngine.OBJ_PX, h = fullH * CharacterEngine.OBJ_PX;
    const geo = new THREE.PlaneGeometry(w, h);
    geo.translate(0, h * (0.5 - anchor), 0); // the sprite's cell origin sits at the mesh origin (the cell)
    const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, transparent: true, opacity, depthWrite: opacity >= 1 });
    mat.color.setScalar(this.light.ambient);
    const m = new THREE.Mesh(geo, mat); m.userData.billboard = true;
    m.renderOrder = opacity >= 1 ? 5 : 6; // above floors/rugs; ghost (6) above placed sprites (5)
    return m;
  }
  // Add one standing sprite (wall/furniture) to a cell: re-placing the SAME tile replaces its own copy
  // (no z-fighting duplicate), a DIFFERENT one stacks. Furniture stacks (a lamp on a table); later items get
  // a higher renderOrder so they draw over earlier ones at the same near-equal depth.
  private addObjectMesh(gx: number, gy: number, tex: THREE.Texture, fullW: number, fullH: number, name: string | undefined, slot: 'wall' | 'furniture') {
    const key = `${gx},${gy}`; this.snapshotCell(key);
    let cell = this.cells.get(key); if (!cell) { cell = { walls: [], furniture: [] }; this.cells.set(key, cell); }
    const m = this.makeBillboard(tex, fullW, fullH, CharacterEngine.OBJ_ANCHOR);
    this.billboards.push(m); m.userData.tileName = name;
    const list = slot === 'wall' ? cell.walls : cell.furniture;
    const dup = list.findIndex((w) => w.userData.tileName === name);
    if (dup >= 0) { this.dropMesh(list[dup]); list.splice(dup, 1); }
    list.push(m);
    if (slot !== 'wall') cell.furniture.forEach((f, i) => { f.renderOrder = 6 + i; });
    m.position.x = gx * CharacterEngine.TILE; m.position.z = gy * CharacterEngine.TILE; this.tileGroup.add(m);
  }
  private placeBrush(gx: number, gy: number) {
    const b = this.brush; if (!b) return;
    const T = CharacterEngine.TILE;
    if (b.kind === 'object') {
      const slot = b.objectSlot ?? 'furniture';
      this.addObjectMesh(gx, gy, b.tex, b.fullW ?? 128, b.fullH ?? 256, b.name, slot);
      if (b.parts) for (const p of b.parts) this.addObjectMesh(gx + p.dx, gy + p.dy, p.tex, p.fullW, p.fullH, p.name, slot); // 2-tile couch / 2x2 bed: siblings alongside
      return;
    }
    const key = `${gx},${gy}`; this.snapshotCell(key);
    let cell = this.cells.get(key); if (!cell) { cell = { walls: [], furniture: [] }; this.cells.set(key, cell); }
    const m = this.flatQuad(b.tex, b.kind === 'rug' ? 0.004 : 0.002, b.kind === 'rug' ? 2 : 1);
    m.userData.tileName = b.name; // so floors/rugs serialise into a preset like objects do
    const slot = b.kind === 'rug' ? 'rug' : 'floor';
    if (cell[slot]) this.dropMesh(cell[slot]!);
    cell[slot] = m;
    m.position.x = gx * T; m.position.z = gy * T; this.tileGroup.add(m);
  }
  // stacked items of a cell in erase order (top first): furniture (last placed first), then walls, rug, floor
  private eraseOrder(cell: Cell): THREE.Mesh[] {
    const arr: THREE.Mesh[] = [];
    for (let i = cell.furniture.length - 1; i >= 0; i--) arr.push(cell.furniture[i]);
    for (let i = cell.walls.length - 1; i >= 0; i--) arr.push(cell.walls[i]);
    if (cell.rug) arr.push(cell.rug);
    if (cell.floor) arr.push(cell.floor);
    return arr;
  }
  private eraseAt(gx: number, gy: number, layer = 0) {
    const key = `${gx},${gy}`, cell = this.cells.get(key); if (!cell) return;
    const order = this.eraseOrder(cell); if (!order.length) return;
    const m = order[Math.min(Math.max(layer, 0), order.length - 1)];
    this.snapshotCell(key);
    if (this.eraseTarget === m) this.eraseTarget = null; // it's being deleted; don't restore its tint later
    const fi = cell.furniture.indexOf(m);
    if (fi >= 0) { cell.furniture.splice(fi, 1); cell.furniture.forEach((f, i) => { f.renderOrder = 6 + i; }); }
    else { const wi = cell.walls.indexOf(m); if (wi >= 0) cell.walls.splice(wi, 1); else if (cell.rug === m) cell.rug = undefined; else if (cell.floor === m) cell.floor = undefined; }
    this.dropMesh(m);
    if (!cell.furniture.length && !cell.walls.length && !cell.rug && !cell.floor) this.cells.delete(key);
  }
  // Erase highlight: tint the targeted stacked item red so it is obvious what a click would delete.
  private updateEraseHighlight(gx: number, gy: number) {
    this.eraseHover = { gx, gy };
    const cell = this.cells.get(`${gx},${gy}`);
    const order = cell ? this.eraseOrder(cell) : [];
    if (this.eraseLayer >= order.length) this.eraseLayer = order.length ? order.length - 1 : 0;
    const target = order.length ? order[this.eraseLayer] : null;
    if (target === this.eraseTarget) return;
    this.clearEraseHighlight();
    if (target) { this.eraseTarget = target; const mat = target.material as THREE.MeshBasicMaterial; this.eraseTargetColor.copy(mat.color); mat.color.setRGB(0.95, 0.18, 0.18); }
  }
  private clearEraseHighlight() {
    if (this.eraseTarget) { (this.eraseTarget.material as THREE.MeshBasicMaterial).color.copy(this.eraseTargetColor); this.eraseTarget = null; }
  }
  private hideGhost() { if (this.ghost) this.ghost.visible = false; for (const g of this.ghostParts) g.mesh.visible = false; }
  private moveGhost(e: { clientX: number; clientY: number }, aimLift = 0, shift = false) {
    let c = this.cellFromClient(e, aimLift); const b = this.brush;
    if (!c || !b) { this.hideGhost(); this.clearEraseHighlight(); this.eraseHover = null; return; }
    c = this.axisLock(c, shift); // keep the ghost on the locked axis while shift-drawing a line
    if (this.buildMode === 'erase') { this.hideGhost(); this.updateEraseHighlight(c.gx, c.gy); return; }
    this.clearEraseHighlight(); this.eraseHover = null;
    const T = CharacterEngine.TILE;
    if (!this.ghost) {
      this.ghost = b.kind === 'object' ? this.makeBillboard(b.tex, b.fullW ?? 128, b.fullH ?? 256, CharacterEngine.OBJ_ANCHOR, 0.55)
        : this.flatQuad(b.tex, b.kind === 'rug' ? 0.005 : 0.003, 3, 0.6);
      if (b.kind === 'object') this.billboards.push(this.ghost);
      this.tileGroup.add(this.ghost);
      // multi-tile brush: a translucent preview for each sibling sprite too
      if (b.kind === 'object' && b.parts) for (const p of b.parts) {
        const g = this.makeBillboard(p.tex, p.fullW, p.fullH, CharacterEngine.OBJ_ANCHOR, 0.55);
        this.billboards.push(g); this.tileGroup.add(g); this.ghostParts.push({ mesh: g, dx: p.dx, dy: p.dy });
      }
    }
    this.ghost.visible = true; this.ghost.position.x = c.gx * T; this.ghost.position.z = c.gy * T;
    for (const g of this.ghostParts) { g.mesh.visible = true; g.mesh.position.x = (c.gx + g.dx) * T; g.mesh.position.z = (c.gy + g.dy) * T; }
  }

  // Soft blob shadow under the character (matches the game's grounding shadow): a radial
  // black gradient on a small horizontal plane just above the floor.
  private addShadow() {
    const S = 256;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.32, 'rgba(0,0,0,0.28)'); // faster falloff
    g.addColorStop(0.65, 'rgba(0,0,0,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
    const D = 0.8; // shadow diameter (~character footprint)
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(D, D), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.006; // just above the floor to avoid z-fighting
    mesh.renderOrder = 1;
    mesh.scale.setScalar(this.charScale);
    mesh.visible = this.shadowOn;
    this.active.root.add(mesh);
    this.shadow = mesh;
  }
  setShadowVisible(on: boolean) { this.shadowOn = on; for (const a of this.actors) if (a.shadow) a.shadow.visible = on; }

  lightingObj() {
    const l = this.light;
    return { ambient: [l.ambient, l.ambient, l.ambient], keyDir: l.keyDir.slice(), keyColour: [l.keyBright, l.keyBright, l.keyBright] };
  }
  applyLighting() {
    const set = (o: THREE.Object3D) => {
      const u = (o as THREE.Mesh & { material?: THREE.ShaderMaterial }).material?.uniforms;
      if (!u) return;
      u.ambient?.value.set(this.light.ambient, this.light.ambient, this.light.ambient);
      u.keyColour?.value.set(this.light.keyBright, this.light.keyBright, this.light.keyBright);
      u.keyDir?.value.set(this.light.keyDir[0], this.light.keyDir[1], this.light.keyDir[2]);
    };
    for (const a of this.actors) {
      for (const rig of a.rigs.rigs) rig.root.traverse(set);
      for (const st of a.statics.values()) st.traverse(set);
      for (const h of a.held.values()) h.holder.traverse(set);
    }
    if (this.floorMat) this.floorMat.color.setScalar(this.light.ambient); // floor tracks ambient only
    // placed tiles are unlit sprites like the floor - tint them by ambient too (and the hover ghost)
    for (const c of this.cells.values()) for (const m of [c.floor, c.rug, ...c.walls, ...c.furniture]) if (m) (m.material as THREE.MeshBasicMaterial).color.setScalar(this.light.ambient);
    if (this.ghost) (this.ghost.material as THREE.MeshBasicMaterial).color.setScalar(this.light.ambient);
  }
  setLight(key: 'ambient' | 'keyBright' | 'kx' | 'ky' | 'kz', v: number) {
    if (key === 'kx') this.light.keyDir[0] = v; else if (key === 'ky') this.light.keyDir[1] = v; else if (key === 'kz') this.light.keyDir[2] = v;
    else this.light[key] = v;
    this.applyLighting();
  }
  resetLight() {
    this.light = { ambient: CHAR_LIGHTING.ambient[0], keyBright: CHAR_LIGHTING.keyColour[0], keyDir: [...CHAR_LIGHTING.keyDir] };
    this.applyLighting();
  }

  // ---- transport ----
  /** Scrub the master playhead. Every actor re-poses and the scene re-resolves, so a scrub, a live
   *  frame and an exported frame all land identically. */
  seekScene(frame: number) {
    this.t = Math.max(0, Math.min(this.sceneFrameCount(), frame)) / this.fps;
    this.poseAllActors();
    this.solveScene();
    this.onSceneFrame?.(this.t * this.fps, this.sceneFrameCount());
    this.emitActors(); // a scrub is pointer-rate, so the panel can afford to re-read where everyone now stands
  }
  sceneFrame() { return this.t * this.fps; }
  setSceneFps(n: number) { this.fps = Math.max(1, Math.min(120, Math.round(n))); for (const a of this.actors) a.spanSecCache = null; }
  setSceneFrames(n: number | null) { this.sceneFramesOverride = n == null ? null : Math.max(2, Math.round(n)); }
  /** Scrub the whole scene from a 0..1 fraction. The exporters call this, so an exported frame is
   *  the live frame: every survivor re-poses, follows resolve and stick-to-floor re-solves. */
  seek(frac: number) { this.seekScene(Math.max(0, Math.min(1, frac)) * this.sceneFrameCount()); }
  /** Scrub just the ACTIVE survivor's clip (the pose editor's own frame stepping). */
  private seekClip(frac: number) {
    const posing = this.editMode || this.previewActive(); // an edit riding normal playback (edit mode exited) must still re-pose each seek, so exports match the editor - not just while the pose editor is open
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), dur = this.rigs.duration();
    const tick = lo + Math.max(0, Math.min(1, frac)) * (hi - lo);
    const af = se > lo ? Math.min(1, (tick - lo) / (se - lo)) : 0; // ticks past the vanilla end (extend) hold at the end
    if (posing) this.restoreBase();
    this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6))); // clamp under duration so a looping action never wraps to 0
    this.holdTick = tick > se ? Math.min(tick, hi) : null; // scrubbed into the extended hold: remember where, since the action time saturates at the end
    if (posing) { if (this.editMode) this.liveEdits.clear(); this.captureBoneBase(); this.applyBoneOverrides(); }
  }
  /** Move the scrub bar to a specific edit-timeline tick (dopesheet click). */
  seekTick(tick: number) { const [lo, hi] = this.clipTickRange(); this.seekClip(hi > lo ? (tick - lo) / (hi - lo) : 0); this.solveScene(); this.onFrame?.(this.rigs.time(), this.rigs.duration()); }
  private pausePlayback() { if (this.playing || this.finished) { this.playing = false; this.finished = false; this.onPlaying?.(false); } } // stepping/seeking always pauses first
  /** Step one frame along the clip's frame grid (dir < 0 back, > 0 forward). Pauses playback. */
  stepFrame(dir: number) {
    const [lo, hi] = this.clipTickRange(), fc = this.clipFramesUnfiltered().length;
    const step = fc > 1 ? (this.scaledEnd() - lo) / (fc - 1) : Math.max(1, hi - lo); // tick interval between frames (retime-aware)
    const idx = Math.round((this.snapTick(this.currentTick()) - lo) / step);
    this.pausePlayback();
    this.seekTick(Math.round(Math.max(lo, Math.min(hi, lo + (idx + (dir < 0 ? -1 : 1)) * step))));
  }
  /** Jump to the first or last frame of the clip. Pauses playback. */
  seekClipEdge(end: boolean) { const [lo, hi] = this.clipTickRange(); this.pausePlayback(); this.seekTick(end ? hi : lo); }
  getTime() { return this.t; }
  getDuration() { return this.sceneDuration(); }
  seekFrame(frame: number) { this.seekScene(frame); }
  setLoop(on: boolean) { for (const a of this.actors) { a.clipLoop = on; a.rigs.setLoop(on); } if (on && this.finished) this.replay(); } // turning loop back on revives a stopped clip
  /** Rewind to the first frame and play again (one-shot or looping). */
  replay() { this.t = 0; for (const a of this.actors) { a.finished = false; a.holdTick = null; a.rigs.restart(); } this.playing = true; this.poseAllActors(); this.solveScene(); this.onPlaying?.(true); }
  setSpeed(s: number) { this.speed = s; }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const a of this.actors) {
      for (const kind of [...new Set(a.rigs.rigs.map((r) => r.kind))]) a.rigs.removeKind(kind);
      a.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
      this.scene.remove(a.root);
    }
    for (const l of this.pathLines.values()) { this.scene.remove(l); l.geometry.dispose(); }
    this.pathLines.clear();
    this.orbit.dispose();
    this.renderer.dispose();
  }

  private white() {
    if (!this.whiteTex) {
      this.whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
      this.whiteTex.needsUpdate = true;
    }
    return this.whiteTex;
  }

  private async loadSkinnedRoot(glb: Uint8Array, tex: THREE.Texture, tint: number[] | null, normalize: boolean) {
    const gltf = await glbToGltf(glb);
    const root = gltf.scene;
    if (normalize) normalizeClothingRig(root);
    const mat = makeSkinnedMaterial(tex, this.lightingObj());
    if (tint) mat.uniforms.tint.value.set(tint[0], tint[1], tint[2]);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; }
    });
    return root;
  }

  /** Pin skin textures to a specific source (Vanilla vs a texture mod); null = mod-over-vanilla.
   *  Caller re-applies via setSkin (live) or loadBody (on reload). */
  setTextureSource(src: unknown) { this.textureSource = src || null; }

  // --- Tier-2 body/clothing UV compatibility -----------------------------------------------------
  // Painted ("composite") clothing and the stock skin textures are drawn through the BODY's UV map, so
  // they only line up if a modded body keeps the vanilla UV layout. We can't read intent, but we CAN
  // compare layouts: rasterise each body's UVs into a coarse occupancy grid and score the overlap
  // (intersection-over-union). High overlap = same atlas = vanilla clothing/skins fit; low = re-UV'd.
  // Occupancy (not per-vertex) is used so it's robust to a body being re-topologised without re-UVing.
  private static readonly UV_RES = 32;
  private static readonly UV_COMPAT_MIN = 0.55; // IoU at/above this = treat as vanilla-compatible

  /** Coarse UV-occupancy signature: the set of grid cells any mesh UV lands in (wrapped to [0,1)). */
  private uvSignature(meshes: THREE.SkinnedMesh[]): Set<number> {
    const res = CharacterEngine.UV_RES, cells = new Set<number>();
    for (const m of meshes) {
      const uv = m.geometry?.getAttribute('uv'); if (!uv) continue;
      for (let i = 0; i < uv.count; i++) {
        let u = uv.getX(i), v = uv.getY(i);
        u -= Math.floor(u); v -= Math.floor(v); // wrap tiled UVs into the unit square
        const cx = Math.min(res - 1, Math.max(0, Math.floor(u * res)));
        const cy = Math.min(res - 1, Math.max(0, Math.floor(v * res)));
        cells.add(cy * res + cx);
      }
    }
    return cells;
  }

  /** Vanilla body's UV signature for a gender (parsed once from the stock mesh, then cached). */
  private async vanillaUvSignature(gender: 'male' | 'female'): Promise<Set<number>> {
    const hit = this.vanillaUvSig.get(gender);
    if (hit) return hit;
    const body = await resolveBody(this.ctx, { gender }); // no bodySource -> vanilla mesh
    const gltf = await glbToGltf(body.meshGlb);
    const meshes: THREE.SkinnedMesh[] = [];
    gltf.scene.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh || (o as THREE.Mesh).isMesh) meshes.push(o as THREE.SkinnedMesh); });
    const sig = this.uvSignature(meshes);
    this.vanillaUvSig.set(gender, sig);
    return sig;
  }

  /** null when the current body is vanilla; else how its UV layout compares to vanilla. */
  uvVerdict(): { score: number; compatible: boolean } | null { return this.uvVerdictVal; }

  async loadBody(gender: 'male' | 'female' = this.gender, bodySource?: unknown) {
    return this.withActorAsync(this.active, () => this.loadBodyInner(gender, bodySource));
  }
  private async loadBodyInner(gender: 'male' | 'female', bodySource?: unknown) {
    this.gender = gender;
    const body = await resolveBody(this.ctx, { gender, bodySource, textureSource: this.textureSource });
    this.currentBody = { skinTexture: body.skinTexture };
    const tex = await bytesToTexture(body.skinTexture, false);
    const root = await this.loadSkinnedRoot(body.meshGlb, tex, null, false);
    this.bodyRest = boneRestMap(root);
    this.propRest.clear(); this.propClipRel.clear(); // root is in bind pose here
    for (const p of CharacterEngine.PROP_BONES) { const b = root.getObjectByName(p.bone); if (b) this.propRest.set(p.bone, { quat: b.quaternion.clone(), pos: b.position.clone() }); } // bind-local, for independent props (the clip relationship is recaptured per frame in captureBoneBase)
    this.bodySkel = captureSkeletonBind(root); // bind-pose skeleton for world-space glb retarget
    const hadBody = !!this.rigs.bodyRig();
    this.clearBodyAttachments(); // their holders live on the old skeleton's bones; drop them on reload
    this.rigs.removeKind('body');
    this.rigs.add('body', root);
    root.updateMatrixWorld(true);
    // Ground the character so the actual posed SOLE rests on the grid. Every cheaper proxy
    // misleads here: Box3.setFromObject ignores GPU skinning (always bind bounds), getObjectByName
    // can return a duplicate-named proxy node a clip flings metres away, and the ankle-to-sole
    // distance varies per pose so no foot bone tracks the sole. So measure the true lowest skinned
    // vertex (see groundToClip/skinnedMinY). Collect the body's skinned meshes, then ground.
    this.bodyMeshes = [];
    root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh) this.bodyMeshes.push(sm); });
    this.detectDressMeshes(); // find the skirt sub-mesh(es) so we can hide + un-raycast them until a dress is worn
    this.groundToClip(); // grounds the bind pose here, or an active clip on a gender swap
    root.updateMatrixWorld(true);
    const box = this.measureBodyBounds()!;
    const c = box.getCenter(new THREE.Vector3());
    if (!hadBody && this.actors.length === 1) { // only the first survivor in the scene claims the camera
      const s = box.getSize(new THREE.Vector3());
      this.orbit.setTarget(new THREE.Vector3(c.x, c.y, c.z));
      this.orbit.state.radius = Math.max(s.y, 1) * 1.9;
      this.orbit.apply();
    }
    if (this.rigs.clip) this.groundToClip(); // a clip may already be playing (e.g. gender swap)
    await this.recompositeBody();
    // UV-compatibility verdict: only meaningful for a modded body (vanilla IS the reference). Never let
    // a failure here break body loading - it is advisory only.
    this.uvVerdictVal = null;
    if ((bodySource as { isMod?: boolean } | undefined)?.isMod) {
      try {
        const van = await this.vanillaUvSignature(gender);
        const mod = this.uvSignature(this.bodyMeshes);
        let inter = 0; for (const c of mod) if (van.has(c)) inter++;
        const union = van.size + mod.size - inter;
        const score = union ? inter / union : 1;
        this.uvVerdictVal = { score, compatible: score >= CharacterEngine.UV_COMPAT_MIN };
      } catch { this.uvVerdictVal = null; }
    }
  }

  /** World Y of the lowest CPU-skinned vertex across the body meshes at the current pose. This is
   *  the real visible sole - it accounts for skinning, foot pitch and everything Box3/bones miss. */
  private skinnedMinY(): number {
    let m = Infinity;
    const v = new THREE.Vector3();
    for (const sm of this.bodyMeshes) {
      const pos = sm.geometry.getAttribute('position');
      if (!pos) continue;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos as THREE.BufferAttribute, i);
        sm.applyBoneTransform(i, v);
        v.applyMatrix4(sm.matrixWorld);
        if (v.y < m) m = v.y;
      }
    }
    return m;
  }

  /** Ground the rig set so the lowest posed sole rests on the grid. With a clip playing it samples
   *  the loop and grounds the lowest frame (foot-plant), so a walk cycle's planted foot touches the
   *  floor while lifts rise; with no clip it grounds the bind pose. Clip-agnostic - grounds vanilla
   *  .x, .fbx and retargeted .glb the same way, since it measures actual skinned geometry. */
  private groundToClip() {
    const body = this.rigs.bodyRig();
    if (!body || !this.bodyMeshes.length) return;
    const hasClip = !!this.rigs.clip;
    const saved = this.rigs.time();
    const dur = this.rigs.duration() || 1;
    const K = hasClip ? 10 : 0;
    let minY = Infinity;
    for (let i = 0; i <= K; i++) {
      if (hasClip) this.rigs.setTime((i / Math.max(K, 1)) * dur);
      body.root.updateMatrixWorld(true);
      const y = this.skinnedMinY();
      if (y < minY) minY = y;
    }
    if (hasClip) { this.rigs.setTime(saved); body.root.updateMatrixWorld(true); }
    if (!Number.isFinite(minY)) return;
    // skinnedMinY measures WORLD y, which now composes the actor root. That root only ever carries a Y
    // translation and a Y rotation, so subtracting its y recovers the actor-local sole exactly.
    this.rigs.setGroundOffset(this.rigs.groundOffset - (minY - this.active.root.position.y)); // sole -> actor-local y=0
  }

  /** Re-measure the body's box (what the camera presets and recenter frame from). Null with no body. */
  private measureBodyBounds(): THREE.Box3 | null {
    const root = this.rigs.bodyRig()?.root;
    if (!root) { this.bodyBounds = null; return null; }
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    this.bodyBounds = { minY: box.min.y, maxY: box.max.y, cx: c.x, cz: c.z };
    return box;
  }

  // ---- character scale (mods that resize the character: children, heights, giants) ----

  charScaleValue() { return this.charScale; }
  heldWorldSizeOn() { return this.heldWorldSize; }

  /** Resize the whole character, the way the game's per-character `FinalScale` does: body, hair,
   *  beard, skinned clothing, everything attached to a bone, and the shadow, all by one uniform
   *  factor about the feet. Props, tiles and the floor stay world-size, so the character is measured
   *  against the scene rather than the scene against the character. Purely a view setting: the clip
   *  tracks stay rig-local, so animations authored at any scale export identically. */
  setCharScale(scale: number) {
    const s = Math.min(CharacterEngine.SCALE_MAX, Math.max(CharacterEngine.SCALE_MIN, scale));
    const prev = this.charScale;
    if (Math.abs(s - prev) < 1e-6) return;
    this.charScale = s;
    this.rigs.setScale(s);
    this.shadow?.scale.setScalar(s);
    this.active.ring?.scale.setScalar(s);
    this.applyHeldScales();
    // Re-ground in closed form instead of re-running groundToClip, which rescans every skinned vertex
    // over ten clip samples and would do it on every tick of a dragged slider. The rig root scales
    // about its own origin, so a sole sitting at world y = offset + s * localY stays at y = 0 when the
    // offset scales by the same factor. Exact, and it holds for a rotated root too (R commutes with
    // a uniform scale), so the feet stay planted with no measuring.
    this.rigs.setGroundOffset(this.rigs.groundOffset * (s / prev));
    this.measureBodyBounds(); // the camera presets and recenter frame from these
  }

  /** Keep held items at their real size in a scaled hand (a child carrying an adult axe), or let them
   *  shrink with the character. The game does the exempt case by dividing the hand model's own scale
   *  by the character's FinalScale, which is exactly the division here. */
  setHeldWorldSize(on: boolean) { if (this.heldWorldSize === on) return; this.heldWorldSize = on; this.applyHeldScales(); }

  /** Compose the held item's holder as (exemption scale) x (its authored grip offset). The order is the
   *  whole point: the undo of the character scale sits IN FRONT of the attachment offset, so only the
   *  hand bone's translation moves inward and the offset inside the grip stays world-size. Putting the
   *  scale on the item mesh instead (behind the offset) shrinks the grip offset too, which sinks the
   *  weapon into the hand. This is the same split the game makes for the primary/secondary hand model. */
  private applyHeldGrip(h: HeldEntry) {
    const k = this.heldWorldSize ? 1 / this.charScale : 1;
    h.holder.matrix.makeScale(k, k, k).multiply(h.gripMatrix);
    h.holder.updateMatrixWorld(true);
  }
  private applyHeldScales() { for (const h of this.held.values()) this.applyHeldGrip(h); }

  /** Swap the body skin tone (texture only, no mesh reload); recomposites so clothing stays.
   *  Honours the pinned textureSource so switching Vanilla<->mod textures is live. */
  async setSkin(tone: string) {
    if (!this.currentBody) return;
    const tex = await resolveSkinTexture(this.ctx, tone, this.textureSource);
    if (!tex) return;
    this.currentBody.skinTexture = tex.bytes;
    await this.recompositeBody();
  }

  async playClip(clip: Clip) {
    return this.withActorAsync(this.active, () => this.playClipInner(clip));
  }
  private async playClipInner(clip: Clip) {
    this.active.spanSecCache = null;
    this.syncCurrentToProject(); // stash the outgoing clip's edits so switching clips never loses them
    if (this.editMode) this.exitEditMode(); // picking a new clip drops any in-progress edit
    // Put the bones back on the outgoing clip's clean pose before binding the new one. The mixer only
    // writes the bones the INCOMING clip animates, so any override still applied here (exitEditMode
    // re-applies one when the clip carries edits, and a preview leaves one on the bones outright)
    // silently rides into the next animation on every bone it does not touch: fingers, prop bones, the
    // lower body under an upper-body clip. Reset-to-idle could not clear it either, because it loads a
    // clip through this same path. Restore with the OUTGOING base, THEN drop the caches, which all
    // describe a clip that is about to stop being the current one.
    if (this.boneBase.size) this.restoreBase();
    this.boneBase.clear(); this.propClipRel.clear(); this.poleTargets.clear();
    this.boneKeys.clear(); this.liveEdits.clear(); // edits are per-clip
    const r = await resolveClip(this.ctx, clip);
    if (r.error) throw new Error(r.error);
    this.editText = clip.format === 'x' && r.src ? new TextDecoder().decode(r.src) : null; // kept for the pose editor
    this.framesCache = null; this.active.spanSecCache = null;
    this.editClipName = clip.name;
    this.editClipKey = clip.rel || clip.name; this.currentClip = clip;
    const saved = this.project.get(this.editClipKey); // restore any prior edits for this clip
    this.lengthScale = saved?.lengthScale ?? 1; this.clipEnd = saved?.clipEnd ?? null;
    if (saved) for (const [n, k] of saved.keys) this.boneKeys.set(n, this.cloneKeys(k));
    const gltf = await glbToGltf(r.glb);
    if (!gltf.animations?.length) throw new Error('no animation in ' + clip.name);
    const norm = normaliseClip(gltf.animations[0], clip.format, { clipScene: gltf.scene, bodySkel: this.bodySkel ?? undefined, clipRest: boneRestMap(gltf.scene), bodyRest: this.bodyRest });
    this.rigs.setClip(norm); // keeps the current loop setting - don't force looping on a freshly picked clip
    // Bake the weapon prop tracks AFTER binding, so the body is posed by the real playback mixer
    // (not the previous clip's leftover pose). Then rebind with the prop tracks folded in.
    const bodyRoot = this.rigs.bodyRig()?.root;
    if (norm.propMeta && bodyRoot) {
      const propTracks = retargetAttachments(norm.propMeta, bodyRoot, (t) => this.rigs.setTime(t));
      if (propTracks.length) { norm.clip.tracks.push(...propTracks); this.rigs.setClip(norm); }
    }
    this.groundToClip(); // re-ground off this clip's posed feet (formats frame the body differently)
    this.rigs.restart(); // grounding/prop-baking sample the clip to its end; that finishes a one-shot
    this.playing = true;  //   (LoopOnce) action, so rewind to a clean, playing frame 0
    this.finished = false;
    if (this.clipHasBoneEdits()) this.buildBoneMap(); // saved edits ride normal playback: the loop needs the bone map to apply overrides
    const tag = norm.best ? '' : (clip.format === 'fbx' ? ' (fbx, best-effort)' : ` (${clip.format}, retargeted)`);
    this.onClipName?.(clip.name + tag);
  }

  togglePlay() { if (this.finished) { this.replay(); return true; } this.playing = !this.playing; return this.playing; }

  // --- animation pose editor (Phase 1: enter/exit, joints, bone selection, per-bone override) ---
  /** The current clip can be pose-edited (its source is a .x we kept). */
  canEditClip(): boolean { return !!this.editText; }
  isEditing(): boolean { return this.editMode; }
  enterEditMode() {
    if (!this.editText || this.editMode) return;
    this.editMode = true;
    this.playing = false; this.finished = false; this.onPlaying?.(false); // pause: the mixer holds this frame
    this.gizmo?.detach();
    this.buildBoneMap();
    if (this.boneBase.size) this.restoreBase(); // a preview may have left overrides on the bones (esp. clip-unanimated ones); clear them so the base captured below is clean, not doubled
    this.rigs.setTime(this.rigs.time()); // clean clip pose at the current frame (drop any stale override)
    this.propClipRel.clear(); // drop any stale relationship; captureBoneBase refreshes it from this clean entry pose
    this.captureBoneBase();
    this.applyBoneOverrides();
    this.setupOverlay(true);
    this.editActor = this.active;
    this.updateBoneHighlight();
    this.onEditState?.({ active: true, clip: this.editClipName, editable: true, bones: this.handleList().map((h) => h.bone) });
  }
  /** Switch pose editing to another survivor without leaving edit mode: its own bone edits are intact,
   *  since every actor owns its own project. Called when a click lands on another body (pointerdown 3b). */
  private retargetEditTo(a: Actor) {
    this.setupOverlay(false);
    this.hoverBone = null; this.drag = null; this.dragBefore = null;
    if (!a.editText) { this.editMode = false; this.editActor = null; return; } // that survivor has no editable clip loaded
    this.buildBoneMap();
    if (this.boneBase.size) this.restoreBase();
    this.rigs.setTime(this.rigs.time());
    this.propClipRel.clear();
    this.captureBoneBase();
    this.applyBoneOverrides();
    this.setupOverlay(true);
    this.editActor = a;
    this.updateBoneHighlight();
  }
  exitEditMode() {
    if (!this.editMode) return;
    if (this.boneModal) { this.boneModal = null; this.orbit.enabled = true; this.dragBefore = null; this.onModalChange?.(null); } // drop any in-progress modal
    this.editMode = false;
    this.editActor = null;
    this.setupOverlay(false);
    this.hoverBone = null; this.drag = null; this.renderer.domElement.style.cursor = '';
    if (this.marquee?.bones) { this.marquee = null; this.onMarquee?.(null); this.orbit.enabled = true; } // a node box-select in flight: drop it, don't leave it to the prop path
    this.editDownEmpty = null; this.editToggleOff = null;
    this.selectedBones = []; this.onBoneSelect?.([]);
    this.restoreBase(); this.rigs.setTime(this.rigs.time());
    if (this.clipHasBoneEdits()) { this.captureBoneBase(); this.applyBoneOverrides(); this.playing = true; this.finished = false; this.onPlaying?.(true); } // the edited animation becomes the selected clip and keeps playing
    else this.rigs.bodyRig()?.root.updateMatrixWorld(true); // no edits: drop back to the clean clip pose
    this.onEditState?.({ active: false, clip: this.editClipName, editable: !!this.editText, bones: [] });
  }
  /** Outside edit mode, a clip that carries saved bone edits still needs its overrides applied each frame. */
  private previewActive(): boolean { return !this.editMode && this.clipHasBoneEdits(); }
  private clipHasBoneEdits(): boolean {
    if (this.boneKeys.size > 0) return true;
    const name = this.editClipName ?? '';
    for (const s of this.setDeltas) if ((s.match === '*' || name.startsWith(s.match)) && s.keys.size) return true;
    return false;
  }
  private buildBoneMap() {
    this.bodyBones.clear();
    const root = this.rigs.bodyRig()?.root; if (!root) return;
    root.updateMatrixWorld(true);
    root.traverse((o) => { const b = o as THREE.Bone; if (b.isBone && b.name) this.bodyBones.set(b.name, b); });
    for (const p of CharacterEngine.PROP_BONES) if (!this.bodyBones.has(p.bone)) { const o = root.getObjectByName(p.bone); if (o) this.bodyBones.set(p.bone, o as THREE.Bone); } // prop bones are plain nodes (not skin joints), so add them by name
  }
  private captureBoneBase() {
    this.boneBase.clear();
    this.poleTargets.clear(); // world-space pole points go stale when the pose re-bases (seek)
    for (const [name, bone] of this.bodyBones) {
      const rest = this.propRest.get(name);
      if (rest && !this.propFollowOf(name)) this.boneBase.set(name, { quat: rest.quat.clone(), pos: rest.pos.clone() }); // independent prop: base off its bind, ignoring the hand-following clip track
      else this.boneBase.set(name, { quat: bone.quaternion.clone(), pos: bone.position.clone() });
    }
    // The skeleton is at the clean CLIP pose here: capture each following prop's transform relative to its
    // hand, so posePropFollow can preserve that authored orientation and only add the hand's edit delta.
    const root = this.rigs.bodyRig()?.root;
    if (root) {
      root.updateMatrixWorld(true);
      const rel = new THREE.Matrix4();
      for (const [prop, hand] of CharacterEngine.PROP_HAND) {
        if (!this.propFollowOf(prop)) continue; // keep the cached relationship (do NOT delete): re-following must not re-fold the hand's edit delta, or each toggle rotates the prop again
        // Recapture the relationship EVERY time, at the current frame. `handClip^-1 . propWorld` is not constant
        // over a clip (the prop bone hangs off the root, not the hand, so an authored weapon track moves it
        // relative to the arm), so freezing it at the entry frame pins the weapon to its entry-frame grip and
        // the authored motion is thrown away: the gun visibly rotates off the hands as the clip plays or scrubs.
        // Recapturing is safe because every caller restores the clean base and re-times BEFORE calling here, so
        // `pb`/`hb` read the pure clip pose, never the override. That is the same invariant `boneBase` itself
        // relies on one loop above, so this cannot drift without the whole editor drifting with it. What DOES
        // compound is capturing after the override has been applied (the prop's own offset folds into its base
        // on every click), which is why this must never be called from mid-action code that skips restoreBase.
        const pb = this.bodyBones.get(prop), hb = this.bodyBones.get(hand);
        if (!pb || !hb) continue;
        rel.copy(hb.matrixWorld).invert().multiply(pb.matrixWorld); // prop relative to the hand at the clip pose (pb is clean here - posePropFollow no longer writes its base)
        // If the clip has no prop track for this bone (idle / no weapon), the bone sits at a far bind pose - sit the
        // node AT the hand and just follow it, instead of preserving the huge offset that swings when the hand rotates.
        if (!this.clipAnimatesProp(prop)) rel.setPosition(0, 0, 0);
        this.propClipRel.set(prop, rel.clone());
      }
    }
  }
  /** Put every bone back on its clean base pose, undoing the applied override. Needed before the mixer
   *  re-poses (playback/seek): the mixer only overwrites bones the clip animates, so edited bones the
   *  clip leaves alone would otherwise feed their overridden transform back in and compound the delta. */
  private restoreBase() {
    for (const [name, bone] of this.bodyBones) { const b = this.boneBase.get(name); if (b) { bone.quaternion.copy(b.quat); bone.position.copy(b.pos); } }
  }
  // --- keyframe timeline (per-bone app-space delta over the clip's tick range) ---
  private origTickRange(): [number, number] { if (!this.editText) return [0, 0]; try { return clipTickSpan(this.editText, this.editSetName()); } catch { return [0, 0]; } }
  private scaledEnd(): number { const [lo, hi] = this.origTickRange(); return Math.round(lo + (hi - lo) * this.lengthScale); } // the retimed vanilla end (before trim)
  private clipTickRange(): [number, number] { const [lo] = this.origTickRange(); return [lo, this.clipEnd ?? this.scaledEnd()]; } // editing range = [lo, trim-end or retimed end]
  /** The tick on the edit timeline the scrub bar currently sits at (action time -> scaled tick, capped at the trim). */
  currentTick(): number {
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), dur = this.rigs.duration();
    if (this.holdTick != null) return Math.round(Math.max(lo, Math.min(this.holdTick, hi))); // scrubbed into the extended hold
    const af = dur > 1e-6 ? Math.max(0, Math.min(1, this.rigs.time() / dur)) : 0;
    return Math.round(Math.min(lo + af * (se - lo), hi));
  }
  /** Playhead position as a fraction of the editing range (trim/retime-aware), for the dopesheet. */
  playheadFrac(): number {
    const [lo, hi] = this.clipTickRange(); if (hi <= lo) return 0;
    const t = Math.max(lo, Math.min(hi, this.snapTick(this.currentTick()))); // snap the playhead to the nearest frame line (so it never rests between frames)
    return Math.max(0, Math.min(1, (t - lo) / (hi - lo)));
  }
  /** Sample a sorted key list at `tick` (slerp rot, lerp pos), held flat outside the range. */
  private sampleList(keys: BoneKey[], tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } {
    if (keys.length === 1 || tick <= keys[0].tick) return keys[0];
    const last = keys[keys.length - 1]; if (tick >= last.tick) return last;
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (a.tick <= tick && tick <= b.tick) { const f = b.tick > a.tick ? (tick - a.tick) / (b.tick - a.tick) : 0; return { rot: a.rot.clone().slerp(b.rot, f), pos: a.pos.clone().lerp(b.pos, f) }; }
    }
    return last;
  }
  /** The effective app-space delta a bone carries at `tick`: live edit wins, else per-clip keys, else a
   *  matching set-wide layer. */
  private sampleBoneDelta(name: string, tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } | null {
    const pend = this.liveEdits.get(name); if (pend) return pend;
    const keys = this.boneKeys.get(name) ?? this.matchingSetKeys(this.editClipName ?? '', name);
    return keys && keys.length ? this.sampleList(keys, tick) : null;
  }
  /** The newest matching set-wide layer's timeline for `bone` on a clip named `clipName`, or null. */
  private matchingSetKeys(clipName: string, bone: string): BoneKey[] | null {
    for (let i = this.setDeltas.length - 1; i >= 0; i--) { const s = this.setDeltas[i]; if ((s.match === '*' || clipName.startsWith(s.match)) && s.keys.has(bone)) return s.keys.get(bone)!; }
    return null;
  }
  /** Per-clip keys with any matching set-wide layers merged UNDER them (per-clip overrides), for baking. */
  private mergedKeysForClip(clipName: string, perClip: Map<string, BoneKey[]>): Map<string, BoneKey[]> {
    const merged = new Map<string, BoneKey[]>();
    for (const s of this.setDeltas) if (s.match === '*' || clipName.startsWith(s.match)) for (const [bone, keys] of s.keys) merged.set(bone, keys); // set-wide base (later layers win)
    for (const [bone, keys] of perClip) merged.set(bone, keys); // per-clip overrides
    return merged;
  }
  private keyIsIdentity(rot: THREE.Quaternion, pos: THREE.Vector3): boolean { return Math.abs(rot.w) > 0.9999995 && pos.lengthSq() < 1e-12; }
  private framesUnfilteredCached(): number[] { if (this.framesCache == null) this.framesCache = this.clipFramesUnfiltered(); return this.framesCache; }
  /** Snap a tick to the nearest clip frame (or the clip end/start), so keyframes always land on a frame line. */
  snapTick(tick: number): number {
    const [lo, hi] = this.clipTickRange(), cands = this.framesUnfilteredCached().concat([lo, hi]);
    return cands.length ? cands.reduce((b, x) => Math.abs(x - tick) < Math.abs(b - tick) ? x : b, cands[0]) : Math.round(tick);
  }
  /** Insert or replace a bone's key at `tick` (snapped to a frame). Unless keepIdentity, drop the bone if
   *  that leaves only a lone identity key (so a zeroed drag clears the edit); Add Key keeps a rest pose. */
  private setKey(name: string, tick: number, rot: THREE.Quaternion, pos: THREE.Vector3, keepIdentity = false, auto = false) {
    tick = this.snapTick(tick);
    const list = this.boneKeys.get(name) ?? [];
    const i = list.findIndex((x) => x.tick === tick);
    const isAuto = auto ? (i >= 0 ? list[i].auto === true : true) : false; // a direct write always shows; an auto write never un-hides an existing visible key
    const k: BoneKey = { tick, rot: rot.clone(), pos: pos.clone(), auto: isAuto };
    if (i >= 0) list[i] = k; else { list.push(k); list.sort((a, b) => a.tick - b.tick); }
    if (!keepIdentity && list.length === 1 && this.keyIsIdentity(k.rot, k.pos)) this.boneKeys.delete(name); else this.boneKeys.set(name, list);
  }
  /** Commit the delta a pose produced for `name` at the current tick, honouring the auto-key toggle.
   *  auto=true keeps the key in the hidden layer (a pin-propagated bone), so the pose holds but the dopesheet stays clean. */
  private writeEdit(name: string, rot: THREE.Quaternion, pos: THREE.Vector3, auto = false) {
    if (this.autoKey) {
      const first = !this.boneKeys.has(name);
      this.liveEdits.delete(name); this.setKey(name, this.currentTick(), rot, pos, false, auto);
      if (first && this.boneKeys.has(name)) this.addEndpointAnchors(name, auto); // first edit -> anchor rest at the clip ends
    }
    else if (this.keyIsIdentity(rot, pos)) this.liveEdits.delete(name);
    else this.liveEdits.set(name, { rot: rot.clone(), pos: pos.clone() });
  }
  /** On a bone's first edit, drop rest-pose (identity) keys at the clip's first + last frame (unless the
   *  edit already occupies that frame), so the edit reads as a localized bump between held ends. */
  private addEndpointAnchors(name: string, auto = false) {
    if (!this.autoEndpoints) return;
    const [lo, hi] = this.clipTickRange(); if (hi <= lo) return;
    const has = (t: number) => (this.boneKeys.get(name) ?? []).some((k) => k.tick === t);
    if (!has(lo)) this.setKey(name, lo, new THREE.Quaternion(), new THREE.Vector3(), true, auto);
    if (!has(hi)) this.setKey(name, hi, new THREE.Quaternion(), new THREE.Vector3(), true, auto);
  }
  autoEndpointsOn(): boolean { return this.autoEndpoints; }
  setAutoEndpoints(on: boolean) { this.autoEndpoints = on; }
  /** A bone's key list with any pending live edit folded in as a key at the current tick (for baking). */
  private effectiveKeyList(name: string, tick: number): BoneKey[] {
    const base = this.boneKeys.get(name) ?? [], pend = this.liveEdits.get(name);
    if (!pend) return base;
    return base.filter((k) => k.tick !== tick).concat([{ tick, rot: pend.rot.clone(), pos: pend.pos.clone() }]).sort((a, b) => a.tick - b.tick);
  }
  /** Re-pose the body from base + each bone's sampled app-space delta at the current tick. */
  private applyBoneOverrides() {
    // While editing (paused) sample on the exact frame line keys are written to (setKey snaps), so a just-committed
    // pose reads back its own key instead of interpolating toward the endpoint anchors. Playback keeps smooth sampling.
    const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick());
    for (const [name, bone] of this.bodyBones) {
      const base = this.boneBase.get(name); if (!base) continue;
      const d = this.sampleBoneDelta(name, tick);
      if (d) { bone.quaternion.copy(base.quat).multiply(d.rot); bone.position.copy(base.pos).add(d.pos); }
      else { bone.quaternion.copy(base.quat); bone.position.copy(base.pos); }
    }
    this.posePropFollow(); // updates the world matrices itself (start + after posing props)
    this.syncEditRigsToBody();
    if (!this.editActor || this.editActor === this.active) this.updateBoneHighlight(); // the overlay tracks one survivor only
  }
  /** In edit mode the body is posed directly (clip + overrides), but the clothing/hair rigs each play the clip
   *  on their OWN skeleton and never see the overrides. Mirror the posed body bones onto them by name so a
   *  hoodie sleeve rides the arm you edit. (Playback outside edit mode already syncs via each rig's mixer.) */
  private syncEditRigsToBody() {
    if (!this.editMode && !this.previewActive()) return;
    const body = this.rigs.bodyRig()?.root; if (!body) return; // callers pose via posePropFollow first, which leaves the body's world matrices current
    const pinv = new THREE.Matrix4(), tmp = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (const rig of this.rigs.rigs) {
      if (rig.kind === 'body') continue;
      rig.root.updateMatrixWorld(true); // baseline before we retarget matching bones
      // Match each rig bone's WORLD to the body bone of the same name (parent-first, so a partial skeleton
      // like hair - which has no pelvis - still inherits the body's overall motion). Non-matching bones
      // (cloth-sim etc.) just refresh off their now-moved parent.
      rig.root.traverse((o) => {
        const b = o as THREE.Bone; if (!b.isBone || !b.name || !b.parent) return;
        const src = this.bodyBones.get(b.name);
        if (src) { pinv.copy(b.parent.matrixWorld).invert(); tmp.multiplyMatrices(pinv, src.matrixWorld).decompose(p, q, s); b.quaternion.copy(q); b.position.copy(p); }
        b.updateMatrix(); b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix);
      });
    }
  }
  /** A following prop rides its hand's current posed transform (so it tracks hand IK live), then applies the
   *  user's offset. Called from applyBoneOverrides AND during a drag so the prop keeps up as the hand moves. */
  /** Does the current clip actually animate this prop bone (a weapon/reload track), vs leave it at bind (idle)? */
  private clipAnimatesProp(prop: string): boolean {
    const tracks = this.rigs.clip?.clip.tracks; if (!tracks) return false;
    return tracks.some((t) => { const n = t.name.replace(/\.[^.]+$/, ''); return n === prop || n.endsWith('/' + prop); });
  }
  /** A following prop's pure follow pose (parent-local), from the current (edited) hand and the clip-pose
   *  relationship - WITHOUT the user's manual offset. The single source of truth: posePropFollow renders it,
   *  and a prop-node drag/commit measures its offset against the very same value, so a commit reconstructs
   *  exactly where it was dragged (no jump). null for a non-following prop or a non-prop bone. */
  private followPoseOf(prop: string): { quat: THREE.Quaternion; pos: THREE.Vector3 } | null {
    const hand = CharacterEngine.PROP_HAND.find(([p]) => p === prop)?.[1];
    if (!hand || !this.propFollowOf(prop)) return null;
    const pb = this.bodyBones.get(prop), hb = this.bodyBones.get(hand), off = this.propClipRel.get(prop);
    if (!pb || !hb || !off || !pb.parent) return null;
    // Caller must have the world matrices current (posePropFollow updates once before its loop; the per-action
    // callers below refresh once). Do NOT updateMatrixWorld here - it runs per prop per drag frame and lags.
    const target = new THREE.Matrix4().multiplyMatrices(hb.matrixWorld, off); // prop world := (edited) hand world . clip-pose relationship
    const local = new THREE.Matrix4().copy(pb.parent.matrixWorld).invert().multiply(target); // into the prop's parent frame
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    local.decompose(p, q, s);
    return { quat: q, pos: p };
  }
  private posePropFollow() {
    const root = this.rigs.bodyRig()?.root; if (!root) return;
    root.updateMatrixWorld(true); // the hands are now at their posed transform
    const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick()); // paused: sample on the frame line the key was written to (matches applyBoneOverrides), so the offset never decays toward the endpoint anchors
    for (const [prop] of CharacterEngine.PROP_HAND) {
      if (this.drag?.grab === prop) continue; // being dragged now: let the drag own it (commit reads the fresh follow pose)
      if (this.boneModal?.bones.includes(prop)) continue; // a G/R modal on this prop owns its transform; don't clobber the modal's rotation
      const pose = this.followPoseOf(prop); if (!pose) continue; // non-following props were posed off their (frozen) base in the main pass
      const pb = this.bodyBones.get(prop)!;
      pb.quaternion.copy(pose.quat); pb.position.copy(pose.pos);
      const d = this.sampleBoneDelta(prop, tick);
      if (d) { pb.quaternion.multiply(d.rot); pb.position.add(d.pos); } // the user's offset on top of the follow
    }
    root.updateMatrixWorld(true);
  }
  /** Set a bone's app-space delta at the current time: euler degrees on the three.js axes + a position offset. */
  setBoneEdit(name: string, euler: [number, number, number], pos: [number, number, number]) {
    const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(euler[0] * Math.PI / 180, euler[1] * Math.PI / 180, euler[2] * Math.PI / 180, 'XYZ'));
    this.writeEdit(name, rot, new THREE.Vector3(pos[0], pos[1], pos[2]));
    if (this.editMode) this.applyBoneOverrides();
  }
  /** The app-space delta a bone carries at the current time, as euler degrees + pos (for the editor panel). */
  boneEditOf(name: string): { euler: [number, number, number]; pos: [number, number, number] } {
    const e = this.sampleBoneDelta(name, this.currentTick());
    if (!e) return { euler: [0, 0, 0], pos: [0, 0, 0] };
    const eu = new THREE.Euler().setFromQuaternion(e.rot, 'XYZ');
    return { euler: [eu.x * 180 / Math.PI, eu.y * 180 / Math.PI, eu.z * 180 / Math.PI], pos: [e.pos.x, e.pos.y, e.pos.z] };
  }
  // --- pose edit history (shares the prop/tile undo stack) ---
  private cloneKeys(keys: BoneKey[]): BoneKey[] { return keys.map((k) => ({ tick: k.tick, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto })); }
  private snapshotEdits(names: string[]): Map<string, EditSnap> {
    const m = new Map<string, EditSnap>();
    for (const n of names) {
      const keys = this.boneKeys.get(n), pend = this.liveEdits.get(n);
      m.set(n, { keys: keys ? this.cloneKeys(keys) : null, pending: pend ? { rot: pend.rot.clone(), pos: pend.pos.clone() } : null });
    }
    return m;
  }
  private restoreEdits(snap: Map<string, EditSnap>) {
    for (const [n, s] of snap) {
      if (s.keys) this.boneKeys.set(n, this.cloneKeys(s.keys)); else this.boneKeys.delete(n);
      if (s.pending) this.liveEdits.set(n, { rot: s.pending.rot.clone(), pos: s.pending.pos.clone() }); else this.liveEdits.delete(n);
    }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  private keysEqual(a: BoneKey[] | null, b: BoneKey[] | null): boolean {
    if (!a || !b) return !a === !b;
    if (a.length !== b.length) return false;
    return a.every((k, i) => k.tick === b[i].tick && k.rot.equals(b[i].rot) && k.pos.equals(b[i].pos));
  }
  private pushBoneHistory(before: Map<string, EditSnap>, after: Map<string, EditSnap>) {
    let changed = false;
    for (const [n, b] of before) { const a = after.get(n); if (!a || !this.keysEqual(a.keys, b.keys) || !!a.pending !== !!b.pending) { changed = true; break; } }
    if (changed) this.pushProp(() => this.restoreEdits(before), () => this.restoreEdits(after));
  }
  /** Reset the edits on these bones to the clip pose (one undo entry). */
  resetBones(names: string[]) {
    const before = this.snapshotEdits(names);
    for (const n of names) { this.boneKeys.delete(n); this.liveEdits.delete(n); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
  }
  /** Which limb chains a handle plants (pinned to hold position/orientation while its root moves). The pin keys
   *  land in the HIDDEN layer (they don't show in the dopesheet), so the pose feels the same but only the
   *  directly-driven bone shows a keyframe. */
  private pinChainsOf(h: { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free' }): string[][] {
    if (h.role === 'move') return [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM];
    if (h.bone === 'Bip01_Spine') return [CharacterEngine.R_ARM, CharacterEngine.L_ARM, CharacterEngine.R_LEG, CharacterEngine.L_LEG];
    if (h.bone === 'Bip01_Spine1') return [CharacterEngine.R_ARM, CharacterEngine.L_ARM];
    return [];
  }
  /** The spine joints an aim handle bends (from the grabbed joint up to the head). */
  private spineChainOf(bone: string): string[] {
    const k = CharacterEngine.SPINE_COLUMN.indexOf(bone);
    return k >= 0 ? CharacterEngine.SPINE_COLUMN.slice(k).filter((n) => this.bodyBones.has(n)) : [bone];
  }
  /** Every bone a handle edits (drag AND right-click reset share this, so a reset clears exactly what a drag wrote). */
  private affectedForHandle(h: { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }): string[] {
    if (h.role === 'free') return [h.bone]; // a prop node moves only itself
    if ((h.role === 'ik' || h.role === 'pole') && h.chain) return [...h.chain];
    const pinBones = this.pinChainsOf(h).flat();
    const driven = h.role === 'move' ? ['Bip01_Pelvis', ...pinBones] : [...this.spineChainOf(h.bone), ...pinBones];
    return [...new Set(driven)].filter((n) => this.bodyBones.has(n));
  }
  private resetHandle(h: { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }) { this.resetBones(this.affectedForHandle(h)); this.selectBone(h.bone); }
  clearBoneEdits() {
    const names = this.editedBoneNames(); if (!names.length) return;
    const before = this.snapshotEdits(names);
    this.boneKeys.clear(); this.liveEdits.clear();
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
  }
  editedBoneNames(): string[] { return [...new Set([...this.boneKeys.keys(), ...this.liveEdits.keys()])]; }
  /** The clip currently loaded/playing carries unsaved edits (bone keys, retime or trim). */
  hasCurrentEdits(): boolean { return this.boneKeys.size > 0 || this.liveEdits.size > 0 || this.lengthScale !== 1 || this.clipEnd != null; }
  /** Drop every edit for a clip so it plays vanilla again: its stored project entry, plus the live edits if it's the current clip. */
  forgetClipEdits(clip: { rel?: string; name: string }) {
    const key = clip.rel || clip.name;
    if (this.currentClip && (this.currentClip.rel || this.currentClip.name) === key) {
      this.boneKeys.clear(); this.liveEdits.clear(); this.lengthScale = 1; this.clipEnd = null;
      if (this.editMode) this.applyBoneOverrides();
      else if (this.boneBase.size) { this.restoreBase(); this.rigs.setTime(this.rigs.time()); } // a preview override is still on the bones and nothing else will re-pose them: put them back on the clean clip pose
      this.onBoneEdit?.();
    }
    this.project.delete(key);
  }
  /** Fold the current clip's live edits into the project store (so switching clips + bulk bake see them). */
  private syncCurrentToProject() {
    if (!this.editClipKey || !this.currentClip) return;
    if (this.boneKeys.size || this.lengthScale !== 1 || this.clipEnd != null) {
      const keys = new Map<string, BoneKey[]>(); for (const [n, k] of this.boneKeys) keys.set(n, this.cloneKeys(k));
      // this runs on every read of the project too, so only a real change may move the "last edited" stamp
      const prev = this.project.get(this.editClipKey);
      const same = !!prev && prev.lengthScale === this.lengthScale && prev.clipEnd === this.clipEnd && this.sameKeys(prev.keys, keys);
      this.project.set(this.editClipKey, { clip: this.currentClip, keys, lengthScale: this.lengthScale, clipEnd: this.clipEnd, editedAt: same ? prev.editedAt : Date.now() });
    }
    else this.project.delete(this.editClipKey);
  }
  private sameKeys(a: Map<string, BoneKey[]>, b: Map<string, BoneKey[]>): boolean {
    if (a.size !== b.size) return false;
    for (const [n, ka] of a) {
      const kb = b.get(n); if (!kb || kb.length !== ka.length) return false;
      for (let i = 0; i < ka.length; i++) { const p = ka[i], q = kb[i]; if (p.tick !== q.tick || !p.rot.equals(q.rot) || !p.pos.equals(q.pos)) return false; }
    }
    return true;
  }
  /** Every clip that currently carries edits (across the session), for the bulk-export picker. */
  editedClips(): { rel: string; name: string; bones: number; editedAt: number }[] {
    this.syncCurrentToProject();
    return [...this.project.entries()].filter(([, v]) => v.keys.size > 0 || v.lengthScale !== 1 || v.clipEnd != null).map(([rel, v]) => ({ rel, name: v.clip.name, bones: v.keys.size, editedAt: v.editedAt })).sort((a, b) => a.name.localeCompare(b.name));
  }
  // --- node-edit transfer: copy a few nodes' edits, paste them onto many other animations ----------
  // Every edit is an app-space DELTA off the clip's own pose, so "hands 3cm forward, rotated 10 deg"
  // means the same thing on every animation. That is what makes a bulk paste across a weapon's whole
  // animation set sane: each target keeps its own motion and only carries the offset on top.

  /** The bones a handle owns for grouping, WITHOUT the limbs it merely pins in place (those belong to
   *  their own nodes, and their keys are clip-specific anyway). */
  private ownedByHandle(h: Handle): string[] {
    if (h.role === 'free' || h.role === 'move') return [h.bone];
    if ((h.role === 'ik' || h.role === 'pole') && h.chain) return [...h.chain];
    return this.spineChainOf(h.bone);
  }
  /** A bone carries a transferable edit: it has keys that are neither rest-pose anchors nor
   *  pin-propagated (`auto`) - both of those are artifacts of the SOURCE clip and must not travel. */
  private transferableKeys(bone: string, tick: number): BoneKey[] | null {
    const list = this.effectiveKeyList(bone, tick);
    const keys = list.length ? list : (this.matchingSetKeys(this.editClipName ?? '', bone) ?? []);
    if (!keys.length || keys.every((k) => k.auto || this.keyIsIdentity(k.rot, k.pos))) return null;
    return keys;
  }
  /** Group bones under the pose nodes that drive them (deepest handle claims first, so the head takes
   *  the head and the spine node takes what is left of the column). */
  private nodeGroups(bones: Set<string>): { bone: string; label: string; bones: string[] }[] {
    const out: { bone: string; label: string; bones: string[] }[] = [], claimed = new Set<string>();
    const handles = [...this.activeHandles()].sort((a, b) => this.boneDepth(b.bone) - this.boneDepth(a.bone));
    for (const h of handles) {
      const own = this.ownedByHandle(h).filter((n) => bones.has(n) && !claimed.has(n));
      if (!own.length) continue;
      for (const n of own) claimed.add(n);
      out.push({ bone: h.bone, label: h.label, bones: own });
    }
    for (const n of bones) if (!claimed.has(n)) out.push({ bone: n, label: n.replace(/^Bip01_?/, ''), bones: [n] });
    return out;
  }
  /** Copy the edits the given nodes carry into the cross-clip clipboard. With no argument it uses the
   *  viewport selection, and with nothing selected every edited bone. A node stands for the chain it
   *  drives, so copying "R hand" copies the arm its IK wrote. Returns the node count. */
  copyNodeEdits(nodes?: string[]): number {
    const g = this.xferGroups(nodes);
    if (!g.nodes.length) return 0; // nothing selected carries an edit, or every edit reads as rest at this frame
    this.nodeXfer = { clip: this.editClipName ?? '', tick: this.currentTick(), span: this.clipTickRange(), nodes: g.nodes, keys: g.keys };
    return g.nodes.length;
  }
  /** What a copy would take right now: the selected nodes (else every edited node), each reduced to the
   *  bones that actually carry something transferable at the playhead. The Copy button's count and the
   *  copy itself go through here, so an enabled button can never turn out to be a no-op. */
  private xferGroups(nodes?: string[]): { nodes: NodeXfer['nodes']; keys: NodeXfer['keys'] } {
    const tick = this.currentTick();
    const sel = nodes?.length ? nodes : this.selectedBoneNames();
    let groups: { bone: string; label: string; bones: string[] }[];
    if (sel.length) {
      groups = [];
      for (const n of sel) {
        const h = this.activeHandles().find((x) => x.bone === n);
        groups.push({ bone: n, label: h?.label ?? n.replace(/^Bip01_?/, ''), bones: h ? this.ownedByHandle(h) : [n] });
      }
    } else {
      groups = this.nodeGroups(new Set(this.editedBoneNames().filter((b) => this.transferableKeys(b, tick))));
    }
    const keys: NodeXfer['keys'] = new Map();
    const out: NodeXfer['nodes'] = [];
    for (const g of groups) {
      let animated = false; const bones: string[] = [];
      for (const b of g.bones) {
        const kl = this.transferableKeys(b, tick); if (!kl) continue;
        const varies = kl.filter((k) => !k.auto && !this.keyIsIdentity(k.rot, k.pos)).length > 1; // varies over the clip, not a flat offset
        const d = this.sampleList(kl, tick);
        if (!varies && this.keyIsIdentity(d.rot, d.pos)) continue; // the playhead sits on a rest frame of this bone: nothing to carry
        if (varies) animated = true;
        bones.push(b);
        keys.set(b, { rot: d.rot.clone(), pos: d.pos.clone(), keys: this.cloneKeys(kl) });
      }
      if (bones.length) out.push({ ...g, bones, animated });
    }
    return { nodes: out, keys };
  }
  /** What the transfer clipboard holds, for the UI. */
  nodeXferInfo(): { clip: string; nodes: { bone: string; label: string; bones: number; animated: boolean }[]; animated: boolean } | null {
    const x = this.nodeXfer; if (!x) return null;
    return { clip: x.clip, nodes: x.nodes.map((n) => ({ bone: n.bone, label: n.label, bones: n.bones.length, animated: n.animated })), animated: x.nodes.some((n) => n.animated) };
  }
  clearNodeXfer() { this.nodeXfer = null; }
  /** How many nodes a copy would take right now (drives the Copy button's label and disabled state). */
  copyableNodeCount(): number { return this.editMode ? this.xferGroups().nodes.length : 0; }
  private cloneEntry(e: ProjEntry | null): ProjEntry | null {
    if (!e) return null;
    const keys = new Map<string, BoneKey[]>(); for (const [n, k] of e.keys) keys.set(n, this.cloneKeys(k));
    return { clip: e.clip, keys, lengthScale: e.lengthScale, clipEnd: e.clipEnd, editedAt: e.editedAt };
  }
  /** A clip's .x tick span, read once from its source bytes (no glb conversion). Null when unreadable. */
  private async tickSpanOf(c: Clip): Promise<[number, number] | null> {
    const rel = c.rel || c.name;
    const hit = this.spanCache.get(rel); if (hit !== undefined) return hit;
    let span: [number, number] | null = null;
    if (c.format === 'x') {
      try {
        const r = await resolveClipSource(this.ctx, c);
        if (r?.src) { const t = new TextDecoder().decode(r.src); const m = /AnimationSet\s+(\S+)\s*\{/.exec(t); span = clipTickSpan(t, m ? m[1] : null); }
      } catch { /* unreadable: the caller falls back to the source ticks */ }
    }
    this.spanCache.set(rel, span);
    return span;
  }
  /** Stretch a key timeline from one clip's tick range onto another's, so a 2-second edit lands over a
   *  half-second clip proportionally instead of running off its end. */
  private remapKeys(keys: BoneKey[], from: [number, number], to: [number, number]): BoneKey[] {
    const fs = from[1] - from[0], ts = to[1] - to[0];
    if (fs <= 0 || ts <= 0) return this.cloneKeys(keys);
    return keys.map((k) => ({ tick: Math.round(to[0] + ((k.tick - from[0]) / fs) * ts), rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto }))
      .sort((a, b) => a.tick - b.tick);
  }
  private nodeXferSourceRel(): string | null { return this.nodeXfer && this.editClipName === this.nodeXfer.clip ? this.editClipKey : null; }
  /** Paste the copied node edits onto other clips.
   *  'offset'   - one constant key per bone (the copied pose), held for the target's whole length.
   *               Length-independent, and what "these hands sit like this in every rifle anim" means.
   *  'timeline' - the whole copied keyframe timeline, stretched onto each target's own tick range.
   *  skipEdited leaves a target's own edit for a bone alone instead of overwriting it. */
  async applyNodeEdits(targets: Clip[], nodes: string[], opts: { mode: 'offset' | 'timeline'; skipEdited?: boolean }): Promise<{ clips: number; bones: number; skipped: number; errors: string[] }> {
    const x = this.nodeXfer, errors: string[] = [];
    if (!x) return { clips: 0, bones: 0, skipped: 0, errors: ['nothing copied'] };
    const pick = new Set(nodes.length ? nodes : x.nodes.map((n) => n.bone));
    const boneList = [...new Set(x.nodes.filter((n) => pick.has(n.bone)).flatMap((n) => n.bones))];
    if (!boneList.length) return { clips: 0, bones: 0, skipped: 0, errors: ['no nodes selected'] };
    this.syncCurrentToProject();
    const srcRel = this.nodeXferSourceRel();
    const before = new Map<string, ProjEntry | null>();
    let clips = 0, bones = 0, skipped = 0;
    for (const c of targets) {
      const rel = c.rel || c.name;
      if (rel === srcRel) { errors.push(`${c.name}: these edits came from it`); continue; }
      if (c.format !== 'x') { errors.push(`${c.name}: not an .x clip`); continue; }
      if (!before.has(rel)) before.set(rel, this.cloneEntry(this.project.get(rel) ?? null));
      let entry = this.project.get(rel);
      if (!entry) { entry = { clip: c, keys: new Map(), lengthScale: 1, clipEnd: null, editedAt: Date.now() }; this.project.set(rel, entry); }
      let wrote = 0;
      for (const b of boneList) {
        const src = x.keys.get(b); if (!src) continue;
        if (opts.skipEdited && entry.keys.has(b)) { skipped++; continue; }
        if (opts.mode === 'timeline' && src.keys.length > 1) {
          const span = await this.tickSpanOf(c);
          entry.keys.set(b, span ? this.remapKeys(src.keys, x.span, span) : this.cloneKeys(src.keys));
        } else {
          if (this.keyIsIdentity(src.rot, src.pos)) continue; // an identity offset would only flag the target as edited
          entry.keys.set(b, [{ tick: 0, rot: src.rot.clone(), pos: src.pos.clone() }]); // a lone key is held flat across the whole clip
        }
        wrote++;
      }
      if (wrote) { clips++; bones += wrote; entry.editedAt = Date.now(); }
      else if (!entry.keys.size && entry.lengthScale === 1 && entry.clipEnd == null) this.project.delete(rel);
    }
    if (!clips) { for (const [rel, e] of before) { if (e) this.project.set(rel, e); else this.project.delete(rel); } return { clips: 0, bones: 0, skipped, errors }; }
    if (this.editClipKey && before.has(this.editClipKey)) this.rebindCurrentFromProject(boneList);
    this.lastBulk = { label: `pasted onto ${clips} animation${clips === 1 ? '' : 's'}`, before };
    this.onBoneEdit?.();
    return { clips, bones, skipped, errors };
  }
  /** After the project store changed under the clip that is open, re-read the affected bones into the
   *  live edit maps so the viewport shows what was just written. */
  private rebindCurrentFromProject(bones?: string[]) {
    if (!this.editClipKey) return;
    const e = this.project.get(this.editClipKey);
    const names = bones ?? [...new Set([...this.boneKeys.keys(), ...(e?.keys.keys() ?? [])])];
    for (const b of names) {
      this.liveEdits.delete(b);
      const k = e?.keys.get(b);
      if (k) this.boneKeys.set(b, this.cloneKeys(k)); else this.boneKeys.delete(b);
    }
    this.lengthScale = e?.lengthScale ?? 1; this.clipEnd = e?.clipEnd ?? null;
    this.refreshCurrentPose();
  }
  /** Put the open clip back in sync after its stored edits changed wholesale (paste, revert, undo,
   *  project load). In edit mode that is just a re-pose; outside it, a clip that LOST its edits still
   *  has the override on its bones (the preview path stops running, so nothing puts them back), and a
   *  clip that GAINED them may never have had a bone map built at all. */
  private refreshCurrentPose() {
    this.framesCache = null; this.active.spanSecCache = null; this.holdTick = null; // lengthScale / clipEnd may have moved with the edits
    if (this.editMode) { this.applyBoneOverrides(); return; }
    if (this.clipHasBoneEdits()) {
      if (!this.bodyBones.size) this.buildBoneMap();
      if (this.boneBase.size) this.restoreBase();
      this.rigs.setTime(this.rigs.time());
      this.captureBoneBase();
      this.applyBoneOverrides();
    } else if (this.boneBase.size) { this.restoreBase(); this.rigs.setTime(this.rigs.time()); }
  }
  /** Drop every edit on the given clips (the animations browser's revert), undoably. */
  clearClipEdits(targets: Clip[]): number {
    this.syncCurrentToProject();
    const before = new Map<string, ProjEntry | null>();
    for (const c of targets) { const rel = c.rel || c.name; if (this.project.has(rel)) { before.set(rel, this.cloneEntry(this.project.get(rel)!)); this.project.delete(rel); } }
    if (!before.size) return 0;
    if (this.editClipKey && before.has(this.editClipKey)) { this.boneKeys.clear(); this.liveEdits.clear(); this.lengthScale = 1; this.clipEnd = null; this.refreshCurrentPose(); }
    this.lastBulk = { label: `cleared edits on ${before.size} animation${before.size === 1 ? '' : 's'}`, before };
    this.onBoneEdit?.();
    return before.size;
  }
  /** Label of the last bulk paste / clear, while it can still be undone. */
  lastBulkLabel(): string | null { return this.lastBulk?.label ?? null; }
  undoLastBulk(): boolean {
    const b = this.lastBulk; if (!b) return false;
    for (const [rel, e] of b.before) { if (e) this.project.set(rel, e); else this.project.delete(rel); }
    if (b.setDeltas) this.setDeltas = b.setDeltas;
    if (b.worklist !== undefined) { this.worklistDoc = b.worklist; this.reindexWorklist(); }
    if (this.editClipKey && b.before.has(this.editClipKey)) this.rebindCurrentFromProject();
    this.lastBulk = null;
    this.onBoneEdit?.();
    return true;
  }
  /** Which bones every clip currently carries edits for, for the animations browser's badges. */
  clipEditMap(): Map<string, string[]> {
    this.syncCurrentToProject();
    const m = new Map<string, string[]>();
    for (const [rel, v] of this.project) if (v.keys.size) m.set(rel, [...v.keys.keys()]);
    if (this.editClipKey) { // the current clip's uncommitted (auto-key off) edits are not in the store yet
      const live = this.editedBoneNames();
      if (live.length) m.set(this.editClipKey, [...new Set([...(m.get(this.editClipKey) ?? []), ...live])]);
    }
    return m;
  }
  /** Every clip that would bake: bone edits, uncommitted live edits, or a retime/trim with no bones at
   *  all. Wider than clipEditMap, which is only about which BONES carry edits. */
  editedClipRels(): Set<string> {
    const s = new Set(this.clipEditMap().keys());
    for (const c of this.editedClips()) s.add(c.rel);
    return s;
  }
  /** Turn a bone list into the pose-node labels that drive them ("R hand, L hand"), for a badge. */
  nodeLabelsFor(bones: string[]): string[] { return this.nodeGroups(new Set(bones)).map((g) => g.label); }

  // --- dopesheet API ---
  autoKeyOn(): boolean { return this.autoKey; }
  setAutoKey(on: boolean) { this.autoKey = on; }
  /** Key the current pose (at the current tick) of the SELECTED bone(s) and the chain each drives (so a hand
   *  handle keys its whole arm) - and a freshly selected, un-moved bone can be keyed at its rest pose without
   *  dragging it first. With nothing selected, fall back to snapshotting every edited bone (the whole pose). */
  addKeyAtCurrent() {
    const tick = this.currentTick();
    const sel = this.affectedForSelection().filter((n) => this.bodyBones.has(n));
    const names = sel.length ? sel : this.editedBoneNames().filter((n) => this.bodyBones.has(n));
    if (!names.length) return;
    const before = this.snapshotEdits(names);
    for (const name of names) {
      const d = this.sampleBoneDelta(name, tick) ?? { rot: new THREE.Quaternion(), pos: new THREE.Vector3() }; // rest pose = identity delta
      this.liveEdits.delete(name); this.setKey(name, tick, d.rot, d.pos, true); // keep the key even if it's a rest pose
    }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
  }
  deleteKey(bone: string, tick: number) {
    const list = this.boneKeys.get(bone); if (!list?.some((k) => k.tick === tick)) return;
    const before = this.snapshotEdits([bone]);
    const nl = list.filter((k) => k.tick !== tick);
    if (nl.length) this.boneKeys.set(bone, nl); else this.boneKeys.delete(bone);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits([bone]));
  }
  moveKey(bone: string, fromTick: number, toTick: number) {
    const list = this.boneKeys.get(bone); const k = list?.find((x) => x.tick === fromTick); if (!list || !k) return;
    const [lo, hi] = this.clipTickRange(); const to = Math.round(Math.max(lo, Math.min(hi, toTick))); if (to === fromTick) return;
    const before = this.snapshotEdits([bone]);
    const nl = list.filter((x) => x.tick !== fromTick && x.tick !== to); nl.push({ tick: to, rot: k.rot.clone(), pos: k.pos.clone() }); nl.sort((a, b) => a.tick - b.tick);
    this.boneKeys.set(bone, nl);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits([bone]));
  }
  /** The clip's own frame ticks (for a dopesheet grid + snapping). */
  clipFrames(): number[] { if (!this.editText) return []; const [lo, hi] = this.clipTickRange(); try { return clipFrameTicks(this.editText, this.editSetName()).map((f) => Math.round(lo + (f - lo) * this.lengthScale)).filter((t) => t <= hi); } catch { return []; } }
  lengthScaleOf(): number { return this.lengthScale; }
  /** Trim the current clip to end at `tick` (null = no trim). Clamped just past the first frame. */
  clipEndOf(): number | null { return this.clipEnd; }
  setClipEnd(tick: number | null) {
    if (tick == null) this.clipEnd = null;
    else { const [lo] = this.origTickRange(), frames = this.clipFramesUnfiltered(); const minEnd = frames.length > 1 ? frames[1] : lo + 1; this.clipEnd = Math.max(minEnd, Math.round(tick)); }
    this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null; // the range changed - re-derive the playhead + frame grid
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  private clipFramesUnfiltered(): number[] { if (!this.editText) return []; const [lo] = this.origTickRange(); try { return clipFrameTicks(this.editText, this.editSetName()).map((f) => Math.round(lo + (f - lo) * this.lengthScale)); } catch { return []; } }
  /** Retime the current clip. Rescales existing keyframe ticks so they stay proportionally placed. */
  setLengthScale(s: number) {
    const ns = Math.max(0.1, Math.min(8, +s.toFixed(3))), ratio = ns / this.lengthScale, [lo] = this.origTickRange();
    this.lengthScale = ns; // set first so snapTick uses the new frame grid
    this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null; // the range changed - re-derive the playhead + frame grid
    if (ratio !== 1) { for (const list of this.boneKeys.values()) { for (const k of list) k.tick = this.snapTick(Math.round(lo + (k.tick - lo) * ratio)); const seen = new Set<number>(); const dedup = list.filter((k) => !seen.has(k.tick) && seen.add(k.tick)); list.length = 0; list.push(...dedup.sort((a, b) => a.tick - b.tick)); } }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  /** Dopesheet state: clip tick range, frames, current tick, ticks-per-second, auto-key, and a keyframe track per edited bone. */
  keyframeTimeline(): { range: [number, number]; frames: number[]; frameCount: number; tick: number; tps: number; autoKey: boolean; lengthScale: number; clipEnd: number | null; scaledEnd: number; tracks: { bone: string; keys: number[]; autoKeys: number[] }[] } {
    const tps = this.editText ? ticksPerSecond(this.editText) : 0;
    // keys = the visible layer (directly-posed bones, shown in the dopesheet); autoKeys = hidden pin keys (still moved/deleted with the frame, never shown)
    const tracks = [...this.boneKeys.entries()].map(([bone, keys]) => ({ bone, keys: keys.filter((k) => !k.auto).map((k) => k.tick), autoKeys: keys.filter((k) => k.auto).map((k) => k.tick) })).filter((t) => t.keys.length || t.autoKeys.length).sort((a, b) => a.bone.localeCompare(b.bone));
    return { range: this.clipTickRange(), frames: this.clipFrames(), frameCount: this.clipFramesUnfiltered().length, tick: this.currentTick(), tps, autoKey: this.autoKey, lengthScale: this.lengthScale, clipEnd: this.clipEnd, scaledEnd: this.scaledEnd(), tracks };
  }
  /** Trim (dir<0) or extend (dir>0) the clip end by one frame. */
  nudgeClipEnd(dir: number) {
    const frames = this.clipFramesUnfiltered(); if (frames.length < 2) return;
    const cur = this.clipEnd ?? frames[frames.length - 1], step = Math.round((frames[frames.length - 1] - frames[0]) / (frames.length - 1));
    if (dir < 0) { const below = frames.filter((f) => f < cur - 1); this.setClipEnd(below.length ? below[below.length - 1] : frames[1]); }
    else { const above = frames.filter((f) => f > cur + 1); this.setClipEnd(above.length ? above[0] : cur + step); } // extend past the vanilla end by a frame
  }

  // --- mirror the pose left <-> right across the body's sagittal plane (world-space, so it is
  //     independent of each bone's local-axis convention) ---
  private mirrorName(name: string): string { return name.includes('_L_') ? name.replace('_L_', '_R_') : name.includes('_R_') ? name.replace('_R_', '_L_') : name; }
  private mirrorQuat(q: THREE.Quaternion, n: THREE.Vector3): THREE.Quaternion { const d = 2 * (q.x * n.x + q.y * n.y + q.z * n.z); return new THREE.Quaternion(d * n.x - q.x, d * n.y - q.y, d * n.z - q.z, q.w); }
  private mirrorPoint(p: THREE.Vector3, n: THREE.Vector3, plane: THREE.Vector3): THREE.Vector3 { return p.clone().addScaledVector(n, -2 * p.clone().sub(plane).dot(n)); }
  /** With the body currently posed (world matrices up to date) and boneBase = the clip pose at this
   *  frame, reflect the edited bones + their mirrors across the sagittal plane and return each one's new
   *  app-space delta. Mutates the live bones (parent-first) as a side effect. Null if the rig isn't ready. */
  private mirrorDeltasAtFrame(sources?: string[]): Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }> | null {
    const lb = this.bodyBones.get('Bip01_L_Thigh'), rb = this.bodyBones.get('Bip01_R_Thigh'); if (!lb || !rb) return null;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const lp = lb.getWorldPosition(new THREE.Vector3()), rp = rb.getWorldPosition(new THREE.Vector3());
    const n = rp.clone().sub(lp); if (n.lengthSq() < 1e-9) return null; n.normalize(); // body left-right axis (thigh joints are symmetric, set by the pelvis)
    const plane = lp.add(rp).multiplyScalar(0.5);
    // pairs of [target, source]. sources given -> one-directional (reflect src onto its mirror, leave src); else swap the edited bones + their mirrors.
    let pairs: [string, string][];
    if (sources) pairs = sources.filter((s) => this.bodyBones.has(s) && this.bodyBones.has(this.mirrorName(s))).map((s) => [this.mirrorName(s), s]);
    else { const set = new Set<string>(); for (const name of this.editedBoneNames()) { set.add(name); set.add(this.mirrorName(name)); } pairs = [...set].filter((x) => this.bodyBones.has(x)).map((name) => [name, this.mirrorName(name)]); }
    if (!pairs.length) return null;
    const srcOf = new Map(pairs.map(([t, s]) => [t, s])), targets = new Set(pairs.map(([t]) => t));
    const world = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
    for (const [, s] of pairs) if (!world.has(s)) { const b = this.bodyBones.get(s)!; world.set(s, { quat: b.getWorldQuaternion(new THREE.Quaternion()), pos: b.getWorldPosition(new THREE.Vector3()) }); }
    for (const name of this.bodySkel?.order ?? [...targets]) { // parent-first so each parent's new world is ready
      if (!targets.has(name)) continue;
      const b = this.bodyBones.get(name)!, src = world.get(srcOf.get(name)!) ?? world.get(name)!;
      const parentQ = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      b.quaternion.copy(parentQ.invert().multiply(this.mirrorQuat(src.quat, n)));
      if (name === 'Bip01_Pelvis' && b.parent) b.position.copy(b.parent.worldToLocal(this.mirrorPoint(src.pos, n, plane))); // mirror the hip shift; other bones keep their base position
      b.updateMatrixWorld(true);
    }
    const out = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
    for (const name of targets) { const b = this.bodyBones.get(name)!, base = this.boneBase.get(name); if (!base) continue; out.set(name, { rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos) }); }
    return out;
  }
  /** Paste the clipboard reflected onto the opposite side: each copied bone's timeline mirrors onto its
   *  mirror-named bone (source kept). Poses the source from the clipboard at each key, so it is faithful
   *  to what was copied regardless of the current edits. */
  pasteMirror(): number {
    if (!this.boneClipboard.size) return 0;
    const order = this.bodySkel?.order ?? [...this.boneClipboard.keys()];
    const sources = order.filter((s) => this.boneClipboard.has(s) && this.bodyBones.has(this.mirrorName(s)));
    if (!sources.length) return 0;
    const targets = sources.map((s) => this.mirrorName(s));
    const tickSet = new Set<number>(); for (const s of sources) for (const k of this.boneClipboard.get(s)!) tickSet.add(k.tick);
    const ticks = [...tickSet].sort((a, b) => a - b); if (!ticks.length) return 0;
    const before = this.snapshotEdits(targets), saveSec = this.rigs.time();
    const [lo, hi] = this.clipTickRange(), span = Math.max(1, hi - lo), dur = this.rigs.duration();
    const acc = new Map<string, BoneKey[]>();
    for (const t of ticks) {
      this.restoreBase(); this.rigs.setTime(dur * (t - lo) / span); this.captureBoneBase(); this.applyBoneOverrides();
      for (const s of sources) { const b = this.bodyBones.get(s)!, base = this.boneBase.get(s); if (!base) continue; const d = this.sampleList(this.boneClipboard.get(s)!, t); b.quaternion.copy(base.quat).multiply(d.rot); b.position.copy(base.pos).add(d.pos); b.updateMatrixWorld(true); } // pose the copied source
      const deltas = this.mirrorDeltasAtFrame(sources); if (!deltas) continue;
      for (const [name, d] of deltas) { let arr = acc.get(name); if (!arr) { arr = []; acc.set(name, arr); } arr.push({ tick: t, rot: d.rot.clone(), pos: d.pos.clone() }); }
    }
    this.restoreBase(); this.rigs.setTime(saveSec); this.captureBoneBase();
    for (const [name, keys] of acc) { keys.sort((a, b) => a.tick - b.tick); this.liveEdits.delete(name); this.boneKeys.set(name, keys); }
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(targets));
    return targets.length;
  }
  /** Mirror the pose at the CURRENT frame (one keyframe per involved bone at the current tick). */
  mirrorPose() {
    const deltas = this.mirrorDeltasAtFrame(); if (!deltas) return;
    const bones = [...deltas.keys()], before = this.snapshotEdits(bones), tick = this.currentTick();
    for (const [name, d] of deltas) { this.liveEdits.delete(name); this.setKey(name, tick, d.rot, d.pos); }
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
  }
  /** Mirror the WHOLE animation L<->R: reflect every keyframe of the edited bones onto the opposite side. */
  mirrorAnimation() {
    const involvedSet = new Set<string>();
    for (const name of this.editedBoneNames()) { involvedSet.add(name); involvedSet.add(this.mirrorName(name)); }
    const involved = [...involvedSet].filter((x) => this.bodyBones.has(x)); if (!involved.length) return;
    const tickSet = new Set<number>();
    for (const b of involved) for (const k of this.boneKeys.get(b) ?? []) tickSet.add(k.tick);
    const ticks = [...tickSet].sort((a, b) => a - b);
    if (!ticks.length) { this.mirrorPose(); return; } // nothing keyed on a timeline: just mirror this frame
    const before = this.snapshotEdits(involved), saveSec = this.rigs.time();
    const [lo, hi] = this.clipTickRange(), span = Math.max(1, hi - lo), dur = this.rigs.duration();
    const acc = new Map<string, BoneKey[]>();
    for (const t of ticks) {
      this.restoreBase(); this.rigs.setTime(dur * (t - lo) / span); this.captureBoneBase(); this.applyBoneOverrides(); // pose the edited animation at tick t
      const deltas = this.mirrorDeltasAtFrame(); if (!deltas) continue;
      for (const [name, d] of deltas) { let arr = acc.get(name); if (!arr) { arr = []; acc.set(name, arr); } arr.push({ tick: t, rot: d.rot.clone(), pos: d.pos.clone() }); }
    }
    this.restoreBase(); this.rigs.setTime(saveSec); this.captureBoneBase(); // back to the frame the user was on
    for (const [name, keys] of acc) { keys.sort((a, b) => a.tick - b.tick); this.liveEdits.delete(name); this.boneKeys.set(name, keys); }
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(involved));
  }
  /** The bones the current selection actually drives (a hand handle drives the whole arm chain, etc.) -
   *  so 'selected only' shows the tracks a handle edits, not just the handle's own bone. */
  affectedForSelection(): string[] {
    const out = new Set<string>();
    for (const name of this.selectedBones) { const h = this.activeHandles().find((x) => x.bone === name); if (h) for (const b of this.affectedForHandle(h)) out.add(b); else out.add(name); }
    return [...out];
  }
  /** Just the bones the user actually selected (not the chain a handle drives), for the dopesheet's per-bone rows. */
  selectedBoneNames(): string[] { return [...this.selectedBones]; }
  // --- keyframe-level selection ops (the dopesheet passes {bone,tick} lists) ---
  private keyClipboard: { bone: string; tick: number; rot: THREE.Quaternion; pos: THREE.Vector3 }[] = [];
  copyKeys(sel: { bone: string; tick: number }[]): number {
    this.keyClipboard = [];
    for (const { bone, tick } of sel) { const k = this.boneKeys.get(bone)?.find((x) => x.tick === tick); if (k) this.keyClipboard.push({ bone, tick: k.tick, rot: k.rot.clone(), pos: k.pos.clone() }); }
    return this.keyClipboard.length;
  }
  keyClipboardSize(): number { return this.keyClipboard.length; }
  /** Paste copied keys with the earliest landing on `atTick`, back onto their own bones. Returns the pasted positions. */
  pasteKeysAt(atTick: number): { bone: string; tick: number }[] {
    if (!this.keyClipboard.length) return [];
    const minTick = Math.min(...this.keyClipboard.map((k) => k.tick)), [lo, hi] = this.clipTickRange();
    const bones = [...new Set(this.keyClipboard.map((k) => k.bone))], before = this.snapshotEdits(bones);
    const out: { bone: string; tick: number }[] = [];
    for (const k of this.keyClipboard) { const t = Math.round(Math.max(lo, Math.min(hi, atTick + (k.tick - minTick)))); this.setKey(k.bone, t, k.rot, k.pos, true); out.push({ bone: k.bone, tick: t }); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return out;
  }
  deleteKeys(sel: { bone: string; tick: number }[]): number {
    const bones = [...new Set(sel.map((s) => s.bone))], before = this.snapshotEdits(bones); let n = 0;
    const byBone = new Map<string, Set<number>>(); for (const s of sel) { let set = byBone.get(s.bone); if (!set) { set = new Set(); byBone.set(s.bone, set); } set.add(s.tick); }
    for (const [bone, ticks] of byBone) { const list = this.boneKeys.get(bone); if (!list) continue; const nl = list.filter((k) => !ticks.has(k.tick)); n += list.length - nl.length; if (nl.length) this.boneKeys.set(bone, nl); else this.boneKeys.delete(bone); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return n;
  }
  /** Shift the given keys by deltaTick (clamped to the clip range). Returns the moved keys' new positions. */
  moveKeys(sel: { bone: string; tick: number }[], deltaTick: number): { bone: string; tick: number }[] {
    const [lo, hi] = this.clipTickRange(), bones = [...new Set(sel.map((s) => s.bone))], before = this.snapshotEdits(bones);
    const byBone = new Map<string, Set<number>>(); for (const s of sel) { let set = byBone.get(s.bone); if (!set) { set = new Set(); byBone.set(s.bone, set); } set.add(s.tick); }
    const out: { bone: string; tick: number }[] = [];
    for (const [bone, ticks] of byBone) {
      const list = this.boneKeys.get(bone); if (!list) continue;
      const picked = list.filter((k) => ticks.has(k.tick));
      let rest = list.filter((k) => !ticks.has(k.tick));
      for (const k of picked) { const to = this.snapTick(Math.max(lo, Math.min(hi, k.tick + deltaTick))); rest = rest.filter((x) => x.tick !== to); rest.push({ tick: to, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto }); out.push({ bone, tick: to }); }
      rest.sort((a, b) => a.tick - b.tick); this.boneKeys.set(bone, rest);
    }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return out;
  }
  /** Copy the given (or selected) bones' keyframe timelines to the clipboard. Returns how many were copied. */
  copyBones(names?: string[]): number {
    const src = (names?.length ? names : this.selectedBones).filter((n) => this.boneKeys.has(n));
    this.boneClipboard.clear();
    for (const n of src) this.boneClipboard.set(n, this.cloneKeys(this.boneKeys.get(n)!));
    return this.boneClipboard.size;
  }
  clipboardSize(): number { return this.boneClipboard.size; }
  /** Paste the clipboard: a single copied bone goes onto every target; several go onto their own names. */
  pasteBones(targets?: string[]): number {
    if (!this.boneClipboard.size) return 0;
    const tgts = (targets?.length ? targets : this.selectedBones);
    const pairs: [string, BoneKey[]][] = this.boneClipboard.size === 1
      ? (tgts.length ? tgts : [...this.boneClipboard.keys()]).filter((n) => this.bodyBones.has(n)).map((d) => [d, this.cloneKeys([...this.boneClipboard.values()][0])])
      : [...this.boneClipboard.entries()].filter(([n]) => this.bodyBones.has(n)).map(([n, k]) => [n, this.cloneKeys(k)]);
    if (!pairs.length) return 0;
    const names = pairs.map(([n]) => n), before = this.snapshotEdits(names);
    for (const [n, k] of pairs) { this.liveEdits.delete(n); this.boneKeys.set(n, k); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
    return pairs.length;
  }
  /** The AnimationSet name declared in the loaded .x (usually the clip name). */
  private editSetName(): string | null { const m = this.editText ? /AnimationSet\s+(\S+)\s*\{/.exec(this.editText) : null; return m ? m[1] : null; }
  /** Bake the current bone edits into an edited .x (app-space deltas -> .x via the verified calibration).
   *  saveAs renames the AnimationSet so vanilla is never clobbered. Returns null if nothing to bake. */
  /** Splice a bone->timeline edit map into a .x's AnimationSet (app-space deltas -> .x via the calibration). */
  private applyEditsToText(text: string, keysByBone: Map<string, BoneKey[]>, setName: string | null): { text: string; bones: number } {
    let bones = 0;
    for (const [bone, keys] of keysByBone) {
      if (!keys.length) continue;
      const ticks = keys.map((k) => k.tick);
      let touched = false;
      if (keys.some((k) => Math.abs(k.rot.w) <= 0.9999995)) { // any non-identity rotation over the timeline
        try {
          if (keys.length === 1) text = applyDelta(text, bone, appDeltaToX([keys[0].rot.w, keys[0].rot.x, keys[0].rot.y, keys[0].rot.z]), setName, 'post').text;
          else text = applyRotTimeline(text, bone, (tk) => { const r = this.sampleList(keys, tk).rot; return appDeltaToX([r.w, r.x, r.y, r.z]); }, ticks, setName, 'post').text;
          touched = true;
        } catch { /* bone has no R keys in this .x */ }
      }
      if (keys.some((k) => k.pos.lengthSq() > 1e-12)) { // any non-zero translation over the timeline
        try {
          if (keys.length === 1) text = applyTranslationDelta(text, bone, appPosToX([keys[0].pos.x, keys[0].pos.y, keys[0].pos.z]), setName).text;
          else text = applyPosTimeline(text, bone, (tk) => { const p = this.sampleList(keys, tk).pos; return appPosToX([p.x, p.y, p.z]); }, ticks, setName).text;
          touched = true;
        } catch { /* no T keys */ }
      }
      if (touched) bones++;
    }
    return { text, bones };
  }
  bakeEdits(saveAs?: string): { name: string; text: string; bones: number } | null {
    if (!this.editText) return null;
    const setName = this.editSetName(), tick = this.currentTick();
    const perClip = new Map<string, BoneKey[]>();
    for (const bone of this.editedBoneNames()) { const kl = this.effectiveKeyList(bone, tick); if (kl.length) perClip.set(bone, kl); }
    const merged = this.mergedKeysForClip(this.editClipName ?? '', perClip);
    if (!merged.size && this.lengthScale === 1 && this.clipEnd == null) return null; // nothing to bake
    const baseText = this.lengthScale !== 1 ? scaleSetTicks(this.editText, this.lengthScale, setName).text : this.editText; // retime the vanilla first
    const r = this.applyEditsToText(baseText, merged, setName);
    let text = this.clipEnd != null ? trimSetEnd(r.text, this.clipEnd, setName).text : r.text; // then trim/extend to the chosen end
    let name = this.editClipName || setName || 'edited';
    const target = saveAs?.trim().replace(/[^A-Za-z0-9_]/g, '_'); // AnimationSet names + filenames must be identifier-safe
    if (target && setName && target !== setName) { text = renameSet(text, setName, target).text; name = target; }
    else if (target) name = target;
    return { name, text, bones: r.bones };
  }
  /** Bake every edited clip (and, if `available` is passed, any clip a set-wide layer touches) to renamed
   *  .x, sourcing each clip's own file. The affix goes on the AnimationSet name so vanilla is safe:
   *  a prefix is what the child-fork pipeline wants (`Child_Bob_Idle`), a suffix marks a variant.
   *  `only` narrows the bake to those clip rels, for the export picker's ticked subset. */
  async bakeAll(available?: Clip[], opts: { prefix?: string; suffix?: string; only?: Iterable<string> } = {}): Promise<{ files: { rel: string; name: string; text: string; bones: number }[]; errors: string[] }> {
    this.syncCurrentToProject();
    const { prefix = '', suffix = '' } = opts;
    const only = opts.only ? new Set(opts.only) : null;
    const toBake = new Map<string, { clip: Clip; keys: Map<string, BoneKey[]>; lengthScale: number; clipEnd: number | null }>();
    for (const [rel, entry] of this.project) if (entry.keys.size || entry.lengthScale !== 1 || entry.clipEnd != null) toBake.set(rel, entry);
    if (available && this.setDeltas.length) for (const c of available) { const rel = c.rel || c.name; if (!toBake.has(rel) && this.mergedKeysForClip(c.name, new Map()).size) toBake.set(rel, { clip: c, keys: new Map(), lengthScale: 1, clipEnd: null }); } // set-wide-only clips
    if (only) for (const rel of [...toBake.keys()]) if (!only.has(rel)) toBake.delete(rel);
    const files: { rel: string; name: string; text: string; bones: number }[] = [], errors: string[] = [];
    for (const [rel, entry] of toBake) {
      if (entry.clip.format !== 'x') { errors.push(`${entry.clip.name}: not an .x clip`); continue; }
      try {
        const rc = await resolveClip(this.ctx, entry.clip);
        if (rc.error || !rc.src) { errors.push(`${entry.clip.name}: ${rc.error || 'no source'}`); continue; }
        let text0 = new TextDecoder().decode(rc.src);
        const m = /AnimationSet\s+(\S+)\s*\{/.exec(text0), setName = m ? m[1] : null;
        if (entry.lengthScale !== 1) text0 = scaleSetTicks(text0, entry.lengthScale, setName).text; // retime this clip
        const merged = this.mergedKeysForClip(entry.clip.name, entry.keys);
        const r = this.applyEditsToText(text0, merged, setName);
        let text = entry.clipEnd != null ? trimSetEnd(r.text, entry.clipEnd, setName).text : r.text;
        let name = setName || entry.clip.name;
        const target = setName ? (prefix + setName + suffix).replace(/[^A-Za-z0-9_]/g, '_') : null;
        if (target && setName && target !== setName) { text = renameSet(text, setName, target).text; name = target; }
        files.push({ rel, name, text, bones: r.bones });
      } catch (e) { errors.push(`${entry.clip.name}: ${String((e as Error)?.message ?? e)}`); }
    }
    return { files, errors };
  }
  // --- set-wide deltas + project JSON ---
  /** Promote the current clip's edits into a set-wide layer for clips whose name starts with `match` ('' / '*' = all). */
  promoteToSetWide(match: string): number {
    const tick = this.currentTick(), keys = new Map<string, BoneKey[]>();
    for (const n of this.editedBoneNames()) { const kl = this.effectiveKeyList(n, tick); if (kl.length) keys.set(n, this.cloneKeys(kl)); }
    if (!keys.size) return 0;
    this.setDeltas.push({ match: match.trim() || '*', keys });
    this.boneKeys.clear(); this.liveEdits.clear(); this.syncCurrentToProject(); // moved out of the per-clip layer (still shown via the fallback)
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    return keys.size;
  }
  setWideLayers(): { match: string; bones: number }[] { return this.setDeltas.map((s) => ({ match: s.match, bones: s.keys.size })); }
  removeSetWide(index: number) { if (index < 0 || index >= this.setDeltas.length) return; this.setDeltas.splice(index, 1); if (this.editMode) this.applyBoneOverrides(); this.onBoneEdit?.(); }
  private serBones(keys: Map<string, BoneKey[]>): Record<string, SerKey[]> { const o: Record<string, SerKey[]> = {}; for (const [b, ks] of keys) o[b] = ks.map((k) => ({ tick: k.tick, rot: [k.rot.w, k.rot.x, k.rot.y, k.rot.z], pos: [k.pos.x, k.pos.y, k.pos.z] })); return o; }
  private desBones(o: Record<string, SerKey[]>): Map<string, BoneKey[]> { const m = new Map<string, BoneKey[]>(); for (const b of Object.keys(o)) m.set(b, o[b].map((k) => ({ tick: k.tick, rot: new THREE.Quaternion(k.rot[1], k.rot[2], k.rot[3], k.rot[0]), pos: new THREE.Vector3(k.pos[0], k.pos[1], k.pos[2]) }))); return m; }
  // --- worklist: the list of clips this project set out to author, with per-clip progress ---
  worklist(): Worklist | null { return this.worklistDoc; }
  /** Replace the worklist (null drops it). Statuses ride in the items, so a reload restores progress. */
  loadWorklist(w: Worklist | null) {
    this.worklistDoc = w && Array.isArray(w.items)
      ? { name: w.name || 'Worklist', items: w.items.filter((i) => i && i.name).map((i) => ({ name: i.name, group: i.group || 'Ungrouped', status: i.status === 'done' || i.status === 'wip' ? i.status : 'todo', ...(i.optional ? { optional: true as const } : {}) })) }
      : null;
    this.reindexWorklist();
    this.onProjectChange?.();
  }
  private reindexWorklist() { this.worklistIdx.clear(); for (const i of this.worklistDoc?.items ?? []) this.worklistIdx.set(i.name.toLowerCase(), i); }
  worklistItem(clipName: string): WorklistItem | undefined { return this.worklistIdx.get(clipName.toLowerCase()); }
  /** Mark clips done / in progress / to do. Returns how many actually moved. */
  setClipStatus(clipNames: string | string[], status: WorklistStatus): number {
    let n = 0;
    for (const c of typeof clipNames === 'string' ? [clipNames] : clipNames) {
      const it = this.worklistIdx.get(c.toLowerCase());
      if (it && it.status !== status) { it.status = status; n++; }
    }
    if (n) this.onProjectChange?.();
    return n;
  }
  /** Serialise the whole project (per-clip edits + set-wide layers + the worklist) to JSON. */
  exportProject(): AnimProject {
    this.syncCurrentToProject();
    return {
      version: 1,
      clips: [...this.project.entries()].map(([rel, v]) => ({ rel, name: v.clip.name, format: v.clip.format, id: v.clip.id, lengthScale: v.lengthScale, clipEnd: v.clipEnd, editedAt: v.editedAt, bones: this.serBones(v.keys) })),
      setDeltas: this.setDeltas.map((s) => ({ match: s.match, bones: this.serBones(s.keys) })),
      worklist: this.worklistDoc,
    };
  }
  /** The current clip's edit as a saveable "pose" (bone keyframes + retime + trim), or null if empty. */
  exportClipEdit(): { clip: string; rel?: string; format?: string; id?: string; lo: number; hi: number; lengthScale: number; clipEnd: number | null; bones: Record<string, SerKey[]> } | null {
    const names = this.editedBoneNames();
    if (!names.length && this.lengthScale === 1 && this.clipEnd == null) return null;
    const tick = this.currentTick(), keys = new Map<string, BoneKey[]>();
    for (const n of names) { const kl = this.effectiveKeyList(n, tick); if (kl.length) keys.set(n, kl); }
    const [lo, hi] = this.origTickRange(); // clip's tick span, so a preview can map playback time back onto the edit keys
    return { clip: this.editClipName ?? '', rel: this.currentClip?.rel, format: this.currentClip?.format, id: this.currentClip?.id, lo, hi, lengthScale: this.lengthScale, clipEnd: this.clipEnd, bones: this.serBones(keys) };
  }
  /** Apply a saved pose onto the current clip, replacing its edits. */
  applyClipEdit(data: { lengthScale?: number; clipEnd?: number | null; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]> }) {
    this.boneKeys.clear(); this.liveEdits.clear();
    for (const [n, k] of this.desBones(data.bones as Record<string, SerKey[]>)) this.boneKeys.set(n, k);
    this.lengthScale = data.lengthScale ?? 1; this.clipEnd = data.clipEnd ?? null;
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  /** Load a serialised project, replacing the current one. Re-applies the current clip's edits if
   *  present, and is undoable as one step like a bulk paste. Throws on a payload that isn't a project. */
  importProject(data: AnimProject): { clips: number; bones: number; worklist: number } {
    if (!data || typeof data !== 'object' || !Array.isArray(data.clips)) throw new Error('not an animation project');
    const before = new Map<string, ProjEntry | null>();
    for (const rel of this.project.keys()) before.set(rel, this.cloneEntry(this.project.get(rel)!));
    for (const c of data.clips) if (!before.has(c.rel)) before.set(c.rel, null); // so undo drops the ones this load adds
    const prevSet = this.setDeltas, prevWork = this.worklistDoc;
    this.project.clear();
    for (const c of data.clips) this.project.set(c.rel, { clip: { id: c.id ?? c.rel, name: c.name, format: c.format, rel: c.rel }, keys: this.desBones(c.bones), lengthScale: c.lengthScale ?? 1, clipEnd: c.clipEnd ?? null, editedAt: c.editedAt ?? Date.now() });
    this.setDeltas = (data.setDeltas ?? []).map((s) => ({ match: s.match || '*', keys: this.desBones(s.bones) }));
    this.loadWorklist(data.worklist ?? null);
    this.boneKeys.clear(); this.liveEdits.clear();
    this.lengthScale = 1; this.clipEnd = null;
    if (this.editClipKey) { const saved = this.project.get(this.editClipKey); if (saved) { this.lengthScale = saved.lengthScale; this.clipEnd = saved.clipEnd; for (const [n, k] of saved.keys) this.boneKeys.set(n, this.cloneKeys(k)); } }
    this.refreshCurrentPose();
    this.lastBulk = { label: `loaded a project over ${before.size} animation${before.size === 1 ? '' : 's'}`, before, setDeltas: prevSet, worklist: prevWork };
    this.onBoneEdit?.();
    return this.projectStats();
  }
  /** How much work the project holds, for the "12 animations, 34 nodes" readout. */
  projectStats(): { clips: number; bones: number; worklist: number } {
    this.syncCurrentToProject();
    let bones = 0;
    for (const v of this.project.values()) bones += v.keys.size;
    return { clips: this.project.size, bones, worklist: this.worklistDoc?.items.length ?? 0 };
  }
  /** Drop every clip's edits (and any set-wide layers) - undoable as one step. */
  clearProject(): number {
    this.syncCurrentToProject(); // the open clip's edits may not be in the store yet - they'd survive the clear
    const n = this.clearClipEdits([...this.project.values()].map((v) => v.clip));
    if (this.setDeltas.length) { this.setDeltas = []; this.refreshCurrentPose(); this.onBoneEdit?.(); }
    return n;
  }

  // --- IK / pose handles: a small curated set of draggable control points (no full-body pick) ---
  private static readonly R_ARM = ['Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_R_Hand'];
  private static readonly L_ARM = ['Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_L_Hand'];
  private static readonly R_LEG = ['Bip01_R_Thigh', 'Bip01_R_Calf', 'Bip01_R_Foot'];
  private static readonly L_LEG = ['Bip01_L_Thigh', 'Bip01_L_Calf', 'Bip01_L_Foot'];
  private static readonly SPINE_COLUMN = ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Neck', 'Bip01_Head']; // torso bends distribute across this chain for a smooth arc
  private static readonly HANDLES: { bone: string; label: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }[] = [
    { bone: 'Bip01_R_Hand', label: 'R hand', role: 'ik', chain: CharacterEngine.R_ARM },
    { bone: 'Bip01_R_Forearm', label: 'R elbow', role: 'pole', chain: CharacterEngine.R_ARM },
    { bone: 'Bip01_L_Hand', label: 'L hand', role: 'ik', chain: CharacterEngine.L_ARM },
    { bone: 'Bip01_L_Forearm', label: 'L elbow', role: 'pole', chain: CharacterEngine.L_ARM },
    { bone: 'Bip01_R_Foot', label: 'R foot', role: 'ik', chain: CharacterEngine.R_LEG },
    { bone: 'Bip01_R_Calf', label: 'R knee', role: 'pole', chain: CharacterEngine.R_LEG },
    { bone: 'Bip01_L_Foot', label: 'L foot', role: 'ik', chain: CharacterEngine.L_LEG },
    { bone: 'Bip01_L_Calf', label: 'L knee', role: 'pole', chain: CharacterEngine.L_LEG },
    { bone: 'Bip01_Head', label: 'head', role: 'aim' },
    { bone: 'Bip01_Spine1', label: 'chest', role: 'aim' },
    { bone: 'Bip01_Spine', label: 'spine', role: 'aim' },
    { bone: 'Bip01_Pelvis', label: 'hips', role: 'move' },
  ];
  // Skirt/dress bones live on the skeleton but drive a mesh that is only relevant while a dress is worn.
  private static readonly DRESS_BONES = ['Bip01_DressFront', 'Bip01_DressFront02', 'Bip01_DressBack', 'Bip01_DressBack02'];
  private static readonly DRESS_HANDLES: { bone: string; label: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free' }[] = [
    { bone: 'Bip01_DressFront', label: 'skirt front', role: 'aim' },
    { bone: 'Bip01_DressFront02', label: 'skirt front lo', role: 'aim' },
    { bone: 'Bip01_DressBack', label: 'skirt back', role: 'aim' },
    { bone: 'Bip01_DressBack02', label: 'skirt back lo', role: 'aim' },
  ];
  // Prop bones: the right/left hand attachment points (weapon/item mount). Draggable nodes (role 'free' =
  // move just this bone); by default they follow the hand and your edits are offsets from it.
  private static readonly PROP_BONES: { bone: string; label: string; role: 'free' }[] = [
    { bone: 'Bip01_Prop1', label: 'R prop', role: 'free' },
    { bone: 'Bip01_Prop2', label: 'L prop', role: 'free' },
  ];
  private showPropNodes = false;                     // draggable prop nodes visible in the viewport (off by default)
  // Finger bones (PZ hands: Finger0 = thumb, Finger1 = fingers). Off by default so they don't crowd the hands.
  private static readonly FINGER_HANDLES: { bone: string; label: string; role: 'aim' }[] = [
    { bone: 'Bip01_R_Finger0', label: 'R thumb', role: 'aim' },
    { bone: 'Bip01_R_Finger1', label: 'R fingers', role: 'aim' },
    { bone: 'Bip01_L_Finger0', label: 'L thumb', role: 'aim' },
    { bone: 'Bip01_L_Finger1', label: 'L fingers', role: 'aim' },
  ];
  private showFingerNodes = false;                   // draggable finger/thumb nodes visible in the viewport
  // The active handle set: dress handles join only when the skirt is shown; prop/finger nodes only when toggled on.
  private activeHandles(): { bone: string; label: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }[] {
    const h = [...CharacterEngine.HANDLES, ...(this.dressVisible() ? CharacterEngine.DRESS_HANDLES : [])];
    if (this.showPropNodes) h.push(...CharacterEngine.PROP_BONES);
    if (this.showFingerNodes) h.push(...CharacterEngine.FINGER_HANDLES);
    return h;
  }
  handleList(): { bone: string; label: string }[] {
    const seen = new Set<string>(), list: { bone: string; label: string }[] = [];
    for (const h of this.activeHandles()) if (this.bodyBones.has(h.bone) && !seen.has(h.bone)) { seen.add(h.bone); list.push({ bone: h.bone, label: h.label }); }
    for (const p of [...CharacterEngine.PROP_BONES, ...CharacterEngine.FINGER_HANDLES]) if (this.bodyBones.has(p.bone) && !seen.has(p.bone)) { seen.add(p.bone); list.push({ bone: p.bone, label: p.label }); } // props + fingers stay in the list even when their nodes are hidden
    return list;
  }
  /** Bones of ANOTHER survivor that a follow constraint can target. Its bone map is only built on
   *  demand, since nothing else needs it until that survivor is posed. */
  followBoneOptions(targetId: string): { bone: string; label: string }[] {
    const a = this.actorById(targetId); if (!a || !a.rigs.bodyRig()) return [];
    return this.withActor(a, () => { if (!a.bodyBones.size) this.buildBoneMap(); return this.handleList(); });
  }
  isPropBone(name: string): boolean { return CharacterEngine.PROP_BONES.some((p) => p.bone === name); }
  propNodesOn(): boolean { return this.showPropNodes; }
  setPropNodes(on: boolean) { this.showPropNodes = on; if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } this.onBoneEdit?.(); }
  fingerNodesOn(): boolean { return this.showFingerNodes; }
  setFingerNodes(on: boolean) { this.showFingerNodes = on; if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } this.onBoneEdit?.(); }
  /** Whether a prop bone follows the hand (default) or is animated independently off its bind. */
  propFollowOf(name: string): boolean { return this.propFollow.get(name) ?? true; }
  setPropFollow(name: string, on: boolean) {
    if (!on && this.editMode) { this.rigs.bodyRig()?.root.updateMatrixWorld(true); const fb = this.followPoseOf(name); if (fb) this.propRest.set(name, { quat: fb.quat.clone(), pos: fb.pos.clone() }); } // freeze the now-independent prop where the follow left it (its base becomes this pose, so it holds position instead of snapping to bind)
    this.propFollow.set(name, on);
    if (this.editMode) { this.restoreBase(); this.rigs.setTime(this.rigs.time()); this.captureBoneBase(); this.applyBoneOverrides(); }
  }

  // --- dress / skirt bones + mesh --------------------------------------------------------------
  // The base body model carries a skirt-shaped sub-mesh weighted to the dress bones. The game hides it
  // unless a skirt/dress is worn; the studio would otherwise render it always, leaving a phantom surface
  // that intercepts prop-placement raycasts (props stick out in front of the thighs). We find such meshes
  // by their skin weights (no hardcoded mesh names) and hide + un-raycast them until a dress is worn.
  private dressBoneIndices(skel: THREE.Skeleton): Set<number> {
    const s = new Set<number>();
    skel.bones.forEach((b, i) => { if (CharacterEngine.DRESS_BONES.includes(b.name)) s.add(i); });
    return s;
  }
  /** Fraction of a skinned mesh's vertices whose dominant bone is a dress bone (0 = none, 1 = all). */
  private dressWeightFraction(sm: THREE.SkinnedMesh, dress: Set<number>): number {
    const si = sm.geometry.getAttribute('skinIndex'), sw = sm.geometry.getAttribute('skinWeight');
    if (!si || !sw || !si.count || !dress.size) return 0;
    let hits = 0;
    for (let v = 0; v < si.count; v++) {
      let best = -1, bestW = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bestW) { bestW = w; best = si.getComponent(v, k); } }
      if (bestW > 0.01 && dress.has(best)) hits++;
    }
    return hits / si.count;
  }
  /** Whether a hit triangle rides the dress bones (i.e. it is skirt geometry, whether a separate mesh or
   *  fused into the body mesh). Lets the placement raycast skip the skirt and land on the leg behind it. */
  private isDressFace(mesh: THREE.SkinnedMesh, face: { a: number; b: number; c: number }): boolean {
    const geo = mesh?.geometry, skel = mesh?.skeleton;
    const si = geo?.getAttribute('skinIndex'), sw = geo?.getAttribute('skinWeight');
    if (!si || !sw || !skel) return false;
    const di = this.dressBoneIndices(skel); if (!di.size) return false;
    let dress = 0;
    for (const v of [face.a, face.b, face.c]) {
      let best = -1, bestW = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bestW) { bestW = w; best = si.getComponent(v, k); } }
      if (bestW > 0.01 && di.has(best)) dress++;
    }
    return dress >= 1; // ANY corner riding the dress bones -> skirt (skip its edge/seam faces too)
  }
  private detectDressMeshes() {
    this.dressMeshes = [];
    const skel = this.bodyMeshes[0]?.skeleton; if (!skel) return;
    const di = this.dressBoneIndices(skel);
    for (const sm of this.bodyMeshes) if (this.dressWeightFraction(sm, di) > 0.5) this.dressMeshes.push(sm);
  }
  private applyDressVisibility() {
    const shown = this.dressVisible();
    for (const dm of this.dressMeshes) dm.visible = shown; // an invisible mesh is also skipped by the placement raycaster
    if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } // rebuild handles so the dress bones appear / disappear
    this.onDressState?.({ worn: this.dressWorn, shown });
  }
  /** Recompute whether any worn garment skins to the dress bones, then apply visibility. Call after any
   *  clothing change and after a body (re)load. */
  refreshDressContext() {
    const skel = this.bodyMeshes[0]?.skeleton;
    let worn = false;
    if (skel) {
      const di = this.dressBoneIndices(skel);
      for (const name of this.equipped.keys()) {
        if (this.hidden.has(name)) continue;
        const rig = this.rigs.get('cloth:' + name); if (!rig) continue;
        rig.root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh && this.dressWeightFraction(sm, di) > 0.2) worn = true; });
        if (worn) break;
      }
    }
    this.dressWorn = worn;
    this.applyDressVisibility();
  }
  setDressVisible(on: boolean) { this.showDressUser = on; this.applyDressVisibility(); }
  /** Whether the skirt/dress bones + mesh are currently shown (user toggle OR a dress is worn). */
  dressVisible(): boolean { return this.showDressUser || this.dressWorn; }
  dressWornNow(): boolean { return this.dressWorn; }
  selectBones(names: string[]) { this.selectedBones = names; this.updateBoneHighlight(); this.onBoneSelect?.(names); }
  selectBone(name: string | null) { this.selectBones(name ? [name] : []); }
  toggleBone(name: string) { this.selectBones(this.selectedBones.includes(name) ? this.selectedBones.filter((n) => n !== name) : [...this.selectedBones, name]); }
  private firstBoneChild(bone: THREE.Object3D): THREE.Bone | null { return (bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone) ?? null; }

  /** Apply user camera-control settings (orbit/pan button, speeds, zoom direction). */
  setCameraControls(c: { orbit?: 'left' | 'right' | 'middle'; pan?: 'left' | 'right' | 'middle'; rotateSpeed?: number; zoomSpeed?: number; invertZoom?: boolean }) { this.orbit.setControls(c); }
  /** Apply user pose-node style (size multiplier, rest opacity, per-role colours). Rebuilds the overlay live. */
  setNodeStyle(s: { scale?: number; opacity?: number; selectedOpacity?: number; colors?: Record<string, number> }) {
    if (s.scale != null) this.nodeStyle.scale = s.scale;
    if (s.opacity != null) this.nodeStyle.opacity = s.opacity;
    if (s.selectedOpacity != null) this.nodeStyle.selectedOpacity = s.selectedOpacity;
    if (s.colors) Object.assign(this.nodeStyle.colors, s.colors);
    if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } // rebuild so new colours take effect immediately
  }
  private setupOverlay(on: boolean) {
    if (!on) { if (this.boneOverlay) { this.scene.remove(this.boneOverlay); this.boneOverlay.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); this.boneOverlay = null; } return; }
    if (this.boneOverlay) return;
    const g = new THREE.Group();
    const geo = new THREE.SphereGeometry(0.019, 14, 12);
    for (const h of this.activeHandles()) {
      if (!this.bodyBones.has(h.bone)) continue;
      const base = this.nodeStyle.colors[h.role] ?? 0x5b8cff; // per-role colour (settings): elbow/knee pink, hips purple, torso teal, prop orange, hands/feet blue by default
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: base, depthTest: false, transparent: true, opacity: 0.8 }));
      m.renderOrder = 1000; m.frustumCulled = false; m.userData = { bone: h.bone, role: h.role, chain: h.chain, base, baseScale: /Finger/.test(h.bone) ? 0.4 : h.role === 'pole' ? 0.66 : 1 }; // finger/thumb nodes much smaller than the rest
      g.add(m);
    }
    this.scene.add(g); this.boneOverlay = g;
    this.updateBoneHighlight();
  }
  private updateBoneHighlight() {
    const g = this.boneOverlay; if (!g) return;
    const wp = new THREE.Vector3(), sel = new Set(this.selectedBones), primary = this.selectedBones[this.selectedBones.length - 1];
    for (const m of g.children as THREE.Mesh[]) {
      const name = m.userData.bone as string, bone = this.bodyBones.get(name); if (!bone) continue;
      if (m.userData.role === 'aim') wp.copy(this.aimHandlePos(bone)); else bone.getWorldPosition(wp); // aim nodes sit on the body at the spine segment midpoints
      m.position.copy(wp);
      const isPrimary = name === primary, isSel = sel.has(name), isHover = name === this.hoverBone, bs = m.userData.baseScale as number, mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(isSel ? 0xffcc33 : isHover ? 0x66d9ff : (m.userData.base as number)); // transient select/hover highlight, else the node's role colour (never a persistent edited-state colour)
      mat.opacity = isSel || isHover ? this.nodeStyle.selectedOpacity : this.nodeStyle.opacity; // rest vs select/hover opacity (both configurable)
      m.scale.setScalar(bs * this.charScale * this.nodeStyle.scale * (isPrimary ? 1.5 : isSel ? 1.3 : isHover ? 1.3 : 1)); // every selected node glows; the primary (drag anchor) is the biggest
    }
  }
  private handleFromHit(e: { clientX: number; clientY: number }): { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] } | null {
    const g = this.boneOverlay; if (!g) return null;
    this.setRayClient(e.clientX, e.clientY); // viewRect-aware, so a click maps to where the node is actually drawn
    const hit = this.raycaster.intersectObjects(g.children, false)[0];
    return hit ? { bone: hit.object.userData.bone as string, role: hit.object.userData.role, chain: hit.object.userData.chain as string[] | undefined } : null;
  }
  /** Every pose node whose drawn position falls inside a screen rect (shift-drag box select). */
  private handlesInRect(x0: number, y0: number, x1: number, y1: number): string[] {
    const g = this.boneOverlay; if (!g) return [];
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1), minY = Math.min(y0, y1), maxY = Math.max(y0, y1), out: string[] = [];
    const r = this.renderer.domElement.getBoundingClientRect(), vr = this.viewRectCss(), p = new THREE.Vector3();
    for (const m of g.children as THREE.Mesh[]) {
      p.copy(m.position).project(this.camera); if (p.z >= 1) continue; // the node meshes already sit at their drawn world position (updateBoneHighlight); skip anything behind the camera
      const sx = r.left + vr.x + (p.x * 0.5 + 0.5) * vr.w, sy = r.top + vr.y + (-p.y * 0.5 + 0.5) * vr.h;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) out.push(m.userData.bone as string);
    }
    return out;
  }
  setHoverFromPointer(e: { clientX: number; clientY: number } | null) {
    const n = e ? this.handleFromHit(e)?.bone ?? null : null;
    if (n !== this.hoverBone) { this.hoverBone = n; this.updateBoneHighlight(); this.renderer.domElement.style.cursor = this.editMode && n ? 'grab' : ''; }
  }

  // --- grab + drag posing: aim a bone's child-direction at a world target, drift-free per frame ---
  /** World position of an aim handle's draggable tip, pushed out to a minimum lever length so short
   *  bones (head) don't spin wildly when their handle sits right on the pivot. Same direction as the
   *  bone's child, so the aim stays identity at grab. */
  private aimTip(bone: THREE.Bone): THREE.Vector3 {
    bone.updateWorldMatrix(true, false);
    const J = bone.getWorldPosition(new THREE.Vector3());
    const child = this.firstBoneChild(bone);
    const raw = child ? child.getWorldPosition(new THREE.Vector3()).sub(J)
      : bone.parent ? J.clone().sub(bone.parent.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(0, 1, 0);
    if (raw.lengthSq() < 1e-9) raw.set(0, 1, 0);
    const len = Math.max(raw.length(), 0.2);
    return J.add(raw.normalize().multiplyScalar(len));
  }
  /** Where an aim node is drawn/grabbed: the midpoint of the bone's segment, so torso/head nodes sit ON
   *  the body evenly along the spine. Placement is purely cosmetic now (aim is driven by pixel deltas). */
  private aimHandlePos(bone: THREE.Bone): THREE.Vector3 {
    bone.updateWorldMatrix(true, false);
    const J = bone.getWorldPosition(new THREE.Vector3());
    const child = this.firstBoneChild(bone);
    return child ? J.add(child.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5) : J;
  }
  private aimBoneChildAt(bone: THREE.Bone, target: THREE.Vector3) {
    bone.updateWorldMatrix(true, false);
    const J = bone.getWorldPosition(new THREE.Vector3());
    const child = this.firstBoneChild(bone);
    const tip = child ? child.getWorldPosition(new THREE.Vector3())
      : J.clone().add(bone.parent ? J.clone().sub(bone.parent.getWorldPosition(new THREE.Vector3())).normalize().multiplyScalar(0.12) : new THREE.Vector3(0, 0.12, 0)); // end bone: continue from the parent
    const aim0 = tip.sub(J).normalize(), aim1 = target.clone().sub(J).normalize();
    if (aim0.lengthSq() < 1e-9 || aim1.lengthSq() < 1e-9) return;
    const wDelta = new THREE.Quaternion().setFromUnitVectors(aim0, aim1);
    const pWorld = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    const bWorld = bone.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.copy(pWorld.invert().multiply(wDelta.multiply(bWorld)));
    bone.updateMatrixWorld(true);
  }
  /** Cursor projected onto a camera-facing plane through `through` (world). */
  private cursorOnPlane(e: { clientX: number; clientY: number }, through: THREE.Vector3): THREE.Vector3 | null {
    this.setRayClient(e.clientX, e.clientY);
    const n = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, through);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, hit) ? hit : null;
  }
  /** Grab a handle: hands/feet = 2-bone IK; elbows/knees = pole (bend); torso/head = aim-the-tip; hips = move.
   *  Every mode records a grab offset so the control point starts where it is and tracks the drag (never snaps). */
  private startDrag(handle: { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }, e: { clientX: number; clientY: number }) {
    this.orbit.enabled = false;
    const chain = handle.chain, bone = this.bodyBones.get(handle.bone);
    let P0: THREE.Vector3; // the control point that must stay under the cursor as-grabbed
    if ((handle.role === 'ik' || handle.role === 'pole') && chain && chain.every((n) => this.bodyBones.has(n))) {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      P0 = handle.role === 'pole' ? M : E;
      const C0 = this.cursorOnPlane(e, P0);
      this.drag = { mode: handle.role, grab: handle.bone, affected: [...chain], chain, l1: R.distanceTo(M), l2: M.distanceTo(E), handTarget: handle.role === 'pole' ? E.clone() : undefined, endQuat: handle.role === 'pole' ? end.getWorldQuaternion(new THREE.Quaternion()) : undefined, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3() };
      if (handle.role === 'ik') { this.poleTargets.set(chain[2], this.computePoleDir(chain, R, E, M)); this.drag.ikAxis0 = E.clone().sub(R).normalize(); } // lock the bend direction + the grab-time limb axis, so the bend can be carried (parallel-transported) with the limb instead of wandering
    } else if (handle.role === 'move' && bone) {
      P0 = bone.getWorldPosition(new THREE.Vector3());
      const C0 = this.cursorOnPlane(e, P0);
      const pins = this.buildPins(this.pinChainsOf(handle)); // plant both hands + feet (position + orientation)
      this.drag = { mode: 'move', grab: handle.bone, affected: this.affectedForHandle(handle), l1: 0, l2: 0, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(), pins };
    } else if (handle.role === 'free' && bone) {
      P0 = bone.getWorldPosition(new THREE.Vector3()); // prop node: translate just this bone, no pins
      const C0 = this.cursorOnPlane(e, P0);
      this.drag = { mode: 'free', grab: handle.bone, affected: [handle.bone], l1: 0, l2: 0, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3() };
    } else if (bone) {
      P0 = handle.role === 'aim' ? this.aimHandlePos(bone) : bone.getWorldPosition(new THREE.Vector3());
      const C0 = this.cursorOnPlane(e, P0);
      const pinChains = this.pinChainsOf(handle);
      const pins = pinChains.length ? this.buildPins(pinChains) : undefined;
      this.drag = { mode: 'aim', grab: handle.bone, chain: this.spineChainOf(handle.bone), affected: this.affectedForHandle(handle), l1: 0, l2: 0, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(), pins, lastX: e.clientX, lastY: e.clientY };
    }
    if (this.drag) {
      const grab = this.drag.grab;
      this.drag.p0 = this.nodeWorldPos(handle); // the grabbed node's world position at down: every co-selected node tracks the delta from it
      if (this.selectedBones.includes(grab)) {
        const secs = this.selectedBones
          .filter((n) => n !== grab && this.bodyBones.has(n) && !this.drag!.affected.includes(n))
          .map((n) => this.activeHandles().find((x) => x.bone === n))
          .filter((h) => !!h && !this.drivesBone(h, grab)) // a node that would move the grabbed one itself (hips, spine) can't also ride along - the grab wins
          .map((h) => this.buildSecDrag(h!))
          .filter((s): s is SecDrag => !!s);
        const ikEnds = new Set(secs.filter((s) => s.role === 'ik').map((s) => s.chain![2]));
        const keep = secs.filter((s) => !(s.role === 'pole' && s.chain && ikEnds.has(s.chain[2]))) // a limb whose hand/foot is also co-moving is solved by that IK (which carries the bend); a second pole solve would drag the endpoint back
          .sort((a, b) => this.boneDepth(a.bone) - this.boneDepth(b.bone)); // root-most first, so a parent's solve never undoes a child's
        if (keep.length) {
          this.drag.secs = keep;
          this.drag.affected = [...new Set([...this.drag.affected, ...keep.flatMap((s) => s.affected)])]; // so commit + undo cover every co-moved chain
        }
      }
      this.drag.downX = e.clientX; this.drag.downY = e.clientY; this.drag.moved = false; // a click that never drags must not write a keyframe
      this.drag.twistDir = this.computeTwistDir(this.bodyBones.get(grab)); this.dragBefore = this.snapshotEdits(this.drag.affected); this.emitTwist(this.bodyBones.get(grab)); // lock scroll dir + snapshot for undo; show the rotate gizmo
    }
  }
  /** Build IK pins for a set of limb chains: each records its endpoint's world position + orientation
   *  and a locked bend direction, so the endpoint stays planted while its root is moved elsewhere. */
  private buildPins(chains: string[][]) {
    return chains.filter((c) => c.every((n) => this.bodyBones.has(n))).map((chain) => {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      return { chain, target: E, pole: this.computePoleDir(chain, R, E, M), l1: R.distanceTo(M), l2: M.distanceTo(E), footQuat: end.getWorldQuaternion(new THREE.Quaternion()) };
    });
  }
  /** Re-solve one pinned limb so its endpoint holds the recorded world position AND orientation. */
  private applyPin(p: { chain: string[]; target: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number; footQuat: THREE.Quaternion }) {
    this.solveIk(p.chain, p.target, p.pole, p.l1, p.l2);
    const end = this.bodyBones.get(p.chain[2]);
    if (end?.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(p.footQuat)); end.updateMatrixWorld(true); }
  }
  /** Horizontal direction the character faces (from the toes), for a stable IK bend fallback. */
  private characterForward(): THREE.Vector3 {
    const f = new THREE.Vector3();
    for (const [foot, toe] of [['Bip01_L_Foot', 'Bip01_L_Toe0'], ['Bip01_R_Foot', 'Bip01_R_Toe0']]) {
      const fb = this.bodyBones.get(foot), tb = this.bodyBones.get(toe);
      if (fb && tb) f.add(tb.getWorldPosition(new THREE.Vector3()).sub(fb.getWorldPosition(new THREE.Vector3())));
    }
    f.y = 0;
    return f.lengthSq() < 1e-9 ? new THREE.Vector3(0, 0, 1) : f.normalize();
  }
  /** Resolve a stable bend DIRECTION (world) for a limb at grab: the mid's sideways offset if the limb is
   *  clearly bent, else anatomical (knees forward, elbows back). Stored + reused so it can't wander. */
  private computePoleDir(chain: string[], hip: THREE.Vector3, foot: THREE.Vector3, mid: THREE.Vector3): THREE.Vector3 {
    const axis = foot.clone().sub(hip); if (axis.lengthSq() < 1e-9) axis.set(0, -1, 0); axis.normalize();
    let d = mid.clone().sub(hip); d.addScaledVector(axis, -d.dot(axis)); // knee/elbow sideways offset
    if (d.lengthSq() < 1e-4) { d = this.characterForward().multiplyScalar(chain[0].includes('Thigh') ? 1 : -1); d.addScaledVector(axis, -d.dot(axis)); } // near-straight: anatomical
    return d.lengthSq() < 1e-9 ? new THREE.Vector3(0, 0, 1) : d.normalize();
  }
  /** 2-bone IK: place mid + end so end reaches T, the mid bending toward poleDir (a world direction). */
  private solveIk(chain: string[], T: THREE.Vector3, poleDir: THREE.Vector3, l1: number, l2: number) {
    const [up, mid] = chain.map((n) => this.bodyBones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3());
    const reach = (l1 + l2) * 0.999, near = Math.abs(l1 - l2) + 1e-3;
    let toT = T.clone().sub(R); let dist = toT.length(); const axis = (dist > 1e-6 ? toT.clone().normalize() : new THREE.Vector3(0, -1, 0));
    if (dist > reach) { T = R.clone().addScaledVector(axis, reach); dist = reach; } else if (dist < near) { T = R.clone().addScaledVector(axis, near); dist = near; }
    let pole = poleDir.clone(); pole.addScaledVector(axis, -pole.dot(axis)); // perpendicular component of the bend direction
    if (pole.lengthSq() < 1e-7) { pole = this.characterForward().multiplyScalar(chain[0].includes('Thigh') ? 1 : -1); pole.addScaledVector(axis, -pole.dot(axis)); if (pole.lengthSq() < 1e-7) pole.crossVectors(axis, new THREE.Vector3(0, 1, 0)); }
    pole.normalize();
    const a = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist))));
    const Mnew = R.clone().addScaledVector(axis, Math.cos(a) * l1).addScaledVector(pole, Math.sin(a) * l1);
    this.aimBoneChildAt(up, Mnew);
    this.aimBoneChildAt(mid, T);
  }
  /** +1/-1: which way to rotate the bone about the view axis so a positive scroll tilts its tip toward
   *  screen-up. Computed only on grab / drag (NOT per scroll) so continuous scrolling never reverses. */
  private computeTwistDir(bone: THREE.Bone | undefined): number {
    if (!bone) return 1;
    bone.updateWorldMatrix(true, false);
    const pivot = bone.getWorldPosition(new THREE.Vector3());
    const axis = pivot.clone().sub(this.camera.getWorldPosition(new THREE.Vector3())).normalize();
    const child = this.firstBoneChild(bone);
    const r = (child ? child.getWorldPosition(new THREE.Vector3()) : bone.localToWorld(new THREE.Vector3(0, 1, 0))).sub(pivot);
    const camUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    return new THREE.Vector3().crossVectors(axis, r).dot(camUp) >= 0 ? 1 : -1;
  }
  /** Rotate a bone by a signed angle about the current twist axis: 'view' = into the screen; x/y/z = the
   *  bone's own local axes. Accumulates the angle and updates the on-screen readout. */
  private applyTwist(bone: THREE.Bone | undefined, angle: number) {
    if (!bone || !angle) return;
    bone.updateWorldMatrix(true, false);
    if (this.twistAxis === 'view') {
      const axis = bone.getWorldPosition(new THREE.Vector3()).sub(this.camera.getWorldPosition(new THREE.Vector3())).normalize();
      if (axis.lengthSq() < 1e-9) return;
      const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);
      const pWorld = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      const bWorld = bone.getWorldQuaternion(new THREE.Quaternion());
      bone.quaternion.copy(pWorld.invert().multiply(q).multiply(bWorld));
    } else {
      const a = this.twistAxis === 'x' ? new THREE.Vector3(1, 0, 0) : this.twistAxis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      bone.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(a, angle)); // about the bone's own axis
    }
    bone.updateMatrixWorld(true);
    this.emitTwist(bone);
  }
  /** Push the grabbed bone's rotate gizmo (screen center + the axle's projected direction and camera-facing tilt) to the UI. */
  private emitTwist(bone: THREE.Bone | undefined) {
    if (!this.onTwist || !bone) return;
    bone.updateWorldMatrix(true, false);
    const world = bone.getWorldPosition(new THREE.Vector3());
    const ndc = world.clone().project(this.camera);
    const vr = this.viewRectCss(); // map to the rendered (letterboxed) rect, so the gizmo sits on the node
    const modal = this.boneModal?.mode === 'rotate' ? this.boneModal : null; // a G/R rotate modal spins about WORLD axes; the scroll-rotate about the bone's LOCAL axes
    const axisId = modal ? modal.axis : this.twistAxis;
    const axle = this.twistAxle(bone, world, axisId, !!modal);
    const tip = world.clone().add(axle.clone().multiplyScalar(0.1)).project(this.camera);
    const dx = (tip.x - ndc.x) * vr.w, dy = -(tip.y - ndc.y) * vr.h; // NDC delta -> screen delta (viewRect scale), y down
    const len = Math.hypot(dx, dy);
    const dir = len > 1e-4 ? { x: dx / len, y: dy / len } : { x: 0, y: 0 };
    const tilt = Math.abs(axle.dot(this.camera.getWorldDirection(new THREE.Vector3()))); // 0 = axle in screen plane (ring edge-on), 1 = axle at camera (ring face-on)
    this.onTwist({ x: vr.x + (ndc.x * 0.5 + 0.5) * vr.w, y: vr.y + (-ndc.y * 0.5 + 0.5) * vr.h, axis: axisId, dir, tilt }); // container-relative, matching the marquee overlay
  }
  /** World-space direction of the rotation axle: view = camera axis; x/y/z = a WORLD axis (rotate modal) or the
   *  bone's LOCAL axis (scroll-rotate). */
  private twistAxle(bone: THREE.Bone, world: THREE.Vector3, axis: 'view' | 'x' | 'y' | 'z' = this.twistAxis, worldAxes = false): THREE.Vector3 {
    if (axis === 'view') return world.clone().sub(this.camera.getWorldPosition(new THREE.Vector3())).normalize();
    const local = CharacterEngine.MODAL_AXIS[axis].clone();
    return worldAxes ? local : local.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion())).normalize();
  }
  isDraggingBone(): boolean { return !!this.drag; }
  /** R while dragging: cycle the scroll-rotate axis (view -> X -> Y -> Z). */
  cycleTwistAxis() {
    if (!this.drag) return;
    const order: ('view' | 'x' | 'y' | 'z')[] = ['view', 'x', 'y', 'z'];
    this.twistAxis = order[(order.indexOf(this.twistAxis) + 1) % order.length];
    this.emitTwist(this.bodyBones.get(this.drag.grab));
  }
  /** Torso/head aim: bend the spine chain so the grabbed joint's tip follows the cursor's screen-space
   *  motion. The rotation is split evenly across every joint from the grab up to the head, so the spine
   *  curves as a smooth arc instead of kinking at one hinge. Axis is perpendicular to the tip (no roll). */
  private updateAim(e: { clientX: number; clientY: number }) {
    const d = this.drag!, bone = this.bodyBones.get(d.grab), chain = (d.chain ?? [d.grab]).map((n) => this.bodyBones.get(n)!).filter(Boolean);
    const dx = e.clientX - (d.lastX ?? e.clientX), dy = e.clientY - (d.lastY ?? e.clientY);
    d.lastX = e.clientX; d.lastY = e.clientY;
    if (bone && chain.length && (dx || dy)) {
      const J = bone.getWorldPosition(new THREE.Vector3());
      const tip = this.aimTip(bone).sub(J); // current tip direction from the grabbed joint
      const camRight = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const camUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      const wantMove = camRight.multiplyScalar(dx).add(camUp.multiplyScalar(-dy)); // where the cursor pushed the tip (world), screen-y is down
      const axis = new THREE.Vector3().crossVectors(tip, wantMove); // perpendicular to the tip -> pure aim, never twist
      if (tip.lengthSq() > 1e-9 && axis.lengthSq() > 1e-12) {
        axis.normalize();
        const q = new THREE.Quaternion().setFromAxisAngle(axis, Math.hypot(dx, dy) * 0.006 / chain.length); // ~0.34 deg/px total, spread across the chain
        for (const b of chain) { // base -> tip, each joint bends an equal share about the same world axis: a circular arc
          const pWorld = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
          b.quaternion.copy(pWorld.invert().multiply(q).multiply(b.getWorldQuaternion(new THREE.Quaternion())));
          b.updateMatrixWorld(true);
        }
      }
    }
    if (d.pins) for (const p of d.pins) this.applyPin(p); // keep the hands (and feet, for the waist) where they were
    this.applyMultiDelta(d); // co-move the other selected nodes by the same world delta
    this.posePropFollow(); // a following prop rides the (now-bent) upper body live (updates the world matrices itself)
    this.syncEditRigsToBody(); // clothing + hair follow the spine/head/neck bend as it moves, not just on release
    this.updateBoneHighlight();
    this.emitTwist(this.bodyBones.get(d.grab)); // gizmo tracks the node as it moves
  }
  private updateDrag(e: { clientX: number; clientY: number }) {
    const d = this.drag; if (!d) return;
    if (d.mode === 'aim') { this.updateAim(e); return; } // screen-space drag, no plane projection
    const C = this.cursorOnPlane(e, d.planePt!); if (!C) return;
    const target = C.add(d.offset!); // the grabbed control point follows the cursor from where it started (no snap)
    if (d.axisLock && d.planePt) { const t = d.axisLock.dot(target.clone().sub(d.planePt)); target.copy(d.planePt).addScaledVector(d.axisLock, t); } // G X/Y/Z: constrain the free target to a world-axis line through the grab point (project BEFORE overwriting)
    // Every primary transform composes onto the CURRENT orientation, so any scroll-twist already on the bone survives.
    if (d.mode === 'move' || d.mode === 'free') { // move: hips drag the upper body (limbs IK-planted). free: a prop node, just itself.
      const bone = this.bodyBones.get(d.grab); if (!bone?.parent) return;
      bone.position.copy(bone.parent.worldToLocal(target.clone())); bone.updateMatrixWorld(true);
      for (const p of d.pins ?? []) this.applyPin(p);
    } else if (d.mode === 'ik') {
      // Carry the grabbed bend direction WITH the limb: rotate it by the same swing that took the limb axis from
      // grab to now (parallel transport). This keeps the elbow/knee on the same side of the limb as the hand/foot
      // moves, instead of the fixed world pole re-projecting and swinging the elbow in toward / out from the body.
      const pole0 = this.poleTargets.get(d.chain![2]) ?? this.characterForward();
      const R = this.bodyBones.get(d.chain![0])!.getWorldPosition(new THREE.Vector3());
      const axis1 = target.clone().sub(R); const pole = pole0.clone();
      if (d.ikAxis0 && axis1.lengthSq() > 1e-9) pole.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(d.ikAxis0, axis1.normalize()));
      this.solveIk(d.chain!, target, pole, d.l1, d.l2);
    } else { // pole: swing the elbow/knee toward the cursor, keeping the hand/foot planted in position AND orientation
      const R = this.bodyBones.get(d.chain![0])!.getWorldPosition(new THREE.Vector3());
      const poleDir = this.computePoleDir(d.chain!, R, d.handTarget!, target); // aim the bend toward the cursor
      this.poleTargets.set(d.chain![2], poleDir);
      this.solveIk(d.chain!, d.handTarget!, poleDir, d.l1, d.l2);
      const end = this.bodyBones.get(d.chain![2]); if (end?.parent && d.endQuat) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(d.endQuat)); end.updateMatrixWorld(true); } // hold the hand/foot orientation
    }
    this.applyMultiDelta(d); // co-move the other selected nodes by the same world delta
    this.posePropFollow(); // keep a following prop glued to the hand live (updates the world matrices itself)
    this.syncEditRigsToBody(); // clothing rides the arm as it moves, not just on release
    this.updateBoneHighlight();
    this.emitTwist(this.bodyBones.get(d.grab)); // gizmo tracks the node as it moves
  }
  /** Where a pose node is drawn (and therefore grabbed) in world space - matches updateBoneHighlight. */
  private nodeWorldPos(h: { bone: string; role: HandleRole }): THREE.Vector3 {
    const bone = this.bodyBones.get(h.bone); if (!bone) return new THREE.Vector3();
    return h.role === 'aim' ? this.aimHandlePos(bone) : bone.getWorldPosition(new THREE.Vector3());
  }
  /** How deep a bone sits in the skeleton (pelvis = 0), so co-moved nodes can be solved root-most first. */
  private boneDepth(name: string): number {
    let d = 0; for (let o = this.bodyBones.get(name)?.parent ?? null; o; o = o.parent) d++;
    return d;
  }
  /** Whether dragging `h` would itself move `bone` (h drives one of its ancestors, or the bone itself).
   *  Such a node can't ride along with a grab on `bone` - honouring both would double-move the grab. */
  private drivesBone(h: Handle, bone: string): boolean {
    const target = this.bodyBones.get(bone); if (!target) return false;
    const driven = new Set(this.affectedForHandle(h));
    for (let o: THREE.Object3D | null = target; o; o = o.parent) if (driven.has(o.name)) return true;
    return false;
  }
  /** Snapshot a co-selected node so it can be re-solved toward (its own grab-time position + a world delta). */
  private buildSecDrag(h: Handle): SecDrag | null {
    const bone = this.bodyBones.get(h.bone); if (!bone) return null;
    const affected = this.affectedForHandle(h), base = { bone: h.bone, role: h.role, affected, l1: 0, l2: 0 };
    if ((h.role === 'ik' || h.role === 'pole') && h.chain?.every((n) => this.bodyBones.has(n))) {
      const [up, mid, end] = h.chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      const pole0 = this.computePoleDir(h.chain, R, E, M);
      if (h.role === 'ik') this.poleTargets.set(h.chain[2], pole0); // lock this limb's bend like a direct grab does
      return { ...base, chain: h.chain, p0: (h.role === 'pole' ? M : E).clone(), l1: R.distanceTo(M), l2: M.distanceTo(E), pole0, axis0: E.clone().sub(R).normalize(),
        handTarget: h.role === 'pole' ? E.clone() : undefined, endQuat: h.role === 'pole' ? end.getWorldQuaternion(new THREE.Quaternion()) : undefined };
    }
    if (h.role === 'aim') return { ...base, p0: this.aimHandlePos(bone), tip0: this.aimTip(bone) };
    return { ...base, p0: bone.getWorldPosition(new THREE.Vector3()) };
  }
  /** Multi-select edit: shift every co-selected node by the same world delta the grabbed node just travelled,
   *  each re-solved through its own control (IK reach, pole swing, aim direction, plain translate). */
  private applyMultiDelta(d: { grab: string; p0?: THREE.Vector3; secs?: SecDrag[] }) {
    if (!d.secs?.length) return;
    const grab = this.activeHandles().find((h) => h.bone === d.grab);
    const dv = grab && d.p0 ? this.nodeWorldPos(grab).sub(d.p0) : null; // measured after the grab's own solve, so the group stays rigid even when an IK limb clamps at full reach
    if (!dv) return;
    for (const s of d.secs) {
      const target = s.p0.clone().add(dv);
      if (s.role === 'ik' && s.chain) {
        const R = this.bodyBones.get(s.chain[0])!.getWorldPosition(new THREE.Vector3());
        const axis1 = target.clone().sub(R), pole = s.pole0!.clone();
        if (s.axis0 && axis1.lengthSq() > 1e-9) pole.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(s.axis0, axis1.normalize())); // carry the bend with the limb, as a direct grab does
        this.solveIk(s.chain, target, pole, s.l1, s.l2);
      } else if (s.role === 'pole' && s.chain) {
        const R = this.bodyBones.get(s.chain[0])!.getWorldPosition(new THREE.Vector3());
        const poleDir = this.computePoleDir(s.chain, R, s.handTarget!, target);
        this.poleTargets.set(s.chain[2], poleDir);
        this.solveIk(s.chain, s.handTarget!, poleDir, s.l1, s.l2);
        const end = this.bodyBones.get(s.chain[2]); if (end?.parent && s.endQuat) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(s.endQuat)); end.updateMatrixWorld(true); } // hold the hand/foot orientation
      } else if (s.role === 'aim') {
        const b = this.bodyBones.get(s.bone); if (b && s.tip0) this.aimBoneChildAt(b, s.tip0.clone().add(dv));
      } else {
        const b = this.bodyBones.get(s.bone); if (b?.parent) { b.position.copy(b.parent.worldToLocal(target)); b.updateMatrixWorld(true); }
      }
    }
  }
  private commitDrag() {
    const d = this.drag; if (!d) return;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true); // once, so followPoseOf reads current world matrices (it no longer updates them itself)
    const pinBones = new Set(d.pins?.flatMap((p) => p.chain) ?? []); // limbs held in place by pins are auto-propagated: hide their keys
    for (const name of d.affected) {
      const bone = this.bodyBones.get(name), base = this.followPoseOf(name) ?? this.boneBase.get(name); if (!bone || !base) continue; // a following prop's offset is measured from its (freshly recomputed) follow pose, not the clean clip base
      const rot = base.quat.clone().invert().multiply(bone.quaternion), pos = bone.position.clone().sub(base.pos);
      this.writeEdit(name, rot, pos, pinBones.has(name)); // driven bone -> visible key; pinned limbs -> hidden layer
    }
    this.drag = null; // clear BEFORE re-posing (deltas are already measured): otherwise posePropFollow skips the just-grabbed prop and it is left at its raw root-relative main-loop pose instead of the hand-follow pose (the "hops on release, fixes on scrub" bug)
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    if (this.dragBefore) { this.pushBoneHistory(this.dragBefore, this.snapshotEdits(d.affected)); this.dragBefore = null; } // one undo entry per grab-drag
  }

  private setBodyTexture(tex: THREE.Texture) {
    const body = this.rigs.bodyRig();
    body?.root.traverse((o) => {
      const sm = o as THREE.SkinnedMesh & { material: THREE.ShaderMaterial };
      if (sm.isSkinnedMesh && sm.material?.uniforms?.map) sm.material.uniforms.map.value = tex;
    });
  }

  private async recompositeBody() {
    if (!this.currentBody) return;
    const layers: { bytes: Uint8Array; tint: number[] | null }[] = [];
    const masks: Uint8Array[] = [];
    // Composite the texture-only garments (socks, longjohns, undies, ...) in PZ BodyLocations order,
    // not toggle order, so overlapping layers stack correctly regardless of what was equipped first.
    const ordered = [...this.equipped.entries()].sort((a, b) => a[1].layer - b[1].layer);
    for (const [name, e] of ordered) {
      if (this.hidden.has(name)) continue; // a hidden garment drops its texture layer AND its skin mask
      for (const b of e.baseTextures) layers.push({ bytes: b, tint: e.tint });
      for (const m of e.maskTextures) masks.push(m);
    }
    const canvas = await composeBody(this.currentBody.skinTexture, layers, masks);
    this.setBodyTexture(sourceToTexture(canvas, false));
    this.refreshDressContext(); // a garment may (un)cover the dress bones -> auto show/hide the skirt mesh
  }

  /** All currently-equipped clothing + held items, for the viewer's equipped panel. */
  equippedList(): { name: string; type: 'clothing' | 'held'; hidden: boolean; hand?: 'right' | 'left' }[] {
    const out: { name: string; type: 'clothing' | 'held'; hidden: boolean; hand?: 'right' | 'left' }[] = [];
    for (const name of this.equipped.keys()) out.push({ name, type: 'clothing', hidden: this.hidden.has(name) });
    for (const name of this.held.keys()) out.push({ name, type: 'held', hidden: this.hidden.has(name), hand: this.heldHand(name)! });
    return out;
  }

  /** Full serialisable state of what's worn/held, for saving a character preset. */
  clothingState(): { name: string; tint: number[] | null; hidden: boolean }[] {
    return [...this.equipped.entries()].map(([name, e]) => ({ name, tint: e.tint, hidden: this.hidden.has(name) }));
  }
  /** The colour tint (rgb 0-1) applied to an equipped garment, or null for none. */
  clothingTint(name: string): number[] | null { return this.equipped.get(name)?.tint ?? null; }
  /** Recolour an equipped garment live: update the shader tint uniform (mesh/static) and, for
   *  texture-composited garments, recomposite the body diffuse. tint=null clears it (white). */
  async setClothingTint(name: string, tint: number[] | null) {
    const e = this.equipped.get(name); if (!e) return;
    e.tint = tint;
    const apply = (obj: THREE.Object3D | undefined) => obj?.traverse((o) => {
      const m = o as THREE.Mesh & { material: THREE.ShaderMaterial };
      if ((o as THREE.Mesh).isMesh && m.material?.uniforms?.tint) m.material.uniforms.tint.value.set(tint ? tint[0] : 1, tint ? tint[1] : 1, tint ? tint[2] : 1);
    });
    apply(this.rigs.get('cloth:' + name)?.root);
    apply(this.statics.get(name));
    if (e.kind === 'composite') await this.recompositeBody();
  }
  heldState(): { name: string; hand: 'right' | 'left'; hidden: boolean; attachments: { slot: string; option: AttachOption }[] }[] {
    return [...this.held.entries()].map(([name, h]) => ({
      name, hand: this.heldHand(name)!, hidden: this.hidden.has(name),
      attachments: [...h.attachSel.entries()].map(([slot, option]) => ({ slot, option })),
    }));
  }
  async clearAllHeld() { for (const name of [...this.held.keys()]) this.unequipHeld(name); }

  /** Temporarily show/hide an equipped item without unequipping it. Meshes/statics/held toggle
   *  their Object3D visibility; a hidden garment is also dropped from the body recomposite so
   *  its skin mask stops showing through. */
  async setItemHidden(name: string, hidden: boolean) {
    if (hidden) this.hidden.add(name); else this.hidden.delete(name);
    const rig = this.rigs.get('cloth:' + name); if (rig) rig.root.visible = !hidden;
    const st = this.statics.get(name); if (st) st.visible = !hidden;
    const h = this.held.get(name); if (h) h.holder.visible = !hidden;
    if (this.equipped.has(name)) await this.recompositeBody();
  }

  async removeEquipped(name: string, type: 'clothing' | 'held') {
    if (type === 'held') this.unequipHeld(name);
    else await this.unequipClothing(name);
  }

  isEquipped(name: string) { return this.equipped.has(name); }
  equippedNames() { return [...this.equipped.keys()]; }

  async toggleClothing(item: { name: string; layer?: number }, tint: number[] | null = null) {
    if (this.equipped.has(item.name)) { await this.unequipClothing(item.name); return false; }
    const r = await resolveClothing(this.ctx, item, this.gender);
    if (r.error) throw new Error(r.error);
    const layer = typeof item.layer === 'number' ? item.layer : -1; // PZ BodyLocations draw order
    const entry: Equip = { kind: r.kind, maskTextures: r.maskTextures || [], baseTextures: r.baseTextures || [], tint, hatCategory: r.hatCategory || null, layer };
    if (r.kind === 'mesh') {
      const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
      const root = await this.loadSkinnedRoot(r.meshGlb, tex, tint, true); // tint -> shader tint uniform
      // Draw overlapping garment meshes in body-location order so the outer one wins coincident
      // surfaces (no arbitrary z-fight); +1 keeps every garment above the base body (renderOrder 0).
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.renderOrder = 1 + Math.max(layer, 0); });
      this.rigs.add('cloth:' + item.name, root);
    } else if (r.kind === 'static') {
      await this.attachStatic(item.name, r, tint);
    }
    this.equipped.set(item.name, entry);
    await this.recompositeBody();
    return true;
  }

  /** Unequip everything (used before applying an imported outfit). */
  async clearAllClothing() {
    for (const name of [...this.equipped.keys()]) await this.unequipClothing(name);
  }

  async unequipClothing(name: string) {
    const e = this.equipped.get(name);
    if (!e) return;
    if (e.kind === 'mesh') this.rigs.removeKind('cloth:' + name);
    else if (e.kind === 'static') this.detachStatic(name);
    this.equipped.delete(name);
    this.hidden.delete(name);
    await this.recompositeBody();
  }

  private async attachStatic(name: string, r: { meshGlb: Uint8Array; texture: Uint8Array | null; attachBone?: string | null; subMesh?: string | null }, tint: number[] | null = null) {
    const body = this.rigs.bodyRig();
    if (!body) return;
    let skeleton: THREE.Skeleton | null = null;
    body.root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh && !skeleton) skeleton = sm.skeleton; });
    if (!skeleton) throw new Error('no body skeleton to attach to');
    // Attach to the item's named bone when it exists. A static item with no attach bone (or an unknown
    // one - common in mods) used to default onto Bip01_Head, dumping mis-configured garments on the head.
    // Fall back to the body root so it renders at its own authored position instead of on the head.
    const bone = r.attachBone ? (skeleton as THREE.Skeleton).bones.find((b) => b.name === r.attachBone) : null;
    const parent: THREE.Object3D = bone || body.root;
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh); // modular model file: keep only the named part
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    if (tint) mat.uniforms.tint.value.set(tint[0], tint[1], tint[2]);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    parent.add(obj);
    this.statics.set(name, obj);
  }

  private detachStatic(name: string) {
    const obj = this.statics.get(name);
    if (obj?.parent) obj.parent.remove(obj);
    this.statics.delete(name);
  }

  // ---- body attachments (item on the player: bat on back, gun in a worn holster, light on webbing) ----

  /** Mount a held item's model at a body location. `transform` is the location's bone + PZ-space
   *  offset/rotate/scale (A_parent); the item's own attachment of the same name (A_self, usually
   *  absent) is composed on top - exactly the game's Bone x A_parent x A_self. One item per slot. */
  async attachToBody(item: BodyAttachItem, slotType: string, attachmentName: string, transform: BodyTransform): Promise<boolean> {
    const body = this.rigs.bodyRig();
    if (!body) return false;
    const bone = body.root.getObjectByName(transform.bone);
    if (!bone) throw new Error(`body attach bone not found: ${transform.bone}`);
    const r = await resolveHeldItem(this.ctx, item); // needs mesh/texture/scale, not just the name
    if (r.error) throw new Error(r.error);
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh); // modular model file: keep only the named part
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    if (r.scale && r.scale !== 1) obj.scale.setScalar(r.scale);
    const selfAtt = (item.allAttachments && item.allAttachments[attachmentName]) || null; // optional per-item fine-tune
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(partMatrix(transform, selfAtt)); // Bone(implicit) x A_parent(body location) x A_self(item)
    holder.add(obj);
    this.detachFromBody(slotType); // one item per slot
    bone.add(holder);
    this.bodyAttached.set(slotType, { obj: holder, itemName: item.name, attachmentName, transform });
    return true;
  }

  detachFromBody(slotType: string) {
    const cur = this.bodyAttached.get(slotType);
    if (cur?.obj.parent) cur.obj.parent.remove(cur.obj);
    this.bodyAttached.delete(slotType);
  }

  /** What is attached in each slot (for the UI + save/restore). */
  bodyAttachState(): { slotType: string; itemName: string; attachmentName: string; transform: BodyTransform }[] {
    return [...this.bodyAttached.entries()].map(([slotType, v]) => ({ slotType, itemName: v.itemName, attachmentName: v.attachmentName, transform: v.transform }));
  }
  clearBodyAttachments() { for (const s of [...this.bodyAttached.keys()]) this.detachFromBody(s); }

  isHeld(name: string) { return this.held.has(name); }

  async toggleHeld(item: { name: string }, hand: 'right' | 'left' = 'right') {
    if (this.held.has(item.name)) { this.unequipHeld(item.name); return false; }
    return await this.attachHeld(item, hand);
  }

  /** Which hand a currently-held item is in, or null if it isn't held. */
  heldHand(name: string): 'right' | 'left' | null {
    const h = this.held.get(name);
    return h ? (h.prop === CharacterEngine.LEFT_PROP ? 'left' : 'right') : null;
  }

  /** Move an already-held item to the other hand, preserving its hidden state + attachments. */
  async setHeldHand(name: string, hand: 'right' | 'left') {
    const h = this.held.get(name);
    if (!h || this.heldHand(name) === hand) return;
    const item = h.item;
    const keep = h.attachSel;
    if (h.holder.parent) h.holder.parent.remove(h.holder);
    this.held.delete(name); // keep this.hidden so attachHeld restores the hidden flag
    await this.attachHeld(item, hand, keep);
  }

  private async attachHeld(item: { name: string }, hand: 'right' | 'left', keepAttach?: Map<string, AttachOption>): Promise<boolean> {
    const body = this.rigs.bodyRig();
    if (!body) return false;
    const prop = hand === 'left' ? CharacterEngine.LEFT_PROP : CharacterEngine.RIGHT_PROP;
    const r = await resolveHeldItem(this.ctx, item);
    if (r.error) throw new Error(r.error);
    // left hand may lack a dedicated prop bone on some rigs; fall back to the right so the item
    // still attaches rather than throwing.
    const bone = body.root.getObjectByName(prop) || body.root.getObjectByName(CharacterEngine.RIGHT_PROP);
    if (!bone) throw new Error(`hand bone not found: ${prop}`);
    // prefer the attachment authored for this bone; fall back to the right-hand grip so a
    // left-held item without its own Prop2 offset still sits in the hand.
    const att = (r.attachments && (r.attachments[prop] || r.attachments[CharacterEngine.RIGHT_PROP])) || null;
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh); // modular model file (e.g. one FBX of weapon parts): keep only the named part
    // flipY=false: the assimp glb UVs are in glTF convention (V origin at top), same as the
    // body/clothing path. flipY=true samples the transparent atlas background on both vanilla
    // (.x) and modded (.fbx) weapons -> black/see-through patches.
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    if (r.scale && r.scale !== 1) obj.scale.setScalar(r.scale);
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    const gripMatrix = partMatrix(null, att);
    holder.add(obj);
    holder.visible = !this.hidden.has(item.name);
    bone.add(holder);
    this.held.set(item.name, { holder, prop, item, gunObj: obj, gripMatrix, parts: new Map(), attachSel: new Map() });
    this.applyHeldGrip(this.held.get(item.name)!);
    // re-mount attachments carried over (e.g. across a hand swap)
    if (keepAttach) for (const [slot, opt] of keepAttach) await this.setHeldAttachment(item.name, slot, opt);
    return true;
  }

  /** Which weapon-part option (if any) is mounted in a held gun's slot, by part name. */
  heldAttachment(name: string, slot: string): string | null {
    return this.held.get(name)?.attachSel.get(slot)?.partName ?? null;
  }

  /** Mount (or, with option=null, clear) a weapon part in the given slot of a held gun. */
  async setHeldAttachment(name: string, slot: string, option: AttachOption | null) {
    const h = this.held.get(name);
    if (!h) return;
    const prev = h.parts.get(slot);
    if (prev) { if (prev.parent) prev.parent.remove(prev); h.parts.delete(slot); h.attachSel.delete(slot); }
    if (!option) return;
    const r = await resolveAttachmentPart(this.ctx, option);
    if (r.error) throw new Error(r.error);
    if (!this.held.has(name)) return; // item was removed mid-load
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh); // modular model file: keep only the named part
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    const partHolder = new THREE.Object3D();
    partHolder.matrixAutoUpdate = false;
    partHolder.matrix.copy(partMatrix(r.parentAttachment, r.selfAttachment));
    partHolder.add(obj);
    h.gunObj.add(partHolder);          // child of the gun mesh, so it inherits the hold + animation
    h.parts.set(slot, partHolder);
    h.attachSel.set(slot, option);
  }

  unequipHeld(name: string) {
    const h = this.held.get(name);
    if (h?.holder.parent) h.holder.parent.remove(h.holder);
    this.held.delete(name);
    this.hidden.delete(name);
  }

  /** kind = 'hair' | 'beard'. style=null or {name:'None'} removes the part. */
  async applyPart(kind: 'hair' | 'beard', style: { name: string; model?: string; texture?: string } | null, color: number[] | null) {
    this.rigs.removeKind(kind);
    if (!style || style.name === 'None') return;
    const r = await resolveHairStyle(this.ctx, style);
    if (!r.hasMesh) return;
    const tex = await bytesToTexture(r.texture, false);
    const root = await this.loadSkinnedRoot(r.meshGlb, tex, color, true);
    this.rigs.add(kind, root);
  }

  /** Recolour an already-loaded hair/beard rig by updating its tint uniform only - no
   *  mesh/texture reload, so colour-picker dragging stays smooth. Returns false if the
   *  part isn't currently loaded (caller should fall back to applyPart). */
  setPartTint(kind: 'hair' | 'beard', color: number[]) {
    const rig = this.rigs.get(kind);
    if (!rig) return false;
    rig.root.traverse((o) => {
      const m = o as THREE.Mesh & { material: THREE.ShaderMaterial };
      if (m.isMesh && m.material?.uniforms?.tint) m.material.uniforms.tint.value.set(color[0], color[1], color[2]);
    });
    return true;
  }
}
