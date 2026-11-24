import { Children, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getSettings, bindLabel } from './settings';
import type { CharacterEngine } from './render/character-engine';
import type { PoseEditor } from './usePoseEditor';
import { IconBtn, IconMenu, IconSegmented, Panel, ScrubField, Segmented, Switch, Tool, ToolGroup, ui, useMobileUI, useSection } from './ui/Panel';
import { Dialog } from './ui/Dialog';
import { useWheelStep } from './ui/wheel';
import { IcoAutoPose, IcoRotate, IcoBookmark, IcoChevron, IcoCopy, IcoExport, IcoFingers, IcoFrame, IcoHandGrab, IcoHandOpen, IcoHelp, IcoHere, IcoItemNodes, IcoLibrary, IcoLimb, IcoMagnet, IcoMirror, IcoMore, IcoMove, IcoNewAnim, IcoPaste, IcoPin, IcoPivot, IcoPlay, IcoReset, IcoSave, IcoSaveAs, IcoSliders, IcoSnow, IcoSpread, IcoSword, IcoTarget, IcoTrash, IcoTree, IcoUsers, IcoX } from './ui/icons';

const AUTO_POSE_KEY = 'pz-auto-pose';
const autoPoseRemembered = () => { try { return localStorage.getItem(AUTO_POSE_KEY) === '1'; } catch { return false; } };
const rememberAutoPose = (on: boolean) => { try { localStorage.setItem(AUTO_POSE_KEY, on ? '1' : '0'); } catch { /* a per-viewer convenience only */ } };

type PoseEditorPanelProps = {
  pose: PoseEditor;
  engine: CharacterEngine | null;
  editState: { clip: string | null; bones: string[] };
  selectedBones: string[];
  boneTick: number;         // re-read engine values after each edit
  onBrowseAnims: () => void; // open the animations browser (bulk node-edit paste)
  onExport: () => void;      // open the save & bulk-export modal
  onSavedPoses: () => void;  // show the saved poses in the animation library
  onNewAnimation: (from: 'idle' | 'frame', frames: number, name: string) => void;
  idleName: string | null;
  bump: () => void;
  holdAll?: HoldAll | null;  // carry the left-hand grip onto every pose of a Gunworks grip session
  clipLabel?: (name: string) => string;
};

export function PoseEditorPanel({ pose, engine, editState, selectedBones, boneTick, onBrowseAnims, onExport, onSavedPoses, onNewAnimation, idleName, bump, holdAll, clipLabel }: PoseEditorPanelProps) {
  const [newOpen, setNewOpen] = useState(false);
  void boneTick; // read fresh after each setBoneEdit
  const eng = engine;
  const [helpOpen, setHelpOpen] = useState(false);
  const [tuneOpen, toggleTune] = useSection('pose-transform', false);
  const mobile = useMobileUI();
  useEffect(() => { if (eng && autoPoseRemembered() && !eng.autoPoseState().on) void eng.setAutoPose(true).then(bump); }, [eng]);
  const { posePresets, requestSave, requestSaveAs, commitSave, saveAsMode, setSaveAsMode, saveOpen, setSaveOpen, saveName, setSaveName, dirty } = pose;
  const primary = selectedBones.length ? selectedBones[selectedBones.length - 1] : null;
  const cur = primary && eng ? eng.boneEditOf(primary) : null;
  const edited = new Set(eng?.editedBoneNames() || []);
  const retimed = (eng?.lengthScaleOf() ?? 1) !== 1 || (eng?.clipEndOf() ?? null) !== null || (eng?.freezeAtOf() ?? null) !== null; // clip retimed/trimmed even without bone edits
  const savable = edited.size > 0 || retimed || !!eng?.hasCurrentEdits();
  const clip = eng?.clipboardSize() ?? 0;
  const editedClips = eng?.editedClips() ?? []; // all clips (this session) that carry edits
  const copyable = eng?.copyableNodeCount() ?? 0;  // nodes a Copy would take (the selection, else every edited node)
  const xfer = eng?.nodeXferInfo() ?? null;        // what the cross-clip node clipboard holds
  const setRot = (i: number, v: number) => { if (!primary || !cur) return; const eu = [...cur.euler] as [number, number, number]; eu[i] = v; eng!.setBoneEdit(primary, eu, cur.pos); bump(); };
  const setPos = (i: number, v: number) => { if (!primary || !cur) return; const p = [...cur.pos] as [number, number, number]; p[i] = v; eng!.setBoneEdit(primary, cur.euler, p); bump(); };
  const auto = eng?.autoPoseState() ?? { on: false, ready: false, missing: true };
  const presetCount = Object.keys(posePresets).length;
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => { if (!confirmReset) return; const t = setTimeout(() => setConfirmReset(false), 4000); return () => clearTimeout(t); }, [confirmReset]);
  const other = primary ? mirrorOf(primary) : null;
  const keyed = !!eng && eng.hasBoneKeys(selectedBones), canMirror = !!other && keyed;
  const roles = getSettings().nodes.colors;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const k = getSettings().keys;
  const sub = (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
      <span title={editState.clip ?? undefined} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{editState.clip && clipLabel ? clipLabel(editState.clip) : editState.clip}</span>
      {edited.size > 0 && <span title={`${plural(edited.size, 'handle')} edited`} style={{ flex: 'none', fontSize: 10, fontWeight: 700, color: 'var(--sel)', padding: '1px 6px', borderRadius: 999, background: 'var(--raised)' }}>{edited.size}</span>}
    </span>
  );
  const footer = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <Tool primary disabled={!savable} onClick={requestSave} title="Save animation">
        <IcoSave size={14} />Save animation{dirty && savable && <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--sel)', marginLeft: 1 }} />}
      </Tool>
      <Tool disabled={!eng?.canEditClip()} onClick={requestSaveAs} title={`Save as new (${bindLabel(k.saveAs)})`}><IcoSaveAs /></Tool>
      <span style={{ flex: 1 }} />
      <Tool onClick={() => setNewOpen(true)} title="New animation"><IcoNewAnim /></Tool>
      <Tool onClick={onExport} title="Export animations"><IcoExport /></Tool>
      <Tool danger={confirmReset} disabled={!edited.size} title={confirmReset ? `Click again to reset ${plural(edited.size, 'handle')}` : 'Reset all edits'}
        onClick={() => { if (!confirmReset) { setConfirmReset(true); return; } setConfirmReset(false); eng?.clearBoneEdits(); bump(); }}><IcoReset /></Tool>
      <IconMenu icon={<IcoMore />} title="More" items={[
        { label: 'Copy edits to other animations', icon: <IcoSpread size={14} />, disabled: !copyable, onClick: () => { eng?.copyNodeEdits(); bump(); onBrowseAnims(); } },
        { label: 'Browse animations', icon: <IcoLibrary size={14} />, onClick: onBrowseAnims, badge: editedClips.length > 1 ? `${editedClips.length} edited` : undefined },
        { label: 'Saved animations', icon: <IcoBookmark size={14} />, onClick: onSavedPoses, badge: presetCount ? String(presetCount) : undefined },
      ]} />
    </div>
  );
  return (
    <Panel id="pose" title="Pose" sub={sub} width={312} onClose={() => eng?.exitEditMode()} closeTitle="Stop editing" footer={footer}
      actions={<IconBtn small onClick={() => setHelpOpen(true)} title="Pose editor help"><IcoHelp size={13} /></IconBtn>}>
      <div className="pz-quiet">
      {eng && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
          <IconSegmented value={auto.on ? 'auto' : 'limb'} onChange={(v) => { const on = v === 'auto'; rememberAutoPose(on); void eng.setAutoPose(on).then(bump); bump(); }} options={[
            { id: 'auto', icon: <IcoAutoPose size={14} />, disabled: auto.missing, title: auto.missing ? "Auto pose isn't available here" : auto.ready || !auto.on ? 'Auto pose: whole body follows' : 'Auto pose loading' },
            { id: 'limb', icon: <IcoLimb size={14} />, title: 'One limb only' },
          ]} />
          <span style={{ flex: 1 }} />
          <ToolGroup>
            <Tool active={eng.propNodesOn()} onClick={() => { eng.setPropNodes(!eng.propNodesOn()); bump(); }} title="Held item handles"><IcoItemNodes /></Tool>
            {eng.propNodesOn() && <Tool active={eng.propPivotCentreOn()} onClick={() => { eng.setPropPivotCentre(!eng.propPivotCentreOn()); bump(); }} title="Rotate items on center"><IcoPivot /></Tool>}
            <Tool active={eng.fingerNodesOn()} onClick={() => { eng.setFingerNodes(!eng.fingerNodesOn()); bump(); }} title="Finger handles"><IcoFingers /></Tool>
          </ToolGroup>
        </div>
      )}
      {primary && cur && eng ? (<>
        <div className="pz-card" style={{ borderRadius: 8, background: 'var(--well)', overflow: 'hidden' }}>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8, padding: '9px 11px 7px' }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flex: 'none', background: edited.has(primary) ? 'var(--sel)' : 'transparent', border: edited.has(primary) ? 'none' : '1px solid var(--muted)' }} title={edited.has(primary) ? 'Edited' : 'Not edited'} />
            {selectedBones.length > 1 && <span title={selectedBones.map(boneLabel).join(', ')} style={{ flex: 'none', fontSize: mobile ? 14 : 13, fontWeight: 600, color: 'var(--text)' }}>{selectedBones.length} handles</span>}
            <span style={{ flex: '0 1 auto', minWidth: 0, fontSize: selectedBones.length > 1 ? 12 : mobile ? 14 : 13, fontWeight: selectedBones.length > 1 ? 500 : 600, color: selectedBones.length > 1 ? 'var(--muted)' : 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{boneLabel(primary)}</span>
            <span style={{ flex: 'none', color: 'var(--muted)', display: 'grid' }}><IcoChevron size={12} /></span>
            <span style={{ flex: 1 }} />
            <select value={primary} onChange={(e) => { if (e.target.value) { eng.selectBone(e.target.value); bump(); } }} aria-label="Selected handle" title="Switch handle"
              style={{ position: 'absolute', inset: 0, width: '100%', opacity: 0, cursor: 'pointer' }}>
              {[...editState.bones, ...selectedBones.filter((b) => !editState.bones.includes(b))].map((b) => <option key={b} value={b}>{boneLabel(b)}{[edited.has(b) && 'edited', eng.boneFreezeTick(b) != null && 'frozen'].filter(Boolean).map((t) => `  · ${t}`).join('')}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '0 6px 6px' }}>
            <Tool disabled={!edited.has(primary)} onClick={() => { eng.resetBones(selectedBones.length ? selectedBones : [primary]); bump(); }} title="Reset to original"><IcoReset /></Tool>
            <Tool disabled={!canMirror} onClick={() => { eng.copyBones(); eng.pasteMirror(); bump(); }} title={canMirror ? `Mirror onto the ${boneLabel(other!).toLowerCase()}` : other ? 'Mirror (pose this handle first)' : 'Mirror (no other side)'}><IcoMirror /></Tool>
            <Tool disabled={!keyed} onClick={() => { eng.copyBones(); bump(); }} title={keyed ? 'Copy keys' : 'Copy keys (pose this handle first)'}><IcoCopy /></Tool>
            <Tool disabled={!clip} onClick={() => { eng.pasteBones(); bump(); }} title={clip ? `Paste ${plural(clip, 'copied handle')}` : 'Paste (copy a handle first)'}><IcoPaste /></Tool>
            <HoldTool eng={eng} nodes={selectedBones} bump={bump} />
            <span style={{ flex: 1 }} />
            <Tool active={tuneOpen} onClick={toggleTune} title="Exact rotation and offset"><IcoSliders /></Tool>
          </div>
          <HoldDetail eng={eng} nodes={selectedBones} bump={bump} />
          {tuneOpen && (
            <div style={{ display: 'grid', gridTemplateColumns: '18px repeat(3, 1fr)', alignItems: 'center', gap: 6, padding: '8px 10px 10px', borderTop: '1px solid var(--line)' }}>
              <span title="Rotation (degrees)" style={{ color: 'var(--muted)', display: 'grid' }}><IcoRotate size={13} /></span>
              {[0, 1, 2].map((i) => <ScrubField key={`r${i}`} axis={'XYZ'[i]} value={cur.euler[i]} step={0.5} unit="°" min={-180} max={180} onChange={(v) => setRot(i, v)} />)}
              <span title="Offset (meters)" style={{ color: 'var(--muted)', display: 'grid' }}><IcoMove size={13} /></span>
              {[0, 1, 2].map((i) => <ScrubField key={`p${i}`} axis={'XYZ'[i]} value={cur.pos[i]} step={0.002} digits={3} min={-0.5} max={0.5} onChange={(v) => setPos(i, v)} />)}
            </div>
          )}
        </div>
        <div style={{ height: 12 }} />
        {eng.followPropFor(primary) && <FollowSection eng={eng} prop={eng.followPropFor(primary)!} bump={bump} />}
        {eng.gripHandFor(primary) && <GripSection eng={eng} hand={eng.gripHandFor(primary)!} bump={bump} holdAll={holdAll} />}
        {eng.contactFor(primary) && eng.pairPartnerName() && <ContactSection eng={eng} name={eng.contactFor(primary)!} partner={eng.pairPartnerName()!} bump={bump} />}
      </>) : eng && (
        <div style={{ padding: '16px 10px 14px', borderRadius: 8, border: '1px dashed var(--line)', textAlign: 'center' }}>
          <div style={{ display: 'inline-grid', placeItems: 'center', width: 34, height: 34, borderRadius: 999, background: 'var(--accent-soft)', color: 'var(--accent-text)', marginBottom: 8 }}><IcoTarget size={16} /></div>
          <div style={{ fontSize: 13, color: 'var(--text)', fontWeight: 600 }} title={`Select all: ${bindLabel(k.selectAll)}`}>Pick a handle on the body</div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 12, marginTop: 12 }}>
            {([['ik', 'Reach'], ['pole', 'Bend'], ['aim', 'Aim'], ['move', 'Hips']] as const).map(([r, l]) => (
              <span key={r} title={{ ik: 'Hands and feet', pole: 'Elbows and knees', aim: 'Spine, shoulders, head', move: 'Hips: the whole body' }[r]} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: roles[r] }} />{l}
              </span>
            ))}
          </div>
        </div>
      )}
      {xfer && eng && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, padding: '6px 6px 6px 10px', borderRadius: 8, background: 'var(--accent-soft)', fontSize: 12 }}>
          <span style={{ color: 'var(--accent-text)', display: 'grid' }}><IcoSpread size={13} /></span>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text)' }} title={`${xfer.nodes.map((n) => n.label).join(', ')} from ${xfer.clip}`}>{xfer.nodes.map((n) => n.label).join(', ')}</span>
          <Tool onClick={() => { eng.clearNodeXfer(); bump(); }} title="Clear copied edits"><IcoX /></Tool>
        </div>
      )}
      {saveOpen && (
        <ModalShell title={saveAsMode ? 'Save as new animation' : 'Save animation'} onClose={() => { setSaveOpen(false); setSaveAsMode(false); }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Animation name" autoFocus
              title={saveAsMode ? 'You keep editing the copy' : 'Kept in this browser (Animate, Saved)'}
              onKeyDown={(e) => { if (e.key === 'Enter' && saveName.trim()) commitSave(saveName.trim()); }}
              style={fieldStyle} />
            <Tool primary disabled={!saveName.trim()} onClick={() => commitSave(saveName.trim())} title="Save">Save</Tool>
          </div>
          {saveAsMode && posePresets[saveName.trim()] && <div style={{ fontSize: 11, color: 'var(--warn)', marginTop: 8 }}>Name taken, saving replaces it</div>}
        </ModalShell>
      )}
      {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
      </div>
      {newOpen && eng && <NewAnimationModal clip={editState.clip} frame={eng.frameOfTick(eng.currentTick())} idleName={idleName} unsaved={dirty && savable} onClose={() => setNewOpen(false)} onCreate={(from, frames, name) => { setNewOpen(false); onNewAnimation(from, frames, name); }} />}
    </Panel>
  );
}

const PART: Record<string, string> = { Pelvis: 'Hips', Spine: 'Lower back', Spine1: 'Upper back', Neck: 'Neck', Head: 'Head', Clavicle: 'Shoulder', UpperArm: 'Upper arm', Forearm: 'Forearm', Hand: 'Hand', Thigh: 'Thigh', Calf: 'Shin', Foot: 'Foot', Toe0: 'Toes', Finger0: 'Thumb', Finger1: 'Fingers' };
/** "Bip01_R_UpperArm" reads as "Right upper arm". */
export function boneLabel(name: string): string {
  if (name === 'Bip01') return 'Whole body';
  const m = /^Bip01_(?:([LR])_)?(.+)$/.exec(name);
  if (!m) return name.replace(/_/g, ' ');
  const part = PART[m[2]] ?? m[2].replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/_/g, ' ');
  return m[1] ? `${m[1] === 'L' ? 'Left' : 'Right'} ${part.toLowerCase()}` : part;
}
const mirrorOf = (name: string): string | null => (name.includes('_L_') ? name.replace('_L_', '_R_') : name.includes('_R_') ? name.replace('_R_', '_L_') : null);

/** Stops the animation moving the selection from a frame on; the bones' own keys still move them. */
function HoldTool({ eng, nodes, bump }: { eng: CharacterEngine; nodes: string[]; bump: () => void }) {
  const targets = eng.freezeTargets(nodes);
  const on = targets.some((b) => eng.boneFreezeTick(b) != null), here = eng.currentTick();
  return (
    <Tool active={on} disabled={!targets.length} onClick={() => { eng.setBonesFrozen(targets, on ? null : here); bump(); }}
      title={on ? 'Unfreeze' : `Freeze from frame ${eng.frameOfTick(here)}`}><IcoPin /></Tool>
  );
}

function HoldDetail({ eng, nodes, bump }: { eng: CharacterEngine; nodes: string[]; bump: () => void }) {
  const targets = eng.freezeTargets(nodes);
  const frozen = targets.map((b) => eng.boneFreezeTick(b)).filter((t): t is number => t != null);
  if (!frozen.length) return null;
  const same = frozen.length === targets.length && frozen.every((t) => t === frozen[0]);
  const here = eng.currentTick(), atHere = same && eng.snapTick(here) === frozen[0];
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '0 6px 6px 12px', fontSize: 12, color: 'var(--muted)' }}>
      <span style={{ color: 'var(--accent-text)', display: 'grid' }}><IcoPin size={12} /></span>
      <span style={{ flex: 1 }}>{same ? `Frozen from frame ${eng.frameOfTick(frozen[0])}` : 'Frozen from mixed frames'}</span>
      {!atHere && <Tool onClick={() => { eng.setBonesFrozen(targets, here); bump(); }} title={`Freeze from frame ${eng.frameOfTick(here)} instead`}><IcoHere size={14} /></Tool>}
      <Tool active={eng.freezeChildrenOn()} onClick={() => { eng.setFreezeChildren(!eng.freezeChildrenOn()); bump(); }} title="Freeze attached parts too"><IcoTree size={14} /></Tool>
    </div>
  );
}

/** One hold the selected handle can make: name, state and the one action that applies now; the rest folds away. */
function LinkRow({ id, icon, name, nameTitle, state, stateTitle, on, action, warn, children }: {
  id: string; icon: ReactNode; name: string; nameTitle?: string; state: string; stateTitle?: string; on: boolean;
  action?: ReactNode; warn?: ReactNode; children?: ReactNode;
}) {
  const [o, toggle] = useSection(id, false);
  const m = useMobileUI(), more = Children.toArray(children).length > 0, open = o && more;
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: m ? 48 : 40 }}>
        <button type="button" onClick={more ? toggle : undefined} aria-expanded={more ? open : undefined} disabled={!more} title={nameTitle}
          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', background: 'none', border: 'none', cursor: more ? 'pointer' : 'default', color: 'var(--text)', textAlign: 'left', opacity: 1 }}>
          <span style={{ display: 'grid', color: on ? 'var(--text)' : 'var(--muted)', flexShrink: 0 }}>{icon}</span>
          <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{name}</span>
          <span title={stateTitle} style={{ fontSize: 11, color: on ? 'var(--text)' : 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{state}</span>
          {more && <span style={{ display: 'grid', color: 'var(--muted)', flexShrink: 0, marginLeft: 'auto' }}><IcoChevron size={12} rot={open ? 180 : 0} /></span>}
        </button>
        {action}
      </div>
      {warn}
      {open && <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 12 }}>{children}</div>}
    </div>
  );
}

const RowAction = ({ on, label, onClick, title, disabled }: { on: boolean; label: string; onClick: () => void; title: string; disabled?: boolean }) => (
  <span className="pz-rowact"><Tool disabled={disabled} onClick={onClick} title={title}>{on ? <IcoHandOpen size={14} /> : <IcoHandGrab size={14} />}{on ? 'Release' : label}</Tool></span>
);

const Line = ({ children }: { children: ReactNode }) => <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{children}</div>;
const Gap = () => <span style={{ flex: 1 }} />;
const BlendField = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => (
  <div style={{ width: 104 }} title="Frames to ease over"><ScrubField axis="Blend" value={value} step={0.2} wheelStep={1} unit="fr" min={0} max={30} onChange={(v) => onChange(Math.round(v))} /></div>
);
const Warn = ({ children }: { children: ReactNode }) => <div style={{ fontSize: 11, color: 'var(--warn)', lineHeight: 1.45, margin: '-4px 0 8px' }}>{children}</div>;
const ease = (w: number) => `Easing ${Math.round(w * 100)}%`;
const shortBy = (m: number) => m > 0.005 ? <Warn>{(m * 100).toFixed(1)} cm out of reach</Warn> : null;

function FollowSection({ eng, prop, bump }: { eng: CharacterEngine; prop: string; bump: () => void }) {
  const st = eng.followState(prop);
  if (!st) return null;
  const state = st.w >= 0.999 ? (st.stay ? 'Riding' : 'In hand') : st.w <= 0.001 ? (st.freeze ? 'Released, frozen' : 'Released') : ease(st.w);
  return (
    <LinkRow id="pose-row-follow" icon={<IcoSword size={14} />} name="Held item" nameTitle={st.label} state={state} on={st.held}
      action={<RowAction on={st.held} label="Pick up" onClick={() => { if (st.held ? eng.followLetGo(prop) : eng.followPickUp(prop)) bump(); }} title={st.held ? 'Release at this frame' : 'Pick up at this frame'} />}>
      <Line>
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>Then</span>
        <IconSegmented value={st.freeze ? 'freeze' : 'clip'} onChange={(v) => { eng.setFollowFreeze(prop, v === 'freeze'); bump(); }} options={[
          { id: 'clip', icon: <IcoPlay size={13} />, title: 'After release: moves with the clip' },
          { id: 'freeze', icon: <IcoSnow size={13} />, title: 'After release: stays put' },
        ]} />
        <Gap />
        <BlendField value={eng.followBlendFrames()} onChange={(v) => { eng.setFollowBlendFrames(v); bump(); }} />
        {st.has && <Tool onClick={() => { eng.removeFollowLane(prop); bump(); }} title="Follow for the whole clip"><IcoTrash size={14} /></Tool>}
      </Line>
    </LinkRow>
  );
}

function ContactSection({ eng, name, partner, bump }: { eng: CharacterEngine; name: string; partner: string; bump: () => void }) {
  const st = eng.contactState(name);
  const [pick, setPick] = useState('');
  if (!st) return null;
  const state = !st.has ? 'Off' : st.w >= 0.999 ? (st.targetLabel ?? 'Holding') : st.w <= 0.001 ? 'Released' : ease(st.w);
  const want = st.has ? st.target ?? '' : pick || st.options[0]?.bone || '';
  const options = st.target && !st.options.some((o) => o.bone === st.target) ? [{ bone: st.target, label: st.targetLabel ?? st.target, cm: -1 }, ...st.options] : st.options;
  return (
    <LinkRow id="pose-row-contact" icon={<IcoUsers size={14} />} name={partner} nameTitle={`Hold onto ${partner}`} state={state} on={st.holding}
      action={<RowAction on={st.holding} label="Hold" disabled={!st.holding && !want} onClick={() => { if (st.holding ? eng.contactOff(name) : eng.contactOn(name, want || undefined)) bump(); }} title={st.holding ? 'Release at this frame' : 'Hold from this frame'} />}
      warn={shortBy(st.short)}>
      <select value={want} onChange={(e) => { if (st.has) { if (eng.setContactTarget(name, e.target.value)) bump(); } else setPick(e.target.value); }}
        title={st.has ? 'Move the hold to another handle' : 'Handle to hold (nearest first)'} style={{ ...ui.field, width: '100%', height: 28, fontSize: 12, borderRadius: 6 }}>
        {options.map((o) => <option key={o.bone} value={o.bone}>{o.label}{o.cm >= 0 ? ` (${o.cm} cm)` : ''}</option>)}
      </select>
      <Line>
        <BlendField value={eng.gripBlendFrames()} onChange={(v) => { eng.setGripBlendFrames(v); bump(); }} />
        <Gap />
        <Tool active={eng.gripHereOnly()} onClick={() => { eng.setGripHereOnly(!eng.gripHereOnly()); bump(); }} title="Edit this frame only"><IcoFrame size={14} /></Tool>
        {st.has && <Tool onClick={() => { eng.removeContact(name); bump(); }} title="Remove this hold"><IcoTrash size={14} /></Tool>}
      </Line>
    </LinkRow>
  );
}

function GripSection({ eng, hand, bump, holdAll }: { eng: CharacterEngine; hand: string; bump: () => void; holdAll?: HoldAll | null }) {
  const st = eng.gripState(hand);
  const [holdOpen, setHoldOpen] = useState(false);
  if (!st) return null;
  const canHoldAll = !!holdAll && hand === 'Bip01_L_Hand';
  const state = st.blocked ? 'Taken' : !st.has ? 'Off' : st.w >= 0.999 ? 'On' : st.w <= 0.001 ? 'Released' : ease(st.w);
  const follow = (k: keyof typeof st.follow, label: string, title: string) => (
    <Tool key={k} active={st.follow[k]} onClick={() => { eng.setGripFollow(hand, { [k]: !st.follow[k] }); bump(); }} title={title}>{label}</Tool>
  );
  const adjust = (op: 'slide' | 'orbit' | 'offset' | 'roll', label: string, step: number, perPx: number, title: string) => (
    <GripScrub key={op} label={label} title={title} disabled={!st.holding}
      onBatch={(on) => eng.gripBatch(on)} onStep={(n) => { if (eng.adjustGrip(hand, op, n * step)) bump(); }} onDrag={(px) => { if (eng.adjustGrip(hand, op, px * perPx)) bump(); }} />
  );
  const deg = Math.PI / 180;
  return (
    <LinkRow id="pose-row-grip" icon={<IcoHandGrab size={14} />} name="Two-hand grip" nameTitle={st.item ? `Grip ${st.item} with both hands` : `Grip what the ${st.otherLabel} holds`}
      state={state} stateTitle={st.blocked ?? st.item ?? undefined} on={st.holding}
      action={st.blocked ? undefined : <RowAction on={st.holding} label="Grip" onClick={() => { if (st.holding ? eng.gripOff(hand) : eng.gripOn(hand)) bump(); }} title={st.holding ? 'Release at this frame' : st.has ? 'Grip the last spot again' : 'Grip for the whole clip'} />}
      warn={st.blocked ? null : shortBy(st.short)}>
      {!st.blocked && (<>{st.holding ? (<>
        <Line>
          <ToolGroup>
            {follow('x', 'X', 'Follow side to side')}
            {follow('y', 'Y', 'Follow up and down')}
            {follow('z', 'Z', 'Follow forward and back')}
            {follow('rot', 'Rot', 'Follow rotation')}
          </ToolGroup>
          <Gap />
          <Tool disabled={!st.item} onClick={() => { if (eng.snapGrip(hand)) bump(); }} title="Snap palm to item"><IcoMagnet size={14} /></Tool>
          <Tool active={eng.gripHereOnly()} onClick={() => { eng.setGripHereOnly(!eng.gripHereOnly()); bump(); }} title="Edit this frame only"><IcoFrame size={14} /></Tool>
        </Line>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {adjust('slide', 'Slide', 0.005, 0.0005, 'Slide along the dashed line')}
          {adjust('orbit', 'Around', 5 * deg, 0.6 * deg, 'Swing around the item')}
          {adjust('offset', 'Distance', 0.0025, 0.00025, 'Move closer or farther')}
          {adjust('roll', 'Roll', 5 * deg, 0.6 * deg, 'Roll the hand')}
        </div>
      </>) : st.has && (
        <Line><Tool onClick={() => { if (eng.gripOn(hand, true)) bump(); }} title="Grip where the hand is now"><IcoHere size={14} />Grip where the hand is</Tool></Line>
      )}
        {canHoldAll && st.holding && <Line><Tool onClick={() => setHoldOpen(true)} title="Hold the gun like this in every pose"><IcoSpread size={14} />Use on all poses</Tool></Line>}
        <Line>
          <BlendField value={eng.gripBlendFrames()} onChange={(v) => { eng.setGripBlendFrames(v); bump(); }} />
          <Gap />
          {st.has && <Tool onClick={() => { eng.removeGrip(hand); bump(); }} title="Remove grip"><IcoTrash size={14} /></Tool>}
        </Line>
      </>)}
      {holdOpen && holdAll && <HoldAllModal poses={holdAll.poses} onClose={() => setHoldOpen(false)} onRun={(mode, release) => { setHoldOpen(false); holdAll.run(mode, release); }} />}
    </LinkRow>
  );
}

/** A value control with no value: click the arrows to step, or drag the label sideways to scrub (one undo step per drag). */
function GripScrub({ label, title, disabled, onStep, onDrag, onBatch }: { label: string; title: string; disabled: boolean; onStep: (n: number) => void; onDrag: (px: number) => void; onBatch: (on: boolean) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const wheel = useWheelStep<HTMLDivElement>((s) => onStep(s.dir * (s.shift ? 4 : s.ctrl ? 0.25 : 1)), onBatch);
  const arrow = (dir: number, glyph: ReactNode) => (
    <button type="button" className="pz-tool" disabled={disabled} onClick={(e) => onStep(dir * (e.shiftKey ? 4 : e.ctrlKey ? 0.25 : 1))} title={`${title} (Shift bigger, Ctrl finer)`} style={{ height: 24, minWidth: 22, padding: 0 }}>{glyph}</button>
  );
  return (
    <div ref={wheel} data-wheel aria-disabled={disabled} className="pz-field" style={{ opacity: disabled ? 0.45 : 1, borderColor: drag != null ? 'var(--accent)' : undefined }}>
      {arrow(-1, <IcoChevron size={11} rot={90} />)}
      <div title={title} style={{ flex: 1, textAlign: 'center', fontSize: 12, color: 'var(--text)', cursor: disabled ? 'default' : 'ew-resize', userSelect: 'none', touchAction: 'none' }}
        onPointerDown={(e) => { if (disabled || e.button !== 0) return; (e.currentTarget as Element).setPointerCapture(e.pointerId); onBatch(true); setDrag(e.clientX); }}
        onPointerMove={(e) => { if (drag == null) return; const dx = e.clientX - drag; if (!dx) return; onDrag(dx * (e.shiftKey ? 4 : e.ctrlKey ? 0.25 : 1)); setDrag(e.clientX); }}
        onPointerUp={() => { if (drag != null) { setDrag(null); onBatch(false); } }}
        onLostPointerCapture={() => { if (drag != null) { setDrag(null); onBatch(false); } }}>{label}</div>
      {arrow(1, <IcoChevron size={11} rot={-90} />)}
    </div>
  );
}

/** Starts a new animation in the normal editing flow: a held pose to build on, a length, and a name to save it under. */
function NewAnimationModal({ clip, frame, idleName, unsaved, onClose, onCreate }: { clip: string | null; frame: number; idleName: string | null; unsaved: boolean; onClose: () => void; onCreate: (from: 'idle' | 'frame', frames: number, name: string) => void }) {
  const [from, setFrom] = useState<'idle' | 'frame'>(idleName ? 'idle' : 'frame');
  const [frames, setFrames] = useState(30);
  const [name, setName] = useState('New_Animation');
  const ok = name.trim().length > 0 && frames >= 2;
  const label: CSSProperties = { fontSize: 11, color: 'var(--muted)', margin: '12px 0 6px' };
  return (
    <ModalShell title="New animation" onClose={onClose}>
      <div style={{ ...label, marginTop: 0 }} title="Only your keys move the body">Start from</div>
      <Segmented value={from} onChange={setFrom} options={[
        { id: 'idle', label: idleName ? `Idle (${idleName})` : 'Idle', disabled: !idleName, title: idleName ? undefined : 'No idle animation' },
        { id: 'frame', label: `${clip ?? 'This clip'}, frame ${frame}` },
      ]} />
      <div style={{ display: 'flex', gap: 12 }}>
        <div style={{ flex: '0 0 120px' }}>
          <div style={label}>Length</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} title={`${(frames / 30).toFixed(1)} s at 30 fps`}>
            <input type="number" min={2} max={600} value={frames} onChange={(e) => setFrames(Math.max(2, Math.min(600, Math.round(Number(e.target.value) || 2))))} style={{ ...fieldStyle, flex: 'none', width: 64 }} />
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>frames</span>
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={label}>Name</div>
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && ok) onCreate(from, frames, name.trim()); }}
            style={{ ...fieldStyle, width: '100%' }} />
        </div>
      </div>
      {unsaved && <div style={{ fontSize: 11, color: 'var(--warn)', marginTop: 12 }} title="Save first to keep them">Unsaved edits in {clip} will be cleared</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <button className="secondary" onClick={onClose} style={secondaryBtn}>Cancel</button>
        <Tool primary disabled={!ok} onClick={() => onCreate(from, frames, name.trim())} title="Create">Create</Tool>
      </div>
    </ModalShell>
  );
}

export type HoldAll = { poses: number; run: (mode: 'spot' | 'shift', release: boolean) => void };

/** Carries the left hand's grip onto every pose in the session. */
function HoldAllModal({ poses, onClose, onRun }: { poses: number; onClose: () => void; onRun: (mode: 'spot' | 'shift', release: boolean) => void }) {
  const [mode, setMode] = useState<'spot' | 'shift'>('spot');
  const [release, setRelease] = useState(true);
  const label: CSSProperties = { fontSize: 11, color: 'var(--muted)', margin: '12px 0 6px' };
  return (
    <ModalShell title="Use on all poses" onClose={onClose}>
      <div style={{ ...label, marginTop: 0 }}>Each pose holds</div>
      <Segmented value={mode} onChange={setMode} options={[
        { id: 'spot', label: 'Same spot on the gun', title: 'Best for a foregrip' },
        { id: 'shift', label: 'Same change', title: 'Your change on top of each pose' },
      ]} />
      <div style={{ marginTop: 12 }}>
        <Switch on={release} onChange={setRelease} label="Let go where the game does" title="Reloads, shoves and vaults" />
      </div>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 12 }}>Poses you fixed by hand keep their grip.</div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <button className="secondary" onClick={onClose} style={secondaryBtn}>Cancel</button>
        <Tool primary onClick={() => onRun(mode, release)} title={`Apply to ${poses} poses`}>Apply to {poses}</Tool>
      </div>
    </ModalShell>
  );
}

const fieldStyle: CSSProperties = { flex: 1, minWidth: 0, height: 28, boxSizing: 'border-box', fontSize: 12, padding: '0 8px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' };
const secondaryBtn: CSSProperties = { height: 28, padding: '0 12px', fontSize: 12, borderRadius: 6 };

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = `modal-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <Dialog onClose={onClose} labelledBy={id} zIndex={450} style={{ width: 440, maxWidth: '92vw', maxHeight: '84vh', overflow: 'auto', padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span id={id} style={{ fontWeight: 600, fontSize: 14 }}>{title}</span>
          <IconBtn small onClick={onClose} title="Close"><IcoX /></IconBtn>
        </div>
        {children}
    </Dialog>
  );
}

function HelpModal({ onClose }: { onClose: () => void }) {
  const k = getSettings().keys;
  const row = (label: string, val: string) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 0', borderBottom: '1px solid var(--line)', fontSize: 12 }}>
      <span style={{ color: 'var(--text)' }}>{label}</span>
      <span style={{ color: 'var(--muted)', fontFamily: 'ui-monospace, monospace', whiteSpace: 'nowrap' }}>{val}</span>
    </div>
  );
  const dot = (c: string) => <span style={{ width: 9, height: 9, borderRadius: 999, background: c, display: 'inline-block', flexShrink: 0 }} />;
  const helpHead: CSSProperties = { fontSize: 11, fontWeight: 600, color: 'var(--muted)', margin: '12px 0 4px' };
  const legend = (c: string, text: string) => <li style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '4px 0' }}>{dot(c)}<span>{text}</span></li>;
  return (
    <ModalShell title="Pose editor" onClose={onClose}>
      <div style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.55 }}>
        <p style={{ margin: '0 0 8px' }}>Drag the colored handles to pose. Pose at another frame to add a key.</p>
        <div style={helpHead}>Handles</div>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: 13 }}>
          {legend('#5b8cff', 'Hands and feet: reach (IK)')}
          {legend('#ff3db1', 'Elbows and knees: bend direction')}
          {legend('#33cc99', 'Spine, chest, shoulders, head, fingers: aim and bend')}
          {legend('#cc66ff', 'Hips: move the whole body')}
          {legend('#ffb034', 'Held items')}
        </ul>
        <div style={helpHead}>Selecting and moving</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Shift-click to select several. Drag one to move all.</li>
          <li>Shift-drag to box select. Click empty space to deselect.</li>
          <li><b>G</b> moves, <b>R</b> rotates, then <b>X</b> / <b>Y</b> / <b>Z</b> locks the axis. Click or Enter confirms, Esc cancels.</li>
          <li>Scroll while dragging a handle to rotate it. R switches the axis.</li>
        </ul>
        <div style={helpHead}>Two-handed grips</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Select a hand and press <b>Grip</b> to hold the other hand's item, <b>Release</b> to stop.</li>
          <li>A gripping hand turns teal. Drag to slide, scroll or R to turn.</li>
        </ul>
        <div style={helpHead}>Reusing edits</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li><b>Copy</b> your edits, tick animations, then <b>Paste onto</b>. Shift-click ticks a range.</li>
          <li><b>Pose</b> holds the pose for the whole clip. <b>Timeline</b> stretches the keys to fit.</li>
          <li>Edits add to each clip's motion. <b>Undo</b> reverts the last paste.</li>
        </ul>
        <div style={helpHead}>Project</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Edits autosave to this browser as one project.</li>
          <li>Back it up as <b>.json</b> under Export, Project file.</li>
          <li>A project holds edits, not .x files.</li>
        </ul>
        <div style={helpHead}>Hotkeys</div>
        {row('Undo / Redo', `${bindLabel(k.undo)} / ${bindLabel(k.redo)}`)}
        {row('Save project', bindLabel(k.savePose))}
        {row('Save as new animation', bindLabel(k.saveAs))}
        {row('Copy / Paste keyframes', `${bindLabel(k.copyKeys)} / ${bindLabel(k.pasteKeys)}`)}
        {row('Delete selection', bindLabel(k.delete))}
        {row('Deselect / cancel', bindLabel(k.deselect))}
        {row('Select all handles or keys', `${bindLabel(k.selectAll)} / ${bindLabel(k.deselectAll)} to clear`)}
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 10, lineHeight: 1.5 }}>Change hotkeys, colors and camera controls in Settings.</div>
      </div>
    </ModalShell>
  );
}
