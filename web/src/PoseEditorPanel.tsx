import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getSettings, bindLabel } from './settings';
import type { CharacterEngine } from './render/character-engine';
import type { PoseEditor } from './usePoseEditor';
import { PhysicsSection } from './physics/PhysicsSection';

const AUTO_POSE_KEY = 'pz-auto-pose';
const autoPoseRemembered = () => { try { return localStorage.getItem(AUTO_POSE_KEY) === '1'; } catch { return false; } };
const rememberAutoPose = (on: boolean) => { try { localStorage.setItem(AUTO_POSE_KEY, on ? '1' : '0'); } catch { /* a per-viewer convenience only */ } };

type PoseEditorPanelProps = {
  pose: PoseEditor;
  engine: CharacterEngine | null;
  editState: { clip: string | null; bones: string[] };
  selectedBones: string[];
  boneSearch: string;
  isMobile: boolean;
  bottomBarH: number;
  boneTick: number;         // re-read engine values after each edit
  onBrowseAnims: () => void; // open the animations browser (bulk node-edit paste)
  onExport: () => void;      // open the save & bulk-export modal
  bump: () => void;
};

export function PoseEditorPanel({ pose, engine, editState, selectedBones, boneSearch, isMobile, bottomBarH, boneTick, onBrowseAnims, onExport, bump }: PoseEditorPanelProps) {
  void boneTick; // read fresh after each setBoneEdit
  const eng = engine;
  const [panelCollapsed, setPanelCollapsed] = useState(false); // chevron collapses the panel to just its header
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => { if (eng && autoPoseRemembered() && !eng.autoPoseState().on) void eng.setAutoPose(true).then(bump); }, [eng]);
  const { collapsed, setCollapsed, posePresets, setPosesOpen, requestSave, requestSaveAs, commitSave, saveAsMode, setSaveAsMode, saveOpen, setSaveOpen, saveName, setSaveName, dirty } = pose;
  const primary = selectedBones.length ? selectedBones[selectedBones.length - 1] : null;
  const cur = primary && eng ? eng.boneEditOf(primary) : null;
  const edited = new Set(eng?.editedBoneNames() || []);
  const retimed = (eng?.lengthScaleOf() ?? 1) !== 1 || (eng?.clipEndOf() ?? null) !== null || (eng?.freezeAtOf() ?? null) !== null; // clip retimed/trimmed even without bone edits
  const savable = edited.size > 0 || retimed || !!eng?.hasCurrentEdits();
  const clip = eng?.clipboardSize() ?? 0;
  const editedClips = eng?.editedClips() ?? []; // all clips (this session) that carry edits
  const copyable = eng?.copyableNodeCount() ?? 0;  // nodes a Copy would take (the selection, else every edited node)
  const xfer = eng?.nodeXferInfo() ?? null;        // what the cross-clip node clipboard holds
  const bones = editState.bones.filter((b) => b.toLowerCase().includes(boneSearch.toLowerCase()));
  const secLabel: CSSProperties = { fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 };
  const setRot = (i: number, v: number) => { if (!primary || !cur) return; const eu = [...cur.euler] as [number, number, number]; eu[i] = v; eng!.setBoneEdit(primary, eu, cur.pos); bump(); };
  const setPos = (i: number, v: number) => { if (!primary || !cur) return; const p = [...cur.pos] as [number, number, number]; p[i] = v; eng!.setBoneEdit(primary, cur.euler, p); bump(); };
  const axis = ['X', 'Y', 'Z'];
  const secHead = (id: string, label: string) => (
    <div onClick={() => setCollapsed((c) => ({ ...c, [id]: !c[id] }))} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', userSelect: 'none' }} title={collapsed[id] ? 'Expand' : 'Collapse'}>
      <span style={{ fontSize: 8, color: 'var(--muted)', display: 'inline-block', width: 9, transform: collapsed[id] ? 'rotate(-90deg)' : 'none', transition: 'transform .12s' }}>{'▼'}</span>
      <span style={{ ...secLabel, marginBottom: 0 }}>{label}</span>
    </div>
  );
  return (
    <div style={{ position: 'absolute', right: isMobile ? 6 : 12, top: isMobile ? 48 : 54, bottom: (panelCollapsed || isMobile) ? undefined : bottomBarH + 20, width: isMobile ? 'min(320px, calc(100% - 12px))' : 300, maxHeight: isMobile ? '82%' : undefined, overflowY: 'auto', overflowX: 'hidden', background: '#0e0e13f2', border: '1px solid var(--line)', borderRadius: 8, padding: 10, boxShadow: '0 12px 34px -14px rgba(0,0,0,.7)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: panelCollapsed ? 0 : 8 }}>
        <span style={{ fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Editing {editState.clip}</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
          <button className="secondary" onClick={() => setHelpOpen(true)} title="Help and hotkeys" aria-label="Pose editor help" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, width: 22, height: 22, borderRadius: 6, border: '1px solid var(--line)' }}>
            <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx={12} cy={12} r={10} /><path d="M9.6 9.3a2.5 2.5 0 0 1 4.6 1.3c0 1.7-2.1 1.8-2.5 3.2" /><path d="M12 17.2h.01" /></svg>
          </button>
          <button className="secondary" onClick={() => setPanelCollapsed((v) => !v)} title={panelCollapsed ? 'Expand panel' : 'Collapse panel'} aria-label={panelCollapsed ? 'Expand panel' : 'Collapse panel'} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, width: 22, height: 22, borderRadius: 6, border: '1px solid var(--line)' }}>
            <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" style={{ transform: panelCollapsed ? 'none' : 'rotate(180deg)', transition: 'transform .15s' }}><path d="M6 9l6 6 6-6" /></svg>
          </button>
          <span role="button" onClick={() => eng?.exitEditMode()} title="Exit pose editing" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px' }}>✕</span>
        </span>
      </div>
      {!panelCollapsed && (<>
      {eng && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 9 }}>
          <span style={{ fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginRight: 1 }}>Nodes</span>
          <IconToggle active={eng.propNodesOn()} onClick={() => { eng.setPropNodes(!eng.propNodesOn()); bump(); }} title="Show prop nodes"><IcoSword /></IconToggle>
          <IconToggle active={eng.propPivotCentreOn()} onClick={() => { eng.setPropPivotCentre(!eng.propPivotCentreOn()); bump(); }} title={eng.propPivotCentreOn() ? 'R turns held item around its center' : 'R turns held item around its prop node'}><IcoPivot /></IconToggle>
          <IconToggle active={eng.fingerNodesOn()} onClick={() => { eng.setFingerNodes(!eng.fingerNodesOn()); bump(); }} title="Show finger nodes"><IcoHand /></IconToggle>
          <button className="secondary" aria-pressed={eng.autoPoseState().on} disabled={eng.autoPoseState().missing} onClick={() => { const on = !eng.autoPoseState().on; rememberAutoPose(on); void eng.setAutoPose(on).then(bump); bump(); }}
            title={eng.autoPoseState().missing ? 'Not trained on this machine: run tools/autopose/train_pairs.py' : eng.autoPoseState().on && !eng.autoPoseState().ready ? 'Loading' : 'Drag a hand or foot and the body follows'}
            style={{ height: 22, padding: '0 7px', fontSize: 10.5, borderRadius: 6, border: `1px solid ${eng.autoPoseState().on ? 'var(--accent)' : 'var(--line)'}`, background: eng.autoPoseState().on ? 'var(--accent)' : 'var(--panel)', color: eng.autoPoseState().on ? '#fff' : 'var(--text)' }}>Auto pose</button>
          <span style={{ flex: 1 }} />
          <IconAction onClick={onExport} title="Save & export animations"><IcoDownload /></IconAction>
          <span style={{ position: 'relative', display: 'inline-flex' }}>
            <IconAction onClick={requestSave} disabled={!savable} title={dirty && savable ? 'Save pose, unsaved changes (Ctrl+S)' : 'Save pose (Ctrl+S)'}><IcoSave /></IconAction>
            <IconAction onClick={requestSaveAs} disabled={!eng?.canEditClip()} title="Save as new animation (Ctrl+Shift+S)"><IcoSaveAs /></IconAction>
            {dirty && savable && <span title="Unsaved changes" style={{ position: 'absolute', top: -2, right: -2, width: 7, height: 7, borderRadius: 999, background: '#ffd23f', border: '1px solid #0e0e13', pointerEvents: 'none' }} />}
          </span>
          <IconAction onClick={onBrowseAnims} title="Browse animations" label={editedClips.length > 1 ? String(editedClips.length) : undefined}><IcoStack /></IconAction>
          <IconAction onClick={() => setPosesOpen(true)} title="Browse saved poses" label={Object.keys(posePresets).length ? String(Object.keys(posePresets).length) : undefined}><IcoBookmark /></IconAction>
        </div>
      )}
      <div style={{ borderTop: '1px solid var(--line)', marginTop: 8, paddingTop: 8 }}>
        {secHead('bones', 'Bones')}
        {!collapsed.bones && <div style={{ maxHeight: 168, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 6, marginTop: 6 }}>
        {bones.map((b) => {
          const sel = selectedBones.includes(b), ft = eng?.boneFreezeTick(b) ?? null;
          return (
            <div key={b} onClick={(e) => (e.shiftKey ? eng?.toggleBone(b) : eng?.selectBone(b))}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', fontSize: 11.5, cursor: 'pointer', background: sel ? 'var(--accent)' : 'transparent', color: sel ? '#fff' : 'var(--text)' }}>
              <span style={{ width: 6, height: 6, borderRadius: 999, flexShrink: 0, background: edited.has(b) ? '#33cc66' : 'transparent', border: edited.has(b) ? 'none' : '1px solid var(--line)' }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.replace(/^Bip01_?/, '')}</span>
              {ft != null && eng && <span title={`Frozen from frame ${eng.frameOfTick(ft)}`} style={{ marginLeft: 'auto', flexShrink: 0, fontSize: 9.5, fontWeight: 600, padding: '0 5px', borderRadius: 4, color: sel ? '#fff' : FROST, border: `1px solid ${sel ? 'rgba(255,255,255,.6)' : 'rgba(150,230,255,.5)'}` }}>frozen</span>}
            </div>
          );
        })}
        {!bones.length && <div style={{ padding: 8, fontSize: 11, color: 'var(--muted)' }}>no bones match</div>}
      </div>}
      </div>
      {primary && cur ? (
        <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 11.5, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{primary.replace(/^Bip01_?/, '')}{selectedBones.length > 1 ? ` (+${selectedBones.length - 1})` : ''}</span>
            <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
              <button className="secondary" title="Copy bone keys" onClick={() => { eng?.copyBones(); bump(); }} style={{ padding: '3px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)' }}>copy</button>
              <button className="secondary" title={clip ? `Paste ${clip} copied bone${clip === 1 ? '' : 's'}` : 'Copy a bone first'} disabled={!clip} onClick={() => { eng?.pasteBones(); bump(); }} style={{ padding: '3px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)', opacity: clip ? 1 : 0.5, cursor: clip ? 'pointer' : 'default' }}>paste</button>
              <button className="secondary" title={clip ? 'Paste mirrored to the other side' : 'Copy a bone first'} disabled={!clip} onClick={() => { eng?.pasteMirror(); bump(); }} style={{ padding: '3px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)', opacity: clip ? 1 : 0.5, cursor: clip ? 'pointer' : 'default' }}>paste L/R</button>
              <button className="secondary" onClick={() => { eng?.resetBones([primary]); bump(); }} style={{ padding: '3px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)' }}>reset</button>
            </div>
          </div>
          {eng && eng.followPropFor(primary) && <FollowSection eng={eng} prop={eng.followPropFor(primary)!} open={!collapsed.follow} head={secHead('follow', 'Prop follows hand')} bump={bump} />}
          {eng && eng.gripHandFor(primary) && <GripSection eng={eng} hand={eng.gripHandFor(primary)!} open={!collapsed.grip} head={secHead('grip', 'Grip the other hand’s item')} bump={bump} />}
          {eng && eng.contactFor(primary) && eng.pairPartnerName() && <ContactSection eng={eng} name={eng.contactFor(primary)!} open={!collapsed.contact} head={secHead('contact', `Hold onto ${eng.pairPartnerName()}`)} bump={bump} />}
          {eng && <FreezeSection eng={eng} nodes={selectedBones} open={!collapsed.freeze} head={secHead('freeze', 'Freeze')} bump={bump} />}
          {secHead('transform', 'Transform')}
          {!collapsed.transform && (<>
          <div style={{ ...secLabel, marginTop: 6 }}>Rotation (deg)</div>
          {[0, 1, 2].map((i) => (
            <div key={`r${i}`} style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
              <span style={{ width: 12, fontSize: 11, color: 'var(--muted)' }}>{axis[i]}</span>
              <input type="range" min={-180} max={180} step={1} value={cur.euler[i]} onChange={(e) => setRot(i, Number(e.target.value))} style={{ flex: 1, minWidth: 0, accentColor: '#5b8cff' }} />
              <input type="number" value={Math.round(cur.euler[i])} onChange={(e) => setRot(i, Number(e.target.value))} style={{ width: 48, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }} />
            </div>
          ))}
          <div style={{ ...secLabel, marginTop: 8 }}>Offset</div>
          {[0, 1, 2].map((i) => (
            <div key={`p${i}`} style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
              <span style={{ width: 12, fontSize: 11, color: 'var(--muted)' }}>{axis[i]}</span>
              <input type="range" min={-0.5} max={0.5} step={0.005} value={cur.pos[i]} onChange={(e) => setPos(i, Number(e.target.value))} style={{ flex: 1, minWidth: 0, accentColor: '#5b8cff' }} />
              <input type="number" step={0.01} value={Number(cur.pos[i].toFixed(3))} onChange={(e) => setPos(i, Number(e.target.value))} style={{ width: 48, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }} />
            </div>
          ))}
          </>)}
        </div>
      ) : (
        <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 8 }}>Click a joint or bone to select it.</div>
      )}
      {eng && (
        <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 8 }}>
          <PhysicsSection eng={eng} open={!collapsed.physics} head={secHead('physics', 'Physics')} bump={bump} />
        </div>
      )}
      {eng && (
        <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 8 }}>
          {secHead('xfer', 'Reuse on other animations')}
          {!collapsed.xfer && (<>
            <button className="secondary" disabled={!copyable} onClick={() => { eng.copyNodeEdits(); bump(); }}
              title={copyable ? undefined : 'No edits to copy'}
              style={{ width: '100%', marginTop: 6, padding: '6px 10px', fontSize: 11.5, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: copyable ? 'var(--text)' : 'var(--muted)', cursor: copyable ? 'pointer' : 'default', opacity: copyable ? 1 : 0.55 }}>
              Copy {selectedBones.length ? 'selected' : 'edited'} node{copyable === 1 ? '' : 's'}{copyable ? ` (${copyable})` : ''}
            </button>
            {xfer && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7, fontSize: 10.5, color: 'var(--muted)' }}>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${xfer.nodes.map((n) => n.label).join(', ')} from ${xfer.clip}`}>
                  <b style={{ color: '#33cc66' }}>{xfer.nodes.map((n) => n.label).join(', ')}</b>{xfer.clip ? ` from ${xfer.clip}` : ''}
                </span>
                <span role="button" onClick={() => { eng.clearNodeXfer(); bump(); }} title="Clear copied edits" style={{ cursor: 'pointer', padding: '0 2px' }}>✕</span>
              </div>
            )}
            <button onClick={onBrowseAnims}
              style={{ width: '100%', marginTop: 7, padding: '7px 10px', fontSize: 11.5, borderRadius: 6, cursor: 'pointer', border: `1px solid ${xfer ? 'var(--accent)' : 'var(--line)'}`, background: xfer ? 'var(--accent)' : 'var(--panel)', color: xfer ? '#fff' : 'var(--text)' }}>
              {xfer ? 'Paste onto animations…' : 'Browse animations…'}
            </button>
            <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 7, lineHeight: 1.5 }}>
              Edits stack on top of each clip's own motion.
            </div>
          </>)}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, fontSize: 10.5, color: 'var(--muted)' }}>
        <span>{edited.size} bone{edited.size === 1 ? '' : 's'} edited</span>
        {edited.size > 0 && <div style={{ display: 'flex', gap: 6 }}>
          <button className="secondary" onClick={() => { eng?.clearBoneEdits(); bump(); }} style={{ padding: '3px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)' }}>clear all</button>
        </div>}
      </div>
      </>)}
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
    </div>
  );
}

function FollowSection({ eng, prop, open, head, bump }: { eng: CharacterEngine; prop: string; open: boolean; head: ReactNode; bump: () => void }) {
  const st = eng.followState(prop);
  if (!st) return null;
  const btn = (on = true): CSSProperties => ({ flex: 1, padding: '5px 6px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: on ? 'var(--text)' : 'var(--muted)', opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' });
  const mode = (freeze: boolean, label: string, title: string) => (
    <button key={label} className="secondary" title={title} onClick={() => { eng.setFollowFreeze(prop, freeze); bump(); }}
      style={{ flex: 1, padding: '4px 0', fontSize: 10.5, borderRadius: 6, border: `1px solid ${st.freeze === freeze ? '#2ee6c8' : 'var(--line)'}`, background: st.freeze === freeze ? 'rgba(46,230,200,.16)' : 'var(--panel)', color: 'var(--text)', cursor: 'pointer' }}>{label}</button>
  );
  const status = st.w >= 0.999 ? (st.stay ? 'Riding the hand where it was picked up' : 'Following the hand') : st.w <= 0.001 ? (st.freeze ? 'Let go: frozen where released' : 'Let go: keeps the clip’s motion') : `Easing ${Math.round(st.w * 100)}%`;
  return (
    <div style={{ margin: '2px 0 10px' }}>
      {head}
      {open && (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flexShrink: 0, background: st.held ? '#2ee6c8' : '#2ee6c855' }} />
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
      )}
    </div>
  );
}

const FROST = '#96e6ff';

function FreezeSection({ eng, nodes, open, head, bump }: { eng: CharacterEngine; nodes: string[]; open: boolean; head: ReactNode; bump: () => void }) {
  const targets = eng.freezeTargets(nodes);
  if (!targets.length) return null;
  const frozen = targets.map((b) => eng.boneFreezeTick(b)).filter((t): t is number => t != null);
  const none = !frozen.length, same = frozen.length === targets.length && frozen.every((t) => t === frozen[0]);
  const here = eng.currentTick(), hereFrame = eng.frameOfTick(here), atHere = same && eng.snapTick(here) === frozen[0];
  const status = none ? 'Moves with the animation' : same ? `Frozen from frame ${eng.frameOfTick(frozen[0])}` : frozen.length === targets.length ? 'Frozen at different frames' : `${frozen.length} of ${targets.length} bones frozen`;
  const names = targets.map((b) => b.replace(/^Bip01_?/, '').replace(/_/g, ' '));
  const btn = (on: boolean, primary = false): CSSProperties => ({ flex: 1, padding: '5px 6px', fontSize: 11, borderRadius: 6, border: `1px solid ${primary && on ? 'var(--accent)' : 'var(--line)'}`, background: primary && on ? 'var(--accent)' : 'var(--panel)', color: primary && on ? '#fff' : on ? 'var(--text)' : 'var(--muted)', opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' });
  return (
    <div style={{ margin: '2px 0 10px' }}>
      {head}
      {open && (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 2, flexShrink: 0, background: none ? 'transparent' : FROST, border: none ? '1px solid var(--muted)' : 'none' }} />
            <span style={{ color: none ? 'var(--text)' : FROST }}>{status}</span>
            <span title={names.join(', ')} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}>{targets.length === 1 ? names[0] : `${targets.length} bones`}</span>
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            <button className="secondary" disabled={atHere} onClick={() => { eng.setBonesFrozen(targets, here); bump(); }} style={btn(!atHere, none)}
              title={none ? 'Hold from the playhead' : 'Freeze from the playhead instead'}>{none ? `Freeze from frame ${hereFrame}` : `Move to frame ${hereFrame}`}</button>
            {!none && <button className="secondary" onClick={() => { eng.setBonesFrozen(targets, null); bump(); }} style={btn(true)} title="Play the animation again">Unfreeze</button>}
          </div>
          <label title="Fingers, or arms off the chest" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7, fontSize: 10.5, color: 'var(--muted)', cursor: 'pointer' }}>
            <input type="checkbox" checked={eng.freezeChildrenOn()} onChange={(e) => { eng.setFreezeChildren(e.target.checked); bump(); }} style={{ margin: 0, accentColor: '#5b8cff' }} />
            Include child bones
          </label>
          <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 7, lineHeight: 1.5 }}>
            Holds still from that frame. Your keys still move it.
          </div>
        </div>
      )}
    </div>
  );
}

function ContactSection({ eng, name, open, head, bump }: { eng: CharacterEngine; name: string; open: boolean; head: ReactNode; bump: () => void }) {
  const st = eng.contactState(name);
  const [pick, setPick] = useState('');
  if (!st) return null;
  const btn = (on = true): CSSProperties => ({ flex: 1, padding: '5px 6px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: on ? 'var(--text)' : 'var(--muted)', opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' });
  const status = !st.has ? 'Not holding' : st.w >= 0.999 ? `Holding ${st.targetLabel}` : st.w <= 0.001 ? 'Let go here' : `Easing ${Math.round(st.w * 100)}%`;
  const want = st.has ? st.target ?? '' : pick || st.options[0]?.bone || '';
  const options = st.target && !st.options.some((o) => o.bone === st.target) ? [{ bone: st.target, label: st.targetLabel ?? st.target, cm: -1 }, ...st.options] : st.options;
  return (
    <div style={{ margin: '2px 0 10px' }}>
      {head}
      {open && (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flexShrink: 0, background: st.holding ? '#ff9f43' : st.has ? '#ff9f4355' : 'transparent', border: st.has ? 'none' : '1px solid var(--line)' }} />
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
          {st.short > 0.005 && <div style={{ fontSize: 10.5, color: '#ffb034', lineHeight: 1.45, marginBottom: 6 }}>Out of reach by {(st.short * 100).toFixed(1)} cm</div>}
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
      )}
    </div>
  );
}

function GripSection({ eng, hand, open, head, bump }: { eng: CharacterEngine; hand: string; open: boolean; head: ReactNode; bump: () => void }) {
  const st = eng.gripState(hand);
  if (!st) return null;
  const btn = (on = true): CSSProperties => ({ flex: 1, padding: '5px 6px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: on ? 'var(--text)' : 'var(--muted)', opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' });
  const status = !st.has ? 'Not gripping' : st.w >= 0.999 ? 'Holding on' : st.w <= 0.001 ? 'Let go here' : `Easing ${Math.round(st.w * 100)}%`;
  const follow = (k: keyof typeof st.follow, label: string, title: string) => (
    <button key={k} className="secondary" title={title} disabled={!st.has} onClick={() => { eng.setGripFollow(hand, { [k]: !st.follow[k] }); bump(); }}
      style={{ flex: 1, padding: '4px 0', fontSize: 10.5, borderRadius: 6, border: `1px solid ${st.follow[k] && st.has ? '#2ee6c8' : 'var(--line)'}`, background: st.follow[k] && st.has ? 'rgba(46,230,200,.16)' : 'var(--panel)', color: st.has ? 'var(--text)' : 'var(--muted)', cursor: st.has ? 'pointer' : 'default' }}>{label}</button>
  );
  const adjust = (op: 'slide' | 'orbit' | 'offset' | 'roll', label: string, step: number, perPx: number, title: string) => (
    <GripScrub key={op} label={label} title={title} disabled={!st.holding}
      onBatch={(on) => eng.gripBatch(on)} onStep={(n) => { if (eng.adjustGrip(hand, op, n * step)) bump(); }} onDrag={(px) => { if (eng.adjustGrip(hand, op, px * perPx)) bump(); }} />
  );
  const deg = Math.PI / 180;
  return (
    <div style={{ margin: '2px 0 10px' }}>
      {head}
      {open && (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, flexShrink: 0, background: st.holding ? '#2ee6c8' : st.has ? '#2ee6c855' : 'transparent', border: st.has ? 'none' : '1px solid var(--line)' }} />
            <span style={{ color: 'var(--text)' }}>{status}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }} title={st.item ?? undefined}>{st.item ?? `nothing in the ${st.otherLabel}`}</span>
          </div>
          {!st.blocked && st.short > 0.005 && <div style={{ fontSize: 10.5, color: '#ffb034', lineHeight: 1.45, marginBottom: 6 }}>Out of reach by {(st.short * 100).toFixed(1)} cm. Slide the grip closer or bring the item in.</div>}
          {st.blocked ? <div style={{ fontSize: 10.5, color: '#ffb034', lineHeight: 1.45 }}>{st.blocked}</div> : (<>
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
      )}
    </div>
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
      <span title={title} style={{ flex: 1, textAlign: 'center', fontSize: 11, padding: '3px 0', borderRadius: 5, border: `1px dashed ${drag != null ? '#2ee6c8' : 'var(--line)'}`, color: 'var(--text)', cursor: disabled ? 'default' : 'ew-resize', userSelect: 'none', touchAction: 'none' }}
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
          {legend('#33cc99', 'Spine, chest, head, fingers: aim and bend')}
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
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 10, lineHeight: 1.5 }}>Change hotkeys, colors and camera controls in Settings.</div>
      </div>
    </ModalShell>
  );
}

const iconBtnBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, height: 28, borderRadius: 6, cursor: 'pointer', flexShrink: 0 };
function IconToggle({ active, onClick, title, children }: { active: boolean; onClick: () => void; title: string; children: ReactNode }) {
  return (
    <button className="secondary" onClick={onClick} title={title} aria-pressed={active}
      style={{ ...iconBtnBase, width: 30, padding: 0, border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`, background: active ? 'var(--accent)' : 'var(--panel)', color: active ? '#fff' : 'var(--text)' }}>{children}</button>
  );
}
function IconAction({ onClick, title, label, disabled, children }: { onClick: () => void; title: string; label?: string; disabled?: boolean; children: ReactNode }) {
  return (
    <button className="secondary" onClick={onClick} title={title} disabled={disabled}
      style={{ ...iconBtnBase, padding: label ? '0 8px' : 0, width: label ? undefined : 30, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', opacity: disabled ? 0.45 : 1, cursor: disabled ? 'default' : 'pointer' }}>
      {children}{label && <span style={{ fontSize: 11, color: 'var(--muted)' }}>{label}</span>}
    </button>
  );
}
const IcoSword = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 17.5 3 6V3h3l11.5 11.5" /><path d="M13 19l6-6" /><path d="M16 16l4 4" /><path d="M19 21l2-2" /></svg>;
const IcoPivot = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M20 12a8 8 0 1 1-2.3-5.7" /><path d="M20 4v4h-4" /><circle cx={12} cy={12} r={1.6} fill="currentColor" /></svg>;
const IcoHand = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M7 11V5.5a1.5 1.5 0 0 1 3 0V11" /><path d="M10 11V4.5a1.5 1.5 0 0 1 3 0V11" /><path d="M13 11V5.5a1.5 1.5 0 0 1 3 0V12" /><path d="M16 12v-.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a5 5 0 0 1-3.6-1.5L4 15.6a1.6 1.6 0 0 1 2.3-2.2L7.5 14" /></svg>;
const IcoDownload = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M4 20h16" /></svg>;
const IcoSaveAs = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M14 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v5" /><path d="M7 3v5h8" /><path d="M19 16v6M16 19h6" /></svg>;
const IcoSave = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><path d="M17 21v-8H7v8" /><path d="M7 3v5h8" /></svg>;
const IcoStack = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 3 7.5l9 4.5 9-4.5L12 3z" /><path d="m3 12.5 9 4.5 9-4.5" /><path d="m3 17 9 4.5L21 17" /></svg>;
const IcoBookmark = () => <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" /></svg>;
