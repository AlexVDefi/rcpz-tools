// Imperative character engine: renderer + scene + rigs, plus dress/arm/animate. Faithful
// browser port of src/characterApp/character.js's equip logic, driven by the async
// resolve* fns (which return glb/png BYTES) and the Canvas body compositor. The React
// viewer creates one of these and calls its methods; all Three.js lives here.
import { resolveBody, resolveSkinTexture, resolveClip, resolveClipSource, resolveClothing, resolveHeldItem, resolveHairStyle, resolveAttachmentPart } from '@shared/character-core.js';
import { THREE, makeSkinnedMaterial, makeMaterial, CHAR_LIGHTING, partMatrix, makeOrbit } from './three-core';
import { assembleVehicle, type VehicleAsset } from './vehicle-model';
import { glbToGltf, isolateSubMesh, bytesToTexture, sourceToTexture } from './loaders';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { normaliseClip, retargetAttachments, boneRestMap, normalizeClothingRig, captureSkeletonBind, type SkeletonBind } from './anim';
import { applyDelta, applyTranslationDelta, applyRotTimeline, applyPosTimeline, renameSet, appDeltaToX, appPosToX, clipTickSpan, clipFrameTicks, scaleSetTicks, trimSetEnd, holdSetFrom, holdBonesFrom, ticksPerSecond, type Quat, type Vec3 as XVec3 } from '../anim-edit/xedit';
import { CONVERTIBLE_CLIP_FORMATS, isEditableClipFormat, appQuatToX, appVecToX, xTemplateHeader, xTemplateNodes, writeXClip, type XNodeKeys, type XTemplateNode } from '../anim-edit/xwrite';
import { composeBody } from './canvas-image-ops';
import { RigSet } from './rigset';
import { shapeRigs, footBindFor } from './body-shape';
import { LensBlur } from './lens-blur';
import { orbitToAngles, anglesToOrbit, aimFrom, fovForLens, lensForFov, fovHorizontal, dollyFor, lensDisk, pixelJitter, blurRadiusPx, samplesForBlur, cleanShot, STOCK_FOV, LENS_MIN, LENS_MAX, FSTOP_MIN, FSTOP_MAX, type CameraShot, type CameraInfo, type Vec3 as ShotVec3 } from './camera-shot';
import { pack as packBody, unpack as unpackBody, isDefault as isDefaultBody, type BodyRig } from '../body/plz-body';
import type { Worklist, WorklistItem, WorklistStatus } from '../anim-worklist';
import type { KeyCurve, Interp, EaseDir, HandleType, FKey } from '../anim-edit/fcurve';
import { analyse, END_LABELS, type Analysis, type AnalyseOpts, type EndId, type FrameKind, type FulcrumOverride, type PhysFrame } from '../physics/analysis';
import { massOf, segmentCom, segmentsOf, unitOf, type Pose, type SegmentId } from '../physics/body-model';
import { supportFix, type P2 } from '../physics/balance';
import { touchup, type Touchup } from '../physics/touchup';
import { simulatePair, type PairSimResult, type SimGrip } from '../physics/pair-sim';
import { qConj as qConjP, qMul as qMulP, qRotate as qRotateP, type Q4 } from '../physics/vec';
import type { AutoPoseModel } from '../autopose/mlp';
import { canonOf, predictMasked, type Canon, type P3 } from '../autopose/apply';
import type { V3 as PhysV3 } from '../physics/vec';
import { PhysicsOverlay } from './physics-overlay';
import { toneHex } from '../ui/palette';
import { sampleBone, samplePos, sampleCam, boneCurves, sceneCurves, camCurves, copyCurve, curvesEqual, scaleHandleTime, legacySceneCurve, setChannelValue, moveHandle, setHandleType, setInterp, setEasing, BONE_CHANNELS, SCENE_CHANNELS, CAM_CHANNELS, type Chan, type CamVals } from '../anim-edit/keycurves';

import { changeAt, cloneCarry, envelope, isStill, mergeCarry, readCarry, restack, sameCarry, sample, sampleHold, thinHold, type CarryFrame, type CarryOp, type CarrySample } from './carry';

export interface Ctx { resolver: unknown; converter: unknown; }
/** The active survivor's support intervals on its clip's tick timeline. */
export type PhysicsSummary = { mass: number; intervals: { kind: FrameKind; from: number; to: number; accErr: number; lDrift: number }[] };
/** An AutoPose drag: every joint where it was at the grab, the frame the nets work in, and each limb's bone lengths. */
type AutoDrag = { start: Record<string, P3>; canon: Canon; end: string; lens: Map<string, [number, number]>; endQ: Map<string, THREE.Quaternion>; pins: Set<string>; rest: Map<string, { p: THREE.Vector3; q: THREE.Quaternion }>; base: Record<string, P3>; bip0: THREE.Vector3; pel0: THREE.Quaternion; pole0: THREE.Vector3 | null; axis0: THREE.Vector3 | null; goals?: Record<string, THREE.Vector3>; head0: THREE.Quaternion | null; fwd: THREE.Vector3; twist0: Map<string, number>; fix0?: THREE.Vector3; ease?: number; rootQ0: THREE.Quaternion | null };
/** hold: how hard the root keeps its keyed place; muscle: how hard the joints keep their keyed bend; mass null = from the body type. */
export type PairActorPhys = { hold: number; muscle: number; mass: number | null };
/** moved: the furthest any body part ends up from its keys, in metres, holder then held. */
export type PairPhysicsInfo = { holder: PairActorPhys & { mass: number }; held: PairActorPhys & { mass: number }; friction: number; ran: boolean; stale: boolean; moved: [number, number] | null; contacts: number };
/** What the Physics section of the pose editor shows. Frames are clip frame numbers, metres and degrees. */
export type PhysicsPanel = {
  mass: number; massTyped: boolean; blend: number; spin: boolean; preview: boolean;
  supports: { id: EndId; label: string; on: boolean; forced: boolean }[];
  flights: { from: number; to: number; at: number; skip: boolean; move: number; turn: number; apex: number; before: number; after: number }[];
};
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const normDeg = (d: number) => { const r = (((d + 180) % 360) + 360) % 360 - 180; return r === -180 ? 180 : r; };
const ROOT_MOTION_COLOR = () => toneHex('ok');
/** The root motion node: a flat disc in a ring with an arrow on +Z, so it reads as "where the body travels", not a joint. */
function rootMotionGeometry(): THREE.BufferGeometry {
  const tip = new THREE.Shape(); tip.moveTo(-0.026, 0.068); tip.lineTo(0.026, 0.068); tip.lineTo(0, 0.108); tip.closePath();
  const g = mergeGeometries([new THREE.CircleGeometry(0.03, 24), new THREE.RingGeometry(0.048, 0.06, 36), new THREE.ShapeGeometry(tip)])!;
  return g.rotateX(Math.PI / 2);
}
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const X_TEMPLATE_REL = 'media/anims_x/Bob/Bob_Idle.x';
type XConversion = { text: string; glb: Uint8Array; oldRig: boolean };
const OLD_RIG_TAG = ' (old rig fbx, no hip motion: use the glb)';
function restTreeOf(src: THREE.Object3D): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = src.name; o.position.copy(src.position); o.quaternion.copy(src.quaternion); o.scale.copy(src.scale);
  for (const c of src.children) o.add(restTreeOf(c));
  return o;
}
type Clip = { id: string; name: string; format: string; rel: string };
type BoneKey = { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean; pole?: boolean; knee?: number } & KeyCurve; // pole: a visible knee/elbow edit, which leaves the hand/foot lock on; knee: its swing (rad) off the clip's own bend // one app-space delta keyframe; auto = an auto-propagated pin key (applied to the pose but hidden from the dopesheet)
type LimbTrack = { chain: string[]; ticks: number[]; ease: (Interp | undefined)[]; smooth: boolean[]; d: THREE.Vector3[]; q: THREE.Quaternion[]; p: THREE.Vector3[] }; // a keyed limb's hand/foot offset off the clip at each of its key frames
type EditSnap = { keys: BoneKey[] | null; pending: { rot: THREE.Quaternion; pos: THREE.Vector3 } | null }; // undo snapshot of a bone's edit state
type HandleRole = 'ik' | 'pole' | 'aim' | 'move' | 'free';
type Handle = { bone: string; role: HandleRole; chain?: string[] };
// A co-selected pose node riding along with the grabbed one: everything needed to re-solve it toward
// (its grab-time position + the grab's world delta), so a multi-selection moves as one rigid group.
type SecDrag = { bone: string; role: HandleRole; chain?: string[]; affected: string[]; p0: THREE.Vector3; l1: number; l2: number; pole0?: THREE.Vector3; axis0?: THREE.Vector3; handTarget?: THREE.Vector3; endQuat?: THREE.Quaternion; tip0?: THREE.Vector3 };
type SerCurve = { i?: Interp; ea?: EaseDir; h?: KeyCurve['h'] };
type SerDense = number[][]; // a baked bone, one [tick, w, x, y, z, px, py, pz] per frame
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
type SerKey = { tick: number; rot: [number, number, number, number]; pos: [number, number, number]; c?: SerCurve; a?: 1; p?: 1; n?: number }; // a: a hidden pin key, p: a knee/elbow edit, n: its swing // JSON-serialisable keyframe; no c = saved before easing, so linear
// A hand gripping the item held in the other hand. pos/rot = the hand bone in the held prop bone's frame; w = influence.
// Keyed under a PROP bone it is that prop's follow lane (w = how much it rides its hand). A let-go key holds the clip-motion carry in
// pos/rot and the survivor-relative release spot in wp/wq (fz: freeze there); a seated pick-up (st) holds its spot on the hand in pos/rot.
type GripKey = { tick: number; w: number; pos: THREE.Vector3; rot: THREE.Quaternion; fz?: true; st?: true; wp?: THREE.Vector3; wq?: THREE.Quaternion };
export type GripFollow = { x: boolean; y: boolean; z: boolean; rot: boolean }; // x/y/z in the survivor's own frame: side, up/down, forward/back
type GripTrack = { follow: GripFollow; keys: GripKey[]; target?: string; hold?: number; base?: GripKey[] }; // target: a contact's bone on the paired partner; hold: stamp of the keys a shared hold wrote; base: those keys, so hand fixes can be told apart
export type SerGrip = { hand: string; f: [number, number, number, number]; tg?: string; hs?: number; b?: 1 | { t: number; w: number; p: [number, number, number]; q: [number, number, number, number] }[]; keys: { t: number; w: number; p: [number, number, number]; q: [number, number, number, number]; fz?: 1; st?: 1; wp?: [number, number, number]; wq?: [number, number, number, number] }[] };
export type SeqEdit = { lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; boneFreeze?: Record<string, number>; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]>; baked?: Record<string, SerKey[]> };
export type SeqItem = { clip: Clip; edit?: SeqEdit | null; label: string; loops: number; blend: number }; // blend: seconds this clip fades in over, from the last one's final pose
export type SeqSegment = { label: string; start: number; dur: number; blend: number };
/** One sequence entry as a survivor keeps it: which clip (or saved pose), how many times, and the fade into it. */
export type SeqEntry = { key: string; rel: string; id: string; name: string; format: string; savedName?: string; loops: number; blend: number };
export type LaneClip = { start: number; len: number; loop: boolean; speed: number; name: string; segments: SeqSegment[] | null; seqCount: number; seqBuilt: boolean };
export type Marker = { tick: number; name: string };
type ProjEntry = { clip: Clip; keys: Map<string, BoneKey[]>; lengthScale: number; clipEnd: number | null; freezeAt?: number | null; boneFreeze?: Map<string, number>; editedAt: number; baked?: Map<string, BoneKey[]>; grips?: Map<string, GripTrack>; carry?: CarryOp[]; steady?: Record<string, boolean>; markers?: Marker[] }; // one clip's stored edits; baked: its IK limbs keyed every frame, read only by export
// The cross-clip transfer clipboard. `nodes` is what the user picked (handles, with the bones each one
// drives) so the UI can talk in "R hand" rather than three Bip01 names; `keys` carries the data.
type NodeXfer = {
  clip: string; tick: number; span: [number, number];
  nodes: { bone: string; label: string; bones: string[]; animated: boolean }[];
  keys: Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3; keys: BoneKey[] }>;
};
/** What `carryTo` carries: each picked handle's change, read off one clip. */
export type CarrySource = {
  clip: string; key: string; tick: number; time: 'hold' | 'timeline';
  picks: { id: string; label: string }[];
  joints: CarryOp[]; props: CarryOp[]; pins: string[];
  limbs: Map<string, Partial<Record<CarryFrame, CarrySample[]>>>;
  left: { spot: CarrySample[]; shift: CarrySample[] } | null;
};
/** left: what the left hand keeps (its spot on the gun, its change on the gun, or its change on the body); right: the axes the right hand's move is measured along. */
export type CarryOptions = { left: 'spot' | 'shift' | 'body'; right: 'body' | 'gun'; release: boolean; easeIn: number; easeOut: number };
export type CarryRow = { rel: string; name: string; off: number; skipped?: string; leftFree?: boolean; kept?: boolean; fixed?: boolean; released?: boolean };
export type AnimProject = { version: 1; clips: { rel: string; name: string; format: string; id?: string; lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; boneFreeze?: Record<string, number>; editedAt?: number; bones: Record<string, SerKey[]>; baked?: Record<string, SerKey[] | SerDense>; grips?: SerGrip[]; carry?: CarryOp[]; steady?: Record<string, boolean>; markers?: Marker[] }[]; setDeltas: { match: string; bones: Record<string, SerKey[]> }[]; worklist?: Worklist | null };

interface Equip { kind: string; maskTextures: Uint8Array[]; baseTextures: Uint8Array[]; tint: number[] | null; hatCategory: string | null; headMasked: boolean; layer: number; variant: ClothVariant; }
/** Which texture an ItemVisual picked: textureChoice for meshes, baseTexture for composites. */
export type ClothVariant = { textureChoice?: number | null; baseTexture?: number | null };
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
//  - 'held': follows a survivor's held item by name, so it rides the weapon through a re-grip or hand swap.
// (grounded/floor = no attachment at all -> attach:null.) offset = targetWorld^-1 * propWorld at attach time.
// `charScale` is the character size the offset was baked at: a bone offset is expressed in the scaled
// rig's frame, so a later resize must not drag the prop's own size along with the body.
type PropAttach = { kind: 'bone' | 'prop' | 'held'; boneName?: string; itemName?: string; actorId?: string; targetObj?: THREE.Object3D | null; offset: THREE.Matrix4; charScale: number };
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
  attach: null | { kind: 'bone'; boneName: string; actorId?: string; offset: number[] } | { kind: 'prop'; targetId: string; offset: number[] } | { kind: 'held'; itemName: string; actorId?: string; offset: number[] };
  attachments: { slot: string; partName: string }[];
  vehicle?: { skin: number; paint: number[]; unit?: number };
};
export type VehicleInfo = { key: string; skin: number; paint: number[] };
// One resolved weapon-part to re-mount on load (React resolves the option from the item's slots by part name).
export type SavedPropAttachment = { slot: string; option: AttachOption };
// A serialized placed tile: cell + tile name + which slot. The texture is re-resolved from the name on load.
export type TileSave = { gx: number; gy: number; name: string; slot: 'floor' | 'rug' | 'wall' | 'furniture' };
// Everything React must hand the engine to rebuild one saved prop.
export type SavedPropInput = { glb: Uint8Array; texture: Uint8Array | null; subMesh: string | null; baseScale: number; save: PropSave; attachments: SavedPropAttachment[]; wornBone?: string | null };
// Full reversible state of a prop's placement (transform + attachment), for one undo entry per move/attach.
type PropState = { kind: 'prop'; xform: Xform; attach: PropAttach | null };
// An actor's reversible placement. charScale is here rather than on the root, because the root must
// never carry scale (stick-to-floor and the closed-form re-ground both read local Y off it).
type ActorState = { kind: 'actor'; pos: THREE.Vector3; facing: number; charScale: number; stick: boolean; autoFace: boolean; follow: FollowCfg | null; pair?: PairOffset };
type ObjState = PropState | ActorState;
/** An animal actor: which catalog model it is (module.name) and the Body texture it wears. */
export type AnimalSpec = { key: string; label: string; texture: string | null };
/** The engine-owned half of one survivor in a saved scene: where it stands and how it moves. */
export type ActorPlacement = {
  id: string; name: string;
  animal?: AnimalSpec | null;
  pos: [number, number, number]; facing: number;
  hidden: boolean; locked: boolean; stick: boolean; autoFace: boolean;
  follow: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null;
  startOffset: number; clipSpeed: number; clipLoop: boolean;
  clip: { id: string; name: string; format: string; rel: string } | null;
  sequence?: SeqEntry[];
  posKeys: { f: number; p: [number, number, number]; e?: 'linear' | 'smooth'; c?: SerCurve }[];
  anim: AnimProject;
};
export type ActorInfo = {
  id: string; name: string; animal: AnimalSpec | null; gender: 'male' | 'female'; scale: number; heldWorldSize: boolean;
  pos: [number, number, number]; driven: boolean; facing: number;
  hidden: boolean; locked: boolean; stick: boolean; autoFace: boolean;
  follow: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null;
  clip: { name: string | null; start: number; speed: number; loop: boolean };
  keys: number;
};
// Models and props are one selection: marquee, group drag and the G/R/S modals all span both.
export type SceneObject = { kind: 'actor'; actor: Actor } | { kind: 'prop'; prop: PlacedProp };
// What the cursor is over while placing/dragging a prop: the character body, another prop, or the ground.
type SurfacePick = { point: THREE.Vector3; onBody: boolean; actor: Actor | null; propRoot: THREE.Object3D | null; heldName?: string | null; normal: THREE.Vector3 | null; mesh?: THREE.SkinnedMesh | null; face?: { a: number; b: number; c: number } | null };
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
export type CameraView = 'frame' | 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom' | 'opposite' | 'orbitLeft' | 'orbitRight' | 'orbitUp' | 'orbitDown';

// A rigid transform snapshot (clones), used to undo/redo prop moves + gizmo edits.
type Xform = { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 };
type Vec3T = [number, number, number];
export type PropXfValues = { pos: Vec3T; rot: Vec3T; scale: Vec3T };
// One entry on the shared undo timeline: either a tile-cell transaction (before/after cell snapshots) or a
// prop command (do/undo closures over live Object3Ds). undo()/redo() dispatch on `kind`.
type HistoryEntry =
  | { kind: 'cells'; before: Map<string, Cell | null>; after: Map<string, Cell | null> }
  | { kind: 'props'; undo: () => void; redo: () => void; scope?: string }; // scope: the survivor + clip an animation edit belongs to

// One survivor in the scene: its rigs plus every piece of state that used to be a single global on
// CharacterEngine. `root` carries world position + facing; it must NEVER carry scale or an X/Z
// rotation, because stick-to-floor and the closed-form re-ground both read local Y off it.
export type FollowCfg = { targetId: string; boneName: string | null; offset: THREE.Vector3; lagFrames: number };
/** The held survivor's placement in the holder's frame: right/fwd in tiles, yaw in degrees toward the holder's right. */
export type PairOffset = { right: number; fwd: number; yaw: number };
export type PairCfg = PairOffset & { holder: string; held: string };
/** The same placement as the game's grapple offset: forward along the turned facing, PLZ side along the holder's right. */
export type GrappleOffset = { forward: number; side: number; yaw: number; exact: boolean };
export type PairInfo = PairCfg & {
  holderName: string; heldName: string; game: GrappleOffset;
  holderClip: string | null; heldClip: string | null;
  stretch: number | null; // how much the game stretches the held clip to the holder's length (1 = none)
};
export type PosKey = { f: number; pos: THREE.Vector3; cam?: CamVals } & KeyCurve;
type CamKey = PosKey & { cam: CamVals };
export type LaneKind = 'actor' | 'prop' | 'camera';
export type SceneKeyRef = { kind: LaneKind; id: string; frame: number };
export type SerCamKey = { f: number; p: [number, number, number]; v: [number, number, number, number, number]; c?: SerCurve };
export type KeyOwnerRef = { owner: string; t: number };
export type GraphChannel = { id: string; owner: string; kind: 'bone' | LaneKind; label: string; chan: Chan; unit: 'tick' | 'frame'; keys: FKey[]; hidden: boolean[] };
export type GraphEdit = { owner: string; t0: number; chan: Chan; part: 'key' | 'l' | 'r'; t: number; v: number };

export type PartStyle = { name: string; model?: string; texture?: string; alternates?: Record<string, string> };
type PartPick = { style: PartStyle; color: number[] | null };

export class Actor {
  readonly id: string;
  name: string;
  animal: AnimalSpec | null = null;       // an animal carries no clothing, hair, body shape or pose edits
  hairBase: PartPick | null = null;       // the chosen hair/beard; what is drawn depends on the hat worn
  beardBase: PartPick | null = null;
  partKey: Record<string, string> = {};
  partSeq: Record<string, number> = {};
  bodySeq = 0;
  label: THREE.Sprite | null = null;      // the name shown above the head when name labels are on                            // the newest body load for this survivor; an older one that finishes later is dropped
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
  bodyShape: BodyRig | null = null;
  currentBody: { skinTexture: Uint8Array } | null = null;
  textureSource: unknown = null;
  uvVerdictVal: { score: number; compatible: boolean } | null = null;
  equipped = new Map<string, Equip>();
  statics = new Map<string, THREE.Object3D>();
  held = new Map<string, HeldEntry>();
  bodyAttached = new Map<string, { obj: THREE.Object3D; itemName: string; attachmentName: string; transform: BodyTransform }>();
  hidden = new Set<string>();
  itemTint = new Map<string, number[]>();

  bodyMeshes: THREE.SkinnedMesh[] = [];
  bodyBones = new Map<string, THREE.Bone>();
  bodyRest = new Map<string, THREE.Quaternion>();
  bodySkel: SkeletonBind | null = null;
  bodyRestTree: THREE.Object3D | null = null; // node-only copy of the body in bind pose, for converting fbx/glb clips to .x
  bodyBounds: { minY: number; maxY: number; cx: number; cz: number } | null = null;
  dressMeshes: THREE.SkinnedMesh[] = [];
  showDressUser = false;
  dressWorn = false;

  boneKeys = new Map<string, BoneKey[]>();
  grips = new Map<string, GripTrack>();     // hand bone -> its grip on the other hand's item (per clip, like boneKeys)
  carry: CarryOp[] = [];                     // changes carried onto this clip, under its keys (per clip, like boneKeys)
  steady = new Map<string, boolean>();       // prop -> held still in its hand (true) or moved by the clip (false), when set on this clip
  bindRel = new Map<string, THREE.Matrix4>(); // prop relative to its hand in the bind pose
  carryClean = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>(); // the clip's own pose, while a carried layer is on it
  boneBase = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
  liveEdits = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
  poleTargets = new Map<string, THREE.Vector3>();
  selectedBones: string[] = [];
  propRest = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
  propClipRel = new Map<string, THREE.Matrix4>();
  project = new Map<string, ProjEntry>();
  editClipKey: string | null = null;
  currentClip: Clip | null = null;
  editText: string | null = null;
  editClipName: string | null = null;
  lengthScale = 1;
  clipEnd: number | null = null;
  freezeAt: number | null = null; // the base clip holds its pose from this tick on
  markers: Marker[] = [];
  boneFreeze = new Map<string, number>(); // bone -> the tick its own clip motion holds from (per clip, like boneKeys)
  freezePoses = new Map<number, Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>>();
  freezePoseSig = '';
  freezePoseClip: object | null = null;
  holdTick: number | null = null;
  loadingClip = false;
  framesCache: number[] | null = null;
  gameFramed = false; // the loaded clip plays as an .x, so it sits at the game's own root height
  xInfo: { text: string; setName: string | null; tps: number; span: [number, number]; frames: number[] } | null = null; // a converted clip's .x is ~1 MB: parse it once, not per frame
  seqLayout: SeqSegment[] | null = null; // set while a stitched sequence is the loaded clip
  sequence: SeqEntry[] = [];               // the clips this survivor plays in a row, kept even while another clip plays
  seqSig: string | null = null;            // the entries seqLayout was built from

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
  private get grips() { return this.active.grips; } private set grips(v) { this.active.grips = v; }
  private get project() { return this.active.project; } private set project(v) { this.active.project = v; }
  private get lengthScale() { return this.active.lengthScale; } private set lengthScale(v) { this.active.lengthScale = v; }
  private get clipEnd() { return this.active.clipEnd; } private set clipEnd(v) { this.active.clipEnd = v; }
  private get freezeAt() { return this.active.freezeAt; } private set freezeAt(v) { this.active.freezeAt = v; }
  private get markers() { return this.active.markers; } private set markers(v) { this.active.markers = v; }
  private get boneFreeze() { return this.active.boneFreeze; } private set boneFreeze(v) { this.active.boneFreeze = v; }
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
  private get itemTint() { return this.active.itemTint; }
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
  orthoCam: IsoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100); // numpad axis views, until the view is turned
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
  private loopFn: (() => void) | null = null;
  private asleep = false;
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
  private lensMm: number | null = null;
  private fstop: number | null = null;
  private focusDist: number | null = null;
  private focusActorId: string | null = null;
  private lensBlur: LensBlur | null = null;
  private blurSig = NaN;
  private blurWant = 0;
  private blurOff = 0;                              // counted: plain renders that must not be blurred or averaged
  private exportQuality: 'still' | 'frames' | 'realtime' = 'frames';
  private shotSig = '';
  private sigF = new Float32Array(1);
  private sigI = new Int32Array(this.sigF.buffer);
  onShot?: (info: CameraInfo) => void;
  private paused = false; // while an export drives the frames itself
  private t = 0;                                   // master scene playhead, seconds
  private fps = 30;                                // scene timeline frames per second
  private sceneFramesOverride: number | null = null; // explicit scene length in frames (null = auto)
  private camKeys: CamKey[] = [];
  private camAt = NaN;                             // the playhead the camera keys were last applied at; the user orbits freely until it moves
  private editActor: Actor | null = null;          // the actor the pose overlay belongs to
  private followOrder: Actor[] | null = null;      // cached topological order, invalidated on a follow edit
  private brokenFollows = new Set<string>();       // actors whose follow edge was dropped (a cycle)
  private pair: PairCfg | null = null;              // a grapple pair: the held survivor is placed and timed by the holder, as in game
  private contactDefer = false;                     // set while poseAllActors poses everyone, so contacts read partners posed on this frame
  private partnerOverlay: THREE.Group | null = null; // the pair partner's pose nodes, drawn faint so one click switches to it
  private partnerOverlayOf: Actor | null = null;
  private partnerHover: string | null = null;
  private rightSide = new WeakMap<THREE.Object3D, number>(); // per body rig: which local X sign its right shoulder sits on
  private static readonly TILES_PER_UNIT = 1.5;     // the game's model-to-world scale, as PLZGrappleIK and PLZGrappleEdit use it
  private pathLines = new Map<string, THREE.Line>(); // viewport preview of each actor's key path
  private physicsOn = false;
  private physics: { actor: Actor; sig: string; ticks: number[]; frames: PhysFrame[]; res: Analysis; fix: Touchup | null; overlay: PhysicsOverlay } | null = null;
  private physFix = { blend: 3, spin: true, preview: true };
  private physMass = new Map<string, number>(); // actor id -> kg the user typed over the body-type estimate
  private physClip = new Map<string, { overrides: FulcrumOverride[]; skip: number[] }>(); // per survivor and clip, this session only
  private pairPhysCfg: { holder: PairActorPhys; held: PairActorPhys; friction: number } = { holder: { hold: 0.9, muscle: 0.8, mass: null }, held: { hold: 0.1, muscle: 0.8, mass: null }, friction: 0.8 };
  private pairPhys: { sig: string; actors: [Actor, Actor]; ticks: [number[], number[]]; times: number[]; poses: [Pose[], Pose[]]; grips: SimGrip[]; sim: PairSimResult; ghost: THREE.LineSegments } | null = null;
  private physicsTried = '';
  private physicsDue = 0;
  private editGen = 0;
  onPhysics?: (s: PhysicsSummary | null) => void;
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
  private drag: { mode: 'ik' | 'pole' | 'aim' | 'move' | 'free' | 'grip'; grip?: string; grab: string; affected: string[]; chain?: string[]; l1: number; l2: number; twistDir?: number; handTarget?: THREE.Vector3; endQuat?: THREE.Quaternion; planePt?: THREE.Vector3; offset?: THREE.Vector3; pins?: { chain: string[]; target: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number; footQuat: THREE.Quaternion; root?: THREE.Vector3 }[]; headHold?: THREE.Quaternion; lastX?: number; lastY?: number; axisLock?: THREE.Vector3; ikAxis0?: THREE.Vector3; downX?: number; downY?: number; moved?: boolean; p0?: THREE.Vector3; secs?: SecDrag[]; anchor?: THREE.Vector3; twist?: string; twisted?: boolean; auto?: AutoDrag } | null = null; // moved: the grab actually dragged (only then commit a keyframe); axisLock: constrain the target to a world axis (G X/Y/Z); p0/secs: the grab's node position at down + the co-selected nodes that move with it; anchor: the driver's own grab point when a co-selected ancestor took the drag; twist: the node actually clicked (scroll-rotate + gizmo)
  private twistAxis: 'view' | 'x' | 'y' | 'z' = 'view'; // scroll-to-rotate axis while a bone is grabbed (R cycles it)
  onTwist?: (info: { x: number; y: number; axis: 'view' | 'x' | 'y' | 'z'; dir: { x: number; y: number }; tilt: number } | null) => void; // grabbed-bone rotate gizmo: screen center + projected axle dir + how edge-on the ring is
  private dragBefore: Map<string, EditSnap> | null = null; // affected bones' edits at grab, for undo
  private dragMove: { x: number; y: number } | null = null; // latest pointer during a bone drag/modal; processed ONCE per rendered frame (coalesced) so high-Hz mice don't flood the heavy pose path
  private vanillaUvSig = new Map<'male' | 'female', Set<number>>(); // cached vanilla UV-occupancy signature per gender
  // body-attached items (bat on back, gun in holster, ...), keyed by slot type; one item per slot.
  private static readonly SCALE_MIN = 0.1;
  private static readonly SCALE_MAX = 2;
  private static readonly RIGHT_PROP = 'Bip01_Prop1';
  private static readonly LEFT_PROP = 'Bip01_Prop2';
  // Gunworks hangs a right-hand reload prop on the palm through its own socket: Bip01_Prop1 is the gun's.
  private static readonly PALM_BONE = 'Bip01_R_Hand';
  private static readonly PALM_ATTACH = 'GunworksReloadHand';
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
    this.orbit.onInteract = () => { this.autoFrame = false; if (this.camMode === 'iso') this.setCamMode('orbit'); else this.setOrthoView(false); };
    this.orbit.onAdjust = () => { this.autoFrame = false; }; // any pan/zoom/touch also ends auto-framing
    this.orbit.suspendTouch = (n) => this.propMode && !this.camLock && n >= 2 && this.selection.length > 0; // two fingers transform the selected prop(s), not the camera
    this.initTileInput(canvas);
    this.fit();
    const loop = () => {
      if (this.disposed || this.asleep) return;
      this.raf = requestAnimationFrame(loop);
      if (this.paused || this.liveHolds > 0) return; // an export is driving the frames, or a batch load is adding survivors
      const dt = this.clock.getDelta();
      if (this.turntable) this.spin = (this.spin + dt * 0.6) % (Math.PI * 2);
      if (this.playing) { this.advanceMaster(dt); this.poseAllActors(); }
      this.updateSceneTransforms();
      this.updateCameraKeys();
      this.onSceneFrame?.(this.t * this.fps, this.sceneFrameCount());
      if (this.dragMove && !this.paused) { const mv = this.dragMove; this.dragMove = null; if (this.boneModal) this.updateBoneModal(mv.x, mv.y); else if (this.drag) this.updateDrag({ clientX: mv.x, clientY: mv.y }); } // coalesced bone drag/modal: one heavy pose update per rendered frame, not per pointer event
      if (this.rigs.clip) this.onFrame?.(this.rigs.time(), this.rigs.duration());
      if (this.billboards.length) this.updateBillboards();
      this.updateStickyProps(); // sticky props follow their bone/prop target after the pose is updated
      if (this.outline.length) this.updateOutline(); // keep the selection rim glued to the (posed) prop
      if (this.editMode) this.updateBoneHighlight(); // keep the hover/selected markers glued to the (posed) bones
      if (this.physicsOn) this.tickPhysics();
      if (this.pairPhys) this.tickPairGhost();
      this.drawFrame();
      if (this.onShot) this.emitShot();
    };
    this.loopFn = loop;
    loop();
  }

  /** Stops the render loop outright while the editor is hidden, and resumes it without a time jump. */
  setPaused(on: boolean) {
    if (on === this.asleep || this.disposed) return;
    this.asleep = on;
    if (on) { cancelAnimationFrame(this.raf); this.raf = 0; return; }
    this.clock.getDelta();
    this.loopFn?.();
  }
  isPaused() { return this.asleep; }

  /** Clear the whole buffer (transparent), then render the scene - full-canvas, or into the
   *  centered viewfinder rect when an export aspect is active. vw/vh/viewRect are in drawing-buffer
   *  pixels (for readPixels), but renderer.setViewport/setScissor take CSS pixels and re-multiply by
   *  the pixelRatio internally - so divide by pr here, or the viewport is pr x too big (which zooms and
   *  shifts the whole scene on any hi-dpi / mobile display, pr>1). */
  /** Every actor's clip is a pure function of the master playhead, so live playback, scrubbing and
   *  export land on the same frame. Replaces the old per-mixer update(dt) integration. */
  private poseAllActors() {
    const contacts = !!this.pair && this.actors.some((a) => this.hasContacts(a));
    this.contactDefer = contacts;
    for (const a of this.actors) {
      if (!a.rigs.clip) continue;
      this.withActor(a, () => {
        const posing = !a.loadingClip && (this.editMode || this.previewActive()); // mid-load, the incoming keys would land on the outgoing pose and be captured as its base
        if (posing) this.restoreBase(); // undo the override so the mixer re-poses from a clean base
        this.applyTick(this.tickOf(a, this.t));
        if (posing) { this.captureBoneBase(); this.applyBoneOverrides(); } // re-base so the edit rides the motion
      });
    }
    this.contactDefer = false;
    if (contacts) this.solvePairContacts();
  }
  /** Second pass of poseAllActors: each paired survivor's contacts, now that both bodies stand on this frame. */
  private solvePairContacts() {
    const p = this.pair, h = p && this.actorById(p.holder), d = p && this.actorById(p.held); if (!h || !d) return;
    this.updateSceneTransforms();
    this.settlePairContacts(h, d);
  }
  /** Each limb's contact solved once in turn, then again while both hold on: one's target can sit on the other's
   *  held limb, so a single pass leaves the first contact off its bone. */
  private settlePairContacts(first: Actor, second: Actor) {
    const passes = this.hasContacts(first) && this.hasContacts(second) ? 3 : 1;
    for (let i = 0; i < passes; i++) for (const a of [first, second]) {
      if (!a.rigs.clip || a.loadingClip || !this.hasContacts(a)) continue;
      this.withActor(a, () => {
        if (!this.editMode && !this.previewActive()) return;
        const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick());
        if (!this.applyContacts(tick)) return;
        this.posePropFollow(); this.syncEditRigsToBody();
        if (!this.editActor || this.editActor === this.active) this.updateBoneHighlight();
      });
    }
  }
  private advanceMaster(dt: number) {
    if (!this.actors.some((a) => a.rigs.clip) && this.camKeys.length < 2) return; // nothing loaded: never auto-stop, as before
    const end = this.sceneDuration();
    this.t += dt * this.speed;
    if (this.t < end - 1e-9) return;
    if (this.actors.some((a) => a.rigs.clip && this.playSpan(a).loop)) { this.t = end > 1e-9 ? this.t % end : 0; return; }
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
  /** How far through its clip an actor is at scene time T, 0..1. */
  private clipFracAt(a: Actor, T: number): { frac: number; done: boolean } {
    const span = this.editSpanSec(a);
    if (span <= 1e-9) return { frac: 0, done: false };
    let u = (T - a.startOffset) * a.clipSpeed, done = false;
    if (u < 0) u = a.clipLoop ? ((u % span) + span) % span : 0; // before its start: hold frame 0
    else if (u >= span) {
      if (a.clipLoop) { const k = u % span; u = k < span * 1e-6 || span - k < span * 1e-6 ? span : k; } // the end of a loop is its last frame, not frame 0 of the next
      else { u = span; done = true; }
    }
    return { frac: u / span, done };
  }
  /** The game plays the held clip at the holder's fraction, so a held survivor runs on its holder's clock. */
  private tickOf(a: Actor, T: number): number {
    const f = this.clipFracAt(this.pairDriver(a) ?? a, T);
    if (f.done) a.finished = true;
    return this.withActor(a, () => { const [lo, hi] = this.clipTickRange(); return lo + f.frac * (hi - lo); });
  }
  private pairDriver(a: Actor): Actor | null {
    const p = this.pair; if (!p || a.id !== p.held) return null;
    const h = this.actorById(p.holder);
    return h && h !== a && h.rigs.clip ? h : null;
  }
  /** Where an actor's clip sits on the scene clock, in seconds: its holder's when it is the held half of a pair. */
  private playSpan(a: Actor): { start: number; len: number; loop: boolean } {
    const d = this.pairDriver(a) ?? a;
    return { start: d.startOffset, len: this.editSpanSec(d) / Math.max(1e-6, d.clipSpeed), loop: d.clipLoop };
  }
  /** The scene time at which an actor's clip reaches `tick`, in the loop the playhead is in now. */
  private sceneTimeOfTick(a: Actor, tick: number): number {
    const [lo, hi] = this.withActor(a, () => this.clipTickRange());
    const s = this.playSpan(a), frac = hi > lo ? Math.max(0, Math.min(1, (tick - lo) / (hi - lo))) : 0;
    let base = s.start;
    if (s.loop && s.len > 1e-9 && this.t > s.start) base += Math.floor((this.t - s.start) / s.len) * s.len;
    return base + (s.loop ? Math.min(frac * s.len, Math.max(0, s.len - 1e-6)) : frac * s.len); // a loop's last frame sits just before its wrap
  }
  /** Map an edit-timeline tick onto the active actor's mixer + holdTick (the mapping seek() uses). */
  private applyTick(tick: number) {
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), hf = this.holdFrom(), dur = this.rigs.duration();
    const af = se > lo ? Math.max(0, Math.min(1, (Math.min(tick, hf) - lo) / (se - lo))) : 0;
    this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6))); // under duration, so a looping action never wraps early
    this.holdTick = tick > hf + 1e-6 ? Math.min(tick, hi) : null;
  }
  /** Where the base clip stops moving: its own end, or an earlier freeze. Past it the playhead runs on a held pose. */
  private holdFrom(): number { const se = this.scaledEnd(); return this.freezeAt != null ? Math.min(this.freezeAt, se) : se; }
  sceneDuration(): number {
    let d = 0;
    for (const a of this.actors) if (a.rigs.clip) { const s = this.playSpan(a); d = Math.max(d, s.start + s.len); }
    if (this.camKeys.length) d = Math.max(d, this.camKeys[this.camKeys.length - 1].f / this.fps);
    return d || 1;
  }
  // --- scene timeline ----------------------------------------------------------------------------
  /** Everything the dopesheet needs to draw the scene lanes on the shared scene-frame ruler, plus
   *  where the active survivor's clip sits on that ruler (so bone keys can be remapped onto it). */
  sceneTimeline(): {
    frames: number; fps: number; frame: number;
    lanes: { kind: LaneKind; id: string; label: string; locked: boolean; hidden: boolean; follow: boolean; keys: { frame: number; interp: Interp }[]; clip?: LaneClip | null }[];
    clip: { start: number; len: number; loops: number; lo: number; hi: number } | null;
  } {
    const frames = this.sceneFrameCount();
    const lanes = [
      { kind: 'camera' as const, id: 'cam', label: 'Camera', locked: false, hidden: false, follow: false, keys: this.camKeys.map((k) => ({ frame: k.f, interp: k.interp ?? 'bezier' })) },
      ...this.actors.map((a) => ({ kind: 'actor' as const, id: a.id, label: a.name, locked: a.locked, hidden: !a.visible, follow: !!a.follow, keys: a.posKeys.map((k) => ({ frame: k.f, interp: k.interp ?? 'bezier' })), clip: this.laneClip(a) })),
      ...this.props.filter((p) => p.posKeys?.length).map((p) => ({ kind: 'prop' as const, id: p.id, label: (p.obj.userData.propName as string) || 'prop', locked: false, hidden: false, follow: !!p.attach, keys: p.posKeys!.map((k) => ({ frame: k.f, interp: k.interp ?? 'bezier' })) })),
    ];
    const a = this.active;
    let clip: { start: number; len: number; loops: number; lo: number; hi: number } | null = null;
    if (a.rigs.clip) {
      const [lo, hi] = this.clipTickRange();
      const s = this.playSpan(a), len = s.len * this.fps, start = s.start * this.fps;
      if (len > 1e-6) clip = { start, len, loops: s.loop ? Math.max(1, Math.ceil((frames - start) / len)) : 1, lo, hi };
    }
    return { frames, fps: this.fps, frame: this.t * this.fps, lanes, clip };
  }
  /** Where a survivor's clip sits on the scene ruler, in scene frames, with its sequence segments when one is playing. */
  private laneClip(a: Actor): LaneClip | null {
    if (!a.rigs.clip && !a.sequence.length) return null;
    const s = this.playSpan(a), sp = Math.max(1e-6, a.clipSpeed);
    const len = a.rigs.clip ? s.len * this.fps : 0;
    const segments = a.seqLayout ? a.seqLayout.map((g) => ({ label: g.label, start: (g.start / sp) * this.fps, dur: (g.dur / sp) * this.fps, blend: (g.blend / sp) * this.fps })) : null;
    return { start: s.start * this.fps, len, loop: s.loop, speed: a.clipSpeed, name: a.seqLayout ? 'Sequence' : (a.currentClip?.name ?? a.editClipName ?? ''), segments, seqCount: a.sequence.length, seqBuilt: !!a.seqLayout };
  }
  private laneKeys(kind: LaneKind, id: string): PosKey[] | null {
    if (kind === 'camera') return this.camKeys;
    if (kind === 'actor') return this.actorById(id)?.posKeys ?? null;
    const p = this.props.find((x) => x.id === id);
    if (!p) return null;
    if (!p.posKeys) { p.posKeys = []; p.home = p.obj.position.clone(); }
    return p.posKeys;
  }
  private laneChanged(kind: LaneKind, id: string) {
    if (kind === 'actor') { const a = this.actorById(id); if (a) this.rebuildPathLine(a); }
    if (kind === 'camera') { this.camAt = NaN; this.updateCameraKeys(); }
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
        if (i >= 0) keys[i] = { ...copyCurve(keys[i]), f: frame, pos: v }; else { keys.push({ f: frame, pos: v }); keys.sort((x, y) => x.f - y.f); }
      }
    }
    this.onProjectChange?.();
  }
  deleteSceneKeys(refs: SceneKeyRef[]) {
    for (const r of refs) {
      const keys = this.laneKeys(r.kind, r.id); if (!keys) continue;
      const i = keys.findIndex((k) => k.f === r.frame); if (i >= 0) keys.splice(i, 1);
      this.laneChanged(r.kind, r.id);
    }
  }
  moveSceneKeys(refs: SceneKeyRef[], d: number): SceneKeyRef[] {
    if (!d) return refs;
    const out: SceneKeyRef[] = [];
    // Move the furthest key first, so a shift never lands on one it is about to move.
    const order = [...refs].sort((a, b) => (d > 0 ? b.frame - a.frame : a.frame - b.frame));
    for (const r of order) {
      const keys = this.laneKeys(r.kind, r.id); if (!keys) continue;
      const i = keys.findIndex((k) => k.f === r.frame); if (i < 0) continue;
      const nf = Math.max(0, Math.round(r.frame + d));
      const clash = keys.findIndex((k) => k.f === nf);
      if (clash >= 0 && clash !== i) keys.splice(clash, 1);
      const j = keys.findIndex((k) => k.f === r.frame);
      keys[j] = { ...copyCurve(keys[j]), f: nf, pos: keys[j].pos, ...(keys[j].cam ? { cam: keys[j].cam } : {}) };
      keys.sort((x, y) => x.f - y.f);
      out.push({ ...r, frame: nf });
      this.laneChanged(r.kind, r.id);
    }
    return out;
  }
  clearSceneKeys(kind: LaneKind, id: string) { const k = this.laneKeys(kind, id); if (k) { k.length = 0; this.laneChanged(kind, id); } }
  showPathsOn() { return this.showPaths; }
  sceneFrameNow(): number { return this.t * this.fps; }
  // --- camera keys: the orbit camera's look-at point, orbit and focal length on the scene timeline ---
  private camNow(): { target: THREE.Vector3; cam: CamVals } {
    const st = this.orbit.state, a = orbitToAngles(st.theta, st.phi);
    return { target: st.target.clone(), cam: { dist: st.radius, yaw: a.yaw, pitch: a.pitch, roll: st.roll * 180 / Math.PI, lens: this.lensNow() } };
  }
  /** Drive the camera from its keys, but only when the playhead moved: between moves the camera is free to frame the next key. */
  private updateCameraKeys() {
    if (!this.camKeys.length || this.t === this.camAt) return;
    this.camAt = this.t;
    const { target, cam } = sampleCam(this.camKeys, this.t * this.fps), st = this.orbit.state;
    if (this.camMode === 'iso') this.setCamMode('orbit');
    this.autoFrame = false;
    st.target.copy(target);
    st.radius = Math.max(this.orbit.minRadius, Math.min(this.orbit.maxRadius, cam.dist));
    const o = anglesToOrbit(cam.yaw, cam.pitch);
    st.theta = o.theta; st.phi = o.phi; st.roll = cam.roll * Math.PI / 180;
    this.lensMm = Math.max(LENS_MIN, Math.min(LENS_MAX, cam.lens));
    this.applyLens();
    this.orbit.apply();
  }
  private camEdit(change: () => void) {
    const before = this.cloneScene(this.camKeys);
    change();
    const after = this.cloneScene(this.camKeys);
    const set = (keys: PosKey[]) => { this.camKeys.length = 0; this.camKeys.push(...(this.cloneScene(keys) as CamKey[])); this.laneChanged('camera', 'cam'); };
    this.laneChanged('camera', 'cam');
    this.pushProp(() => set(before), () => set(after));
  }
  /** Key the camera as it is now at the playhead. Angles unwrap toward the curve there, so a small orbit past 180 never spins the long way round. */
  keyCameraAtPlayhead(): number {
    const f = Math.round(this.t * this.fps), now = this.camNow();
    if (this.camKeys.length) {
      const ref = sampleCam(this.camKeys, f).cam, near = (v: number, r: number) => v + 360 * Math.round((r - v) / 360);
      now.cam.yaw = near(now.cam.yaw, ref.yaw); now.cam.roll = near(now.cam.roll, ref.roll);
    }
    this.camEdit(() => {
      const i = this.camKeys.findIndex((k) => k.f === f);
      const k: CamKey = { ...(i >= 0 ? copyCurve(this.camKeys[i]) : {}), f, pos: now.target, cam: now.cam };
      if (i >= 0) this.camKeys[i] = k; else { this.camKeys.push(k); this.camKeys.sort((x, y) => x.f - y.f); }
    });
    this.camAt = this.t;
    return f;
  }
  deleteCameraKeyAtPlayhead(): boolean {
    const f = Math.round(this.t * this.fps), i = this.camKeys.findIndex((k) => k.f === f);
    if (i < 0) return false;
    this.camEdit(() => { this.camKeys.splice(i, 1); });
    return true;
  }
  clearCameraKeys() { if (this.camKeys.length) this.camEdit(() => { this.camKeys.length = 0; }); }
  /** Jump the playhead to the camera key before (-1) or after (+1) it. */
  stepCameraKey(dir: -1 | 1): boolean {
    const f = this.t * this.fps;
    const k = dir > 0 ? this.camKeys.find((x) => x.f > f + 1e-6) : [...this.camKeys].reverse().find((x) => x.f < f - 1e-6);
    if (!k) return false;
    this.seekScene(k.f);
    return true;
  }
  private cameraAnim(): CameraInfo['anim'] {
    if (!this.camKeys.length) return null;
    const f = Math.round(this.t * this.fps), want = sampleCam(this.camKeys, this.t * this.fps), now = this.camNow();
    const turn = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
    const changed = now.target.distanceTo(want.target) > 1e-3 || Math.abs(now.cam.dist - want.cam.dist) > 1e-3 || turn(now.cam.yaw, want.cam.yaw) > 0.05
      || Math.abs(now.cam.pitch - Math.max(-87, Math.min(87, want.cam.pitch))) > 0.05 || turn(now.cam.roll, want.cam.roll) > 0.05 || Math.abs(now.cam.lens - want.cam.lens) > 0.05;
    return { keys: this.camKeys.length, frame: f, onKey: this.camKeys.some((k) => k.f === f), changed };
  }
  cameraKeysState(): SerCamKey[] {
    return this.camKeys.map((k) => ({ f: k.f, p: [k.pos.x, k.pos.y, k.pos.z], v: [k.cam.dist, k.cam.yaw, k.cam.pitch, k.cam.roll, k.cam.lens], c: this.serCurve(k) }));
  }
  /** Replace the camera keys from a saved scene; anything malformed is skipped. */
  setCameraKeys(raw: unknown) {
    const ok = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
    const keys: CamKey[] = [];
    for (const k of Array.isArray(raw) ? raw as SerCamKey[] : []) {
      if (!k || typeof k.f !== 'number' || !ok(k.p, 3) || !ok(k.v, 5) || keys.some((x) => x.f === Math.round(k.f))) continue;
      keys.push({ ...(k.c ? this.desCurve(k.c) : {}), f: Math.max(0, Math.round(k.f)), pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]), cam: { dist: k.v[0], yaw: k.v[1], pitch: k.v[2], roll: k.v[3], lens: k.v[4] } });
    }
    keys.sort((a, b) => a.f - b.f);
    this.camKeys.length = 0; this.camKeys.push(...keys);
    this.laneChanged('camera', 'cam');
  }
  // --- graph editor: Blender's F-curve view over bone and scene keys ------------------------------
  // An owner is a bone name, or 'actor:<id>' / 'prop:<id>' / 'camera:cam' for a scene lane (the dopesheet's key ids).
  private graphSnap: { bones: Map<string, EditSnap>; scene: Map<string, PosKey[]> } | null = null;
  private static isSceneOwner(o: string) { return o.startsWith('actor:') || o.startsWith('prop:') || o.startsWith('camera:'); }
  private static chansOf(o: string): readonly Chan[] { return o.startsWith('camera:') ? CAM_CHANNELS : CharacterEngine.isSceneOwner(o) ? SCENE_CHANNELS : BONE_CHANNELS; }
  private sceneOwnerKeys(o: string): PosKey[] | null { const c = o.indexOf(':'); return this.laneKeys(o.slice(0, c) as LaneKind, o.slice(c + 1)); }
  private ownerKeyList(o: string): (BoneKey | PosKey)[] | null { return CharacterEngine.isSceneOwner(o) ? this.sceneOwnerKeys(o) : this.boneKeys.get(o) ?? null; }
  private static keyTime(k: BoneKey | PosKey): number { return 'tick' in k ? k.tick : k.f; }
  private cloneScene(keys: PosKey[]): PosKey[] { return keys.map((k) => ({ ...copyCurve(k), f: k.f, pos: k.pos.clone(), ...(k.cam ? { cam: { ...k.cam } } : {}) })); }
  private ownerCurves(o: string, keys: (BoneKey | PosKey)[]): { curves: Record<string, FKey[]>; eulers: [number, number, number][] | null } {
    if (o.startsWith('camera:')) return { curves: camCurves(keys as CamKey[]), eulers: null };
    if (CharacterEngine.isSceneOwner(o)) return { curves: sceneCurves(keys as PosKey[]), eulers: null };
    const bc = boneCurves(keys as BoneKey[]);
    return { curves: bc.curves, eulers: bc.eulers.map((e) => [e[0], e[1], e[2]] as [number, number, number]) };
  }
  /** Every F-curve the graph editor draws: six per keyed bone, three per keyed scene lane, eight for the camera. */
  graphChannels(bones: string[], lanes: { kind: LaneKind; id: string }[]): GraphChannel[] {
    const out: GraphChannel[] = [];
    for (const bone of bones) {
      const keys = this.boneKeys.get(bone); if (!keys?.length) continue;
      const { curves } = boneCurves(keys), hidden = keys.map((k) => !!k.auto);
      for (const chan of BONE_CHANNELS) out.push({ id: bone + ':' + chan, owner: bone, kind: 'bone', label: bone.replace(/^Bip01_?/, ''), chan, unit: 'tick', keys: curves[chan], hidden });
    }
    for (const L of lanes) {
      const keys = this.laneKeysIfAny(L.kind, L.id); if (!keys?.length) continue;
      const owner = L.kind + ':' + L.id, curves = this.ownerCurves(owner, keys).curves, hidden = keys.map(() => false);
      const label = L.kind === 'camera' ? 'Camera' : L.kind === 'actor' ? this.actorById(L.id)?.name ?? 'survivor' : (this.props.find((x) => x.id === L.id)?.obj.userData.propName as string) || 'prop';
      for (const chan of CharacterEngine.chansOf(owner)) out.push({ id: owner + ':' + chan, owner, kind: L.kind, label, chan, unit: 'frame', keys: curves[chan], hidden });
    }
    return out;
  }
  private laneKeysIfAny(kind: LaneKind, id: string): PosKey[] | null { return kind === 'camera' ? this.camKeys : kind === 'actor' ? this.actorById(id)?.posKeys ?? null : this.props.find((x) => x.id === id)?.posKeys ?? null; }
  /** Start an interactive graph edit: every graphApply rebuilds from this snapshot, so a drag never compounds. */
  graphBegin(owners: string[]) {
    const bones = owners.filter((o) => !CharacterEngine.isSceneOwner(o));
    const scene = new Map<string, PosKey[]>();
    for (const o of owners) if (CharacterEngine.isSceneOwner(o)) { const k = this.sceneOwnerKeys(o); if (k) scene.set(o, this.cloneScene(k)); }
    this.graphSnap = { bones: this.snapshotEdits(bones), scene };
  }
  private graphRestore(snap: { bones: Map<string, EditSnap>; scene: Map<string, PosKey[]> }) {
    for (const [n, e] of snap.bones) { if (e.keys) this.boneKeys.set(n, this.cloneKeys(e.keys)); else this.boneKeys.delete(n); }
    for (const [o, keys] of snap.scene) { const live = this.sceneOwnerKeys(o); if (live) { live.length = 0; live.push(...this.cloneScene(keys)); } }
  }
  private graphRefresh(sceneOwners: Iterable<string>) {
    for (const o of sceneOwners) { const c = o.indexOf(':'); this.laneChanged(o.slice(0, c) as LaneKind, o.slice(c + 1)); }
    this.solveScene();
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  /** Apply a drag's absolute targets on top of the graphBegin snapshot. Keys that moved in time report
   *  where they landed, so the caller can keep them selected. */
  graphApply(edits: GraphEdit[]): { owner: string; t0: number; t: number }[] {
    const snap = this.graphSnap; if (!snap) return [];
    this.graphRestore(snap);
    const byOwner = new Map<string, GraphEdit[]>();
    for (const e of edits) { let l = byOwner.get(e.owner); if (!l) { l = []; byOwner.set(e.owner, l); } l.push(e); }
    const moves: { owner: string; t0: number; t: number }[] = [];
    const [lo, hi] = this.clipTickRange();
    for (const [owner, list] of byOwner) {
      const keys = this.ownerKeyList(owner); if (!keys?.length) continue;
      const scene = CharacterEngine.isSceneOwner(owner), { curves, eulers } = this.ownerCurves(owner, keys);
      const newTime = new Map<number, number>();
      for (const e of list) {
        const i = keys.findIndex((k) => CharacterEngine.keyTime(k) === e.t0); if (i < 0) continue;
        if (e.part === 'key') { setChannelValue(keys[i] as BoneKey, e.chan, e.v, eulers ? eulers[i] : null); if (!newTime.has(i)) newTime.set(i, e.t); }
        else moveHandle(keys[i], e.chan, e.part, curves[e.chan][i], e.t, e.v);
      }
      if (!newTime.size) continue;
      const moved = [...newTime].map(([i, t]) => ({ k: keys[i], t0: CharacterEngine.keyTime(keys[i]), t: scene ? Math.max(0, Math.round(t)) : this.snapTick(Math.max(lo, Math.min(hi, t))) }));
      const movedSet = new Set(moved.map((m) => m.k));
      let rest = keys.filter((k) => !movedSet.has(k));
      for (const m of moved) {
        rest = rest.filter((k) => CharacterEngine.keyTime(k) !== m.t);
        if ('tick' in m.k) m.k.tick = m.t; else m.k.f = m.t;
        rest.push(m.k);
        moves.push({ owner, t0: m.t0, t: m.t });
      }
      rest.sort((a, b) => CharacterEngine.keyTime(a) - CharacterEngine.keyTime(b));
      keys.length = 0; keys.push(...rest);
    }
    this.graphRefresh(snap.scene.keys());
    return moves;
  }
  /** Finish a graph edit: commit it as one undo step, or put everything back. */
  graphEnd(commit: boolean) {
    const snap = this.graphSnap; if (!snap) return;
    this.graphSnap = null;
    if (!commit) { this.graphRestore(snap); this.graphRefresh(snap.scene.keys()); return; }
    const after = { bones: this.snapshotEdits([...snap.bones.keys()]), scene: new Map([...snap.scene.keys()].map((o) => [o, this.cloneScene(this.sceneOwnerKeys(o) ?? [])] as const)) };
    const sceneSig = (m: Map<string, PosKey[]>) => JSON.stringify([...m].map(([o, ks]) => [o, ks.map((k) => [k.f, k.pos.toArray(), k.cam ?? null, copyCurve(k)])]));
    const boneChanged = [...snap.bones].some(([n, b]) => !this.keysEqual(b.keys, after.bones.get(n)?.keys ?? null));
    if (!boneChanged && sceneSig(snap.scene) === sceneSig(after.scene)) return;
    const apply = (st: typeof snap) => { this.graphRestore(st); this.graphRefresh(st.scene.keys()); };
    this.pushProp(() => apply(snap), () => apply(after), boneChanged ? this.animScope() : null);
  }
  /** Blender's T / V / easing menus over whole keys (no chan) or single channels / handle sides. */
  setKeyCurves(refs: { owner: string; t: number; chan?: Chan; side?: 'l' | 'r' | 'both' }[], op: { interp?: Interp; easing?: EaseDir; handle?: HandleType }) {
    refs = refs.filter((r) => !this.isGripLane(r.owner));
    const owners = [...new Set(refs.map((r) => r.owner))];
    if (!owners.length) return;
    this.graphBegin(owners);
    const cache = new Map<string, Record<string, FKey[]>>();
    for (const r of refs) {
      const keys = this.ownerKeyList(r.owner); if (!keys) continue;
      const i = keys.findIndex((k) => CharacterEngine.keyTime(k) === r.t); if (i < 0) continue;
      const k = keys[i];
      if (op.interp) setInterp(k, op.interp);
      if (op.easing) setEasing(k, op.easing);
      if (op.handle) {
        let curves = cache.get(r.owner);
        if (!curves) { curves = this.ownerCurves(r.owner, keys).curves; cache.set(r.owner, curves); }
        const chans = r.chan ? [r.chan] : CharacterEngine.chansOf(r.owner);
        for (const c of chans) setHandleType(k, c, curves[c][i], op.handle, r.side ?? 'both');
      }
    }
    this.graphRefresh(this.graphSnap!.scene.keys());
    this.graphEnd(true);
  }
  /** Let the motion flow through these keys instead of easing to a stop at each one: Bezier with automatic handles.
   *  Each bone's first and last key keep clamped handles, so the move still starts and settles softly. */
  smoothKeys(refs: { owner: string; t: number }[]) {
    refs = refs.filter((r) => !this.isGripLane(r.owner));
    const bones = refs.filter((r) => !CharacterEngine.isSceneOwner(r.owner)).map((r) => ({ bone: r.owner, tick: r.t }));
    const all = [...refs.filter((r) => CharacterEngine.isSceneOwner(r.owner)), ...this.withLimbs(bones).map((b) => ({ owner: b.bone, t: b.tick }))];
    const owners = [...new Set(all.map((r) => r.owner))];
    if (!owners.length) return;
    this.graphBegin(owners);
    for (const owner of owners) {
      const keys = this.ownerKeyList(owner); if (!keys?.length) continue;
      const curves = this.ownerCurves(owner, keys).curves, chans = CharacterEngine.chansOf(owner);
      const first = CharacterEngine.keyTime(keys[0]), last = CharacterEngine.keyTime(keys[keys.length - 1]);
      for (const r of all) {
        if (r.owner !== owner) continue;
        const i = keys.findIndex((k) => CharacterEngine.keyTime(k) === r.t); if (i < 0) continue;
        setInterp(keys[i], 'bezier');
        for (const c of chans) setHandleType(keys[i], c, curves[c][i], r.t === first || r.t === last ? 'auto_clamped' : 'auto', 'both');
      }
    }
    this.graphRefresh(this.graphSnap!.scene.keys());
    this.graphEnd(true);
  }
  /** What the given keys share, for highlighting the active menu entries; 'mixed' when they differ. */
  keyCurveState(refs: { owner: string; t: number; chan?: Chan }[]): { interp: Interp | 'mixed' | null; easing: EaseDir | 'mixed' | null; handle: HandleType | 'mixed' | null } {
    const ip = new Set<string>(), ea = new Set<string>(), hd = new Set<string>();
    for (const r of refs) {
      const k = this.ownerKeyList(r.owner)?.find((x) => CharacterEngine.keyTime(x) === r.t); if (!k) continue;
      ip.add(k.interp ?? 'bezier'); ea.add(k.easing ?? 'auto');
      const chans = r.chan ? [r.chan] : CharacterEngine.chansOf(r.owner);
      for (const c of chans) { const h = k.h?.[c]; hd.add(h ? h.hl : 'auto_clamped'); hd.add(h ? h.hr : 'auto_clamped'); }
    }
    const one = <T,>(s: Set<string>) => (s.size === 0 ? null : s.size > 1 ? 'mixed' : [...s][0]) as T | 'mixed' | null;
    return { interp: one<Interp>(ip), easing: one<EaseDir>(ea), handle: one<HandleType>(hd) };
  }
  // --- scene document ------------------------------------------------------------------------------
  /** One survivor's placement, timing, constraints and position keys. The look half of the document
   *  is a plain CharPreset, built and applied by React, which owns the asset catalog. */
  actorPlacement(id: string): ActorPlacement | null {
    const a = this.actorById(id); if (!a) return null;
    return {
      id: a.id, name: a.name, animal: a.animal ? { ...a.animal } : null,
      pos: [a.pos.x, a.pos.y, a.pos.z], facing: a.facing,
      hidden: !a.visible, locked: a.locked, stick: a.stickToFloor, autoFace: a.autoFace,
      follow: a.follow ? { target: a.follow.targetId, bone: a.follow.boneName, offset: [a.follow.offset.x, a.follow.offset.y, a.follow.offset.z], lag: a.follow.lagFrames } : null,
      startOffset: a.startOffset, clipSpeed: a.clipSpeed, clipLoop: a.clipLoop,
      clip: a.currentClip ? { ...a.currentClip } : null,
      ...(a.sequence.length ? { sequence: a.sequence.map((e) => ({ ...e })) } : {}),
      posKeys: a.posKeys.map((k) => ({ f: k.f, p: [k.pos.x, k.pos.y, k.pos.z] as [number, number, number], c: this.serCurve(k) })),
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
    if (v.sequence !== undefined) a.sequence = (v.sequence ?? []).map((e) => ({ ...e }));
    if (v.posKeys) a.posKeys = v.posKeys.map((k) => ({ ...(k.c ? this.desCurve(k.c) : legacySceneCurve(k.e ?? 'linear')), f: k.f, pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]) }));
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
      bodyAttachments: this.bodyAttachState().map((b) => ({ slot: b.slotType, name: b.itemName, tint: b.tint })),
      bodyShape: this.bodyShapeCode(),
    }));
  }
  sceneFramesValue() { return this.sceneFramesOverride; }
  /** Strip the scene back to one empty survivor, ready for a document to load into. */
  resetActors() {
    const keep = this.actors.find((x) => !x.animal) ?? this.actors[0];
    for (const x of this.actors.filter((y) => y !== keep)) this.removeActor(x);
    const a = keep;
    a.pos.set(0, 0, 0); a.facing = 0; a.travelYaw = 0; a.posKeys = []; a.follow = null;
    a.stickToFloor = false; a.autoFace = false; a.locked = false; a.visible = true; a.root.visible = true;
    a.startOffset = 0; a.clipSpeed = 1; a.clipLoop = true;
    this.pair = null;
    this.followOrder = null;
    this.camKeys.length = 0;
    this.applyActorTransform(a); this.rebuildPathLine(a); this.emitActors();
  }
  sceneFps() { return this.fps; }
  sceneFrameCount(): number { return this.sceneFramesOverride ?? Math.max(1, Math.round(this.sceneDuration() * this.fps)); }
  private applyActorYaw(a: Actor) { a.root.rotation.y = this.pairHolderOf(a) ? this.yawOf(a, this.t) : (a.autoFace ? a.travelYaw : a.facing) + this.spin + this.castYaw; }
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
      if (this.pairHolderOf(a)) { a.pos.copy(a.root.position); a.facing = a.root.rotation.y - this.spin - this.castYaw; } // a drag or a modal starts from where the pair put it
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
      const ph = this.pairHolderOf(a);
      if (ph) visit(ph);

      mark.set(a.id, 2); out.push(a);
    };
    for (const a of this.actors) visit(a);
    this.followOrder = out;
    if (this.brokenFollows.size) this.onActorWarn?.('follow loop broken: ' + [...this.brokenFollows].join(', '));
    return out;
  }
  private posKeyAt(a: Actor, t: number): THREE.Vector3 { return this.sampleKeys(a.posKeys, t, a.pos); }
  private sampleKeys(k: PosKey[], t: number, home: THREE.Vector3): THREE.Vector3 { return k.length ? samplePos(k, t * this.fps) : home.clone(); }
  private yawOf(a: Actor, t: number): number {
    const h = this.pairHolderOf(a);
    if (h) return this.yawOf(h, t) + this.rightSign(h) * this.pair!.yaw * Math.PI / 180;
    return (a.autoFace ? this.travelYawOf(a, t) : a.facing) + this.spin + this.castYaw;
  }
  /** Where an actor is at scene time t: its follow target sampled at t - lag plus a facing-space offset,
   *  with its own position keys added on top. Pure, so scrub and export resolve exactly like playback. */
  private actorWorldAt(a: Actor, t: number, depth: number): THREE.Vector3 {
    const h = this.pairHolderOf(a);
    if (h && depth <= 8) {
      const p = this.pair!, k = 1 / CharacterEngine.TILES_PER_UNIT;
      const off = new THREE.Vector3(this.rightSign(h) * p.right * k, 0, p.fwd * k).applyAxisAngle(UP_AXIS, this.yawOf(h, t));
      return this.actorWorldAt(h, t, depth + 1).add(off);
    }
    const own = this.posKeyAt(a, t);
    const f = a.follow;
    if (!f || depth > 8 || this.brokenFollows.has(a.id)) return own;
    const target = this.actors.find((x) => x.id === f.targetId);
    if (!target || target === a) return own;
    const tl = t - f.lagFrames / this.fps;
    const base = this.actorWorldAt(target, tl, depth + 1);
    if (f.boneName) { // the posed skeleton only exists for now, so lag covers the root component only
      if (!target.bodyBones.size && target.rigs.bodyRig()) this.withActor(target, () => this.buildBoneMap()); // a restored scene follows before anyone listed the bones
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
    return Math.atan2(dx, dz); // the rigs face +Z at yaw 0, the same forward the follow offsets and the front view use
  }
  /** Rest the feet on whatever is directly below. One raycast: the rig-local ground offset already puts
   *  the posed sole at actor-local y = 0, so the world sole IS root.position.y. */
  private floorYUnder(a: Actor): number {
    const o = a.root.position;
    this.raycaster.set(new THREE.Vector3(o.x, o.y + 3, o.z), DOWN_AXIS);
    this.raycaster.far = 12;
    const targets: THREE.Object3D[] = [];
    for (const p of this.props) if (!(p.attach && p.attach.kind !== 'prop' && p.attach.actorId === a.id)) targets.push(p.obj);
    targets.push(this.tileGroup);
    if (this.floorMesh) targets.push(this.floorMesh);
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    this.raycaster.far = Infinity;
    return hit ? hit.point.y : 0;
  }
  /** The highest surface under a world point that `a` itself does not carry, from just above it. */
  private surfaceUnder(a: Actor, p: THREE.Vector3, above: number): number | null {
    this.raycaster.set(new THREE.Vector3(p.x, p.y + above, p.z), DOWN_AXIS);
    this.raycaster.far = above * 4;
    const targets: THREE.Object3D[] = [];
    for (const o of this.props) if (!(o.attach && o.attach.kind !== 'prop' && o.attach.actorId === a.id)) targets.push(o.obj);
    targets.push(this.tileGroup);
    if (this.floorMesh) targets.push(this.floorMesh);
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    this.raycaster.far = Infinity;
    return hit ? hit.point.y : null;
  }
  /** The one place scene state is resolved. Called from the live loop and from renderFrame(), so an
   *  exported frame re-follows and re-sticks exactly like the live one. */
  private solveScene() { this.updateSceneTransforms(); this.updatePropKeys(); this.updateStickyProps(); this.updateCameraKeys(); }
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
    const blur = this.blurActive();
    const shaped = this.actors.filter((a) => a.bodyShape && a.visible && a.rigs.bodyRig());
    const manual = shaped.length > 0 || this.nameLabels || blur;
    const mapNodes = this.boneOverlay && shaped.includes(this.active);
    if (!mapNodes) this.shapeMap.clear();
    if (manual) {
      this.scene.updateMatrixWorld();
      if (mapNodes) for (const [name, bone] of this.bodyBones) (this.shapeMap.get(name) ?? this.shapeMap.set(name, new THREE.Matrix4()).get(name)!).copy(bone.matrixWorld).invert();
      for (const a of shaped) {
        const body = a.rigs.bodyRig()!;
        shapeRigs([body.root, ...a.rigs.rigs.filter((x) => x !== body).map((x) => x.root)], a.bodyShape!, footBindFor(body.root), new THREE.Vector3().setFromMatrixPosition(a.root.matrixWorld));
      }
      if (mapNodes) {
        for (const [name, bone] of this.bodyBones) this.shapeMap.get(name)!.premultiply(bone.matrixWorld);
        for (const m of this.boneOverlay!.children) if (m.userData.raw) { this.toShaped(m.userData.bone, m.position.copy(m.userData.raw)); m.updateMatrixWorld(); }
      }
      if (this.nameLabels) this.placeNameLabels(); // after shaping, so a tall body's name sits above its real head
    }
    if (blur && this.blurSettled()) return; // the canvas already holds the finished image of this exact scene
    r.setScissorTest(false);
    r.setViewport(0, 0, this.vw / pr, this.vh / pr);
    r.clear();
    if (this.viewRect) {
      const v = this.viewRect;
      r.setViewport(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      r.setScissor(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      r.setScissorTest(true);
    }
    if (manual) this.scene.matrixWorldAutoUpdate = false; // the render would recompute the shaped matrices from the unshaped locals
    if (blur) this.renderLensBlur(); else { r.render(this.scene, this.camera); this.blurSig = NaN; } // a plain frame replaced the averaged one
    this.scene.matrixWorldAutoUpdate = true;
  }

  // ---- lens: focal length, aperture and focus ----

  private ensureBlur(): LensBlur { return this.lensBlur ?? (this.lensBlur = new LensBlur(this.renderer)); }
  private blurActive(): boolean {
    return this.fstop != null && this.camera === this.perspCam && this.blurOff === 0 && !this.editMode && this.ensureBlur().supported;
  }
  private lensNow(): number { return this.lensMm ?? lensForFov(this.perspCam.fov, this.perspCam.aspect || 1); }
  private apertureM(): number { return this.lensNow() / 1000 / (this.fstop ?? 1); }
  private applyLens() {
    this.perspCam.fov = this.lensMm == null ? STOCK_FOV : fovForLens(this.lensMm, this.perspCam.aspect || 1);
    this.perspCam.updateProjectionMatrix();
  }
  /** The distance that frames `height` metres the way the stock 35 degree view does at 1.9 heights. */
  private fitDistance(height: number): number { return dollyFor(Math.max(height, 1) * 1.9, STOCK_FOV, this.perspCam.fov); }
  private depthOf(p: THREE.Vector3): number {
    const cam = this.perspCam;
    return p.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()));
  }
  private actorChest(a: Actor): THREE.Vector3 { return a.root.position.clone().add(new THREE.Vector3(0, 0.7 * a.charScale, 0)); }
  private focusDistance(): number {
    const a = this.focusActorId ? this.actorById(this.focusActorId) : null;
    if (a && a.visible) return Math.max(0.05, this.depthOf(this.actorChest(a)));
    return Math.max(0.05, this.focusDist ?? this.orbit.state.radius);
  }
  private blurSamples(): number {
    const cam = this.perspCam, w = this.viewRect?.w ?? this.vw;
    const cap = !this.paused ? 160 : this.exportQuality === 'still' ? 400 : this.exportQuality === 'frames' ? 48 : 32;
    const focus = this.focusDistance(), ap = this.apertureM(), sx = cam.projectionMatrix.elements[0];
    let worst = this.floorMesh ? blurRadiusPx(ap, focus, 1e6, sx, w) : 0;
    const see = (p: THREE.Vector3, reach: number) => {
      const d = this.depthOf(p);
      worst = Math.max(worst, blurRadiusPx(ap, focus, Math.max(d - reach, cam.near), sx, w), blurRadiusPx(ap, focus, Math.max(d + reach, cam.near), sx, w));
    };
    for (const a of this.actors) if (a.visible) see(a.root.position, 0.4 * a.charScale);
    for (const p of this.props) see(p.obj.getWorldPosition(new THREE.Vector3()), 0.3);
    return samplesForBlur(worst, cap);
  }
  /** A hash of everything the picture depends on, so the blur only starts over when the picture would change. */
  private sceneSignature(): number {
    const f = this.sigF, n = this.sigI;
    let h = 0x811c9dc5 | 0;
    const mix = (v: number) => { f[0] = v; h = Math.imul(h ^ n[0], 16777619); };
    const value = (v: unknown) => {
      if (typeof v === 'number') { mix(v); return; }
      if (!v || typeof v !== 'object') { mix(v ? 1 : 0); return; }
      const o = v as { isTexture?: boolean; id?: number; version?: number; isColor?: boolean; r?: number; g?: number; b?: number; x?: number; y?: number; z?: number; w?: number; length?: number } & ArrayLike<unknown>;
      if (o.isTexture) { mix(o.id!); mix(o.version!); }
      else if (o.isColor) { mix(o.r!); mix(o.g!); mix(o.b!); }
      else if (typeof o.x === 'number') { mix(o.x); mix(o.y ?? 0); mix(o.z ?? 0); mix(o.w ?? 0); }
      else if (typeof o.length === 'number') for (let i = 0; i < o.length && i < 16; i++) if (typeof o[i] === 'number') mix(o[i] as number);
    };
    const material = (m: THREE.Material) => {
      const x = m as THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null; uniforms?: Record<string, { value: unknown }> };
      mix(m.id); mix(m.version); mix(m.opacity); mix(m.visible ? 1 : 0);
      if (x.color) value(x.color);
      if (x.map) value(x.map);
      if (x.uniforms) for (const k in x.uniforms) value(x.uniforms[k].value);
    };
    const visit = (o: THREE.Object3D) => {
      if (!o.visible) return;
      const e = o.matrixWorld.elements;
      mix(e[0]); mix(e[1]); mix(e[2]); mix(e[4]); mix(e[5]); mix(e[6]); mix(e[8]); mix(e[9]); mix(e[10]); mix(e[12]); mix(e[13]); mix(e[14]);
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (m) { if (Array.isArray(m)) for (const one of m) material(one); else material(m); }
      const c = o.children;
      for (let i = 0; i < c.length; i++) visit(c[i]);
    };
    visit(this.scene);
    const cam = this.perspCam, p = cam.projectionMatrix.elements, v = this.viewRect;
    value(cam.position); value(cam.quaternion);
    mix(p[0]); mix(p[5]); mix(p[10]); mix(p[14]);
    mix(this.vw); mix(this.vh); mix(v ? v.x : -1); mix(v ? v.y : -1); mix(v ? v.w : -1); mix(v ? v.h : -1);
    mix(this.focusDistance()); mix(this.apertureM());
    return h;
  }
  private blurSettled(): boolean {
    const lb = this.ensureBlur(), sig = this.paused ? NaN : this.sceneSignature();
    if (sig !== this.blurSig) { lb.reset(); this.blurSig = sig; this.blurWant = this.blurSamples(); return false; }
    return lb.count >= this.blurWant;
  }
  /** One render per point on the lens, each sheared so the focus plane stays put, averaged on the canvas. */
  private renderLensBlur() {
    const lb = this.ensureBlur(), r = this.renderer, cam = this.perspCam;
    const rect = this.viewRect ?? { x: 0, y: 0, w: this.vw, h: this.vh };
    const focus = this.focusDistance(), half = this.apertureM() / 2;
    const budget = !this.paused || this.exportQuality === 'realtime' ? 12 : Infinity;
    const started = performance.now();
    const e = cam.projectionMatrix.elements, e8 = e[8], e9 = e[9];
    const home = cam.position.clone();
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    let first = true;
    do {
      const [lx, ly] = lensDisk(lb.count), [jx, jy] = pixelJitter(lb.count);
      const ox = lx * half, oy = ly * half;
      cam.position.copy(home).addScaledVector(right, ox).addScaledVector(up, oy);
      e[8] = e8 - (ox / focus) * e[0] + (jx * 2) / rect.w;
      e[9] = e9 - (oy / focus) * e[5] + (jy * 2) / rect.h;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      if (!first) r.clear();
      first = false;
      r.render(this.scene, cam);
      lb.add(rect);
    } while (lb.count < this.blurWant && performance.now() - started < budget);
    cam.position.copy(home); e[8] = e8; e[9] = e9;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
    lb.show();
  }

  getShot(): CameraShot {
    const st = this.orbit.state, a = orbitToAngles(st.theta, st.phi);
    const r = (v: number, d: number) => Math.round(v * d) / d;
    return {
      target: [r(st.target.x, 1e4), r(st.target.y, 1e4), r(st.target.z, 1e4)], distance: r(st.radius, 1e4),
      yaw: r(a.yaw, 100), pitch: r(a.pitch, 100), roll: r(st.roll * 180 / Math.PI, 100),
      lens: this.lensMm, fstop: this.fstop, focus: this.focusDist, focusActor: this.focusActorId,
    };
  }
  cameraInfo(): CameraInfo {
    const cam = this.perspCam, p = this.camera.position;
    const r = (v: number, d: number) => Math.round(v * d) / d;
    const lb = this.fstop != null ? this.ensureBlur() : null;
    return {
      shot: this.getShot(), mode: this.camMode, position: [r(p.x, 1e3), r(p.y, 1e3), r(p.z, 1e3)],
      lensMm: r(this.lensNow(), 10), fovH: r(fovHorizontal(cam.fov, cam.aspect || 1), 10), focusAt: r(this.focusDistance(), 1e3),
      blur: lb ? { supported: lb.supported, have: Math.min(lb.count, this.blurWant), want: this.blurWant } : null,
      anim: this.cameraAnim(),
    };
  }
  private emitShot() {
    const info = this.cameraInfo(), sig = JSON.stringify(info);
    if (sig === this.shotSig) return;
    this.shotSig = sig;
    this.onShot?.(info);
  }
  /** Change any part of the camera. `keepFraming` moves the camera with a lens change so the target keeps its size. */
  setShot(patch: Partial<CameraShot>, opt: { keepFraming?: boolean; keepMode?: boolean } = {}) {
    const st = this.orbit.state, turn = patch.yaw != null || patch.pitch != null || patch.roll != null;
    if (this.camMode === 'iso' && !opt.keepMode && (turn || patch.lens !== undefined || patch.fstop != null)) this.setCamMode('orbit');
    if (!opt.keepMode && (turn || patch.lens !== undefined || patch.fstop != null)) this.setOrthoView(false);
    if (this.camMode === 'iso') patch = { ...patch, yaw: undefined, pitch: undefined, roll: undefined }; // the iso angle is fixed
    this.autoFrame = false;
    if (patch.lens !== undefined) {
      const before = this.perspCam.fov;
      this.lensMm = patch.lens == null ? null : Math.max(LENS_MIN, Math.min(LENS_MAX, Math.round(patch.lens * 10) / 10));
      this.applyLens();
      if (opt.keepFraming) st.radius = dollyFor(st.radius, before, this.perspCam.fov);
    }
    if (patch.target) st.target.set(patch.target[0], patch.target[1], patch.target[2]);
    if (patch.distance != null) st.radius = patch.distance;
    if (patch.yaw != null || patch.pitch != null) {
      const now = orbitToAngles(st.theta, st.phi), o = anglesToOrbit(patch.yaw ?? now.yaw, patch.pitch ?? now.pitch);
      st.theta = o.theta; st.phi = o.phi;
    }
    if (patch.roll != null) st.roll = patch.roll * Math.PI / 180;
    if (patch.fstop !== undefined) this.fstop = patch.fstop == null || patch.fstop <= 0 ? null : Math.max(FSTOP_MIN, Math.min(FSTOP_MAX, Math.round(patch.fstop * 100) / 100));
    if (patch.focus !== undefined) this.focusDist = patch.focus == null || patch.focus <= 0 ? null : Math.round(patch.focus * 1000) / 1000;
    if (patch.focusActor !== undefined) this.focusActorId = patch.focusActor;
    st.radius = Math.max(this.orbit.minRadius, Math.min(this.orbit.maxRadius, st.radius));
    this.orbit.apply();
  }
  /** Restore a saved camera; anything unreadable in it leaves the camera alone. */
  applyShot(raw: unknown): boolean {
    const s = cleanShot(raw);
    if (!s) return false;
    this.setShot({ ...s, focusActor: s.focusActor && this.actorById(s.focusActor) ? s.focusActor : null }, { keepMode: true });
    return true;
  }
  /** Put the camera at a point in the world, still looking at its target. */
  setCameraPosition(pos: ShotVec3) {
    const t = this.orbit.state.target;
    this.setShot(aimFrom(pos, [t.x, t.y, t.z]));
  }
  /** Look at the active survivor's chest without moving the camera off its line. */
  aimAtActive() {
    const c = this.actorChest(this.active);
    this.setShot({ target: [c.x, c.y, c.z] });
  }
  /** Focus where the cursor points: the survivor under it, else the ground there. False when it points at neither. */
  focusAtClient(cx: number, cy: number): boolean {
    let best: Actor | null = null, bestD = Infinity;
    for (const a of this.actors) {
      if (!a.visible) continue;
      const feet = this.worldToScreen(a.root.position), head = this.worldToScreen(a.root.position.clone().add(new THREE.Vector3(0, 1.05 * a.charScale, 0)));
      const sx = head.x - feet.x, sy = head.y - feet.y, len2 = sx * sx + sy * sy || 1;
      const t = Math.max(0, Math.min(1, ((cx - feet.x) * sx + (cy - feet.y) * sy) / len2));
      const d = Math.hypot(cx - (feet.x + sx * t), cy - (feet.y + sy * t));
      if (d < Math.max(10, Math.sqrt(len2) * 0.22) && d < bestD && this.depthOf(a.root.position) > 0) { best = a; bestD = d; }
    }
    if (best) { this.setShot({ focusActor: best.id, focus: null }); return true; }
    this.setRayClient(cx, cy);
    const hit = this.raycaster.ray.intersectPlane(new THREE.Plane(UP_AXIS, 0), new THREE.Vector3());
    if (!hit) return false;
    this.setShot({ focusActor: null, focus: Math.max(0.05, this.depthOf(hit)) });
    return true;
  }
  /** The next press on the view sets the focus instead of doing anything else. Returns a cancel. */
  armFocusPick(done: (hit: boolean) => void): () => void {
    const canvas = this.renderer.domElement, cursor = canvas.style.cursor;
    const off = () => { canvas.removeEventListener('pointerdown', down, true); canvas.style.cursor = cursor; };
    const down = (e: PointerEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      off();
      done(this.focusAtClient(e.clientX, e.clientY));
    };
    canvas.addEventListener('pointerdown', down, true);
    canvas.style.cursor = 'crosshair';
    return off;
  }
  setExportQuality(q: 'still' | 'frames' | 'realtime') { this.exportQuality = q; }

  /** The active survivor's PLZ body type, as a PLZ body code; null is the default body. */
  bodyShapeCode(): string | null { return this.active.bodyShape ? packBody(this.active.bodyShape) : null; }
  bodyShapeValue(): BodyRig | null { return this.active.bodyShape; }
  setBodyShape(shape: BodyRig | string | null) {
    const rig = typeof shape === 'string' ? unpackBody(shape) : shape;
    this.active.bodyShape = rig && !isDefaultBody(rig) ? rig : null;
  }

  fit() {
    const canvas = this.renderer.domElement;
    const wrap = canvas.parentElement!;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return; // a hidden editor measures 0x0, which would leave the camera aspect NaN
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
      this.perspCam.aspect = aspect; this.isoCam.__aspect = aspect; this.orthoCam.__aspect = aspect;
      this.onViewfinder?.({ left, top, width: rw, height: rh });
    } else {
      this.viewRect = null;
      this.perspCam.aspect = w / h; this.isoCam.__aspect = w / h; this.orthoCam.__aspect = w / h;
      this.onViewfinder?.(null);
    }
    this.blurSig = NaN; // setSize wiped the canvas, even at an unchanged size
    this.applyLens();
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
    if (mode === 'iso') { this.orbit.state.theta = Math.PI / 4; this.orbit.state.phi = Math.PI / 3; this.orbit.state.roll = 0; }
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
    this.measureBodyBounds(); // the stored bounds are whoever loaded last, not the selected survivor where it stands now
    const b = this.bodyBounds;
    const H = b ? b.maxY - b.minY : 1;
    this.lensMm = preset === 'portrait' ? 60 : 35;
    this.applyLens();
    // Frame a bit looser than the body's measured bounds and bias the target upward, so tall hats
    // and big hair (which sit ABOVE the body's maxY - bodyBounds is the bare body) aren't cropped.
    const extent = preset === 'portrait' ? 0.40 * H : 1.28 * H;                  // head+shoulders vs full body
    const ty = preset === 'portrait' ? (b ? b.maxY : H) - 0.11 * H : (b ? b.minY : 0) + 0.54 * H;
    const fovV = this.perspCam.fov * Math.PI / 180;
    this.orbit.setTarget(new THREE.Vector3(b ? b.cx : 0, ty, b ? b.cz : 0));
    this.orbit.state.radius = (extent / 2) / Math.tan(fovV / 2);
    this.orbit.state.theta = Math.PI / 2; // straight-on front
    this.orbit.state.phi = Math.PI / 2;   // eye level
    this.orbit.state.roll = 0;
    this.orbit.apply();
    this.onCamMode?.('orbit');
  }

  /** Reset the free-orbit camera to the default centred framing (whole body, straight-on) - the same
   *  view a freshly loaded body gets. Re-clicking the orbit button uses this for a quick reset after
   *  panning / zooming / rotating. On mobile (autoFrame) it finishes with the tight silhouette fit. */
  recenter() {
    this.camMode = 'orbit'; this.preset = 'orbit'; this.camera = this.perspCam;
    this.measureBodyBounds();
    const b = this.bodyBounds, st = this.orbit.state;
    const cy = b ? (b.minY + b.maxY) / 2 : 0.5, h = b ? b.maxY - b.minY : 1;
    st.theta = Math.PI / 2; st.phi = Math.PI * 0.42; st.roll = 0; st.radius = this.fitDistance(h);
    this.orbit.setTarget(new THREE.Vector3(b ? b.cx : 0, cy, b ? b.cz : 0)); // copies + applies
    this.onCamMode?.('orbit');
    if (this.autoFrame && this.bodyMeshes.length) this.frameToBody();
  }

  /** Fit every visible survivor in the frame: the distance and target are solved, the angle, lens and roll are kept unless given. */
  frameCrowd(opt: { downDeg?: number; yawDeg?: number; fill?: number } = {}) {
    const fill = Math.max(0.3, Math.min(1, opt.fill ?? 0.92)), height = 1.25; // a survivor stands about 1 unit tall; the rest is room for hats and raised arms
    const shown = this.actors.filter((a) => a.visible);
    if (!shown.length) return;
    const pts: THREE.Vector3[] = [];
    for (const a of shown) {
      const p = a.root.position, r = 0.3 * a.charScale;
      for (const [dx, dz] of [[-r, 0], [r, 0], [0, -r], [0, r]]) {
        pts.push(new THREE.Vector3(p.x + dx, p.y, p.z + dz), new THREE.Vector3(p.x + dx, p.y + height * a.charScale, p.z + dz));
      }
    }
    this.camMode = 'orbit'; this.preset = 'orbit'; this.camera = this.perspCam; this.autoFrame = false;
    if (this.lensMm == null) this.lensMm = 35;
    this.applyLens();
    const box = new THREE.Box3().setFromPoints(pts), st = this.orbit.state, cam = this.perspCam;
    const now = orbitToAngles(st.theta, st.phi), aim = anglesToOrbit(opt.yawDeg ?? now.yaw, opt.downDeg ?? now.pitch);
    st.theta = aim.theta; st.phi = aim.phi;
    st.radius = Math.max(4, box.getSize(new THREE.Vector3()).length() * 1.2);
    this.orbit.setTarget(box.getCenter(new THREE.Vector3()));
    const right = new THREE.Vector3(), up = new THREE.Vector3(), ndc = new THREE.Vector3();
    const fovV = cam.fov * Math.PI / 180;
    for (let i = 0; i < 12; i++) {
      cam.updateMatrixWorld(true);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) { ndc.copy(p).project(cam); x0 = Math.min(x0, ndc.x); x1 = Math.max(x1, ndc.x); y0 = Math.min(y0, ndc.y); y1 = Math.max(y1, ndc.y); }
      const halfH = st.radius * Math.tan(fovV / 2), halfW = halfH * (cam.aspect || 1);
      right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
      st.target.addScaledVector(right, (x0 + x1) / 2 * halfW).addScaledVector(up, (y0 + y1) / 2 * halfH);
      st.radius = Math.max(this.orbit.minRadius, Math.min(this.orbit.maxRadius, st.radius * Math.max((x1 - x0) / 2, (y1 - y0) / 2) / fill));
      this.orbit.apply();
    }
    this.onCamMode?.('orbit');
  }

  orthoViewOn(): boolean { return this.camera === this.orthoCam; }
  /** Swap the free camera between perspective and orthographic, scaling the distance so the subject keeps its size on screen. */
  private setOrthoView(on: boolean) {
    if (on === this.orthoViewOn() || this.camMode !== 'orbit') return;
    const k = Math.tan((this.perspCam.fov * Math.PI / 180) / 2) / 0.42; // the ortho view spans radius * 0.42 each way (three-core apply)
    this.orbit.state.radius *= on ? k : 1 / k;
    this.camera = on ? this.orthoCam : this.perspCam;
    this.fit(); this.orbit.apply();
    this.onCamMode?.('orbit');
  }
  /** Blender numpad views, taken relative to the active survivor's facing rather than world axes; the axis views are orthographic. */
  viewNumpad(view: CameraView) {
    const st = this.orbit.state, step = Math.PI / 12, EDGE = 0.05;
    if (view === 'frame') { const { theta, phi } = st; this.recenter(); this.autoFrame = false; st.theta = theta; st.phi = phi; this.orbit.apply(); return; }
    if (this.camMode !== 'orbit') this.recenter();
    this.autoFrame = false;
    const f = this.active.root.getWorldDirection(new THREE.Vector3()).setY(0);
    if (f.lengthSq() < 1e-9) f.set(0, 0, 1);
    f.normalize();
    const right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0));
    const from = (d: THREE.Vector3, phi: number) => { st.theta = Math.atan2(d.z, d.x); st.phi = phi; };
    switch (view) {
      case 'front': from(f, Math.PI / 2); break;
      case 'back': from(f.clone().negate(), Math.PI / 2); break;
      case 'right': from(right, Math.PI / 2); break;
      case 'left': from(right.clone().negate(), Math.PI / 2); break;
      case 'top': from(f, EDGE); break;
      case 'bottom': from(f, Math.PI - EDGE); break;
      case 'opposite': st.theta += Math.PI; st.phi = Math.PI - st.phi; break;
      case 'orbitLeft': st.theta += step; break;
      case 'orbitRight': st.theta -= step; break;
      case 'orbitUp': st.phi = Math.max(EDGE, st.phi - step); break;
      case 'orbitDown': st.phi = Math.min(Math.PI - EDGE, st.phi + step); break;
    }
    this.orbit.apply();
    this.setOrthoView(!view.startsWith('orbit'));
  }

  /** Fit the whole body in view, centered, keeping the current orbit angle. This rig's retarget
   *  skinning renders the mesh nowhere near what Box3/skeleton report (bind bounds are ~half height and
   *  the wrong centre; a plain offscreen render also mis-skins it), so we render the real frame
   *  (drawFrame), read back the character silhouette, and iterate pan+zoom until it's centred and fills
   *  the frame. Used for the mobile default; only meaningful for the perspective (orbit) camera. The
   *  intermediate frames aren't presented (all inside one JS turn), so there's no visible flicker. */
  frameToBody() {
    if (!this.bodyMeshes.length || this.camMode !== 'orbit') return;
    this.blurOff++;
    try { this.fitSilhouette(); } finally { this.blurOff--; }
  }
  private fitSilhouette() {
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
    const labelsOn = this.nameLabels; this.nameLabels = false; // names would widen the measured silhouette
    for (const a of this.actors) if (a.label) a.label.visible = false;
    this.grid.visible = false; for (const a of this.actors) if (a.shadow) a.shadow.visible = false;
    const physV = this.physics?.overlay.group.visible ?? false; if (this.physics) this.physics.overlay.group.visible = false;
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
    this.nameLabels = labelsOn;
    this.grid.visible = gV; for (const a of this.actors) if (a.shadow) a.shadow.visible = sV; if (this.floorMesh) this.floorMesh.visible = fV;
    if (this.physics) this.physics.overlay.group.visible = physV;
    this.drawFrame();
  }

  setTurntable(on: boolean) { this.turntable = on; }
  setSpinAngle(rad: number) { this.spin = rad; for (const a of this.actors) this.applyActorYaw(a); }

  // ---- export ----
  get webglCanvas() { return this.renderer.domElement; }
  getCurrentAspect() { return this.exportAspect ?? this.perspCam.aspect; }

  /** Resize the renderer to a full-frame (w,h) export target and pause the live loop so the
   *  caller can drive frames. Returns a restore fn that reinstates the viewport + loop. */
  /** Editing aids that must never reach an exported image: pose nodes, gizmo, outlines, paths, the build grid and ghosts. */
  private editorHelpers(): THREE.Object3D[] {
    const all: (THREE.Object3D | null | undefined)[] = [this.boneOverlay, this.partnerOverlay, this.gripGuide, this.gizmo?.getHelper(), this.tileGrid, this.ghost, this.pairPhys?.ghost,
      ...this.outline.map((o) => o.out), ...this.pathLines.values(), ...this.ghostParts.map((g) => g.mesh)];
    return all.filter((o): o is THREE.Object3D => !!o);
  }
  beginExport(w: number, h: number): () => void {
    const prev = { vw: this.vw, vh: this.vh, rect: this.viewRect, aspect: this.perspCam.aspect, pr: this.renderer.getPixelRatio(), playing: this.playing, turntable: this.turntable, t: this.t, spin: this.spin };
    this.paused = true;
    const physV = this.physics?.overlay.group.visible ?? false; if (this.physics) this.physics.overlay.group.visible = false;
    const helpers = this.editorHelpers().filter((o) => o.visible);
    for (const o of helpers) o.visible = false;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.vw = w; this.vh = h; this.viewRect = null;
    this.perspCam.aspect = w / h;
    this.applyLens();
    this.isoCam.__aspect = w / h; this.orthoCam.__aspect = w / h;
    this.orbit.apply();
    return () => {
      this.renderer.setPixelRatio(prev.pr);
      this.renderer.setSize(prev.vw / prev.pr, prev.vh / prev.pr, false);
      this.perspCam.aspect = prev.aspect; this.perspCam.updateProjectionMatrix();
      this.isoCam.__aspect = prev.aspect; this.orthoCam.__aspect = prev.aspect;
      this.playing = prev.playing; this.turntable = prev.turntable;
      this.t = prev.t; this.spin = prev.spin;
      this.paused = false; this.exportQuality = 'frames';
      if (this.physics) this.physics.overlay.group.visible = physV;
      for (const o of helpers) o.visible = true;
      this.poseAllActors(); this.solveScene();
      this.fit();
    };
  }
  private liveHolds = 0;
  /** Stop the live loop while a batch load adds many survivors, so each step is not queued behind a full crowd render. */
  holdLiveLoop(on: boolean) { this.liveHolds = Math.max(0, this.liveHolds + (on ? 1 : -1)); if (!on && this.liveHolds === 0) { this.poseAllActors(); this.solveScene(); } }
  renderFrame() { this.solveScene(); this.drawFrame(); } // export drives frames via seek()+renderFrame() (the live loop is paused), so re-follow sticky props to the posed bones here, exactly like the live loop does

  /** One-off portrait snapshot (JPEG data-URL) from the Front-35mm preset facing the camera (S),
   *  for a saved-character preview. Restores the live camera, facing and viewport afterwards. */
  snapshotFront(w: number, h: number, bgColor: string): string {
    const cb = this.onCamMode; this.onCamMode = undefined; // don't perturb the UI's camera toggle
    const prev = {
      camera: this.camera, preset: this.preset, camMode: this.camMode, facing: this.actors.map((a) => [a.id, a.facing] as const),
      orbit: { radius: this.orbit.state.radius, theta: this.orbit.state.theta, phi: this.orbit.state.phi, target: this.orbit.state.target.clone(), roll: this.orbit.state.roll },
      lens: this.lensMm,
    };
    const restore = this.beginExport(w, h);        // sets the export aspect first...
    this.blurOff++;
    const others = this.actors.filter((a) => a !== this.active && a.root.visible); // a portrait of one survivor, not of whoever stands in front
    for (const a of others) a.root.visible = false;
    let castBack: number | null = null;
    try {
      this.applyCameraPreset('front');             // ...so the front framing is computed for it
      const prevCast = this.castYaw; this.castYaw = 0;
      for (const a of this.actors) { a.facing = 0; this.applyActorYaw(a); } // S: face the camera
      castBack = prevCast;
      this.drawFrame();
      const cap = document.createElement('canvas'); cap.width = w; cap.height = h;
      const ctx = cap.getContext('2d')!;
      ctx.fillStyle = bgColor; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.webglCanvas, 0, 0, w, h);
      return cap.toDataURL('image/jpeg', 0.72);
    } finally {
      this.blurOff--;
      for (const a of others) a.root.visible = true;
      this.camera = prev.camera; this.preset = prev.preset; this.camMode = prev.camMode; this.lensMm = prev.lens;
      this.orbit.state.radius = prev.orbit.radius; this.orbit.state.theta = prev.orbit.theta; this.orbit.state.phi = prev.orbit.phi; this.orbit.state.roll = prev.orbit.roll;
      this.orbit.setTarget(prev.orbit.target);
      if (castBack != null) this.castYaw = castBack;
      for (const [id, f] of prev.facing) { const a = this.actorById(id); if (a) { a.facing = f; this.applyActorYaw(a); } }
      restore();                                   // reinstates viewport + fit() (uses the restored camera)
      this.onCamMode = cb;
    }
  }

  // Negate: the compass degrees are mirrored east-west relative to three's Y rotation
  // (N/S sit on the axis, so they're unaffected; E/W and diagonals need the flip).
  /** The iso compass turns the whole cast as one, on top of each survivor's own facing, so turning one survivor survives a view change. */
  setFacing(deg: number) { this.castYaw = -deg * Math.PI / 180; for (const a of this.actors) this.applyActorYaw(a); this.emitActors(); }
  /** setFacing for a loaded scene: scenes saved before the compass was separate baked it into every survivor's facing. */
  adoptCompass(deg: number) {
    const r = -deg * Math.PI / 180;
    if (r !== 0 && this.actors.length && this.actors.every((a) => Math.abs(a.facing - r) < 1e-6)) for (const a of this.actors) a.facing = 0;
    this.setFacing(deg);
  }
  private gridWanted = true;
  private castYaw = 0;
  setGridVisible(on: boolean) { this.gridWanted = on; if (!this.floorMesh) this.grid.visible = on; }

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
    if (!tex) { this.grid.visible = this.gridWanted; return; }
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
  // Core.DoPushIsoStuff draws characters at 1.5x vehicle units, and the body here is at raw mesh scale.
  private static readonly VEHICLE_UNIT = 1 / 1.5;
  private vehicleMatOwner = new WeakMap<THREE.Material, THREE.Object3D>();
  private placeSeq = 0;
  private paintBefore: { obj: THREE.Object3D; look: { paint: number[]; skin: number; map: THREE.Texture } } | null = null;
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
  private gizmoFine: { raw: Xform; eff: Xform } | null = null; // a gizmo drag's own result vs the slowed one Ctrl leaves on the prop
  private ctrlHeld = false;
  private propXfBefore: PropState | null = null;
  private gizmoBeforeState: PropState | null = null;  // prop placement state at the start of a gizmo drag (for undo)
  private showGizmo = false;                          // Blender-style: gizmo handles hidden by default (a toggle shows them)
  private stickyDefault = true;                        // new props start sticky-armed (user default)
  private alignDefault = true;                         // new props orient to the surface on attach + preview (user default)
  private lastPointer: { x: number; y: number } | null = null; // last cursor pos over the canvas, the reference point for a modal
  private shapeMap = new Map<string, THREE.Matrix4>(); // per bone: unshaped world -> drawn (body type) world, from the last frame
  private shapeMapBone: string | null = null;
  private fineCursor = { rawX: 0, rawY: 0, x: 0, y: 0 }; // where a node drag thinks the mouse is: Ctrl moves it at a fraction of the real mouse
  private modal: ModalXform | null = null;            // active G/R/S modal transform (follows the mouse, no visible gizmo)
  private plantAnchors = new Map<string, { at: string; target: THREE.Vector3; footQuat: THREE.Quaternion }>(); // a pinned hand/foot that could not reach its spot: the next pin aims for it again (IK-target style)
  private boneModal: { mode: 'move' | 'rotate'; axis: 'view' | 'x' | 'y' | 'z'; bones: string[]; start: Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3; pivot?: { local: THREE.Vector3; world: THREE.Vector3 } }>; centerScreen: { x: number; y: number }; startAngle: number; pins?: ReturnType<CharacterEngine['buildPins']> } | null = null; // G/R modal transform for the selected pose node(s); move rides this.drag, rotate uses start/centerScreen
  private static readonly MODAL_AXIS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) } as const;
  private outline: { src: THREE.Mesh; out: THREE.Mesh }[] = []; // inverted-hull shell mirroring the selected prop
  private outlineMat: THREE.ShaderMaterial | null = null;
  onPropSelect?: (info: { name: string; count: number; texXf: PropXf; sticky: boolean; align: boolean; attached: string | null; attachments: { slot: string; partName: string }[]; vehicle: VehicleInfo | null; xf: PropXfValues } | null) => void;
  onActorWarn?: (msg: string) => void;          // a rejected follow cycle and similar scene-level complaints
  onActors?: (list: ActorInfo[], activeId: string) => void;
  onSceneSelect?: (sel: { actors: string[]; props: number }) => void;
  onSceneFrame?: (frame: number, total: number) => void;
  onMarquee?: (rect: { x: number; y: number; w: number; h: number } | null) => void; // shift-drag selection box in client px, for React to draw
  onPlacementHint?: (target: 'character' | 'held' | 'prop' | 'floor' | null) => void; // live hint while a prop rides the cursor
  onPlacing?: (name: string | null) => void; // the prop item being placed (for the grid thumbnail highlight), null when placed/cancelled
  onModalChange?: (label: string | null) => void; // active modal-transform label for the status readout (e.g. "Move X")
  private cells = new Map<string, Cell>();
  private billboards: THREE.Mesh[] = []; // standing sprites that face the camera each frame
  tileDepth?: (tileName: string) => Promise<THREE.Texture | null>; // the game's per-tile depth image, when game files are available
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
  private overCanvas = false;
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
  // An animation edit only undoes while its own clip is open: its closures write into whichever clip is loaded.
  private animScope(): string | null { return this.editClipKey ? `${this.active.id}|${this.editClipKey}` : null; }
  private inScope(e: HistoryEntry): boolean { return e.kind === 'cells' || !e.scope || e.scope === this.animScope(); }
  private takeLast(stack: HistoryEntry[]): HistoryEntry | null {
    for (let i = stack.length - 1; i >= 0; i--) if (this.inScope(stack[i])) return stack.splice(i, 1)[0];
    return null;
  }
  private emitHistory() { this.editGen++; this.onHistory?.(this.canUndo(), this.canRedo()); }
  canUndo() { return this.undoStack.some((e) => this.inScope(e)); }
  canRedo() { return this.redoStack.some((e) => this.inScope(e)); }
  undo() { const a = this.takeLast(this.undoStack); if (!a) return; this.clearEraseHighlight(); if (a.kind === 'cells') { for (const [k, s] of a.before) this.applyCellSnapshot(k, s); } else a.undo(); this.redoStack.push(a); this.emitHistory(); }
  redo() { const a = this.takeLast(this.redoStack); if (!a) return; this.clearEraseHighlight(); if (a.kind === 'cells') { for (const [k, s] of a.after) this.applyCellSnapshot(k, s); } else a.redo(); this.undoStack.push(a); this.emitHistory(); }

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
      if (this.editMode) { // pose editing owns input: grab a handle to drag; empty space orbits
        const h = e.button === 0 ? this.handleFromHit(e) : null; // other buttons fall through to the camera, even over a handle
        this.editDownEmpty = null; this.editToggleOff = null;
        if (h) {
          if (e.shiftKey) { // shift extends the selection instead of replacing it: add an unselected node, or drop an already-selected one on release
            if (!this.selectedBones.includes(h.bone)) this.selectBones([...this.selectedBones, h.bone]); // newest = primary, so the drag anchors on the node just clicked
            else this.editToggleOff = h.bone;
          } else if (!this.selectedBones.includes(h.bone)) this.selectBone(h.bone); // grabbing a member of a multi-selection keeps it, so the drag edits them all
          this.startDrag(h, e); this.renderer.domElement.style.cursor = 'grabbing';
        } else {
          // Handles always win the pick above (they draw with depthTest off), so a press here is either
          // another survivor's body, our own, or empty space.
          const ph = e.button === 0 && !e.shiftKey ? this.partnerHandleFromHit(e) : null;
          if (ph && this.grabPartnerHandle(ph.bone, e)) return;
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
      if (this.modal) { const f = this.dragPoint(e); this.updateModal(f.x, f.y); return; } // grab/rotate/scale follows the mouse, Ctrl slows it
      if (this.boneModal) { this.dragMove = this.dragPoint(e); return; } // a pose-node G/R modal follows the mouse (coalesced to one update per rendered frame)
      if (this.marquee && (e.buttons & 1)) { // shift-drag: grow the selection box
        if (!this.marquee.moved && Math.hypot(e.clientX - this.marquee.x0, e.clientY - this.marquee.y0) >= 4) this.marquee.moved = true;
        const r = this.renderer.domElement.getBoundingClientRect();
        this.onMarquee?.({ x: Math.min(this.marquee.x0, e.clientX) - r.left, y: Math.min(this.marquee.y0, e.clientY) - r.top, w: Math.abs(e.clientX - this.marquee.x0), h: Math.abs(e.clientY - this.marquee.y0) });
        return;
      }
      if (this.pending) { if (e.pointerType === 'touch' || !(e.buttons & 3)) this.movePending(this.aimClient(e)); return; } // prop rides the cursor
      if (this.editMode) {
        if (this.drag && (e.buttons & 1)) { if (!this.drag.moved) { if (Math.hypot(e.clientX - (this.drag.downX ?? e.clientX), e.clientY - (this.drag.downY ?? e.clientY)) < 3) return; this.drag.moved = true; } this.dragMove = this.dragPoint(e); return; } // grabbing a bone: pose it once it actually moves (a click never keys); coalesced to one update per rendered frame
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
          if (g) { a.pos.set(g.x + this.grabOffset.x, a.pos.y, g.z + this.grabOffset.z); if (this.pairHolderOf(a)) this.adoptPairFromHeld(a); else this.writeDragPos(a); this.applyActorTransform(a); if (a.stickToFloor) { a.root.position.y = this.floorYUnder(a); a.root.updateMatrixWorld(true); } }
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
    canvas.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') this.overCanvas = true; });
    canvas.addEventListener('pointerleave', () => { this.overCanvas = false; this.hovering = false; if (this.ghost) this.ghost.visible = false; this.clearEraseHighlight(); this.eraseHover = null; });
    canvas.addEventListener('pointercancel', (e) => { if (this.propPointers.delete(e.pointerId) && this.touchGesture && this.propPointers.size < 2) this.endTouchGesture(); }); // a cancelled finger commits/ends the gesture cleanly

    canvas.addEventListener('pointerup', (e) => {
      if (this.modal) { if (e.button === 2) this.modalCancel(); else this.modalConfirm(); return; } // the release confirms (or right-click cancels) and nothing else, so the prop stays selected
      if (this.boneModal) { if (this.dragMove) { this.updateBoneModal(this.dragMove.x, this.dragMove.y); this.dragMove = null; } if (e.button === 2) this.cancelBoneModal(); else this.confirmBoneModal(); return; } // apply the final cursor position before confirming (coalescing may have one pending), then release confirms / right-click cancels
      if (this.pending) { // drop the prop where it sits (a click/tap), or right-click to cancel; ahead of pose editing, as on pointerdown
        const d = this.pendingDown; this.pendingDown = null;
        if (e.button === 2) { this.cancelPropPlacement(); return; }
        if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) { if (e.pointerType === 'touch') this.movePending(this.aimClient(e)); this.commitPending(); }
        return;
      }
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
    canvas.addEventListener('contextmenu', (e) => { if (this.brush || this.pending || this.modal || this.editMode) e.preventDefault(); }); // right-click erases / cancels / pans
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
      this.drag.moved = true; this.drag.twisted = true; // scroll-rotate is an edit, so it commits on release
      this.applyTwist(this.bodyBones.get(this.drag.twist ?? this.drag.grab), (e.deltaY < 0 ? 1 : -1) * step * (this.drag.twistDir ?? 1)); // scroll up = tip up; dir locked so continuous scroll never bounces
      this.updateDrag({ clientX: this.fineCursor.x, clientY: this.fineCursor.y }); // re-pin feet/hand so it holds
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
  private async buildProp(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, subMesh?: string | null, wornBone?: string | null): Promise<{ obj: THREE.Object3D; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] }> {
    const mesh = (await glbToGltf(glb)).scene;
    isolateSubMesh(mesh, subMesh); // modular model file (e.g. one FBX of weapon parts): keep only the named part
    const obj = wornBone ? this.wornPropRoot(mesh, wornBone) : mesh;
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
  /** Static clothing is authored in its attach bone's space: wrap it in that bone's bind-pose rotation and
   *  size (from a survivor's skeleton) so a hat comes in upright and life-sized, pivoted on its centre. */
  private wornPropRoot(mesh: THREE.Object3D, boneName: string): THREE.Object3D {
    const root = new THREE.Group();
    root.add(mesh);
    const human = this.actors.find((a) => !a.animal && a.bodyMeshes.length);
    const sm = human?.bodyMeshes[0];
    const i = sm ? sm.skeleton.bones.findIndex((b) => b.name === boneName) : -1;
    if (sm && human && i >= 0) {
      human.root.updateWorldMatrix(true, true);
      const bind = new THREE.Matrix4().copy(human.root.matrixWorld).invert().multiply(sm.matrixWorld).multiply(sm.bindMatrixInverse).multiply(new THREE.Matrix4().copy(sm.skeleton.boneInverses[i]).invert());
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      bind.decompose(p, q, s);
      const rootScale = human.root.getWorldScale(new THREE.Vector3()).x;
      mesh.quaternion.copy(q);
      mesh.scale.setScalar((s.x * rootScale) / this.propMult);
    }
    mesh.updateMatrixWorld(true);
    const c = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
    mesh.position.sub(c);
    return root;
  }
  private async buildVehicle(v: VehicleAsset, paint: number[]): Promise<{ obj: THREE.Object3D; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[]; baseScale: number }> {
    const obj = await assembleVehicle(v, paint, this.lightingObj());
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = [];
    obj.traverse((o) => { const m = o as THREE.Mesh; const uv = m.isMesh ? m.geometry.getAttribute('uv') : null; if (uv) uvMeshes.push({ geo: m.geometry, orig: (uv.array as Float32Array).slice() }); });
    const baseScale = CharacterEngine.VEHICLE_UNIT / this.propMult;
    obj.scale.setScalar(baseScale * this.propMult);
    obj.userData.vehicle = { key: v.key, skin: v.skin, paint: [...paint] } satisfies VehicleInfo;
    obj.userData.propName = v.key;
    this.vehicleMatOwner.set(this.vehicleBodyMats(obj)[0], obj);
    return { obj, uvMeshes, baseScale };
  }
  private vehicleBodyMats(obj: THREE.Object3D): THREE.ShaderMaterial[] {
    const out = new Set<THREE.ShaderMaterial>();
    obj.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined; if (m?.userData?.vehiclePaint) out.add(m); });
    return [...out];
  }
  /** Duplicates share the source's body material; give this vehicle its own before repainting it. */
  private ownVehicleMat(obj: THREE.Object3D): THREE.ShaderMaterial | null {
    const cur = this.vehicleBodyMats(obj)[0]; if (!cur) return null;
    if (this.vehicleMatOwner.get(cur) === obj) return cur;
    const mat = cur.clone(); mat.uniforms.map.value = cur.uniforms.map.value; mat.userData.vehiclePaint = true;
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.material === cur) m.material = mat; });
    this.vehicleMatOwner.set(mat, obj);
    return mat;
  }
  private applyVehicleLook(obj: THREE.Object3D, look: { paint: number[]; skin: number; map: THREE.Texture }) {
    const mat = this.ownVehicleMat(obj); if (!mat) return;
    mat.uniforms.paint.value.set(look.paint[0], look.paint[1], look.paint[2], 1);
    mat.uniforms.map.value = look.map;
    const info = obj.userData.vehicle as VehicleInfo; info.paint = [...look.paint]; info.skin = look.skin;
    const p = this.props.find((r) => r.obj === obj); if (p) this.refreshSel(p);
  }
  private vehicleLook(obj: THREE.Object3D) {
    const info = obj.userData.vehicle as VehicleInfo, mat = this.vehicleBodyMats(obj)[0];
    return { paint: [...info.paint], skin: info.skin, map: mat.uniforms.map.value as THREE.Texture };
  }
  /** Repaint the selected vehicle. A slider drag sends live updates, then one `commit` for the undo entry. */
  setSelectedVehiclePaint(paint: number[], commit: boolean) {
    const o = this.selectedProp; if (!o?.userData.vehicle) return;
    if (!this.paintBefore || this.paintBefore.obj !== o) this.paintBefore = { obj: o, look: this.vehicleLook(o) };
    this.applyVehicleLook(o, { ...this.vehicleLook(o), paint });
    if (!commit) return;
    const before = this.paintBefore.look, after = this.vehicleLook(o);
    this.paintBefore = null;
    if (before.paint.every((x, i) => x === after.paint[i])) return;
    this.pushProp(() => this.applyVehicleLook(o, before), () => this.applyVehicleLook(o, after));
  }
  async setSelectedVehicleSkin(skin: number, texture: Uint8Array | null) {
    const o = this.selectedProp; if (!o?.userData.vehicle) return;
    const map = texture ? await bytesToTexture(texture, false) : this.white();
    const before = this.vehicleLook(o), after = { ...before, skin, map };
    this.applyVehicleLook(o, after);
    this.pushProp(() => this.applyVehicleLook(o, before), () => this.applyVehicleLook(o, after));
  }
  /** Cursor-attach placement for a vehicle: it rides the floor (never a survivor) and the wheel spins it about up. */
  async beginVehiclePlacement(v: VehicleAsset, paint: number[]): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    this.cancelPropPlacement();
    this.selectProp(null);
    const seq = ++this.placeSeq;
    const { obj, uvMeshes, baseScale } = await this.buildVehicle(v, paint);
    if (seq !== this.placeSeq) return; // a later pick superseded this one while it was loading
    this.cancelPropPlacement();
    this.propGroup.add(obj); this.groundProp(obj);
    this.pending = { obj, uvMeshes, baseScale };
    this.pendingSpin = 0; this.pendingBaseQuat.copy(obj.quaternion); this.orbit.enabled = false;
    this.onPlacing?.(v.key);
    if (this.lastPointer) this.movePending({ clientX: this.lastPointer.x, clientY: this.lastPointer.y });
  }
  async addSavedVehicle(v: VehicleAsset, save: PropSave): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    const { obj, uvMeshes, baseScale } = await this.buildVehicle(v, save.vehicle?.paint ?? [0, 0.5, 0.5]);
    const k = CharacterEngine.VEHICLE_UNIT / (save.vehicle?.unit ?? 0.45); // saves without a unit were placed at the old tile-grid size
    const rec = this.placeSavedProp(obj, uvMeshes, baseScale, { ...save, scl: save.scl.map((x) => x * k) });
    if (k !== 1 && !rec.attach) this.groundProp(obj);
  }
  private groundProp(obj: THREE.Object3D) { obj.position.y = 0; obj.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(obj); obj.position.y -= box.min.y; } // base rests on y=0
  private worldFromClient(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    this.setRayClient(e.clientX, e.clientY); // viewRect-aware
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }
  // --- prop undo/redo: each prop action pushes do/undo closures onto the shared history timeline ---
  /** An edit the page keeps itself, such as a linked app's events, as one step on the open clip's undo history. */
  pushAnimEdit(undo: () => void, redo: () => void) { this.pushProp(undo, redo, this.animScope()); }
  private pushProp(undo: () => void, redo: () => void, scope?: string | null) {
    const s = scope ?? undefined;
    this.undoStack.push({ kind: 'props', undo, redo, ...(s ? { scope: s } : {}) });
    if (this.undoStack.length > CharacterEngine.HISTORY_CAP) this.undoStack.shift();
    this.redoStack = this.redoStack.filter((e) => e.kind === 'props' && e.scope !== s); // a new edit ends only its own clip's redo chain
    this.emitHistory();
  }
  private pushAnim(undo: () => void, redo: () => void) { this.pushProp(undo, redo, this.animScope()); }
  /** Records a change made outside the engine, such as dressing, on the shared undo history. */
  pushExternalHistory(undo: () => void, redo: () => void) { this.pushProp(undo, redo, null); }
  private captureXform(o: THREE.Object3D): Xform { return { pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone() }; }
  private applyXform(o: THREE.Object3D, x: Xform) { o.position.copy(x.pos); o.quaternion.copy(x.quat); o.scale.copy(x.scale); o.updateMatrixWorld(true); }
  private sameXform(a: Xform, b: Xform) { return a.pos.equals(b.pos) && a.quat.equals(b.quat) && a.scale.equals(b.scale); }
  private cloneAttach(a: PropAttach | null): PropAttach | null { return a ? { kind: a.kind, boneName: a.boneName, itemName: a.itemName, actorId: a.actorId, targetObj: a.targetObj, offset: a.offset.clone(), charScale: a.charScale } : null; }
  private sameAttach(a: PropAttach | null, b: PropAttach | null) { if (!a && !b) return true; if (!a || !b) return false; return a.kind === b.kind && a.boneName === b.boneName && a.itemName === b.itemName && a.actorId === b.actorId && a.targetObj === b.targetObj && a.offset.equals(b.offset); }
  private capturePropState(p: PlacedProp): PropState { return { kind: 'prop', xform: this.captureXform(p.obj), attach: this.cloneAttach(p.attach) }; }
  private selProps(): PlacedProp[] { return this.selection.filter((o) => o.kind === 'prop').map((o) => (o as { prop: PlacedProp }).prop); }
  selectedActorCount(): number { return this.selActors().length; }
  private selActors(): Actor[] { return this.selection.filter((o) => o.kind === 'actor').map((o) => (o as { actor: Actor }).actor); }
  private sameObj(a: SceneObject, b: SceneObject) { return a.kind === b.kind && (a.kind === 'actor' ? a.actor === (b as { actor: Actor }).actor : a.prop === (b as { prop: PlacedProp }).prop); }
  private inSel(o: SceneObject) { return this.selection.some((x) => this.sameObj(x, o)); }
  /** An actor's authored home position, not root.position: updateSceneTransforms rewrites the root
   *  from this every frame, so a drag that wrote the root would be undone immediately. */
  private objPos(o: SceneObject): THREE.Vector3 { return o.kind === 'actor' ? o.actor.pos : o.prop.obj.position; }
  private setObjPos(o: SceneObject, v: THREE.Vector3, key = false) {
    if (o.kind === 'actor') {
      o.actor.pos.copy(v);
      if (this.pairHolderOf(o.actor)) { if (!this.holderMovesToo()) this.adoptPairFromHeld(o.actor); }
      else if (key) this.writeDragPos(o.actor);
      this.applyActorTransform(o.actor);
    }
    else { o.prop.obj.position.copy(v); if (key) this.writePropDragKey(o.prop); o.prop.obj.updateMatrixWorld(true); }
  }
  private applyActorTransform(a: Actor) { a.root.position.copy(a.pos); this.applyActorYaw(a); a.root.updateMatrixWorld(true); }
  private captureObjState(o: SceneObject): ObjState {
    if (o.kind === 'prop') return this.capturePropState(o.prop);
    const a = o.actor;
    return { kind: 'actor', pos: a.pos.clone(), facing: a.facing, charScale: a.charScale, stick: a.stickToFloor, autoFace: a.autoFace, follow: a.follow ? { ...a.follow, offset: a.follow.offset.clone() } : null, ...(this.pairHolderOf(a) ? { pair: this.pairOffset()! } : {}) };
  }
  private applyObjState(o: SceneObject, st: ObjState) {
    if (o.kind === 'prop' && st.kind === 'prop') { this.applyPropState(o.prop, st); return; }
    if (o.kind !== 'actor' || st.kind !== 'actor') return;
    const a = o.actor;
    a.pos.copy(st.pos); a.facing = st.facing; a.stickToFloor = st.stick; a.autoFace = st.autoFace;
    a.follow = st.follow ? { ...st.follow, offset: st.follow.offset.clone() } : null;
    if (st.pair && this.pairHolderOf(a)) Object.assign(this.pair!, st.pair);
    this.followOrder = null;
    if (a.charScale !== st.charScale) this.withActor(a, () => this.setCharScale(st.charScale));
    this.applyActorTransform(a);
    this.emitActors();
  }
  private sameObjState(a: ObjState, b: ObjState): boolean {
    if (a.kind === 'prop' && b.kind === 'prop') return this.sameXform(a.xform, b.xform) && this.sameAttach(a.attach, b.attach);
    if (a.kind === 'actor' && b.kind === 'actor') return a.pos.equals(b.pos) && a.facing === b.facing && a.charScale === b.charScale && a.stick === b.stick && a.autoFace === b.autoFace && JSON.stringify(a.follow) === JSON.stringify(b.follow) && JSON.stringify(a.pair) === JSON.stringify(b.pair);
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
    if (a.kind === 'held') return (this.actorById(a.actorId) ?? this.actors[0]).held.get(a.itemName || '')?.holder ?? null;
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
      const owner = a.kind !== 'prop' ? (this.actorById(a.actorId) ?? this.actors[0]) : null;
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
    a.charScale = (a.kind !== 'prop' ? this.actorById(a.actorId) : null)?.charScale ?? this.charScale;
  }
  /** Offset that reproduces the prop's current world pose relative to a target (target-local -> prop world). */
  private offsetFrom(target: THREE.Object3D, obj: THREE.Object3D): THREE.Matrix4 {
    target.updateWorldMatrix(true, false); obj.updateMatrixWorld(true);
    return new THREE.Matrix4().copy(target.matrixWorld).invert().multiply(obj.matrixWorld);
  }
  /** What the cursor is over, nearest first: character body / held item / another prop, else the ground plane. */
  private pickSurface(e: { clientX: number; clientY: number }, exclude: THREE.Object3D): SurfacePick | null {
    this.setRayClient(e.clientX, e.clientY); // viewRect-aware
    const bodies: { m: THREE.SkinnedMesh; a: Actor }[] = [];
    for (const a of this.actors) if (a.visible) for (const m of a.bodyMeshes) bodies.push({ m, a });
    const targets: THREE.Object3D[] = bodies.map((b) => b.m);
    const helds: { holder: THREE.Object3D; name: string; a: Actor }[] = [];
    for (const a of this.actors) if (a.visible) for (const [name, h] of a.held) if (h.holder.visible) helds.push({ holder: h.holder, name, a });
    for (const h of helds) targets.push(h.holder);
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
      const held = helds.find((h) => this.isDescendantOf(hit.object, h.holder));
      if (held) {
        const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize() : null;
        return { point: hit.point.clone(), onBody: false, actor: held.a, propRoot: null, heldName: held.name, normal };
      }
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
  private pickHint(pick: SurfacePick | null): 'character' | 'held' | 'prop' | 'floor' | null { return !pick ? null : pick.onBody ? 'character' : pick.heldName ? 'held' : pick.propRoot ? 'prop' : 'floor'; }
  /** Position a prop at a surface pick (optionally surface-aligned) and return the attachment it implies (or null = grounded). */
  private attachFromPick(obj: THREE.Object3D, pick: SurfacePick, align: boolean, preserveOrient = false): PropAttach | null {
    obj.position.copy(pick.point);
    if (!preserveOrient && align && pick.normal) obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pick.normal); // orient +Y to the surface (skipped when the caller already set the final orientation, e.g. a scroll-rotated placement)
    if (!pick.onBody && !pick.propRoot && !pick.heldName) this.groundProp(obj); else obj.updateMatrixWorld(true);
    if (pick.heldName && pick.actor) { const h = pick.actor.held.get(pick.heldName); if (h) return { kind: 'held', itemName: pick.heldName, actorId: pick.actor.id, offset: this.offsetFrom(h.holder, obj), charScale: pick.actor.charScale }; }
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
    if (a.kind === 'prop') return 'another prop';
    const who = this.actors.length > 1 ? (this.actorById(a.actorId)?.name ?? '?') + ' / ' : '';
    if (a.kind === 'held') return `held: ${who}${a.itemName}`;
    return `bone: ${who}${a.boneName}`;
  }
  private propInfo(p: PlacedProp) { const v = p.obj.userData.vehicle as VehicleInfo | undefined; return { name: (p.obj.userData.propName as string) || 'prop', count: this.selection.length,  texXf: { ...p.uvXf }, sticky: p.sticky, align: p.align, attached: this.attachLabel(p.attach), attachments: p.attachSel ? [...p.attachSel.entries()].map(([slot, o]) => ({ slot, partName: o.partName })) : [], vehicle: v ? { key: v.key, skin: v.skin, paint: [...v.paint] } : null, xf: this.propXfOf(p) }; }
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
    this.fineCursor = { rawX: sp.x, rawY: sp.y, x: sp.x, y: sp.y };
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
    const c = this.fineCursor;
    if (m.axis && m.mode === 'move') m.axisT0 = this.axisParam(m.pivot, CharacterEngine.MODAL_AXIS[m.axis], c.x, c.y);
    this.updateModal(c.x, c.y);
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
    if (m.items.length === 1 && m.items[0].o.kind === 'prop') this.refreshSel(m.items[0].o.prop);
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
    this.fineCursor = { rawX: sp.x, rawY: sp.y, x: sp.x, y: sp.y };
    if (mode === 'move') {
      const handle = this.activeHandles().find((h) => h.bone === primary); if (!handle) return;
      this.startDrag(handle, { clientX: sp.x, clientY: sp.y }); // full IK/aim/move drag, incl. co-selected nodes + undo snapshot
      if (!this.drag) return;
      this.boneModal = { mode, axis: 'view', bones: names, start: new Map(), centerScreen: { x: 0, y: 0 }, startAngle: 0 };
    } else {
      const start = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3; pivot?: { local: THREE.Vector3; world: THREE.Vector3 } }>(), pivot = new THREE.Vector3();
      for (const n of names) {
        const b = this.bodyBones.get(n)!, local = this.propPivotLocal(b), world = local ? b.localToWorld(local.clone()) : b.getWorldPosition(new THREE.Vector3());
        start.set(n, { quat: b.quaternion.clone(), pos: b.position.clone(), pivot: local ? { local, world: world.clone() } : undefined });
        pivot.add(world);
      }
      pivot.multiplyScalar(1 / names.length);
      const centerScreen = this.worldToScreen(this.toShaped(primary, pivot.clone()));
      const pins = this.buildPins(this.rotatePinChains(names), names);
      this.dragBefore = this.snapshotEdits([...names, ...pins.flatMap((p) => p.chain)]); // one undo entry for the whole rotate
      this.boneModal = { mode, axis: 'view', bones: names, start, centerScreen, startAngle: Math.atan2(sp.y - centerScreen.y, sp.x - centerScreen.x), pins };
      this.orbit.enabled = false;
      this.emitTwist(this.bodyBones.get(primary), start.get(primary)?.pivot?.world); // show the rotate gizmo right away
    }
    this.onModalChange?.(this.boneModalLabel());
  }
  boneModalAxis(axis: 'x' | 'y' | 'z') {
    const m = this.boneModal; if (!m) return;
    m.axis = m.axis === axis ? 'view' : axis; // pressing the same axis again frees it
    if (m.mode === 'move' && this.drag) this.drag.axisLock = m.axis === 'view' ? undefined : CharacterEngine.MODAL_AXIS[m.axis].clone();
    this.updateBoneModal(this.fineCursor.x, this.fineCursor.y);
    if (m.mode === 'rotate') { const p = m.bones[m.bones.length - 1]; this.emitTwist(this.bodyBones.get(p), m.start.get(p)?.pivot?.world); } // gizmo reflects the newly picked axis
    this.onModalChange?.(this.boneModalLabel());
  }
  private dragPoint(e: { clientX: number; clientY: number; ctrlKey: boolean }): { x: number; y: number } {
    const f = this.fineCursor, k = e.ctrlKey ? 0.2 : 1;
    f.x += (e.clientX - f.rawX) * k; f.y += (e.clientY - f.rawY) * k; f.rawX = e.clientX; f.rawY = e.clientY;
    return { x: f.x, y: f.y };
  }
  private updateBoneModal(cx: number, cy: number) {
    const m = this.boneModal; if (!m) return;
    if (m.mode === 'move') { this.updateDrag({ clientX: cx, clientY: cy }); return; } // exactly the handle drag (IK/aim/move/free)
    const angle = Math.atan2(cy - m.centerScreen.y, cx - m.centerScreen.x) - m.startAngle;
    const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
    const axisDir = m.axis === 'view' ? viewDir : CharacterEngine.MODAL_AXIS[m.axis];
    const sign = m.axis === 'view' ? 1 : (Math.sign(axisDir.dot(viewDir)) || 1); // screen-clockwise stays clockwise
    const qWorld = new THREE.Quaternion().setFromAxisAngle(axisDir, angle * sign);
    for (const n of m.bones) {
      const b = this.bodyBones.get(n)!, st = m.start.get(n)!;
      const pq = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion(); const qLocal = pq.clone().invert().multiply(qWorld).multiply(pq);
      b.position.copy(st.pos); b.quaternion.copy(qLocal).multiply(st.quat); b.updateMatrixWorld(true); // each node spins about its own origin...
      if (st.pivot) this.holdPivot(b, st.pivot.local, st.pivot.world); // ...or a held prop about its item's centre
    }
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    for (const p of m.pins ?? []) this.applyPin(p);
    this.posePropFollow(); this.liveGripFollow(); this.syncEditRigsToBody(); this.updateBoneHighlight();
    const last = m.bones[m.bones.length - 1];
    this.emitTwist(this.bodyBones.get(last), m.start.get(last)?.pivot?.world); // keep the rotate gizmo on the node as it spins
  }
  confirmBoneModal() {
    const m = this.boneModal; if (!m) return;
    this.boneModal = null; this.orbit.enabled = true;
    if (m.mode === 'move') { this.commitDrag(); this.drag = null; this.onTwist?.(null); this.onModalChange?.(null); return; } // commitDrag writes the edit + pushes undo
    this.rigs.bodyRig()?.root.updateMatrixWorld(true); // once, so followPoseOf reads current world matrices
    const gripped = m.bones.find((n) => this.gripHolding(n));
    if (gripped && m.bones.length === 1) { this.dragBefore = null; this.regripFromHand(gripped); this.onTwist?.(null); this.onModalChange?.(null); return; } // a holding hand's rotation is the grip's
    const pinnedEnd = m.bones.length === 1 ? CharacterEngine.CONTACT_DEFS.find((c) => c.end === m.bones[0] && this.contactHolding(c.hand)) : undefined;
    if (pinnedEnd) { this.dragBefore = null; this.reseatContact(pinnedEnd); this.onTwist?.(null); this.onModalChange?.(null); return; }
    const pinned = (m.pins ?? []).flatMap((p) => p.chain);
    this.recordPlantAnchors(m.pins);
    for (const name of [...m.bones, ...pinned]) { const bone = this.bodyBones.get(name), base = this.followPoseOf(name) ?? this.boneBase.get(name); if (!bone || !base) continue; this.writeEdit(name, base.quat.clone().invert().multiply(bone.quaternion), bone.position.clone().sub(base.pos), !m.bones.includes(name)); }
    this.applyBoneOverrides(); this.onBoneEdit?.();
    if (this.dragBefore) { this.pushBoneHistory(this.dragBefore, this.snapshotEdits([...m.bones, ...pinned])); this.dragBefore = null; }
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
  async beginPropPlacement(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, name: string, subMesh?: string | null, wornBone?: string | null): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    this.cancelPropPlacement();
    this.selectProp(null); // clean state while placing: only the hint shows, no stale inspector/gizmo
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh, wornBone);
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
    if (this.pending.obj.userData.vehicle) { this.moveVehiclePending(e); return; }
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
  private moveVehiclePending(e: { clientX: number; clientY: number }) {
    const o = this.pending!.obj, g = this.worldFromClient(e); if (!g) return;
    o.position.copy(g);
    o.quaternion.copy(this.pendingBaseQuat).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.pendingSpin));
    this.groundProp(o);
    this.pendingPick = null;
    this.onPlacementHint?.('floor');
  }
  private commitPending() {
    if (!this.pending) return;
    const dup = this.pending.dup, vehicle = !!this.pending.obj.userData.vehicle;
    const align = dup ? dup.align : vehicle ? false : this.alignDefault;
    const rec: PlacedProp = { id: this.nextPropId(), obj: this.pending.obj, baseScale: this.pending.baseScale, uvMeshes: this.pending.uvMeshes, uvXf: dup ? dup.uvXf : { flipU: false, flipV: false, rot: 0 }, sticky: dup ? dup.sticky : vehicle ? false : this.stickyDefault, align, attach: null };
    // dropped onto the character or another prop: auto-stick + follow, so it lands exactly where you aimed
    const pick = this.pendingPick;
    if (pick && (pick.onBody || pick.propRoot || pick.heldName)) { rec.attach = this.attachFromPick(rec.obj, pick, align, true); rec.sticky = true; } // preserve the placement orientation (align + any scroll rotation) instead of re-aligning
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
      if (dragging) { this.gizmoBeforeState = p ? this.capturePropState(p) : null; this.propDragging = p ? p.obj : null; this.gizmoFine = p ? { raw: this.captureXform(p.obj), eff: this.captureXform(p.obj) } : null; }
      else if (p && this.gizmoBeforeState) {
        this.propDragging = null;
        this.rebakeAttach(p); // re-bake fine-tuned offset
        this.pushPropStateHistory(p, this.gizmoBeforeState, this.capturePropState(p));
        this.gizmoBeforeState = null;
      } else this.propDragging = null;
    });
    g.addEventListener('objectChange', () => {
      const o = this.propDragging, f = this.gizmoFine; if (!o || !f) return;
      const k = this.ctrlHeld ? 0.2 : 1;
      f.eff.pos.addScaledVector(o.position.clone().sub(f.raw.pos), k);
      const dq = o.quaternion.clone().multiply(f.raw.quat.clone().invert());
      f.eff.quat.premultiply(new THREE.Quaternion().slerp(dq, k)).normalize();
      for (const i of [0, 1, 2]) f.eff.scale.setComponent(i, f.eff.scale.getComponent(i) * Math.pow(o.scale.getComponent(i) / (f.raw.scale.getComponent(i) || 1), k));
      f.raw = this.captureXform(o);
      o.position.copy(f.eff.pos); o.quaternion.copy(f.eff.quat); o.scale.copy(f.eff.scale); o.updateMatrixWorld(true);
      const p = this.props.find((r) => r.obj === o); if (p) this.refreshSel(p);
    });
    const ctrl = (e: KeyboardEvent) => { this.ctrlHeld = e.ctrlKey; };
    window.addEventListener('keydown', ctrl); window.addEventListener('keyup', ctrl); window.addEventListener('blur', () => { this.ctrlHeld = false; });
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
    if (this.nameLabels) this.syncNameLabels(); // a rename, add or remove changes which names exist
    this.onActors?.(this.actors.map((a) => this.actorInfo(a)), this.active.id);
  }
  actorInfo(a: Actor): ActorInfo {
    return {
      id: a.id, name: a.name, animal: a.animal ? { ...a.animal } : null, gender: a.gender, scale: a.charScale, heldWorldSize: a.heldWorldSize,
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
  /** An animal is flagged before it becomes active, so the survivor body loader never claims it. */
  addActor(name?: string, animal?: AnimalSpec): Actor {
    const id = 'a' + (++this.actorSeq + 1);
    const a = new Actor(id, name || (animal ? animal.label : 'Survivor ' + (this.actors.length + 1)), this.scene);
    a.animal = animal ? { ...animal } : null;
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
    if (!a.animal && !this.actors.some((x) => x !== a && !x.animal)) return; // a scene always keeps one survivor
    const i = this.actors.indexOf(a); if (i < 0) return;
    const pair = this.pair && (this.pair.holder === a.id || this.pair.held === a.id) ? this.pairConfig() : null;
    const attached = this.props.filter((p) => p.attach && p.attach.kind !== 'prop' && p.attach.actorId === a.id).map((p) => ({ p, attach: this.cloneAttach(p.attach) }));
    const followers = this.actors.filter((x) => x.follow?.targetId === a.id).map((x) => ({ x, follow: x.follow }));
    const wasActive = this.active === a;
    const detach = () => {
      if (this.pair && (this.pair.holder === a.id || this.pair.held === a.id)) this.clearPair();
      for (const { p } of attached) p.attach = null; // its attached props stay where they are
      for (const { x } of followers) x.follow = null;
      const line = this.pathLines.get(a.id);
      if (line) { this.scene.remove(line); line.geometry.dispose(); this.pathLines.delete(a.id); }
      const at = this.actors.indexOf(a); if (at >= 0) this.actors.splice(at, 1);
      this.followOrder = null;
      this.applySelection(this.selection.filter((o) => !(o.kind === 'actor' && o.actor === a)));
      if (this.active === a) this.setActiveActor(this.actors[Math.min(i, this.actors.length - 1)]);
      this.scene.remove(a.root);
      this.dropNameLabel(a);
      this.emitActors();
    };
    const reattach = () => {
      if (this.actors.includes(a)) return;
      this.actors.splice(Math.min(i, this.actors.length), 0, a);
      this.scene.add(a.root);
      for (const { p, attach } of attached) if (this.props.includes(p)) p.attach = this.cloneAttach(attach);
      for (const { x, follow } of followers) if (this.actors.includes(x)) x.follow = follow;
      if (pair) this.restorePair(pair);
      this.followOrder = null;
      this.applyActorTransform(a); this.rebuildPathLine(a); this.syncNameLabels();
      if (wasActive) this.setActiveActor(a);
      this.solveScene(); this.emitActors();
    };
    detach();
    this.pushProp(reattach, detach);
  }

  private nameLabels = false;
  /** Show every survivor's name above their head, in the viewport and in exports. */
  setNameLabels(on: boolean) { this.nameLabels = on; this.syncNameLabels(); }
  private syncNameLabels() {
    for (const a of this.actors) {
      const want = this.nameLabels && !a.animal ? a.name : null;
      if (a.label && a.label.userData.text !== want) this.dropNameLabel(a);
      if (want && !a.label) a.label = this.makeNameLabel(want);
    }
  }
  private dropNameLabel(a: Actor) {
    if (!a.label) return;
    this.scene.remove(a.label);
    a.label.material.map?.dispose(); a.label.material.dispose();
    a.label = null;
  }
  private makeNameLabel(text: string): THREE.Sprite {
    const c = document.createElement('canvas'), ctx = c.getContext('2d')!, font = '600 44px system-ui, sans-serif';
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 28, h = 64;
    c.width = w; c.height = h;
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.strokeText(text, w / 2, h / 2);
    ctx.fillStyle = '#fff'; ctx.fillText(text, w / 2, h / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true }));
    const height = 0.075;
    sprite.scale.set(height * w / h, height, 1);
    sprite.renderOrder = 10000; // drawn over the crowd, so back-row names stay readable
    sprite.userData.text = text;
    this.scene.add(sprite);
    return sprite;
  }
  private placeNameLabels() {
    for (const a of this.actors) {
      if (!a.label) continue;
      const head = a.bodyMeshes[0]?.skeleton.bones.find((b) => b.name === 'Bip01_Head');
      a.label.visible = a.visible && !!head;
      if (!head) continue;
      a.label.position.setFromMatrixPosition(head.matrixWorld);
      a.label.position.y += 0.3 * a.charScale;
      a.label.updateMatrixWorld();
    }
  }
  setActiveActor(a: Actor) {
    if (!this.actors.includes(a)) return;
    if (this.loadDepth > 0) { this.pendingActive = a === this.active ? null : a; return; } // a load owns the active slot until it finishes
    if (a === this.active) return;
    this.active = a;
    if (this.editMode) this.retargetEditTo(a);
    else if (this.previewActive()) {
      if (this.bodyBones.size) this.restoreBase(); else this.buildBoneMap();
      this.rigs.setTime(this.rigs.time()); this.captureBoneBase(); this.applyBoneOverrides();
    }
    this.refreshRingColors();
    this.emitHistory();
    this.onClipName?.(a.editClipName ?? '');
    this.onBoneSelect?.(a.selectedBones);
    this.onDressState?.({ worn: a.dressWorn, shown: a.dressVisibleNow() });
    this.onEditState?.({ active: this.editMode, clip: a.editClipName, editable: !!a.editText && !a.animal, bones: this.editMode ? this.handleList().map((h) => h.bone) : [] });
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
    if (this.pairHolderOf(a)) { a.pos.set(x, y, z); this.adoptPairFromHeld(a); this.solveScene(); this.emitActors(); return; }
    if (a.posKeys.length) { this.setPosKey(a, Math.round(this.t * this.fps), new THREE.Vector3(x, y, z)); this.solveScene(); this.emitActors(); return; }
    a.pos.set(x, y, z); this.solveScene(); this.emitActors();
  }
  setActorFacingDeg(id: string, deg: number) {
    const a = this.actorById(id); if (!a) return;
    a.facing = -deg * Math.PI / 180;
    if (this.pairHolderOf(a)) this.adoptPairFromHeld(a);
    this.solveScene(); this.emitActors();
  }
  setActorStick(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.stickToFloor = on; this.solveScene(); this.emitActors(); }
  /** Move many survivors at once (a crowd re-arrange): one solve and one notify instead of one per survivor. */
  arrangeActors(list: { id: string; pos: [number, number, number]; facing: number; stick?: boolean }[]) {
    for (const v of list) {
      const a = this.actorById(v.id);
      if (!a || a.posKeys.length) continue; // a keyed survivor follows its path; leave it alone
      a.pos.set(v.pos[0], v.pos[1], v.pos[2]); a.facing = v.facing;
      if (v.stick != null) a.stickToFloor = v.stick;
      this.applyActorTransform(a);
    }
    this.solveScene(); this.emitActors();
  }
  setActorAutoFace(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.autoFace = on; this.solveScene(); this.emitActors(); }
  setActorClipTiming(id: string, start: number, speed: number, loop: boolean) {
    const a = this.actorById(id); if (!a) return;
    a.startOffset = start; a.clipSpeed = Math.max(0.05, speed); a.clipLoop = loop;
    a.rigs.setLoop(loop); a.finished = false;
    this.emitActors();
  }
  actorClipTiming(id: string): { start: number; speed: number; loop: boolean } | null {
    const a = this.actorById(id); return a ? { start: a.startOffset, speed: a.clipSpeed, loop: a.clipLoop } : null;
  }
  /** One undo step for a timing change already applied live (a drag on the timeline, a field edit). */
  commitClipTiming(id: string, before: { start: number; speed: number; loop: boolean }) {
    const a = this.actorById(id); if (!a) return;
    const after = { start: a.startOffset, speed: a.clipSpeed, loop: a.clipLoop };
    if (after.start === before.start && after.speed === before.speed && after.loop === before.loop) return;
    const set = (v: typeof after) => { const x = this.actorById(id); if (x) this.setActorClipTiming(id, v.start, v.speed, v.loop); };
    this.pushProp(() => set(before), () => set(after));
  }
  actorSeqSig(id: string): string | null { return this.actorById(id)?.seqSig ?? null; }
  /** A saved pose was renamed: sequences that use it follow, and still count as built. */
  renameSavedPoseRefs(from: string, to: string) {
    for (const a of this.actors) {
      let hit = false;
      for (const e of a.sequence) if (e.savedName === from) { e.savedName = to; if (e.name === from) e.name = to; hit = true; }
      if (hit && a.seqSig) {
        try { a.seqSig = JSON.stringify((JSON.parse(a.seqSig) as unknown[][]).map((r) => (r[1] === from ? [r[0], to, r[2], r[3]] : r))); } catch { a.seqSig = null; }
      }
    }
    this.emitActors();
  }
  actorSequence(id: string): SeqEntry[] { return this.actorById(id)?.sequence.map((e) => ({ ...e })) ?? []; }
  setActorSequence(id: string, entries: SeqEntry[]) {
    const a = this.actorById(id); if (!a) return;
    const before = a.sequence.map((e) => ({ ...e })), after = entries.map((e) => ({ ...e }));
    const set = (v: SeqEntry[]) => { const x = this.actorById(id); if (x) { x.sequence = v.map((e) => ({ ...e })); this.emitActors(); } };
    set(after);
    this.pushProp(() => set(before), () => set(after));
  }
  /** target '' clears the constraint. offset is in the TARGET's facing space, so "behind" stays behind. */
  setActorFollow(id: string, cfg: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null) {
    const a = this.actorById(id); if (!a) return;
    const p = this.pair;
    if (cfg?.target && p && (p.held === id || (p.holder === id && cfg.target === p.held))) this.clearPair(); // a follow would fight the pair, or loop through it
    a.follow = cfg && cfg.target ? { targetId: cfg.target, boneName: cfg.bone, offset: new THREE.Vector3(...cfg.offset), lagFrames: Math.max(0, cfg.lag) } : null;
    this.followOrder = null;
    this.solveScene(); // resolve where everyone now stands, so the panel reports it rather than last frame
    this.emitActors();
  }
  /** A flat ring under the feet. The prop outline shader has no skinning, so a hull shell on a
   *  SkinnedMesh would render in bind pose: a T-posed ghost beside the animating body. */
  // --- grapple pair ---------------------------------------------------------------------------------
  private pairHolderOf(a: Actor): Actor | null {
    const p = this.pair; if (!p || a.id !== p.held) return null;
    const h = this.actorById(p.holder);
    return h && h !== a ? h : null;
  }
  private pairPartnerOf(a: Actor): Actor | null {
    const p = this.pair; if (!p) return null;
    const id = a.id === p.holder ? p.held : a.id === p.held ? p.holder : null;
    const b = id ? this.actorById(id) : null;
    return b && b !== a ? b : null;
  }
  private pairOffset(): PairOffset | null { const p = this.pair; return p ? { right: p.right, fwd: p.fwd, yaw: p.yaw } : null; }
  /** Which local X sign a body's right shoulder sits on, so "right" means the survivor's own right however the rig is mirrored. */
  private rightSign(a: Actor): number {
    const root = a.rigs.bodyRig()?.root; if (!root) return -1;
    const known = this.rightSide.get(root); if (known) return known;
    const r = root.getObjectByName('Bip01_R_UpperArm'), l = root.getObjectByName('Bip01_L_UpperArm');
    if (!r || !l) return -1;
    a.root.updateMatrixWorld(true);
    const inv = a.root.matrixWorld.clone().invert();
    const x = new THREE.Vector3().setFromMatrixPosition(r.matrixWorld).applyMatrix4(inv).x - new THREE.Vector3().setFromMatrixPosition(l.matrixWorld).applyMatrix4(inv).x;
    const s = x >= 0 ? 1 : -1;
    this.rightSide.set(root, s);
    return s;
  }
  private holderMovesToo(): boolean {
    const id = this.pair?.holder; if (!id) return false;
    const has = (list: { o: SceneObject }[] | null | undefined) => !!list?.some((it) => it.o.kind === 'actor' && it.o.actor.id === id);
    return has(this.modal?.items) || has(this.dragGroup) || has(this.touchGesture?.items);
  }
  /** Re-derive the pair offset from where the held survivor was just put (a.pos, a.facing in world). */
  private adoptPairFromHeld(a: Actor) {
    const p = this.pair, h = this.pairHolderOf(a); if (!p || !h) return;
    const hy = h.root.rotation.y, s = this.rightSign(h), T = CharacterEngine.TILES_PER_UNIT;
    const d = a.pos.clone().sub(h.root.position).applyAxisAngle(UP_AXIS, -hy);
    p.right = +(s * d.x * T).toFixed(4);
    p.fwd = +(d.z * T).toFixed(4);
    p.yaw = +normDeg(s * (a.facing + this.spin + this.castYaw - hy) * 180 / Math.PI).toFixed(2);
  }
  static pairToGame(o: PairOffset): GrappleOffset {
    const y = o.yaw * Math.PI / 180, c = Math.cos(y), s = Math.sin(y);
    if (Math.abs(c) > 0.05) { const forward = o.fwd / c; return { forward, side: o.right - forward * s, yaw: o.yaw, exact: true }; }
    const forward = Math.abs(s) > 1e-6 ? o.right / s : 0; // turned side-on, forward runs along the holder's right: nothing reaches ahead or behind
    return { forward, side: 0, yaw: o.yaw, exact: Math.abs(o.fwd) < 0.01 };
  }
  static gameToPair(g: { forward: number; side: number; yaw: number }): PairOffset {
    const y = g.yaw * Math.PI / 180;
    return { right: g.forward * Math.sin(y) + g.side, fwd: g.forward * Math.cos(y), yaw: g.yaw };
  }
  pairState(): PairInfo | null {
    const p = this.pair; if (!p) return null;
    const h = this.actorById(p.holder), d = this.actorById(p.held); if (!h || !d) return null;
    const hs = h.rigs.clip ? this.editSpanSec(h) / Math.max(1e-6, h.clipSpeed) : 0, ds = d.rigs.clip ? this.editSpanSec(d) : 0;
    return { ...p, holderName: h.name, heldName: d.name, game: CharacterEngine.pairToGame(p), holderClip: h.editClipName, heldClip: d.editClipName, stretch: hs > 1e-6 && ds > 1e-6 ? hs / ds : null };
  }
  canPair(holderId: string, heldId: string): boolean {
    const h = this.actorById(holderId), d = this.actorById(heldId);
    return !!h && !!d && h !== d && !h.animal && !d.animal;
  }
  /** Link two survivors as a grapple pair. The held one keeps standing where it is: the offset is read from the current placement. */
  setPair(holderId: string, heldId: string, offset?: PairOffset) {
    if (!this.canPair(holderId, heldId)) return;
    const before = this.pair ? { ...this.pair } : null;
    const h = this.actorById(holderId)!, d = this.actorById(heldId)!;
    if (h.follow?.targetId === d.id) h.follow = null;
    d.follow = null;
    this.updateSceneTransforms();
    d.pos.copy(d.root.position); d.facing = d.root.rotation.y - this.spin - this.castYaw;
    this.pair = { holder: h.id, held: d.id, right: 0, fwd: 0, yaw: 0 };
    if (offset) Object.assign(this.pair, offset); else this.adoptPairFromHeld(d);
    this.pairChanged(before);
  }
  /** A saved pair, put back as it was: no undo entry, since loading a scene is not an edit. */
  restorePair(cfg: PairCfg | null) {
    this.pair = cfg && this.canPair(cfg.holder, cfg.held) ? { holder: cfg.holder, held: cfg.held, right: cfg.right, fwd: cfg.fwd, yaw: cfg.yaw } : null;
    if (this.pair) { const d = this.actorById(this.pair.held)!; d.follow = null; }
    this.followOrder = null;
    this.solveScene();
    if (this.editMode) this.buildPartnerOverlay();
    this.emitActors();
  }
  pairConfig(): PairCfg | null { return this.pair ? { ...this.pair } : null; }
  clearPair() {
    const p = this.pair; if (!p) return;
    const before = { ...p }, d = this.actorById(p.held);
    if (d) { this.updateSceneTransforms(); d.pos.copy(d.root.position); d.facing = d.root.rotation.y - this.spin - this.castYaw; }
    this.pair = null;
    this.pairChanged(before);
  }
  /** Swap who holds whom. Both stay put; the offset is re-read from the new holder's side. */
  swapPair() {
    const p = this.pair; if (!p) return;
    this.setPair(p.held, p.holder);
  }
  setPairOffset(patch: Partial<PairOffset>) {
    const p = this.pair; if (!p) return;
    const before = { ...p };
    if (patch.right != null && Number.isFinite(patch.right)) p.right = patch.right;
    if (patch.fwd != null && Number.isFinite(patch.fwd)) p.fwd = patch.fwd;
    if (patch.yaw != null && Number.isFinite(patch.yaw)) p.yaw = normDeg(patch.yaw);
    this.pairChanged(before);
  }
  /** Type the game's own numbers (a GrappleOffsets record) instead of the holder-frame ones. */
  setPairGame(patch: Partial<{ forward: number; side: number; yaw: number }>) {
    const p = this.pair; if (!p) return;
    const g = { ...CharacterEngine.pairToGame(p), ...patch };
    this.setPairOffset(CharacterEngine.gameToPair(g));
  }
  /** Bake both halves of the pair to .x under the given AnimationSet names. An unedited half is its source clip, renamed. */
  exportPairFiles(names: { holder: string; held: string }): { files: { role: 'holder' | 'held'; name: string; text: string; bones: number }[]; errors: string[] } {
    const p = this.pair, files: { role: 'holder' | 'held'; name: string; text: string; bones: number }[] = [], errors: string[] = [];
    if (!p) return { files, errors: ['no pair'] };
    for (const role of ['holder', 'held'] as const) {
      const a = this.actorById(p[role]), want = names[role].trim().replace(/[^A-Za-z0-9_]/g, '_');
      if (!a) { errors.push(`the ${role} survivor is gone`); continue; }
      if (!want) { errors.push(`${a.name}: give the clip a name`); continue; }
      this.withActor(a, () => {
        if (!this.editText) { errors.push(`${a.name}: ${a.editClipName ? "its clip isn't an .x, fbx or glb file" : 'no clip is loaded'}`); return; }
        this.syncCurrentToProject();
        const baked = this.bakeEdits(want);
        if (baked) { files.push({ role, ...baked }); return; }
        const setName = this.editSetName();
        files.push({ role, name: want, text: setName && setName !== want ? renameSet(this.editText, setName, want).text : this.editText, bones: 0 });
      });
    }
    this.poseAllActors(); this.solveScene();
    return { files, errors };
  }
  /** Extend or trim the held clip to the holder's length, so the game plays it at its own speed instead of stretched. */
  matchHeldLength(): boolean {
    const p = this.pair, h = p && this.actorById(p.holder), d = p && this.actorById(p.held);
    if (!h || !d || !h.rigs.clip || !d.rigs.clip || !d.editText) return false;
    const want = this.editSpanSec(h) / Math.max(1e-6, h.clipSpeed);
    this.withActor(d, () => {
      const [lo, oh] = this.origTickRange(), dur = this.rigs.duration();
      if (dur <= 1e-6 || oh <= lo) return;
      const end = Math.round(lo + want * (oh - lo) / dur);
      this.setClipEnd(Math.abs(end - this.scaledEnd()) <= 1 ? null : end);
    });
    this.seekScene(this.t * this.fps);
    return true;
  }
  private pairChanged(before: PairCfg | null) {
    const after = this.pair ? { ...this.pair } : null;
    this.followOrder = null;
    for (const a of this.actors) a.finished = false;
    this.solveScene();
    if (this.editMode) this.buildPartnerOverlay();
    this.emitActors();
    this.onProjectChange?.();
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const land = (v: PairCfg | null) => { this.pair = v ? { ...v } : null; this.followOrder = null; this.solveScene(); if (this.editMode) this.buildPartnerOverlay(); this.emitActors(); this.onProjectChange?.(); };
    this.pushProp(() => land(before), () => land(after));
  }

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
    if (i >= 0) p.posKeys[i] = { ...copyCurve(p.posKeys[i]), f, pos: p.obj.position.clone() };
    else { p.posKeys.push({ f, pos: p.obj.position.clone() }); p.posKeys.sort((x, y) => x.f - y.f); }
  }
  setPosKey(a: Actor, frame: number, pos: THREE.Vector3) {
    const i = a.posKeys.findIndex((k) => k.f === frame);
    if (i >= 0) a.posKeys[i] = { ...copyCurve(a.posKeys[i]), f: frame, pos };
    else { a.posKeys.push({ f: frame, pos }); a.posKeys.sort((x, y) => x.f - y.f); }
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
    dst.sequence = src.sequence.map((e) => ({ ...e, key: `${e.key}c` }));
    dst.posKeys = src.posKeys.map((k) => ({ ...copyCurve(k), f: k.f, pos: k.pos.clone() }));
    this.applyActorTransform(dst); this.rebuildPathLine(dst); this.emitActors();
  }
  activeHasBody() { return !!this.rigs.bodyRig(); }
  /** Drop any body load still running for the active survivor (it would land after a newer decision). */
  cancelBodyLoad() { this.active.bodySeq++; }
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
  private propXfOf(p: PlacedProp): PropXfValues {
    const o = p.obj, e = new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ'), base = p.baseScale * this.propMult;
    return { pos: o.position.toArray() as Vec3T, rot: [e.x, e.y, e.z].map((r) => r * 180 / Math.PI) as Vec3T, scale: o.scale.toArray().map((s) => s / base) as Vec3T };
  }
  /** Wraps a drag or wheel burst on the transform fields in one undo step. */
  propXfBatch(on: boolean) {
    const p = this.selProps().length === 1 ? this.selProps()[0] : null;
    if (on) { this.propXfBefore = p ? this.capturePropState(p) : null; return; }
    if (p && this.propXfBefore) { this.rebakeAttach(p); this.pushPropStateHistory(p, this.propXfBefore, this.capturePropState(p)); }
    this.propXfBefore = null;
  }
  /** Set one transform value of the single selected prop: position, rotation in degrees, or size where 1 is as placed. */
  setSelectedPropXf(kind: 'pos' | 'rot' | 'scale', i: number, v: number) {
    const sel = this.selProps(); if (sel.length !== 1 || !Number.isFinite(v)) return;
    const p = sel[0], o = p.obj, before = this.propXfBefore ? null : this.capturePropState(p);
    if (kind === 'pos') o.position.setComponent(i, v);
    else if (kind === 'rot') { const e = new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ'), a = [e.x, e.y, e.z]; a[i] = v * Math.PI / 180; o.quaternion.setFromEuler(new THREE.Euler(a[0], a[1], a[2], 'YXZ')); }
    else o.scale.setComponent(i, Math.max(0.01, v) * p.baseScale * this.propMult);
    o.updateMatrixWorld(true);
    if (before) { this.rebakeAttach(p); this.pushPropStateHistory(p, before, this.capturePropState(p)); }
    this.refreshSel(p);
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
        : p.attach.kind === 'held' ? { kind: 'held', itemName: p.attach.itemName ?? '', actorId: p.attach.actorId, offset: p.attach.offset.toArray() }
        : { kind: 'prop', targetId: idOf(p.attach.targetObj), offset: p.attach.offset.toArray() },
      attachments: p.attachSel ? [...p.attachSel.entries()].map(([slot, o]) => ({ slot, partName: o.partName })) : [],
      ...(p.obj.userData.vehicle ? { vehicle: { skin: (p.obj.userData.vehicle as VehicleInfo).skin, paint: [...(p.obj.userData.vehicle as VehicleInfo).paint], unit: CharacterEngine.VEHICLE_UNIT } } : {}),
    }));
  }
  /** Rebuild one saved prop. Call relinkPropAttachments() once after loading them all (for prop->prop sticky). */
  async addSavedProp(input: SavedPropInput): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    const { glb, texture, subMesh, baseScale, save, attachments, wornBone } = input;
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh, wornBone);
    const rec = this.placeSavedProp(obj, uvMeshes, baseScale, save);
    for (const a of attachments) await this.mountPropPart(rec, a.slot, a.option);
  }
  private placeSavedProp(obj: THREE.Object3D, uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[], baseScale: number, save: PropSave): PlacedProp {
    obj.userData.propName = save.item;
    obj.position.fromArray(save.pos); obj.quaternion.fromArray(save.quat); obj.scale.fromArray(save.scl); obj.updateMatrixWorld(true);
    this.propGroup.add(obj);
    const rec: PlacedProp = { id: save.id, obj, baseScale, uvMeshes, uvXf: { ...save.uvXf }, sticky: save.sticky, align: save.align, attach: null };
    if (save.uvXf.flipU || save.uvXf.flipV || save.uvXf.rot) this.applyUvXf(uvMeshes, rec.uvXf);
    this.props.push(rec);
    const n = parseInt(save.id.replace(/\D/g, ''), 10); if (n > this.propSeq) this.propSeq = n; // don't reuse a loaded id
    // A v1 save has no actorId: it predates multiple survivors, so it belongs to the first one.
    if (save.attach?.kind === 'bone') { const owner = this.actorById(save.attach.actorId) ?? this.actors[0]; rec.attach = { kind: 'bone', boneName: save.attach.boneName, actorId: owner.id, offset: new THREE.Matrix4().fromArray(save.attach.offset), charScale: owner.charScale }; }
    else if (save.attach?.kind === 'held') { const owner = this.actorById(save.attach.actorId) ?? this.actors[0]; rec.attach = { kind: 'held', itemName: save.attach.itemName, actorId: owner.id, offset: new THREE.Matrix4().fromArray(save.attach.offset), charScale: owner.charScale }; }
    else if (save.attach?.kind === 'prop') { rec.attach = { kind: 'prop', targetObj: null, offset: new THREE.Matrix4().fromArray(save.attach.offset), charScale: this.charScale }; this.pendingPropLinks.push({ rec, targetId: save.attach.targetId }); }
    return rec;
  }
  /** After a batch of addSavedProp, wire each prop->prop sticky-attach to its target by id (drop if missing). */
  relinkPropAttachments() {
    for (const link of this.pendingPropLinks) {
      const target = this.props.find((r) => r.id === link.targetId);
      if (target && link.rec.attach) link.rec.attach.targetObj = target.obj; else link.rec.attach = null;
    }
    this.pendingPropLinks = [];
  }
  /** Standing tiles face the camera; in the iso view each also writes its per-pixel depth from its square's corners. */
  private updateBillboards() {
    const q = this.camera.quaternion, iso = this.camera === this.isoCam, T = CharacterEngine.TILE, H = CharacterEngine.LEVEL_H;
    for (const m of this.billboards) {
      m.quaternion.copy(q);
      const u = (m.material as THREE.Material).userData.tileDepth; if (!u) continue;
      u.tileDepthOn.value = iso ? 1 : 0;
      u.tileNear.value.set(m.position.x + T / 2, m.position.y + H, m.position.z + T / 2);
      u.tileFar.value.set(m.position.x - T / 2, m.position.y, m.position.z - T / 2);
    }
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
  private makeBillboard(tex: THREE.Texture, fullW: number, fullH: number, anchor: number, opacity = 1, name?: string): THREE.Mesh {
    const w = fullW * CharacterEngine.OBJ_PX, h = fullH * CharacterEngine.OBJ_PX;
    const geo = new THREE.PlaneGeometry(w, h);
    geo.translate(0, h * (0.5 - anchor), 0); // the sprite's cell origin sits at the mesh origin (the cell)
    const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, transparent: true, opacity, depthWrite: opacity >= 1 });
    mat.color.setScalar(this.light.ambient);
    const m = new THREE.Mesh(geo, mat); m.userData.billboard = true;
    m.renderOrder = opacity >= 1 ? 5 : 6; // above floors/rugs; ghost (6) above placed sprites (5)
    if (name && fullW === 128 && fullH === 256 && this.tileDepth) this.tileDepth(name).then((d) => { if (d) this.useTileDepth(mat, d); });
    return m;
  }
  /** One level's height in world units: sqrt(6) squares in the game's iso space. */
  private static readonly LEVEL_H = CharacterEngine.TILE * Math.sqrt(6);
  /** Per-pixel depth for a standing sprite in the iso view (the game's tileWithDepth shader): 0 at the square's top
   *  south-east corner to 1 at its floor north-west corner, so a chair back covers the body and its seat does not. */
  private useTileDepth(mat: THREE.MeshBasicMaterial, depth: THREE.Texture) {
    const u = { tileDepthMap: { value: depth }, tileDepthOn: { value: 0 }, tileNear: { value: new THREE.Vector3() }, tileFar: { value: new THREE.Vector3() } };
    mat.userData.tileDepth = u;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'uniform vec3 tileNear;\nuniform vec3 tileFar;\nvarying float vDepthNear;\nvarying float vDepthFar;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  vec4 tn = projectionMatrix * viewMatrix * vec4(tileNear, 1.0), tf = projectionMatrix * viewMatrix * vec4(tileFar, 1.0);
  vDepthNear = tn.z / tn.w * 0.5 + 0.5; vDepthFar = tf.z / tf.w * 0.5 + 0.5;`);
      sh.fragmentShader = 'uniform sampler2D tileDepthMap;\nuniform float tileDepthOn;\nvarying float vDepthNear;\nvarying float vDepthFar;\n' + sh.fragmentShader.replace(/}\s*$/, `  if (tileDepthOn > 0.5) {
    float d = texture2D(tileDepthMap, vMapUv).r;
    if (d <= 0.0) discard;
    gl_FragDepth = mix(vDepthNear, vDepthFar, d);
  } else gl_FragDepth = gl_FragCoord.z;
}`);
    };
    mat.customProgramCacheKey = () => 'tile-depth';
    mat.needsUpdate = true;
  }
  // Add one standing sprite (wall/furniture) to a cell: re-placing the SAME tile replaces its own copy
  // (no z-fighting duplicate), a DIFFERENT one stacks. Furniture stacks (a lamp on a table); later items get
  // a higher renderOrder so they draw over earlier ones at the same near-equal depth.
  private addObjectMesh(gx: number, gy: number, tex: THREE.Texture, fullW: number, fullH: number, name: string | undefined, slot: 'wall' | 'furniture') {
    const key = `${gx},${gy}`; this.snapshotCell(key);
    let cell = this.cells.get(key); if (!cell) { cell = { walls: [], furniture: [] }; this.cells.set(key, cell); }
    const m = this.makeBillboard(tex, fullW, fullH, CharacterEngine.OBJ_ANCHOR, 1, name);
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
      this.ghost = b.kind === 'object' ? this.makeBillboard(b.tex, b.fullW ?? 128, b.fullH ?? 256, CharacterEngine.OBJ_ANCHOR, 0.55, b.name)
        : this.flatQuad(b.tex, b.kind === 'rug' ? 0.005 : 0.003, 3, 0.6);
      if (b.kind === 'object') this.billboards.push(this.ghost);
      this.tileGroup.add(this.ghost);
      // multi-tile brush: a translucent preview for each sibling sprite too
      if (b.kind === 'object' && b.parts) for (const p of b.parts) {
        const g = this.makeBillboard(p.tex, p.fullW, p.fullH, CharacterEngine.OBJ_ANCHOR, 0.55, p.name);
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
    this.camAt = NaN;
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
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), hf = this.holdFrom(), dur = this.rigs.duration();
    const tick = lo + Math.max(0, Math.min(1, frac)) * (hi - lo);
    const af = se > lo ? Math.min(1, (Math.min(tick, hf) - lo) / (se - lo)) : 0; // ticks past the vanilla end (extend) or a freeze hold there
    if (posing) this.restoreBase();
    this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6))); // clamp under duration so a looping action never wraps to 0
    this.holdTick = tick > hf ? Math.min(tick, hi) : null; // scrubbed into the hold: remember where, since the action time saturates there
    if (posing) { if (this.editMode) this.liveEdits.clear(); this.captureBoneBase(); this.applyBoneOverrides(); }
  }
  /** Pose the rig at edit tick `tick` for off-screen sampling (bake, mirror): the same mapping as seekClip, extended
   *  hold included, but without dropping live edits or notifying the UI. */
  private poseAtTick(tick: number): void {
    const [lo] = this.clipTickRange(), se = this.scaledEnd(), hf = this.holdFrom(), dur = this.rigs.duration();
    const af = se > lo ? Math.min(1, (Math.min(tick, hf) - lo) / (se - lo)) : 0;
    this.restoreBase(); this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6)));
    this.holdTick = tick > hf ? tick : null;
    this.captureBoneBase(); this.applyBoneOverrides();
  }
  private samplingState() { const sec = this.rigs.time(), hold = this.holdTick; return () => { this.restoreBase(); this.rigs.setTime(sec); this.holdTick = hold; this.captureBoneBase(); }; }
  /** Move the scrub bar to a specific edit-timeline tick (dopesheet click). */
  seekTick(tick: number) { const [lo, hi] = this.clipTickRange(); this.seekClip(hi > lo ? (tick - lo) / (hi - lo) : 0); this.solveScene(); this.onFrame?.(this.rigs.time(), this.rigs.duration()); }
  private pausePlayback() { if (this.playing || this.finished) { this.playing = false; this.finished = false; this.onPlaying?.(false); } } // stepping/seeking always pauses first
  /** Step one frame along the clip's frame grid (dir < 0 back, > 0 forward). Pauses playback. */
  stepFrame(dir: number) {
    const [lo, hi] = this.clipTickRange(), fc = this.clipFramesUnfiltered().length;
    const step = fc > 1 ? (this.scaledEnd() - lo) / (fc - 1) : Math.max(1, hi - lo); // tick interval between frames (retime-aware)
    const idx = Math.round((this.snapTick(this.currentTick()) - lo) / step);
    this.pausePlayback();
    this.seekActiveTick(Math.round(Math.max(lo, Math.min(hi, lo + (idx + (dir < 0 ? -1 : 1)) * step))));
  }
  /** Jump to the first or last frame of the clip. Pauses playback. */
  seekClipEdge(end: boolean) { const [lo, hi] = this.clipTickRange(); this.pausePlayback(); this.seekActiveTick(end ? hi : lo); }
  /** Put the active survivor on `tick` by moving the master playhead, so every other survivor stays in step. */
  private seekActiveTick(tick: number) {
    if (this.editMode) this.liveEdits.clear();
    this.seekScene(this.sceneTimeOfTick(this.active, tick) * this.fps);
    this.onFrame?.(this.rigs.time(), this.rigs.duration());
  }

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
    this.dropPhysics();
    this.clearPairPhysics();
    this.orbit.dispose();
    this.lensBlur?.dispose();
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
    // Mod files can carry a leftover helper (an "Icosphere") beside the skinned garment; at the file's 100x
    // unit scale it renders as a 200 m ball. The game draws only the skinned mesh, so drop the rest.
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    if (meshes.some((m) => (m as THREE.SkinnedMesh).isSkinnedMesh)) for (const m of meshes) if (!(m as THREE.SkinnedMesh).isSkinnedMesh) m.removeFromParent();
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
    if (this.active.animal) return;
    return this.withActorAsync(this.active, () => this.loadBodyInner(gender, bodySource));
  }
  /** An animal's mesh becomes its body rig. It is skinned and grounded like a survivor, so clips, follow,
   *  stick-to-floor and bone-attached props all work on it unchanged. */
  async loadAnimal(id: string, body: { meshGlb: Uint8Array; texture: Uint8Array | null }) {
    const a = this.actorById(id); if (!a?.animal) return;
    return this.withActorAsync(a, async () => {
      const tex = body.texture ? await bytesToTexture(body.texture, false) : this.white();
      const root = await this.loadSkinnedRoot(body.meshGlb, tex, null, false);
      this.bodyRest = boneRestMap(root);
      this.bodySkel = captureSkeletonBind(root);
      this.propRest.clear(); this.propClipRel.clear(); this.bodyBones.clear();
      this.rigs.removeKind('body');
      this.rigs.add('body', root);
      root.updateMatrixWorld(true);
      this.bodyMeshes = [];
      root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh) this.bodyMeshes.push(sm); });
      this.groundToClip();
      const box = this.measureBodyBounds();
      if (box) this.fitFootprint(a, box);
      this.emitActors();
    });
  }
  /** Shadow and selection ring are sized for a survivor; a cow or a mouse gets its own. */
  private fitFootprint(a: Actor, box: THREE.Box3) {
    const s = box.getSize(new THREE.Vector3());
    const k = Math.max(0.25, Math.max(s.x, s.z) / a.charScale / 0.8);
    for (const m of [a.shadow, a.ring]) {
      if (!m) continue;
      const prev = (m.userData.footprint as number | undefined) ?? 1;
      m.geometry.scale(k / prev, k / prev, k / prev);
      m.userData.footprint = k;
    }
  }
  /** Play a clip on one actor without making it active. */
  async playActorClip(id: string, clip: Clip) {
    const a = this.actorById(id); if (!a) return;
    await this.withActorAsync(a, () => this.playClipInner(clip));
    this.emitActors();
  }
  async setAnimalTexture(id: string, texture: string | null, bytes: Uint8Array | null) {
    const a = this.actorById(id); if (!a?.animal) return;
    const tex = bytes ? await bytesToTexture(bytes, false) : this.white();
    a.animal.texture = texture;
    this.withActor(a, () => this.setBodyTexture(tex));
    this.emitActors();
  }
  setActorScale(id: string, scale: number) {
    const a = this.actorById(id); if (!a) return;
    this.withActor(a, () => this.setCharScale(scale));
    this.emitActors();
  }
  private async loadBodyInner(gender: 'male' | 'female', bodySource?: unknown) {
    const a = this.active, seq = ++a.bodySeq;
    this.gender = gender;
    const body = await resolveBody(this.ctx, { gender, bodySource, textureSource: this.textureSource });
    if (a.bodySeq !== seq) return;
    const tex = await bytesToTexture(body.skinTexture, false);
    const root = await this.loadSkinnedRoot(body.meshGlb, tex, null, false);
    if (a.bodySeq !== seq) return; // a gender switch started a newer load while this one ran: it must not land last
    this.gender = gender;
    this.currentBody = { skinTexture: body.skinTexture };
    this.bodyRest = boneRestMap(root);
    this.propRest.clear(); this.propClipRel.clear(); // root is in bind pose here
    for (const p of CharacterEngine.PROP_BONES) { const b = root.getObjectByName(p.bone); if (b) this.propRest.set(p.bone, { quat: b.quaternion.clone(), pos: b.position.clone() }); } // bind-local, for independent props (the clip relationship is recaptured per frame in captureBoneBase)
    this.bodySkel = captureSkeletonBind(root); // bind-pose skeleton for world-space glb retarget
    this.active.bodyRestTree = restTreeOf(root);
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
    for (const r of this.rigs.rigs) if (r.kind !== 'body') this.bindToBody(r.root); // garments still worn follow the new body's bones
    this.groundToClip(); // grounds the bind pose here, or an active clip on a gender swap
    root.updateMatrixWorld(true);
    const box = this.measureBodyBounds()!;
    const c = box.getCenter(new THREE.Vector3());
    if (!hadBody && this.actors.length === 1) { // only the first survivor in the scene claims the camera
      const s = box.getSize(new THREE.Vector3());
      this.orbit.setTarget(new THREE.Vector3(c.x, c.y, c.z));
      this.orbit.state.radius = this.fitDistance(s.y);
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
    if (hasClip && this.active.gameFramed) { this.rigs.setGroundOffset(0); return; } // the game puts the root on the floor and never re-grounds: a deck under the feet must not pull the body down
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
    const a = this.active;
    a.loadingClip = true;
    try { await this.loadClip(clip); } finally { a.loadingClip = false; }
  }
  private async loadClip(clip: Clip) {
    this.active.spanSecCache = null; this.active.seqLayout = null; this.active.seqSig = null;
    const baked = this.bakedLimbs();
    this.syncCurrentToProject(); // stash the outgoing clip's edits so switching clips never loses them
    const out = this.editClipKey ? this.project.get(this.editClipKey) : undefined; if (out && baked.size) out.baked = baked;
    if (this.editMode) this.exitEditMode(); // picking a new clip drops any in-progress edit
    this.editClipKey = null; this.currentClip = null; // a UI read of the project during the load below must not re-sync the outgoing clip's now-cleared edits over its stash
    // Put the bones back on the outgoing clip's clean pose before binding the new one. The mixer only
    // writes the bones the INCOMING clip animates, so any override still applied here (exitEditMode
    // re-applies one when the clip carries edits, and a preview leaves one on the bones outright)
    // silently rides into the next animation on every bone it does not touch: fingers, prop bones, the
    // lower body under an upper-body clip. Reset-to-idle could not clear it either, because it loads a
    // clip through this same path. Restore with the OUTGOING base, THEN drop the caches, which all
    // describe a clip that is about to stop being the current one.
    if (this.boneBase.size) this.restoreBase();
    this.boneBase.clear(); this.propClipRel.clear(); this.poleTargets.clear();
    this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear(); this.active.carry = []; this.active.carryClean.clear(); this.active.steady.clear(); // edits are per-clip
    const r = await resolveClip(this.ctx, clip);
    if (r.error) throw new Error(r.error);
    const conv = await this.convertedX(clip); // fbx/glb play and edit as the .x they convert to
    this.editText = conv ? conv.text : clip.format === 'x' && r.src ? new TextDecoder().decode(r.src) : null; // kept for the pose editor
    this.framesCache = null; this.active.spanSecCache = null;
    this.editClipName = clip.name;
    this.editClipKey = clip.rel || clip.name; this.currentClip = clip;
    this.emitHistory(); this.emitActors();
    const saved = this.project.get(this.editClipKey); // restore any prior edits for this clip
    this.lengthScale = saved?.lengthScale ?? 1; this.clipEnd = saved?.clipEnd ?? null; this.freezeAt = saved?.freezeAt ?? null; this.boneFreeze = new Map(saved?.boneFreeze ?? []); this.markers = (saved?.markers ?? []).map((m) => ({ ...m }));
    if (saved) for (const [n, k] of saved.keys) this.boneKeys.set(n, this.cloneKeys(k));
    if (saved?.grips) this.grips = this.cloneGrips(saved.grips);
    this.active.carry = cloneCarry(saved?.carry ?? []);
    this.active.steady = new Map(Object.entries(saved?.steady ?? {}));
    const gltf = await glbToGltf(conv ? conv.glb : r.glb);
    if (!gltf.animations?.length) throw new Error('no animation in ' + clip.name);
    const norm = normaliseClip(gltf.animations[0], conv ? 'x' : clip.format, { clipScene: gltf.scene, bodySkel: this.bodySkel ?? undefined, clipRest: boneRestMap(gltf.scene), bodyRest: this.bodyRest });
    this.rigs.setClip(norm); // keeps the current loop setting - don't force looping on a freshly picked clip
    this.framesCache = null; this.active.spanSecCache = null; // the render loop refilled these from the outgoing clip during the awaits above
    // Bake the weapon prop tracks AFTER binding, so the body is posed by the real playback mixer
    // (not the previous clip's leftover pose). Then rebind with the prop tracks folded in.
    const bodyRoot = this.rigs.bodyRig()?.root;
    if (norm.propMeta && bodyRoot) {
      const propTracks = retargetAttachments(norm.propMeta, bodyRoot, (t) => this.rigs.setTime(t));
      if (propTracks.length) { norm.clip.tracks.push(...propTracks); this.rigs.setClip(norm); }
    }
    this.active.gameFramed = !this.active.animal && (!!conv || clip.format === 'x');
    this.groundToClip(); // only formats that could not become an .x re-ground off their posed feet
    this.rigs.restart(); // grounding/prop-baking sample the clip to its end; that finishes a one-shot
    this.playing = true;  //   (LoopOnce) action, so rewind to a clean, playing frame 0
    this.finished = false;
    if (this.clipHasBoneEdits()) { this.buildBoneMap(); this.captureBoneBase(); } // saved edits ride normal playback, based on the fresh clip pose
    const tag = conv ? ` (${clip.format} as .x)` : norm.best ? '' : (clip.format === 'fbx' ? ' (fbx, best-effort)' : ` (${clip.format}, retargeted)`);
    this.onClipName?.(clip.name + ((conv ? conv.oldRig : norm.oldRig) ? OLD_RIG_TAG : tag));
  }

  private xTemplate: Promise<{ header: string; nodes: XTemplateNode[] } | null> | null = null;
  private xConverted = new WeakMap<THREE.Object3D, Map<string, Promise<XConversion | null>>>();
  private loadXTemplate() {
    if (!this.xTemplate) this.xTemplate = (async () => {
      const r = await resolveClipSource(this.ctx, { id: X_TEMPLATE_REL, name: 'Bob_Idle', format: 'x', rel: X_TEMPLATE_REL });
      if (!r?.src) return null;
      const text = new TextDecoder().decode(r.src);
      return { header: xTemplateHeader(text), nodes: xTemplateNodes(text) };
    })().catch(() => null).then((t) => { if (!t) this.xTemplate = null; return t; });
    return this.xTemplate;
  }
  /** An fbx/glb clip rewritten as a PZ .x for the active body, or null when it cannot be (then it plays as before). */
  private convertedX(clip: Clip): Promise<XConversion | null> {
    const a = this.active, tree = a.bodyRestTree, skel = a.bodySkel;
    if (!tree || !skel || a.animal || !CONVERTIBLE_CLIP_FORMATS.has(String(clip.format).toLowerCase())) return Promise.resolve(null);
    let byRel = this.xConverted.get(tree);
    if (!byRel) { byRel = new Map(); this.xConverted.set(tree, byRel); }
    const key = clip.rel || clip.name;
    let p = byRel.get(key);
    if (!p) {
      p = this.convertClipToX(clip, tree, skel, a.bodyRest).catch((e) => { console.warn(`${clip.name}: .x conversion failed`, e); return null; });
      byRel.set(key, p);
    }
    return p;
  }
  /** Sample the clip exactly as the fbx/glb path would play it, on a clean bind-pose body, and key every
   *  template node at those times. Nodes the clip leaves alone hold their bind pose. */
  private async convertClipToX(clip: Clip, tree: THREE.Object3D, bodySkel: SkeletonBind, bodyRest: Map<string, THREE.Quaternion>): Promise<XConversion | null> {
    const tpl = await this.loadXTemplate();
    if (!tpl) return null;
    const r = await resolveClip(this.ctx, clip);
    if (r.error || !r.glb) return null;
    const gltf = await glbToGltf(r.glb);
    const src = gltf.animations?.[0];
    if (!src) return null;
    const norm = normaliseClip(src, clip.format, { clipScene: gltf.scene, bodySkel, clipRest: boneRestMap(gltf.scene), bodyRest });
    const body = tree.clone();
    type Bind = { node: THREE.Object3D; prop: string; interp: THREE.Interpolant };
    const bindTracks = (tracks: THREE.KeyframeTrack[]): Bind[] => tracks.flatMap((t) => {
      const dot = t.name.lastIndexOf('.'), node = body.getObjectByName(t.name.slice(0, dot)), prop = t.name.slice(dot + 1);
      return node && (prop === 'quaternion' || prop === 'position' || prop === 'scale') ? [{ node, prop, interp: t.createInterpolant() }] : [];
    });
    let binds = bindTracks(norm.clip.tracks);
    const poseAt = (time: number) => {
      for (const b of binds) {
        const v = b.interp.evaluate(time) as unknown as ArrayLike<number>;
        if (b.prop === 'quaternion') b.node.quaternion.set(v[0], v[1], v[2], v[3]);
        else (b.prop === 'position' ? b.node.position : b.node.scale).set(v[0], v[1], v[2]);
      }
      body.updateMatrixWorld(true);
    };
    const tracks = [...norm.clip.tracks];
    if (norm.propMeta) { const pt = retargetAttachments(norm.propMeta, body, poseAt); tracks.push(...pt); binds = binds.concat(bindTracks(pt)); }
    const keyed = new Set(binds.map((b) => b.node));
    const nodes = tpl.nodes.map((tn) => ({ tn, node: body.getObjectByName(tn.name) ?? null }));
    if (!nodes.some((n) => n.node && keyed.has(n.node))) return null; // nothing in the clip drives this skeleton
    // Resample onto the 30 fps grid every vanilla clip and the timeline use (a 24 fps export would key between its lines);
    // the exact length is kept, so only a last frame that isn't a whole 30th of a second sits off the grid.
    const tps = 4800, step = tps / 30, end = Math.max(step, Math.round(Math.max(0, ...tracks.map((t) => t.times[t.times.length - 1] ?? 0), norm.clip.duration) * tps));
    const ticks: number[] = [];
    for (let t = 0; t < end; t += step) ticks.push(t);
    ticks.push(end);
    const at = ticks.map((t) => t / tps);
    // The fbx path's root turn lives on the rig root, which the .x path leaves alone: fold it into the top nodes.
    const written = new Set(nodes.map((n) => n.node).filter((o): o is THREE.Object3D => !!o));
    const turn = norm.rootRotationX ? new THREE.Matrix4().makeRotationAxis(X_AXIS, norm.rootRotationX) : null;
    const isTop = (o: THREE.Object3D) => { for (let a = o.parent; a; a = a.parent) if (written.has(a)) return false; return true; };
    const out = nodes.map(({ tn, node }) => ({ tn, node, live: !!node && keyed.has(node), fold: !!turn && !!node && isTop(node), keys: { name: tn.name, ticks: [], r: [], s: [], t: [] } as XNodeKeys }));
    const m = new THREE.Matrix4(), f = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (let i = 0; i < at.length; i++) {
      poseAt(at[i]);
      const edge = i === 0 || i === at.length - 1;
      for (const o of out) {
        if (!o.live && !edge) continue; // a static node needs only its first and last key
        const k = o.keys;
        k.ticks.push(ticks[i]);
        if (!o.node) { k.r.push([...o.tn.r] as Quat); k.s.push([...o.tn.s] as XVec3); k.t.push([...o.tn.t] as XVec3); continue; }
        m.compose(o.node.position, o.node.quaternion, o.node.scale);
        if (o.fold && turn && o.node.parent) { const pw = o.node.parent.matrixWorld; m.premultiply(f.copy(pw).invert().multiply(turn).multiply(pw)); }
        m.decompose(p, q, s);
        k.r.push(appQuatToX(q.x, q.y, q.z, q.w)); k.s.push([s.x, s.y, s.z]); k.t.push(appVecToX(p.x, p.y, p.z));
      }
    }
    const setName = clip.name.replace(/[^A-Za-z0-9_]/g, '_') || 'Converted';
    const text = writeXClip(tpl.header, setName, out.map((o) => o.keys), tps);
    const conv = this.ctx.converter as { convertToGlb(bytes: Uint8Array, format: string): Promise<Uint8Array> };
    return { text, glb: await conv.convertToGlb(new TextEncoder().encode(text), 'x'), oldRig: !!norm.oldRig };
  }
  // --- sequence preview: clips stitched end to end into one clip, each fading in from the last one's final pose ---
  /** A sequence entry as the .x it would export as: a saved animation's bake, the project's edits, or the clip itself. */
  private async sequenceText(it: SeqItem): Promise<string> {
    if (it.edit) return (await this.bakeClipEdit(it.clip, it.edit)).text;
    const rel = it.clip.rel || it.clip.name, e = this.project.get(rel);
    if (e && (e.keys.size || e.lengthScale !== 1 || e.clipEnd != null || e.freezeAt != null || !!e.boneFreeze?.size || !!e.markers?.length)) {
      const r = await this.bakeAll(undefined, { only: [rel] });
      const f = r.files.find((x) => x.rel === rel); if (f) return f.text;
      if (r.errors.length) throw new Error(r.errors[0]);
    }
    const t = await this.sourceXText(it.clip);
    if (!t) throw new Error(`${it.label}: couldn't read it as an .x file`);
    return t;
  }
  private async sequenceClip(it: SeqItem): Promise<THREE.AnimationClip> {
    const conv = this.ctx.converter as { convertToGlb(bytes: Uint8Array, format: string): Promise<Uint8Array> };
    const gltf = await glbToGltf(await conv.convertToGlb(new TextEncoder().encode(await this.sequenceText(it)), 'x'));
    const src = gltf.animations?.[0];
    if (!src) throw new Error(`${it.label}: no animation`);
    return normaliseClip(src, 'x').clip;
  }
  /** One clip out of many: each runs its loops, then the next starts from its own first frame and fades in over
   *  its blend while the one before holds its last pose, the way the game blends a finished animation into the next. */
  private stitchSequence(clips: THREE.AnimationClip[], items: SeqItem[]): { clip: THREE.AnimationClip; segments: SeqSegment[] } {
    const rest = this.active.bodyRestTree;
    const segments: SeqSegment[] = [];
    let total = 0;
    items.forEach((it, i) => {
      const dur = Math.max(1e-3, clips[i].duration) * Math.max(1, Math.round(it.loops || 1));
      segments.push({ label: it.label, start: total, dur, blend: i ? Math.max(0, Math.min(it.blend || 0, dur)) : 0 });
      total += dur;
    });
    const interps = clips.map((c) => new Map(c.tracks.map((t) => [t.name, t.createInterpolant()])));
    const restOf = (name: string): number[] | null => {
      const dot = name.lastIndexOf('.'), node = rest?.getObjectByName(name.slice(0, dot)), p = name.slice(dot + 1);
      if (!node) return null;
      return p === 'quaternion' ? node.quaternion.toArray() : p === 'position' ? node.position.toArray() : p === 'scale' ? node.scale.toArray() : null;
    };
    const localTime = (i: number, T: number) => {
      const s = segments[i], len = clips[i].duration, u = T - s.start;
      return u >= s.dur ? len : len > 0 ? Math.max(0, u) % len : 0;
    };
    const valueOf = (i: number, name: string, T: number) => { const ip = interps[i].get(name); return ip ? Array.from(ip.evaluate(localTime(i, T)) as ArrayLike<number>) : restOf(name); };
    const times = new Set<number>([total]);
    for (let k = 0; k / 30 < total; k++) times.add(k / 30);
    for (const s of segments) { times.add(s.start); times.add(s.start + s.blend); }
    const sorted = [...times].filter((t) => t >= 0 && t <= total).sort((a, b) => a - b);
    const names = [...new Set(clips.flatMap((c) => c.tracks.map((t) => t.name)))];
    const tracks: THREE.KeyframeTrack[] = [];
    const q = [0, 0, 0, 1];
    for (const name of names) {
      const quat = name.endsWith('.quaternion'), vals: number[] = [];
      let ok = true;
      for (const T of sorted) {
        let i = segments.length - 1; while (i > 0 && T < segments[i].start) i--;
        const cur = valueOf(i, name, T); if (!cur) { ok = false; break; }
        const s = segments[i];
        if (i > 0 && s.blend > 0 && T < s.start + s.blend) {
          const prev = valueOf(i - 1, name, s.start), w = (T - s.start) / s.blend;
          if (prev) {
            if (quat) { THREE.Quaternion.slerpFlat(q, 0, prev, 0, cur, 0, w); vals.push(...q); continue; }
            vals.push(...prev.map((v, k) => v + (cur[k] - v) * w)); continue;
          }
        }
        vals.push(...cur);
      }
      if (!ok) continue;
      tracks.push(quat ? new THREE.QuaternionKeyframeTrack(name, sorted, vals) : new THREE.VectorKeyframeTrack(name, sorted, vals));
    }
    return { clip: new THREE.AnimationClip('Sequence', total, tracks), segments };
  }
  /** Stitch the entries and load the result as the active survivor's clip: it plays, scrubs, loops and exports like
   *  any clip, but is not pose-editable (edit its entries instead). */
  async playSequence(items: SeqItem[], actorId?: string, sig?: string): Promise<SeqSegment[]> {
    const target = (actorId ? this.actorById(actorId) : null) ?? this.active;
    const isActive = target === this.active;
    return this.withActorAsync(target, async () => {
      const a = this.active;
      if (!items.length) throw new Error('Add animations to the sequence first');
      if (a.animal || !a.bodyRestTree) throw new Error('Sequences only play on survivors');
      this.syncCurrentToProject(); // the clip on screen may hold unsynced edits the sequence should include
      const clips: THREE.AnimationClip[] = [], oldRig: string[] = [];
      for (const it of items) { clips.push(await this.sequenceClip(it)); if ((await this.convertedX(it.clip))?.oldRig) oldRig.push(it.label); }
      const { clip, segments } = this.stitchSequence(clips, items);
      a.loadingClip = true;
      try {
        const baked = this.bakedLimbs();
        this.syncCurrentToProject();
        const out = this.editClipKey ? this.project.get(this.editClipKey) : undefined; if (out && baked.size) out.baked = baked;
        if (this.editMode && isActive) this.exitEditMode();
        this.editClipKey = null; this.currentClip = null;
        if (this.boneBase.size) this.restoreBase();
        this.boneBase.clear(); this.propClipRel.clear(); this.poleTargets.clear();
        this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear(); this.active.carry = []; this.active.carryClean.clear(); this.active.steady.clear();
        this.editText = null; this.editClipName = 'Sequence'; this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null; this.boneFreeze = new Map(); this.markers = []; this.holdTick = null;
        this.rigs.setClip({ clip, rootRotationX: 0, best: true });
        this.framesCache = null; a.spanSecCache = null;
        a.gameFramed = true; // every entry is an .x: one floor for the whole run, so height mismatches between clips stay visible
        this.groundToClip();
        this.rigs.restart();
        this.playing = true; this.finished = false;
        a.seqLayout = segments; a.seqSig = sig ?? null;
        if (isActive) this.onClipName?.(oldRig.length ? `Sequence${OLD_RIG_TAG}: ${oldRig.join(', ')}` : `Sequence: ${items.map((i) => i.label).join(' > ')}`);
      } finally { a.loadingClip = false; }
      return segments;
    });
  }
  sequenceLayout(): SeqSegment[] | null { return this.active.seqLayout; }
  /** Seconds into the playing sequence, for the sequence strip's playhead. */
  sequenceTime(): number { return this.active.seqLayout ? this.rigs.time() : 0; }
  /** The .x text a clip edits against: its own file, or the conversion of an fbx/glb clip. */
  private async sourceXText(clip: Clip): Promise<string | null> {
    if (String(clip.format).toLowerCase() === 'x') { const r = await resolveClipSource(this.ctx, clip); return r?.src ? new TextDecoder().decode(r.src) : null; }
    return (await this.convertedX(clip))?.text ?? null;
  }

  togglePlay() { if (this.finished) { this.replay(); return true; } this.playing = !this.playing; return this.playing; }

  // --- animation pose editor (Phase 1: enter/exit, joints, bone selection, per-bone override) ---
  /** The current clip can be pose-edited (its source is a .x we kept). */
  canEditClip(): boolean { return !!this.editText && !this.active.animal; }
  isEditing(): boolean { return this.editMode; }
  enterEditMode() {
    if (!this.canEditClip() || this.editMode) return;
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
    if (!a.editText || a.animal) { this.editMode = false; this.editActor = null; return; } // that survivor has no editable clip loaded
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
    this.onEditState?.({ active: false, clip: this.editClipName, editable: this.canEditClip(), bones: [] });
  }
  /** Outside edit mode, a clip that carries saved bone edits still needs its overrides applied each frame. */
  private previewActive(): boolean { return !this.editMode && this.clipHasBoneEdits(); }
  private clipHasBoneEdits(): boolean {
    if (this.boneKeys.size > 0 || this.grips.size > 0 || this.active.carry.length > 0 || this.boneFreeze.size > 0) return true;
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
    for (const n of CharacterEngine.ROOT_NODES) if (!this.bodyBones.has(n)) { const o = root.getObjectByName(n); if (o) this.bodyBones.set(n, o as THREE.Bone); } // nor are the body root and root motion
  }
  private captureBoneBase() {
    this.holdFrozenBones();
    this.boneBase.clear();
    this.poleTargets.clear(); // world-space pole points go stale when the pose re-bases (seek)
    this.active.carryClean.clear();
    // The skeleton is at the clean CLIP pose here: capture each following prop's transform relative to its
    // hand, so posePropFollow can preserve that authored orientation and only add the hand's edit delta.
    const root = this.rigs.bodyRig()?.root;
    if (root) {
      root.updateMatrixWorld(true);
      const rel = new THREE.Matrix4();
      for (const [prop, hand] of CharacterEngine.PROP_HAND) {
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
        else if (this.propSteady(prop)) { const b = this.bindRelOf(prop, hand); if (b) rel.copy(b); }
        this.propClipRel.set(prop, rel.clone());
      }
    }
    if (this.active.carry.length && !this.carryOff) this.applyCarry();
    for (const [name, bone] of this.bodyBones) this.boneBase.set(name, { quat: bone.quaternion.clone(), pos: bone.position.clone() });
  }
  /** Put every bone back on its clean base pose, undoing the applied override. Needed before the mixer
   *  re-poses (playback/seek): the mixer only overwrites bones the clip animates, so edited bones the
   *  clip leaves alone would otherwise feed their overridden transform back in and compound the delta. */
  private restoreBase() {
    const clean = this.active.carryClean;
    for (const [name, bone] of this.bodyBones) { const b = clean.get(name) ?? this.boneBase.get(name); if (b) { bone.quaternion.copy(b.quat); bone.position.copy(b.pos); } }
  }
  // --- keyframe timeline (per-bone app-space delta over the clip's tick range) ---
  private origTickRange(): [number, number] {
    if (!this.editText) return [0, Math.round(this.rigs.duration() * 4800)]; // a clip with no .x source still has a length to play over
    const [lo, hi] = this.xInfo().span;
    return [lo, hi];
  }
  private xInfo(): { setName: string | null; tps: number; span: [number, number]; frames: number[] } {
    const a = this.active, text = a.editText ?? '';
    if (a.xInfo?.text === text) return a.xInfo;
    const m = /AnimationSet\s+(\S+)\s*\{/.exec(text), setName = m ? m[1] : null;
    let span: [number, number] = [0, 0], frames: number[] = [];
    try { span = clipTickSpan(text, setName); frames = clipFrameTicks(text, setName); } catch { /* unparseable set: empty span, no frames */ }
    a.xInfo = { text, setName, tps: ticksPerSecond(text), span, frames };
    return a.xInfo;
  }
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
  /** Sample a sorted key list at `tick` through its F-curves, held flat outside the range. */
  private sampleList(keys: BoneKey[], tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } {
    if (keys.length === 1 || tick <= keys[0].tick) return keys[0];
    const last = keys[keys.length - 1]; if (tick >= last.tick) return last;
    return sampleBone(keys, tick);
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
  /** The clip's own frames up to the edit end, continued past its last frame on the same step when the end
   *  is extended (the grid the END control adds frames on), so an extension has frames to key on. */
  private editFrames(): number[] {
    const own = this.clipFramesUnfiltered(), [lo, hi] = this.clipTickRange();
    const out = own.filter((t) => t <= hi);
    if (own.length < 2) return out;
    const last = own[own.length - 1], step = (last - lo) / (own.length - 1);
    for (let j = own.length; step > 0; j++) { const t = Math.round(lo + j * step); if (t > hi) break; if (t > last) out.push(t); }
    return out;
  }
  private editFramesCached(): number[] { if (this.framesCache == null) this.framesCache = this.editFrames(); return this.framesCache; }
  /** Snap a tick to the nearest clip frame (or the clip end/start), so keyframes always land on a frame line. */
  snapTick(tick: number): number {
    const [lo, hi] = this.clipTickRange(), cands = this.editFramesCached().concat([lo, hi]);
    return cands.length ? cands.reduce((b, x) => Math.abs(x - tick) < Math.abs(b - tick) ? x : b, cands[0]) : Math.round(tick);
  }
  /** Insert or replace a bone's key at `tick` (snapped to a frame). Unless keepIdentity, drop the bone if
   *  that leaves only a lone identity key (so a zeroed drag clears the edit); Add Key keeps a rest pose. */
  private setKey(name: string, tick: number, rot: THREE.Quaternion, pos: THREE.Vector3, keepIdentity = false, auto = false, knee?: number) {
    tick = this.snapTick(tick);
    const list = this.boneKeys.get(name) ?? [];
    const i = list.findIndex((x) => x.tick === tick);
    const isAuto = auto ? (i >= 0 ? list[i].auto === true : true) : false; // a direct write always shows; an auto write never un-hides an existing visible key
    const k: BoneKey = { ...(i >= 0 ? copyCurve(list[i]) : {}), tick, rot: rot.clone(), pos: pos.clone(), auto: isAuto, pole: knee !== undefined || (auto && i >= 0 && list[i].pole === true), knee: knee ?? (auto && i >= 0 ? list[i].knee : undefined) };
    if (i >= 0) list[i] = k; else { list.push(k); list.sort((a, b) => a.tick - b.tick); }
    if (!keepIdentity && list.length === 1 && this.keyIsIdentity(k.rot, k.pos)) this.boneKeys.delete(name); else this.boneKeys.set(name, list);
  }
  /** Commit the delta a pose produced for `name` at the current tick, honouring the auto-key toggle.
   *  auto=true keeps the key in the hidden layer (a pin-propagated bone), so the pose holds but the dopesheet stays clean. */
  private writeEdit(name: string, rot: THREE.Quaternion, pos: THREE.Vector3, auto = false, knee?: number) {
    if (!auto && knee === undefined) for (const c of [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM]) if (c.includes(name)) this.plantAnchors.delete(c[2]); // posed by hand: its old spot no longer applies
    if (this.autoKey) {
      const first = !this.boneKeys.has(name);
      this.liveEdits.delete(name); this.setKey(name, this.currentTick(), rot, pos, false, auto, knee);
      if (first && this.boneKeys.has(name)) this.addEndpointAnchors(name, auto); // first edit -> anchor rest at the clip ends
    }
    else if (this.keyIsIdentity(rot, pos)) this.liveEdits.delete(name);
    else this.liveEdits.set(name, { rot: rot.clone(), pos: pos.clone() });
  }
  /** On a bone's first edit, drop rest-pose (identity) keys at the clip's first + last frame (unless the
   *  edit already occupies that frame), so the edit reads as a localized bump between held ends. */
  private addEndpointAnchors(name: string, auto = false) {
    const [lo, hi] = this.clipTickRange(); if (hi <= lo) return;
    const has = (t: number) => (this.boneKeys.get(name) ?? []).some((k) => k.tick === t);
    if (this.freezeAt != null && this.freezeAt <= lo) { if (!has(lo)) this.setKey(name, lo, new THREE.Quaternion(), new THREE.Vector3(), true, auto); return; } // a clip built on a held pose keeps that pose on frame one, and nothing pulls it back at the end
    if (!this.autoEndpoints) return;
    if (!has(lo)) this.setKey(name, lo, new THREE.Quaternion(), new THREE.Vector3(), true, auto);
    if (!has(hi)) this.setKey(name, hi, new THREE.Quaternion(), new THREE.Vector3(), true, auto);
  }
  /** A first paste on a bone is a bump: after the pasted keys it eases back to the clip by the clip end. */
  private addPasteAnchors(name: string, lastPasted: number, auto: boolean) {
    if (!this.autoEndpoints) return;
    const [, hi] = this.clipTickRange();
    if (hi > lastPasted && !(this.boneKeys.get(name) ?? []).some((k) => k.tick === hi)) this.setKey(name, hi, new THREE.Quaternion(), new THREE.Vector3(), true, auto);
  }
  autoEndpointsOn(): boolean { return this.autoEndpoints; }
  setAutoEndpoints(on: boolean) { this.autoEndpoints = on; }
  /** Start a new animation on the open clip: its pose at `fromTick` becomes frame one and holds for `frames` frames, so only your keys move it. */
  startFromPose(fromTick: number | null, frames: number): boolean {
    if (!this.editMode || !this.editText || !this.currentClip) return false;
    const grid = this.clipFramesUnfiltered(); if (grid.length < 2) return false;
    const names = [...this.bodyBones.keys()].filter((n) => !this.isPropBone(n)), pose = new Map<string, { q: THREE.Quaternion; p: THREE.Vector3 }>();
    this.atClipFrames([fromTick == null ? this.origTickRange()[0] : this.snapTick(fromTick)], () => { for (const n of names) { const b = this.bodyBones.get(n)!; pose.set(n, { q: b.quaternion.clone(), p: b.position.clone() }); } });
    this.forgetClipEdits(this.currentClip);
    const [lo] = this.origTickRange(), step = Math.round((grid[grid.length - 1] - grid[0]) / (grid.length - 1));
    this.autoEndpoints = false; // a held base needs no anchors at the ends: they would pin each bone back to frame one
    this.setClipEnd(lo + step * Math.max(1, frames - 1));
    this.setFreezeAt(lo);
    this.atClipFrames([lo], (t) => {
      for (const [n, s] of pose) {
        const base = this.boneBase.get(n); if (!base) continue;
        const rot = base.quat.clone().invert().multiply(s.q), pos = s.p.clone().sub(base.pos);
        if (Math.abs(rot.w) < 0.999999 || pos.lengthSq() > 1e-10) this.setKey(n, t, rot, pos, true);
      }
    });
    this.seekActiveTick(lo);
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    return true;
  }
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
    this.refreshSkeletonAncestors();
    if (!this.limbSampling) this.refreshLimbTargets();
    for (const [name, bone] of this.bodyBones) {
      const base = this.boneBase.get(name); if (!base) continue;
      const d = this.sampleBoneDelta(name, tick);
      if (d) { bone.quaternion.copy(base.quat).multiply(d.rot); bone.position.copy(base.pos).add(d.pos); }
      else { bone.quaternion.copy(base.quat); bone.position.copy(base.pos); }
    }
    this.applyPlantLocks(tick);
    this.posePropFollow(); // updates the world matrices itself (start + after posing props)
    if (this.applyGrips(tick)) this.posePropFollow(); // the gripping hand's own prop rides the re-solved hand
    if (!this.contactDefer && this.applyContacts(tick)) this.posePropFollow();
    this.syncEditRigsToBody();
    if (!this.editActor || this.editActor === this.active) this.updateBoneHighlight(); // the overlay tracks one survivor only
  }
  /** The limb solve reads world matrices above the skeleton directly, so a facing or position change made since the last render must be in them first. */
  private refreshSkeletonAncestors() {
    const first = this.bodyBones.values().next().value as THREE.Object3D | undefined;
    let top = first;
    while (top?.parent && this.bodyBones.get(top.parent.name) === top.parent) top = top.parent;
    top?.parent?.updateWorldMatrix(true, false);
  }
  /** Limbs positioned only by pins (every key hidden): their hand/foot belongs where the clip puts it on EVERY
   *  frame, not just on the keys, or the in-betweens slide as the driving bone eases. */
  private lockedChains(): string[][] {
    return [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM].filter((chain) =>
      chain.every((n) => this.bodyBones.has(n) && !this.liveEdits.has(n) && (this.boneKeys.get(n)?.length ?? 0) > 0 && this.boneKeys.get(n)!.every((k) => k.auto || k.pole)));
  }
  /** World transform `name` has in the clean clip pose at the current frame (boneBase all the way down). */
  private baseWorldOf(name: string): THREE.Matrix4 {
    const path: THREE.Object3D[] = [];
    let o: THREE.Object3D | null = this.bodyBones.get(name) ?? null;
    while (o && this.bodyBones.get(o.name) === o) { path.push(o); o = o.parent; }
    const m = o ? o.matrixWorld.clone() : new THREE.Matrix4(), local = new THREE.Matrix4();
    for (let i = path.length - 1; i >= 0; i--) { const b = path[i], base = this.boneBase.get(b.name); m.multiply(local.compose(base?.pos ?? b.position, base?.quat ?? b.quaternion, b.scale)); }
    return m;
  }
  /** The bend direction the clip itself has at this frame, perpendicular to the current hip -> hand/foot line. */
  private basePoleAround(chain: string[], R: THREE.Vector3, T: THREE.Vector3): THREE.Vector3 {
    const at = (n: string) => new THREE.Vector3().setFromMatrixPosition(this.baseWorldOf(n));
    const d = this.computePoleDir(chain, at(chain[0]), T, at(chain[1])), axis = T.clone().sub(R).normalize();
    d.addScaledVector(axis, -d.dot(axis));
    return d.lengthSq() < 1e-9 ? this.characterForward() : d.normalize();
  }
  /** How far the knee/elbow is swung around the limb line, off the clip's own bend (radians, signed). */
  private kneeAngleOf(chain: string[]): number {
    const [R, M, E] = chain.map((n) => this.bodyBones.get(n)!.getWorldPosition(new THREE.Vector3()));
    const axis = E.clone().sub(R).normalize(), base = this.basePoleAround(chain, R, E), off = M.sub(R);
    off.addScaledVector(axis, -off.dot(axis));
    return off.lengthSq() < 1e-9 ? 0 : Math.atan2(new THREE.Vector3().crossVectors(base, off).dot(axis), base.dot(off));
  }
  /** The knee swing at `tick`, eased between the knee keys and back to none at the clip's ends. */
  private kneeAngleAt(chain: string[], tick: number): number {
    const pts = (this.boneKeys.get(chain[1]) ?? []).filter((k) => k.pole && k.knee != null).map((k) => [k.tick, k.knee!]);
    if (!pts.length) return 0;
    const [lo, hi] = this.clipTickRange();
    if (pts[0][0] > lo) pts.unshift([lo, 0]);
    if (pts[pts.length - 1][0] < hi) pts.push([hi, 0]);
    if (tick <= pts[0][0]) return pts[0][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ta, va] = pts[i], [tb, vb] = pts[i + 1];
      if (tick <= tb) { const u = tb > ta ? (tick - ta) / (tb - ta) : 1; return va + (vb - va) * u * u * (3 - 2 * u); }
    }
    return pts[pts.length - 1][1];
  }
  /** Limbs with keys of their own (dragged or rotated by hand): between those keys the hand/foot glides like an IK
   *  target, relative to where the clip puts it, so a spine or pelvis easing underneath cannot drag it around. */
  private keyedChains(): string[][] {
    return [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM].filter((chain) =>
      chain.every((n) => this.bodyBones.has(n) && !this.liveEdits.has(n)) && chain.some((n) => this.boneKeys.get(n)?.some((k) => !k.auto && !k.pole)));
  }
  private limbSampling = false;
  private limbCache = new WeakMap<object, { sig: number; targets: Map<string, LimbTrack> }>();
  private skelParentOf(name: string): THREE.Object3D | null {
    let o: THREE.Object3D | null = this.bodyBones.get(name) ?? null;
    while (o && this.bodyBones.get(o.name) === o) o = o.parent;
    return o;
  }
  private editSig(): number {
    let h = 0x811c9dc5;
    const mix = (v: number) => { h = Math.imul(h ^ (Math.round(v * 1e5) | 0), 16777619); };
    const str = (t: string) => { for (let i = 0; i < t.length; i++) mix(t.charCodeAt(i)); };
    const keys = (m: Map<string, BoneKey[]>) => { for (const [n, ks] of m) { str(n); for (const k of ks) { mix(k.tick); mix(k.rot.x); mix(k.rot.y); mix(k.rot.z); mix(k.rot.w); mix(k.pos.x); mix(k.pos.y); mix(k.pos.z); mix(k.auto ? 1 : 0); mix(k.pole ? 1 : 0); str(k.interp ?? ''); for (const c of Object.values(k.h ?? {})) { str(c.hl); str(c.hr); } } } };
    keys(this.boneKeys); for (const d of this.setDeltas) { str(d.match); keys(d.keys); }
    for (const [p, on] of this.active.steady) { str(p); mix(on ? 1 : 0); } mix(this.steadyDefault ? 1 : 0);
    for (const o of this.active.carry) { str(o.bone); for (const d of o.d) for (const v of d) mix(v); for (const x of o.w ?? []) mix(x[1]); } mix(this.carryOff ? 1 : 0);
    str(this.editClipKey ?? ''); mix(this.clipEnd ?? -1); mix(this.freezeAt ?? -1); for (const [n, t] of this.boneFreeze) { str(n); mix(t); } mix(this.lengthScale);
    return h;
  }
  /** Each keyed limb's hand/foot at every one of its key frames, as an offset from where the clip puts it there. */
  private refreshLimbTargets() {
    const chains = this.keyedChains();
    if (!chains.length || !this.rigs.clip) { this.limbCache.delete(this.active); return; }
    const sig = this.editSig(), cached = this.limbCache.get(this.active);
    if (cached && cached.sig === sig) return;
    const [lo, hi] = this.clipTickRange(), tracks = new Map<string, LimbTrack>();
    const ticksOf = (chain: string[]) => [...new Set(chain.flatMap((n) => (this.boneKeys.get(n) ?? []).map((k) => k.tick)))].filter((t) => t >= lo && t <= hi).sort((a, b) => a - b);
    for (const chain of chains) tracks.set(chain[2], { chain, ticks: ticksOf(chain), ease: [], smooth: [], d: [], q: [], p: [] });
    const back = this.samplingState(), wasPlaying = this.playing;
    this.playing = false; this.limbSampling = true;
    try {
      const all = [...new Set([...tracks.values()].flatMap((t) => t.ticks))].sort((a, b) => a - b);
      const P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), bP = new THREE.Vector3(), bQ = new THREE.Quaternion();
      for (const t of all) {
        this.poseAtTick(t);
        for (const tr of tracks.values()) {
          const i = tr.ticks.indexOf(t); if (i < 0) continue;
          const o = this.skelParentOf(tr.chain[2]), inv = o ? o.matrixWorld.clone().invert() : new THREE.Matrix4();
          inv.clone().multiply(this.bodyBones.get(tr.chain[2])!.matrixWorld).decompose(P, Q, S);
          inv.clone().multiply(this.baseWorldOf(tr.chain[2])).decompose(bP, bQ, S);
          tr.d[i] = P.clone().sub(bP); tr.q[i] = Q.clone().multiply(bQ.clone().invert());
          const [R, M, E] = tr.chain.map((n) => this.bodyBones.get(n)!.getWorldPosition(new THREE.Vector3()));
          tr.p[i] = this.keyBend(tr.chain, R, M, E).transformDirection(inv);
          const k = tr.chain.map((n) => this.boneKeys.get(n)?.find((x) => x.tick === t)).find((x) => !!x);
          tr.ease[i] = k?.interp;
          tr.smooth[i] = !!k?.h && Object.values(k.h).some((c) => c.hl === 'auto' || c.hr === 'auto');
        }
      }
    } finally { this.limbSampling = false; this.playing = wasPlaying; back(); }
    this.limbCache.set(this.active, { sig, targets: tracks });
  }
  /** Which way a keyed knee or elbow bends; a limb keyed nearly straight has no say, so it gets the joint's natural way. */
  private keyBend(chain: string[], R: THREE.Vector3, M: THREE.Vector3, E: THREE.Vector3): THREE.Vector3 {
    const axis = E.clone().sub(R), len = axis.length(); axis.normalize();
    const bend = M.clone().sub(R); bend.addScaledVector(axis, -bend.dot(axis));
    if (bend.length() > 0.08 * len) return bend.normalize();
    return this.twistNeutral(chain[2], axis, this.characterForward()) ?? this.computePoleDir(chain, R, E, M);
  }
  /** The bend direction between keys, carried round from one key's to the next so the knee never swings out of line mid-way. */
  private limbBendAt(tr: LimbTrack, tick: number): THREE.Vector3 {
    const n = tr.ticks.length;
    if (tick <= tr.ticks[0] || n === 1) return tr.p[0].clone();
    if (tick >= tr.ticks[n - 1]) return tr.p[n - 1].clone();
    let i = 0; while (i < n - 2 && tick > tr.ticks[i + 1]) i++;
    if (tr.ease[i] === 'constant') return tr.p[i].clone();
    const u = (tick - tr.ticks[i]) / Math.max(1e-6, tr.ticks[i + 1] - tr.ticks[i]);
    return tr.p[i].clone().applyQuaternion(new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(tr.p[i], tr.p[i + 1]), u));
  }
  private limbOffsetAt(tr: LimbTrack, tick: number): { d: THREE.Vector3; q: THREE.Quaternion } {
    const n = tr.ticks.length;
    if (tick <= tr.ticks[0] || n === 1) return { d: tr.d[0].clone(), q: tr.q[0].clone() };
    if (tick >= tr.ticks[n - 1]) return { d: tr.d[n - 1].clone(), q: tr.q[n - 1].clone() };
    let i = 0; while (i < n - 2 && tick > tr.ticks[i + 1]) i++;
    const h = Math.max(1e-6, tr.ticks[i + 1] - tr.ticks[i]), u = (tick - tr.ticks[i]) / h, e = tr.ease[i];
    if (e === 'constant') return { d: tr.d[i].clone(), q: tr.q[i].clone() };
    if (e === 'linear') return { d: tr.d[i].clone().lerp(tr.d[i + 1], u), q: tr.q[i].clone().slerp(tr.q[i + 1], u) };
    // Cubic Hermite through the keys: a smoothed key passes straight through, any other key (and the ends) eases to a stop
    const slope = (j: number, v: (k: number) => number) => tr.smooth[j] && j > 0 && j < n - 1 ? (v(j + 1) - v(j - 1)) / Math.max(1e-6, tr.ticks[j + 1] - tr.ticks[j - 1]) : 0;
    const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const herm = (v: (k: number) => number) => h00 * v(i) + h10 * h * slope(i, v) + h01 * v(i + 1) + h11 * h * slope(i + 1, v);
    const qs = tr.q.map((q) => q.clone()); for (let j = 1; j < n; j++) if (qs[j].dot(qs[j - 1]) < 0) qs[j].set(-qs[j].x, -qs[j].y, -qs[j].z, -qs[j].w);
    const d = new THREE.Vector3(herm((k) => tr.d[k].x), herm((k) => tr.d[k].y), herm((k) => tr.d[k].z));
    const q = new THREE.Quaternion(herm((k) => qs[k].x), herm((k) => qs[k].y), herm((k) => qs[k].z), herm((k) => qs[k].w)).normalize();
    return { d, q };
  }
  private applyPlantLocks(tick: number) {
    const chains = this.lockedChains(), keyed = this.limbSampling ? undefined : this.limbCache.get(this.active)?.targets;
    if (!chains.length && !keyed?.size) return;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
    for (const tr of keyed?.values() ?? []) {
      const [up, mid, end] = tr.chain.map((n) => this.bodyBones.get(n)!); if (!up || !mid || !end || !tr.ticks.length) continue;
      const o = this.skelParentOf(tr.chain[2]), om = o ? o.matrixWorld : new THREE.Matrix4(), off = this.limbOffsetAt(tr, tick);
      new THREE.Matrix4().copy(om).invert().multiply(this.baseWorldOf(tr.chain[2])).decompose(T, Q, S);
      const target = new THREE.Matrix4().compose(T.add(off.d), off.q.multiply(Q), S);
      new THREE.Matrix4().multiplyMatrices(om, target).decompose(T, Q, S);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      this.solveIk(tr.chain, T.clone(), tr.p.length === tr.ticks.length && !this.autoSkip.has('keybend') ? this.limbBendAt(tr, tick).transformDirection(om) : this.computePoleDir(tr.chain, R, T, M), R.distanceTo(M), M.distanceTo(E));
      if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(Q)); end.updateMatrixWorld(true); }
    }
    for (const chain of chains) {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      this.baseWorldOf(chain[2]).decompose(T, Q, S);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      const pole = this.basePoleAround(chain, R, T).applyAxisAngle(T.clone().sub(R).normalize(), this.kneeAngleAt(chain, tick)); // hidden pin keys are a byproduct, so they never steer the knee
      this.solveIk(chain, T.clone(), pole, R.distanceTo(M), M.distanceTo(E));
      if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(Q)); end.updateMatrixWorld(true); }
    }
  }
  /** Every IK-solved limb keyed on every frame, for export only: the .x plays its keys straight, with no solver. */
  private bakedLimbs(): Map<string, BoneKey[]> {
    const chains = [...this.lockedChains(), ...this.keyedChains(), ...this.gripChains(), ...this.contactChains()], acc = new Map<string, BoneKey[]>();
    // In the game the prop bones hang off Bip01, not the hands, so a weapon only follows an edited hand if its own track is baked too.
    // A follow lane has no game equivalent at all, so a laned prop is always baked to where it is drawn.
    const laned = (p: string) => (this.grips.get(p)?.keys.length ?? 0) > 0, carried = this.active.carry.length ? this.carriedBones() : [];
    const props = CharacterEngine.PROP_HAND.map(([p]) => p).filter((p) => this.bodyBones.has(p) && (laned(p) || ((chains.length > 0 || this.active.carry.length > 0 || this.propSteady(p)) && this.clipAnimatesProp(p))));
    if ((!chains.length && !props.length && !carried.length) || !this.rigs.clip) return acc;
    const bones = [...new Set([...chains.flat(), ...props, ...carried])];
    const [lo, hi] = this.clipTickRange(), back = this.samplingState(), wasPlaying = this.playing;
    const ticks = [...new Set([lo, ...this.editFramesCached().filter((t) => t > lo && t < hi), hi])];
    const partner = this.contactChains().length ? this.pairPartnerOf(this.active) : null, partnerDone = partner?.finished ?? false;
    this.playing = false;
    for (const t of ticks) {
      if (partner) { // contacts bake against the partner on the same frame, solved in the same order as playback
        this.posePartnerAt(partner, this.sceneTimeOfTick(this.active, t));
        const defer = this.contactDefer; this.contactDefer = true;
        this.poseAtTick(t);
        this.contactDefer = defer;
        const p = this.pair!;
        this.settlePairContacts(this.actorById(p.holder)!, this.actorById(p.held)!);
      } else this.poseAtTick(t);

      for (const n of bones) {
        const b = this.bodyBones.get(n)!, base = this.active.carryClean.get(n) ?? this.boneBase.get(n); if (!base) continue;
        let arr = acc.get(n); if (!arr) { arr = []; acc.set(n, arr); }
        arr.push({ tick: t, rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos), auto: true, interp: 'linear' });
      }
    }
    for (const p of props) { const arr = acc.get(p); if (arr && arr.every((k) => Math.abs(k.rot.w) > 0.999999 &&k.pos.lengthSq() < 1e-10)) acc.delete(p); } // the weapon never left its clip track
    this.playing = wasPlaying;
    if (partner) { this.posePartnerAt(partner, this.t); partner.finished = partnerDone; }
    back();
    this.applyBoneOverrides();
    return acc;
  }
  /** Pose another survivor at scene time T without touching the playhead or the UI. */
  private posePartnerAt(b: Actor, T: number) {
    if (!b.rigs.clip) return;
    this.withActor(b, () => {
      const posing = !b.loadingClip && (this.editMode || this.previewActive());
      if (posing) this.restoreBase();
      this.applyTick(this.tickOf(b, T));
      if (!posing) return;
      const d = this.contactDefer; this.contactDefer = true;
      this.captureBoneBase(); this.applyBoneOverrides();
      this.contactDefer = d;
    });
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
  private followPoseOf(prop: string, tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick())): { quat: THREE.Quaternion; pos: THREE.Vector3 } | null {
    const hand = CharacterEngine.PROP_HAND.find(([p]) => p === prop)?.[1];
    if (!hand) return null;
    const pb = this.bodyBones.get(prop), hb = this.bodyBones.get(hand), off = this.propClipRel.get(prop);
    if (!pb || !hb || !off || !pb.parent) return null;
    // Caller must have the world matrices current (posePropFollow updates once before its loop; the per-action
    // callers below refresh once). Do NOT updateMatrixWorld here - it runs per prop per drag frame and lags.
    const s = this.followBusy ? null : this.sampleFollow(prop, tick);
    const target = new THREE.Matrix4().multiplyMatrices(hb.matrixWorld, off); // prop world := (edited) hand world . clip-pose relationship
    if (s?.att) target.multiply(new THREE.Matrix4().compose(s.att.pos, s.att.rot, ONE));
    const parentInv = pb.parent.matrixWorld.clone().invert();
    const local = parentInv.clone().multiply(target); // into the prop's parent frame
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    local.decompose(p, q, sc);
    const base = this.boneBase.get(prop);
    if (this.active.carry.length && !this.carryOff) { target.multiply(this.propNudge(prop, this.carryU(tick))); parentInv.clone().multiply(target).decompose(p, q, sc); }
    if (!s?.rel || s.w >= 1 - 1e-6 || !base) return { quat: q, pos: p };
    const free = this.freeLocal(s.rel, parentInv, base);
    const fp = new THREE.Vector3(), fq = new THREE.Quaternion();
    free.decompose(fp, fq, sc);
    return { quat: fq.slerp(q, s.w), pos: fp.lerp(p, s.w) };
  }
  /** Where a let-go prop is, prop-parent local: frozen where it was released (relative to the survivor), or the clip's motion carried on from there. */
  private freeLocal(lg: GripKey, parentInv: THREE.Matrix4, base: { quat: THREE.Quaternion; pos: THREE.Vector3 }): THREE.Matrix4 {
    if (lg.fz && lg.wp && lg.wq) return parentInv.clone().multiply(this.active.root.matrixWorld).multiply(new THREE.Matrix4().compose(lg.wp, lg.wq, ONE));
    return new THREE.Matrix4().compose(lg.pos, lg.rot, ONE).multiply(new THREE.Matrix4().compose(base.pos, base.quat, ONE));
  }
  /** Follow weight at `tick`, eased like a grip, with the let-go key the prop is free from and the seated pick-up key in effect. */
  private sampleFollow(prop: string, tick: number): { w: number; rel: GripKey | null; att: GripKey | null } {
    const ks = this.grips.get(prop)?.keys;
    if (!ks?.length || !this.followDef(prop)) return { w: 1, rel: null, att: null };
    let w: number;
    if (tick <= ks[0].tick) w = ks[0].w;
    else if (tick >= ks[ks.length - 1].tick) w = ks[ks.length - 1].w;
    else { let i = 0; while (i < ks.length - 2 && tick >= ks[i + 1].tick) i++; const a = ks[i], b = ks[i + 1], u = (tick - a.tick) / Math.max(1e-6, b.tick - a.tick); w = a.w + (b.w - a.w) * u * u * (3 - 2 * u); }
    let rel: GripKey | null = null, first: GripKey | null = null, att: GripKey | null = null;
    for (let i = 0; i < ks.length; i++) {
      const k = ks[i], p = i ? ks[i - 1] : null;
      if (k.w < 0.5 && (!p || p.w >= 0.5)) { if (!first) first = k; if ((p ? p.tick : k.tick) <= tick) rel = k; }
      else if (k.w >= 0.5 && p && p.w < 0.5 && p.tick <= tick) att = k.st ? k : null;
      else if (k.w >= 0.5 && !p && k.st) att = k;
    }
    return { w: Math.max(0, Math.min(1, w)), rel: rel ?? first, att };
  }
  private followBusy = false; // a capture is sampling other frames: props read as plainly following
  /** Record, on the lane keys at `ticks`, where the prop is at that switch: a let-go keeps the clip-motion carry and the
   *  survivor-relative spot, a seated pick-up its spot on the hand. Captured once, so later arm edits never drag a let-go prop along. */
  private captureFollow(prop: string, ticks: Iterable<number>) {
    const d = this.followDef(prop), g = this.grips.get(prop), only = new Set(ticks);
    const pb = d && this.bodyBones.get(d.prop), hb = d && this.bodyBones.get(d.hand);
    if (!d || !g || !pb || !hb || !only.size || !this.rigs.clip) return;
    const back = this.samplingState(), wasPlaying = this.playing, sc = new THREE.Vector3();
    this.followBusy = true; this.playing = false;
    try {
      let lg: GripKey | null = null;
      for (let i = 0; i < g.keys.length; i++) {
        const k = g.keys[i], p = i ? g.keys[i - 1] : null;
        const letGo = k.w < 0.5 && (!p || p.w >= 0.5), pickUp = k.w >= 0.5 && !!p && p.w < 0.5 && !!k.st;
        if ((letGo || (pickUp && lg)) && only.has(k.tick)) {
          this.poseAtTick(k.tick); // a let-go records the spot on its own frame, so the item stays where it was when released
          this.rigs.bodyRig()?.root.updateMatrixWorld(true);
          const off = this.propClipRel.get(d.prop), base = this.boneBase.get(d.prop);
          if (off && base && pb.parent) {
            const follow = hb.matrixWorld.clone().multiply(off), parentInv = pb.parent.matrixWorld.clone().invert();
            const seat = this.sampleFollow(d.prop, k.tick - 1).att;
            if (letGo) {
              if (seat) follow.multiply(new THREE.Matrix4().compose(seat.pos, seat.rot, ONE));
              parentInv.clone().multiply(follow).multiply(new THREE.Matrix4().compose(base.pos, base.quat, ONE).invert()).decompose(k.pos, k.rot, sc);
              k.wp = new THREE.Vector3(); k.wq = new THREE.Quaternion();
              this.active.root.matrixWorld.clone().invert().multiply(follow).decompose(k.wp, k.wq, sc);
            } else {
              const free = pb.parent.matrixWorld.clone().multiply(this.freeLocal(lg!, parentInv, base));
              follow.invert().multiply(free).decompose(k.pos, k.rot, sc);
            }
          }
        }
        if (letGo) lg = k;
      }
    } finally { this.followBusy = false; this.playing = wasPlaying; back(); }
  }
  /** The seated pick-ups after a let-go hold their spot relative to it, so they re-seat when it changes. */
  private stayTicksAfter(prop: string, tick: number): number[] {
    return (this.grips.get(prop)?.keys ?? []).filter((k) => k.st && k.w >= 0.5 && k.tick > tick).map((k) => k.tick);
  }
  private posePropFollow() {
    const root = this.rigs.bodyRig()?.root; if (!root) return;
    root.updateMatrixWorld(true); // the hands are now at their posed transform
    const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick()); // paused: sample on the frame line the key was written to (matches applyBoneOverrides), so the offset never decays toward the endpoint anchors
    for (const [prop] of CharacterEngine.PROP_HAND) {
      if (this.drag?.grab === prop) continue; // being dragged now: let the drag own it (commit reads the fresh follow pose)
      if (this.boneModal?.bones.includes(prop)) continue; // a G/R modal on this prop owns its transform; don't clobber the modal's rotation
      const pose = this.followPoseOf(prop, tick); if (!pose) continue;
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
  private cloneKeys(keys: BoneKey[]): BoneKey[] { return keys.map((k) => ({ ...copyCurve(k), tick: k.tick, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee })); }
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
    return a.every((k, i) => k.tick === b[i].tick && k.rot.equals(b[i].rot) && k.pos.equals(b[i].pos) && curvesEqual(k, b[i]));
  }
  private pushBoneHistory(before: Map<string, EditSnap>, after: Map<string, EditSnap>) {
    let changed = false;
    for (const [n, b] of before) { const a = after.get(n); if (!a || !this.keysEqual(a.keys, b.keys) || !!a.pending !== !!b.pending) { changed = true; break; } }
    if (changed) this.pushAnim(() => { this.plantAnchors.clear(); this.restoreEdits(before); }, () => { this.plantAnchors.clear(); this.restoreEdits(after); });
  }
  /** Reset the edits on these bones to the clip pose (one undo entry). */
  /** What resetting these pose nodes clears: each node's own chain, and the hidden pins it left on limbs it held in place. */
  private resetScope(nodes: string[]): { bones: string[]; pins: string[] } {
    const bones = new Set<string>(), pins = new Set<string>();
    for (const n of nodes) {
      const h = this.activeHandles().find((x) => x.bone === n);
      const own = h ? this.ownedByHandle(h) : [n];
      for (const b of own) bones.add(b);
      if (h) for (const c of [...this.pinChainsOf(h), ...this.legChainsBelow(own)]) for (const b of c) pins.add(b);
    }
    return { bones: [...bones], pins: [...pins].filter((b) => !bones.has(b)) };
  }
  nodesEdited(nodes: string[]): boolean { return this.resetScope(nodes).bones.some((b) => this.boneKeys.has(b) || this.liveEdits.has(b)); }
  /** Put pose nodes back to the clip: their chains lose every key, and limbs they pinned lose the pins (their own edits stay). */
  resetNodes(nodes: string[]) {
    const { bones, pins } = this.resetScope(nodes);
    const pinned = pins.filter((b) => this.boneKeys.get(b)?.some((k) => k.auto)), touched = [...bones, ...pinned];
    const before = this.snapshotEdits(touched);
    for (const n of bones) { this.boneKeys.delete(n); this.liveEdits.delete(n); }
    for (const n of pinned) { const keep = this.boneKeys.get(n)!.filter((k) => !k.auto); if (keep.length) this.boneKeys.set(n, keep); else this.boneKeys.delete(n); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(touched));
  }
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
    if (h.bone.includes('Clavicle')) return [h.bone.includes('_L_') ? CharacterEngine.L_ARM : CharacterEngine.R_ARM]; // a shoulder moves under a hand that stays put
    return [];
  }
  /** Legs a rotation of `bones` would swing (a rotated bone sits above the thigh) that are not rotated themselves. */
  private legChainsBelow(bones: string[]): string[][] {
    const rotated = new Set(bones);
    return [CharacterEngine.R_LEG, CharacterEngine.L_LEG].filter((chain) => {
      if (chain.some((n) => rotated.has(n))) return false;
      for (let o = this.bodyBones.get(chain[0])?.parent ?? null; o; o = o.parent) if (rotated.has(o.name)) return true;
      return false;
    });
  }
  /** The spine joints an aim handle bends (from the grabbed joint up to the head). */
  private spineChainOf(bone: string): string[] {
    const k = CharacterEngine.SPINE_COLUMN.indexOf(bone);
    return k >= 0 ? CharacterEngine.SPINE_COLUMN.slice(k).filter((n) => this.bodyBones.has(n)) : [bone];
  }
  /** Every bone a handle edits. */
  private affectedForHandle(h: { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }): string[] {
    if (h.role === 'free') return [h.bone]; // a prop node moves only itself
    if ((h.role === 'ik' || h.role === 'pole') && h.chain) return [...h.chain];
    const pinBones = this.pinChainsOf(h).flat();
    const driven = h.role === 'move' ? ['Bip01_Pelvis', ...pinBones] : [...this.spineChainOf(h.bone), ...pinBones];
    return [...new Set(driven)].filter((n) => this.bodyBones.has(n));
  }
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
  hasCurrentEdits(): boolean { return this.boneKeys.size > 0 || this.grips.size > 0 || this.active.carry.length > 0 || this.liveEdits.size > 0 || this.lengthScale !== 1 || this.clipEnd != null || this.freezeAt != null || this.boneFreeze.size > 0 || this.markers.length > 0; }
  /** Drop every edit for a clip so it plays vanilla again: its stored project entry, plus the live edits if it's the current clip. */
  forgetClipEdits(clip: { rel?: string; name: string }) {
    const key = clip.rel || clip.name;
    if (this.currentClip && (this.currentClip.rel || this.currentClip.name) === key) {
      if (this.active.carryClean.size) this.restoreBase();
      this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear(); this.active.carry = []; this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null; this.boneFreeze = new Map();
      this.framesCache = null; this.active.spanSecCache = null; this.holdTick = null;
      if (this.editMode) this.refreshCarry();
      else if (this.boneBase.size) { this.restoreBase(); this.rigs.setTime(this.rigs.time()); } // a preview override is still on the bones and nothing else will re-pose them: put them back on the clean clip pose
      this.onBoneEdit?.();
    }
    this.project.delete(key);
  }
  /** Put the open clip back to how it came: keys, grips, contacts, retime, trim and freeze. One undo step. */
  resetCurrentClip(): boolean {
    if (!this.editClipKey || !this.currentClip) return false;
    this.syncCurrentToProject();
    const key = this.editClipKey, saved = this.project.get(key);
    if (!saved && !this.liveEdits.size) return false;
    const before = saved ? this.cloneEntry(saved) : null;
    const land = (e: ProjEntry | null) => {
      if (e) this.project.set(key, this.cloneEntry(e)!); else this.project.delete(key);
      this.liveEdits.clear(); this.plantAnchors.clear();
      this.rebindCurrentFromProject();
      this.onBoneEdit?.();
    };
    land(null);
    this.pushAnim(() => land(before), () => land(null));
    return true;
  }
  /** Every bone's local transform on the open clip's last frame, edits and solved limbs included. */
  captureEndPose(): Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }> | null {
    if (!this.rigs.clip) return null;
    if (!this.bodyBones.size) this.buildBoneMap();
    const [, hi] = this.clipTickRange(), back = this.samplingState(), wasPlaying = this.playing;
    this.playing = false;
    this.poseAtTick(hi);
    const out = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
    for (const [n, b] of this.bodyBones) if (n !== 'Translation_Data') out.set(n, { quat: b.quaternion.clone(), pos: b.position.clone() });
    this.playing = wasPlaying;
    back();
    if (this.editMode || this.previewActive()) this.applyBoneOverrides();
    return out;
  }
  physicsViewOn() { return this.physicsOn; }
  /** Show the active survivor's centre of mass, momentum and supports over its clip, re-read after each edit. */
  setPhysicsView(on: boolean) {
    this.physicsOn = on; this.physicsTried = ''; this.physicsDue = 0;
    if (on) this.runPhysics(); else { this.dropPhysics(); this.onPhysics?.(null); }
  }
  physicsSummary(): PhysicsSummary | null {
    const p = this.physics; if (!p || p.actor !== this.active) return null;
    const t = p.ticks, last = t.length - 1;
    return { mass: p.res.mass, intervals: p.res.intervals.map((iv) => ({ kind: iv.kind, from: t[iv.from], to: t[Math.min(last, iv.to + 1)], accErr: iv.accErr, lDrift: iv.lDrift })) };
  }
  physicsPanel(): PhysicsPanel | null {
    const p = this.physics; if (!p || p.actor !== this.active) return null;
    const i = this.physicsFrameIndex(p.ticks), clip = this.physClipOf(this.active), frame = (k: number) => this.frameOfTick(p.ticks[k]);
    const fl = new Map((p.fix?.flights ?? []).map((f) => [f.from, f]));
    return {
      mass: p.res.mass, massTyped: this.physMass.has(this.active.id), ...this.physFix,
      supports: p.res.frames[i].ends.map((e) => ({ id: e.id, label: END_LABELS[e.id], on: e.fulcrum, forced: e.forced })),
      flights: p.res.intervals.filter((iv) => iv.kind === 'air').map((iv) => {
        const f = fl.get(iv.from);
        return { from: frame(iv.from), to: frame(iv.to), at: p.ticks[iv.from], skip: clip.skip.includes(iv.from), move: f?.maxMove ?? 0, turn: f?.maxTurn ?? 0, apex: f?.apexShift ?? 0, before: iv.accErr, after: f?.accErrAfter ?? iv.accErr };
      }),
    };
  }
  /** Weight in kg for the active survivor, or null to go back to the estimate from its body type. */
  setPhysicsMass(kg: number | null) {
    if (kg == null || !Number.isFinite(kg)) this.physMass.delete(this.active.id); else this.physMass.set(this.active.id, Math.max(10, Math.min(300, kg)));
    this.rerunPhysics();
  }
  setPhysicsFix(o: Partial<{ blend: number; spin: boolean; preview: boolean }>) {
    this.physFix = { ...this.physFix, ...o, blend: Math.max(0, Math.min(15, Math.round(o.blend ?? this.physFix.blend))) };
    this.rerunPhysics();
  }
  /** Leave one airborne stretch (by its first tick) out of the fix, or put it back. */
  setFlightSkip(tick: number, skip: boolean) {
    const p = this.physics; if (!p) return;
    const i = p.ticks.indexOf(tick); if (i < 0) return;
    const c = this.physClipOf(this.active);
    c.skip = c.skip.filter((x) => x !== i).concat(skip ? [i] : []);
    this.rerunPhysics();
  }
  /** Flip whether a hand or foot carries the body over the stretch around the playhead; again to go back to automatic. */
  toggleSupport(end: EndId) {
    const p = this.physics; if (!p) return;
    const i = this.physicsFrameIndex(p.ticks), at = (k: number) => p.res.frames[k].ends.find((e) => e.id === end);
    const here = at(i); if (!here) return;
    let a = i, b = i;
    while (a > 0 && at(a - 1)?.fulcrum === here.fulcrum && at(a - 1)?.forced === here.forced) a--;
    while (b < p.ticks.length - 1 && at(b + 1)?.fulcrum === here.fulcrum && at(b + 1)?.forced === here.forced) b++;
    const c = this.physClipOf(this.active);
    c.overrides = c.overrides.filter((o) => o.end !== end || o.to < a || o.from > b);
    if (!here.forced) c.overrides.push({ end, from: a, to: b, on: !here.fulcrum });
    c.skip = [];
    this.rerunPhysics();
  }
  /** Key the previewed fix into the body root on every corrected frame. One undo step. */
  applyPhysicsFix(): number {
    const p = this.physics, bip = this.bodyBones.get('Bip01');
    if (!p || p.actor !== this.active || !p.fix || !this.editClipKey || !bip?.parent) return 0;
    const n = p.ticks.length, want = new Set<number>();
    p.fix.fixes.forEach((f, i) => { if (f) for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < n) want.add(k); });
    if (!want.size) return 0;
    const frames = [...want].sort((x, y) => x - y);
    const before = this.snapshotEdits(['Bip01']), back = this.samplingState(), wasPlaying = this.playing, body = this.rigs.bodyRig()!;
    const plan: { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3 }[] = [];
    const wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3(), m = new THREE.Matrix4();
    this.playing = false;
    try {
      for (const i of frames) {
        this.poseAtTick(p.ticks[i]);
        body.root.updateMatrixWorld(true);
        const base = this.boneBase.get('Bip01'); if (!base) continue;
        bip.matrixWorld.decompose(wp, wq, ws);
        const f = p.fix.fixes[i];
        if (f) {
          const pv = new THREE.Vector3(...f.pivot), r = new THREE.Quaternion(f.rot[0], f.rot[1], f.rot[2], f.rot[3]);
          wp.sub(pv).applyQuaternion(r).add(pv).add(new THREE.Vector3(...f.move));
          wq.premultiply(r);
        }
        m.compose(wp, wq, ws).premultiply(bip.parent.matrixWorld.clone().invert());
        const lp = new THREE.Vector3(), lq = new THREE.Quaternion(), ls = new THREE.Vector3();
        m.decompose(lp, lq, ls);
        plan.push({ tick: p.ticks[i], rot: base.quat.clone().invert().multiply(lq), pos: lp.sub(base.pos) });
      }
    } finally {
      this.playing = wasPlaying;
      back();
    }
    const lo = plan[0].tick, hi = plan[plan.length - 1].tick, ours = new Set(plan.map((x) => this.snapTick(x.tick)));
    const kept = (this.boneKeys.get('Bip01') ?? []).filter((k) => k.tick < lo || k.tick > hi || ours.has(k.tick));
    if (kept.length) this.boneKeys.set('Bip01', kept); else this.boneKeys.delete('Bip01');
    this.liveEdits.delete('Bip01');
    for (const k of plan) {
      this.setKey('Bip01', k.tick, k.rot, k.pos, true, true);
      const key = this.boneKeys.get('Bip01')?.find((x) => x.tick === this.snapTick(k.tick));
      if (key) key.interp = 'linear';
    }
    if (this.editMode || this.previewActive()) { this.captureBoneBase(); this.applyBoneOverrides(); }
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(['Bip01']));
    return plan.length;
  }
  pairPhysics(): PairPhysicsInfo | null {
    const p = this.pair; if (!p) return null;
    const r = this.pairPhys, c = this.pairPhysCfg;
    const fresh = !!r && r.sig === this.pairPhysSig();
    return {
      holder: { ...c.holder, mass: c.holder.mass ?? massOf(this.actorById(p.holder)?.bodyShape ?? null) },
      held: { ...c.held, mass: c.held.mass ?? massOf(this.actorById(p.held)?.bodyShape ?? null) },
      friction: c.friction, ran: fresh, stale: !!r && !fresh,
      moved: fresh ? r!.sim.drift.map((d) => Math.max(...d)) as [number, number] : null,
      contacts: fresh ? r!.grips.filter((g) => g.w.some((w) => w > 0.02)).length : 0,
    };
  }
  setPairPhysics(o: { holder?: Partial<PairActorPhys>; held?: Partial<PairActorPhys>; friction?: number }) {
    const c = this.pairPhysCfg, clamp = (v: number) => Math.max(0, Math.min(1, v));
    const merge = (a: PairActorPhys, b?: Partial<PairActorPhys>): PairActorPhys => (b ? { hold: clamp(b.hold ?? a.hold), muscle: clamp(b.muscle ?? a.muscle), mass: b.mass === undefined ? a.mass : b.mass == null || !Number.isFinite(b.mass) ? null : Math.max(10, Math.min(300, b.mass)) } : a);
    this.pairPhysCfg = { holder: merge(c.holder, o.holder), held: merge(c.held, o.held), friction: o.friction == null ? c.friction : Math.max(0, Math.min(2, o.friction)) };
    if (this.pairPhys) this.simulatePairPhysics();
  }
  /** Run both survivors through the pair sim and show the result as a ghost. Nothing is keyed yet. */
  simulatePairPhysics(): boolean {
    this.clearPairPhysics();
    const smp = this.samplePair(); if (!smp) return false;
    const c = this.pairPhysCfg, [h, d] = smp.actors;
    const sim = simulatePair([
      { poses: smp.poses[0], mass: c.holder.mass ?? massOf(h.bodyShape), hold: c.holder.hold, muscle: c.holder.muscle },
      { poses: smp.poses[1], mass: c.held.mass ?? massOf(d.bodyShape), hold: c.held.hold, muscle: c.held.muscle },
    ], smp.grips, { times: smp.times, friction: c.friction });
    if (!sim) return false;
    const ghost = this.buildPairGhost(smp.poses, sim);
    this.scene.add(ghost);
    this.pairPhys = { sig: this.pairPhysSig(), ...smp, sim, ghost };
    this.tickPairGhost();
    return true;
  }
  clearPairPhysics() {
    const r = this.pairPhys; if (!r) return;
    this.scene.remove(r.ghost); r.ghost.geometry.dispose(); (r.ghost.material as THREE.Material).dispose();
    this.pairPhys = null;
  }
  /** Key the simulated reaction into both clips: the pelvis shift on Bip01, each segment's turn on its bone. One undo step. */
  applyPairPhysics(): number {
    const r = this.pairPhys; if (!r || r.sig !== this.pairPhysSig()) return 0;
    const names = ['Bip01', ...CharacterEngine.PAIR_BAKE.map(([n]) => n)];
    const before = r.actors.map((a) => this.withActor(a, () => this.snapshotEdits(names.filter((n) => a.bodyBones.has(n)))));
    let total = 0;
    r.actors.forEach((a, ai) => this.withActor(a, () => { if (this.editClipKey) total += this.bakePairActor(r, ai); }));
    if (!total) return 0;
    const after = r.actors.map((a) => this.withActor(a, () => this.snapshotEdits(names.filter((n) => a.bodyBones.has(n)))));
    const land = (snaps: Map<string, EditSnap>[]) => { r.actors.forEach((a, ai) => this.withActor(a, () => this.restoreEdits(snaps[ai]))); this.poseAllActors(); this.solveScene(); };
    this.pushProp(() => land(before), () => land(after), null);
    this.clearPairPhysics();
    this.poseAllActors(); this.solveScene();
    this.onBoneEdit?.();
    return total;
  }
  private static readonly PAIR_BAKE: [string, SegmentId][] = [
    ['Bip01_Pelvis', 'lowerTrunk'], ['Bip01_Spine', 'midTrunk'], ['Bip01_Spine1', 'upperTrunk'], ['Bip01_Head', 'head'],
    ['Bip01_L_UpperArm', 'lUpperArm'], ['Bip01_L_Forearm', 'lForearm'], ['Bip01_L_Hand', 'lHand'],
    ['Bip01_R_UpperArm', 'rUpperArm'], ['Bip01_R_Forearm', 'rForearm'], ['Bip01_R_Hand', 'rHand'],
    ['Bip01_L_Thigh', 'lThigh'], ['Bip01_L_Calf', 'lShank'], ['Bip01_L_Foot', 'lFoot'],
    ['Bip01_R_Thigh', 'rThigh'], ['Bip01_R_Calf', 'rShank'], ['Bip01_R_Foot', 'rFoot'],
  ];
  private bakePairActor(r: NonNullable<CharacterEngine['pairPhys']>, ai: number): number {
    const sim = r.sim.frames[ai], auth = r.sim.authored[ai], ticks = r.ticks[ai], n = ticks.length;
    const moved = r.sim.drift[ai].map((d) => d > 1e-3);
    const keyed = new Set<number>(); moved.forEach((m, k) => { if (m) for (const j of [k - 1, k, k + 1]) if (j >= 0 && j < n) keyed.add(j); });
    if (!keyed.size) return 0;
    const bip = this.bodyBones.get('Bip01'), pel = this.bodyBones.get('Bip01_Pelvis'), body = this.rigs.bodyRig();
    if (!bip?.parent || !pel || !body) return 0;
    const bones = CharacterEngine.PAIR_BAKE.filter(([b]) => this.bodyBones.has(b));
    const plan = new Map<string, { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3 }[]>();
    const back = this.samplingState(), wasPlaying = this.playing, defer = this.contactDefer;
    const tq = (q: Q4) => new THREE.Quaternion(q[0], q[1], q[2], q[3]), tv = (v: PhysV3) => new THREE.Vector3(v[0], v[1], v[2]);
    this.playing = false; this.contactDefer = true;
    try {
      for (const k of [...keyed].sort((x, y) => x - y)) {
        this.poseAtTick(ticks[k]);
        body.root.updateMatrixWorld(true);
        const S = sim[k], A = auth[k].lowerTrunk, dq = tq(S.lowerTrunk.q).multiply(tq(A.q).invert());
        const pelvis = new THREE.Vector3().setFromMatrixPosition(pel.matrixWorld);
        const moveBy = pelvis.clone().sub(tv(A.x)).applyQuaternion(dq).add(tv(S.lowerTrunk.x)).sub(pelvis);
        const bw = new THREE.Vector3().setFromMatrixPosition(bip.matrixWorld).add(moveBy);
        bip.parent.updateWorldMatrix(true, false);
        bip.position.copy(bip.parent.worldToLocal(bw)); bip.updateMatrixWorld(true);
        const put = (name: string) => { const base = this.boneBase.get(name), b = this.bodyBones.get(name)!; if (!base) return; let l = plan.get(name); if (!l) plan.set(name, l = []); l.push({ tick: ticks[k], rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos) }); };
        put('Bip01');
        for (const [name, seg] of bones) {
          const b = this.bodyBones.get(name)!, s = S[seg]; if (!s || !b.parent) continue;
          b.parent.updateWorldMatrix(true, false);
          b.quaternion.copy(b.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(tq(s.q)));
          b.updateMatrixWorld(true);
          put(name);
        }
      }
    } finally { this.playing = wasPlaying; this.contactDefer = defer; back(); }
    const lo = Math.min(...keyed), hi = Math.max(...keyed);
    for (const [name, keys] of plan) {
      const ours = new Set(keys.map((k) => this.snapTick(k.tick)));
      const kept = (this.boneKeys.get(name) ?? []).filter((k) => k.tick < ticks[lo] || k.tick > ticks[hi] || ours.has(k.tick));
      if (kept.length) this.boneKeys.set(name, kept); else this.boneKeys.delete(name);
      this.liveEdits.delete(name);
      for (const k of keys) {
        this.setKey(name, k.tick, k.rot, k.pos, true, true);
        const key = this.boneKeys.get(name)?.find((x) => x.tick === this.snapTick(k.tick));
        if (key) key.interp = 'linear';
      }
    }
    if (this.editMode || this.previewActive()) { this.captureBoneBase(); this.applyBoneOverrides(); }
    return keyed.size;
  }
  private pairPhysSig() { const p = this.pair; return p ? [p.holder, p.held, p.right, p.fwd, p.yaw, this.editGen, JSON.stringify(this.pairPhysCfg)].join('|') : ''; }
  /** Both survivors on the holder's frames, the held one on the same fraction of its own clip, as drawn but before
   *  contacts pull the limbs: the contacts are what the sim joins. */
  private samplePair(): { actors: [Actor, Actor]; ticks: [number[], number[]]; times: number[]; poses: [Pose[], Pose[]]; grips: SimGrip[] } | null {
    const p = this.pair, h = p && this.actorById(p.holder), d = p && this.actorById(p.held);
    if (!h || !d || !h.rigs.clip || !d.rigs.clip || h.animal || d.animal) return null;
    for (const a of [h, d]) if (!a.bodyBones.size) this.withActor(a, () => this.buildBoneMap());
    const gh = this.withActor(h, () => this.sampleTicks()), rd = this.withActor(d, () => this.clipTickRange());
    if (!gh) return null;
    const ticksH = gh.ticks, span = gh.hi - gh.lo || 1;
    const ticksD = ticksH.map((t) => rd[0] + ((t - gh.lo) / span) * (rd[1] - rd[0]));
    const actors: [Actor, Actor] = [h, d], ticks: [number[], number[]] = [ticksH, ticksD];
    const backs = actors.map((a) => this.withActor(a, () => this.samplingState())), wasPlaying = this.playing, defer = this.contactDefer, done = actors.map((a) => a.finished);
    const poses: [Pose[], Pose[]] = [[], []], grips = new Map<string, SimGrip>();
    const ENDS: Record<string, SimGrip['end']> = { Bip01_L_Hand: 'lHand', Bip01_R_Hand: 'rHand', Bip01_L_Foot: 'lFoot', Bip01_R_Foot: 'rFoot' };
    const wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3();
    this.playing = false; this.contactDefer = true;
    try {
      ticksH.forEach((_, k) => {
        actors.forEach((a, ai) => this.withActor(a, () => this.poseAtTick(ticks[ai][k])));
        for (const a of actors) a.root.updateMatrixWorld(true);
        actors.forEach((a, ai) => {
          const pose: Pose = {};
          for (const [n, b] of a.bodyBones) { b.matrixWorld.decompose(wp, wq, ws); pose[n] = { p: [wp.x, wp.y, wp.z], q: [wq.x, wq.y, wq.z, wq.w] }; }
          poses[ai].push(pose);
          for (const def of CharacterEngine.CONTACT_DEFS) {
            const g = a.grips.get(def.hand), end = ENDS[def.end]; if (!g?.target || !end) continue;
            const key = `${ai}|${def.hand}`;
            let gr = grips.get(key);
            if (!gr) grips.set(key, gr = { actor: ai as 0 | 1, end, partnerBone: g.target, at: Array(k).fill(null), w: Array(k).fill(0) });
            const s = this.sampleGrip(g, ticks[ai][k]), cw = s ? this.contactWorld(actors[1 - ai], g.target, s.pos, s.rot) : null;
            gr.at.push(cw ? [cw.T.x, cw.T.y, cw.T.z] : null); gr.w.push(s && cw ? s.w : 0);
          }
        });
      });
    } finally {
      this.playing = wasPlaying; this.contactDefer = defer;
      actors.forEach((a, ai) => { this.withActor(a, backs[ai]); a.finished = done[ai]; });
      this.poseAllActors(); this.solveScene();
    }
    return { actors, ticks, times: ticksH.map((t) => (t - gh.lo) / gh.tps), poses, grips: [...grips.values()] };
  }
  private buildPairGhost(poses: [Pose[], Pose[]], sim: PairSimResult): THREE.LineSegments {
    const unit = unitOf(poses[0][0]) ?? 1;
    const per = poses[0].map((_, k) => poses.flatMap((ps, ai) => segmentsOf(ps[k], unit, 1).flatMap((s) => {
      const a = sim.authored[ai][k][s.id], m = sim.frames[ai][k][s.id]; if (!a || !m) return [];
      const dq: Q4 = qMulP(m.q, qConjP(a.q));
      return [s.a, s.b].map((pt) => { const r = qRotateP(dq, [pt[0] - a.x[0], pt[1] - a.x[1], pt[2] - a.x[2]]); return new THREE.Vector3(m.x[0] + r[0], m.x[1] + r[1], m.x[2] + r[2]); });
    })));
    const most = Math.max(2, ...per.map((x) => x.length));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(most * 3), 3));
    const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: toneHex('teal'), depthTest: false, depthWrite: false, transparent: true, opacity: 0.9 }));
    line.renderOrder = 998; line.frustumCulled = false;
    line.userData.frames = per;
    return line;
  }
  private tickPairGhost() {
    const r = this.pairPhys; if (!r) return;
    const [h] = r.actors, tick = this.withActor(h, () => this.currentTick()), t = r.ticks[0];
    let k = 0; for (let i = 1; i < t.length; i++) if (Math.abs(t[i] - tick) < Math.abs(t[k] - tick)) k = i;
    const pts = (r.ghost.userData.frames as THREE.Vector3[][])[k], attr = r.ghost.geometry.getAttribute('position') as THREE.BufferAttribute;
    pts.forEach((v, i) => attr.setXYZ(i, v.x, v.y, v.z));
    r.ghost.geometry.setDrawRange(0, pts.length);
    attr.needsUpdate = true;
    r.ghost.visible = r.sig === this.pairPhysSig();
  }
  private physClipOf(a: Actor) {
    const k = `${a.id}|${a.editClipKey ?? a.currentClip?.id ?? ''}`;
    let c = this.physClip.get(k); if (!c) { c = { overrides: [], skip: [] }; this.physClip.set(k, c); }
    return c;
  }
  private rerunPhysics() { if (this.physicsOn) { this.physicsTried = ''; this.runPhysics(); } }
  private physicsSig(a: Actor) { return [a.id, a.currentClip?.id ?? '', a.editClipKey ?? '', a.lengthScale, a.clipEnd ?? '', this.editGen, massOf(a.bodyShape).toFixed(2), this.physMass.get(a.id) ?? '', JSON.stringify(this.physClipOf(a)), JSON.stringify(this.physFix)].join('|'); }
  private dropPhysics() { if (!this.physics) return; this.scene.remove(this.physics.overlay.group); this.physics.overlay.dispose(); this.physics = null; }
  private tickPhysics() {
    const a = this.active, p = this.physics;
    if (p) { p.overlay.group.matrix.copy(p.actor.root.matrixWorld); p.overlay.group.matrixWorldNeedsUpdate = true; }
    const sig = this.physicsSig(a);
    if (p && p.actor === a && p.sig === sig) { p.overlay.setFrame(this.physicsFrameIndex(p.ticks)); return; }
    if (sig === this.physicsTried || this.drag || this.boneModal || a.loadingClip) return;
    const now = performance.now();
    if (!this.physicsDue) { this.physicsDue = now + 250; return; }
    if (now < this.physicsDue) return;
    this.physicsDue = 0;
    this.runPhysics();
  }
  private physicsFrameIndex(ticks: number[]): number {
    const tick = this.currentTick();
    let lo = 0, hi = ticks.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ticks[m] <= tick) lo = m; else hi = m; }
    return Math.abs(ticks[hi] - tick) < Math.abs(ticks[lo] - tick) ? hi : lo;
  }
  private runPhysics() {
    const a = this.active;
    this.physicsTried = this.physicsSig(a);
    const smp = this.samplePhysics();
    const reach = 0.25 * (a.charScale || 1), at = new THREE.Vector3(), clip = this.physClipOf(a);
    const aopts: AnalyseOpts = { mass: this.physMass.get(a.id) ?? massOf(a.bodyShape), overrides: clip.overrides, groundAt: (p) => this.surfaceUnder(a, at.set(p[0], p[1], p[2]), reach) };
    const res = smp && analyse(smp.frames, aopts);
    this.dropPhysics();
    if (!smp || !res) { this.onPhysics?.(null); return; }
    const fix = touchup(smp.frames, res, aopts, { blend: this.physFix.blend, spin: this.physFix.spin, skip: clip.skip });
    a.root.updateMatrixWorld(true);
    const inv = a.root.matrixWorld.clone().invert();
    const toLocal = (v: PhysV3) => new THREE.Vector3(v[0], v[1], v[2]).applyMatrix4(inv);
    const overlay = new PhysicsOverlay(res, toLocal, toLocal([0, smp.frames[0].floorY, 0]).y, this.physFix.preview ? fix : null);
    overlay.group.matrixAutoUpdate = false;
    overlay.group.matrix.copy(a.root.matrixWorld);
    this.scene.add(overlay.group);
    this.physics = { actor: a, sig: this.physicsTried, ticks: smp.ticks, frames: smp.frames, res, fix: fix.flights.length ? fix : null, overlay };
    overlay.setFrame(this.physicsFrameIndex(smp.ticks));
    this.onPhysics?.(this.physicsSummary());
  }
  /** Every bone's unshaped world transform on each frame of the open clip, edits and solved limbs included. */
  /** The open clip's frame ticks, extended through a trim past its end, at 30 fps when it has no frame grid. */
  private sampleTicks(): { ticks: number[]; lo: number; hi: number; tps: number } | null {
    const [lo, hi] = this.clipTickRange(), tps = this.editText ? this.xInfo().tps : 4800;
    const step = this.frameStepTicks() > 0 ? this.frameStepTicks() : tps / 30;
    const ticks: number[] = [];
    const push = (t: number) => { const r = Math.round(t); if (r <= hi && (!ticks.length || r > ticks[ticks.length - 1])) ticks.push(r); };
    for (const t of this.clipFramesUnfiltered()) if (t >= lo) push(t);
    if (ticks.length < 2) { ticks.length = 0; for (let t = lo; t <= hi + 1e-6; t += step) push(t); }
    else for (let t = ticks[ticks.length - 1] + step; t <= hi + 1e-6; t += step) push(t);
    return ticks.length < 2 || ticks.length > 3000 ? null : { ticks, lo, hi, tps };
  }
  private samplePhysics(): { frames: PhysFrame[]; ticks: number[] } | null {
    const a = this.active, body = this.rigs.bodyRig();
    if (!this.rigs.clip || a.animal || !body) return null;
    if (!this.bodyBones.size) this.buildBoneMap();
    const grid = this.sampleTicks(); if (!grid) return null;
    const { ticks, lo, tps } = grid;
    const floorY = this.floorYUnder(a), back = this.samplingState(), wasPlaying = this.playing;
    const frames: PhysFrame[] = [], p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    let td0: PhysV3 | null = null;
    this.playing = false;
    try {
      for (const tick of ticks) {
        this.poseAtTick(tick);
        body.root.updateMatrixWorld(true);
        const pose: Pose = {};
        for (const [n, b] of this.bodyBones) { b.matrixWorld.decompose(p, q, s); pose[n] = { p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w] }; }
        const td = pose.Translation_Data?.p ?? null; // the skeleton stays put while this node carries the clip's travel
        if (td && !td0) td0 = td;
        frames.push({ t: (tick - lo) / tps, floorY, pose, ...(td && td0 ? { shift: [td[0] - td0[0], td[1] - td0[1], td[2] - td0[2]] as PhysV3 } : {}) });
      }
    } finally {
      this.playing = wasPlaying;
      back();
      if (this.editMode || this.previewActive()) this.applyBoneOverrides();
    }
    return { frames, ticks };
  }
  /** Key the open clip's first frame to `pose`, fading back to the clip's own motion over `blendFrames`. One undo step. */
  matchStartPose(pose: Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>, blendFrames: number): number {
    if (!this.rigs.clip || !this.editClipKey) return 0;
    if (!this.bodyBones.size) this.buildBoneMap();
    const [lo, hi] = this.clipTickRange(), wasPlaying = this.playing;
    const fade = blendFrames > 0 ? Math.min(hi, this.snapTick(lo + blendFrames * this.frameStepTicks())) : lo;
    const names = [...pose.keys()].filter((n) => this.bodyBones.has(n));
    const props = new Set(CharacterEngine.PROP_HAND.map(([p]) => p));
    const before = this.snapshotEdits(names), touched = new Set<string>();
    const back = this.samplingState();
    this.playing = false;
    const id = () => ({ rot: new THREE.Quaternion(), pos: new THREE.Vector3() });
    // Props last: their edits sit on top of where the (now matched) hand carries them.
    for (const pass of [names.filter((n) => !props.has(n)), names.filter((n) => props.has(n))]) {
      this.poseAtTick(lo);
      this.rigs.bodyRig()?.root.updateMatrixWorld(true);
      const plan: { n: string; rot: THREE.Quaternion; pos: THREE.Vector3; hold: { rot: THREE.Quaternion; pos: THREE.Vector3 } | null }[] = [];
      for (const n of pass) {
        const base = (props.has(n) ? this.followPoseOf(n, lo) : null) ?? this.boneBase.get(n), want = pose.get(n)!; if (!base) continue;
        const rot = base.quat.clone().invert().multiply(want.quat), pos = want.pos.clone().sub(base.pos);
        const cur = this.sampleBoneDelta(n, lo) ?? id();
        if (Math.abs(cur.rot.dot(rot)) > 0.9999995 && cur.pos.distanceToSquared(pos) < 1e-10) continue; // already starts there
        const keyed = (this.boneKeys.get(n) ?? []).some((k) => k.tick > lo && k.tick <= fade);
        const d = this.sampleBoneDelta(n, fade) ?? id();
        plan.push({ n, rot, pos, hold: fade > lo && !keyed ? { rot: d.rot.clone(), pos: d.pos.clone() } : null });
      }
      for (const p of plan) {
        this.liveEdits.delete(p.n);
        if (p.hold) this.setKey(p.n, fade, p.hold.rot, p.hold.pos, true);
        this.setKey(p.n, lo, p.rot, p.pos, true);
        touched.add(p.n);
      }
    }
    this.playing = wasPlaying;
    back();
    if (this.editMode || this.previewActive()) { this.captureBoneBase(); this.applyBoneOverrides(); }
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
    return touched.size;

  }
  /** Discard both the live keys and the stored project entry for the clip the active survivor has open. */
  forgetCurrentClipEdits() { if (this.currentClip) this.forgetClipEdits(this.currentClip); }
  /** Fold the current clip's live edits into the project store (so switching clips + bulk bake see them). */
  private syncCurrentToProject() {
    if (!this.editClipKey || !this.currentClip) return;
    if (this.boneKeys.size || this.grips.size || this.active.carry.length || this.active.steady.size || this.lengthScale !== 1 || this.clipEnd != null || this.freezeAt != null || this.boneFreeze.size || this.markers.length) {
      const keys = new Map<string, BoneKey[]>(); for (const [n, k] of this.boneKeys) keys.set(n, this.cloneKeys(k));
      const grips = this.cloneGrips(this.grips);
      // this runs on every read of the project too, so only a real change may move the "last edited" stamp
      const prev = this.project.get(this.editClipKey);
      const same = !!prev && prev.lengthScale === this.lengthScale && prev.clipEnd === this.clipEnd && (prev.freezeAt ?? null) === this.freezeAt && this.sameFreeze(prev.boneFreeze, this.boneFreeze) && this.sameKeys(prev.keys, keys) && this.sameGrips(prev.grips, grips) && sameCarry(prev.carry, this.active.carry) && JSON.stringify(prev.steady ?? {}) === JSON.stringify(Object.fromEntries(this.active.steady)) && this.sameMarkers(prev.markers, this.markers);
      this.project.set(this.editClipKey, { clip: this.currentClip, keys, lengthScale: this.lengthScale, clipEnd: this.clipEnd, ...(this.freezeAt != null ? { freezeAt: this.freezeAt } : {}), ...(this.boneFreeze.size ? { boneFreeze: new Map(this.boneFreeze) } : {}), editedAt: same ? prev.editedAt : Date.now(), ...(grips.size ? { grips } : {}), ...(this.active.carry.length ? { carry: cloneCarry(this.active.carry) } : {}), ...(this.active.steady.size ? { steady: Object.fromEntries(this.active.steady) } : {}), ...(this.markers.length ? { markers: this.markers.map((m) => ({ ...m })) } : {}) });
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
    return [...this.project.entries()].filter(([, v]) => v.keys.size > 0 || !!v.grips?.size || !!v.carry?.length || v.lengthScale !== 1 || v.clipEnd != null || v.freezeAt != null || !!v.boneFreeze?.size || !!v.markers?.length).map(([rel, v]) => ({ rel, name: v.clip.name, bones: v.keys.size, editedAt: v.editedAt })).sort((a, b) => a.name.localeCompare(b.name));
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
    return { clip: e.clip, keys, lengthScale: e.lengthScale, clipEnd: e.clipEnd, freezeAt: e.freezeAt, ...(e.boneFreeze?.size ? { boneFreeze: new Map(e.boneFreeze) } : {}), editedAt: e.editedAt, ...(e.grips?.size ? { grips: this.cloneGrips(e.grips) } : {}), ...(e.carry?.length ? { carry: cloneCarry(e.carry) } : {}), ...(e.steady ? { steady: { ...e.steady } } : {}), ...(e.baked ? { baked: e.baked } : {}), ...(e.markers?.length ? { markers: e.markers.map((m) => ({ ...m })) } : {}) };
  }
  /** A clip's .x tick span, read once from its source bytes (no glb conversion). Null when unreadable. */
  private async tickSpanOf(c: Clip): Promise<[number, number] | null> {
    const rel = c.rel || c.name;
    const hit = this.spanCache.get(rel); if (hit !== undefined) return hit;
    let span: [number, number] | null = null;
    if (isEditableClipFormat(c.format)) {
      try {
        const t = await this.sourceXText(c);
        if (t) { const m = /AnimationSet\s+(\S+)\s*\{/.exec(t); span = clipTickSpan(t, m ? m[1] : null); }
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
    return keys.map((k) => { const c = copyCurve(k); scaleHandleTime(c, ts / fs); return { ...c, tick: Math.round(to[0] + ((k.tick - from[0]) / fs) * ts), rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee }; })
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
    if (!x) return { clips: 0, bones: 0, skipped: 0, errors: ['Nothing copied yet'] };
    const pick = new Set(nodes.length ? nodes : x.nodes.map((n) => n.bone));
    const boneList = [...new Set(x.nodes.filter((n) => pick.has(n.bone)).flatMap((n) => n.bones))];
    if (!boneList.length) return { clips: 0, bones: 0, skipped: 0, errors: ['Turn on a copied bone'] };
    this.syncCurrentToProject();
    const srcRel = this.nodeXferSourceRel();
    const before = new Map<string, ProjEntry | null>();
    let clips = 0, bones = 0, skipped = 0;
    for (const c of targets) {
      const rel = c.rel || c.name;
      if (rel === srcRel) { errors.push(`${c.name}: that's where these edits came from`); continue; }
      if (!isEditableClipFormat(c.format)) { errors.push(`${c.name}: isn't an .x, fbx or glb clip`); continue; }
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
      else if (!entry.keys.size && entry.lengthScale === 1 && entry.clipEnd == null && entry.freezeAt == null && !entry.boneFreeze?.size && !entry.markers?.length && !entry.carry?.length && !entry.grips?.size) this.project.delete(rel);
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
    this.lengthScale = e?.lengthScale ?? 1; this.clipEnd = e?.clipEnd ?? null; this.freezeAt = e?.freezeAt ?? null; this.markers = (e?.markers ?? []).map((m) => ({ ...m }));
    if (!bones) this.boneFreeze = new Map(e?.boneFreeze ?? []);
    if (!bones) this.grips = e?.grips ? this.cloneGrips(e.grips) : new Map(); // a whole-entry rebind (undo, load) carries the grips; a node paste never touches them
    if (!bones) { this.active.carry = cloneCarry(e?.carry ?? []); this.active.steady = new Map(Object.entries(e?.steady ?? {})); }
    this.refreshCurrentPose();
  }
  /** Put the open clip back in sync after its stored edits changed wholesale (paste, revert, undo,
   *  project load). In edit mode that is just a re-pose; outside it, a clip that LOST its edits still
   *  has the override on its bones (the preview path stops running, so nothing puts them back), and a
   *  clip that GAINED them may never have had a bone map built at all. */
  private refreshCurrentPose() {
    this.framesCache = null; this.active.spanSecCache = null; this.holdTick = null; // lengthScale / clipEnd may have moved with the edits
    if (this.editMode) { if (this.active.carry.length || this.active.carryClean.size) this.refreshCarry(); else this.applyBoneOverrides(); return; }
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
    if (this.editClipKey && before.has(this.editClipKey)) { this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear(); this.active.carry = []; this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null; this.boneFreeze = new Map(); this.markers = []; this.refreshCurrentPose(); }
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
  /** Split dopesheet refs into bone keys and grip-lane keys; the grip ones are removed or shifted here. */
  private gripKeyOp(sel: { bone: string; tick: number }[], op: { del: true } | { delta: number }): { rest: { bone: string; tick: number }[]; out: { bone: string; tick: number }[] } {
    const rest = sel.filter((s) => !this.isGripLane(s.bone)), mine = sel.filter((s) => this.isGripLane(s.bone)), out: { bone: string; tick: number }[] = [];
    if (!mine.length) return { rest, out };
    const before = this.cloneGrips(this.grips), [lo, hi] = this.clipTickRange();
    for (const d of [...CharacterEngine.GRIP_DEFS, ...CharacterEngine.CONTACT_DEFS, ...CharacterEngine.FOLLOW_DEFS.map((f) => ({ hand: f.prop, lane: f.lane }))]) {
      const g = this.grips.get(d.hand), ticks = new Set(mine.filter((s) => s.bone === d.lane).map((s) => s.tick)); if (!g || !ticks.size) continue;
      const picked = g.keys.filter((k) => ticks.has(k.tick)); let keep = g.keys.filter((k) => !ticks.has(k.tick));
      if ('delta' in op) {
        const dt = Math.max(lo - Math.min(...picked.map((k) => k.tick)), Math.min(hi - Math.max(...picked.map((k) => k.tick)), op.delta));
        for (const k of picked) { const to = this.snapTick(k.tick + dt); keep = keep.filter((x) => x.tick !== to); keep.push({ ...k, tick: to }); out.push({ bone: d.lane, tick: to }); }
      }
      keep.sort((a, b) => a.tick - b.tick);
      if (keep.length) g.keys = keep; else this.grips.delete(d.hand);
      if (keep.length && this.followDef(d.hand)) this.captureFollow(d.hand, [...out.filter((o) => o.bone === d.lane).map((o) => o.tick), ...this.stayTicksAfter(d.hand, -Infinity)]);
    }
    this.afterGripEdit(before);
    return { rest, out };
  }
  deleteKey(bone: string, tick: number) {
    if (this.isGripLane(bone)) { this.gripKeyOp([{ bone, tick }], { del: true }); return; }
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
    const nl = list.filter((x) => x.tick !== fromTick && x.tick !== to); nl.push({ ...copyCurve(k), tick: to, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee }); nl.sort((a, b) => a.tick - b.tick);
    this.boneKeys.set(bone, nl);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits([bone]));
  }
  /** The clip's own frame ticks (for a dopesheet grid + snapping). */
  clipFrames(): number[] { return this.editFramesCached().slice(); }
  lengthScaleOf(): number { return this.lengthScale; }
  /** Trim the current clip to end at `tick` (null = no trim). Clamped just past the first frame. */
  clipEndOf(): number | null { return this.clipEnd; }
  // --- markers: named spots on the open clip's timeline, saved with its edits ---
  markerList(): Marker[] { return this.markers.map((m) => ({ ...m })); }
  private sameMarkers(a: Marker[] | undefined, b: Marker[] | undefined): boolean {
    const x = a ?? [], y = b ?? [];
    return x.length === y.length && x.every((m, i) => m.tick === y[i].tick && m.name === y[i].name);
  }
  private setMarkers(next: Marker[]) {
    const before = this.markerList(), after = next.map((m) => ({ ...m })).sort((p, q) => p.tick - q.tick);
    if (this.sameMarkers(before, after)) return;
    const apply = (v: Marker[]) => { this.markers = v.map((m) => ({ ...m })); this.onBoneEdit?.(); };
    apply(after);
    this.pushAnim(() => apply(before), () => apply(after));
  }
  /** A marker on the playhead frame (one per frame); returns the one there if it already exists. */
  addMarkerAtPlayhead(): Marker | null {
    if (!this.editClipKey) return null;
    const tick = this.snapTick(this.currentTick()), hit = this.markers.find((m) => m.tick === tick);
    if (hit) return { ...hit };
    let n = this.markers.length + 1; while (this.markers.some((m) => m.name === `Marker ${n}`)) n++;
    const m = { tick, name: `Marker ${n}` };
    this.setMarkers([...this.markers, m]);
    return m;
  }
  removeMarker(tick: number) { this.setMarkers(this.markers.filter((m) => m.tick !== tick)); }
  renameMarker(tick: number, name: string) { const v = name.trim(); if (v) this.setMarkers(this.markers.map((m) => (m.tick === tick ? { ...m, name: v } : m))); }
  moveMarker(tick: number, to: number) {
    const [lo, hi] = this.clipTickRange(), dest = Math.max(lo, Math.min(hi, this.snapTick(to)));
    if (dest === tick || this.markers.some((m) => m.tick === dest)) return;
    this.setMarkers(this.markers.map((m) => (m.tick === tick ? { ...m, tick: dest } : m)));
  }
  /** Move the playhead to the next or previous marker; returns it, or null at the end. */
  jumpMarker(dir: -1 | 1): Marker | null {
    const cur = this.snapTick(this.currentTick());
    const hit = dir > 0 ? this.markers.find((m) => m.tick > cur) : [...this.markers].reverse().find((m) => m.tick < cur);
    if (!hit) return null;
    this.seekTick(hit.tick);
    return { ...hit };
  }
  /** Move the playhead to the next or previous frame that has a key on the selected handles (any handle when none is selected). */
  jumpKey(dir: -1 | 1): number | null {
    const cur = this.snapTick(this.currentTick()), sel = this.selectedBoneNames();
    const ticks = new Set<number>();
    for (const [n, ks] of this.boneKeys) if (!sel.length || sel.includes(n)) for (const k of ks) ticks.add(k.tick);
    const sorted = [...ticks].sort((a, b) => a - b);
    const hit = dir > 0 ? sorted.find((x) => x > cur) : sorted.reverse().find((x) => x < cur);
    if (hit == null) return null;
    this.seekTick(hit);
    return hit;
  }

  freezeAtOf(): number | null { return this.freezeAt; }
  /** Hold the pose shown at `tick` from there on (null lets the clip play again), so past it only keyframes move the body.
   *  Posed keys past the change are re-based to look exactly as posed; neutral ones (the auto end anchors) hold the frozen pose. */
  setFreezeAt(tick: number | null) {
    const [lo] = this.clipTickRange(), se = this.scaledEnd();
    const next = tick == null ? null : Math.max(lo, Math.min(se, this.snapTick(Math.round(tick))));
    if (next === this.freezeAt) return;
    const cur = this.currentTick(), prev = this.freezeAt, names = [...this.boneKeys.keys()];
    const cut = Math.min(prev ?? se, next ?? se);
    const neutral = (k: BoneKey) => Math.abs(k.rot.w) >= 0.9999995 && k.pos.lengthSq() <= 1e-12;
    const chainTicks = (c: string[]) => [...new Set(c.flatMap((n) => (this.boneKeys.get(n) ?? []).map((k) => k.tick)))];
    const chains = next != null ? this.keyedChains().filter((c) => chainTicks(c).some((t) => t > next)) : [];
    const limbBones = chains.flat();
    const bones = [...new Set([...names, ...limbBones])].filter((n) => !this.isPropBone(n) && this.bodyBones.has(n)); // props ride the hand, not the base
    const touched = [...new Set([...names, ...limbBones])], before = this.snapshotEdits(touched);
    const held = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>(); // each bone's edit at the freeze tick: the freeze holds it
    if (next != null) {
      for (const n of names) if (bones.includes(n)) { const d = this.sampleBoneDelta(n, next); if (d) held.set(n, { rot: d.rot.clone(), pos: d.pos.clone() }); }
      if (limbBones.length) { // a keyed limb's hand is solved between its keys, so hold what it shows, not what its keys say
        this.seekTick(next);
        for (const n of limbBones) { const b = this.bodyBones.get(n)!, base = this.boneBase.get(n); if (base) held.set(n, { rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos) }); }
      }
    }
    const posed = new Map<string, BoneKey[]>();
    for (const n of bones) { const m = (this.boneKeys.get(n) ?? []).filter((k) => k.tick > cut && !neutral(k)); if (m.length) posed.set(n, m); }
    const ticks = [...new Set([...[...posed.values()].flat().map((k) => k.tick), ...(next != null ? [next] : [])])];
    const bases = () => {
      const out = new Map<number, Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>>();
      this.atClipFrames(ticks, (t) => { const m = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>(); for (const n of bones) { const b = this.boneBase.get(n); if (b) m.set(n, { quat: b.quat.clone(), pos: b.pos.clone() }); } out.set(t, m); });
      return out;
    };
    const from = bases();
    this.freezeAt = next; this.holdTick = null;
    const to = bases();
    const rebase = (n: string, t: number, d: { rot: THREE.Quaternion; pos: THREE.Vector3 }) => {
      const a = from.get(t)?.get(n), b = to.get(t)?.get(n); if (!a || !b) return;
      d.rot.premultiply(a.quat).premultiply(b.quat.clone().invert());
      d.pos.add(a.pos).sub(b.pos);
    };
    for (const [n, ks] of posed) for (const k of ks) rebase(n, k.tick, k);
    if (next != null) {
      for (const c of chains) { // a limb bone with no keys gets neutral ones on the limb's key frames, so they still solve as before
        const ticks = chainTicks(c);
        for (const n of c) if (!this.boneKeys.has(n)) for (const t of ticks) if (t !== next) this.setKey(n, t, new THREE.Quaternion(), new THREE.Vector3(), true);
      }
      for (const [n, d] of held) {
        rebase(n, next, d); // only moves when an earlier freeze had already changed the base here
        const ks = this.boneKeys.get(n) ?? [];
        if (!ks.some((k) => k.tick > next)) continue; // past its last key a bone already holds that key
        for (const k of ks) if (k.tick > next && neutral(k)) { k.rot.copy(d.rot); k.pos.copy(d.pos); }
        if (!ks.some((k) => k.tick === next)) this.setKey(n, next, d.rot, d.pos, true, ks.every((k) => k.auto)); // a limb held only by hidden pins stays locked
      }
    }
    const after = this.snapshotEdits(touched);
    const land = (f: number | null, snap: Map<string, EditSnap>) => {
      this.plantAnchors.clear(); this.restoreEdits(snap);
      this.freezeAt = f; this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null;
      this.seekTick(cur); this.onBoneEdit?.();
    };
    land(next, after);
    this.pushAnim(() => land(prev, before), () => land(next, after));
  }
  private freezeChildren = false;
  freezeChildrenOn(): boolean { return this.freezeChildren; }
  setFreezeChildren(on: boolean) { this.freezeChildren = on; }
  /** The bones a freeze of these pose nodes holds: a hand, foot, elbow or knee node takes its whole limb. */
  freezeTargets(nodes: string[], children = this.freezeChildren): string[] {
    const out = new Set<string>();
    for (const n of nodes) {
      const h = this.activeHandles().find((x) => x.bone === n);
      const own = h && (h.role === 'ik' || h.role === 'pole') && h.chain ? h.chain : [n];
      for (const b of own) {
        out.add(b);
        if (children) this.bodyBones.get(b)?.traverse((o) => { if (this.bodyBones.get(o.name) === o) out.add(o.name); });
      }
    }
    return [...out].filter((b) => this.bodyBones.has(b) && !this.isPropBone(b));
  }
  boneFreezeTick(bone: string): number | null { return this.boneFreeze.get(bone) ?? null; }
  /** The clip frame number a tick sits on, as the dopesheet counts them (first frame = 1). */
  frameOfTick(tick: number): number {
    const [lo] = this.clipTickRange(), fc = this.clipFramesUnfiltered().length;
    const step = fc > 1 ? (this.scaledEnd() - lo) / (fc - 1) : 0;
    return step > 0 ? Math.round((tick - lo) / step) + 1 : 1;
  }
  /** Frozen bones gathered per freeze frame under their top-most frozen bone, named the way the pose nodes are. */
  freezeGroups(): { label: string; bones: string[]; tick: number }[] {
    const byTick = new Map<number, Set<string>>();
    for (const [b, t] of this.boneFreeze) { if (!byTick.has(t)) byTick.set(t, new Set()); byTick.get(t)!.add(b); }
    const limbs: [string, string[]][] = [['R arm', CharacterEngine.R_ARM], ['L arm', CharacterEngine.L_ARM], ['R leg', CharacterEngine.R_LEG], ['L leg', CharacterEngine.L_LEG]];
    const named = new Map(this.handleList().map((h) => [h.bone, h.label]));
    const out: { label: string; bones: string[]; tick: number }[] = [];
    for (const [tick, set] of [...byTick].sort((a, b) => a[0] - b[0])) {
      const topOf = (b: string) => { let top = b, o = this.bodyBones.get(b)?.parent ?? null; while (o && this.bodyBones.get(o.name) === o) { if (set.has(o.name)) top = o.name; o = o.parent; } return top; };
      const groups = new Map<string, string[]>();
      for (const b of set) { const t = topOf(b); if (!groups.has(t)) groups.set(t, []); groups.get(t)!.push(b); }
      for (const [top, bones] of groups) {
        const limb = limbs.find(([, c]) => c[0] === top && c.every((n) => set.has(n)));
        out.push({ label: limb ? limb[0] : named.get(top) ?? top.replace(/^Bip01_?/, '').replace(/_/g, ' '), bones, tick });
      }
    }
    return out;
  }
  /** Hold each bone's own clip motion from `tick` on (null lets it play again), so past it only its keys move it.
   *  Like the whole-clip freeze, posed keys past the change are re-based to look exactly as posed. */
  setBonesFrozen(names: string[], tick: number | null) {
    const [lo] = this.clipTickRange(), se = this.scaledEnd();
    const next = tick == null ? null : Math.max(lo, Math.min(se, this.snapTick(Math.round(tick))));
    const bones = [...new Set(names)].filter((n) => this.bodyBones.has(n) && !this.isPropBone(n) && (this.boneFreeze.get(n) ?? null) !== next);
    if (!bones.length) return;
    const cur = this.currentTick(), prevMap = new Map(this.boneFreeze), nextMap = new Map(this.boneFreeze);
    for (const n of bones) { if (next == null) nextMap.delete(n); else nextMap.set(n, next); }
    const neutral = (k: BoneKey) => Math.abs(k.rot.w) >= 0.9999995 && k.pos.lengthSq() <= 1e-12;
    const before = this.snapshotEdits(bones);
    const held = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
    if (next != null) for (const n of bones) { const d = this.sampleBoneDelta(n, next); if (d) held.set(n, { rot: d.rot.clone(), pos: d.pos.clone() }); }
    const posed = new Map<string, BoneKey[]>();
    for (const n of bones) {
      const cut = Math.min(prevMap.get(n) ?? se, next ?? se);
      const m = (this.boneKeys.get(n) ?? []).filter((k) => k.tick > cut && !neutral(k)); if (m.length) posed.set(n, m);
    }
    const ticks = [...new Set([...[...posed.values()].flat().map((k) => k.tick), ...(next != null ? [next] : [])])];
    const bases = () => {
      const out = new Map<number, Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>>();
      this.atClipFrames(ticks, (t) => { const m = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>(); for (const n of bones) { const b = this.boneBase.get(n); if (b) m.set(n, { quat: b.quat.clone(), pos: b.pos.clone() }); } out.set(t, m); });
      return out;
    };
    const from = bases();
    this.boneFreeze = nextMap;
    const to = bases();
    const rebase = (n: string, t: number, d: { rot: THREE.Quaternion; pos: THREE.Vector3 }) => {
      const a = from.get(t)?.get(n), b = to.get(t)?.get(n); if (!a || !b) return;
      d.rot.premultiply(a.quat).premultiply(b.quat.clone().invert());
      d.pos.add(a.pos).sub(b.pos);
    };
    for (const [n, ks] of posed) for (const k of ks) rebase(n, k.tick, k);
    if (next != null) for (const [n, d] of held) {
      rebase(n, next, d);
      const ks = this.boneKeys.get(n) ?? [];
      if (!ks.some((k) => k.tick > next)) continue;
      for (const k of ks) if (k.tick > next && neutral(k)) { k.rot.copy(d.rot); k.pos.copy(d.pos); }
      if (!ks.some((k) => k.tick === next)) this.setKey(n, next, d.rot, d.pos, true, ks.every((k) => k.auto));
    }
    const after = this.snapshotEdits(bones);
    const land = (map: Map<string, number>, snap: Map<string, EditSnap>) => {
      this.plantAnchors.clear(); this.restoreEdits(snap);
      this.boneFreeze = new Map(map); this.holdTick = null;
      this.seekTick(cur); this.onBoneEdit?.();
    };
    land(nextMap, after);
    this.pushAnim(() => land(prevMap, before), () => land(nextMap, after));
  }
  private sameFreeze(a: Map<string, number> | undefined, b: Map<string, number>): boolean {
    if ((a?.size ?? 0) !== b.size) return false;
    for (const [n, t] of b) if (a?.get(n) !== t) return false;
    return true;
  }
  private rigTimeOfTick(tick: number): number {
    const [lo] = this.clipTickRange(), se = this.scaledEnd(), dur = this.rigs.duration();
    const af = se > lo ? Math.max(0, Math.min(1, (Math.min(tick, this.holdFrom()) - lo) / (se - lo))) : 0;
    return Math.min(af * dur, dur * (1 - 1e-6));
  }
  /** Every bone's clean clip pose at `tick`, cached: a freeze reads the same frame on every redraw. */
  private frozenPoseAt(tick: number): Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }> {
    const a = this.active, sig = `${this.editClipKey}|${this.lengthScale}|${this.freezeAt}`;
    if (a.freezePoseSig !== sig || a.freezePoseClip !== this.rigs.clip) { a.freezePoses.clear(); a.freezePoseSig = sig; a.freezePoseClip = this.rigs.clip; }
    let m = a.freezePoses.get(tick);
    if (!m) {
      const sec = this.rigs.time();
      this.rigs.setTime(this.rigTimeOfTick(tick));
      m = new Map();
      for (const [n, b] of this.bodyBones) m.set(n, { quat: b.quaternion.clone(), pos: b.position.clone() });
      this.rigs.setTime(sec);
      a.freezePoses.set(tick, m);
    }
    return m;
  }
  /** Past its freeze frame a frozen bone goes back on the clip pose of that frame, before the base is read. */
  private holdFrozenBones() {
    if (!this.boneFreeze.size || !this.rigs.clip) return;
    const tick = this.currentTick();
    const due = [...this.boneFreeze].filter(([n, t]) => tick > t && this.bodyBones.has(n));
    if (!due.length) return;
    const poses = due.map(([n, t]) => [n, this.frozenPoseAt(t).get(n)] as const); // sampled first: a sample re-times the rig, which would undo holds already placed
    for (const [n, p] of poses) { if (!p) continue; const b = this.bodyBones.get(n)!; b.quaternion.copy(p.quat); b.position.copy(p.pos); }
  }
  setClipEnd(tick: number | null) {
    if (tick == null) this.clipEnd = null;
    else { const [lo] = this.origTickRange(), frames = this.clipFramesUnfiltered(); const minEnd = frames.length > 1 ? frames[1] : lo + 1; this.clipEnd = Math.max(minEnd, Math.round(tick)); }
    this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null; // the range changed - re-derive the playhead + frame grid
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  private clipFramesUnfiltered(): number[] { if (!this.editText) return []; const { span: [lo], frames } = this.xInfo(); return frames.map((f) => Math.round(lo + (f - lo) * this.lengthScale)); }
  /** Retime the current clip. Rescales existing keyframe ticks so they stay proportionally placed. */
  setLengthScale(s: number) {
    const ns = Math.max(0.1, Math.min(8, +s.toFixed(3))), ratio = ns / this.lengthScale, [lo] = this.origTickRange();
    this.lengthScale = ns; // set first so snapTick uses the new frame grid
    this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null; // the range changed - re-derive the playhead + frame grid
    if (ratio !== 1) for (const g of this.grips.values()) { for (const k of g.base ?? []) k.tick = this.snapTick(Math.round(lo + (k.tick - lo) * ratio)); for (const k of g.keys) k.tick = this.snapTick(Math.round(lo + (k.tick - lo) * ratio)); const seen = new Set<number>(); g.keys = g.keys.filter((k) => !seen.has(k.tick) && seen.add(k.tick)).sort((a, b) => a.tick - b.tick); }
    if (ratio !== 1) for (const [n, t] of this.boneFreeze) this.boneFreeze.set(n, this.snapTick(Math.round(lo + (t - lo) * ratio)));
    if (ratio !== 1) { for (const list of this.boneKeys.values()) { for (const k of list) { k.tick = this.snapTick(Math.round(lo + (k.tick - lo) * ratio)); scaleHandleTime(k, ratio); } const seen = new Set<number>(); const dedup = list.filter((k) => !seen.has(k.tick) && seen.add(k.tick)); list.length = 0; list.push(...dedup.sort((a, b) => a.tick - b.tick)); } }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  /** Dopesheet state: clip tick range, frames, current tick, ticks-per-second, auto-key, and a keyframe track per edited bone. */
  keyframeTimeline(): { range: [number, number]; frames: number[]; frameCount: number; tick: number; tps: number; autoKey: boolean; lengthScale: number; clipEnd: number | null; freezeAt: number | null; boneFreeze: { label: string; bones: string[]; tick: number }[]; scaledEnd: number; tracks: { bone: string; keys: number[]; autoKeys: number[]; grip?: { hand: string; label: string; on: number[]; contact?: boolean } }[] } {
    const tps = this.editText ? this.xInfo().tps : 0;
    // keys = the visible layer (directly-posed bones, shown in the dopesheet); autoKeys = hidden pin keys (still moved/deleted with the frame, never shown)
    const tracks: { bone: string; keys: number[]; autoKeys: number[]; grip?: { hand: string; label: string; on: number[]; contact?: boolean } }[] = [...this.boneKeys.entries()].map(([bone, keys]) => ({ bone, keys: keys.filter((k) => !k.auto).map((k) => k.tick), autoKeys: keys.filter((k) => k.auto).map((k) => k.tick) })).filter((t) => t.keys.length || t.autoKeys.length).sort((a, b) => a.bone.localeCompare(b.bone));
    for (const d of CharacterEngine.GRIP_DEFS) { const g = this.grips.get(d.hand); if (g?.keys.length) tracks.unshift({ bone: d.lane, keys: g.keys.map((k) => k.tick), autoKeys: [], grip: { hand: d.hand, label: d.label, on: g.keys.filter((k) => k.w >= 0.5).map((k) => k.tick) } }); }
    for (const d of CharacterEngine.FOLLOW_DEFS) { const g = this.grips.get(d.prop); if (g?.keys.length) tracks.unshift({ bone: d.lane, keys: g.keys.map((k) => k.tick), autoKeys: [], grip: { hand: d.prop, label: d.label, on: g.keys.filter((k) => k.w >= 0.5).map((k) => k.tick) } }); }
    for (const d of CharacterEngine.CONTACT_DEFS) { const g = this.grips.get(d.hand); if (g?.keys.length) tracks.unshift({ bone: d.lane, keys: g.keys.map((k) => k.tick), autoKeys: [], grip: { hand: d.hand, label: d.label, on: g.keys.filter((k) => k.w >= 0.5).map((k) => k.tick), contact: true } }); }
    return { range: this.clipTickRange(), frames: this.clipFrames(), frameCount: this.clipFramesUnfiltered().length, tick: this.currentTick(), tps, autoKey: this.autoKey, lengthScale: this.lengthScale, clipEnd: this.clipEnd, freezeAt: this.freezeAt, boneFreeze: this.freezeGroups(), scaledEnd: this.scaledEnd(), tracks };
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
    const before = this.snapshotEdits(targets), back = this.samplingState();
    const acc = new Map<string, BoneKey[]>();
    for (const t of ticks) {
      this.poseAtTick(t);
      for (const s of sources) { const b = this.bodyBones.get(s)!, base = this.boneBase.get(s); if (!base) continue; const d = this.sampleList(this.boneClipboard.get(s)!, t); b.quaternion.copy(base.quat).multiply(d.rot); b.position.copy(base.pos).add(d.pos); b.updateMatrixWorld(true); } // pose the copied source
      const deltas = this.mirrorDeltasAtFrame(sources); if (!deltas) continue;
      for (const [name, d] of deltas) { let arr = acc.get(name); if (!arr) { arr = []; acc.set(name, arr); } arr.push({ tick: t, rot: d.rot.clone(), pos: d.pos.clone() }); }
    }
    back();
    this.carryInterp(acc, (n) => this.boneClipboard.get(this.mirrorName(n)));
    for (const [name, keys] of acc) { keys.sort((a, b) => a.tick - b.tick); this.liveEdits.delete(name); this.boneKeys.set(name, keys); }
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(targets));
    return targets.length;
  }
  /** Mirrored keys take the interpolation of the source key on the same tick. Handles stay auto, since
   *  a mirrored rotation flips the Euler channels a stored handle was drawn against. */
  private carryInterp(acc: Map<string, BoneKey[]>, sourceOf: (name: string) => BoneKey[] | undefined) {
    for (const [name, keys] of acc) {
      const src = sourceOf(name) ?? [];
      for (const k of keys) { const s = src.find((x) => x.tick === k.tick); if (s?.interp) k.interp = s.interp; if (s?.easing) k.easing = s.easing; }
    }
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
    const before = this.snapshotEdits(involved), back = this.samplingState();
    const acc = new Map<string, BoneKey[]>();
    for (const t of ticks) {
      this.poseAtTick(t); // pose the edited animation at tick t
      const deltas = this.mirrorDeltasAtFrame(); if (!deltas) continue;
      for (const [name, d] of deltas) { let arr = acc.get(name); if (!arr) { arr = []; acc.set(name, arr); } arr.push({ tick: t, rot: d.rot.clone(), pos: d.pos.clone() }); }
    }
    back(); // back to the frame the user was on
    this.carryInterp(acc, (n) => this.boneKeys.get(this.mirrorName(n)) ?? this.boneKeys.get(n));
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
  private keyClipboard: ({ bone: string; tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean; pole?: boolean; knee?: number; localQuat: THREE.Quaternion; localPos: THREE.Vector3; inHand?: THREE.Matrix4 } & KeyCurve)[] = [];
  private keyClipStep = 0; // ticks per frame of the clip the keys were copied from, so spacing survives a paste into another clip
  /** A key on a hand/foot/elbow/knee carries the rest of its IK limb on the same frame: the drag that made it posed the whole chain. */
  private withLimbs(sel: { bone: string; tick: number }[]): { bone: string; tick: number }[] {
    const out = [...sel], seen = new Set(sel.map((s) => s.bone + '@' + s.tick));
    for (const { bone, tick } of sel) for (const chain of [CharacterEngine.R_ARM, CharacterEngine.L_ARM, CharacterEngine.R_LEG, CharacterEngine.L_LEG]) {
      if (!chain.includes(bone)) continue;
      for (const n of chain) if (!seen.has(n + '@' + tick) && this.boneKeys.get(n)?.some((k) => k.tick === tick)) { seen.add(n + '@' + tick); out.push({ bone: n, tick }); }
    }
    return out;
  }
  private frameStepTicks(): number { const [lo] = this.clipTickRange(), n = this.clipFramesUnfiltered().length; return n > 1 ? (this.scaledEnd() - lo) / (n - 1) : 0; }
  /** Run `fn` with the rig on the clean clip pose at each tick (boneBase = that frame), then put the rig back. */
  private atClipFrames(ticks: number[], fn: (tick: number) => void) {
    if (!this.rigs.clip) { for (const t of ticks) fn(t); return; }
    const back = this.samplingState(), wasPlaying = this.playing, wasSampling = this.limbSampling;
    this.playing = false; this.limbSampling = true; // only the clean clip pose is read here: no limb solve per frame
    try { for (const t of ticks) { this.poseAtTick(t); fn(t); } } finally { this.playing = wasPlaying; this.limbSampling = wasSampling; back(); if (this.editMode || this.previewActive()) this.applyBoneOverrides(); }
  }
  /** Copies each key as the bone's pose relative to its parent at that frame, so a paste reproduces the pose itself
   *  on any frame or clip, not the offset it happened to have over this clip's own motion. */
  copyKeys(sel: { bone: string; tick: number }[]): number {
    const keyAt = (bone: string, tick: number) => this.boneKeys.get(bone)?.find((x) => x.tick === tick);
    const want = new Map<number, Map<string, BoneKey>>(); // per frame: bone -> the key its flags and curve come from
    for (const { bone, tick } of this.withLimbs(sel)) {
      const k = keyAt(bone, tick); if (!k) continue;
      let m = want.get(tick); if (!m) { m = new Map(); want.set(tick, m); }
      if (!m.has(bone)) m.set(bone, k);
      const chain = [CharacterEngine.R_ARM, CharacterEngine.L_ARM, CharacterEngine.R_LEG, CharacterEngine.L_LEG].find((c) => c.includes(bone));
      for (const n of chain ?? []) if (!m.has(n) && this.bodyBones.has(n)) m.set(n, keyAt(n, tick) ?? k); // an IK drag often leaves the hand unkeyed: take the whole limb as posed
    }
    // Keys are parent-relative, so a frame only pastes as the same pose when its chain is whole: the body root rides
    // with the hips, and an unkeyed bone between two copied ones (neck, clavicle) comes along at its pose.
    const plain = (k: BoneKey, tick: number): BoneKey => ({ ...copyCurve(k), tick, rot: new THREE.Quaternion(), pos: new THREE.Vector3() });
    for (const [tick, m] of want) {
      const hips = m.get('Bip01_Pelvis');
      if (hips && !m.has('Bip01') && this.bodyBones.has('Bip01')) m.set('Bip01', keyAt('Bip01', tick) ?? plain(hips, tick));
      for (const [bone, k] of [...m]) {
        const gap: string[] = [];
        for (let o = this.bodyBones.get(bone)?.parent ?? null; o && this.bodyBones.has(o.name); o = o.parent) {
          if (m.has(o.name)) { for (const g of gap) if (!m.has(g)) m.set(g, keyAt(g, tick) ?? plain(k, tick)); break; }
          gap.push(o.name);
        }
      }
    }
    const clip: typeof this.keyClipboard = [];
    this.atClipFrames([...want.keys()], (t) => {
      for (const [bone, k] of want.get(t)!) {
        const b = this.bodyBones.get(bone), base = this.boneBase.get(bone); if (!b || !base) continue;
        const hand = this.propFollowOf(bone) ? this.bodyBones.get(CharacterEngine.PROP_HAND.find(([p]) => p === bone)![1]) : undefined; // a held prop's parent is really the hand holding it
        clip.push({ ...copyCurve(k), bone, tick: t, rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos), auto: k.auto, pole: k.pole, knee: k.knee, localQuat: b.quaternion.clone(), localPos: b.position.clone(), inHand: hand ? hand.matrixWorld.clone().invert().multiply(b.matrixWorld) : undefined });
      }
    });
    if (want.size) this.applyBoneOverrides();
    this.keyClipboard = clip; this.keyClipStep = this.frameStepTicks();
    return clip.length;
  }
  keyClipboardSize(): number { return this.keyClipboard.length; }
  /** Paste copied keys with the earliest landing on `atTick`, back onto their own bones, keeping their frame spacing.
   *  Each key recreates the bone's copied parent-relative pose on this clip's own motion. Returns the pasted positions. */
  pasteKeysAt(atTick: number): { bone: string; tick: number }[] {
    const src = this.keyClipboard.filter((k) => this.bodyBones.has(k.bone));
    if (!src.length) return [];
    const minTick = Math.min(...src.map((k) => k.tick)), [lo, hi] = this.clipTickRange(), step = this.frameStepTicks();
    const scale = this.keyClipStep > 0 && step > 0 ? step / this.keyClipStep : 1;
    const dest = src.map((k) => ({ k, t: this.snapTick(Math.max(lo, Math.min(hi, atTick + (k.tick - minTick) * scale))) }));
    const bones = [...new Set(src.map((k) => k.bone))], before = this.snapshotEdits(bones), fresh = new Set(bones.filter((b) => !this.boneKeys.has(b)));
    const firstDest = Math.min(...dest.map((d) => d.t)), lastDest = Math.max(...dest.map((d) => d.t));
    let holdFrom = lo; // a bone keyed for the first time holds its clip pose up to the last frame anything was keyed on
    for (const list of this.boneKeys.values()) for (const k of list) if (!k.auto && k.tick < firstDest && k.tick > holdFrom) holdFrom = k.tick;
    const holds = holdFrom < firstDest ? bones.filter((b) => !(this.boneKeys.get(b) ?? []).some((k) => k.tick === holdFrom)).map((b) => ({ b, d: this.sampleBoneDelta(b, holdFrom) })) : []; // sampled before the paste lands, so up to holdFrom nothing moves
    const out: { bone: string; tick: number }[] = [];
    const put = (k: (typeof src)[number], t: number, rot: THREE.Quaternion, pos: THREE.Vector3) => {
      this.setKey(k.bone, t, rot, pos, true, !!k.auto, k.pole ? k.knee ?? 0 : undefined);
      const pk = this.boneKeys.get(k.bone)?.find((x) => x.tick === t);
      if (pk) { delete pk.interp; delete pk.easing; delete pk.h; if (k.interp) pk.interp = k.interp; if (k.easing) pk.easing = k.easing; } // handle offsets were measured on the source curve's values, so they would spike here
      out.push({ bone: k.bone, tick: t });
    };
    const held = (k: (typeof src)[number]) => !!k.inHand && this.propFollowOf(k.bone);
    this.atClipFrames([...new Set(dest.filter((d) => !held(d.k)).map((d) => d.t))], (t) => {
      for (const { k, t: at } of dest) {
        if (at !== t || held(k)) continue;
        const base = this.boneBase.get(k.bone) ?? { quat: new THREE.Quaternion(), pos: new THREE.Vector3() };
        put(k, t, base.quat.clone().invert().multiply(k.localQuat), k.localPos.clone().sub(base.pos));
      }
    });
    this.atClipFrames([...new Set(dest.filter((d) => held(d.k)).map((d) => d.t))], (t) => { // after the arms land, so each prop is placed against the pasted hand
      for (const { k, t: at } of dest) {
        if (at !== t || !held(k)) continue;
        const pb = this.bodyBones.get(k.bone)!, hand = this.bodyBones.get(CharacterEngine.PROP_HAND.find(([p]) => p === k.bone)![1]), follow = this.followPoseOf(k.bone);
        if (!hand || !follow || !pb.parent) continue;
        const q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
        pb.parent.matrixWorld.clone().invert().multiply(hand.matrixWorld).multiply(k.inHand!).decompose(p, q, sc);
        put(k, t, follow.quat.clone().invert().multiply(q), p.sub(follow.pos));
      }
    });
    for (const { b, d } of holds) this.setKey(b, holdFrom, d ? d.rot : new THREE.Quaternion(), d ? d.pos : new THREE.Vector3(), true, src.every((k) => k.bone !== b || !!k.auto));
    for (const b of fresh) if (this.boneKeys.has(b)) this.addPasteAnchors(b, lastDest, this.boneKeys.get(b)!.every((k) => k.auto));
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return out;
  }
  deleteKeys(sel: { bone: string; tick: number }[]): number {
    const g0 = sel.length; sel = this.gripKeyOp(sel, { del: true }).rest;
    if (!sel.length) return g0;
    sel = this.withLimbs(sel);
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
    const gm = this.gripKeyOp(sel, { delta: deltaTick });
    if (!gm.rest.length) return gm.out;
    sel = this.withLimbs(gm.rest);
    const [lo, hi] = this.clipTickRange(), bones = [...new Set(sel.map((s) => s.bone))], before = this.snapshotEdits(bones);
    const byBone = new Map<string, Set<number>>(); for (const s of sel) { let set = byBone.get(s.bone); if (!set) { set = new Set(); byBone.set(s.bone, set); } set.add(s.tick); }
    let minT = Infinity, maxT = -Infinity;
    for (const [bone, ticks] of byBone) for (const k of this.boneKeys.get(bone) ?? []) if (ticks.has(k.tick)) { minT = Math.min(minT, k.tick); maxT = Math.max(maxT, k.tick); }
    if (minT <= maxT) deltaTick = Math.max(lo - minT, Math.min(hi - maxT, deltaTick)); // clamp the block, never one key, so the selection keeps its spacing
    const out: { bone: string; tick: number }[] = [];
    for (const [bone, ticks] of byBone) {
      const list = this.boneKeys.get(bone); if (!list) continue;
      const picked = list.filter((k) => ticks.has(k.tick));
      let rest = list.filter((k) => !ticks.has(k.tick));
      for (const k of picked) { const to = this.snapTick(Math.max(lo, Math.min(hi, k.tick + deltaTick))); rest = rest.filter((x) => x.tick !== to); rest.push({ ...copyCurve(k), tick: to, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee }); out.push({ bone, tick: to }); }
      rest.sort((a, b) => a.tick - b.tick); this.boneKeys.set(bone, rest);
    }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return [...gm.out, ...out];
  }
  /** Copy the given (or selected) bones' keyframe timelines to the clipboard. Returns how many were copied. */
  copyBones(names?: string[]): number {
    const src = (names?.length ? names : this.selectedBones).filter((n) => this.boneKeys.has(n));
    this.boneClipboard.clear();
    for (const n of src) this.boneClipboard.set(n, this.cloneKeys(this.boneKeys.get(n)!));
    return this.boneClipboard.size;
  }
  clipboardSize(): number { return this.boneClipboard.size; }
  hasBoneKeys(names: string[]): boolean { return names.some((n) => this.boneKeys.has(n)); }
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
  private editSetName(): string | null { return this.editText ? this.xInfo().setName : null; }
  /** Bake the current bone edits into an edited .x (app-space deltas -> .x via the verified calibration).
   *  saveAs renames the AnimationSet so vanilla is never clobbered. Returns null if nothing to bake. */
  /** Splice a bone->timeline edit map into a .x's AnimationSet (app-space deltas -> .x via the calibration). */
  private applyEditsToText(text: string, keysByBone: Map<string, BoneKey[]>, setName: string | null): { text: string; bones: number } {
    let bones = 0;
    for (const [bone, keys] of keysByBone) {
      if (!keys.length) continue;
      const ticks = this.bakeTicks(keys, ticksPerSecond(text));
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
  /** The .x plays linearly between its keys, so an eased segment is baked as a key every frame. */
  private bakeTicks(keys: BoneKey[], tps: number): number[] {
    const out = keys.map((k) => k.tick), step = Math.max(1, Math.round(tps / 30));
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (a.interp === 'linear') continue;
      if (a.interp === 'constant') { if (b.tick - 1 > a.tick) out.push(b.tick - 1); continue; }
      for (let t = a.tick + step; t < b.tick; t += step) out.push(t);
    }
    return out;
  }
  bakeEdits(saveAs?: string): { name: string; text: string; bones: number } | null {
    if (!this.editText) return null;
    const setName = this.editSetName(), tick = this.currentTick();
    const perClip = new Map<string, BoneKey[]>();
    for (const bone of this.editedBoneNames()) { const kl = this.effectiveKeyList(bone, tick); if (kl.length) perClip.set(bone, kl); }
    for (const [n, ks] of this.bakedLimbs()) perClip.set(n, ks);
    const merged = this.mergedKeysForClip(this.editClipName ?? '', perClip);
    if (!merged.size && this.lengthScale === 1 && this.clipEnd == null && this.freezeAt == null && !this.boneFreeze.size) return null; // nothing to bake
    let baseText = this.lengthScale !== 1 ? scaleSetTicks(this.editText, this.lengthScale, setName).text : this.editText; // retime the vanilla first
    if (this.freezeAt != null) baseText = holdSetFrom(baseText, this.freezeAt, setName).text;
    if (this.boneFreeze.size) baseText = holdBonesFrom(baseText, this.boneFreeze, setName).text;
    if (this.clipEnd != null) baseText = trimSetEnd(baseText, this.clipEnd, setName).text; // trim/extend BEFORE editing: keys are only inserted inside the set's own range
    const r = this.applyEditsToText(baseText, merged, setName);
    let text = r.text;
    let name = this.editClipName || setName || 'edited';
    const target = saveAs?.trim().replace(/[^A-Za-z0-9_]/g, '_'); // AnimationSet names + filenames must be identifier-safe
    if (target && setName && target !== setName) { text = renameSet(text, setName, target).text; name = target; }
    else if (target) name = target;
    return { name, text, bones: r.bones };
  }
  /** Bake a named library pose without first loading it onto the active survivor. Saved poses are
   *  scene-wide reusable animations, while the live project is deliberately per-survivor; keeping
   *  this path side-effect free lets the export picker expose both without borrowing another
   *  survivor's edit state. */
  async bakeClipEdit(clip: Clip, data: { lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; boneFreeze?: Record<string, number>; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]>; baked?: Record<string, SerKey[]> }, saveAs?: string): Promise<{ name: string; text: string; bones: number }> {
    if (!isEditableClipFormat(clip.format)) throw new Error(`${clip.name}: isn't an .x, fbx or glb clip`);
    let text0 = await this.sourceXText(clip);
    if (!text0) throw new Error(`${clip.name}: couldn't read it as an .x file`);
    const m = /AnimationSet\s+(\S+)\s*\{/.exec(text0), setName = m ? m[1] : null;
    const lengthScale = data.lengthScale ?? 1;
    if (lengthScale !== 1) text0 = scaleSetTicks(text0, lengthScale, setName).text;
    if (data.freezeAt != null) text0 = holdSetFrom(text0, data.freezeAt, setName).text;
    if (data.boneFreeze) text0 = holdBonesFrom(text0, Object.entries(data.boneFreeze), setName).text;
    if (data.clipEnd != null) text0 = trimSetEnd(text0, data.clipEnd, setName).text;
    const keys = this.desBones(data.bones as Record<string, SerKey[]>);
    if (data.baked) for (const [n, ks] of this.desBones(data.baked)) keys.set(n, ks);
    const r = this.applyEditsToText(text0, keys, setName);
    let text = r.text;
    let name = setName || clip.name;
    const target = saveAs?.trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (target && setName && target !== setName) { text = renameSet(text, setName, target).text; name = target; }
    else if (target) name = target;
    return { name, text, bones: r.bones };
  }
  /** Bake every edited clip (and, if `available` is passed, any clip a set-wide layer touches) to renamed
   *  .x, sourcing each clip's own file. The affix goes on the AnimationSet name so vanilla is safe:
   *  a prefix is what the child-fork pipeline wants (`Child_Bob_Idle`), a suffix marks a variant.
   *  `only` narrows the bake to those clip rels, for the export picker's ticked subset. */
  async bakeAll(available?: Clip[], opts: { prefix?: string; suffix?: string; only?: Iterable<string> } = {}): Promise<{ files: { rel: string; name: string; text: string; bones: number }[]; errors: string[] }> {
    const live = this.bakedLimbs();
    this.syncCurrentToProject();
    const { prefix = '', suffix = '' } = opts;
    const only = opts.only ? new Set(opts.only) : null;
    const toBake = new Map<string, { clip: Clip; keys: Map<string, BoneKey[]>; lengthScale: number; clipEnd: number | null; freezeAt?: number | null; boneFreeze?: Map<string, number> }>();
    for (const [rel, entry] of this.project) if (entry.keys.size || entry.grips?.size || entry.carry?.length || entry.lengthScale !== 1 || entry.clipEnd != null || entry.freezeAt != null || !!entry.boneFreeze?.size) toBake.set(rel, entry);
    if (available && this.setDeltas.length) for (const c of available) { const rel = c.rel || c.name; if (!toBake.has(rel) && this.mergedKeysForClip(c.name, new Map()).size) toBake.set(rel, { clip: c, keys: new Map(), lengthScale: 1, clipEnd: null }); } // set-wide-only clips
    if (only) for (const rel of [...toBake.keys()]) if (!only.has(rel)) toBake.delete(rel);
    const files: { rel: string; name: string; text: string; bones: number }[] = [], errors: string[] = [];
    for (const [rel, entry] of toBake) {
      if (!isEditableClipFormat(entry.clip.format)) { errors.push(`${entry.clip.name}: isn't an .x, fbx or glb clip`); continue; }
      try {
        let text0 = await this.sourceXText(entry.clip);
        if (!text0) { errors.push(`${entry.clip.name}: couldn't read it as an .x file`); continue; }
        const m = /AnimationSet\s+(\S+)\s*\{/.exec(text0), setName = m ? m[1] : null;
        if (entry.lengthScale !== 1) text0 = scaleSetTicks(text0, entry.lengthScale, setName).text; // retime this clip
        if (entry.freezeAt != null) text0 = holdSetFrom(text0, entry.freezeAt, setName).text;
        if (entry.boneFreeze?.size) text0 = holdBonesFrom(text0, entry.boneFreeze, setName).text;
        if (entry.clipEnd != null) text0 = trimSetEnd(text0, entry.clipEnd, setName).text;
        const baked = rel === this.editClipKey ? live : (entry as ProjEntry).baked, keys = new Map(entry.keys);
        if (baked) for (const [n, ks] of baked) keys.set(n, ks);
        const merged = this.mergedKeysForClip(entry.clip.name, keys);
        const r = this.applyEditsToText(text0, merged, setName);
        let text = r.text;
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
  private serBaked(keys: Map<string, BoneKey[]>): Record<string, SerDense> { return Object.fromEntries([...keys].map(([b, ks]) => [b, ks.map((k) => [k.tick, k.rot.w, k.rot.x, k.rot.y, k.rot.z, k.pos.x, k.pos.y, k.pos.z].map(r6))])); }
  private desBaked(o: Record<string, SerKey[] | SerDense>): Map<string, BoneKey[]> {
    const m = new Map<string, BoneKey[]>();
    for (const [b, ks] of Object.entries(o)) {
      if (!Array.isArray(ks[0])) { for (const [n, v] of this.desBones({ [b]: ks as SerKey[] })) m.set(n, v); continue; }
      m.set(b, (ks as SerDense).map((k) => ({ tick: k[0], rot: new THREE.Quaternion(k[2], k[3], k[4], k[1]).normalize(), pos: new THREE.Vector3(k[5], k[6], k[7]), auto: true, interp: 'linear' as Interp })));
    }
    return m;
  }
  private serBones(keys: Map<string, BoneKey[]>): Record<string, SerKey[]> { const o: Record<string, SerKey[]> = {}; for (const [b, ks] of keys) o[b] = ks.map((k) => ({ tick: k.tick, rot: [k.rot.w, k.rot.x, k.rot.y, k.rot.z], pos: [k.pos.x, k.pos.y, k.pos.z], c: this.serCurve(k), ...(k.auto ? { a: 1 as const } : {}), ...(k.pole ? { p: 1 as const } : {}), ...(k.knee != null ? { n: k.knee } : {}) })); return o; }
  private desBones(o: Record<string, SerKey[]>): Map<string, BoneKey[]> { const m = new Map<string, BoneKey[]>(); for (const b of Object.keys(o)) m.set(b, o[b].map((k) => ({ ...(k.c ? this.desCurve(k.c) : { interp: 'linear' as Interp }), tick: k.tick, rot: new THREE.Quaternion(k.rot[1], k.rot[2], k.rot[3], k.rot[0]), pos: new THREE.Vector3(k.pos[0], k.pos[1], k.pos[2]), auto: k.a === 1, pole: k.p === 1, knee: k.n }))); return m; }
  private serCurve(k: KeyCurve): SerCurve { const c = copyCurve(k), o: SerCurve = {}; if (c.interp) o.i = c.interp; if (c.easing) o.ea = c.easing; if (c.h) o.h = c.h; return o; }
  private desCurve(c: SerCurve): KeyCurve { return copyCurve({ interp: c.i, easing: c.ea, h: c.h }); }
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
      clips: [...this.project.entries()].map(([rel, v]) => ({ rel, name: v.clip.name, format: v.clip.format, id: v.clip.id, lengthScale: v.lengthScale, clipEnd: v.clipEnd, ...(v.freezeAt != null ? { freezeAt: v.freezeAt } : {}), ...(v.boneFreeze?.size ? { boneFreeze: Object.fromEntries(v.boneFreeze) } : {}), editedAt: v.editedAt, bones: this.serBones(v.keys), ...(v.baked ? { baked: this.serBaked(v.baked) } : {}), ...(v.grips?.size ? { grips: this.serGrips(v.grips) } : {}), ...(v.carry?.length ? { carry: cloneCarry(v.carry) } : {}), ...(v.steady ? { steady: { ...v.steady } } : {}), ...(v.markers?.length ? { markers: v.markers } : {}) })),
      setDeltas: this.setDeltas.map((s) => ({ match: s.match, bones: this.serBones(s.keys) })),
      worklist: this.worklistDoc,
    };
  }
  /** The current clip's edit as a saveable "pose" (bone keyframes + retime + trim), or null if empty. */
  exportClipEdit(evenUnedited = false): { clip: string; rel?: string; format?: string; id?: string; lo: number; hi: number; lengthScale: number; clipEnd: number | null; freezeAt?: number | null; boneFreeze?: Record<string, number>; bones: Record<string, SerKey[]>; baked?: Record<string, SerKey[]>; grips?: SerGrip[]; carry?: CarryOp[] } | null {
    const names = this.editedBoneNames();
    if (!evenUnedited && !names.length && !this.grips.size && !this.active.carry.length && this.lengthScale === 1 && this.clipEnd == null && this.freezeAt == null && !this.boneFreeze.size) return null;
    const tick = this.currentTick(), keys = new Map<string, BoneKey[]>();
    for (const n of names) { const kl = this.effectiveKeyList(n, tick); if (kl.length) keys.set(n, kl); }
    const [lo, hi] = this.origTickRange(); // clip's tick span, so a preview can map playback time back onto the edit keys
    const baked = this.bakedLimbs();
    return { clip: this.editClipName ?? '', rel: this.currentClip?.rel, format: this.currentClip?.format, id: this.currentClip?.id, lo, hi, lengthScale: this.lengthScale, clipEnd: this.clipEnd, ...(this.freezeAt != null ? { freezeAt: this.freezeAt } : {}), ...(this.boneFreeze.size ? { boneFreeze: Object.fromEntries(this.boneFreeze) } : {}), bones: this.serBones(keys), ...(baked.size ? { baked: this.serBones(baked) } : {}), ...(this.grips.size ? { grips: this.serGrips(this.grips) } : {}), ...(this.active.carry.length ? { carry: cloneCarry(this.active.carry) } : {}) };
  }
  /** Apply a saved pose onto the current clip, replacing its edits. */
  applyClipEdit(data: { lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; boneFreeze?: Record<string, number>; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]>; grips?: SerGrip[]; carry?: CarryOp[] }) {
    this.boneKeys.clear(); this.liveEdits.clear();
    this.active.carry = readCarry(data.carry);
    for (const [n, k] of this.desBones(data.bones as Record<string, SerKey[]>)) this.boneKeys.set(n, k);
    this.grips = this.desGrips(data.grips);
    this.lengthScale = data.lengthScale ?? 1; this.clipEnd = data.clipEnd ?? null; this.freezeAt = data.freezeAt ?? null; this.boneFreeze = new Map(Object.entries(data.boneFreeze ?? {}));
    this.refreshCurrentPose();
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
    for (const c of data.clips) this.project.set(c.rel, { clip: { id: c.id ?? c.rel, name: c.name, format: c.format, rel: c.rel }, keys: this.desBones(c.bones), lengthScale: c.lengthScale ?? 1, clipEnd: c.clipEnd ?? null, ...(c.freezeAt != null ? { freezeAt: c.freezeAt } : {}), ...(c.boneFreeze && Object.keys(c.boneFreeze).length ? { boneFreeze: new Map(Object.entries(c.boneFreeze)) } : {}), editedAt: c.editedAt ?? Date.now(), ...(c.baked ? { baked: this.desBaked(c.baked) } : {}), ...(c.grips?.length ? { grips: this.desGrips(c.grips) } : {}), ...(c.carry?.length ? { carry: readCarry(c.carry) } : {}), ...(c.steady && typeof c.steady === 'object' ? { steady: { ...c.steady } } : {}), ...(c.markers?.length ? { markers: c.markers.map((m) => ({ tick: Number(m.tick), name: String(m.name) })) } : {}) });
    this.setDeltas = (data.setDeltas ?? []).map((s) => ({ match: s.match || '*', keys: this.desBones(s.bones) }));
    this.loadWorklist(data.worklist ?? null);
    this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear(); this.active.carry = [];
    this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null; this.boneFreeze = new Map(); this.markers = [];
    if (this.editClipKey) { const saved = this.project.get(this.editClipKey); if (saved) { this.lengthScale = saved.lengthScale; this.clipEnd = saved.clipEnd; this.freezeAt = saved.freezeAt ?? null; this.boneFreeze = new Map(saved.boneFreeze ?? []); this.markers = (saved.markers ?? []).map((m) => ({ ...m })); for (const [n, k] of saved.keys) this.boneKeys.set(n, this.cloneKeys(k)); if (saved.grips) this.grips = this.cloneGrips(saved.grips); this.active.carry = cloneCarry(saved.carry ?? []); } }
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
    { bone: 'Bip01_R_Clavicle', label: 'R shoulder', role: 'aim' },
    { bone: 'Bip01_L_Clavicle', label: 'L shoulder', role: 'aim' },
    { bone: 'Bip01_Pelvis', label: 'hips', role: 'move' },
    { bone: 'Translation_Data', label: 'root motion', role: 'free' },
  ];
  // Bip01 carries a clip's whole-body lean and hip height; it sits on the hips node, so it is listed but not drawn.
  private static readonly ROOT_NODES = ['Bip01', 'Translation_Data'];
  private static readonly LIST_ONLY_BONES: { bone: string; label: string }[] = [{ bone: 'Bip01', label: 'body root' }];
  // Skirt/dress bones live on the skeleton but drive a mesh that is only relevant while a dress is worn.
  private static readonly DRESS_BONES = ['Bip01_DressFront', 'Bip01_DressFront02', 'Bip01_DressBack', 'Bip01_DressBack02'];
  private static readonly DRESS_HANDLES: { bone: string; label: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free' }[] = [
    { bone: 'Bip01_DressFront', label: 'skirt front', role: 'aim' },
    { bone: 'Bip01_DressFront02', label: 'lower skirt front', role: 'aim' },
    { bone: 'Bip01_DressBack', label: 'skirt back', role: 'aim' },
    { bone: 'Bip01_DressBack02', label: 'lower skirt back', role: 'aim' },
  ];
  // Prop bones: the right/left hand attachment points (weapon/item mount). Draggable nodes (role 'free' =
  // move just this bone); by default they follow the hand and your edits are offsets from it.
  private static readonly PROP_BONES: { bone: string; label: string; role: 'free' }[] = [
    { bone: 'Bip01_Prop1', label: 'R prop', role: 'free' },
    { bone: 'Bip01_Prop2', label: 'L prop', role: 'free' },
  ];
  private showPropNodes = false;                     // draggable prop nodes visible in the viewport (off by default)
  private propPivotCentre = true;                    // R rotate on a prop node turns the held item about its centre, not the node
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
    for (const p of [...CharacterEngine.LIST_ONLY_BONES, ...CharacterEngine.PROP_BONES, ...CharacterEngine.FINGER_HANDLES]) if (this.bodyBones.has(p.bone) && !seen.has(p.bone)) { seen.add(p.bone); list.push({ bone: p.bone, label: p.label }); } // props + fingers stay in the list even when their nodes are hidden
    return list;
  }
  /** Bones of ANOTHER survivor that a follow constraint can target. Its bone map is only built on
   *  demand, since nothing else needs it until that survivor is posed. */
  followBoneOptions(targetId: string): { bone: string; label: string }[] {
    const a = this.actorById(targetId); if (!a || !a.rigs.bodyRig()) return [];
    if (a.animal) return this.animalBoneOptions(a);
    return this.withActor(a, () => { if (!a.bodyBones.size) this.buildBoneMap(); return this.handleList(); });
  }
  private static readonly ANIMAL_BONES: [string, string][] = [
    ['Bip01_Head', 'head'], ['Bip01_Neck', 'neck'], ['Bip01_Spine1', 'shoulders'], ['Bip01_Spine', 'back'], ['Bip01_Pelvis', 'hips'],
    ['Bip01_L_Hand', 'front L foot'], ['Bip01_R_Hand', 'front R foot'], ['Bip01_L_Foot', 'rear L foot'], ['Bip01_R_Foot', 'rear R foot'],
    ['Bip01_Jaw', 'mouth'], ['Bip01_Tail', 'tail'],
  ];
  /** Animals share the Bip01 names with their front legs on the arm chain; a rig with none of those
   *  (a modded horse) lists every bone instead. */
  private animalBoneOptions(a: Actor): { bone: string; label: string }[] {
    const names: string[] = [];
    a.rigs.bodyRig()!.root.traverse((o) => { if ((o as THREE.Bone).isBone && !names.includes(o.name)) names.push(o.name); });
    const known = CharacterEngine.ANIMAL_BONES.filter(([b]) => names.includes(b)).map(([bone, label]) => ({ bone, label }));
    if (known.length) return known;
    return names.map((bone) => ({ bone, label: bone.replace(/^(DEF|Bip01)_/, '').replace(/_/g, ' ') }));
  }
  isPropBone(name: string): boolean { return CharacterEngine.PROP_BONES.some((p) => p.bone === name); }
  propNodesOn(): boolean { return this.showPropNodes; }
  propPivotCentreOn(): boolean { return this.propPivotCentre; }
  setPropPivotCentre(on: boolean) { this.propPivotCentre = on; }
  /** The held item's centre in its prop node's own space, so an R rotate spins the item about its middle. */
  private propPivotLocal(bone: THREE.Bone): THREE.Vector3 | null {
    if (!this.propPivotCentre || !this.isPropBone(bone.name) || !this.gripItem({ prop: bone.name })) return null;
    const ax = this.gripAxisWorld({ prop: bone.name }); if (!ax) return null; // also brings the bone's world matrix up to date
    return bone.worldToLocal(ax.c.clone());
  }
  /** Slide a bone so its local point `local` sits back on `world` after it was rotated. */
  private holdPivot(bone: THREE.Bone, local: THREE.Vector3, world: THREE.Vector3) {
    const drift = world.clone().sub(bone.localToWorld(local.clone()));
    const target = bone.getWorldPosition(new THREE.Vector3()).add(drift);
    bone.position.copy(bone.parent ? bone.parent.worldToLocal(target) : target);
    bone.updateMatrixWorld(true);
  }
  setPropNodes(on: boolean) { this.showPropNodes = on; if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } this.onBoneEdit?.(); }
  fingerNodesOn(): boolean { return this.showFingerNodes; }
  setFingerNodes(on: boolean) { this.showFingerNodes = on; if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } this.onBoneEdit?.(); }
  /** Whether a hand prop rides its hand at the playhead (its follow lane, or always when it has none). */
  propFollowOf(name: string): boolean { return !!this.followDef(name) && this.sampleFollow(name, this.snapTick(this.currentTick())).w >= 0.5; }

  // --- prop follow lanes: when a hand prop rides its hand, keyed over the clip ---
  private followBlend = 3;
  private followFreeze = false; // what a new let-go does: keep the clip's prop motion, or freeze where released
  followBlendFrames(): number { return this.followBlend; }
  setFollowBlendFrames(n: number) { this.followBlend = Math.max(0, Math.min(30, Math.round(n))); }
  /** The follow lane a pose node belongs to (the prop itself or the hand holding it), or null. */
  followLaneFor(bone: string | null): string | null { return bone ? CharacterEngine.FOLLOW_DEFS.find((d) => d.prop === bone || d.hand === bone)?.lane ?? null : null; }
  followPropFor(bone: string | null): string | null { return bone ? CharacterEngine.FOLLOW_DEFS.find((d) => d.prop === bone || d.hand === bone)?.prop ?? null : null; }
  /** The let-go key a free (or easing) prop is free from at `tick`. */
  private letGoKey(prop: string, tick: number): GripKey | null {
    const ks = this.grips.get(prop)?.keys ?? []; let out: GripKey | null = null, first: GripKey | null = null;
    for (let i = 0; i < ks.length; i++) { const k = ks[i], p = i ? ks[i - 1] : null; if (k.w < 0.5 && (!p || p.w >= 0.5)) { if (!first) first = k; if ((p ? p.tick : k.tick) <= tick) out = k; } }
    return out ?? first;
  }
  followState(prop: string): { label: string; has: boolean; w: number; held: boolean; freeze: boolean; stay: boolean; keys: number } | null {
    const d = this.followDef(prop); if (!d || !this.bodyBones.has(d.prop) || !this.bodyBones.has(d.hand)) return null;
    const tick = this.snapTick(this.currentTick()), s = this.sampleFollow(d.prop, tick), g = this.grips.get(d.prop);
    const lg = s.w < 1 - 1e-6 ? this.letGoKey(d.prop, tick) : null;
    return { label: d.label, has: !!g?.keys.length, w: s.w, held: s.w >= 0.5, freeze: lg ? !!lg.fz : this.followFreeze, stay: s.att != null, keys: g?.keys.length ?? 0 };
  }
  /** Let go at the playhead, easing out over the blend frames before it (at least one, so the hand's motion carries into the release). */
  followLetGo(prop: string, freeze = this.followFreeze): boolean {
    const d = this.followDef(prop); if (!d || !this.bodyBones.has(d.prop)) return false;
    const tick = this.snapTick(this.currentTick()); if (this.sampleFollow(d.prop, tick).w < 0.5) return false;
    const before = this.cloneGrips(this.grips), [lo] = this.clipTickRange(), zero = new THREE.Vector3(), id = new THREE.Quaternion();
    let g = this.grips.get(d.prop);
    if (!g) { g = { follow: { x: true, y: true, z: true, rot: true }, keys: [] }; this.grips.set(d.prop, g); }
    const lag = Math.max(lo, this.snapTick(tick - Math.max(1, this.followBlend) * this.frameStepTicks()));
    if (lag < tick && !g.keys.some((k) => k.tick > lag && k.tick < tick)) this.putGripKey(g, lag, 1, zero, id, { st: g.keys.find((k) => k.tick === lag)?.st });
    this.putGripKey(g, tick, 0, zero, id, { fz: freeze });
    this.captureFollow(d.prop, [tick, ...this.stayTicksAfter(d.prop, tick)]);
    this.afterGripEdit(before);
    return true;
  }
  /** Pick up at the playhead: ease into the clip's grip over the blend frames, or with 0 frames ride the hand from right where it is. */
  followPickUp(prop: string): boolean {
    const d = this.followDef(prop), g = d && this.grips.get(d.prop); if (!d || !g) return false;
    const tick = this.snapTick(this.currentTick()); if (this.sampleFollow(d.prop, tick).w >= 0.5) return false;
    const before = this.cloneGrips(this.grips), [lo] = this.clipTickRange(), zero = new THREE.Vector3(), id = new THREE.Quaternion();
    const seat = this.followBlend === 0 ? this.seatHere(d, tick) : null;
    let lead = Math.max(lo, this.snapTick(tick - Math.max(1, this.followBlend) * this.frameStepTicks()));
    const moved = this.keepLetGoBefore(g, tick, lo);
    if (moved != null) lead = moved;
    else if (lead < tick && !g.keys.some((k) => k.tick > lead && k.tick < tick)) this.putGripKey(g, lead, 0, zero, id, { fz: g.keys.find((k) => k.tick === lead)?.fz });
    this.putGripKey(g, tick, 1, seat?.pos ?? zero, seat?.rot ?? id, { st: this.followBlend === 0 });
    this.afterGripEdit(before);
    return true;
  }
  /** Picking up on the release frame: the release moves back a frame instead of being overwritten, so its spot survives. */
  private keepLetGoBefore(g: GripTrack, tick: number, lo: number): number | null {
    const i = g.keys.findIndex((k) => k.tick === tick), k = g.keys[i];
    if (!k || k.w >= 0.5) return null;
    const prev = i > 0 ? g.keys[i - 1] : null, step = this.frameStepTicks();
    const slot = prev && prev.tick >= tick - step ? Math.round((prev.tick + tick) / 2) : this.snapTick(tick - step);
    if (slot >= tick || slot < lo || (prev && slot <= prev.tick)) return null;
    g.keys.splice(i, 1, { ...k, tick: slot, pos: k.pos.clone(), rot: k.rot.clone(), ...(k.wp && k.wq ? { wp: k.wp.clone(), wq: k.wq.clone() } : {}) });
    return slot;
  }
  /** The item's shown spot as a seat on its hand, so a 0-frame pick-up leaves it exactly where it is. */
  private seatHere(d: { prop: string; hand: string }, tick: number): { pos: THREE.Vector3; rot: THREE.Quaternion } | null {
    const pb = this.bodyBones.get(d.prop), hb = this.bodyBones.get(d.hand), off = this.propClipRel.get(d.prop);
    if (!pb?.parent || !hb || !off) return null;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const pose = this.followPoseOf(d.prop, tick); if (!pose) return null;
    const world = pb.parent.matrixWorld.clone().multiply(new THREE.Matrix4().compose(pose.pos, pose.quat, ONE));
    if (this.active.carry.length && !this.carryOff) world.multiply(this.propNudge(d.prop, this.carryU(tick)).invert());
    const pos = new THREE.Vector3(), rot = new THREE.Quaternion();
    hb.matrixWorld.clone().multiply(off).invert().multiply(world).decompose(pos, rot, new THREE.Vector3());
    return { pos, rot };
  }
  /** Keep the clip's prop motion, or freeze where released: for new let-gos, and the one the playhead is free from. */
  setFollowFreeze(prop: string, freeze: boolean) {
    this.followFreeze = freeze;
    const tick = this.snapTick(this.currentTick());
    if (this.sampleFollow(prop, tick).w >= 1 - 1e-6) return;
    const k = this.letGoKey(prop, tick); if (!k || !!k.fz === freeze) return;
    const before = this.cloneGrips(this.grips);
    if (freeze) k.fz = true; else delete k.fz;
    this.captureFollow(prop, this.stayTicksAfter(prop, k.tick));
    this.afterGripEdit(before);
  }
  removeFollowLane(prop: string) {
    const d = this.followDef(prop); if (!d || !this.grips.has(d.prop)) return;
    const before = this.cloneGrips(this.grips);
    this.grips.delete(d.prop);
    this.afterGripEdit(before);
  }

  // --- hand grips: one hand holds onto the item in the OTHER hand, keyed on and off over the clip ---
  private static readonly GRIP_DEFS: { hand: string; prop: string; other: string; chain: string[]; lane: string; label: string }[] = [
    { hand: 'Bip01_L_Hand', prop: 'Bip01_Prop1', other: 'Bip01_R_Hand', chain: CharacterEngine.L_ARM, lane: 'Grip_L_Hand', label: 'L hand grip' },
    { hand: 'Bip01_R_Hand', prop: 'Bip01_Prop2', other: 'Bip01_L_Hand', chain: CharacterEngine.R_ARM, lane: 'Grip_R_Hand', label: 'R hand grip' },
  ];
  private static readonly GRIP_SKIN = 0.018; // palm centre to the item's surface
  private gripBlend = 3;                     // frames the Grip / Release buttons ease over
  private gripHere = false;                  // adjustments re-key only the playhead frame, instead of the whole hold
  private gripDef(name: string) { return CharacterEngine.GRIP_DEFS.find((d) => d.hand === name || d.lane === name) ?? null; }
  isGripLane(name: string): boolean { return CharacterEngine.GRIP_DEFS.some((d) => d.lane === name) || CharacterEngine.FOLLOW_DEFS.some((d) => d.lane === name) || CharacterEngine.CONTACT_DEFS.some((d) => d.lane === name); }
  private static readonly FOLLOW_DEFS: { prop: string; hand: string; lane: string; label: string }[] = CharacterEngine.PROP_HAND.map(([prop, hand]) => ({ prop, hand, lane: `Follow_${prop.replace(/^Bip01_/, '')}`, label: `${prop.replace(/^Bip01_/, '')} follows ${hand.includes('_R_') ? 'R' : 'L'} hand` }));
  private followDef(name: string) { return CharacterEngine.FOLLOW_DEFS.find((d) => d.prop === name || d.lane === name) ?? null; }
  private cloneGripKeys(ks: GripKey[]): GripKey[] { return ks.map((k) => ({ ...k, pos: k.pos.clone(), rot: k.rot.clone() })); }
  private cloneGrips(m: Map<string, GripTrack>): Map<string, GripTrack> {
    const out = new Map<string, GripTrack>();
    for (const [h, g] of m) out.set(h, { follow: { ...g.follow }, ...(g.target ? { target: g.target } : {}), ...(g.hold != null ? { hold: g.hold } : {}), ...(g.base ? { base: this.cloneGripKeys(g.base) } : {}), keys: g.keys.map((k) => ({ tick: k.tick, w: k.w, pos: k.pos.clone(), rot: k.rot.clone(), ...(k.fz ? { fz: true as const } : {}), ...(k.st ? { st: true as const } : {}), ...(k.wp && k.wq ? { wp: k.wp.clone(), wq: k.wq.clone() } : {}) })) });
    return out;
  }
  private sameGrips(a: Map<string, GripTrack> | undefined, b: Map<string, GripTrack> | undefined): boolean {
    const x = a ?? new Map<string, GripTrack>(), y = b ?? new Map<string, GripTrack>();
    if (x.size !== y.size) return false;
    for (const [h, g] of x) {
      const o = y.get(h); if (!o || o.keys.length !== g.keys.length || o.target !== g.target || o.hold !== g.hold || (o.base?.length ?? -1) !== (g.base?.length ?? -1)) return false;
      if (o.follow.x !== g.follow.x || o.follow.y !== g.follow.y || o.follow.z !== g.follow.z || o.follow.rot !== g.follow.rot) return false;
      for (let i = 0; i < g.keys.length; i++) { const p = g.keys[i], q = o.keys[i]; if (p.tick !== q.tick || p.w !== q.w || !p.pos.equals(q.pos) || !p.rot.equals(q.rot) || !!p.fz !== !!q.fz || !!p.st !== !!q.st || !!p.wp !== !!q.wp || (p.wp && !p.wp.equals(q.wp!)) || (p.wq && !p.wq.equals(q.wq!))) return false; }
    }
    return true;
  }
  private serGrips(m: Map<string, GripTrack>): SerGrip[] {
    return [...m].map(([hand, g]) => ({ hand, f: [+g.follow.x, +g.follow.y, +g.follow.z, +g.follow.rot], ...(g.target ? { tg: g.target } : {}), ...(g.hold != null ? { hs: g.hold } : {}), ...(g.base ? { b: g.base.length === g.keys.length && !restack(g.keys, g.base, g.keys).fixed ? 1 as const : g.base.map((k) => ({ t: k.tick, w: r6(k.w), p: k.pos.toArray().map(r6) as [number, number, number], q: [k.rot.w, k.rot.x, k.rot.y, k.rot.z].map(r6) as [number, number, number, number] })) } : {}), keys: g.keys.map((k) => ({ t: k.tick, w: r6(k.w), p: k.pos.toArray().map(r6) as [number, number, number], q: [k.rot.w, k.rot.x, k.rot.y, k.rot.z].map(r6) as [number, number, number, number], ...(k.fz ? { fz: 1 as const } : {}), ...(k.st ? { st: 1 as const } : {}), ...(k.wp && k.wq ? { wp: [k.wp.x, k.wp.y, k.wp.z] as [number, number, number], wq: [k.wq.w, k.wq.x, k.wq.y, k.wq.z] as [number, number, number, number] } : {}) })) }));
  }
  private desGrips(s?: SerGrip[]): Map<string, GripTrack> {
    const m = new Map<string, GripTrack>();
    for (const g of s ?? []) {
      const contact = CharacterEngine.CONTACT_DEFS.some((d) => d.hand === g.hand);
      if ((!this.gripDef(g.hand) && !this.followDef(g.hand) && !(contact && g.tg)) || !g.keys?.length) continue;
      const f = g.f ?? [1, 1, 1, 1];
      m.set(g.hand, { follow: { x: !!f[0], y: !!f[1], z: !!f[2], rot: !!f[3] }, ...(contact ? { target: g.tg } : {}), ...(g.hs != null ? { hold: g.hs } : {}), ...(g.b ? { base: (g.b === 1 ? g.keys : g.b).map((k) => ({ tick: k.t, w: k.w, pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]), rot: new THREE.Quaternion(k.q[1], k.q[2], k.q[3], k.q[0]) })) } : {}), keys: g.keys.map((k) => ({ tick: k.t, w: k.w, pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]), rot: new THREE.Quaternion(k.q[1], k.q[2], k.q[3], k.q[0]), ...(k.fz ? { fz: true as const } : {}), ...(k.st ? { st: true as const } : {}), ...(k.wp && k.wq ? { wp: new THREE.Vector3(k.wp[0], k.wp[1], k.wp[2]), wq: new THREE.Quaternion(k.wq[1], k.wq[2], k.wq[3], k.wq[0]) } : {}) })).sort((a, b) => a.tick - b.tick) });
    }
    return m;
  }
  private gripChains(): string[][] {
    return CharacterEngine.GRIP_DEFS.filter((d) => this.grips.get(d.hand)?.keys.some((k) => k.w > 1e-4) && this.bodyBones.has(d.prop) && d.chain.every((n) => this.bodyBones.has(n))).map((d) => d.chain);
  }
  /** Influence and spot at `tick`: smoothstep between keys, flat outside them. While easing in or out the spot is the held one. */
  private sampleGrip(g: GripTrack, tick: number): { w: number; pos: THREE.Vector3; rot: THREE.Quaternion } | null { return sampleHold(g.keys, tick); }
  private putGripKey(g: GripTrack, tick: number, w: number, pos: THREE.Vector3, rot: THREE.Quaternion, flags: { fz?: boolean; st?: boolean } = {}) {
    const k: GripKey = { tick, w, pos: pos.clone(), rot: rot.clone(), ...(flags.fz ? { fz: true as const } : {}), ...(flags.st ? { st: true as const } : {}) }, i = g.keys.findIndex((x) => x.tick === tick);
    if (i >= 0) g.keys[i] = k; else { g.keys.push(k); g.keys.sort((a, b) => a.tick - b.tick); }
  }
  /** The run of held keys (w >= 0.5) the playhead sits in or eases into/out of. */
  private gripHold(g: GripTrack, tick: number): GripKey[] {
    const ks = g.keys; let i = -1;
    for (let j = 0; j < ks.length; j++) if (ks[j].tick <= tick) i = j;
    const seed = i >= 0 && ks[i].w >= 0.5 ? i : i + 1 < ks.length && ks[i + 1].w >= 0.5 ? i + 1 : -1;
    if (seed < 0) return [];
    let a = seed, b = seed;
    while (a > 0 && ks[a - 1].w >= 0.5) a--;
    while (b < ks.length - 1 && ks[b + 1].w >= 0.5) b++;
    return ks.slice(a, b + 1);
  }
  private gripWorld(def: { prop: string }, pos: THREE.Vector3, rot: THREE.Quaternion): { T: THREE.Vector3; Q: THREE.Quaternion } | null {
    const pb = this.bodyBones.get(def.prop); if (!pb) return null;
    const T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
    pb.matrixWorld.clone().multiply(new THREE.Matrix4().compose(pos, rot, new THREE.Vector3(1, 1, 1))).decompose(T, Q, S);
    return { T, Q };
  }
  /** The hand's current transform in the held prop bone's frame. */
  private gripRelOf(def: { hand: string; prop: string }): { pos: THREE.Vector3; rot: THREE.Quaternion } | null {
    const pb = this.bodyBones.get(def.prop), hb = this.bodyBones.get(def.hand); if (!pb || !hb) return null;
    const pos = new THREE.Vector3(), rot = new THREE.Quaternion(), s = new THREE.Vector3();
    pb.matrixWorld.clone().invert().multiply(hb.matrixWorld).decompose(pos, rot, s);
    return { pos, rot };
  }
  /** Re-solve the arm so the hand reaches the grip, blending each followed axis (survivor frame) and the rotation by `w`. */
  private solveGripArm(def: { chain: string[] }, follow: GripFollow, T: THREE.Vector3, Q: THREE.Quaternion, w: number) {
    const [up, mid, end] = def.chain.map((n) => this.bodyBones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
    const Ef = end.getWorldQuaternion(new THREE.Quaternion());
    const frame = this.active.root.matrixWorld, inv = frame.clone().invert();
    const tl = T.clone().applyMatrix4(inv), el = E.clone().applyMatrix4(inv);
    if (!follow.x) tl.x = el.x;
    if (!follow.y) tl.y = el.y;
    if (!follow.z) tl.z = el.z;
    const target = E.clone().lerp(tl.applyMatrix4(frame), w), q = Ef.clone().slerp(follow.rot ? Q : Ef, w);
    this.solveIk(def.chain, target, this.computePoleDir(def.chain, R, E, M), R.distanceTo(M), M.distanceTo(E));
    if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)); end.updateMatrixWorld(true); }
  }
  /** Hands a drag or rotate is steering itself right now, which the grip must leave alone. */
  private gripsHeldByUser(): Set<string> {
    const s = new Set<string>(), d = this.drag;
    if (d?.mode === 'grip' && d.grip) s.add(d.grip);
    if (d && (d.mode === 'ik' || d.mode === 'pole') && d.chain) s.add(d.chain[2]);
    for (const sec of d?.secs ?? []) if ((sec.role === 'ik' || sec.role === 'pole') && sec.chain) s.add(sec.chain[2]);
    if (this.boneModal?.mode === 'rotate') for (const def of CharacterEngine.GRIP_DEFS) if (this.boneModal.bones.some((b) => def.chain.includes(b))) s.add(def.hand);
    if (this.boneModal?.mode === 'rotate') for (const def of CharacterEngine.CONTACT_DEFS) if (this.boneModal.bones.some((b) => def.chain.includes(b))) s.add(def.end);
    return s;
  }
  /** Mid-drag: keep every gripping hand on its item as the rest of the body moves, instead of catching up on release. */
  private liveGripFollow() {
    if (this.applyGrips(this.playing ? this.currentTick() : this.snapTick(this.currentTick()))) this.posePropFollow();
  }
  private applyGrips(tick: number): boolean {
    if (this.limbSampling || !this.grips.size) return false; // limb/copy sampling reads the ungripped pose, so a blend never bakes itself in
    let any = false;
    const user = this.gripsHeldByUser();
    for (const def of CharacterEngine.GRIP_DEFS) {
      const g = this.grips.get(def.hand); if (!g || user.has(def.hand) || !def.chain.every((n) => this.bodyBones.has(n))) continue;
      const s = this.sampleGrip(g, tick); if (!s || s.w < 1e-4) continue;
      const t = this.gripWorld(def, s.pos, s.rot); if (!t) continue;
      this.solveGripArm(def, g.follow, t.T, t.Q, Math.min(1, s.w));
      any = true;
    }
    return any;
  }
  private gripItem(def: { prop: string }): HeldEntry | null {
    let hidden: HeldEntry | null = null;
    for (const h of this.held.values()) if (h.prop === def.prop) { if (h.holder.visible) return h; hidden = h; }
    return hidden;
  }
  /** The item's long axis through its centre, in world space. PZ mounts weapons barrel-along +Y, the fallback with no item held. */
  private gripAxisWorld(def: { prop: string }): { c: THREE.Vector3; a: THREE.Vector3; len: number } | null {
    const pb = this.bodyBones.get(def.prop); if (!pb) return null;
    const h = this.gripItem(def);
    if (!h) return { c: pb.getWorldPosition(new THREE.Vector3()), a: new THREE.Vector3(0, 1, 0).transformDirection(pb.matrixWorld), len: 0.3 };
    h.gunObj.updateWorldMatrix(true, true);
    const box = new THREE.Box3(), tmp = new THREE.Box3(), toGun = h.gunObj.matrixWorld.clone().invert();
    h.holder.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      tmp.copy(m.geometry.boundingBox!).applyMatrix4(toGun.clone().multiply(m.matrixWorld)); box.union(tmp);
    });
    if (box.isEmpty()) return { c: pb.getWorldPosition(new THREE.Vector3()), a: new THREE.Vector3(0, 1, 0).transformDirection(pb.matrixWorld), len: 0.3 };
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const a = size.x >= size.y && size.x >= size.z ? new THREE.Vector3(1, 0, 0) : size.y >= size.z ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    const w = h.gunObj.matrixWorld, end = c.clone().addScaledVector(a, Math.max(size.x, size.y, size.z) / 2).applyMatrix4(w);
    const cw = c.applyMatrix4(w);
    return { c: cw, a: a.transformDirection(w), len: end.distanceTo(cw) * 2 };
  }
  private axisRadial(ax: { c: THREE.Vector3; a: THREE.Vector3 }, p: THREE.Vector3): THREE.Vector3 {
    const d = p.clone().sub(ax.c); d.addScaledVector(ax.a, -d.dot(ax.a));
    return d.lengthSq() < 1e-10 ? new THREE.Vector3().crossVectors(ax.a, new THREE.Vector3(0, 1, 0)).normalize() : d.normalize();
  }
  /** Palm centre: halfway from the wrist to the finger root. */
  private palmWorld(hand: string): THREE.Vector3 {
    const hb = this.bodyBones.get(hand)!, fb = this.bodyBones.get(hand.replace('_Hand', '_Finger1'));
    const w = hb.getWorldPosition(new THREE.Vector3());
    return fb ? w.add(fb.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5) : w;
  }
  /** World-space hit on the held item under the cursor (its meshes and any mounted parts), or null. */
  private gripSurfaceAt(def: { prop: string }, e: { clientX: number; clientY: number }): THREE.Intersection | null {
    const h = this.gripItem(def); if (!h || !h.holder.visible) return null;
    this.setRayClient(e.clientX, e.clientY);
    return this.raycaster.intersectObject(h.holder, true)[0] ?? null;
  }
  /** Apply `fn` (a change in the prop frame) to the held spot: every key of the hold, or one key at the playhead when gripHere is on. */
  private editGrip(hand: string, fn: (spot: { pos: THREE.Vector3; rot: THREE.Quaternion }) => void, here = this.gripHere): boolean {
    const g = this.grips.get(hand); if (!g) return false;
    const tick = this.snapTick(this.currentTick()), s = this.sampleGrip(g, tick); if (!s || s.w < 0.5) return false;
    const before = this.cloneGrips(this.grips);
    if (here) { const spot = { pos: s.pos, rot: s.rot }; fn(spot); this.putGripKey(g, tick, g.keys.find((k) => k.tick === tick)?.w ?? Math.max(0.5, s.w), spot.pos, spot.rot); }
    else for (const k of this.gripHold(g, tick)) fn(k);
    this.afterGripEdit(before);
    return true;
  }
  private gripBatchBefore: Map<string, GripTrack> | null = null; // a scrub in progress: one undo entry for the whole drag
  private afterGripEdit(before: Map<string, GripTrack>) {
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    if (!this.gripBatchBefore) this.pushGripHistory(before);
  }
  private pushGripHistory(before: Map<string, GripTrack>) {
    const after = this.cloneGrips(this.grips);
    if (!this.sameGrips(before, after)) this.pushAnim(() => this.restoreGrips(before), () => this.restoreGrips(after));
  }
  gripBatch(on: boolean) {
    if (on) { if (!this.gripBatchBefore) this.gripBatchBefore = this.cloneGrips(this.grips); return; }
    const b = this.gripBatchBefore; this.gripBatchBefore = null;
    if (b) this.pushGripHistory(b);
  }
  private restoreGrips(m: Map<string, GripTrack>) {
    this.grips = this.cloneGrips(m);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  /** The world-space change `fn` makes to a spot, re-expressed in the prop frame and applied to the hold. */
  private editGripWorld(hand: string, delta: THREE.Matrix4, here = this.gripHere): boolean {
    const def = this.gripDef(hand), pb = def && this.bodyBones.get(def.prop); if (!def || !pb) return false;
    const P = pb.matrixWorld.clone(), d = P.clone().invert().multiply(delta).multiply(P), one = new THREE.Vector3(1, 1, 1);
    return this.editGrip(hand, (spot) => { const s = new THREE.Vector3(); new THREE.Matrix4().multiplyMatrices(d, new THREE.Matrix4().compose(spot.pos, spot.rot, one)).decompose(spot.pos, spot.rot, s); }, here);
  }

  // public grip controls (the pose panel's Grip section)
  gripBlendFrames(): number { return this.gripBlend; }
  setGripBlendFrames(n: number) { this.gripBlend = Math.max(0, Math.min(30, Math.round(n))); }
  gripHereOnly(): boolean { return this.gripHere; }
  setGripHereOnly(on: boolean) { this.gripHere = on; }

  // --- a shared hold: the left hand's grip on the gun, carried onto other clips ---
  private static gripStamp(keys: GripKey[]): number {
    let h = 0x811c9dc5;
    const mix = (v: number) => { h = Math.imul(h ^ (Math.round(v * 1e4) | 0), 16777619); };
    for (const k of keys) { mix(k.tick); mix(k.w); mix(k.pos.x); mix(k.pos.y); mix(k.pos.z); mix(k.rot.x); mix(k.rot.y); mix(k.rot.z); mix(k.rot.w); }
    return h >>> 0;
  }
  /** True when a clip's left-hand grip came from a shared hold and nobody has changed it since. */
  private holdIsOurs(g: GripTrack | undefined): boolean { return !g || (g.hold != null && g.hold === CharacterEngine.gripStamp(g.keys)); }
  /** Palm distance from the held item's long axis, clamped to its length. */
  private palmToItem(def: { hand: string; prop: string }): number {
    const ax = this.gripAxisWorld(def); if (!ax || !this.bodyBones.has(def.hand)) return Infinity;
    const d = this.palmWorld(def.hand).sub(ax.c), along = Math.max(-ax.len / 2, Math.min(ax.len / 2, d.dot(ax.a)));
    return d.addScaledVector(ax.a, -along).length();
  }
  // --- a held prop held still in its hand, instead of moved around it by the clip ---
  private steadyDefault = false;
  /** Gunworks reload sessions hold the left-hand prop still unless a clip says otherwise. */
  setSteadyDefault(on: boolean) { if (this.steadyDefault === on) return; this.steadyDefault = on; this.refreshCarry(); this.onBoneEdit?.(); }
  // The gun's own prop is placed by the clip; its bind pose against the hand is not a grip.
  propSteady(prop: string): boolean { return this.active.steady.get(prop) ?? (this.steadyDefault && prop === CharacterEngine.LEFT_PROP); }
  /** Whether this clip moves the prop at all, so the choice only shows where it means something. */
  propMovesInClip(prop: string): boolean { return this.clipAnimatesProp(prop); }
  setPropSteady(prop: string, on: boolean) {
    const was = new Map(this.active.steady);
    const land = (m: Map<string, boolean>) => { this.active.steady = new Map(m); this.refreshCarry(); this.onBoneEdit?.(); };
    const next = new Map(was); next.set(prop, on);
    land(next);
    this.pushAnim(() => land(was), () => land(next));
  }
  private bindRelOf(prop: string, hand: string): THREE.Matrix4 | null {
    const a = this.active, hit = a.bindRel.get(prop); if (hit) return hit;
    const tree = a.bodyRestTree; if (!tree) return null;
    tree.updateMatrixWorld(true);
    const p = tree.getObjectByName(prop), h = tree.getObjectByName(hand); if (!p || !h) return null;
    const m = h.matrixWorld.clone().invert().multiply(p.matrixWorld);
    a.bindRel.set(prop, m);
    return m;
  }
  /** The held item's model frame, as it would sit if it were fitted to the gun in `gun`'s slot. */
  private mountedFrame(gun: string, option: AttachOption): THREE.Matrix4 | null {
    const g = this.held.get(gun); if (!g) return null;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    return g.gunObj.matrixWorld.clone().multiply(partMatrix(option.parentAttachment ?? null, option.selfAttachment ?? null));
  }
  /** Key the prop bone holding `item` at the playhead so the item sits exactly where it fits on the gun. Returns how far off it ends, in metres. */
  propToMount(item: string, gun: string, option: AttachOption): number | null {
    const h = this.held.get(item), want = this.mountedFrame(gun, option); if (!h || !want) return null;
    const pb = this.bodyBones.get(h.prop); if (!pb?.parent) return null;
    const before = this.snapshotEdits([h.prop]);
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const seat = pb.matrixWorld.clone().invert().multiply(h.gunObj.matrixWorld);
    const base = this.followPoseOf(h.prop) ?? this.boneBase.get(h.prop); if (!base) return null;
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    pb.parent.matrixWorld.clone().invert().multiply(want).multiply(seat.invert()).decompose(p, q, new THREE.Vector3());
    this.writeEdit(h.prop, base.quat.clone().invert().multiply(q), p.sub(base.pos));
    this.applyBoneOverrides();
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const miss = new THREE.Vector3().setFromMatrixPosition(h.gunObj.matrixWorld).distanceTo(new THREE.Vector3().setFromMatrixPosition(want));
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits([h.prop]));
    return miss;
  }
  // --- carried changes: a handle's edit measured on one pose, applied under the keys of any other ---
  private carryOff = false; // reads of the clip's own pose, with no carried layer on it
  private carryMiss: Map<string, number> | null = null;
  private carryU(tick: number): number { const [lo] = this.origTickRange(), hi = this.scaledEnd(); return hi > lo ? Math.max(0, Math.min(1, (tick - lo) / (hi - lo))) : 0; }
  private static readonly CARRY_LIMBS: { chain: string[]; label: string; leg: boolean }[] = [
    { chain: CharacterEngine.L_LEG, label: 'L foot', leg: true }, { chain: CharacterEngine.R_LEG, label: 'R foot', leg: true },
    { chain: CharacterEngine.R_ARM, label: 'R hand', leg: false }, { chain: CharacterEngine.L_ARM, label: 'L hand', leg: false },
  ];
  private static readonly CARRY_CHEST = 'Bip01_Spine1';
  private static carryParts(m: THREE.Matrix4): { p: THREE.Vector3; q: THREE.Quaternion } { const p = new THREE.Vector3(), q = new THREE.Quaternion(); m.decompose(p, q, new THREE.Vector3()); return { p, q }; }
  private hipsCarried(): boolean { return this.active.carry.some((o) => o.kind === 'joint' && (o.bone === 'Bip01' || o.bone === 'Bip01_Pelvis')); }
  /** Every bone the carried layer moves on the open clip. */
  private carriedBones(): string[] {
    const out = new Set<string>();
    for (const o of this.active.carry) {
      const limb = o.kind === 'limb' ? CharacterEngine.CARRY_LIMBS.find((l) => l.chain[2] === o.bone) : undefined;
      for (const n of limb ? limb.chain : o.kind === 'joint' ? [o.bone] : []) if (this.bodyBones.has(n)) out.add(n);
    }
    if (this.hipsCarried()) for (const l of CharacterEngine.CARRY_LIMBS) if (l.leg) for (const n of l.chain) if (this.bodyBones.has(n)) out.add(n);
    return [...out];
  }
  /** Pose the carried layer onto the clean clip pose. Runs before the base is read, so keys, limbs and grips all sit on top of it. */
  private applyCarry() {
    const a = this.active, body = this.rigs.bodyRig()?.root; if (!body || !this.bodyBones.has(CharacterEngine.CARRY_CHEST)) return;
    for (const [n, b] of this.bodyBones) a.carryClean.set(n, { quat: b.quaternion.clone(), pos: b.position.clone() });
    const u = this.carryU(this.currentTick()), rootW = a.root.matrixWorld, inv = rootW.clone().invert(), parts = CharacterEngine.carryParts;
    const rootQ = parts(rootW).q;
    const here = (n: string) => parts(inv.clone().multiply(this.bodyBones.get(n)!.matrixWorld));
    const limbs = CharacterEngine.CARRY_LIMBS.filter((l) => l.chain.every((n) => this.bodyBones.has(n)));
    const was = new Map(limbs.map((l) => {
      const [R, M, E] = l.chain.map((n) => this.bodyBones.get(n)!.getWorldPosition(new THREE.Vector3()));
      return [l.chain[2], { ...here(l.chain[2]), bend: this.computePoleDir(l.chain, R, E, M).transformDirection(inv) }] as const;
    }));
    const rel = this.propClipRel.get('Bip01_Prop1'), hand = this.bodyBones.get('Bip01_R_Hand');
    const gunAt = () => (rel && hand ? parts(inv.clone().multiply(hand.matrixWorld).multiply(rel).multiply(this.propNudge('Bip01_Prop1', u))) : null);
    const gun0 = rel && hand ? parts(inv.clone().multiply(hand.matrixWorld).multiply(rel)) : null;
    const chest0 = here(CharacterEngine.CARRY_CHEST);
    let joints = false;
    for (const o of a.carry) {
      const b = o.kind === 'joint' ? this.bodyBones.get(o.bone) : undefined; if (!b) continue;
      const c = changeAt(o, u);
      b.quaternion.multiply(c.q); b.position.add(c.p); joints = true;
    }
    if (joints) body.updateMatrixWorld(true);
    const chest = here(CharacterEngine.CARRY_CHEST), turn = chest.q.clone().multiply(chest0.q.clone().invert());
    const hips = this.hipsCarried();
    for (const l of limbs) {
      const o = a.carry.find((x) => x.kind === 'limb' && x.bone === l.chain[2]); if (!o && !(l.leg && hips)) continue;
      const w0 = was.get(l.chain[2])!, c = o ? changeAt(o, u) : null;
      const stay = l.leg || !!o?.pin, ride = !!o?.ride;
      const p = stay ? w0.p.clone() : w0.p.clone().sub(chest0.p).applyQuaternion(turn).add(chest.p), q = stay ? w0.q.clone() : turn.clone().multiply(w0.q);
      const bend = stay ? w0.bend.clone() : w0.bend.clone().applyQuaternion(turn);
      const gun1 = ride ? gunAt() : null;
      if (ride && c && gun0 && gun1) {
        const gq = gun1.q.clone().multiply(gun0.q.clone().invert());
        p.lerp(w0.p.clone().sub(gun0.p).applyQuaternion(gq).add(gun1.p), c.w);
        q.slerp(gq.clone().multiply(w0.q), c.w);
      } else if (c && o!.frame === 'grip') {
        const g1 = gunAt(), raw = changeAt({ d: o!.d }, u);
        if (gun0 && g1) {
          const rp = w0.p.clone().sub(gun0.p).applyQuaternion(gun0.q.clone().invert()).add(raw.p), rq = gun0.q.clone().invert().multiply(w0.q).multiply(raw.q);
          p.lerp(rp.applyQuaternion(g1.q).add(g1.p), c.w); q.slerp(g1.q.clone().multiply(rq), c.w);
        }
      } else if (c) {
        const fq = o!.frame === 'root' ? null : o!.frame === 'gun' && gun0 ? turn.clone().multiply(gun0.q) : chest.q;
        p.add(fq ? c.p.applyQuaternion(fq) : c.p); q.multiply(c.q);
      }
      const [up, mid, end] = l.chain.map((n) => this.bodyBones.get(n)!), T = p.applyMatrix4(rootW);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      const pole = bend.transformDirection(rootW);
      if (c?.swing) pole.applyAxisAngle(T.clone().sub(R).normalize(), c.swing);
      this.solveIk(l.chain, T.clone(), pole, R.distanceTo(M), M.distanceTo(E));
      if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(rootQ.clone().multiply(q))); end.updateMatrixWorld(true); }
      if (this.carryMiss && o) this.carryMiss.set(o.bone, Math.max(this.carryMiss.get(o.bone) ?? 0, end.getWorldPosition(new THREE.Vector3()).distanceTo(T)));
    }
  }
  /** A carried change to a held item, in its own follow frame, so it sits the same in the hand on every pose. */
  private propNudge(prop: string, u = this.carryU(this.currentTick())): THREE.Matrix4 {
    const m = new THREE.Matrix4(), o = this.carryOff ? undefined : this.active.carry.find((x) => x.kind === 'prop' && x.bone === prop);
    if (!o) return m;
    const c = changeAt(o, u);
    return m.compose(c.p, c.q, ONE);
  }
  /** The clip's own pose and the finished one, at each tick, in the survivor's own space. */
  private carryRead(ticks: number[]) {
    const a = this.active, parts = CharacterEngine.carryParts, back = this.samplingState(), wasPlaying = this.playing, wasSampling = this.limbSampling;
    const limbs = CharacterEngine.CARRY_LIMBS.filter((l) => l.chain.every((n) => this.bodyBones.has(n)));
    const local = () => new Map([...this.bodyBones].map(([n, b]) => [n, { q: b.quaternion.clone(), p: b.position.clone() }] as const));
    const out: { u: number; tick: number; gun0: ReturnType<typeof parts> | null; gun1: ReturnType<typeof parts> | null; chest0: ReturnType<typeof parts>; chest1: ReturnType<typeof parts>; base: Map<string, { q: THREE.Quaternion; p: THREE.Vector3 }>; pose: Map<string, { q: THREE.Quaternion; p: THREE.Vector3 }>; was: Map<string, ReturnType<typeof parts> & { bend: THREE.Vector3 }>; now: Map<string, ReturnType<typeof parts> & { root: THREE.Vector3; bend: THREE.Vector3 }>; props: Map<string, THREE.Matrix4> }[] = [];
    this.playing = false;
    try {
      for (const tick of ticks) {
        this.carryOff = true; this.limbSampling = true;
        this.poseAtTick(tick);
        const inv = a.root.matrixWorld.clone().invert(), clean = (n: string) => inv.clone().multiply(this.baseWorldOf(n)), rel = this.propClipRel.get('Bip01_Prop1');
        const base = new Map([...this.boneBase].map(([n, b]) => [n, { q: b.quat.clone(), p: b.pos.clone() }] as const));
        const gun0 = rel && this.bodyBones.has('Bip01_R_Hand') ? parts(clean('Bip01_R_Hand').multiply(rel)) : null, chest0 = parts(clean(CharacterEngine.CARRY_CHEST));
        const was = new Map(limbs.map((l) => {
          const [R, M, E] = l.chain.map((n) => new THREE.Vector3().setFromMatrixPosition(this.baseWorldOf(n)));
          return [l.chain[2], { ...parts(clean(l.chain[2])), bend: this.computePoleDir(l.chain, R, E, M).transformDirection(inv) }] as const;
        }));
        this.carryOff = false; this.limbSampling = false;
        this.poseAtTick(tick);
        const at = (n: string) => parts(inv.clone().multiply(this.bodyBones.get(n)!.matrixWorld));
        const now = new Map(limbs.map((l) => {
          const [R, M, E] = l.chain.map((n) => this.bodyBones.get(n)!.getWorldPosition(new THREE.Vector3()));
          return [l.chain[2], { ...at(l.chain[2]), root: R.applyMatrix4(inv), bend: M.sub(this.bodyBones.get(l.chain[0])!.getWorldPosition(new THREE.Vector3())).transformDirection(inv), end: E }] as const;
        }));
        const props = new Map<string, THREE.Matrix4>();
        for (const [prop] of CharacterEngine.PROP_HAND) {
          const b = this.bodyBones.get(prop), f = b ? this.followPoseOf(prop) : null; if (!b || !f) continue;
          const bare = new THREE.Matrix4().compose(f.pos, f.quat, ONE).multiply(this.propNudge(prop, this.carryU(tick)).invert());
          props.set(prop, bare.invert().multiply(new THREE.Matrix4().compose(b.position, b.quaternion, ONE)));
        }
        const p1 = this.bodyBones.get('Bip01_Prop1');
        out.push({ u: this.carryU(tick), tick, gun0, gun1: p1 ? parts(inv.clone().multiply(p1.matrixWorld)) : null, chest0, chest1: at(CharacterEngine.CARRY_CHEST), base, pose: local(), was, now, props });
      }
    } finally { this.carryOff = false; this.limbSampling = wasSampling; this.playing = wasPlaying; back(); if (this.editMode || this.previewActive()) this.applyBoneOverrides(); }
    return out;
  }
  /** Handles on the open clip with something to carry, grouped the way they are dragged. */
  carryables(): { id: string; label: string; kind: 'hand' | 'limb' | 'joint' | 'prop'; animated: boolean; bones: string[] }[] {
    if (!this.editClipKey || !this.bodyBones.size) return [];
    const a = this.active, out: ReturnType<CharacterEngine['carryables']> = [], taken = new Set<string>(['Translation_Data']);
    const shown = (n: string) => (this.boneKeys.get(n) ?? []).filter((k) => !k.auto && !this.keyIsIdentity(k.rot, k.pos));
    const moved = (n: string) => shown(n).length > 0 || this.liveEdits.has(n);
    const varies = (ns: string[]) => ns.some((n) => new Set(shown(n).map((k) => `${k.rot.toArray().map((v) => v.toFixed(4))}${k.pos.toArray().map((v) => v.toFixed(4))}`)).size > 1);
    for (const l of CharacterEngine.CARRY_LIMBS) {
      for (const n of l.chain) taken.add(n);
      const op = a.carry.find((o) => o.kind === 'limb' && o.bone === l.chain[2] && !o.pin && !o.ride);
      const left = l.chain === CharacterEngine.L_ARM, g = left ? this.grips.get('Bip01_L_Hand') : undefined, grip = !!g?.keys.some((k) => k.w >= 0.5);
      if (l.chain.some(moved) || op || grip) out.push({ id: l.chain[2], label: l.label, kind: left && this.gripItem({ prop: 'Bip01_Prop1' }) ? 'hand' : 'limb', animated: varies(l.chain) || !!op && op.d.length > 1, bones: l.chain });
    }
    for (const p of CharacterEngine.PROP_BONES) {
      taken.add(p.bone);
      if (moved(p.bone) || a.carry.some((o) => o.bone === p.bone)) out.push({ id: p.bone, label: this.gripItem({ prop: p.bone })?.item.name ?? p.label, kind: 'prop', animated: varies([p.bone]), bones: [p.bone] });
    }
    const joints = new Set([...this.editedBoneNames(), ...a.carry.filter((o) => o.kind === 'joint').map((o) => o.bone)].filter((n) => !taken.has(n) && this.bodyBones.has(n) && (moved(n) || a.carry.some((o) => o.bone === n))));
    for (const f of CharacterEngine.FINGER_HANDLES) if (joints.delete(f.bone)) out.push({ id: f.bone, label: f.label, kind: 'joint', animated: varies([f.bone]), bones: [f.bone] });
    for (const g of this.nodeGroups(joints)) out.push({ id: g.bone, label: g.label, kind: 'joint', animated: varies(g.bones), bones: g.bones });
    return out;
  }
  /** What the picked handles would carry, read off the open clip: at the playhead, or over its whole timeline. */
  carrySource(ids: string[], time: 'hold' | 'timeline'): CarrySource | null {
    if (!this.editClipKey) return null;
    const picks = this.carryables().filter((c) => ids.includes(c.id)); if (!picks.length) return null;
    const tick = this.snapTick(this.currentTick()), rows = this.carryRead(time === 'hold' ? [tick] : this.editFramesCached());
    const src: CarrySource = { clip: this.editClipName ?? '', key: this.editClipKey, tick, time, picks, joints: [], limbs: new Map(), props: [], left: null, pins: [] };
    const series = (fn: (r: (typeof rows)[number]) => CarrySample) => { const d = rows.map(fn); return d.every(isStill) ? null : d; };
    for (const c of picks) {
      if (c.kind === 'joint') for (const n of c.bones) {
        const d = series((r) => sample(r.u, r.pose.get(n)!.p.clone().sub(r.base.get(n)!.p), r.base.get(n)!.q.clone().invert().multiply(r.pose.get(n)!.q)));
        if (d) src.joints.push({ bone: n, kind: 'joint', d, from: src.clip });
      }
      if (c.kind === 'prop') {
        const d = series((r) => { const m = CharacterEngine.carryParts(r.props.get(c.id) ?? new THREE.Matrix4()); return sample(r.u, m.p, m.q); });
        if (d) src.props.push({ bone: c.id, kind: 'prop', d, from: src.clip });
      }
      if (c.kind === 'hand' || c.kind === 'limb') {
        const leg = c.id.includes('Foot'), elbow = (this.boneKeys.get(c.bones[1]) ?? []).some((k) => k.pole) || this.active.carry.some((o) => o.bone === c.id && o.d.some((s) => s[8]));
        const inFrame = (frame: CarryFrame) => rows.map((r) => {
          const w = r.was.get(c.id)!, n = r.now.get(c.id)!, turn = r.chest1.q.clone().multiply(r.chest0.q.clone().invert());
          const p = leg ? w.p.clone() : w.p.clone().sub(r.chest0.p).applyQuaternion(turn).add(r.chest1.p), q = leg ? w.q : turn.clone().multiply(w.q);
          const fq = frame === 'root' ? new THREE.Quaternion() : frame === 'gun' && r.gun0 ? turn.clone().multiply(r.gun0.q) : r.chest1.q;
          let swing = 0;
          if (elbow) {
            const axis = n.p.clone().sub(n.root).normalize(), flat = (v: THREE.Vector3) => v.addScaledVector(axis, -v.dot(axis));
            const b0 = flat(leg ? w.bend.clone() : w.bend.clone().applyQuaternion(turn)), b1 = flat(n.bend.clone());
            if (b0.lengthSq() > 1e-6 && b1.lengthSq() > 1e-6) swing = Math.atan2(new THREE.Vector3().crossVectors(b0, b1).dot(axis), b0.dot(b1));
          }
          return sample(r.u, n.p.clone().sub(p).applyQuaternion(fq.clone().invert()), q.clone().invert().multiply(n.q), swing);
        });
        src.limbs.set(c.id, leg ? { root: inFrame('root') } : { body: inFrame('body'), gun: inFrame('gun') });
      }
      if (c.kind === 'hand') {
        const rel = (g: { p: THREE.Vector3; q: THREE.Quaternion }, h: { p: THREE.Vector3; q: THREE.Quaternion }) => ({ p: h.p.clone().sub(g.p).applyQuaternion(g.q.clone().invert()), q: g.q.clone().invert().multiply(h.q) });
        const spot: CarrySample[] = [], shift: CarrySample[] = [];
        for (const r of rows) {
          if (!r.gun0 || !r.gun1) continue;
          const own = rel(r.gun0, r.was.get(c.id)!), at = rel(r.gun1, r.now.get(c.id)!);
          spot.push(sample(r.u, at.p, at.q)); shift.push(sample(r.u, at.p.clone().sub(own.p), own.q.clone().invert().multiply(at.q)));
        }
        if (spot.length) src.left = { spot, shift };
      }
    }
    for (const l of CharacterEngine.CARRY_LIMBS) {
      if (l.leg || picks.some((c) => c.id === l.chain[2]) || !src.joints.length) continue;
      const ks = l.chain.map((n) => this.boneKeys.get(n) ?? []);
      if (ks.some((k) => k.length) && ks.every((k) => k.every((x) => x.auto || x.pole))) src.pins.push(l.chain[2]);
    }
    return src;
  }
  /** Each frame's left hand against the gun on the clip's own pose, and how firmly it holds it there. */
  private leftHandOn(frames: number[], release: boolean): { seen: { t: number; pos: THREE.Vector3; rot: THREE.Quaternion }[]; w: number[]; touch: number[]; item: number } {
    const def = CharacterEngine.GRIP_DEFS[0], seen: { t: number; pos: THREE.Vector3; rot: THREE.Quaternion; item: number }[] = [];
    const ss = (a: number, b: number, x: number) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
    this.carryOff = true;
    try {
      this.atClipFrames(frames, (t) => {
        for (const [n, b] of this.bodyBones) { const s = this.boneBase.get(n); if (s) { b.quaternion.copy(s.quat); b.position.copy(s.pos); } }
        this.rigs.bodyRig()?.root.updateMatrixWorld(true);
        const hand = this.bodyBones.get('Bip01_R_Hand'), rel = this.propClipRel.get(def.prop), pb = this.bodyBones.get(def.prop);
        if (hand && rel && pb?.parent) { pb.parent.matrixWorld.clone().invert().multiply(hand.matrixWorld).multiply(rel).decompose(pb.position, pb.quaternion, new THREE.Vector3()); pb.updateMatrixWorld(true); }
        const v = this.gripRelOf(def); if (v) seen.push({ t, pos: v.pos, rot: v.rot, item: this.palmToItem(def) });
      });
    } finally { this.carryOff = false; }
    const mid = new THREE.Vector3(median(seen.map((x) => x.pos.x)), median(seen.map((x) => x.pos.y)), median(seen.map((x) => x.pos.z)));
    const near = (x: (typeof seen)[number]) => 1 - ss(0.09, 0.16, x.item), smooth = (v: number[]) => v.map((_, k) => (v[Math.max(0, k - 1)] + v[k] + v[Math.min(v.length - 1, k + 1)]) / 3);
    return { seen, w: smooth(seen.map((x) => (release ? Math.min(1 - ss(0.05, 0.12, x.pos.distanceTo(mid)), near(x)) : 1))), touch: smooth(seen.map((x) => (release ? near(x) : 1))), item: median(seen.map((x) => x.item)) };
  }
  private gripOverride(g: GripTrack | undefined): 'none' | 'shared' | 'own' { return !g ? 'none' : g.base || this.holdIsOurs(g) ? 'shared' : 'own'; }
  /** Carry the source's change onto other clips. Each is opened and measured, the change goes in under its own keys, and
   *  anything fixed there by hand stays on top. The source pose is brought along too, so its edit stops fading at the ends. */
  async carryTo(src: CarrySource, targets: Clip[], opts: CarryOptions, onProgress?: (done: number, total: number) => void): Promise<CarryRow[]> {
    const def = CharacterEngine.GRIP_DEFS[0], home = this.currentClip, homeKey = this.editClipKey;
    if (!home || !homeKey) return [];
    const back = this.currentTick(), wasEditing = this.editMode;
    this.syncCurrentToProject();
    const before = new Map<string, ProjEntry | null>(), rows: CarryRow[] = [];
    const list = targets.filter((c) => (c.rel || c.name) !== src.key);
    if (src.time === 'hold' && homeKey === src.key) list.push(home); // last, so every target is read against the source as it was
    const armOf = (id: string) => CharacterEngine.CARRY_LIMBS.find((l) => l.chain[2] === id)!;
    const useLeft = !!src.left && opts.left !== 'body', useGrip = useLeft && opts.left === 'spot';
    for (let i = 0; i < list.length; i++) {
      onProgress?.(i, list.length);
      const c = list[i], rel = c.rel || c.name, own = rel === src.key, row: CarryRow = { rel, name: c.name, off: 0 };
      rows.push(row);
      if (!isEditableClipFormat(c.format)) { row.skipped = "can't be edited"; continue; }
      const prev = this.cloneEntry(this.project.get(rel) ?? null);
      if (!own || this.editClipKey !== rel) await this.playClip(c);
      this.buildBoneMap();
      if (this.boneBase.size) this.restoreBase();
      this.rigs.setTime(this.rigs.time()); this.captureBoneBase();
      if (!this.bodyBones.has(CharacterEngine.CARRY_CHEST)) { row.skipped = 'no body to pose'; continue; }
      const frames = this.editFramesCached(); if (!frames.length) { row.skipped = 'no frames'; continue; }
      const us = frames.map((t) => this.carryU(t)), ease = envelope(us, opts.easeIn, opts.easeOut);
      const wrap = (o: CarryOp): CarryOp => ({ ...o, ...(ease ? { w: ease } : {}) });
      const next: CarryOp[] = [...src.joints.map(wrap), ...src.props.filter((o) => this.bodyBones.has(o.bone)).map(wrap), ...src.pins.map((b) => wrap({ bone: b, kind: 'limb' as const, pin: true as const, d: [sample(0, new THREE.Vector3(), new THREE.Quaternion())], from: src.clip }))];
      for (const [id, d] of src.limbs) {
        if (id === def.hand && useLeft) continue;
        const frame: CarryFrame = armOf(id).leg ? 'root' : id === 'Bip01_R_Hand' ? opts.right : 'body', s = d[frame];
        if (s && !s.every(isStill)) next.push(wrap({ bone: id, kind: 'limb', frame, d: s, from: src.clip }));
      }
      const gunMoves = next.some((o) => o.bone === 'Bip01_R_Hand' && !o.pin || o.bone === 'Bip01_Prop1');
      const look = useLeft || gunMoves ? this.leftHandOn(frames, opts.release) : null;
      let wrote = next.length > 0;
      if (look && useLeft) {
        const g = this.grips.get(def.hand), kind = this.gripOverride(g);
        if (own && g) { if (useGrip) g.base = this.cloneGripKeys(g.keys); wrote = true; }
        else if (kind === 'own') row.kept = true;
        else if (opts.release && look.item > 0.12) row.skipped = "left hand isn't on the gun";
        else {
          const fresh: GripKey[] = thinHold(look.seen.map((x, j) => {
            const s = changeAt({ d: src.left!.spot }, us[j]);
            return { tick: x.t, w: look.w[j] * (ease ? ease[j][1] : 1), pos: s.p, rot: s.q };
          }));
          if (fresh.every((k) => k.w < 0.01)) row.skipped = "left hand never holds the gun";
          else if (!useGrip) {
            if (g) this.grips.delete(def.hand); // a shared grip from an earlier copy: the nudge takes its place
            const w = envelope(us, opts.easeIn, opts.easeOut, look.w);
            next.push({ bone: def.hand, kind: 'limb', frame: 'grip', d: src.left!.shift, ...(w ? { w } : {}), from: src.clip });
            if (look.w.some((v) => v < 0.5)) row.released = true;
            wrote = true;
          } else {
            const stacked = g?.base ? restack(fresh, g.base, g.keys) : { keys: fresh, fixed: false };
            if (stacked.fixed) row.fixed = true;
            if (fresh.some((k) => k.w < 0.5)) row.released = true;
            this.grips.set(def.hand, { follow: { x: true, y: true, z: true, rot: true }, keys: stacked.keys, base: this.cloneGripKeys(fresh), hold: CharacterEngine.gripStamp(fresh) });
            wrote = true;
          }
        }
      } else if (look && gunMoves && !next.some((o) => o.bone === def.hand) && !this.active.carry.some((o) => o.bone === def.hand && !o.ride)) {
        const w = envelope(us, opts.easeIn, opts.easeOut, look.touch);
        next.push({ bone: def.hand, kind: 'limb', ride: true, d: [sample(0, new THREE.Vector3(), new THREE.Quaternion())], ...(w ? { w } : {}), from: src.clip });
      }
      if (!wrote) { this.rebindFrom(prev, rel); continue; }
      if (row.skipped) { row.leftFree = true; delete row.skipped; } // everything but the left hand went on
      before.set(rel, prev);
      const stale = this.active.carry.filter((o) => o.ride && gunMoves ? o.bone !== def.hand : !(o.bone === def.hand && useLeft && o.kind === 'limb' && !o.ride));
      const fixes = own ? [] : this.limbFixes();
      this.active.carry = mergeCarry(stale, next);
      if (fixes.length) this.reseatLimbs(fixes);
      if (own) {
        for (const n of [...next.flatMap((o) => (o.kind === 'limb' ? armOf(o.bone).chain : [o.bone])), ...(useGrip && this.grips.has(def.hand) ? def.chain : [])]) { this.boneKeys.delete(n); this.liveEdits.delete(n); }
      } else if (this.boneKeys.size) row.fixed = row.fixed || next.some((o) => (o.kind === 'limb' ? armOf(o.bone).chain : [o.bone]).some((n) => this.boneKeys.has(n)));
      row.off = this.carryError(frames, useGrip && this.grips.has(def.hand));
    }
    onProgress?.(list.length, list.length);
    await this.playClip(home);
    if (wasEditing) this.enterEditMode();
    this.seekTick(back);
    if (before.size) this.lastBulk = { label: `copied to ${before.size} animation${before.size === 1 ? '' : 's'}`, before };
    this.onBoneEdit?.();
    return rows;
  }
  /** When each clip's stored edits last changed, so a picture of it can tell it is out of date. */
  clipStamps(rels: string[]): Record<string, number> {
    this.syncCurrentToProject();
    return Object.fromEntries(rels.map((r) => [r, this.project.get(r)?.editedAt ?? 0]));
  }
  /** A small picture of each clip half way through, edits and held items included, seen from the live camera. */
  async poseSheet(targets: Clip[], h: number, bg: string, onProgress?: (done: number, total: number) => void): Promise<Record<string, { url: string; stamp: number }>> {
    const home = this.currentClip, out: Record<string, { url: string; stamp: number }> = {};
    if (!home) return out;
    const back = this.currentTick(), wasEditing = this.editMode, w = Math.max(1, Math.round(h * this.vw / Math.max(1, this.vh)));
    this.syncCurrentToProject();
    try {
      for (let i = 0; i < targets.length; i++) {
        onProgress?.(i, targets.length);
        const c = targets[i], rel = c.rel || c.name;
        await this.playClip(c);
        if (this.canEditClip()) this.enterEditMode();
        const [lo, hi] = this.clipTickRange();
        this.seekTick(lo + (hi - lo) / 2);
        const restore = this.beginExport(w, h);
        try {
          this.renderFrame();
          const cap = document.createElement('canvas'); cap.width = w; cap.height = h;
          const g = cap.getContext('2d')!;
          g.fillStyle = bg; g.fillRect(0, 0, w, h); g.drawImage(this.webglCanvas, 0, 0, w, h);
          out[rel] = { url: cap.toDataURL('image/jpeg', 0.8), stamp: this.project.get(rel)?.editedAt ?? 0 };
        } finally { restore(); }
      }
    } finally {
      onProgress?.(targets.length, targets.length);
      await this.playClip(home);
      if (wasEditing) this.enterEditMode();
      this.seekTick(back);
    }
    return out;
  }
  /** Each keyed limb's offset from the clip under it, so it can be put back after that clip pose changes. */
  private limbFixes(): LimbTrack[] {
    this.limbCache.delete(this.active);
    this.refreshLimbTargets();
    return [...(this.limbCache.get(this.active)?.targets.values() ?? [])];
  }
  private reseatLimbs(tracks: LimbTrack[]) {
    const back = this.samplingState(), wasPlaying = this.playing, T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
    this.playing = false; this.limbSampling = true;
    const writes: { n: string; tick: number; rot: THREE.Quaternion; pos: THREE.Vector3 }[] = [];
    try {
      for (const tr of tracks) tr.ticks.forEach((t, i) => {
        this.poseAtTick(t);
        const o = this.skelParentOf(tr.chain[2]), om = o ? o.matrixWorld : new THREE.Matrix4();
        new THREE.Matrix4().copy(om).invert().multiply(this.baseWorldOf(tr.chain[2])).decompose(T, Q, S);
        new THREE.Matrix4().multiplyMatrices(om, new THREE.Matrix4().compose(T.clone().add(tr.d[i]), tr.q[i].clone().multiply(Q), S)).decompose(T, Q, S);
        const [up, mid, end] = tr.chain.map((n) => this.bodyBones.get(n)!), R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
        this.solveIk(tr.chain, T.clone(), this.computePoleDir(tr.chain, R, E, M), R.distanceTo(M), M.distanceTo(E));
        if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(Q)); end.updateMatrixWorld(true); }
        for (const n of tr.chain) { const b = this.bodyBones.get(n)!, base = this.boneBase.get(n); if (base) writes.push({ n, tick: t, rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos) }); }
      });
      for (const w of writes) { const k = this.boneKeys.get(w.n)?.find((x) => x.tick === w.tick); this.setKey(w.n, w.tick, w.rot, w.pos, true, k?.auto ?? false, k?.pole ? k.knee ?? 0 : undefined); }
    } finally { this.limbSampling = false; this.playing = wasPlaying; back(); }
  }
  /** Furthest any carried hand or foot ends up from where it was meant to go, in metres, over the clip. */
  private carryError(frames: number[], grip: boolean): number {
    const def = CharacterEngine.GRIP_DEFS[0], step = Math.max(1, Math.floor(frames.length / 12)), back = this.samplingState(), wasPlaying = this.playing;
    let worst = 0;
    this.playing = false; this.carryMiss = new Map();
    try {
      for (let i = 0; i < frames.length; i += step) {
        this.poseAtTick(frames[i]);
        const s = grip ? this.sampleGrip(this.grips.get(def.hand)!, frames[i]) : null, t = s && s.w > 0.999 ? this.gripWorld(def, s.pos, s.rot) : null;
        if (t) worst = Math.max(worst, this.bodyBones.get(def.hand)!.getWorldPosition(new THREE.Vector3()).distanceTo(t.T));
      }
      for (const [bone, v] of this.carryMiss) if (!(grip && bone === def.hand)) worst = Math.max(worst, v);
    } finally { this.carryMiss = null; this.playing = wasPlaying; back(); }
    return worst;
  }
  private rebindFrom(e: ProjEntry | null, rel: string) { if (e) this.project.set(rel, e); else this.project.delete(rel); if (this.editClipKey === rel) this.rebindCurrentFromProject(); }
  /** Changes carried onto the open clip, as one row per handle. */
  carriedHere(): { bone: string; label: string; from: string }[] {
    const label = (b: string) => CharacterEngine.CARRY_LIMBS.find((l) => l.chain[2] === b)?.label ?? this.handleList().find((h) => h.bone === b)?.label ?? b.replace(/^Bip01_?/, '');
    const out = this.active.carry.filter((o) => !o.pin && !o.ride).map((o) => ({ bone: o.bone, label: label(o.bone), from: o.from }));
    if (this.grips.get('Bip01_L_Hand')?.base && !out.some((o) => o.bone === 'Bip01_L_Hand')) out.push({ bone: 'Bip01_L_Hand', label: 'L hand', from: '' });
    return out;
  }
  /** Which clips are edited and which only carry a shared change, for the pose list. */
  poseMarks(): Map<string, { edited: boolean; carried: boolean }> {
    this.syncCurrentToProject();
    return new Map([...this.project].map(([rel, e]) => {
      const g = e.grips?.get('Bip01_L_Hand'), shared = !!g?.base && !restack(g.keys, g.base, g.keys).fixed;
      const edited = [...e.keys.values()].some((ks) => ks.length > 0) || (e.grips?.size ?? 0) > (shared ? 1 : 0) || e.lengthScale !== 1 || e.clipEnd != null || e.freezeAt != null || !!e.boneFreeze?.size;
      return [rel.toLowerCase(), { edited, carried: !!e.carry?.length || !!g?.base }];
    }));
  }
  /** Which clips carry a shared change, for the apply dialog. */
  carriedRels(): Set<string> {
    this.syncCurrentToProject();
    return new Set([...this.project].filter(([, e]) => !!e.carry?.length || !!e.grips?.get('Bip01_L_Hand')?.base).map(([rel]) => rel));
  }
  /** Take a carried change off the open clip. Keys made on top stay. One undo step. */
  dropCarried(bone: string) {
    const ops = cloneCarry(this.active.carry), grips = this.cloneGrips(this.grips);
    const land = (o: CarryOp[], g: Map<string, GripTrack>) => { this.active.carry = cloneCarry(o); this.grips = this.cloneGrips(g); this.refreshCarry(); this.onBoneEdit?.(); };
    const left = this.grips.get(bone)?.base && bone === 'Bip01_L_Hand';
    const gone = bone === 'Bip01_R_Hand' || bone === 'Bip01_Prop1';
    const nextOps = ops.filter((o) => o.bone !== bone && !(gone && o.ride)), nextGrips = this.cloneGrips(grips);
    if (left) nextGrips.delete(bone);
    land(nextOps.every((o) => o.pin) ? [] : nextOps, nextGrips);
    const after = cloneCarry(this.active.carry);
    this.pushAnim(() => land(ops, grips), () => land(after, nextGrips));
  }
  private refreshCarry() {
    if (this.boneBase.size) this.restoreBase();
    this.rigs.setTime(this.rigs.time());
    if (!this.editMode && !this.previewActive()) return;
    if (!this.bodyBones.size) this.buildBoneMap();
    this.captureBoneBase(); this.applyBoneOverrides();
  }
  /** Where the hands, feet and head are on the open clip's first or last frame, in the survivor's own space. */
  private edgeSpots(end: boolean): Map<string, THREE.Vector3> {
    const [lo, hi] = this.clipTickRange(), back = this.samplingState(), wasPlaying = this.playing, out = new Map<string, THREE.Vector3>();
    this.playing = false;
    this.poseAtTick(end ? hi : lo);
    const inv = this.active.root.matrixWorld.clone().invert();
    for (const n of ['Bip01_L_Hand', 'Bip01_R_Hand', 'Bip01_L_Foot', 'Bip01_R_Foot', 'Bip01_Head']) { const b = this.bodyBones.get(n); if (b) out.set(n, b.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv)); }
    this.playing = wasPlaying; back();
    if (this.editMode || this.previewActive()) this.applyBoneOverrides();
    return out;
  }
  private async openForReading(c: Clip) {
    await this.playClip(c);
    this.playing = false;
    if (!this.bodyBones.size) this.buildBoneMap();
    if (this.boneBase.size) this.restoreBase();
    this.rigs.setTime(this.rigs.time()); this.captureBoneBase();
  }
  /** How far the hands, feet and head jump from any of these clips' last frame to any other's first, in metres. */
  async seamGaps(list: Clip[]): Promise<(from: string, to: string) => number> {
    const home = this.currentClip, wasEditing = this.editMode, at = this.currentTick(), edges = new Map<string, { a: Map<string, THREE.Vector3>; b: Map<string, THREE.Vector3> }>();
    for (const c of list) { await this.openForReading(c); edges.set(c.rel || c.name, { a: this.edgeSpots(false), b: this.edgeSpots(true) }); }
    if (home) { await this.playClip(home); if (wasEditing) this.enterEditMode(); this.seekTick(at); }
    return (from, to) => { const x = edges.get(from)?.b, y = edges.get(to)?.a; return x && y ? Math.max(0, ...[...x].map(([n, v]) => (y.has(n) ? v.distanceTo(y.get(n)!) : 0))) : 0; };
  }
  /** Make clips start where another one ends, blending back to their own motion. One bulk undo. */
  async joinClips(pairs: { from: Clip; to: Clip }[], blend: number, onProgress?: (done: number, total: number) => void): Promise<{ name: string; gap: number; after: number }[]> {
    const home = this.currentClip; if (!home || !pairs.length) return [];
    this.syncCurrentToProject();
    const before = new Map<string, ProjEntry | null>(), out: { name: string; gap: number; after: number }[] = [], wasEditing = this.editMode, at = this.currentTick();
    const gapOf = (a: Map<string, THREE.Vector3>, b: Map<string, THREE.Vector3>) => Math.max(0, ...[...a].map(([n, v]) => (b.has(n) ? v.distanceTo(b.get(n)!) : 0)));
    for (const [i, { from, to }] of pairs.entries()) {
      onProgress?.(i, pairs.length);
      await this.openForReading(from);
      const pose = this.captureEndPose(), ends = this.edgeSpots(true);
      await this.openForReading(to);
      const rel = to.rel || to.name, gap = gapOf(ends, this.edgeSpots(false));
      if (!pose) continue;
      if (!before.has(rel)) before.set(rel, this.cloneEntry(this.project.get(rel) ?? null));
      this.matchStartPose(pose, blend);
      out.push({ name: to.name, gap, after: gapOf(ends, this.edgeSpots(false)) });
    }
    onProgress?.(pairs.length, pairs.length);
    await this.playClip(home);
    if (wasEditing) this.enterEditMode();
    this.seekTick(at);
    if (before.size) this.lastBulk = { label: `fixed ${before.size} jump${before.size === 1 ? '' : 's'}`, before };
    this.onBoneEdit?.();
    return out;
  }
  /** Which hand a pose node belongs to for gripping (a hand or its elbow), or null. */
  gripHandFor(bone: string | null): string | null { return bone ? CharacterEngine.GRIP_DEFS.find((d) => d.chain.includes(bone))?.hand ?? null : null; }
  gripState(hand: string): { label: string; item: string | null; otherLabel: string; blocked: string | null; has: boolean; w: number; holding: boolean; onKey: boolean; keys: number; short: number; follow: GripFollow } | null {
    const def = this.gripDef(hand); if (!def || !this.bodyBones.has(def.prop)) return null;
    const g = this.grips.get(def.hand), tick = this.snapTick(this.currentTick()), s = g ? this.sampleGrip(g, tick) : null;
    const otherGrip = this.grips.get(def.other);
    const blocked = otherGrip?.keys.some((k) => k.w > 1e-4) ? `The ${def.other.includes('_R_') ? 'right' : 'left'} hand already grips this hand's item` : null;
    const item = this.gripItem(def)?.item.name ?? null;
    let short = 0; // the arm at full stretch still misses the spot by this much
    if (g && s && s.w >= 0.999 && g.follow.x && g.follow.y && g.follow.z && this.bodyBones.has(def.hand)) {
      this.rigs.bodyRig()?.root.updateMatrixWorld(true);
      const t = this.gripWorld(def, s.pos, s.rot); if (t) short = this.bodyBones.get(def.hand)!.getWorldPosition(new THREE.Vector3()).distanceTo(t.T);
    }
    return { label: def.label, item, otherLabel: def.other.includes('_R_') ? 'right hand' : 'left hand', blocked, has: !!g, w: s?.w ?? 0, holding: (s?.w ?? 0) >= 0.5, onKey: !!g?.keys.some((k) => k.tick === tick), keys: g?.keys.length ?? 0, short, follow: g ? { ...g.follow } : { x: true, y: true, z: true, rot: true } };
  }
  /** Grip from the playhead on. The first grip holds for the whole clip; later ones ease in over the blend frames.
   *  here: seat the grip where the hand is now, instead of on the last held spot. */
  gripOn(hand: string, here = false): boolean {
    const def = this.gripDef(hand), st = this.gripState(hand); if (!def || !st || st.blocked || st.holding) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const cur = this.gripRelOf(def); if (!cur) return false;
    const before = this.cloneGrips(this.grips), tick = this.snapTick(this.currentTick());
    let g = this.grips.get(def.hand);
    if (!g) { g = { follow: { x: true, y: true, z: true, rot: true }, keys: [] }; this.grips.set(def.hand, g); this.putGripKey(g, tick, 1, cur.pos, cur.rot); }
    else {
      const prev = [...g.keys].reverse().find((k) => k.w >= 0.5 && k.tick <= tick) ?? g.keys.find((k) => k.w >= 0.5);
      const spot = here || !prev ? cur : prev;
      const lead = this.snapTick(tick - this.gripBlend * this.frameStepTicks());
      if (lead < tick && !g.keys.some((k) => k.tick > lead && k.tick < tick)) this.putGripKey(g, lead, 0, spot.pos, spot.rot);
      this.putGripKey(g, tick, 1, spot.pos, spot.rot);
    }
    this.afterGripEdit(before);
    return true;
  }
  /** Let go at the playhead, easing out over the blend frames before it. The arm is keyed where the grip left it,
   *  so after the release it carries on from there instead of falling back to where it was before the grip. */
  gripOff(hand: string): boolean {
    const def = this.gripDef(hand), g = def && this.grips.get(def.hand); if (!def || !g) return false;
    const tick = this.snapTick(this.currentTick()), s = this.sampleGrip(g, tick); if (!s || s.w < 0.5) return false;
    const before = this.cloneGrips(this.grips);
    const chain = def.chain.filter((n) => this.bodyBones.has(n) && this.boneBase.has(n)), beforeKeys = this.snapshotEdits(chain);
    const hold = this.gripHold(g, tick), leadKey = hold.length ? g.keys[g.keys.indexOf(hold[0]) - 1] : undefined;
    const lead = leadKey && leadKey.w < 0.5 ? leadKey.tick : null;
    const id = () => ({ rot: new THREE.Quaternion(), pos: new THREE.Vector3() });
    const reach = lead == null ? [] : chain.filter((n) => !(this.boneKeys.get(n) ?? []).some((k) => k.tick >= lead && k.tick <= tick)).map((n) => ({ n, d: this.sampleBoneDelta(n, lead) ?? id() }));
    if (this.editMode) this.applyBoneOverrides(); // the arm exactly as the grip holds it on this frame
    const held = chain.map((n) => { const bone = this.bodyBones.get(n)!, base = this.boneBase.get(n)!; return { n, rot: base.quat.clone().invert().multiply(bone.quaternion), pos: bone.position.clone().sub(base.pos) }; });
    const lag = this.snapTick(tick - this.gripBlend * this.frameStepTicks());
    if (lag < tick && !g.keys.some((k) => k.tick > lag && k.tick < tick)) { const h = this.sampleGrip(g, lag)!; this.putGripKey(g, lag, Math.max(0.5, h.w), s.pos, s.rot); }
    this.putGripKey(g, tick, 0, s.pos, s.rot);
    for (const r of reach) this.setKey(r.n, lead!, r.d.rot, r.d.pos, true); // the reach for the item stays as it was
    for (const h of held) { this.liveEdits.delete(h.n); this.setKey(h.n, tick, h.rot, h.pos, true); }
    const after = this.cloneGrips(this.grips), afterKeys = this.snapshotEdits(chain);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushAnim(() => { this.grips = this.cloneGrips(before); this.restoreEdits(beforeKeys); }, () => { this.grips = this.cloneGrips(after); this.restoreEdits(afterKeys); });
    return true;
  }
  removeGrip(hand: string) {
    const def = this.gripDef(hand); if (!def || !this.grips.has(def.hand)) return;
    const before = this.cloneGrips(this.grips);
    this.grips.delete(def.hand);
    this.afterGripEdit(before);
  }
  setGripFollow(hand: string, f: Partial<GripFollow>) {
    const def = this.gripDef(hand), g = def && this.grips.get(def.hand); if (!g) return;
    const before = this.cloneGrips(this.grips);
    Object.assign(g.follow, f);
    this.afterGripEdit(before);
  }
  /** Nudge the held spot along the item: slide (m, along its long axis), orbit (rad, around the axis),
   *  offset (m, toward/away from the axis) or roll (rad, the hand turning in place about the axis). */
  adjustGrip(hand: string, op: 'slide' | 'orbit' | 'offset' | 'roll', v: number): boolean {
    const def = this.gripDef(hand); if (!def) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const ax = this.gripAxisWorld(def), hb = this.bodyBones.get(def.hand); if (!ax || !hb) return false;
    const H = hb.getWorldPosition(new THREE.Vector3()), m = new THREE.Matrix4();
    const about = (pivot: THREE.Vector3, q: THREE.Quaternion) => new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    if (op === 'slide') m.makeTranslation(ax.a.x * v, ax.a.y * v, ax.a.z * v);
    else if (op === 'orbit') m.copy(about(ax.c, new THREE.Quaternion().setFromAxisAngle(ax.a, v)));
    else if (op === 'roll') m.copy(about(H, new THREE.Quaternion().setFromAxisAngle(ax.a, v)));
    else { const r = this.axisRadial(ax, H).multiplyScalar(v); m.makeTranslation(r.x, r.y, r.z); }
    return this.editGripWorld(def.hand, m);
  }
  /** The nearest point on the held item's surface to `p` (world), with that face's normal turned toward `p`. */
  private closestOnItem(def: { prop: string }, p: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
    const h = this.gripItem(def); if (!h) return null;
    h.holder.updateWorldMatrix(true, true);
    const tri = new THREE.Triangle(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), q = new THREE.Vector3();
    let best: { point: THREE.Vector3; normal: THREE.Vector3 } | null = null, bestD = Infinity;
    h.holder.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute, idx = m.geometry.index; if (!pos) return;
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i + 2 < n; i += 3) {
        const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
        tri.set(a.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld), b.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld), c.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld));
        tri.closestPointToPoint(p, q);
        const d = q.distanceToSquared(p);
        if (d < bestD) { bestD = d; const nm = tri.getNormal(new THREE.Vector3()); if (nm.dot(p.clone().sub(q)) < 0) nm.negate(); best = { point: q.clone(), normal: nm }; }
      }
    });
    return best;
  }
  /** Rest the palm on the item's nearest surface. */
  snapGrip(hand: string): boolean {
    const def = this.gripDef(hand); if (!def) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const P = this.palmWorld(def.hand), hit = this.closestOnItem(def, P); if (!hit) return false;
    const want = hit.point.clone().addScaledVector(hit.normal, CharacterEngine.GRIP_SKIN).sub(P);
    return this.editGripWorld(def.hand, new THREE.Matrix4().makeTranslation(want.x, want.y, want.z));
  }
  /** Seat the held spot where the hand is right now (after a drag or rotate moved it). */
  private regripFromHand(hand: string): boolean {
    const def = this.gripDef(hand), g = def && this.grips.get(def.hand); if (!def || !g) return false;
    const now = this.gripRelOf(def), s = this.sampleGrip(g, this.snapTick(this.currentTick())), pb = this.bodyBones.get(def.prop); if (!now || !s || !pb) return false;
    const one = new THREE.Vector3(1, 1, 1), P = pb.matrixWorld;
    const delta = P.clone().multiply(new THREE.Matrix4().compose(now.pos, now.rot, one)).multiply(new THREE.Matrix4().compose(s.pos, s.rot, one).invert()).multiply(P.clone().invert());
    return this.editGripWorld(def.hand, delta);
  }
  /** Is this hand node holding on at the playhead (so a drag slides the grip instead of keying the arm)? */
  private gripHolding(hand: string): boolean {
    const def = this.gripDef(hand), g = def && def.hand === hand ? this.grips.get(hand) : undefined;
    return !!g && (this.sampleGrip(g, this.snapTick(this.currentTick()))?.w ?? 0) >= 0.5;
  }
  private gripDragMove(e: { clientX: number; clientY: number }) {
    const d = this.drag!, def = this.gripDef(d.grip!)!, end = this.bodyBones.get(def.hand)!;
    let q = end.getWorldQuaternion(new THREE.Quaternion()); // carries any scroll-rotate made mid-drag
    const H = end.getWorldPosition(new THREE.Vector3());
    let target: THREE.Vector3 | null = null;
    const hit = d.axisLock ? null : this.gripSurfaceAt(def, e);
    if (hit) { // ride the surface: orbit the hand around the item's axis so the palm keeps facing it
      const ax = this.gripAxisWorld(def)!, P = this.palmWorld(def.hand);
      const r0 = this.axisRadial(ax, P), r1 = this.axisRadial(ax, hit.point);
      const spin = new THREE.Quaternion().setFromAxisAngle(ax.a, Math.atan2(new THREE.Vector3().crossVectors(r0, r1).dot(ax.a), r0.dot(r1)));
      q = spin.clone().multiply(q);
      const palmOff = P.sub(H).applyQuaternion(spin);
      target = hit.point.clone().addScaledVector(r1, CharacterEngine.GRIP_SKIN).sub(palmOff);
    } else {
      const C = this.cursorOnPlane(e, d.planePt!); if (!C) return;
      target = C.add(d.offset!);
      if (d.axisLock && d.planePt) { const t = d.axisLock.dot(target.clone().sub(d.planePt)); target.copy(d.planePt).addScaledVector(d.axisLock, t); }
    }
    const [up, mid] = def.chain.map((n) => this.bodyBones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3());
    this.solveIk(def.chain, target, this.computePoleDir(def.chain, R, H, M), d.l1, d.l2);
    if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)); end.updateMatrixWorld(true); }
    this.posePropFollow(); this.syncEditRigsToBody(); this.updateBoneHighlight();
    if (d.twisted) this.emitTwist(end);
  }
  private commitGripDrag() {
    const d = this.drag!;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const hand = d.grip!;
    this.drag = null; // applyGrips skips the hand being dragged
    if (!this.regripFromHand(hand)) this.applyBoneOverrides();
    this.dragBefore = null;
  }

  // --- contacts: a hand or foot pinned to a bone of the pair partner, keyed on and off like a grip ---
  private static readonly CONTACT_DEFS: { hand: string; lane: string; end: string; chain: string[]; label: string }[] = [
    { hand: 'Contact_L_Hand', lane: 'Contact_L_Hand', end: 'Bip01_L_Hand', chain: CharacterEngine.L_ARM, label: 'L hand contact' },
    { hand: 'Contact_R_Hand', lane: 'Contact_R_Hand', end: 'Bip01_R_Hand', chain: CharacterEngine.R_ARM, label: 'R hand contact' },
    { hand: 'Contact_L_Foot', lane: 'Contact_L_Foot', end: 'Bip01_L_Foot', chain: CharacterEngine.L_LEG, label: 'L foot contact' },
    { hand: 'Contact_R_Foot', lane: 'Contact_R_Foot', end: 'Bip01_R_Foot', chain: CharacterEngine.R_LEG, label: 'R foot contact' },
  ];
  private static readonly ALL_FOLLOW: GripFollow = { x: true, y: true, z: true, rot: true };
  private static readonly CONTACT_SKIP = /^Bip01$|Prop\d|Dummy|Translation_Data|BackPack|^Body|Dress|Skirt|Finger|Nub/i; // helper bones and fingers never anchor a contact
  private contactDef(name: string) { return CharacterEngine.CONTACT_DEFS.find((d) => d.hand === name || d.end === name || d.lane === name) ?? null; }
  /** Which contact a pose node belongs to (a hand, elbow, foot or knee), or null. */
  contactFor(bone: string | null): string | null { return bone ? CharacterEngine.CONTACT_DEFS.find((d) => d.chain.includes(bone))?.hand ?? null : null; }
  private hasContacts(a: Actor): boolean {
    for (const d of CharacterEngine.CONTACT_DEFS) { const g = a.grips.get(d.hand); if (g?.target && g.keys.some((k) => k.w > 1e-4)) return true; }
    return false;
  }
  private contactChains(): string[][] {
    if (!this.pairPartnerOf(this.active)) return [];
    return CharacterEngine.CONTACT_DEFS.filter((d) => { const g = this.grips.get(d.hand); return !!g?.target && g.keys.some((k) => k.w > 1e-4) && d.chain.every((n) => this.bodyBones.has(n)); }).map((d) => d.chain);
  }
  /** Both skeletons' world matrices current, so a contact reads where the partner's bone is drawn now. */
  private contactReady(b: Actor): boolean {
    if (!b.rigs.bodyRig()) return false;
    if (!b.bodyBones.size) this.withActor(b, () => this.buildBoneMap());
    b.root.updateMatrixWorld(true);
    this.active.root.updateMatrixWorld(true);
    return true;
  }
  private contactWorld(b: Actor, target: string, pos: THREE.Vector3, rot: THREE.Quaternion): { T: THREE.Vector3; Q: THREE.Quaternion } | null {
    const tb = b.bodyBones.get(target); if (!tb) return null;
    const T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
    tb.matrixWorld.clone().multiply(new THREE.Matrix4().compose(pos, rot, new THREE.Vector3(1, 1, 1))).decompose(T, Q, S);
    return { T, Q };
  }
  /** The limb end's current transform in the partner bone's frame. */
  private contactRelOf(def: { end: string }, b: Actor, target: string): { pos: THREE.Vector3; rot: THREE.Quaternion } | null {
    const tb = b.bodyBones.get(target), eb = this.bodyBones.get(def.end); if (!tb || !eb) return null;
    const pos = new THREE.Vector3(), rot = new THREE.Quaternion(), s = new THREE.Vector3();
    tb.matrixWorld.clone().invert().multiply(eb.matrixWorld).decompose(pos, rot, s);
    return { pos, rot };
  }
  private applyContacts(tick: number): boolean {
    if (this.limbSampling || !this.grips.size) return false;
    const b = this.pairPartnerOf(this.active); if (!b) return false;
    const user = this.gripsHeldByUser();
    let any = false, ready = false;
    for (const def of CharacterEngine.CONTACT_DEFS) {
      const g = this.grips.get(def.hand); if (!g?.target || user.has(def.end) || !def.chain.every((n) => this.bodyBones.has(n))) continue;
      const s = this.sampleGrip(g, tick); if (!s || s.w < 1e-4) continue;
      if (!ready) { if (!this.contactReady(b)) return false; ready = true; }
      const t = this.contactWorld(b, g.target, s.pos, s.rot); if (!t) continue;
      this.solveGripArm(def, CharacterEngine.ALL_FOLLOW, t.T, t.Q, Math.min(1, s.w));
      any = true;
    }
    return any;
  }
  private contactEndPoint(def: { end: string }): THREE.Vector3 {
    return def.end.endsWith('_Hand') ? this.palmWorld(def.end) : this.bodyBones.get(def.end)!.getWorldPosition(new THREE.Vector3());
  }
  /** Partner bones a contact can hold, nearest segment first from where the limb is now. */
  private contactCandidates(def: { end: string }, b: Actor): { bone: string; d: number }[] {
    if (!this.bodyBones.has(def.end) || !this.contactReady(b)) return [];
    const P = this.contactEndPoint(def), seg = new THREE.Line3(), q = new THREE.Vector3(), out: { bone: string; d: number }[] = [];
    for (const [name, bone] of b.bodyBones) {
      if (CharacterEngine.CONTACT_SKIP.test(name) || !(bone as THREE.Bone).isBone) continue;
      const a = bone.getWorldPosition(new THREE.Vector3());
      const child = bone.children.find((c) => (c as THREE.Bone).isBone && !CharacterEngine.CONTACT_SKIP.test(c.name));
      seg.set(a, child ? child.getWorldPosition(new THREE.Vector3()) : a.clone());
      seg.closestPointToPoint(P, true, q);
      out.push({ bone: name, d: q.distanceTo(P) });
    }
    return out.sort((x, y) => x.d - y.d);
  }
  private static boneLabel(name: string): string { return name.replace(/^Bip01_?/, '').replace(/_/g, ' ') || 'root'; }
  private contactHolding(name: string): boolean {
    const def = this.contactDef(name), g = def && this.grips.get(def.hand);
    return !!g?.target && (this.sampleGrip(g, this.snapTick(this.currentTick()))?.w ?? 0) >= 0.5;
  }
  contactState(name: string): { label: string; partner: string | null; target: string | null; targetLabel: string | null; options: { bone: string; label: string; cm: number }[]; has: boolean; w: number; holding: boolean; onKey: boolean; keys: number; short: number } | null {
    const def = this.contactDef(name); if (!def || !this.bodyBones.has(def.end)) return null;
    const b = this.pairPartnerOf(this.active);
    const g = this.grips.get(def.hand), tick = this.snapTick(this.currentTick()), s = g ? this.sampleGrip(g, tick) : null;
    const options = b ? this.contactCandidates(def, b).slice(0, 12).map((o) => ({ bone: o.bone, label: CharacterEngine.boneLabel(o.bone), cm: Math.round(o.d * 100) })) : [];
    let short = 0; // the limb at full stretch still misses the contact by this much
    if (b && g?.target && s && s.w >= 0.999 && this.contactReady(b)) {
      const t = this.contactWorld(b, g.target, s.pos, s.rot);
      if (t) short = this.bodyBones.get(def.end)!.getWorldPosition(new THREE.Vector3()).distanceTo(t.T);
    }
    return { label: def.label, partner: b?.name ?? null, target: g?.target ?? null, targetLabel: g?.target ? CharacterEngine.boneLabel(g.target) : null, options, has: !!g, w: s?.w ?? 0, holding: (s?.w ?? 0) >= 0.5, onKey: !!g?.keys.some((k) => k.tick === tick), keys: g?.keys.length ?? 0, short };
  }
  /** Pin the limb to a partner bone from the playhead on, where it is now, easing in over the blend frames.
   *  A limb holds one partner bone per clip: pinning to another bone moves the whole contact over to it. */
  contactOn(name: string, target?: string): boolean {
    const def = this.contactDef(name), b = this.pairPartnerOf(this.active); if (!def || !b || this.contactHolding(def.hand)) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const g0 = this.grips.get(def.hand), tgt = target ?? g0?.target ?? this.contactCandidates(def, b)[0]?.bone; if (!tgt) return false;
    const cur = this.contactRelOf(def, b, tgt); if (!cur) return false;
    const before = this.cloneGrips(this.grips), tick = this.snapTick(this.currentTick()), [lo] = this.clipTickRange();
    let g = g0;
    if (!g) { g = { follow: { ...CharacterEngine.ALL_FOLLOW }, keys: [], target: tgt }; this.grips.set(def.hand, g); }
    else if (g.target !== tgt) { g.target = tgt; for (const k of g.keys) { k.pos.copy(cur.pos); k.rot.copy(cur.rot); } }
    const lead = this.snapTick(tick - this.gripBlend * this.frameStepTicks());
    if (lead > lo && lead < tick && !g.keys.some((k) => k.tick > lead && k.tick < tick)) this.putGripKey(g, lead, 0, cur.pos, cur.rot);
    this.putGripKey(g, tick, 1, cur.pos, cur.rot);
    this.afterGripEdit(before);
    return true;
  }
  /** Let go at the playhead, easing out over the blend frames before it; the limb is keyed where the contact left it. */
  contactOff(name: string): boolean {
    const def = this.contactDef(name), g = def && this.grips.get(def.hand); if (!def || !g) return false;
    const tick = this.snapTick(this.currentTick()), s = this.sampleGrip(g, tick); if (!s || s.w < 0.5) return false;
    const before = this.cloneGrips(this.grips);
    const chain = def.chain.filter((n) => this.bodyBones.has(n) && this.boneBase.has(n)), beforeKeys = this.snapshotEdits(chain);
    const hold = this.gripHold(g, tick), leadKey = hold.length ? g.keys[g.keys.indexOf(hold[0]) - 1] : undefined;
    const lead = leadKey && leadKey.w < 0.5 ? leadKey.tick : null;
    const id = () => ({ rot: new THREE.Quaternion(), pos: new THREE.Vector3() });
    const reach = lead == null ? [] : chain.filter((n) => !(this.boneKeys.get(n) ?? []).some((k) => k.tick >= lead && k.tick <= tick)).map((n) => ({ n, d: this.sampleBoneDelta(n, lead) ?? id() }));
    if (this.editMode) this.applyBoneOverrides();
    const held = chain.map((n) => { const bone = this.bodyBones.get(n)!, base = this.boneBase.get(n)!; return { n, rot: base.quat.clone().invert().multiply(bone.quaternion), pos: bone.position.clone().sub(base.pos) }; });
    const lag = this.snapTick(tick - this.gripBlend * this.frameStepTicks());
    if (lag < tick && !g.keys.some((k) => k.tick > lag && k.tick < tick)) { const h = this.sampleGrip(g, lag)!; this.putGripKey(g, lag, Math.max(0.5, h.w), s.pos, s.rot); }
    this.putGripKey(g, tick, 0, s.pos, s.rot);
    for (const r of reach) this.setKey(r.n, lead!, r.d.rot, r.d.pos, true);
    for (const h of held) { this.liveEdits.delete(h.n); this.setKey(h.n, tick, h.rot, h.pos, true); }
    const after = this.cloneGrips(this.grips), afterKeys = this.snapshotEdits(chain);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushAnim(() => { this.grips = this.cloneGrips(before); this.restoreEdits(beforeKeys); }, () => { this.grips = this.cloneGrips(after); this.restoreEdits(afterKeys); });
    return true;
  }
  /** Move the contact to another partner bone, keeping the limb where it is now on every key. */
  setContactTarget(name: string, bone: string): boolean {
    const def = this.contactDef(name), g = def && this.grips.get(def.hand), b = this.pairPartnerOf(this.active);
    if (!def || !g || !b || g.target === bone || !this.contactReady(b)) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const cur = this.contactRelOf(def, b, bone); if (!cur) return false;
    const before = this.cloneGrips(this.grips);
    g.target = bone;
    for (const k of g.keys) { k.pos.copy(cur.pos); k.rot.copy(cur.rot); }
    this.afterGripEdit(before);
    return true;
  }
  pairPartnerName(): string | null { return this.pairPartnerOf(this.active)?.name ?? null; }
  /** The partner's keyframes on the scene ruler, so the active survivor's timing can be lined up against them. */
  pairPartnerLane(): { id: string; label: string; frames: number[]; start: number; len: number } | null {
    const b = this.pairPartnerOf(this.active); if (!b || !b.rigs.clip) return null;
    const s = this.playSpan(b), [lo, hi] = this.withActor(b, () => this.clipTickRange());
    const ticks = new Set<number>();
    for (const ks of b.boneKeys.values()) for (const k of ks) if (!k.auto) ticks.add(k.tick);
    for (const g of b.grips.values()) for (const k of g.keys) ticks.add(k.tick);
    const toF = (t: number) => (s.start + ((t - lo) / Math.max(1e-6, hi - lo)) * s.len) * this.fps;
    return { id: b.id, label: b.name, frames: [...ticks].sort((x, y) => x - y).map(toF), start: s.start * this.fps, len: s.len * this.fps };
  }

  removeContact(name: string) {
    const def = this.contactDef(name); if (!def || !this.grips.has(def.hand)) return;
    const before = this.cloneGrips(this.grips);
    this.grips.delete(def.hand);
    this.afterGripEdit(before);
  }
  /** Re-seat the held spot where the limb is right now: every key of the hold, or the playhead's when gripHere is on. */
  private reseatContact(def: { hand: string; end: string }): boolean {
    const g = this.grips.get(def.hand), b = this.pairPartnerOf(this.active); if (!g?.target || !b || !this.contactReady(b)) return false;
    const cur = this.contactRelOf(def, b, g.target), tick = this.snapTick(this.currentTick()), s = this.sampleGrip(g, tick); if (!cur || !s || s.w < 0.5) return false;
    const before = this.cloneGrips(this.grips);
    if (this.gripHere) this.putGripKey(g, tick, g.keys.find((k) => k.tick === tick)?.w ?? Math.max(0.5, s.w), cur.pos, cur.rot);
    else for (const k of this.gripHold(g, tick)) { k.pos.copy(cur.pos); k.rot.copy(cur.rot); }
    this.afterGripEdit(before);
    return true;
  }
  /** Contacts whose limb the drag just placed: they take the new spot instead of pulling the limb back. */
  private draggedContacts(d: { chain?: string[]; secs?: { chain?: string[] }[] }): { hand: string; end: string }[] {
    const ends = new Set([d.chain?.[2], ...(d.secs ?? []).map((s) => s.chain?.[2])].filter((n): n is string => !!n));
    return CharacterEngine.CONTACT_DEFS.filter((c) => ends.has(c.end) && this.contactHolding(c.hand));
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
  selectAllHandles() { const g = this.boneOverlay; if (g) this.selectBones([...new Set(g.children.map((m) => m.userData.bone as string).filter(Boolean))]); }
  pointerOverCanvas(): boolean { return this.overCanvas; }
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
  private gripGuide: THREE.Line | null = null; // the held item's long axis, drawn while a gripping hand is selected
  private setupOverlay(on: boolean) {
    if (!on) {
      this.dropPartnerOverlay();
      if (this.gripGuide) { this.scene.remove(this.gripGuide); this.gripGuide.geometry.dispose(); (this.gripGuide.material as THREE.Material).dispose(); this.gripGuide = null; }
      if (this.boneOverlay) { this.scene.remove(this.boneOverlay); this.boneOverlay.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); this.boneOverlay = null; }
      return;
    }
    if (!this.gripGuide) {
      const gl = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: toneHex('teal'), dashSize: 0.02, gapSize: 0.012, depthTest: false, transparent: true, opacity: 0.85 }));
      gl.renderOrder = 999; gl.frustumCulled = false; gl.visible = false;
      this.scene.add(gl); this.gripGuide = gl;
    }
    if (!this.partnerOverlay) this.buildPartnerOverlay();
    if (this.boneOverlay) return;
    const g = new THREE.Group();
    const geo = new THREE.SphereGeometry(0.019, 14, 12);
    for (const h of this.activeHandles()) {
      if (!this.bodyBones.has(h.bone)) continue;
      const flat = h.bone === 'Translation_Data';
      const base = flat ? ROOT_MOTION_COLOR() : this.nodeStyle.colors[h.role] ?? 0x5b8cff; // per-role colour (settings): elbow/knee pink, hips purple, torso teal, prop orange, hands/feet blue by default
      const m = new THREE.Mesh(flat ? rootMotionGeometry() : geo, new THREE.MeshBasicMaterial({ color: base, depthTest: false, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
      m.renderOrder = 1000; m.frustumCulled = false; m.userData = { bone: h.bone, role: h.role, chain: h.chain, base, flat, baseScale: /Finger/.test(h.bone) ? 0.4 : h.role === 'pole' ? 0.66 : 1 }; // finger/thumb nodes much smaller than the rest
      g.add(m);
    }
    this.scene.add(g); this.boneOverlay = g;
    this.updateBoneHighlight();
  }
  private updateBoneHighlight() {
    const g = this.boneOverlay; if (!g) return;
    const wp = new THREE.Vector3(), sel = new Set(this.selectedBones), primary = this.selectedBones[this.selectedBones.length - 1];
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.rigs.bodyRig()?.root.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion());
    for (const m of g.children as THREE.Mesh[]) {
      const name = m.userData.bone as string, bone = this.bodyBones.get(name); if (!bone) continue;
      if (m.userData.role === 'aim') wp.copy(this.aimHandlePos(bone)); else bone.getWorldPosition(wp); // aim nodes sit on the body at the spine segment midpoints
      (m.userData.raw ??= new THREE.Vector3()).copy(wp);
      this.toShaped(name, m.position.copy(wp));
      if (m.userData.flat) m.quaternion.setFromAxisAngle(UP_AXIS, Math.atan2(fwd.x, fwd.z)); // lies on the floor, arrow along the way the survivor faces
      const isPrimary = name === primary, isSel = sel.has(name), isHover = name === this.hoverBone, bs = m.userData.baseScale as number, mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(isSel ? 0xffcc33 : isHover ? 0x66d9ff : this.grips.has(name) && this.gripHolding(name) ? toneHex('teal') : this.contactHolding(name) ? toneHex('warn') : (m.userData.base as number)); // transient select/hover highlight, else the node's role colour; a hand holding the other hand's item reads teal, a contact orange
      mat.opacity = isSel || isHover ? this.nodeStyle.selectedOpacity : this.nodeStyle.opacity; // rest vs select/hover opacity (both configurable)
      m.scale.setScalar(bs * this.charScale * this.nodeStyle.scale * (isPrimary ? 1.5 : isSel ? 1.3 : isHover ? 1.3 : 1)); // every selected node glows; the primary (drag anchor) is the biggest
    }
    this.updatePartnerOverlay();
    const gl = this.gripGuide; if (!gl) return;
    const hand = this.gripHandFor(primary ?? null), def = hand ? this.gripDef(hand) : null, ax = def && this.grips.has(def.hand) ? this.gripAxisWorld(def) : null;
    gl.visible = !!ax;
    if (ax) {
      const h = ax.len * 0.5 + 0.03, pos = gl.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, ax.c.x - ax.a.x * h, ax.c.y - ax.a.y * h, ax.c.z - ax.a.z * h); pos.setXYZ(1, ax.c.x + ax.a.x * h, ax.c.y + ax.a.y * h, ax.c.z + ax.a.z * h);
      pos.needsUpdate = true; gl.computeLineDistances();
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
    const pn = e && !n ? this.partnerHandleFromHit(e)?.bone ?? null : null;
    if (n !== this.hoverBone || pn !== this.partnerHover) { this.hoverBone = n; this.partnerHover = pn; this.updateBoneHighlight(); this.renderer.domElement.style.cursor = this.editMode && n ? 'grab' : this.editMode && pn ? 'pointer' : ''; }
  }
  // --- the pair partner's nodes: faint, and a press on one switches pose editing to the partner and grabs that node ---
  private dropPartnerOverlay() {
    const g = this.partnerOverlay; if (!g) return;
    this.scene.remove(g);
    g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    this.partnerOverlay = null; this.partnerOverlayOf = null; this.partnerHover = null;
  }
  private buildPartnerOverlay() {
    this.dropPartnerOverlay();
    const b = this.editMode ? this.pairPartnerOf(this.active) : null; if (!b || !b.editText || b.animal || !b.visible) return;
    const hs = this.withActor(b, () => { if (!this.bodyBones.size) this.buildBoneMap(); return this.activeHandles().filter((h) => h.bone !== 'Translation_Data' && this.bodyBones.has(h.bone)); });
    const g = new THREE.Group(), geo = new THREE.SphereGeometry(0.019, 10, 8);
    for (const h of hs) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: toneHex('muted'), depthTest: false, transparent: true, opacity: 0.38 }));
      m.renderOrder = 999; m.frustumCulled = false;
      m.userData = { bone: h.bone, role: h.role, chain: h.chain, baseScale: /Finger/.test(h.bone) ? 0.3 : h.role === 'pole' ? 0.5 : 0.75 };
      g.add(m);
    }
    this.scene.add(g); this.partnerOverlay = g; this.partnerOverlayOf = b;
    this.updatePartnerOverlay();
  }
  private updatePartnerOverlay() {
    const g = this.partnerOverlay, b = this.partnerOverlayOf; if (!g || !b) return;
    const wp = new THREE.Vector3();
    this.withActor(b, () => {
      for (const m of g.children as THREE.Mesh[]) {
        const name = m.userData.bone as string, bone = this.bodyBones.get(name); if (!bone) continue;
        if (m.userData.role === 'aim') wp.copy(this.aimHandlePos(bone)); else bone.getWorldPosition(wp);
        m.position.copy(wp);
        const hover = name === this.partnerHover, mat = m.material as THREE.MeshBasicMaterial;
        mat.color.setHex(hover ? 0x66d9ff : toneHex('muted')); mat.opacity = hover ? 0.85 : 0.38;
        m.scale.setScalar((m.userData.baseScale as number) * this.charScale * this.nodeStyle.scale * (hover ? 1.3 : 1));
      }
    });
  }
  private partnerHandleFromHit(e: { clientX: number; clientY: number }): { bone: string } | null {
    const g = this.partnerOverlay; if (!g) return null;
    this.setRayClient(e.clientX, e.clientY);
    const hit = this.raycaster.intersectObjects(g.children, false)[0];
    return hit ? { bone: hit.object.userData.bone as string } : null;
  }
  /** Switch pose editing to the partner and start dragging the node that was pressed, in one press. */
  private grabPartnerHandle(bone: string, e: { clientX: number; clientY: number; shiftKey: boolean }): boolean {
    const b = this.partnerOverlayOf; if (!b) return false;
    this.applySelection([{ kind: 'actor', actor: b }]);
    if (this.active !== b || !this.editMode) return true; // a load holds the switch: selecting is all this press does
    this.selectBone(bone);
    const h = this.activeHandles().find((x) => x.bone === bone);
    if (h && this.bodyBones.has(bone)) { this.startDrag(h, e); this.renderer.domElement.style.cursor = 'grabbing'; }
    return true;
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
  private autoPoseOn = false;
  private autoModel: AutoPoseModel | null = null;
  private autoLoad: Promise<void> | null = null;
  private autoMissing = false;
  /** Debug: AutoPose stages to leave out (net, balance, pelvis, spine, clavicles, head, drop, or a limb's end bone). */
  autoSkip = new Set<string>();
  /** Reaching down: how much of the predicted hip drop the hips keep up, the furthest the torso folds, and how much of a short reach folds instead of squatting. */
  autoTune = { lift: 0.55, maxPitch: 1.85, fold: 0.75 };
  autoPoseState(): { on: boolean; ready: boolean; missing: boolean } { return { on: this.autoPoseOn, ready: !!this.autoModel, missing: this.autoMissing }; }
  /** While on, dragging a hand or foot poses the rest of the body to follow, from nets trained on PZ clips. */
  async setAutoPose(on: boolean) {
    this.autoPoseOn = on && !this.autoMissing;
    if (!this.autoPoseOn || this.autoModel) return;
    this.autoLoad ??= import('../autopose/weights').then(async (m) => {
      if (!m.autoPoseAvailable()) { this.autoMissing = true; return; }
      const model = await m.loadAutoPose();
      if (model.masked) this.autoModel = model; else this.autoMissing = true;
    }).catch(() => { this.autoMissing = true; });
    await this.autoLoad;
    if (this.autoMissing) this.autoPoseOn = false;
  }
  private static readonly AUTO_SPINE: [string, string][] = [['Bip01_Spine', 'Bip01_Spine1'], ['Bip01_Spine1', 'Bip01_Neck'], ['Bip01_Neck', 'Bip01_Head'], ['Bip01_L_Clavicle', 'Bip01_L_UpperArm'], ['Bip01_R_Clavicle', 'Bip01_R_UpperArm']];
  private static readonly AUTO_LIMBS = [CharacterEngine.L_ARM, CharacterEngine.R_ARM, CharacterEngine.L_LEG, CharacterEngine.R_LEG];
  private startAutoDrag(d: NonNullable<CharacterEngine['drag']>, end: string) {
    const model = this.autoModel!, start: Record<string, P3> = {}, v = new THREE.Vector3();
    for (const n of model.joints) { const b = this.bodyBones.get(n); if (b) { b.getWorldPosition(v); start[n] = [v.x, v.y, v.z]; } }
    for (const s of ['L', 'R']) { // PZ bodies have no toe bone: the dataset's toe sits on the sole, out along the foot's -Z
      const f = this.bodyBones.get(`Bip01_${s}_Foot`); if (!f) continue;
      const unit = canonOf(start)?.unit ?? 1, p = new THREE.Vector3(0.072 * unit, 0, -0.11 * unit).applyQuaternion(f.getWorldQuaternion(new THREE.Quaternion())).add(f.getWorldPosition(new THREE.Vector3()));
      start[`${s}_Toe`] = [p.x, p.y, p.z];
    }
    const canon = canonOf(start), pel = this.bodyBones.get('Bip01_Pelvis'), bip = this.bodyBones.get('Bip01');
    if (!canon || !pel || !bip) return;
    const pins = new Set([end]);
    for (const [foot, toe] of [['Bip01_L_Foot', 'L_Toe'], ['Bip01_R_Foot', 'R_Toe']]) if (foot !== end) { pins.add(foot); pins.add(toe); }
    const given = Object.fromEntries([...pins].filter((n) => start[n]).map((n) => [n, start[n]]));
    const limbs = CharacterEngine.AUTO_LIMBS.filter((c) => c.every((n) => this.bodyBones.has(n)));
    const lens = new Map<string, [number, number]>(), endQ = new Map<string, THREE.Quaternion>(), twist0 = new Map<string, number>();
    const lt = start.Bip01_L_Thigh, rt = start.Bip01_R_Thigh, fwd = lt && rt ? new THREE.Vector3(0, 1, 0).cross(new THREE.Vector3(rt[0] - lt[0], 0, rt[2] - lt[2]).normalize()) : this.characterForward();
    for (const c of limbs) {
      const [R, M, E] = c.map((n) => this.bodyBones.get(n)!.getWorldPosition(new THREE.Vector3()));
      lens.set(c[2], [R.distanceTo(M), M.distanceTo(E)]);
      endQ.set(c[2], this.bodyBones.get(c[2])!.getWorldQuaternion(new THREE.Quaternion()));
      const axis = E.clone().sub(R).normalize(), bend = M.sub(R), t = this.twistOf(c[2], axis, bend, fwd);
      if (t !== null && bend.clone().addScaledVector(axis, -bend.dot(axis)).length() > 0.08 * R.distanceTo(E)) twist0.set(c[2], t); // a near-straight limb's bend direction is noise, not a pose to keep
    }
    d.affected = [...new Set([...d.affected, 'Bip01', 'Bip01_Pelvis', 'Bip01_Head', ...CharacterEngine.AUTO_SPINE.map(([b]) => b).filter((b) => this.bodyBones.has(b)), ...limbs.flat()])];
    const rest = new Map(d.affected.filter((n) => this.bodyBones.has(n)).map((n) => { const b = this.bodyBones.get(n)!; return [n, { p: b.position.clone(), q: b.quaternion.clone() }] as const; }));
    d.auto = { start, canon, end, lens, endQ, pins, rest, base: predictMasked(model, canon, given, start), bip0: bip.getWorldPosition(new THREE.Vector3()), pel0: pel.getWorldQuaternion(new THREE.Quaternion()), pole0: this.poleTargets.get(end)?.clone() ?? null, axis0: d.ikAxis0?.clone() ?? null, head0: this.bodyBones.get('Bip01_Head')?.getWorldQuaternion(new THREE.Quaternion()) ?? null, fwd, twist0, rootQ0: this.limbRootParent(end)?.getWorldQuaternion(new THREE.Quaternion()) ?? null };
    d.auto.fix0 = this.autoBalanceFix(d.auto, new THREE.Vector3(...start[end]));
  }
  private limbRootParent(end: string): THREE.Object3D | null {
    const c = CharacterEngine.AUTO_LIMBS.find((x) => x[2] === end);
    return (c && this.bodyBones.get(c[0])?.parent) ?? null;
  }
  /** A hand pulled well behind the body steps its own foot back, out past arm's length the other foot lunges forward, and
   *  far out to the side its own foot steps out, so the body keeps a base under it instead of folding over planted feet. */
  private handStep(a: AutoDrag, target: THREE.Vector3): Map<string, THREE.Vector3> | null {
    if (!a.end.endsWith('_Hand')) return null;
    const s = a.end.includes('_L_') ? 'L' : 'R', o = s === 'L' ? 'R' : 'L', sh = a.start[`Bip01_${s}_UpperArm`], arm = a.lens.get(a.end), leg = a.lens.get(`Bip01_${s}_Foot`);
    if (!sh || !arm || !leg) return null;
    const out = new THREE.Vector3(0, 1, 0).cross(a.fwd).multiplyScalar(s === 'R' ? -1 : 1), d = target.clone().sub(new THREE.Vector3(...sh)), reach = arm[0] + arm[1], stride = leg[0] + leg[1];
    const hip = a.start[`Bip01_${s}_Thigh`], low = hip ? Math.min(1, Math.max(0, (hip[1] - target.y) / stride)) : 0; // reaching down, the hips fold forward and carry the shoulder out, so no lunge
    const back = Math.max(0, -d.dot(a.fwd) - 0.3 * reach), ahead = Math.max(0, d.dot(a.fwd) - (0.9 + 0.8 * low) * reach), wide = Math.max(0, d.dot(out) - 0.9 * reach);
    const steps = new Map<string, THREE.Vector3>();
    const own = a.fwd.clone().multiplyScalar(-Math.min(0.45 * stride, 0.8 * back)).addScaledVector(out, Math.min(0.35 * stride, 0.8 * wide));
    if (own.lengthSq() > 1e-10) steps.set(s, own);
    if (ahead > 0) steps.set(o, a.fwd.clone().multiplyScalar(Math.min(0.45 * stride, 0.8 * ahead)));
    return steps.size ? steps : null;
  }
  /** How far a knee or elbow turns about its limb from where it naturally points, in the order of [inward, outward]. */
  private static readonly TWIST: Record<string, [number, number]> = { Bip01_R_Foot: [-0.52, 0.7], Bip01_L_Foot: [-0.7, 0.52], Bip01_R_Hand: [-1.3, 1.3], Bip01_L_Hand: [-1.3, 1.3] };
  /** A knee points forward and an elbow back, carried along as the limb swings away from hanging straight down. */
  private twistNeutral(end: string, axis: THREE.Vector3, fwd: THREE.Vector3): THREE.Vector3 | null {
    if (end.endsWith('_Hand') && axis.y > 0.5) return null; // an arm raised overhead has no clear neutral to measure against
    const n = fwd.clone().multiplyScalar(end.endsWith('_Foot') ? 1 : -1).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), axis));
    n.addScaledVector(axis, -n.dot(axis));
    return n.lengthSq() < 1e-8 ? null : n.normalize();
  }
  private twistOf(end: string, axis: THREE.Vector3, bend: THREE.Vector3, fwd: THREE.Vector3): number | null {
    const n = this.twistNeutral(end, axis, fwd), p = bend.clone().addScaledVector(axis, -bend.dot(axis));
    if (!n || p.lengthSq() < 1e-8) return null;
    p.normalize();
    return Math.atan2(n.clone().cross(p).dot(axis), n.dot(p));
  }
  /** Keeps a bend inside the joint's range; a pose already past it (posed without AutoPose) may stay there but not go further. */
  private limitTwist(a: AutoDrag, end: string, axis: THREE.Vector3, pole: THREE.Vector3): THREE.Vector3 {
    const lim = CharacterEngine.TWIST[end], n = this.twistNeutral(end, axis, a.fwd), t = this.twistOf(end, axis, pole, a.fwd);
    if (!lim || !n || t === null) return pole;
    const t0 = a.twist0.get(end) ?? 0, c = Math.min(Math.max(lim[1], t0), Math.max(Math.min(lim[0], t0), t));
    return c === t ? pole : n.applyAxisAngle(axis, c);
  }
  /** The dragged foot stays where a hip can carry it: well forward and up, less behind, some way out and little across. */
  private hipCone(a: AutoDrag, target: THREE.Vector3): THREE.Vector3 {
    if (!a.end.endsWith('_Foot')) return target;
    const s = a.end.includes('_L_') ? 'L' : 'R', hip = a.start[`Bip01_${s}_Thigh`], foot = a.start[a.end]; if (!hip || !foot) return target;
    const H = new THREE.Vector3(...hip), out = new THREE.Vector3(0, 1, 0).cross(a.fwd).multiplyScalar(s === 'R' ? -1 : 1);
    const angles = (p: THREE.Vector3) => { const d = p.clone().sub(H), len = d.length(); return { len, side: Math.asin(Math.max(-1, Math.min(1, d.dot(out) / Math.max(len, 1e-6)))), raise: Math.atan2(d.dot(a.fwd), -d.y) }; };
    const now = angles(target), was = angles(new THREE.Vector3(...foot));
    const side = Math.min(Math.max(0.96, was.side), Math.max(Math.min(-0.44, was.side), now.side)), raise = Math.min(Math.max(2.36, was.raise), Math.max(Math.min(-1.22, was.raise), now.raise));
    if (side === now.side && raise === now.raise) return target;
    const flat = now.len * Math.cos(side);
    return H.addScaledVector(out, now.len * Math.sin(side)).addScaledVector(a.fwd, flat * Math.sin(raise)).add(new THREE.Vector3(0, -flat * Math.cos(raise), 0));
  }
  /** The net fills in every joint the drag leaves free (the dragged end and the planted feet are given). Only the change
   *  from its guess at the grab is applied, so nothing jumps; the rig then follows exactly. The hips are then moved until
   *  the centre of mass sits over the planted feet and the dragged hand can reach, re-solving each time from the grab pose. */
  /** A raised foot swings forward on the leg's arc around the hip, so lifting it from any view reads as a kick or knee raise.
   *  Forward the drag already gives is kept, and a foot pulled back is left alone. */
  /** A foot grabbed already in the air carries no weight, and was put there on purpose. */
  private footAirborne(a: AutoDrag): boolean {
    const s0 = a.start[a.end], other = a.start[a.end.includes('_L_') ? 'Bip01_R_Foot' : 'Bip01_L_Foot'];
    return a.end.endsWith('_Foot') && !!s0 && !!other && s0[1] - other[1] > 0.04 * a.canon.unit;
  }
  private footArc(a: AutoDrag, target: THREE.Vector3): THREE.Vector3 {
    if (!a.end.endsWith('_Foot')) return target;
    const s = a.end.includes('_L_') ? 'L' : 'R', hip = a.start[`Bip01_${s}_Thigh`], foot = a.start[a.end], lt = a.start.Bip01_L_Thigh, rt = a.start.Bip01_R_Thigh;
    if (!hip || !foot || !lt || !rt) return target;
    const H = new THREE.Vector3(...hip), F0 = new THREE.Vector3(...foot);
    const right = new THREE.Vector3(rt[0] - lt[0], 0, rt[2] - lt[2]).normalize(), fwd = new THREE.Vector3(0, 1, 0).cross(right).normalize();
    const df = target.clone().sub(F0).dot(fwd), lift = target.y - F0.y, len = a.lens.get(a.end);
    if (!len || lift <= 0 || df < -Math.max(0.05 * a.canon.unit, 0.5 * lift)) return target; // only a clear pull backwards is a back kick; a tilted camera plane adds a little either way
    // The arc is the whole leg's, measured from the hip: an already bent leg must not shrink it to a curl under the body.
    const r = (len[0] + len[1]) * 0.95, below = H.y - target.y;
    const circle = Math.sqrt(Math.max(0, r * r - below * below)), reach = below > 0 ? circle : Math.max(circle, 0.45 * r), ahead = target.clone().sub(H).dot(fwd);
    const gap = reach - ahead, t = Math.min(1, lift / (this.footAirborne(a) ? Math.max(0.15 * a.canon.unit, gap) : 0.15 * a.canon.unit)); // ease the swing in; a foot posed in the air swings no faster than it is lifted
    return gap > 0 ? target.clone().addScaledVector(fwd, gap * t) : target;
  }
  private solveAutoPose(a: AutoDrag, dragged: THREE.Vector3) {
    const model = this.autoModel; if (!model) return;
    const arc = this.footArc(a, dragged), target = this.autoSkip.has('limits') ? arc : this.hipCone(a, arc);
    const given: Record<string, P3> = {};
    for (const n of a.pins) if (a.start[n]) given[n] = a.start[n];
    given[a.end] = [target.x, target.y, target.z];
    // Measured: on a foot drag the net folds the arms in, rolls the hips and buckles the standing knee, so the body only balances.
    const net = !a.end.endsWith('_Foot') && !this.autoSkip.has('net');
    const pred = net ? predictMasked(model, a.canon, given, a.start) : a.base;
    for (const [S, step] of (this.autoSkip.has('step') ? null : this.handStep(a, target)) ?? []) for (const n of [`Bip01_${S}_Foot`, `${S}_Toe`]) { const p = a.start[n]; if (p && given[n]) given[n] = [p[0] + step.x, p[1], p[2] + step.z]; } // after the net: it only ever saw planted feet stay put
    const v = (p: P3) => new THREE.Vector3(p[0], p[1], p[2]);
    const raw = (n: string): THREE.Vector3 | null => {
      if (given[n]) return v(given[n]);
      const s = a.start[n], b = a.base[n], p = [...this.autoSkip].some((k) => k.startsWith('net:') && n.includes(k.slice(4))) ? b : pred[n];
      return s && p && b ? new THREE.Vector3(s[0] + p[0] - b[0], s[1] + p[1] - b[1], s[2] + p[2] - b[2]) : null;
    };
    const react = net || this.autoSkip.has('react') ? null : this.kickReaction(a, target, given, raw);
    const p0 = a.start.Bip01_Pelvis, low = !!p0 && target.y < p0[1] && target.clone().sub(v(p0)).dot(a.fwd) > -0.05 * a.canon.unit; // reaching down in front or to the side, not behind
    const hinge = !react && net && low && !this.autoSkip.has('hinge') ? this.hingeBias(a, given, raw) : null, goal = react?.goal ?? hinge?.goal ?? raw;
    a.goals = Object.fromEntries(model.joints.map((n) => [n, goal(n)]).filter((x): x is [string, THREE.Vector3] => !!x[1]));
    const shift = new THREE.Vector3(0, -(react?.drop ?? 0), 0);
    a.ease = Math.min(1, target.distanceTo(v(a.start[a.end])) / (0.1 * a.canon.unit)); // what the grabbed pose already got wrong is fixed gradually, so the grab never jumps
    for (let pass = 0; pass < 8; pass++) {
      for (const [n, r] of a.rest) { const b = this.bodyBones.get(n)!; b.position.copy(r.p); b.quaternion.copy(r.q); }
      this.rigs.bodyRig()?.root.updateMatrixWorld(true);
      this.poseAutoOnce(a, given, goal, target, shift, !!react || !!hinge); // the net's guess for the free arm folds it into the body: it rides the chest unless a rule places it
      if (pass === 7 || this.autoSkip.has('balance')) break;
      const short = hinge ? this.handShort(a, target) : null, tip = !!short && !!hinge && short.y < 0 && hinge.bend.v < hinge.bend.max; // a hand short of a low target folds the hips further before the knees give
      if (tip) hinge.bend.v = Math.min(hinge.bend.max, hinge.bend.v + this.autoTune.fold * short.length() / hinge.bend.torso);
      const fix = this.autoBalanceFix(a, target, tip ? 1 - this.autoTune.fold : 1);
      if (a.fix0) fix.addScaledVector(a.fix0, -(1 - a.ease));
      if (fix.lengthSq() < 1e-10 && !tip) break;
      shift.add(fix);
    }
  }
  /** Reaching down, people fold at the hips before they squat: the pelvis tips forward and carries a nearly straight back with it,
   *  the chest adds only a little, the free arm hangs, and the hips keep most of the height the net would have dropped. */
  private hingeBias(a: AutoDrag, given: Record<string, P3>, raw: (n: string) => THREE.Vector3 | null): { goal: (n: string) => THREE.Vector3 | null; bend: { v: number; max: number; torso: number } } | null {
    const P = raw('Bip01_Pelvis'), N = raw('Bip01_Neck'), p0 = a.start.Bip01_Pelvis, n0 = a.start.Bip01_Neck, s10 = a.start.Bip01_Spine1;
    if (!P || !N || !p0 || !n0 || !s10) return null;
    const v = (p: P3) => new THREE.Vector3(p[0], p[1], p[2]);
    const lift = this.autoTune.lift * Math.max(0, p0[1] - P.y), torso = N.clone().sub(P), T = torso.length(), T0 = v(n0).sub(v(p0));
    if (T < 1e-4 || T0.lengthSq() < 1e-8) return null;
    const pitchOf = (d: THREE.Vector3) => Math.acos(Math.max(-1, Math.min(1, d.y / d.length())));
    const pitch = pitchOf(torso), want = Math.min(this.autoTune.maxPitch, Math.acos(Math.max(-1, Math.min(1, Math.cos(pitch) - lift / T)))), from = pitchOf(T0);
    const axis = new THREE.Vector3(0, 1, 0).cross(a.fwd).normalize(), bend = { v: 0, max: Math.max(0, this.autoTune.maxPitch - want), torso: T };
    const Pn = P.clone().add(new THREE.Vector3(0, lift, 0)), free = a.end.includes('_L_') ? 'R' : 'L';
    const lumbar = /^Bip01_Spine$/, chest = /Spine1|Neck|Head|Clavicle|UpperArm|Forearm|Hand/;
    const placed = (n: string) => { // the grab pose turned rigidly about the hips, with a slight extra curl above the lower back
      const s = a.start[n]; if (!s) return null;
      const d = Math.max(0, want + bend.v - from), qh = new THREE.Quaternion().setFromAxisAngle(axis, 0.85 * d), rel = v(s).sub(v(p0));
      if (lumbar.test(n)) return rel.applyQuaternion(qh).add(Pn);
      const s1 = v(s10).sub(v(p0)).applyQuaternion(qh).add(Pn);
      return v(s).sub(v(s10)).applyQuaternion(qh).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(axis, 0.15 * d)).add(s1);
    };
    const len = a.lens.get(`Bip01_${free}_Hand`);
    return {
      bend,
      goal: (n) => {
        if (given[n]) return raw(n);
        if (/Pelvis|Thigh/.test(n)) return raw(n)?.add(new THREE.Vector3(0, lift, 0)) ?? null;
        if (len && (n === `Bip01_${free}_Hand` || n === `Bip01_${free}_Forearm`)) { // the free arm hangs from its shoulder
          const sh = placed(`Bip01_${free}_UpperArm`); if (!sh) return raw(n);
          return n.endsWith('Hand') ? sh.addScaledVector(new THREE.Vector3(0, -1, 0), (len[0] + len[1]) * 0.94).addScaledVector(a.fwd, 0.05 * (len[0] + len[1]))
            : sh.addScaledVector(new THREE.Vector3(0, -1, 0), len[0] * 0.97).addScaledVector(a.fwd, -0.06 * len[0]);
        }
        return lumbar.test(n) || chest.test(n) ? placed(n) ?? raw(n) : raw(n);
      },
    };
  }
  /** How a body answers a raised leg: the torso leans against it (back for a front kick, forward for a back kick), the standing
   *  knee softens, and the arms swing out against the leg. Grows with how high and straight the leg is. */
  private kickReaction(a: AutoDrag, target: THREE.Vector3, given: Record<string, P3>, raw: (n: string) => THREE.Vector3 | null): { goal: (n: string) => THREE.Vector3 | null; drop: number } | null {
    if (!a.end.endsWith('_Foot')) return null;
    const s = a.end.includes('_L_') ? 'L' : 'R', o = s === 'L' ? 'R' : 'L', hip = a.start[`Bip01_${s}_Thigh`], lt = a.start.Bip01_L_Thigh, rt = a.start.Bip01_R_Thigh;
    const len = a.lens.get(a.end), stand = a.lens.get(`Bip01_${o}_Foot`), pel = raw('Bip01_Pelvis');
    if (!hip || !lt || !rt || !len || !stand || !pel) return null;
    const right = new THREE.Vector3(rt[0] - lt[0], 0, rt[2] - lt[2]).normalize(), fwd = new THREE.Vector3(0, 1, 0).cross(right).normalize();
    const amount = (foot: THREE.Vector3) => {
      const d = foot.clone().sub(new THREE.Vector3(...hip)), raise = Math.atan2(d.dot(fwd), -d.y);
      const r = Math.min(1.4, Math.max(0, (Math.abs(raise) - 0.45) / 1.12)), r1 = Math.min(1, r), front = raise > 0; // from about 25 degrees, full with the leg level
      return { lean: front ? 0.3 * r * (0.4 + 0.6 * Math.min(1, d.length() / (len[0] + len[1]))) : -0.75 * r, r1, contra: (front ? 0.45 : 0.25) * r1, same: (front ? -0.3 : 0.25) * r1 };
    };
    // Only the change since the grab: a foot grabbed already raised has its reaction in the pose, and stacking it again would compound.
    const now = amount(target), was = amount(new THREE.Vector3(...a.start[a.end])), r1 = now.r1 - was.r1, lean = now.lean - was.lean;
    if (Math.abs(r1) < 1e-4 && Math.abs(lean) < 1e-4) return null;
    const hips = new THREE.Quaternion().setFromAxisAngle(right, lean);
    const chest = new THREE.Quaternion().setFromAxisAngle(right, lean * 0.6);
    const turn = (n: string, p: THREE.Vector3) => /Pelvis|Spine$|Thigh/.test(n) ? p.sub(pel).applyQuaternion(hips).add(pel)
      : /Spine1|Neck|Head|Clavicle|UpperArm|Forearm|Hand/.test(n) ? p.sub(pel).applyQuaternion(chest).add(pel) : p;
    const arms = new Map<string, THREE.Vector3>();
    for (const A of ['L', 'R']) {
      const up = raw(`Bip01_${A}_UpperArm`), hand = raw(`Bip01_${A}_Hand`); if (!up || !hand) continue;
      const sh = turn('UpperArm', up), h = turn('Hand', hand).sub(sh), out = right.clone().multiplyScalar(A === 'R' ? 1 : -1), contra = A !== s;
      const swing = contra ? now.contra - was.contra : now.same - was.same, abduct = (contra ? 0.25 : 0.45) * r1 * (A === 'R' ? -1 : 1);
      h.applyAxisAngle(right, swing).applyAxisAngle(fwd, abduct).multiplyScalar(1 - 0.1 * r1);
      arms.set(`Bip01_${A}_Hand`, sh.clone().add(h));
      const el = raw(`Bip01_${A}_Forearm`);
      if (el) arms.set(`Bip01_${A}_Forearm`, turn('Forearm', el).add(out.multiplyScalar(0.6).addScaledVector(fwd, -0.8).multiplyScalar(0.1 * a.canon.unit * Math.max(0, r1))));
    }
    return {
      goal: (n) => { if (given[n]) return raw(n); const m = arms.get(n); if (m) return m.clone(); const p = raw(n); return p ? turn(n, p) : null; },
      drop: 0.03 * (stand[0] + stand[1]) * r1,
    };
  }
  /** How far the hips should still move: over the planted feet's support, and toward a hand that cannot reach its target. */
  private autoBalanceFix(a: AutoDrag, target: THREE.Vector3, reach = 1): THREE.Vector3 {
    const u = a.canon.unit, pose: Pose = {}, p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (const [n, b] of this.bodyBones) { b.matrixWorld.decompose(p, q, s); pose[n] = { p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w] }; }
    const segs = segmentsOf(pose, u, 1);
    let cx = 0, cz = 0;
    for (const sg of segs) { const c = segmentCom(sg); cx += c[0] * sg.mass; cz += c[2] * sg.mass; }
    const support: P2[] = [], lifted: P2[] = [];
    for (const [foot, id] of [['Bip01_L_Foot', 'lFoot'], ['Bip01_R_Foot', 'rFoot']] as const) {
      const sg = segs.find((x) => x.id === id); if (!sg) continue;
      (foot === a.end ? lifted : support).push([sg.a[0], sg.a[2]], [sg.b[0], sg.b[2]]);
    }
    // A dragged foot still carries weight until it leaves the floor, so the shift onto the other foot grows with the lift.
    let lift = 0;
    if (lifted.length) { const s0 = a.start[a.end]; lift = this.footAirborne(a) ? 1 : Math.min(1, Math.max(target.y - s0[1], 0.5 * Math.hypot(target.x - s0[0], target.z - s0[2])) / (0.08 * u)); }
    const both = supportFix([cx, cz], [...support, ...lifted], 0.02 * u), one = supportFix([cx, cz], support, 0.02 * u);
    const dx = lifted.length ? both[0] + (one[0] - both[0]) * lift : one[0], dz = lifted.length ? both[1] + (one[1] - both[1]) * lift : one[1];
    const fix = new THREE.Vector3(dx, 0, dz).multiplyScalar(1.4); // the planted legs stay put, so the hips must travel further than the whole-body centre
    const short = reach > 0 ? this.handShort(a, target)?.multiplyScalar(reach) ?? null : null;
    if (short) { short.y = Math.min(0, short.y); fix.add(short); } // straight legs cannot lift the hips, so an overhead reach just straightens the arm
    return fix;
  }
  /** How far past the dragged hand's reach its target still is, from where the shoulder is now. */
  private handShort(a: AutoDrag, target: THREE.Vector3): THREE.Vector3 | null {
    if (!a.end.includes('Hand')) return null;
    const arm = a.end.includes('_L_') ? CharacterEngine.L_ARM : CharacterEngine.R_ARM, len = a.lens.get(a.end); if (!len) return null;
    const d = target.clone().sub(this.bodyBones.get(arm[0])!.getWorldPosition(new THREE.Vector3())), over = d.length() - (len[0] + len[1]) * 0.98;
    return over > 0 ? d.normalize().multiplyScalar(over) : null;
  }
  private poseAutoOnce(a: AutoDrag, given: Record<string, P3>, rawGoal: (n: string) => THREE.Vector3 | null, target: THREE.Vector3, shift: THREE.Vector3, freeLimbs: boolean) {
    const v = (p: P3) => new THREE.Vector3(p[0], p[1], p[2]);
    const goal = (n: string) => (given[n] ? rawGoal(n) : rawGoal(n)?.add(shift) ?? null); // the free body travels with the hips, so nothing aims at where they used to be
    const bip = this.bodyBones.get('Bip01')!, pel = this.bodyBones.get('Bip01_Pelvis')!;
    const P0 = v(a.start.Bip01_Pelvis), P1 = goal('Bip01_Pelvis') ?? P0.clone().add(shift);
    if (bip.parent) { bip.parent.updateWorldMatrix(true, false); bip.position.copy(bip.parent.worldToLocal(a.bip0.clone().add(P1.clone().sub(P0)))); bip.updateMatrixWorld(true); }
    const frame = (side: THREE.Vector3, up: THREE.Vector3) => { const x = side.clone().normalize(), y = up.clone().addScaledVector(x, -up.dot(x)).normalize(); return new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)); };
    const sideOf = (f: (n: string) => THREE.Vector3 | null) => { const l = f('Bip01_L_Thigh'), r = f('Bip01_R_Thigh'), s = f('Bip01_Spine'), p = f('Bip01_Pelvis'); return l && r && s && p ? frame(r.sub(l), s.sub(p)) : null; };
    const F0 = sideOf((n) => (a.start[n] ? v(a.start[n]) : null)), F1 = sideOf(goal);
    if (F0 && F1 && pel.parent && !this.autoSkip.has('pelvis')) {
      const turn = new THREE.Quaternion().setFromRotationMatrix(F1.multiply(F0.transpose()));
      pel.quaternion.copy(pel.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(turn.multiply(a.pel0)));
      pel.updateMatrixWorld(true);
    }
    for (const [bone, child] of CharacterEngine.AUTO_SPINE) {
      if (this.autoSkip.has(bone.includes('Clavicle') ? 'clavicles' : 'spine')) continue;
      const b = this.bodyBones.get(bone), p = goal(child); if (!b || !p) continue;
      if (bone === 'Bip01_Spine') { // PZ hangs the thighs off Bip01_Spine: it may only bend forward or back, or the hip line would tilt with it
        const l = this.bodyBones.get('Bip01_L_Thigh')!.getWorldPosition(new THREE.Vector3()), side = this.bodyBones.get('Bip01_R_Thigh')!.getWorldPosition(new THREE.Vector3()).sub(l).normalize();
        p.addScaledVector(side, -p.clone().sub(b.getWorldPosition(new THREE.Vector3())).dot(side));
      }
      if (bone.includes('Clavicle')) { // only the reaching arm's shoulder moves, and only a shrug's worth: the net's guess sinks shoulders into the chest
        if (!a.end.endsWith('_Hand') || !a.end.includes(bone.includes('_L_') ? '_L_' : '_R_')) continue;
        const was = a.rest.get(bone)?.q; this.aimBoneChildAt(b, p);
        const ang = was ? was.angleTo(b.quaternion) : 0;
        if (was && ang > 0.35) { b.quaternion.copy(was.clone().slerp(b.quaternion, 0.35 / ang)); b.updateMatrixWorld(true); }
        continue;
      }
      this.aimBoneChildAt(b, p);
    }
    const head = this.bodyBones.get('Bip01_Head');
    if (head?.parent && a.head0 && !this.autoSkip.has('head')) { // eyes stay near level: the head mostly keeps its own facing instead of riding the neck
      const s1 = a.start.Bip01_Spine1, nk = a.start.Bip01_Neck, chest = this.bodyBones.get('Bip01_Spine1')!.getWorldPosition(new THREE.Vector3());
      const pitch = s1 && nk ? v(nk).sub(v(s1)).angleTo(this.bodyBones.get('Bip01_Neck')!.getWorldPosition(new THREE.Vector3()).sub(chest)) : 0;
      const want = head.getWorldQuaternion(new THREE.Quaternion()).slerp(a.head0, 0.7 * Math.max(0, 1 - pitch / 1.2)); // bent well over, the head drops with the chest instead of craning up
      head.quaternion.copy(head.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(want)); head.updateMatrixWorld(true);
    }
    // Measured after the spine is aimed: PZ hangs the thighs off Bip01_Spine, so bending it swings the hip sockets.
    let drop = new THREE.Vector3();
    for (const c of [CharacterEngine.L_LEG, CharacterEngine.R_LEG]) {
      const len = a.lens.get(c[2]), foot = given[c[2]]; if (!len || !foot || c[2] === a.end) continue;
      const hip = this.bodyBones.get(c[0])!.getWorldPosition(new THREE.Vector3()).add(drop), d = hip.clone().sub(v(foot)), over = d.length() - (len[0] + len[1]) * 0.995;
      if (over > 0) drop = drop.addScaledVector(d.normalize(), -over);
    }
    if (drop.lengthSq() > 0 && bip.parent && !this.autoSkip.has('drop')) { const w = bip.getWorldPosition(new THREE.Vector3()).add(drop); bip.position.copy(bip.parent.worldToLocal(w)); bip.updateMatrixWorld(true); }
    for (const c of CharacterEngine.AUTO_LIMBS) {
      if (this.autoSkip.has(c[2]) || (!freeLimbs && !a.pins.has(c[2]) && c[2] !== a.end)) continue; // nothing asked a free limb to move: it rides the body untouched
      const len = a.lens.get(c[2]), T = c[2] === a.end ? target.clone() : goal(c[2]), mid = goal(c[1]); if (!len || !T || !mid) continue;
      const R = this.bodyBones.get(c[0])!.getWorldPosition(new THREE.Vector3()), axis = T.clone().sub(R).normalize();
      let pole = mid.sub(R); pole.addScaledVector(axis, -pole.dot(axis));
      if (c[2] === a.end && a.pole0 && a.axis0) { // the dragged limb carries its own bend, turning with the body it hangs from
        const par = this.limbRootParent(c[2]), turn = par && a.rootQ0 ? par.getWorldQuaternion(new THREE.Quaternion()).multiply(a.rootQ0.clone().invert()) : new THREE.Quaternion();
        pole = a.pole0.clone().applyQuaternion(turn).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(a.axis0.clone().applyQuaternion(turn), axis));
      }
      else if (a.pins.has(c[2])) { // a standing knee bends over its toes, wherever the hips have shifted
        const toe = a.start[`${c[2].includes('_L_') ? 'L' : 'R'}_Toe`], ft = a.start[c[2]], h0 = a.start[c[0]], k0 = a.start[c[1]];
        if (toe && ft) {
          pole = new THREE.Vector3(toe[0] - ft[0], 0, toe[2] - ft[2]).normalize();
          if (h0 && k0 && (a.ease ?? 1) < 1) { const ax0 = v(ft).sub(v(h0)).normalize(), b0 = v(k0).sub(v(h0)); b0.addScaledVector(ax0, -b0.dot(ax0)); if (b0.lengthSq() > 1e-8) pole.multiplyScalar(a.ease ?? 1).addScaledVector(b0.normalize(), 1 - (a.ease ?? 1)); }
          pole.addScaledVector(axis, -pole.dot(axis));
        }
      }
      if (!this.autoSkip.has('limits')) pole = this.limitTwist(a, c[2], axis, pole);
      this.solveIk(c, T, pole.lengthSq() > 1e-10 ? pole.normalize() : this.characterForward(), len[0], len[1]);
      const end = this.bodyBones.get(c[2])!, q = a.endQ.get(c[2]);
      if (a.pins.has(c[2]) && c[2] !== a.end && q && end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)); end.updateMatrixWorld(true); }
    }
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
  private cursorOnPlane(e: { clientX: number; clientY: number }, through: THREE.Vector3, upright = false): THREE.Vector3 | null {
    this.setRayClient(e.clientX, e.clientY);
    const n = this.camera.getWorldDirection(new THREE.Vector3());
    if (upright && Math.abs(n.y) < 0.75) n.setY(0).normalize(); // a camera looking down would otherwise turn "up" into "toward the camera"
    const map = this.shapeMap.get(this.drag?.grab ?? this.shapeMapBone ?? '');
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, map ? through.clone().applyMatrix4(map) : through);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, hit)) return null;
    return map ? hit.applyMatrix4(map.clone().invert()) : hit; // the cursor is on the drawn body; IK and keys work on the unshaped one
  }
  /** Where a point riding this bone is drawn once the body type reshapes the skeleton (in place). */
  private toShaped(bone: string, v: THREE.Vector3): THREE.Vector3 {
    const m = this.shapeMap.get(bone);
    return m ? v.applyMatrix4(m) : v;
  }
  /** Grab a handle: hands/feet = 2-bone IK; elbows/knees = pole (bend); torso/head = aim-the-tip; hips = move.
   *  Every mode records a grab offset so the control point starts where it is and tracks the drag (never snaps). */
  private startDrag(clicked: Handle, e: { clientX: number; clientY: number }) {
    this.orbit.enabled = false;
    this.fineCursor = { rawX: e.clientX, rawY: e.clientY, x: e.clientX, y: e.clientY };
    // A co-selected node that moves the clicked one (the hips under a hand) takes the drag, so the selection moves as one.
    // A pole never drives: it keeps its hand/foot planted rather than moving it.
    const handle = (this.selectedBones.includes(clicked.bone)
      ? this.selectedBones.map((n) => this.activeHandles().find((h) => h.bone === n))
        .filter((h): h is Handle & { label: string } => !!h && h.bone !== clicked.bone && h.role !== 'pole' && this.drivesBone(h, clicked.bone))
        .sort((a, b) => this.boneDepth(a.bone) - this.boneDepth(b.bone))[0]
      : undefined) ?? clicked;
    const chain = handle.chain, bone = this.bodyBones.get(handle.bone);
    this.shapeMapBone = handle.bone;
    let P0: THREE.Vector3; // the control point that must stay under the cursor as-grabbed
    if (handle === clicked && handle.role === 'ik' && chain && bone && this.gripHolding(handle.bone) && !this.selectedBones.some((n) => n !== handle.bone)) { // a gripping hand slides over the item instead of keying the arm
      const [up, mid] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3());
      P0 = bone.getWorldPosition(new THREE.Vector3());
      const C0 = this.cursorOnPlane(e, P0);
      this.drag = { mode: 'grip', grip: handle.bone, grab: handle.bone, affected: [], chain, l1: R.distanceTo(M), l2: M.distanceTo(P0), planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3() };
    } else if ((handle.role === 'ik' || handle.role === 'pole') && chain && chain.every((n) => this.bodyBones.has(n))) {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      P0 = handle.role === 'pole' ? M : E;
      const C0 = this.cursorOnPlane(e, P0);
      this.drag = { mode: handle.role, grab: handle.bone, affected: [...chain], chain, l1: R.distanceTo(M), l2: M.distanceTo(E), handTarget: handle.role === 'pole' ? E.clone() : undefined, endQuat: handle.role === 'pole' ? end.getWorldQuaternion(new THREE.Quaternion()) : undefined, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3() };
      if (handle.role === 'ik') { this.poleTargets.set(chain[2], this.computePoleDir(chain, R, E, M)); this.drag.ikAxis0 = E.clone().sub(R).normalize(); }
      if (handle.role === 'ik' && this.autoPoseOn && this.autoModel) { this.startAutoDrag(this.drag, chain[2]); const C = this.drag.auto && this.cursorOnPlane(e, P0, true); if (C) this.drag.offset = P0.clone().sub(C); } // lock the bend direction + the grab-time limb axis, so the bend can be carried (parallel-transported) with the limb instead of wandering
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
      const pins = pinChains.length ? this.buildPins(pinChains, this.spineChainOf(handle.bone)) : undefined;
      this.drag = { mode: 'aim', grab: handle.bone, chain: this.spineChainOf(handle.bone), affected: this.affectedForHandle(handle), l1: 0, l2: 0, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(), pins, lastX: e.clientX, lastY: e.clientY };
    }
    if (this.drag) {
      const grab = this.drag.grab;
      this.drag.p0 = this.nodeWorldPos(handle); // the grabbed node's world position at down: every co-selected node tracks the delta from it
      this.drag.twist = clicked.bone;
      if (handle !== clicked && this.drag.planePt) { // the cursor still moves the clicked node, so measure it on the clicked node's plane
        const P = this.nodeWorldPos(clicked), C0 = this.cursorOnPlane(e, P);
        this.drag.anchor = this.drag.planePt;
        if (C0) this.drag.offset = this.drag.planePt.clone().sub(C0);
        this.drag.planePt = P;
      }
      if (this.drag.pins && this.selectedBones.includes(grab)) { // a selected limb rides with the group instead of staying planted
        const sel = new Set(this.selectedBones);
        const freed = this.drag.pins.filter((p) => sel.has(p.chain[1]) || sel.has(p.chain[2]));
        if (freed.length) {
          const freedBones = new Set(freed.flatMap((p) => p.chain));
          this.drag.pins = this.drag.pins.filter((p) => !freed.includes(p));
          this.drag.affected = this.drag.affected.filter((n) => !freedBones.has(n));
        }
      }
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
      this.drag.twistDir = this.computeTwistDir(this.bodyBones.get(clicked.bone)); this.dragBefore = this.snapshotEdits(this.drag.affected); // lock scroll dir + snapshot for undo
    }
  }
  /** Build IK pins for a set of limb chains: each records its endpoint's world position + orientation
   *  and a locked bend direction, so the endpoint stays planted while its root is moved elsewhere. */
  private buildPins(chains: string[][], driven: string[] = []): { chain: string[]; target: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number; footQuat: THREE.Quaternion; root?: THREE.Vector3 }[] {
    const at = this.plantKey();
    return chains.filter((c) => c.every((n) => this.bodyBones.has(n))).map((chain) => {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      const l1 = R.distanceTo(M), l2 = M.distanceTo(E), anchor = this.plantAnchors.get(chain[2]);
      const root = this.holdsHip(chain, driven) ? R.clone() : undefined;
      if (anchor?.at === at) return { chain, target: anchor.target.clone(), pole: this.computePoleDir(chain, R, E, M), l1, l2, footQuat: anchor.footQuat.clone(), root };
      return { chain, target: E, pole: this.computePoleDir(chain, R, E, M), l1, l2, footQuat: end.getWorldQuaternion(new THREE.Quaternion()), root };
    });
  }
  /** PZ hangs the thighs off Bip01_Spine, so bending the lower back would swing the hips out from over the feet. */
  private holdsHip(chain: string[], driven: string[]): boolean {
    const hip = this.bodyBones.get(chain[0])?.parent; if (!hip || !chain[0].includes('Thigh')) return false;
    if (!CharacterEngine.SPINE_COLUMN.includes(hip.name) || !driven.includes(hip.name)) return false;
    for (let o = hip.parent; o; o = o.parent) if (driven.includes(o.name)) return false;
    return true;
  }
  /** Limbs a rotation of `bones` plants: what the same node's handle drag plants, plus any leg it would swing. */
  private rotatePinChains(bones: string[]): string[][] {
    const rotated = new Set(bones), chains = new Set(this.legChainsBelow(bones));
    for (const n of bones) if (CharacterEngine.SPINE_COLUMN.includes(n)) for (const c of this.pinChainsOf({ bone: n, role: 'aim' })) if (!c.some((b) => rotated.has(b))) chains.add(c);
    return [...chains];
  }
  private plantKey() { return `${this.editClipKey}@${this.currentTick()}`; }
  /** After a pinned edit: remember each hand/foot left short of its spot, forget the ones that reached it. */
  private recordPlantAnchors(pins: ReturnType<CharacterEngine['buildPins']> | undefined) {
    const at = this.plantKey();
    for (const p of pins ?? []) {
      const end = this.bodyBones.get(p.chain[2]); if (!end) continue;
      if (end.getWorldPosition(new THREE.Vector3()).distanceTo(p.target) > 1e-3) this.plantAnchors.set(p.chain[2], { at, target: p.target.clone(), footQuat: p.footQuat.clone() });
      else this.plantAnchors.delete(p.chain[2]);
    }
  }
  /** Re-solve one pinned limb so its endpoint holds the recorded world position AND orientation. */
  private applyPin(p: { chain: string[]; target: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number; footQuat: THREE.Quaternion; root?: THREE.Vector3 }) {
    const up = this.bodyBones.get(p.chain[0]);
    if (p.root && up?.parent) { up.parent.updateWorldMatrix(true, false); up.position.copy(up.parent.worldToLocal(p.root.clone())); up.updateMatrixWorld(true); }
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
    const rt = this.bodyBones.get('Bip01_R_Thigh'), lt = this.bodyBones.get('Bip01_L_Thigh');
    if (f.lengthSq() < 1e-9 && rt && lt) f.crossVectors(new THREE.Vector3(0, 1, 0), rt.getWorldPosition(new THREE.Vector3()).sub(lt.getWorldPosition(new THREE.Vector3()))); // PZ bodies have no toe bones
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
  private emitTwist(bone: THREE.Bone | undefined, at?: THREE.Vector3) {
    if (!this.onTwist || !bone) return;
    bone.updateWorldMatrix(true, false);
    const world = this.toShaped(bone.name, at ? at.clone() : bone.getWorldPosition(new THREE.Vector3()));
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
    this.drag.twisted = true;
    this.emitTwist(this.bodyBones.get(this.drag.twist ?? this.drag.grab));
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
    this.liveGripFollow();
    this.syncEditRigsToBody(); // clothing + hair follow the spine/head/neck bend as it moves, not just on release
    this.updateBoneHighlight();
    if (d.twisted) this.emitTwist(this.bodyBones.get(d.twist ?? d.grab)); // gizmo tracks the node as it moves
  }
  private updateDrag(e: { clientX: number; clientY: number }) {
    const d = this.drag; if (!d) return;
    if (d.mode === 'aim') { this.updateAim(e); return; } // screen-space drag, no plane projection
    if (d.mode === 'grip') { this.gripDragMove(e); return; }
    if (!this.solveDragAt(e, d)) return;
    for (let i = 0; i < 8 && this.refreshShapeMap(d.grab); i++) this.solveDragAt(e, d); // grounding moves the body with the dragged foot, so settle it under the cursor
    this.applyMultiDelta(d); // co-move the other selected nodes by the same world delta
    this.posePropFollow(); // keep a following prop glued to the hand live (updates the world matrices itself)
    this.liveGripFollow();
    this.syncEditRigsToBody(); // clothing rides the arm as it moves, not just on release
    this.updateBoneHighlight();
    if (d.twisted) this.emitTwist(this.bodyBones.get(d.twist ?? d.grab)); // gizmo tracks the node as it moves
  }
  /** Re-shape the active body at its current pose and refresh the node map. True if the grabbed bone's drawn spot moved. */
  private refreshShapeMap(grab: string): boolean {
    const a = this.active, body = a.rigs.bodyRig(), map = this.shapeMap.get(grab), bone = this.bodyBones.get(grab);
    if (!a.bodyShape || !body || !map || !bone) return false;
    body.root.updateMatrixWorld(true);
    const raw = bone.getWorldPosition(new THREE.Vector3()), was = raw.clone().applyMatrix4(map);
    for (const [name, b] of this.bodyBones) this.shapeMap.get(name)?.copy(b.matrixWorld).invert();
    shapeRigs([body.root], a.bodyShape, footBindFor(body.root), new THREE.Vector3().setFromMatrixPosition(a.root.matrixWorld));
    for (const [name, b] of this.bodyBones) this.shapeMap.get(name)?.premultiply(b.matrixWorld);
    body.root.updateMatrixWorld(true);
    return raw.applyMatrix4(map).distanceToSquared(was) > 1e-8;
  }
  private solveDragAt(e: { clientX: number; clientY: number }, d: NonNullable<CharacterEngine['drag']>): boolean {
    const C = this.cursorOnPlane(e, d.planePt!, !!d.auto); if (!C) return false;
    const target = C.add(d.offset!); // the grabbed control point follows the cursor from where it started (no snap)
    const a0 = d.anchor ?? d.planePt;
    if (d.axisLock && a0) { const t = d.axisLock.dot(target.clone().sub(a0)); target.copy(a0).addScaledVector(d.axisLock, t); } // G X/Y/Z: constrain the free target to a world-axis line through the grab point (project BEFORE overwriting)
    // Every primary transform composes onto the CURRENT orientation, so any scroll-twist already on the bone survives.
    if (d.mode === 'move' || d.mode === 'free') { // move: hips drag the upper body (limbs IK-planted). free: a prop node, just itself.
      const bone = this.bodyBones.get(d.grab); if (!bone?.parent) return false;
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
      if (d.auto) this.solveAutoPose(d.auto, target); else this.solveIk(d.chain!, target, pole, d.l1, d.l2);
    } else { // pole: swing the elbow/knee toward the cursor, keeping the hand/foot planted in position AND orientation
      const R = this.bodyBones.get(d.chain![0])!.getWorldPosition(new THREE.Vector3());
      const poleDir = this.computePoleDir(d.chain!, R, d.handTarget!, target); // aim the bend toward the cursor
      this.poleTargets.set(d.chain![2], poleDir);
      this.solveIk(d.chain!, d.handTarget!, poleDir, d.l1, d.l2);
      const end = this.bodyBones.get(d.chain![2]); if (end?.parent && d.endQuat) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(d.endQuat)); end.updateMatrixWorld(true); } // hold the hand/foot orientation
    }
    return true;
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
    if (d.mode === 'grip') { this.commitGripDrag(); return; }
    this.rigs.bodyRig()?.root.updateMatrixWorld(true); // once, so followPoseOf reads current world matrices (it no longer updates them itself)
    const pinBones = new Set(d.pins?.flatMap((p) => p.chain) ?? []); // limbs held in place by pins are auto-propagated: hide their keys
    const knee = d.mode === 'pole' && d.chain ? this.kneeAngleOf(d.chain) : undefined;
    this.recordPlantAnchors(d.pins);
    for (const name of d.affected) {
      const bone = this.bodyBones.get(name), base = this.followPoseOf(name) ?? this.boneBase.get(name); if (!bone || !base) continue;
      const was = d.auto?.rest.get(name); if (was && was.q.angleTo(bone.quaternion) < 1e-4 && was.p.distanceTo(bone.position) < 1e-5) continue; // AutoPose may touch the whole body: key only what it moved // a following prop's offset is measured from its (freshly recomputed) follow pose, not the clean clip base
      const rot = base.quat.clone().invert().multiply(bone.quaternion), pos = bone.position.clone().sub(base.pos);
      this.writeEdit(name, rot, pos, pinBones.has(name), knee !== undefined && d.chain!.includes(name) ? knee : undefined); // driven bone -> visible key; pinned limbs -> hidden layer
    }
    for (const c of this.draggedContacts(d)) this.reseatContact(c);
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

  private dressHolds = 0;
  private dressDirty = new Set<Actor>();
  /** Hold body compositing while a whole outfit goes on; the matching end composites each touched survivor once. */
  beginDressHold() { this.dressHolds++; }
  async endDressHold() {
    this.dressHolds = Math.max(0, this.dressHolds - 1);
    if (this.dressHolds) return;
    const dirty = [...this.dressDirty]; this.dressDirty.clear();
    for (const a of dirty) if (this.actors.includes(a)) await this.withActorAsync(a, () => this.recompositeBody());
  }

  private async recompositeBody() {
    if (this.dressHolds > 0) { this.dressDirty.add(this.active); return; }
    if (!this.currentBody) return;
    const layers: { bytes: Uint8Array; tint: number[] | null; masks: Uint8Array[] }[] = [];
    const masks: Uint8Array[] = [];
    // Composite the texture-only garments (socks, longjohns, undies, ...) in PZ BodyLocations order,
    // not toggle order, so overlapping layers stack correctly regardless of what was equipped first.
    const ordered = [...this.equipped.entries()].filter(([name]) => !this.hidden.has(name)).sort((a, b) => a[1].layer - b[1].layer);
    for (let i = ordered.length - 1; i >= 0; i--) {
      const e = ordered[i][1];
      for (const b of [...e.baseTextures].reverse()) layers.unshift({ bytes: b, tint: e.tint, masks: [...masks] });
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
    for (const name of this.held.keys()) out.push({ name, type: 'held', hidden: this.hidden.has(name), hand: this.heldSide(name) });
    return out;
  }

  /** Full serialisable state of what's worn/held, for saving a character preset. */
  clothingState(): ({ name: string; tint: number[] | null; hidden: boolean } & ClothVariant)[] {
    return [...this.equipped.entries()].map(([name, e]) => ({ name, tint: e.tint, hidden: this.hidden.has(name), ...e.variant }));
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
  clothingVariant(name: string): ClothVariant { return this.equipped.get(name)?.variant ?? {}; }
  /** Swap which of a worn garment's textures is drawn. Only the picked one is read. */
  async setClothingVariant(item: { name: string }, variant: ClothVariant) {
    const e = this.equipped.get(item.name); if (!e) return;
    const r = await resolveClothing(this.ctx, item, this.gender, variant);
    if (r.error) throw new Error(r.error);
    if (this.equipped.get(item.name) !== e) return;
    e.variant = variant;
    if (e.kind === 'composite') { e.baseTextures = r.baseTextures || []; await this.recompositeBody(); return; }
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const apply = (obj: THREE.Object3D | undefined) => obj?.traverse((o) => {
      const m = o as THREE.Mesh & { material: THREE.ShaderMaterial };
      if ((o as THREE.Mesh).isMesh && m.material?.uniforms?.map) m.material.uniforms.map.value = tex;
    });
    apply(this.rigs.get('cloth:' + item.name)?.root);
    apply(this.statics.get(item.name));
  }
  heldState(): { name: string; hand: 'right' | 'left'; hidden: boolean; attachments: { slot: string; option: AttachOption }[]; tint: number[] | null }[] {
    return [...this.held.entries()].map(([name, h]) => ({
      name, hand: this.heldSide(name), hidden: this.hidden.has(name),
      attachments: [...h.attachSel.entries()].map(([slot, option]) => ({ slot, option })),
      tint: this.itemTint.get(name) ?? null,
    }));
  }
  async clearAllHeld() { for (const name of [...this.held.keys()]) this.unequipHeld(name); }
  clearItemTints() { this.itemTint.clear(); }

  /** Temporarily show/hide an equipped item without unequipping it. Meshes/statics/held toggle
   *  their Object3D visibility; a hidden garment is also dropped from the body recomposite so
   *  its skin mask stops showing through. */
  async setItemHidden(name: string, hidden: boolean) {
    if (hidden) this.hidden.add(name); else this.hidden.delete(name);
    const rig = this.rigs.get('cloth:' + name); if (rig) rig.root.visible = !hidden;
    const st = this.statics.get(name); if (st) st.visible = !hidden;
    const h = this.held.get(name); if (h) h.holder.visible = !hidden;
    const e = this.equipped.get(name);
    if (e) await this.recompositeBody();
    if (e?.hatCategory || e?.headMasked) await this.refreshHeadHair();
  }

  async removeEquipped(name: string, type: 'clothing' | 'held') {
    if (type === 'held') this.unequipHeld(name);
    else await this.unequipClothing(name);
  }

  isEquipped(name: string) { return this.equipped.has(name); }
  equippedNames() { return [...this.equipped.keys()]; }

  async toggleClothing(item: { name: string; layer?: number; hatCategory?: string | null; masks?: number[] }, tint: number[] | null = null, variant: ClothVariant = {}) {
    if (this.equipped.has(item.name)) { await this.unequipClothing(item.name); return false; }
    const r = await resolveClothing(this.ctx, item, this.gender, variant);
    if (r.error) throw new Error(r.error);
    const layer = typeof item.layer === 'number' ? item.layer : -1; // PZ BodyLocations draw order
    const entry: Equip = { kind: r.kind, maskTextures: r.maskTextures || [], baseTextures: r.baseTextures || [], tint, hatCategory: item.hatCategory || r.hatCategory || null, headMasked: !!item.masks?.includes(0), layer, variant };
    // Follow the file, not the m_Static flag: mods mark skinned boots static (they sat at the feet, unposed)
    // and ship unskinned ears/antlers as skinned (they lay on the floor). Skin goes on the body, the rest on its bone.
    if (r.kind === 'mesh' || r.kind === 'static') {
      const skinned = this.glbHasSkin(r.meshGlb);
      entry.kind = skinned || (r.kind === 'mesh' && !r.attachBone) ? 'mesh' : 'static';
    }
    if (entry.kind === 'static') {
      await this.attachStatic(item.name, r, tint);
    } else if (entry.kind === 'mesh') {
      const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
      const root = await this.loadSkinnedRoot(r.meshGlb, tex, tint, true); // tint -> shader tint uniform
      // Draw overlapping garment meshes in body-location order so the outer one wins coincident
      // surfaces (no arbitrary z-fight); +1 keeps every garment above the base body (renderOrder 0).
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.renderOrder = 1 + Math.max(layer, 0); });
      this.rigs.add('cloth:' + item.name, root);
      this.bindToBody(root);
    }
    this.equipped.set(item.name, entry);
    await this.recompositeBody();
    if (entry.hatCategory || entry.headMasked) await this.refreshHeadHair();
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
    if (e.hatCategory || e.headMasked) await this.refreshHeadHair();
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
    this.paintItem(mat, item.name);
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
  bodyAttachState(): { slotType: string; itemName: string; attachmentName: string; transform: BodyTransform; tint: number[] | null }[] {
    return [...this.bodyAttached.entries()].map(([slotType, v]) => ({ slotType, itemName: v.itemName, attachmentName: v.attachmentName, transform: v.transform, tint: this.itemTint.get(v.itemName) ?? null }));
  }

  private paintItem(mat: THREE.ShaderMaterial, name: string) {
    const t = this.itemTint.get(name);
    mat.uniforms.tint.value.set(t?.[0] ?? 1, t?.[1] ?? 1, t?.[2] ?? 1);
  }
  /** A held or body-attached item's colour as 0-1 rgb (EquippedTextureCreator multiplies it in), kept across hand/body moves. */
  setItemTint(name: string, tint: number[] | null) {
    if (tint && !(tint[0] === 1 && tint[1] === 1 && tint[2] === 1)) this.itemTint.set(name, [...tint]); else this.itemTint.delete(name);
    const objs = [this.held.get(name)?.gunObj, ...[...this.bodyAttached.values()].filter((b) => b.itemName === name).map((b) => b.obj)];
    for (const o of objs) o?.traverse((x) => { const m = x as THREE.Mesh; if (m.isMesh && !this.isPartOf(x, o)) this.paintItem(m.material as THREE.ShaderMaterial, name); });
  }
  itemTintOf(name: string): number[] | null { return this.itemTint.get(name) ?? null; }
  private isPartOf(x: THREE.Object3D, root: THREE.Object3D) { for (let p: THREE.Object3D | null = x; p && p !== root; p = p.parent) if (p.userData.weaponPart) return true; return false; }
  clearBodyAttachments() { for (const s of [...this.bodyAttached.keys()]) this.detachFromBody(s); }

  isHeld(name: string) { return this.held.has(name); }

  /** A palm socket that seats a prop halfway from the wrist to the knuckles, as a model-script attachment offset. */
  palmSocketDefault(): [number, number, number] | null {
    const root = this.rigs.bodyRig()?.root; if (!root) return null;
    const hand = root.getObjectByName(CharacterEngine.PALM_BONE), knuckle = root.getObjectByName('Bip01_R_Finger1') ?? root.getObjectByName('Bip01_R_Finger2');
    if (!hand || !knuckle) return null;
    root.updateMatrixWorld(true);
    const wrist = hand.getWorldPosition(new THREE.Vector3());
    const p = hand.worldToLocal(wrist.lerp(knuckle.getWorldPosition(new THREE.Vector3()), 0.5));
    return [+p.x.toFixed(4), +p.y.toFixed(4), +(-p.z).toFixed(4)]; // attachments are read in PZ handedness: z flips into three space
  }
  async toggleHeld(item: { name: string }, hand?: 'right' | 'left' | 'palm') {
    if (this.held.has(item.name)) { this.unequipHeld(item.name); return false; }
    if (!hand) { // the free hand first, like the game; with both full the new item replaces the right hand's
      const inHand = (side: 'right' | 'left') => [...this.held.keys()].filter((n) => !this.hidden.has(n) && this.heldSide(n) === side);
      hand = !inHand('right').length ? 'right' : !inHand('left').length ? 'left' : 'right';
      if (hand === 'right') for (const n of inHand('right')) this.unequipHeld(n);
    }
    return await this.attachHeld(item, hand);
  }

  /** Which hand a currently-held item is in, or null if it isn't held. */
  private heldSide(name: string): 'right' | 'left' { return this.heldHand(name) === 'left' ? 'left' : 'right'; }
  heldHand(name: string): 'right' | 'left' | 'palm' | null {
    const h = this.held.get(name);
    return h ? (h.prop === CharacterEngine.LEFT_PROP ? 'left' : h.prop === CharacterEngine.PALM_BONE ? 'palm' : 'right') : null;
  }

  /** Move an already-held item to the other hand, preserving its hidden state + attachments. */
  async setHeldHand(name: string, hand: 'right' | 'left' | 'palm') {
    const h = this.held.get(name);
    if (!h || this.heldHand(name) === hand) return;
    const item = h.item;
    const keep = h.attachSel;
    if (h.holder.parent) h.holder.parent.remove(h.holder);
    this.held.delete(name); // keep this.hidden so attachHeld restores the hidden flag
    await this.attachHeld(item, hand, keep);
  }

  private async attachHeld(item: { name: string }, hand: 'right' | 'left' | 'palm', keepAttach?: Map<string, AttachOption>): Promise<boolean> {
    const body = this.rigs.bodyRig();
    if (!body) return false;
    const prop = hand === 'left' ? CharacterEngine.LEFT_PROP : hand === 'palm' ? CharacterEngine.PALM_BONE : CharacterEngine.RIGHT_PROP;
    const r = await resolveHeldItem(this.ctx, item);
    if (r.error) throw new Error(r.error);
    // left hand may lack a dedicated prop bone on some rigs; fall back to the right so the item
    // still attaches rather than throwing.
    const bone = body.root.getObjectByName(prop) || body.root.getObjectByName(CharacterEngine.RIGHT_PROP);
    if (!bone) throw new Error(`hand bone not found: ${prop}`);
    // prefer the attachment authored for this bone; fall back to the right-hand grip so a
    // left-held item without its own Prop2 offset still sits in the hand.
    const att = hand === 'palm' ? r.attachments?.[CharacterEngine.PALM_ATTACH] ?? null : (r.attachments && (r.attachments[prop] || r.attachments[CharacterEngine.RIGHT_PROP])) || null;
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh); // modular model file (e.g. one FBX of weapon parts): keep only the named part
    // flipY=false: the assimp glb UVs are in glTF convention (V origin at top), same as the
    // body/clothing path. flipY=true samples the transparent atlas background on both vanilla
    // (.x) and modded (.fbx) weapons -> black/see-through patches.
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    this.paintItem(mat, item.name);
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
    partHolder.userData.weaponPart = true;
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
  private hairCatalog: { male: PartStyle[]; female: PartStyle[] } | null = null;
  /** The hair styles with their hat alternates, so a worn hat can swap the hair the way the game does. */
  setHairCatalog(c: { male: PartStyle[]; female: PartStyle[] }) { this.hairCatalog = c; }

  async applyPart(kind: 'hair' | 'beard', style: PartStyle | null, color: number[] | null) {
    const a = this.active;
    const pick = style && style.name !== 'None' ? { style, color } : null;
    if (kind === 'hair') a.hairBase = pick; else a.beardBase = pick;
    await this.withActorAsync(a, () => this.refreshHeadHair());
  }

  /** ItemVisuals.findHat / findMask over the worn items in body-location order (the game keeps WornItems in it). */
  private headWear(): { hat: string | null; mask: string | null; headHidden: boolean } {
    const worn = [...this.equipped].filter(([name]) => !this.hidden.has(name)).sort((x, y) => x[1].layer - y[1].layer).map(([, e]) => e);
    const cat = (e: Equip) => (e.hatCategory ?? '').trim().toLowerCase();
    const hat = worn.find((e) => cat(e) && cat(e) !== 'nobeard');
    const mask = worn.find((e) => cat(e) && (cat(e) === 'nohairnobeard' || !cat(e).includes('hair')));
    return { hat: hat ? cat(hat) : null, mask: mask ? cat(mask) : null, headHidden: worn.some((e) => e.headMasked) };
  }

  /** PopTemplateManager.populateCharacterModelSlot: no head part, no hair or beard; the first hat swaps hair for
   *  the style's alternate for its category (none without one, or for nohair); the first mask's nobeard drops the beard. */
  private async refreshHeadHair() {
    const a = this.active, { hat, mask, headHidden } = this.headWear();
    let hair = headHidden ? null : a.hairBase;
    if (hair && hat) {
      const list = this.hairCatalog?.[this.gender] ?? [];
      const full = list.find((s) => s.name.toLowerCase() === hair!.style.name.toLowerCase()) ?? hair.style;
      const alt = hat === 'nohair' || hat === 'nohairnobeard' ? undefined : full.alternates?.[hat];
      const altStyle = alt ? list.find((s) => s.name.toLowerCase() === alt.toLowerCase()) : undefined;
      hair = altStyle ? { style: altStyle, color: hair.color } : null;
    }
    const beard = headHidden || (mask && mask.includes('nobeard')) ? null : a.beardBase;
    await this.loadPart('hair', hair);
    await this.loadPart('beard', beard);
  }

  private async loadPart(kind: 'hair' | 'beard', want: PartPick | null) {
    const a = this.active;
    const key = want ? `${want.style.name}|${want.color?.join(',') ?? ''}` : '';
    if (a.partKey[kind] === key && (key === '' || this.rigs.get(kind))) return;
    a.partKey[kind] = key;
    const seq = a.partSeq[kind] = (a.partSeq[kind] ?? 0) + 1;
    this.rigs.removeKind(kind);
    if (!want) return;
    const r = await resolveHairStyle(this.ctx, want.style);
    if (!r.hasMesh || a.partSeq[kind] !== seq) return;
    const tex = await bytesToTexture(r.texture, false);
    const root = await this.loadSkinnedRoot(r.meshGlb, tex, want.color, true);
    if (a.partSeq[kind] !== seq) return; // a newer pick for this survivor replaced it while it loaded
    this.rigs.add(kind, root);
    this.bindToBody(root);
  }

  /** Whether a GLB declares any skin, read from its JSON chunk without building the scene. */
  private glbHasSkin(glb: Uint8Array): boolean {
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    if (glb.byteLength < 20 || dv.getUint32(16, true) !== 0x4e4f534a) return true; // not a JSON-first GLB: assume skinned, the old path
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + dv.getUint32(12, true)))) as { skins?: unknown[] };
    return !!json.skins?.length;
  }

  /** Skin a garment or hair mesh with the body's own bones, by name, as the game does. A mod file's private
   *  skeleton copy can be incomplete or carry a stray x100 node, which rendered it 100x too big or off the body. */
  private bindToBody(root: THREE.Object3D) {
    const byName = new Map<string, THREE.Bone>();
    for (const m of this.bodyMeshes) for (const b of m.skeleton.bones) if (!byName.has(b.name)) byName.set(b.name, b);
    if (!byName.size) return;
    // Jackets are weighted to Bip01_BackPack, which the body file carries as a plain node, not a skin joint.
    const bodyRoot = this.rigs.bodyRig()?.root;
    const onBody = (b: THREE.Bone) => {
      let hit = byName.get(b.name);
      if (!hit) {
        const node = bodyRoot?.getObjectByName(b.name);
        if (node && !(node as THREE.Mesh).isMesh) { hit = node as THREE.Bone; byName.set(b.name, hit); }
      }
      return hit ?? b;
    };
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const own = (m.userData.ownBones as THREE.Bone[] | undefined) ?? (m.userData.ownBones = m.skeleton.bones.slice());
      const bones = own.map(onBody);
      m.bind(new THREE.Skeleton(bones, m.skeleton.boneInverses), m.bindMatrix);
    });
  }

  /** Recolour an already-loaded hair/beard rig by updating its tint uniform only - no
   *  mesh/texture reload, so colour-picker dragging stays smooth. Returns false if the
   *  part isn't currently loaded (caller should fall back to applyPart). */
  setPartTint(kind: 'hair' | 'beard', color: number[]) {
    const base = kind === 'hair' ? this.active.hairBase : this.active.beardBase;
    if (base) base.color = color;
    const shown = this.active.partKey[kind];
    if (shown) this.active.partKey[kind] = `${shown.split('|')[0]}|${color.join(',')}`;
    const rig = this.rigs.get(kind);
    if (!rig) return false;
    rig.root.traverse((o) => {
      const m = o as THREE.Mesh & { material: THREE.ShaderMaterial };
      if (m.isMesh && m.material?.uniforms?.tint) m.material.uniforms.tint.value.set(color[0], color[1], color[2]);
    });
    return true;
  }
}
