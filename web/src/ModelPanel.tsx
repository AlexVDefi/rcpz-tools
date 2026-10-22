import { useState, type CSSProperties, type ReactNode } from 'react';
import type { CharacterEngine, ActorInfo } from './render/character-engine';
import { AnimalPicker, coatLabel, type AnimalDef, type AnimalTex, type AnimalClip } from './AnimalPanel';

export type AnimalHooks = {
  list: AnimalDef[];
  thumb: (def: AnimalDef) => ReactNode;
  onAdd: (key: string) => void;
  coatsOf: (actorId: string) => AnimalTex[];
  onCoat: (actorId: string, texture: string | null) => void;
  clipsOf: (actorId: string) => AnimalClip[];
  onClip: (actorId: string, clip: AnimalClip) => void;
};

export type ModelPanelProps = {
  engine: CharacterEngine | null;
  actors: ActorInfo[];
  activeId: string;
  selActors: string[];
  selProps: number;
  isMobile: boolean;
  bottomBarH: number;
  boneTick: number;            // re-read engine values after each edit
  presetNames: string[];
  onAdd: (kind: 'blank' | 'preset' | 'duplicate', presetName?: string) => void;
  animals: AnimalHooks;
  bump: () => void;
  onClose: () => void;
};

const secLabel: CSSProperties = { fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 };
const fieldStyle: CSSProperties = { width: 52, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' };
const selStyle: CSSProperties = { flex: 1, minWidth: 0, fontSize: 11, padding: '3px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' };
const btn = (accent = false, danger = false): CSSProperties => ({ padding: '4px 9px', fontSize: 11, borderRadius: 6, cursor: 'pointer', border: `1px solid ${danger ? '#c0392b' : accent ? 'var(--accent)' : 'var(--line)'}`, background: accent ? 'var(--accent)' : 'var(--panel)', color: danger ? '#e74c3c' : accent ? '#fff' : 'var(--text)' });
const AXIS = ['X', 'Y', 'Z'];
const MAX_ACTORS = 8;

export function ModelPanel({ engine, actors, activeId, selActors, selProps, isMobile, bottomBarH, boneTick, presetNames, onAdd, animals, bump, onClose }: ModelPanelProps) {
  void boneTick;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ follow: true });
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const eng = engine;
  const a = actors.find((x) => x.id === (selActors[selActors.length - 1] ?? activeId)) ?? null;
  const multi = selActors.length + selProps > 1;
  const title = multi ? `${selActors.length + selProps} selected` : selProps && !selActors.length ? 'Prop' : a ? `Model: ${a.name}` : 'Model';
  const canDelete = !!a && (!!a.animal || actors.some((x) => x.id !== a.id && !x.animal));

  const secHead = (id: string, label: string) => (
    <div onClick={() => setCollapsed((c) => ({ ...c, [id]: !c[id] }))} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', userSelect: 'none' }} title={collapsed[id] ? 'Expand' : 'Collapse'}>
      <span style={{ fontSize: 8, color: 'var(--muted)', display: 'inline-block', width: 9, transform: collapsed[id] ? 'rotate(-90deg)' : 'none', transition: 'transform .12s' }}>{'▼'}</span>
      <span style={{ ...secLabel, marginBottom: 0 }}>{label}</span>
    </div>
  );
  const setPos = (i: number, v: number) => { if (!a || !eng) return; const p = [...a.pos] as [number, number, number]; p[i] = v; eng.setActorPos(a.id, p[0], p[1], p[2]); bump(); };
  const facingDeg = a ? Math.round(-a.facing * 180 / Math.PI) : 0;
  const others = actors.filter((x) => x.id !== a?.id);
  const fl = a?.follow ?? null;
  const followChain = (() => {
    if (!a?.follow) return null;
    const names: string[] = [a.name]; const seen = new Set<string>([a.id]);
    let cur = actors.find((x) => x.id === a.follow!.target);
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); names.push(cur.name); cur = cur.follow ? actors.find((x) => x.id === cur!.follow!.target) : undefined; }
    return { text: names.join(' → ') + (cur ? ' → loop' : ' → floor'), loop: !!cur };
  })();
  const setFollow = (patch: Partial<{ target: string; bone: string | null; offset: [number, number, number]; lag: number }>) => {
    if (!a || !eng) return;
    const cur = a.follow ?? { target: others[0]?.id ?? '', bone: null, offset: [0, 0, -0.8] as [number, number, number], lag: 0 };
    eng.setActorFollow(a.id, { ...cur, ...patch });
    bump();
  };

  return (
    <div style={{ position: 'absolute', right: isMobile ? 6 : 12, top: isMobile ? 48 : 54, bottom: (panelCollapsed || isMobile) ? undefined : bottomBarH + 20, width: isMobile ? 'min(320px, calc(100% - 12px))' : 300, maxHeight: isMobile ? '82%' : undefined, overflowY: 'auto', overflowX: 'hidden', background: '#0e0e13f2', border: '1px solid var(--line)', borderRadius: 8, padding: 10, boxShadow: '0 12px 34px -14px rgba(0,0,0,.7)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: panelCollapsed ? 0 : 8 }}>
        <span style={{ fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
          <button className="secondary" onClick={() => setPanelCollapsed((v) => !v)} title={panelCollapsed ? 'Expand panel' : 'Collapse panel'} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, width: 22, height: 22, borderRadius: 6, border: '1px solid var(--line)' }}>
            <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" style={{ transform: panelCollapsed ? 'none' : 'rotate(180deg)', transition: 'transform .15s' }}><path d="M6 9l6 6 6-6" /></svg>
          </button>
          <span role="button" onClick={onClose} title="Close (the active survivor is unchanged)" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px' }}>{'✕'}</span>
        </span>
      </div>

      <CastStrip actors={actors} activeId={activeId} selActors={selActors} engine={eng} renaming={renaming} setRenaming={setRenaming} bump={bump}
        addOpen={addOpen} setAddOpen={setAddOpen} presetNames={presetNames} onAdd={onAdd} animals={animals} />

      {!panelCollapsed && a && (<>
        {a.animal && (
          <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
            {secHead('animal', 'Animal')}
            {!collapsed.animal && (<>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7 }}>
                <span style={{ width: 40, fontSize: 11, color: 'var(--muted)' }}>Coat</span>
                <select value={a.animal.texture ?? ''} onChange={(e) => animals.onCoat(a.id, e.target.value || null)} style={selStyle}>
                  {!a.animal.texture && <option value="">{coatLabel(null)}</option>}
                  {animals.coatsOf(a.id).map((c) => <option key={c.name} value={c.name}>{coatLabel(c.name)}{c.dead ? ' (dead)' : ''}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5 }}>
                <span style={{ width: 40, fontSize: 11, color: 'var(--muted)' }}>Clip</span>
                <select value={eng?.actorById(a.id)?.currentClip?.id ?? ''} onChange={(e) => { const c = animals.clipsOf(a.id).find((x) => x.id === e.target.value); if (c) animals.onClip(a.id, c); }} style={selStyle}>
                  {!eng?.actorById(a.id)?.currentClip && <option value="">no clip</option>}
                  {animals.clipsOf(a.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>The Character tab shows every coat; the Animate tab lists this animal's clips.</div>
            </>)}
          </div>
        )}
        <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
          {secHead('transform', 'Transform')}
          {!collapsed.transform && (<>
            <div style={{ ...secLabel, marginTop: 6 }} title={a.driven ? "Where this survivor is at the playhead. Typing here moves the position key at that frame." : "Where this survivor stands."}>Position{a.driven ? " (at playhead)" : ""}</div>
            {[0, 1, 2].map((i) => (
              <div key={`p${i}`} style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                <span style={{ width: 12, fontSize: 11, color: 'var(--muted)' }}>{AXIS[i]}</span>
                <input type="range" min={-8} max={8} step={0.01} value={a.pos[i]} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={{ flex: 1, minWidth: 0, accentColor: '#5b8cff', opacity: i === 1 && a.stick ? 0.4 : 1 }} />
                <input type="number" step={0.05} value={Number(a.pos[i].toFixed(3))} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={fieldStyle} />
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
              <span style={{ width: 12, fontSize: 11, color: 'var(--muted)' }} title="Facing">{'↻'}</span>
              <input type="range" min={-180} max={180} step={1} value={facingDeg} disabled={a.autoFace} onChange={(e) => { eng?.setActorFacingDeg(a.id, Number(e.target.value)); bump(); }} style={{ flex: 1, minWidth: 0, accentColor: '#5b8cff', opacity: a.autoFace ? 0.4 : 1 }} />
              <input type="number" value={facingDeg} disabled={a.autoFace} onChange={(e) => { eng?.setActorFacingDeg(a.id, Number(e.target.value)); bump(); }} style={fieldStyle} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' }}
              title="Rest the feet on whatever is directly below: a prop, a floor tile, or the ground. Re-solved every frame while the scene plays.">
              <input type="checkbox" checked={a.stick} onChange={(e) => { eng?.setActorStick(a.id, e.target.checked); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              Stick to floor
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' }}
              title="Turn to face the direction of travel along the position keys, instead of holding the facing above.">
              <input type="checkbox" checked={a.autoFace} onChange={(e) => { eng?.setActorAutoFace(a.id, e.target.checked); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              Auto-face direction of travel
            </label>
          </>)}
        </div>

        <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
          {secHead('follow', 'Follow')}
          {!collapsed.follow && (<>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11.5, color: 'var(--text)', cursor: others.length ? 'pointer' : 'default', opacity: others.length ? 1 : 0.5 }}>
              <input type="checkbox" disabled={!others.length} checked={!!a.follow} onChange={(e) => { eng?.setActorFollow(a.id, e.target.checked ? { target: others[0].id, bone: null, offset: [0, 0, -0.8], lag: 0 } : null); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              Follow another survivor or animal
            </label>
            {!others.length && <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 5 }}>Add a second survivor or an animal first.</div>}
            {fl && (<>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7 }}>
                <span style={{ width: 40, fontSize: 11, color: 'var(--muted)' }}>Target</span>
                <select value={fl.target} onChange={(e) => setFollow({ target: e.target.value })} style={selStyle}>
                  {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5 }}>
                <span style={{ width: 40, fontSize: 11, color: 'var(--muted)' }}>Bone</span>
                <select value={fl.bone ?? ''} onChange={(e) => setFollow({ bone: e.target.value || null })} style={selStyle}
                  title="Follow one bone of the target (a hand, for carrying or dragging shots) instead of its root.">
                  <option value="">Whole body</option>
                  {(eng?.followBoneOptions(fl.target) ?? []).map((h) => <option key={h.bone} value={h.bone}>{h.label}</option>)}
                </select>
              </div>
              <div style={{ ...secLabel, marginTop: 8 }} title="Measured in the target's own facing, so 'behind' stays behind as it turns.">Offset (target's facing)</div>
              {(['Right', 'Up', 'Forward'] as const).map((lbl, i) => (
                <div key={lbl} style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                  <span style={{ width: 46, fontSize: 11, color: 'var(--muted)' }}>{lbl}</span>
                  <input type="range" min={-4} max={4} step={0.05} value={fl.offset[i]} onChange={(e) => { const o = [...fl.offset] as [number, number, number]; o[i] = Number(e.target.value); setFollow({ offset: o }); }} style={{ flex: 1, minWidth: 0, accentColor: '#5b8cff' }} />
                  <input type="number" step={0.1} value={Number(fl.offset[i].toFixed(2))} onChange={(e) => { const o = [...fl.offset] as [number, number, number]; o[i] = Number(e.target.value); setFollow({ offset: o }); }} style={fieldStyle} />
                </div>
              ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 6 }}>
                <span style={{ width: 46, fontSize: 11, color: 'var(--muted)' }}>Lag</span>
                <input type="number" min={0} step={1} value={fl.lag} onChange={(e) => setFollow({ lag: Math.max(0, Math.round(Number(e.target.value))) })} style={fieldStyle}
                  title="Trail the target by this many frames along its path. It only shows once the target itself has position keys." />
                <span style={{ fontSize: 10, color: 'var(--muted)' }}>frames</span>
              </div>
              {followChain && <div style={{ fontSize: 10.5, marginTop: 7, color: followChain.loop ? '#e74c3c' : 'var(--accent)', wordBreak: 'break-word' }}>{followChain.text}</div>}
              <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>Position keys on this {a.animal ? 'animal' : 'survivor'} are added on top of the follow result.</div>
            </>)}
          </>)}
        </div>

        <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9 }}>
          {secHead('anim', 'Animation')}
          {!collapsed.anim && (<>
            <div style={{ fontSize: 11.5, color: 'var(--text)', marginTop: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.clip.name ?? 'no clip'}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 7 }}>
              <span style={{ width: 46, fontSize: 11, color: 'var(--muted)' }}>Start</span>
              <input type="number" step={0.1} value={Number(a.clip.start.toFixed(2))} onChange={(e) => { eng?.setActorClipTiming(a.id, Number(e.target.value), a.clip.speed, a.clip.loop); bump(); }} style={fieldStyle} />
              <span style={{ fontSize: 10, color: 'var(--muted)' }}>s</span>
              <span style={{ width: 40, fontSize: 11, color: 'var(--muted)', textAlign: 'right' }}>Speed</span>
              <input type="number" step={0.05} min={0.05} value={Number(a.clip.speed.toFixed(2))} onChange={(e) => { eng?.setActorClipTiming(a.id, a.clip.start, Number(e.target.value), a.clip.loop); bump(); }} style={fieldStyle} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' }}>
              <input type="checkbox" checked={a.clip.loop} onChange={(e) => { eng?.setActorClipTiming(a.id, a.clip.start, a.clip.speed, e.target.checked); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              Loop this clip
            </label>
            <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>Pick a clip on the Animate tab; it lands on whichever survivor or animal is active.</div>
          </>)}
        </div>

        <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 9, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <button className="secondary" onClick={() => onAdd('duplicate')} disabled={actors.length >= MAX_ACTORS} title="Duplicate with clothing, held items and pose edits (Ctrl+D)" style={{ ...btn(), opacity: actors.length >= MAX_ACTORS ? 0.5 : 1 }}>duplicate</button>
          <button className="secondary" onClick={() => { eng?.setActorHidden(a.id, !a.hidden); bump(); }} title="Hide from the view and from exports" style={btn(a.hidden)}>{a.hidden ? 'hidden' : 'hide'}</button>
          <button className="secondary" onClick={() => { eng?.setActorLocked(a.id, !a.locked); bump(); }} title="Lock so it cannot be clicked or dragged" style={btn(a.locked)}>{a.locked ? 'locked' : 'lock'}</button>
          <button className="secondary" onClick={() => { const act = eng?.actorById(a.id); if (act) eng?.removeActor(act); bump(); }} disabled={!canDelete}
            title={!canDelete ? 'The scene needs at least one survivor' : `Delete this ${a.animal ? 'animal' : 'survivor'} (Del)`} style={{ ...btn(false, true), opacity: canDelete ? 1 : 0.45 }}>delete</button>
          <button className="secondary" onClick={() => { eng?.clearSelection(); bump(); }} title="Deselect (the tabs keep targeting this survivor)" style={btn()}>deselect</button>
        </div>
      </>)}
      {!panelCollapsed && !a && <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 8 }}>Click a survivor in the view to select and move it.</div>}
    </div>
  );
}

type StripProps = {
  actors: ActorInfo[]; activeId: string; selActors: string[]; engine: CharacterEngine | null;
  renaming: string | null; setRenaming: (v: string | null) => void; bump: () => void;
  addOpen: boolean; setAddOpen: (v: boolean) => void; presetNames: string[];
  onAdd: (kind: 'blank' | 'preset' | 'duplicate', presetName?: string) => void;
  animals: AnimalHooks;
};

export function CastStrip({ actors, activeId, selActors, engine, renaming, setRenaming, bump, addOpen, setAddOpen, presetNames, onAdd, animals }: StripProps) {
  const full = actors.length >= MAX_ACTORS;
  const [picking, setPicking] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <div style={secLabel}>Cast</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
        {actors.map((x) => {
          const sel = selActors.includes(x.id), active = x.id === activeId;
          return (
            <div key={x.id} onClick={() => { const act = engine?.actorById(x.id); if (act) engine?.selectActor(act); bump(); }}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 7px', fontSize: 11.5, cursor: 'pointer', background: sel ? 'var(--accent)' : 'transparent', color: sel ? '#fff' : 'var(--text)' }}>
              <span title={active ? 'Active: the tabs dress this one' : 'Click to make active'} style={{ width: 6, height: 6, borderRadius: 999, flexShrink: 0, background: active ? '#ffb034' : 'transparent', border: active ? 'none' : '1px solid var(--line)' }} />
              {renaming === x.id ? (
                <input autoFocus defaultValue={x.name} onClick={(e) => e.stopPropagation()} onBlur={(e) => { engine?.renameActor(x.id, e.target.value.trim() || x.name); setRenaming(null); bump(); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
                  style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '1px 4px', borderRadius: 4, border: '1px solid var(--line)', background: '#14141a', color: 'var(--text)' }} />
              ) : (
                <span onDoubleClick={(e) => { e.stopPropagation(); setRenaming(x.id); }} title="Double-click to rename"
                  style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: x.hidden ? 0.45 : 1 }}>{x.name}</span>
              )}
              {x.locked && <span title="Locked" style={{ fontSize: 10, opacity: 0.8 }}>{'\u{1f512}'}</span>}
              <span role="button" title={x.hidden ? 'Show' : 'Hide'} onClick={(e) => { e.stopPropagation(); engine?.setActorHidden(x.id, !x.hidden); bump(); }}
                style={{ fontSize: 10, cursor: 'pointer', opacity: x.hidden ? 0.5 : 0.9 }}>{x.hidden ? '○' : '◉'}</span>
            </div>
          );
        })}
      </div>
      <button className="secondary" onClick={() => { setAddOpen(!addOpen); setPicking(false); }} disabled={full}
        title={full ? `At most ${MAX_ACTORS} survivors and animals` : 'Add a survivor or an animal to the scene'}
        style={{ ...btn(), width: '100%', marginTop: 5, opacity: full ? 0.5 : 1 }}>+ add survivor or animal</button>
      {addOpen && !full && picking && (
        <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 20, marginTop: 4, background: '#14141aF7', border: '1px solid var(--line)', borderRadius: 6, padding: 5, maxHeight: 360, overflow: 'auto' }}>
          <div onClick={() => setPicking(false)} style={{ padding: '2px 4px 6px', fontSize: 11, cursor: 'pointer', color: 'var(--muted)' }}>{'‹'} back</div>
          <AnimalPicker animals={animals.list} thumb={animals.thumb} onPick={(key) => { animals.onAdd(key); setAddOpen(false); setPicking(false); }} />
        </div>
      )}
      {addOpen && !full && !picking && (
        <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 20, marginTop: 4, background: '#14141aF7', border: '1px solid var(--line)', borderRadius: 6, padding: 5, maxHeight: 220, overflow: 'auto' }}>
          <div onClick={() => { onAdd('blank'); setAddOpen(false); }} style={{ padding: '5px 7px', fontSize: 11.5, cursor: 'pointer', color: 'var(--text)' }}>Blank survivor</div>
          <div onClick={() => setPicking(true)} style={{ padding: '5px 7px', fontSize: 11.5, cursor: 'pointer', color: 'var(--text)' }}>Animal{'…'}</div>
          <div onClick={() => { onAdd('duplicate'); setAddOpen(false); }} style={{ padding: '5px 7px', fontSize: 11.5, cursor: 'pointer', color: 'var(--text)' }}>Duplicate active</div>
          {presetNames.length > 0 && <div style={{ ...secLabel, marginTop: 6, padding: '0 7px' }}>From a saved preset</div>}
          {presetNames.map((n) => (
            <div key={n} onClick={() => { onAdd('preset', n); setAddOpen(false); }} style={{ padding: '5px 7px', fontSize: 11.5, cursor: 'pointer', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n}</div>
          ))}
        </div>
      )}
    </div>
  );
}
