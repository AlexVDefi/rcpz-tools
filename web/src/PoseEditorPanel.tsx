import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getSettings, bindLabel } from './settings';
import type { CharacterEngine } from './render/character-engine';
import type { PoseEditor } from './usePoseEditor';
import { IconBtn, IconMenu, IconSegmented, Panel, ScrubField, Section, Segmented, Tool, ToolGroup, ui, useMobileUI, useSection } from './ui/Panel';
import { IcoAutoPose, IcoBookmark, IcoChevron, IcoCopy, IcoExport, IcoFingers, IcoFrame, IcoHandGrab, IcoHandOpen, IcoHere, IcoItemNodes, IcoLibrary, IcoLimb, IcoMagnet, IcoMirror, IcoMore, IcoMove, IcoNewAnim, IcoPaste, IcoPin, IcoPivot, IcoPlay, IcoReset, IcoSave, IcoSaveAs, IcoSliders, IcoSnow, IcoSpread, IcoTarget, IcoTrash, IcoTree, IcoX } from './ui/icons';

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
  onNewAnimation: (from: 'idle' | 'frame', frames: number, name: string) => void;
  idleName: string | null;
  bump: () => void;
};

export function PoseEditorPanel({ pose, engine, editState, selectedBones, boneTick, onBrowseAnims, onExport, onNewAnimation, idleName, bump }: PoseEditorPanelProps) {
  const [newOpen, setNewOpen] = useState(false);
  void boneTick; // read fresh after each setBoneEdit
  const eng = engine;
  const [helpOpen, setHelpOpen] = useState(false);
  const [tuneOpen, toggleTune] = useSection('pose-transform', false);
  const mobile = useMobileUI();
  useEffect(() => { if (eng && autoPoseRemembered() && !eng.autoPoseState().on) void eng.setAutoPose(true).then(bump); }, [eng]);
  const { posePresets, setPosesOpen, requestSave, requestSaveAs, commitSave, saveAsMode, setSaveAsMode, saveOpen, setSaveOpen, saveName, setSaveName, dirty } = pose;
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
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{editState.clip}</span>
      {edited.size > 0 && <span title={`${plural(edited.size, 'bone')} edited`} style={{ flex: 'none', fontSize: 10, fontWeight: 700, color: 'var(--sel)', padding: '1px 6px', borderRadius: 999, background: 'rgba(255,210,63,.12)' }}>{edited.size}</span>}
    </span>
  );
  const footer = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <Tool primary disabled={!savable} onClick={requestSave} title={`Save (${bindLabel(k.savePose)})`}>
        <IcoSave size={14} />Save{dirty && savable && <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--sel)', marginLeft: 1 }} />}
      </Tool>
      <Tool disabled={!eng?.canEditClip()} onClick={requestSaveAs} title={`Save as a new animation (${bindLabel(k.saveAs)})`}><IcoSaveAs /></Tool>
      <span style={{ flex: 1 }} />
      <Tool onClick={() => setNewOpen(true)} title="New animation"><IcoNewAnim /></Tool>
      <Tool onClick={onExport} title="Export animations"><IcoExport /></Tool>
      <Tool danger={confirmReset} disabled={!edited.size} title={confirmReset ? `Click again to reset ${plural(edited.size, 'bone')}` : 'Reset all edits'}
        onClick={() => { if (!confirmReset) { setConfirmReset(true); return; } setConfirmReset(false); eng?.clearBoneEdits(); bump(); }}><IcoTrash /></Tool>
      <IconMenu icon={<IcoMore />} title="More" items={[
        { label: 'Copy edits to other animations', icon: <IcoSpread size={14} />, disabled: !copyable, onClick: () => { eng?.copyNodeEdits(); bump(); onBrowseAnims(); } },
        { label: 'Browse animations', icon: <IcoLibrary size={14} />, onClick: onBrowseAnims, badge: editedClips.length > 1 ? `${editedClips.length} edited` : undefined },
        { label: 'Saved poses', icon: <IcoBookmark size={14} />, onClick: () => setPosesOpen(true), badge: presetCount ? String(presetCount) : undefined },
      ]} />
    </div>
  );
  return (
    <Panel id="pose" title="Pose" sub={sub} width={312} onClose={() => eng?.exitEditMode()} footer={footer}
      actions={<IconBtn small onClick={() => setHelpOpen(true)} title="Pose editor help"><IcoHelp /></IconBtn>}>
      {eng && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
          <IconSegmented value={auto.on ? 'auto' : 'limb'} onChange={(v) => { const on = v === 'auto'; rememberAutoPose(on); void eng.setAutoPose(on).then(bump); bump(); }} options={[
            { id: 'auto', icon: <IcoAutoPose size={14} />, label: 'Auto', disabled: auto.missing, title: auto.missing ? 'Auto pose is not trained on this machine' : auto.ready || !auto.on ? 'Auto pose: the body follows the hand or foot you drag' : 'Auto pose (loading)' },
            { id: 'limb', icon: <IcoLimb size={14} />, label: 'Limb', title: 'One limb: only the limb you drag moves' },
          ]} />
          <span style={{ flex: 1 }} />
          <ToolGroup>
            <Tool active={eng.propNodesOn()} onClick={() => { eng.setPropNodes(!eng.propNodesOn()); bump(); }} title="Nodes on held items"><IcoItemNodes /></Tool>
            {eng.propNodesOn() && <Tool active={eng.propPivotCentreOn()} onClick={() => { eng.setPropPivotCentre(!eng.propPivotCentreOn()); bump(); }} title="Turn held items around their centre"><IcoPivot /></Tool>}
            <Tool active={eng.fingerNodesOn()} onClick={() => { eng.setFingerNodes(!eng.fingerNodesOn()); bump(); }} title="Finger nodes"><IcoFingers /></Tool>
          </ToolGroup>
        </div>
      )}
      {primary && cur && eng ? (<>
        <div style={{ borderRadius: 11, background: 'rgba(255,255,255,.03)', border: '1px solid var(--line)', overflow: 'hidden' }}>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8, padding: '9px 11px 7px' }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flex: 'none', background: edited.has(primary) ? 'var(--sel)' : 'transparent', border: edited.has(primary) ? 'none' : '1px solid var(--muted)' }} title={edited.has(primary) ? 'Edited' : 'Not edited'} />
            {selectedBones.length > 1 && <span title={selectedBones.map(boneLabel).join(', ')} style={{ flex: 'none', fontSize: mobile ? 15 : 13.5, fontWeight: 600, color: 'var(--text)' }}>{selectedBones.length} nodes</span>}
            <span style={{ flex: '0 1 auto', minWidth: 0, fontSize: selectedBones.length > 1 ? 12 : mobile ? 15 : 13.5, fontWeight: selectedBones.length > 1 ? 500 : 600, color: selectedBones.length > 1 ? 'var(--muted)' : 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{boneLabel(primary)}</span>
            <span style={{ flex: 'none', color: 'var(--muted)', display: 'grid' }}><IcoChevron size={12} /></span>
            <span style={{ flex: 1 }} />
            <select value={primary} onChange={(e) => { if (e.target.value) { eng.selectBone(e.target.value); bump(); } }} aria-label="Selected bone" title="Switch bone"
              style={{ position: 'absolute', inset: 0, width: '100%', opacity: 0, cursor: 'pointer' }}>
              {[...editState.bones, ...selectedBones.filter((b) => !editState.bones.includes(b))].map((b) => <option key={b} value={b}>{boneLabel(b)}{[edited.has(b) && 'edited', eng.boneFreezeTick(b) != null && 'held'].filter(Boolean).map((t) => `  · ${t}`).join('')}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '0 6px 6px' }}>
            <Tool disabled={!edited.has(primary)} onClick={() => { eng.resetBones(selectedBones.length ? selectedBones : [primary]); bump(); }} title="Reset to the animation's own pose"><IcoReset /></Tool>
            <Tool disabled={!canMirror} onClick={() => { eng.copyBones(); eng.pasteMirror(); bump(); }} title={canMirror ? `Mirror onto the ${boneLabel(other!).toLowerCase()}` : other ? 'Mirror (pose this bone first)' : 'Mirror (no matching bone)'}><IcoMirror /></Tool>
            <Tool disabled={!keyed} onClick={() => { eng.copyBones(); bump(); }} title={keyed ? 'Copy keys' : 'Copy keys (pose this bone first)'}><IcoCopy /></Tool>
            <Tool disabled={!clip} onClick={() => { eng.pasteBones(); bump(); }} title={clip ? `Paste ${plural(clip, 'copied bone')}` : 'Paste (copy a bone first)'}><IcoPaste /></Tool>
            <HoldTool eng={eng} nodes={selectedBones} bump={bump} />
            <span style={{ flex: 1 }} />
            <Tool active={tuneOpen} onClick={toggleTune} title="Exact rotation and offset"><IcoSliders /></Tool>
          </div>
          <HoldDetail eng={eng} nodes={selectedBones} bump={bump} />
          {tuneOpen && (
            <div style={{ display: 'grid', gridTemplateColumns: '18px repeat(3, 1fr)', alignItems: 'center', gap: 5, padding: '8px 10px 10px', borderTop: '1px solid var(--line)' }}>
              <span title="Rotation (degrees)" style={{ color: 'var(--muted)', display: 'grid' }}><IcoReset size={13} /></span>
              {[0, 1, 2].map((i) => <ScrubField key={`r${i}`} axis={'XYZ'[i]} value={cur.euler[i]} step={0.5} unit="°" min={-180} max={180} onChange={(v) => setRot(i, v)} />)}
              <span title="Offset (metres)" style={{ color: 'var(--muted)', display: 'grid' }}><IcoMove size={13} /></span>
              {[0, 1, 2].map((i) => <ScrubField key={`p${i}`} axis={'XYZ'[i]} value={cur.pos[i]} step={0.002} digits={3} min={-0.5} max={0.5} onChange={(v) => setPos(i, v)} />)}
            </div>
          )}
        </div>
        {eng.followPropFor(primary) && <FollowSection eng={eng} prop={eng.followPropFor(primary)!} bump={bump} />}
        {eng.gripHandFor(primary) && <GripSection eng={eng} hand={eng.gripHandFor(primary)!} bump={bump} />}
        {eng.contactFor(primary) && eng.pairPartnerName() && <ContactSection eng={eng} name={eng.contactFor(primary)!} partner={eng.pairPartnerName()!} bump={bump} />}
      </>) : eng && (
        <div style={{ padding: '16px 10px 14px', borderRadius: 10, border: '1px dashed var(--line)', textAlign: 'center' }}>
          <div style={{ display: 'inline-grid', placeItems: 'center', width: 34, height: 34, borderRadius: 999, background: 'rgba(91,140,255,.12)', color: '#a9c1ff', marginBottom: 8 }}><IcoTarget size={16} /></div>
          <div style={{ fontSize: 12.5, color: 'var(--text)', fontWeight: 600 }}>Pick a node on the body</div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>Drag it to pose, or press {bindLabel(k.selectAll)} for all</div>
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, padding: '6px 6px 6px 10px', borderRadius: 9, background: 'rgba(91,140,255,.1)', border: '1px solid rgba(91,140,255,.28)', fontSize: 11.5 }}>
          <span style={{ color: '#a9c1ff', display: 'grid' }}><IcoSpread size={13} /></span>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text)' }} title={`${xfer.nodes.map((n) => n.label).join(', ')} from ${xfer.clip}`}>{xfer.nodes.map((n) => n.label).join(', ')}</span>
          <Tool onClick={() => { eng.clearNodeXfer(); bump(); }} title="Forget the copied edits"><IcoX /></Tool>
        </div>
      )}
      {saveOpen && (
        <ModalShell title={saveAsMode ? 'Save as new animation' : 'Save pose'} onClose={() => { setSaveOpen(false); setSaveAsMode(false); }}>
          <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 10 }}>{saveAsMode ? <>Saves a copy under a new name. You keep editing the copy.{posePresets[saveName.trim()] ? <b style={{ color: 'var(--text)' }}> This name is taken and will be replaced.</b> : null}</> : 'Saved in this browser. Open it later from saved poses.'}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="pose name" autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter' && saveName.trim()) commitSave(saveName.trim()); }}
              style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', fontSize: 13, padding: '8px 10px', borderRadius: 6, border: '1px solid var(--line)', background: '#14141a', color: 'var(--text)' }} />
            <button disabled={!saveName.trim()} onClick={() => commitSave(saveName.trim())}
              style={{ padding: '8px 18px', fontSize: 13, borderRadius: 6, border: `1px solid ${saveName.trim() ? 'var(--accent)' : 'var(--line)'}`, background: saveName.trim() ? 'var(--accent)' : 'var(--panel)', color: saveName.trim() ? '#fff' : 'var(--muted)', cursor: saveName.trim() ? 'pointer' : 'default' }}>Save</button>
          </div>
        </ModalShell>
      )}
      {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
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
      title={on ? 'Stop holding still' : `Hold still from frame ${eng.frameOfTick(here)}: the animation stops moving it, your keys still do`}><IcoPin /></Tool>
  );
}

function HoldDetail({ eng, nodes, bump }: { eng: CharacterEngine; nodes: string[]; bump: () => void }) {
  const targets = eng.freezeTargets(nodes);
  const frozen = targets.map((b) => eng.boneFreezeTick(b)).filter((t): t is number => t != null);
  if (!frozen.length) return null;
  const same = frozen.length === targets.length && frozen.every((t) => t === frozen[0]);
  const here = eng.currentTick(), atHere = same && eng.snapTick(here) === frozen[0];
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '0 6px 6px 12px', fontSize: 11.5, color: 'var(--muted)' }}>
      <span style={{ color: '#a9c1ff', display: 'grid' }}><IcoPin size={12} /></span>
      <span style={{ flex: 1 }}>{same ? `Held from frame ${eng.frameOfTick(frozen[0])}` : 'Held from mixed frames'}</span>
      {!atHere && <Tool onClick={() => { eng.setBonesFrozen(targets, here); bump(); }} title={`Hold from frame ${eng.frameOfTick(here)} instead`}><IcoHere size={14} /></Tool>}
      <Tool active={eng.freezeChildrenOn()} onClick={() => { eng.setFreezeChildren(!eng.freezeChildrenOn()); bump(); }} title="Also hold the bones below it (fingers, or arms off the chest)"><IcoTree size={14} /></Tool>
    </div>
  );
}

function Status({ color, on, text, meta }: { color: string; on: boolean; text: string; meta?: string | null }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, marginBottom: 8 }}>
      <span style={{ width: 7, height: 7, borderRadius: 999, flexShrink: 0, background: on ? color : 'transparent', border: on ? 'none' : '1px solid var(--muted)' }} />
      <span style={{ color: 'var(--text)', fontWeight: 600 }}>{text}</span>
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', color: 'var(--muted)' }} title={meta ?? undefined}>{meta}</span>
    </div>
  );
}

function Blend({ value, onChange, onRemove, removeTitle }: { value: number; onChange: (v: number) => void; onRemove?: () => void; removeTitle: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
      <div style={{ width: 118 }} title="Frames to ease over"><ScrubField axis="Blend" value={value} step={0.2} unit="fr" min={0} max={30} onChange={(v) => onChange(Math.round(v))} /></div>
      <span style={{ flex: 1 }} />
      {onRemove && <Tool onClick={onRemove} title={removeTitle}><IcoTrash size={14} /></Tool>}
    </div>
  );
}

const Warn = ({ children }: { children: ReactNode }) => <div style={{ fontSize: 11, color: 'var(--warn)', lineHeight: 1.45, margin: '-2px 0 8px' }}>{children}</div>;

function FollowSection({ eng, prop, bump }: { eng: CharacterEngine; prop: string; bump: () => void }) {
  const st = eng.followState(prop);
  if (!st) return null;
  const status = st.w >= 0.999 ? (st.stay ? 'Riding the hand' : 'Following the hand') : st.w <= 0.001 ? (st.freeze ? 'Let go, frozen' : 'Let go, clip motion') : `Easing ${Math.round(st.w * 100)}%`;
  return (
    <Section id="pose-follow" label="Prop follows hand">
      <Status color="var(--teal)" on={st.held} text={status} meta={st.label} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <ToolGroup>
          <Tool disabled={!st.held} onClick={() => { if (eng.followLetGo(prop)) bump(); }} title="Let go at this frame"><IcoHandOpen size={14} />Let go</Tool>
          <Tool disabled={st.held} onClick={() => { if (eng.followPickUp(prop)) bump(); }} title="Pick up at this frame"><IcoHandGrab size={14} />Pick up</Tool>
        </ToolGroup>
        <span style={{ flex: 1 }} />
        <IconSegmented value={st.freeze ? 'freeze' : 'clip'} onChange={(v) => { eng.setFollowFreeze(prop, v === 'freeze'); bump(); }} options={[
          { id: 'clip', icon: <IcoPlay size={13} />, title: `${st.held ? 'Next' : 'This'} let go keeps the clip's prop motion` },
          { id: 'freeze', icon: <IcoSnow size={13} />, title: `${st.held ? 'Next' : 'This'} let go freezes the prop where it was released (key it freely)` },
        ]} />
      </div>
      <Blend value={eng.followBlendFrames()} onChange={(v) => { eng.setFollowBlendFrames(v); bump(); }} onRemove={st.has ? () => { eng.removeFollowLane(prop); bump(); } : undefined} removeTitle="Follow the hand for the whole clip" />
    </Section>
  );
}

function ContactSection({ eng, name, partner, bump }: { eng: CharacterEngine; name: string; partner: string; bump: () => void }) {
  const st = eng.contactState(name);
  const [pick, setPick] = useState('');
  if (!st) return null;
  const status = !st.has ? 'Not holding' : st.w >= 0.999 ? `Holding ${st.targetLabel}` : st.w <= 0.001 ? 'Let go here' : `Easing ${Math.round(st.w * 100)}%`;
  const want = st.has ? st.target ?? '' : pick || st.options[0]?.bone || '';
  const options = st.target && !st.options.some((o) => o.bone === st.target) ? [{ bone: st.target, label: st.targetLabel ?? st.target, cm: -1 }, ...st.options] : st.options;
  return (
    <Section id="pose-contact" label={`Hold onto ${partner}`}>
      <Status color="var(--warn)" on={st.holding} text={status} />
      <select value={want} onChange={(e) => { if (st.has) { if (eng.setContactTarget(name, e.target.value)) bump(); } else setPick(e.target.value); }}
        title={st.has ? 'Move the hold to another bone' : 'Bone to hold, nearest first'} style={{ ...ui.field, width: '100%', height: 28, fontSize: 12, marginBottom: 8, borderRadius: 7 }}>
        {options.map((o) => <option key={o.bone} value={o.bone}>{o.label}{o.cm >= 0 ? ` (${o.cm} cm)` : ''}</option>)}
      </select>
      {st.short > 0.005 && <Warn>Out of reach by {(st.short * 100).toFixed(1)} cm</Warn>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <ToolGroup>
          <Tool disabled={st.holding || !want} onClick={() => { if (eng.contactOn(name, want || undefined)) bump(); }} title="Hold from this frame"><IcoHandGrab size={14} />Hold</Tool>
          <Tool disabled={!st.holding} onClick={() => { if (eng.contactOff(name)) bump(); }} title="Let go at this frame"><IcoHandOpen size={14} />Let go</Tool>
        </ToolGroup>
        <span style={{ flex: 1 }} />
        <Tool active={eng.gripHereOnly()} onClick={() => { eng.setGripHereOnly(!eng.gripHereOnly()); bump(); }} title="Drags key only this frame"><IcoFrame size={14} /></Tool>
      </div>
      <Blend value={eng.gripBlendFrames()} onChange={(v) => { eng.setGripBlendFrames(v); bump(); }} onRemove={st.has ? () => { eng.removeContact(name); bump(); } : undefined} removeTitle="Remove this hold" />
    </Section>
  );
}

function GripSection({ eng, hand, bump }: { eng: CharacterEngine; hand: string; bump: () => void }) {
  const st = eng.gripState(hand);
  if (!st) return null;
  const status = !st.has ? 'Not gripping' : st.w >= 0.999 ? 'Holding on' : st.w <= 0.001 ? 'Let go here' : `Easing ${Math.round(st.w * 100)}%`;
  const follow = (k: keyof typeof st.follow, label: string, title: string) => (
    <Tool key={k} active={st.has && st.follow[k]} disabled={!st.has} onClick={() => { eng.setGripFollow(hand, { [k]: !st.follow[k] }); bump(); }} title={title}>{label}</Tool>
  );
  const adjust = (op: 'slide' | 'orbit' | 'offset' | 'roll', label: string, step: number, perPx: number, title: string) => (
    <GripScrub key={op} label={label} title={title} disabled={!st.holding}
      onBatch={(on) => eng.gripBatch(on)} onStep={(n) => { if (eng.adjustGrip(hand, op, n * step)) bump(); }} onDrag={(px) => { if (eng.adjustGrip(hand, op, px * perPx)) bump(); }} />
  );
  const deg = Math.PI / 180;
  return (
    <Section id="pose-grip" label="Two-handed grip">
      <Status color="var(--teal)" on={st.holding} text={status} meta={st.item ?? `nothing in the ${st.otherLabel}`} />
      {!st.blocked && st.short > 0.005 && <Warn>Out of reach by {(st.short * 100).toFixed(1)} cm. Slide the grip closer or bring the item in.</Warn>}
      {st.blocked ? <Warn>{st.blocked}</Warn> : (<>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <ToolGroup>
            <Tool disabled={st.holding} onClick={() => { if (eng.gripOn(hand)) bump(); }} title={st.has ? 'Grab again on the last held spot' : 'Hold the item for the whole clip'}><IcoHandGrab size={14} />Grip</Tool>
            <Tool disabled={st.holding || !st.has} onClick={() => { if (eng.gripOn(hand, true)) bump(); }} title="Grab again where the hand is now"><IcoHere size={14} /></Tool>
            <Tool disabled={!st.holding} onClick={() => { if (eng.gripOff(hand)) bump(); }} title="Let go at this frame"><IcoHandOpen size={14} />Release</Tool>
          </ToolGroup>
          <span style={{ flex: 1 }} />
          <Tool disabled={!st.holding || !st.item} onClick={() => { if (eng.snapGrip(hand)) bump(); }} title="Put the palm on the item"><IcoMagnet size={14} /></Tool>
          <Tool active={eng.gripHereOnly()} onClick={() => { eng.setGripHereOnly(!eng.gripHereOnly()); bump(); }} title="Edit this frame only, not the whole hold"><IcoFrame size={14} /></Tool>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
          <span style={{ fontSize: 11, color: 'var(--muted)', width: 40 }} title="Which of the item's moves the hand follows">Follow</span>
          <ToolGroup>
            {follow('x', 'X', 'Follow side to side')}
            {follow('y', 'Y', 'Follow up and down')}
            {follow('z', 'Z', 'Follow forward and back')}
            {follow('rot', 'Rot', 'Turn the hand with the item')}
          </ToolGroup>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginTop: 8 }}>
          {adjust('slide', 'Slide', 0.005, 0.0005, 'Slide along the dashed line')}
          {adjust('orbit', 'Around', 5 * deg, 0.6 * deg, 'Swing the hand around the item')}
          {adjust('offset', 'Distance', 0.0025, 0.00025, 'Move toward or away from the item')}
          {adjust('roll', 'Roll', 5 * deg, 0.6 * deg, 'Roll the hand in place')}
        </div>
        <Blend value={eng.gripBlendFrames()} onChange={(v) => { eng.setGripBlendFrames(v); bump(); }} onRemove={st.has ? () => { eng.removeGrip(hand); bump(); } : undefined} removeTitle="Remove this hand's grip" />
      </>)}
    </Section>
  );
}

/** A value control with no value: click the arrows to step, or drag the label sideways to scrub (one undo step per drag). */
function GripScrub({ label, title, disabled, onStep, onDrag, onBatch }: { label: string; title: string; disabled: boolean; onStep: (n: number) => void; onDrag: (px: number) => void; onBatch: (on: boolean) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const arrow = (dir: number, glyph: ReactNode) => (
    <button type="button" className="pz-tool" disabled={disabled} onClick={(e) => onStep(dir * (e.shiftKey ? 4 : e.ctrlKey ? 0.25 : 1))} title={`${title} (Shift bigger, Ctrl finer)`} style={{ height: 24, minWidth: 22, padding: 0 }}>{glyph}</button>
  );
  return (
    <div className="pz-field" style={{ opacity: disabled ? 0.45 : 1, borderColor: drag != null ? 'var(--teal)' : undefined }}>
      {arrow(-1, <IcoChevron size={11} rot={90} />)}
      <div title={title} style={{ flex: 1, textAlign: 'center', fontSize: 11.5, color: 'var(--text)', cursor: disabled ? 'default' : 'ew-resize', userSelect: 'none', touchAction: 'none' }}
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
  const label: CSSProperties = { fontSize: 11.5, color: 'var(--muted)', margin: '12px 0 6px' };
  return (
    <ModalShell title="New animation" onClose={onClose}>
      <div style={{ ...ui.note, fontSize: 12 }}>Starts from a held pose. Only your keys move the body, then save and export it like any edited animation.</div>
      <div style={label}>Start from</div>
      <Segmented value={from} onChange={setFrom} options={[
        { id: 'idle', label: idleName ? `Idle (${idleName})` : 'Idle', disabled: !idleName, title: idleName ? undefined : 'No idle animation found' },
        { id: 'frame', label: `${clip ?? 'This clip'}, frame ${frame}` },
      ]} />
      <div style={{ display: 'flex', gap: 14 }}>
        <div style={{ flex: '0 0 120px' }}>
          <div style={label}>Length</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="number" min={2} max={600} value={frames} onChange={(e) => setFrames(Math.max(2, Math.min(600, Math.round(Number(e.target.value) || 2))))} style={{ ...ui.field, width: 64, fontSize: 13, padding: '6px 8px' }} />
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>frames</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>{(frames / 30).toFixed(1)} s at 30 fps</div>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={label}>Name</div>
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && ok) onCreate(from, frames, name.trim()); }}
            style={{ ...ui.field, width: '100%', boxSizing: 'border-box', fontSize: 13, padding: '6px 8px' }} />
        </div>
      </div>
      {unsaved && <div style={{ fontSize: 11.5, color: 'var(--warn)', marginTop: 12, lineHeight: 1.5 }}>{clip} has unsaved edits. Starting over clears them, so save first if you want to keep them.</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <button className="secondary" onClick={onClose} style={{ ...ui.btn(true), flex: 'none', padding: '8px 14px' }}>Cancel</button>
        <button disabled={!ok} onClick={() => onCreate(from, frames, name.trim())} style={{ ...ui.btn(ok, true), flex: 'none', padding: '8px 18px' }}>Create</button>
      </div>
    </ModalShell>
  );
}

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 450, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 440, maxWidth: '92vw', maxHeight: '84vh', overflow: 'auto', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>{title}</span>
          <span role="button" onClick={onClose} title="Close" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px', fontSize: 15 }}>✕</span>
        </div>
        {children}
      </div>
    </div>
  );
}

function HelpModal({ onClose }: { onClose: () => void }) {
  const k = getSettings().keys;
  const row = (label: string, val: string) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--line)', fontSize: 12.5 }}>
      <span style={{ color: 'var(--text)' }}>{label}</span>
      <span style={{ color: 'var(--muted)', fontFamily: 'ui-monospace, monospace', whiteSpace: 'nowrap' }}>{val}</span>
    </div>
  );
  const dot = (c: string) => <span style={{ width: 9, height: 9, borderRadius: 999, background: c, display: 'inline-block', flexShrink: 0 }} />;
  const legend = (c: string, text: string) => <li style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '3px 0' }}>{dot(c)}<span>{text}</span></li>;
  return (
    <ModalShell title="Pose editor" onClose={onClose}>
      <div style={{ fontSize: 12.5, color: 'var(--text)', lineHeight: 1.55 }}>
        <p style={{ margin: '0 0 8px' }}>Drag the colored handles to pose. Scrub the timeline and pose again to add a key.</p>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '12px 0 4px' }}>Handles</div>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: 12.5 }}>
          {legend('#5b8cff', 'Hands and feet: reach (IK)')}
          {legend('#ff3db1', 'Elbows and knees: bend direction')}
          {legend('#33cc99', 'Spine, chest, shoulders, head, fingers: aim and bend')}
          {legend('#cc66ff', 'Hips: move the whole body')}
          {legend('#ffb034', 'Prop nodes: held items')}
        </ul>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '14px 0 4px' }}>Handling</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Shift-click to select several, then drag one to move them all.</li>
          <li>Shift-drag on empty space to box select. Click empty space to deselect.</li>
          <li><b>G</b> moves, <b>R</b> rotates, then <b>X</b> / <b>Y</b> / <b>Z</b> locks the axis. Click or Enter confirms, Esc cancels.</li>
          <li>Scroll while dragging a node to rotate it. R switches the axis.</li>
        </ul>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '14px 0 4px' }}>Two-handed grips</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Select a hand and press <b>Grip</b> to hold the item in the other hand. <b>Release</b> lets go.</li>
          <li>A holding hand turns teal. Drag it to slide the grip, scroll or R to turn it.</li>
        </ul>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '14px 0 4px' }}>Reusing edits</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li><b>Copy</b> the nodes you changed, then <b>Paste onto animations</b> and tick the targets. Shift-click ticks a range.</li>
          <li><b>Pose offset</b> holds the pose for the whole clip. <b>Full timeline</b> stretches the keys to fit.</li>
          <li>Edits stack on top of each clip's own motion. <b>Undo</b> reverts the last paste.</li>
        </ul>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '14px 0 4px' }}>Project</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>All your edits autosave to this browser as one project.</li>
          <li>Save it as <b>.json</b> from the animations browser to back it up or move it.</li>
          <li>A project holds edits, not .x files. Export those separately.</li>
        </ul>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '14px 0 4px' }}>Hotkeys</div>
        {row('Undo / Redo', `${bindLabel(k.undo)} / ${bindLabel(k.redo)}`)}
        {row('Save pose', bindLabel(k.savePose))}
        {row('Save as new animation', bindLabel(k.saveAs))}
        {row('Copy / Paste keyframes', `${bindLabel(k.copyKeys)} / ${bindLabel(k.pasteKeys)}`)}
        {row('Delete selection', bindLabel(k.delete))}
        {row('Deselect / cancel', bindLabel(k.deselect))}
        {row('Select all nodes (over the view) or keys (over the timeline)', `${bindLabel(k.selectAll)} / ${bindLabel(k.deselectAll)} to clear`)}
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 10, lineHeight: 1.5 }}>Change hotkeys, colors and camera controls in Settings.</div>
      </div>
    </ModalShell>
  );
}

const IcoHelp = () => <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx={12} cy={12} r={10} /><path d="M9.6 9.3a2.5 2.5 0 0 1 4.6 1.3c0 1.7-2.1 1.8-2.5 3.2" /><path d="M12 17.2h.01" /></svg>;
