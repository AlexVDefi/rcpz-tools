import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getSettings, bindLabel } from './settings';
import type { CharacterEngine } from './render/character-engine';
import type { PoseEditor } from './usePoseEditor';
import { Chip, IconBtn, Menu, Panel, Section, Segmented, SliderRow, Switch, ui, useMobileUI } from './ui/Panel';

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
  const axis = ['X', 'Y', 'Z'];
  const auto = eng?.autoPoseState() ?? { on: false, ready: false, missing: true };
  const presetCount = Object.keys(posePresets).length;
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => { if (!confirmReset) return; const t = setTimeout(() => setConfirmReset(false), 4000); return () => clearTimeout(t); }, [confirmReset]);
  const other = primary ? mirrorOf(primary) : null;
  const keyed = !!eng && eng.hasBoneKeys(selectedBones), canMirror = !!other && keyed;
  const fieldH = mobile ? 40 : 28;
  const small = (on = true, primaryBtn = false): CSSProperties => ({ ...ui.btn(on, primaryBtn), flex: 'none', height: fieldH, padding: '0 10px', whiteSpace: 'nowrap' });
  const rowLabel: CSSProperties = { fontSize: 11.5, color: 'var(--muted)' };
  const roles = getSettings().nodes.colors;
  const footer = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <button className="secondary" onClick={requestSave} disabled={!savable} title="Save pose (Ctrl+S)" style={{ ...small(savable, savable && dirty), position: 'relative' }}>
        Save{dirty && savable && <span style={{ position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: 999, background: 'var(--sel)', border: '1.5px solid var(--well)' }} />}
      </button>
      <button className="secondary" onClick={requestSaveAs} disabled={!eng?.canEditClip()} title="Save as a new animation (Ctrl+Shift+S)" style={small(!!eng?.canEditClip())}>Save as…</button>
      <span style={{ flex: 1 }} />
      <Menu label="More" items={[
        { label: 'New animation…', onClick: () => setNewOpen(true) },
        { label: 'Export animations…', onClick: onExport },
        { label: 'Browse animations…', onClick: onBrowseAnims, badge: editedClips.length > 1 ? `${editedClips.length} edited` : undefined },
        { label: 'Saved poses…', onClick: () => setPosesOpen(true), badge: presetCount ? String(presetCount) : undefined },
      ]} />
    </div>
  );
  return (
    <Panel id="pose" title="Pose" sub={editState.clip} width={320} onClose={() => eng?.exitEditMode()} footer={footer}
      actions={<IconBtn small onClick={() => setHelpOpen(true)} title="Pose editor help"><IcoHelp /></IconBtn>}>
      {eng && (
        <div style={{ display: 'grid', gridTemplateColumns: '62px 1fr', alignItems: 'center', columnGap: 8, rowGap: 8, marginBottom: 14 }}>
          <span style={rowLabel}>Dragging</span>
          <Segmented value={auto.on ? 'auto' : 'limb'} onChange={(v) => { const on = v === 'auto'; rememberAutoPose(on); void eng.setAutoPose(on).then(bump); bump(); }}
            options={[{ id: 'auto', label: 'Auto pose', disabled: auto.missing, title: auto.missing ? 'Not trained on this machine: run tools/autopose/train_pairs.py' : undefined }, { id: 'limb', label: 'One limb' }]} />
          <span />
          <span style={{ ...ui.note, marginTop: -3 }}>{auto.missing ? 'Auto pose is not set up on this machine.' : auto.on ? (auto.ready ? 'The body follows the hand or foot you drag.' : 'Loading…') : 'Only the limb you drag moves.'}</span>
          <span style={rowLabel}>Show</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Chip on={eng.propNodesOn()} onChange={(v) => { eng.setPropNodes(v); bump(); }} label="Item nodes" title="Nodes on held items" />
            <Chip on={eng.fingerNodesOn()} onChange={(v) => { eng.setFingerNodes(v); bump(); }} label="Fingers" title="A node on each finger" />
            {eng.propNodesOn() && <Chip on={eng.propPivotCentreOn()} onChange={(v) => { eng.setPropPivotCentre(v); bump(); }} label="Turn items on centre" title="R turns a held item around its centre, not its handle" />}
          </div>
        </div>
      )}
      <Zone label="Selected" right={selectedBones.length > 1 ? <span style={rowLabel}>{selectedBones.length} bones</span> : undefined}>
        <select value={primary ?? ''} onChange={(e) => { if (e.target.value) { eng?.selectBone(e.target.value); bump(); } }} aria-label="Selected bone"
          style={{ ...ui.field, width: '100%', height: fieldH, fontSize: mobile ? 14 : 12.5, marginBottom: 8 }}>
          {!primary && <option value="">Nothing selected</option>}
          {[...editState.bones, ...selectedBones.filter((b) => !editState.bones.includes(b))].map((b) => <option key={b} value={b}>{boneLabel(b)}{[edited.has(b) && 'edited', eng?.boneFreezeTick(b) != null && 'held'].filter(Boolean).map((t) => `  · ${t}`).join('')}</option>)}
        </select>
        {primary && cur && eng ? (<>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            <button className="secondary" onClick={() => { eng.resetBones(selectedBones.length ? selectedBones : [primary]); bump(); }} title="Back to the animation's own pose" style={small(edited.has(primary))}>Reset</button>
            <button className="secondary" disabled={!canMirror} onClick={() => { eng.copyBones(); eng.pasteMirror(); bump(); }} title={canMirror ? `Copy this onto the ${boneLabel(other!).toLowerCase()}, mirrored` : other ? 'Pose this bone first' : 'No matching bone on the other side'} style={small(canMirror)}>
              {other ? `Mirror to ${other.includes('_L_') ? 'left' : 'right'}` : 'Mirror'}
            </button>
            <button className="secondary" disabled={!keyed} onClick={() => { eng.copyBones(); bump(); }} title={keyed ? "Copy this bone's keys" : 'Pose this bone first'} style={small(keyed)}>Copy</button>
            <button className="secondary" disabled={!clip} onClick={() => { eng.pasteBones(); bump(); }} title={clip ? `Paste ${clip} copied bone${clip === 1 ? '' : 's'}` : 'Copy a bone first'} style={small(!!clip)}>Paste</button>
          </div>
          <HoldRow eng={eng} nodes={selectedBones} bump={bump} />
          {eng.followPropFor(primary) && <FollowSection eng={eng} prop={eng.followPropFor(primary)!} bump={bump} />}
          {eng.gripHandFor(primary) && <GripSection eng={eng} hand={eng.gripHandFor(primary)!} bump={bump} />}
          {eng.contactFor(primary) && eng.pairPartnerName() && <ContactSection eng={eng} name={eng.contactFor(primary)!} partner={eng.pairPartnerName()!} bump={bump} />}
          <Section id="pose-finetune" label="Fine-tune" defaultOpen={false}>
            <div style={{ ...rowLabel, margin: '0 0 2px' }}>Rotation (degrees)</div>
            {[0, 1, 2].map((i) => <SliderRow key={`r${i}`} label={axis[i]} value={cur.euler[i]} min={-180} max={180} step={1} onChange={(v) => setRot(i, v)} />)}
            <div style={{ ...rowLabel, margin: '8px 0 2px' }}>Offset (metres)</div>
            {[0, 1, 2].map((i) => <SliderRow key={`p${i}`} label={axis[i]} value={cur.pos[i]} min={-0.5} max={0.5} step={0.005} digits={3} onChange={(v) => setPos(i, v)} />)}
          </Section>
        </>) : (
          <div style={{ ...ui.note, marginBottom: 4 }}>
            Drag a node on the body to pose it, or click one to edit it here.
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px 10px', marginTop: 9 }}>
              {([['ik', 'Hands, feet'], ['pole', 'Elbows, knees'], ['aim', 'Spine, shoulders, head'], ['move', 'Hips']] as const).map(([r, l]) => (
                <span key={r} style={{ display: 'flex', alignItems: 'center', gap: 7 }}><span style={{ width: 9, height: 9, borderRadius: 999, background: roles[r] }} />{l}</span>
              ))}
            </div>
          </div>
        )}
      </Zone>
      {eng && (
        <Zone label="This animation" right={<span style={rowLabel}>{edited.size ? `${edited.size} bone${edited.size === 1 ? '' : 's'} edited` : 'no edits yet'}</span>}>
          <button className="secondary" disabled={!copyable} onClick={() => { eng.copyNodeEdits(); bump(); onBrowseAnims(); }} title={copyable ? 'Pick the animations to paste these edits onto' : 'No edits to copy'}
            style={{ ...small(!!copyable), width: '100%' }}>Copy edits to other animations…</button>
          {xfer && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11, color: 'var(--muted)' }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${xfer.nodes.map((n) => n.label).join(', ')} from ${xfer.clip}`}>
                Ready to paste: <span style={{ color: 'var(--text)' }}>{xfer.nodes.map((n) => n.label).join(', ')}</span>
              </span>
              <IconBtn small onClick={() => { eng.clearNodeXfer(); bump(); }} title="Forget the copied edits"><IcoX /></IconBtn>
            </div>
          )}
          <button className="secondary" disabled={!edited.size} onClick={() => { if (!confirmReset) { setConfirmReset(true); return; } setConfirmReset(false); eng.clearBoneEdits(); bump(); }}
            style={{ ...small(edited.size > 0), width: '100%', marginTop: 6, ...(confirmReset ? { border: '1px solid var(--danger)', color: 'var(--danger)' } : null) }}>
            {confirmReset ? `Click again to reset ${edited.size} bone${edited.size === 1 ? '' : 's'}` : 'Reset all edits…'}
          </button>
        </Zone>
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

function FollowSection({ eng, prop, bump }: { eng: CharacterEngine; prop: string; bump: () => void }) {
  const st = eng.followState(prop);
  if (!st) return null;
  const btn = (on = true): CSSProperties => ui.btn(on);
  const mode = (freeze: boolean, label: string, title: string) => (
    <button key={label} className="secondary" title={title} onClick={() => { eng.setFollowFreeze(prop, freeze); bump(); }}
      style={{ flex: 1, padding: '4px 0', fontSize: 11, borderRadius: 6, border: `1px solid ${st.freeze === freeze ? 'var(--teal)' : 'var(--line)'}`, background: 'var(--panel)', color: st.freeze === freeze ? 'var(--teal)' : 'var(--text)', cursor: 'pointer' }}>{label}</button>
  );
  const status = st.w >= 0.999 ? (st.stay ? 'Riding the hand where it was picked up' : 'Following the hand') : st.w <= 0.001 ? (st.freeze ? 'Let go: frozen where released' : 'Let go: keeps the clip’s motion') : `Easing ${Math.round(st.w * 100)}%`;
  return (
    <Section id="pose-follow" label="Prop follows hand">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flexShrink: 0, background: 'var(--teal)', opacity: st.held ? 1 : 0.35 }} />
            <span style={{ color: 'var(--text)' }}>{status}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}>{st.label}</span>
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            <button className="secondary" disabled={!st.held} onClick={() => { if (eng.followLetGo(prop)) bump(); }} style={btn(st.held)}
              title="Let go at this frame">Let go</button>
            <button className="secondary" disabled={st.held} onClick={() => { if (eng.followPickUp(prop)) bump(); }} style={btn(!st.held)}
              title="Pick up at this frame">Pick up</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 10.5, color: 'var(--muted)' }}>
            <span title="How many frames to ease over">Blend</span>
            <input type="number" min={0} max={30} value={eng.followBlendFrames()} onChange={(e) => { eng.setFollowBlendFrames(Number(e.target.value)); bump(); }}
              style={{ width: 40, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }} />
            <span>frames</span>
            <span style={{ flex: 1 }} />
            {st.has && <span role="button" onClick={() => { eng.removeFollowLane(prop); bump(); }} title="Follow the hand for the whole clip" style={{ cursor: 'pointer', color: 'var(--muted)', textDecoration: 'underline' }}>remove</span>}
          </div>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '9px 0 4px' }}>{st.held ? 'Next let go' : 'This let go'}</div>
          <div style={{ display: 'flex', gap: 4 }}>
            {mode(false, 'Keep clip motion', 'Play the clip’s prop motion after letting go')}
            {mode(true, 'Freeze', 'Stay put, move only where you key it')}
          </div>
          <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 7, lineHeight: 1.5 }}>
            Key the prop freely while it's let go.
          </div>
        </div>
    </Section>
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

function Zone({ label, right, children }: { label: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div style={{ borderTop: '1px solid var(--line)', margin: '0 -12px', padding: '10px 12px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={ui.label}>{label}</span><span style={{ flex: 1 }} />{right}
      </div>
      {children}
    </div>
  );
}

/** Stops the animation moving the selection from a frame on; the bones' own keys still move them. */
function HoldRow({ eng, nodes, bump }: { eng: CharacterEngine; nodes: string[]; bump: () => void }) {
  const targets = eng.freezeTargets(nodes);
  if (!targets.length) return null;
  const frozen = targets.map((b) => eng.boneFreezeTick(b)).filter((t): t is number => t != null);
  const on = frozen.length > 0, same = frozen.length === targets.length && frozen.every((t) => t === frozen[0]);
  const here = eng.currentTick(), hereFrame = eng.frameOfTick(here), atHere = same && eng.snapTick(here) === frozen[0];
  return (
    <div style={{ margin: '12px 0 4px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Switch on={on} onChange={(v) => { eng.setBonesFrozen(targets, v ? here : null); bump(); }} title="The animation stops moving it from that frame on. Your own keys still move it."
          label={on ? (same ? `Held still from frame ${eng.frameOfTick(frozen[0])}` : 'Held still (mixed frames)') : `Hold still from frame ${hereFrame}`} />
        <span style={{ flex: 1 }} />
        {on && !atHere && <button type="button" onClick={() => { eng.setBonesFrozen(targets, here); bump(); }} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap' }}>from frame {hereFrame}</button>}
      </div>
      {on && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7, marginLeft: 36, fontSize: 11.5, color: 'var(--muted)', cursor: 'pointer' }} title="Fingers, or arms off the chest">
          <input type="checkbox" checked={eng.freezeChildrenOn()} onChange={(e) => { eng.setFreezeChildren(e.target.checked); bump(); }} style={{ margin: 0, accentColor: 'var(--accent)' }} />
          Also hold the bones below it
        </label>
      )}
    </div>
  );
}

function ContactSection({ eng, name, partner, bump }: { eng: CharacterEngine; name: string; partner: string; bump: () => void }) {
  const st = eng.contactState(name);
  const [pick, setPick] = useState('');
  if (!st) return null;
  const btn = (on = true): CSSProperties => ui.btn(on);
  const status = !st.has ? 'Not holding' : st.w >= 0.999 ? `Holding ${st.targetLabel}` : st.w <= 0.001 ? 'Let go here' : `Easing ${Math.round(st.w * 100)}%`;
  const want = st.has ? st.target ?? '' : pick || st.options[0]?.bone || '';
  const options = st.target && !st.options.some((o) => o.bone === st.target) ? [{ bone: st.target, label: st.targetLabel ?? st.target, cm: -1 }, ...st.options] : st.options;
  return (
    <Section id="pose-contact" label={`Hold onto ${partner}`}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flexShrink: 0, background: st.has ? 'var(--warn)' : 'transparent', opacity: st.holding ? 1 : 0.35, border: st.has ? 'none' : '1px solid var(--line)' }} />
            <span style={{ color: 'var(--text)' }}>{status}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
            <span style={{ fontSize: 10.5, color: 'var(--muted)', width: 36 }}>Bone</span>
            <select value={want} onChange={(e) => { if (st.has) { if (eng.setContactTarget(name, e.target.value)) bump(); } else setPick(e.target.value); }}
              title={st.has ? 'Move the hold to another bone' : 'Nearest first'}
              style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '3px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }}>
              {options.map((o) => <option key={o.bone} value={o.bone}>{o.label}{o.cm >= 0 ? ` (${o.cm} cm)` : ''}</option>)}
            </select>
          </div>
          {st.short > 0.005 && <div style={{ fontSize: 10.5, color: 'var(--warn)', lineHeight: 1.45, marginBottom: 6 }}>Out of reach by {(st.short * 100).toFixed(1)} cm</div>}
          <div style={{ display: 'flex', gap: 5 }}>
            <button className="secondary" disabled={st.holding || !want} onClick={() => { if (eng.contactOn(name, want || undefined)) bump(); }} style={btn(!st.holding && !!want)}
              title="Hold from this frame">Hold here</button>
            <button className="secondary" disabled={!st.holding} onClick={() => { if (eng.contactOff(name)) bump(); }} style={btn(st.holding)}
              title="Let go at this frame">Let go</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 10.5, color: 'var(--muted)' }}>
            <span title="Frames to ease over">Blend</span>
            <input type="number" min={0} max={30} value={eng.gripBlendFrames()} onChange={(e) => { eng.setGripBlendFrames(Number(e.target.value)); bump(); }}
              style={{ width: 40, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }} />
            <span>frames</span>
            <span style={{ flex: 1 }} />
            {st.has && <span role="button" onClick={() => { eng.removeContact(name); bump(); }} title="Remove this hold" style={{ cursor: 'pointer', color: 'var(--muted)', textDecoration: 'underline' }}>remove</span>}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7, fontSize: 11, color: 'var(--text)', cursor: 'pointer' }}
            title="Drags key only this frame">
            <input type="checkbox" checked={eng.gripHereOnly()} onChange={(e) => { eng.setGripHereOnly(e.target.checked); bump(); }} style={{ accentColor: 'var(--accent)' }} />
            This frame only
          </label>

        </div>
    </Section>
  );
}

function GripSection({ eng, hand, bump }: { eng: CharacterEngine; hand: string; bump: () => void }) {
  const st = eng.gripState(hand);
  if (!st) return null;
  const btn = (on = true): CSSProperties => ui.btn(on);
  const status = !st.has ? 'Not gripping' : st.w >= 0.999 ? 'Holding on' : st.w <= 0.001 ? 'Let go here' : `Easing ${Math.round(st.w * 100)}%`;
  const follow = (k: keyof typeof st.follow, label: string, title: string) => (
    <button key={k} className="secondary" title={title} disabled={!st.has} onClick={() => { eng.setGripFollow(hand, { [k]: !st.follow[k] }); bump(); }}
      style={{ flex: 1, padding: '4px 0', fontSize: 11, borderRadius: 6, border: `1px solid ${st.follow[k] && st.has ? 'var(--teal)' : 'var(--line)'}`, background: 'var(--panel)', color: !st.has ? 'var(--muted)' : st.follow[k] ? 'var(--teal)' : 'var(--text)', cursor: st.has ? 'pointer' : 'default' }}>{label}</button>
  );
  const adjust = (op: 'slide' | 'orbit' | 'offset' | 'roll', label: string, step: number, perPx: number, title: string) => (
    <GripScrub key={op} label={label} title={title} disabled={!st.holding}
      onBatch={(on) => eng.gripBatch(on)} onStep={(n) => { if (eng.adjustGrip(hand, op, n * step)) bump(); }} onDrag={(px) => { if (eng.adjustGrip(hand, op, px * perPx)) bump(); }} />
  );
  const deg = Math.PI / 180;
  return (
    <Section id="pose-grip" label="Grip the other hand’s item">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flexShrink: 0, background: st.has ? 'var(--teal)' : 'transparent', opacity: st.holding ? 1 : 0.35, border: st.has ? 'none' : '1px solid var(--line)' }} />
            <span style={{ color: 'var(--text)' }}>{status}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }} title={st.item ?? undefined}>{st.item ?? `nothing in the ${st.otherLabel}`}</span>
          </div>
          {!st.blocked && st.short > 0.005 && <div style={{ fontSize: 10.5, color: 'var(--warn)', lineHeight: 1.45, marginBottom: 6 }}>Out of reach by {(st.short * 100).toFixed(1)} cm. Slide the grip closer or bring the item in.</div>}
          {st.blocked ? <div style={{ fontSize: 10.5, color: 'var(--warn)', lineHeight: 1.45 }}>{st.blocked}</div> : (<>
            <div style={{ display: 'flex', gap: 5 }}>
              <button className="secondary" disabled={st.holding} onClick={() => { if (eng.gripOn(hand)) bump(); }} style={btn(!st.holding)}
                title={st.has ? 'Grab again on the last held spot' : 'Hold the item for the whole clip'}>Grip</button>
              <button className="secondary" disabled={st.holding || !st.has} onClick={() => { if (eng.gripOn(hand, true)) bump(); }} style={btn(!st.holding && st.has)}
                title="Grab again where the hand is now">Grip here</button>
              <button className="secondary" disabled={!st.holding} onClick={() => { if (eng.gripOff(hand)) bump(); }} style={btn(st.holding)}
                title="Let go at this frame">Release</button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 10.5, color: 'var(--muted)' }}>
              <span title="How many frames to ease over">Blend</span>
              <input type="number" min={0} max={30} value={eng.gripBlendFrames()} onChange={(e) => { eng.setGripBlendFrames(Number(e.target.value)); bump(); }}
                style={{ width: 40, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }} />
              <span>frames</span>
              <span style={{ flex: 1 }} />
              {st.has && <span role="button" onClick={() => { eng.removeGrip(hand); bump(); }} title="Remove this hand's grip" style={{ cursor: 'pointer', color: 'var(--muted)', textDecoration: 'underline' }}>remove</span>}
            </div>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '9px 0 4px' }}>Follow the item's</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {follow('x', 'Side', 'Follow side to side')}
              {follow('y', 'Up/down', 'Follow up and down')}
              {follow('z', 'Fwd/back', 'Follow forward and back')}
              {follow('rot', 'Rotation', 'Turn the hand with the item')}
            </div>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', margin: '9px 0 4px' }}>Place the hand on it</div>
            {adjust('slide', 'Slide along', 0.005, 0.0005, 'Slide along the dashed line')}
            {adjust('orbit', 'Around', 5 * deg, 0.6 * deg, 'Swing the hand around the item')}
            {adjust('offset', 'Closer/farther', 0.0025, 0.00025, 'Move toward or away from the item')}
            {adjust('roll', 'Roll', 5 * deg, 0.6 * deg, 'Roll the hand in place')}
            <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
              <button className="secondary" disabled={!st.holding || !st.item} onClick={() => { if (eng.snapGrip(hand)) bump(); }} style={btn(st.holding && !!st.item)} title="Put the palm on the item">Snap to surface</button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7, fontSize: 11, color: 'var(--text)', cursor: 'pointer' }}
              title="Edit this frame only, not the whole hold">
              <input type="checkbox" checked={eng.gripHereOnly()} onChange={(e) => { eng.setGripHereOnly(e.target.checked); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              This frame only
            </label>
            <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 7, lineHeight: 1.5 }}>
              Drag the hand node to slide the grip. Scroll or R turns it.
            </div>
          </>)}
        </div>
    </Section>
  );
}

/** A value control with no value: click the arrows to step, or drag the label sideways to scrub (one undo step per drag). */
function GripScrub({ label, title, disabled, onStep, onDrag, onBatch }: { label: string; title: string; disabled: boolean; onStep: (n: number) => void; onDrag: (px: number) => void; onBatch: (on: boolean) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const arrow = (dir: number, glyph: string) => (
    <button className="secondary" disabled={disabled} onClick={(e) => onStep(dir * (e.shiftKey ? 4 : e.ctrlKey ? 0.25 : 1))} title={`${title} (Shift bigger, Ctrl finer)`}
      style={{ width: 24, padding: '2px 0', fontSize: 11, borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: disabled ? 'var(--muted)' : 'var(--text)', cursor: disabled ? 'default' : 'pointer' }}>{glyph}</button>
  );
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 4, opacity: disabled ? 0.5 : 1 }}>
      {arrow(-1, '‹')}
      <span title={title} style={{ flex: 1, textAlign: 'center', fontSize: 11, padding: '3px 0', borderRadius: 5, border: `1px dashed ${drag != null ? 'var(--teal)' : 'var(--line)'}`, color: 'var(--text)', cursor: disabled ? 'default' : 'ew-resize', userSelect: 'none', touchAction: 'none' }}
        onPointerDown={(e) => { if (disabled || e.button !== 0) return; (e.currentTarget as Element).setPointerCapture(e.pointerId); onBatch(true); setDrag(e.clientX); }}
        onPointerMove={(e) => { if (drag == null) return; const dx = e.clientX - drag; if (!dx) return; onDrag(dx * (e.shiftKey ? 4 : e.ctrlKey ? 0.25 : 1)); setDrag(e.clientX); }}
        onPointerUp={() => { if (drag != null) { setDrag(null); onBatch(false); } }}
        onLostPointerCapture={() => { if (drag != null) { setDrag(null); onBatch(false); } }}>
        {label}
      </span>
      {arrow(1, '›')}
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
const IcoX = () => <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>;
