import { useState, type CSSProperties, type ReactNode } from 'react';
import { Panel, Section } from './ui/Panel';
import type { CharacterEngine, ActorInfo } from './render/character-engine';
import { AnimalPicker, coatLabel, type AnimalDef, type AnimalTex, type AnimalClip } from './AnimalPanel';
import { PairSection } from './pair/PairSection';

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
  boneTick: number;            // re-read engine values after each edit
  presetNames: string[];
  onAdd: (kind: 'blank' | 'preset' | 'duplicate', presetName?: string) => void;
  animals: AnimalHooks;
  bump: () => void;
  onClose: () => void;
  onExportPair: () => void;
};

const secLabel: CSSProperties = { fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 };
const fieldStyle: CSSProperties = { width: 52, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' };
const selStyle: CSSProperties = { flex: 1, minWidth: 0, fontSize: 11, padding: '3px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' };
const btn = (accent = false, danger = false): CSSProperties => ({ padding: '4px 9px', fontSize: 11, borderRadius: 6, cursor: 'pointer', border: `1px solid ${danger ? 'var(--danger)' : accent ? 'var(--accent)' : 'var(--line)'}`, background: accent ? 'var(--accent)' : 'var(--panel)', color: danger ? 'var(--danger)' : accent ? '#fff' : 'var(--text)' });
const AXIS = ['X', 'Y', 'Z'];
const MAX_ACTORS = 8;

export function ModelPanel({ engine, actors, activeId, selActors, selProps, boneTick, presetNames, onAdd, animals, bump, onClose, onExportPair }: ModelPanelProps) {
  void boneTick;
  const [addOpen, setAddOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const eng = engine;
  const a = actors.find((x) => x.id === (selActors[selActors.length - 1] ?? activeId)) ?? null;
  const multi = selActors.length + selProps > 1;
  const title = multi ? `${selActors.length + selProps} selected` : selProps && !selActors.length ? 'Prop' : a ? `Model: ${a.name}` : 'Model';
  const canDelete = !!a && (!!a.animal || actors.some((x) => x.id !== a.id && !x.animal));

  const setPos = (i: number, v: number) => { if (!a || !eng) return; const p = [...a.pos] as [number, number, number]; p[i] = v; eng.setActorPos(a.id, p[0], p[1], p[2]); bump(); };
  const facingDeg = a ? Math.round(-a.facing * 180 / Math.PI) : 0;
  const others = actors.filter((x) => x.id !== a?.id);
  const pair = eng?.pairState() ?? null;
  const held = !!a && pair?.held === a.id;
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

  const footer = a && (
    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
      <button className="secondary" onClick={() => onAdd('duplicate')} disabled={actors.length >= MAX_ACTORS} title="Duplicate with outfit and pose (Ctrl+D)" style={{ ...btn(), opacity: actors.length >= MAX_ACTORS ? 0.5 : 1 }}>duplicate</button>
      <button className="secondary" onClick={() => { eng?.setActorHidden(a.id, !a.hidden); bump(); }} title="Hide in view and exports" style={btn(a.hidden)}>{a.hidden ? 'hidden' : 'hide'}</button>
      <button className="secondary" onClick={() => { eng?.setActorLocked(a.id, !a.locked); bump(); }} title="Lock in place" style={btn(a.locked)}>{a.locked ? 'locked' : 'lock'}</button>
      <button className="secondary" onClick={() => { const act = eng?.actorById(a.id); if (act) eng?.removeActor(act); bump(); }} disabled={!canDelete}
        title={!canDelete ? 'Need at least one survivor' : 'Delete (Del)'} style={{ ...btn(false, true), opacity: canDelete ? 1 : 0.45 }}>delete</button>
      <button className="secondary" onClick={() => { eng?.clearSelection(); bump(); }} title="Deselect (stays active)" style={btn()}>deselect</button>
    </div>
  );
  return (
    <Panel id="model" title={title} onClose={onClose} width={320} footer={footer || undefined}>
      <CastStrip actors={actors} activeId={activeId} selActors={selActors} engine={eng} renaming={renaming} setRenaming={setRenaming} bump={bump}
        addOpen={addOpen} setAddOpen={setAddOpen} presetNames={presetNames} onAdd={onAdd} animals={animals} />
      <div style={{ height: 10 }} />
      {a && (<>
        {a.animal && (
          <Section id="model-animal" label="Animal">
            {(<>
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
            </>)}
          </Section>
        )}
        <Section id="model-transform" label="Transform">
          {(<>
            <div style={{ ...secLabel, marginTop: 0 }} title={a.driven ? "Edits the position key at this frame" : undefined}>Position{a.driven ? " (at playhead)" : ""}</div>
            {[0, 1, 2].map((i) => (
              <div key={`p${i}`} style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                <span style={{ width: 12, fontSize: 11, color: 'var(--muted)' }}>{AXIS[i]}</span>
                <input type="range" min={-8} max={8} step={0.01} value={a.pos[i]} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)', opacity: i === 1 && a.stick ? 0.4 : 1 }} />
                <input type="number" step={0.05} value={Number(a.pos[i].toFixed(3))} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={fieldStyle} />
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
              <span style={{ width: 12, fontSize: 11, color: 'var(--muted)' }} title="Facing">{'↻'}</span>
              <input type="range" min={-180} max={180} step={1} value={facingDeg} disabled={a.autoFace} onChange={(e) => { eng?.setActorFacingDeg(a.id, Number(e.target.value)); bump(); }} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)', opacity: a.autoFace ? 0.4 : 1 }} />
              <input type="number" value={facingDeg} disabled={a.autoFace} onChange={(e) => { eng?.setActorFacingDeg(a.id, Number(e.target.value)); bump(); }} style={fieldStyle} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' }}
              title="Stand on the prop, floor or ground below">
              <input type="checkbox" checked={a.stick} onChange={(e) => { eng?.setActorStick(a.id, e.target.checked); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              Stick to floor
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' }}>
              <input type="checkbox" checked={a.autoFace} onChange={(e) => { eng?.setActorAutoFace(a.id, e.target.checked); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              Auto-face direction of travel
            </label>
          </>)}
        </Section>

        {eng && actors.filter((x) => !x.animal).length > 1 && (
          <Section id="model-pair" label="Paired animation">
            <PairSection eng={eng} a={a} actors={actors} bump={bump} onExport={onExportPair} />
          </Section>
        )}

        <Section id="model-follow" label="Follow" defaultOpen={false}>
          {held && <div style={{ fontSize: 10, color: 'var(--muted)', lineHeight: 1.5 }}>Placed by the pair, following unpairs it</div>}
          {(<>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11.5, color: 'var(--text)', cursor: others.length ? 'pointer' : 'default', opacity: others.length ? 1 : 0.5 }}>
              <input type="checkbox" disabled={!others.length} checked={!!a.follow} onChange={(e) => { eng?.setActorFollow(a.id, e.target.checked ? { target: others[0].id, bone: null, offset: [0, 0, -0.8], lag: 0 } : null); bump(); }} style={{ accentColor: 'var(--accent)' }} />
              Follow another survivor or animal
            </label>
            {!others.length && <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 5 }}>Add another survivor or animal first.</div>}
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
                  title="Follow a hand or other bone">
                  <option value="">Whole body</option>
                  {(eng?.followBoneOptions(fl.target) ?? []).map((h) => <option key={h.bone} value={h.bone}>{h.label}</option>)}
                </select>
              </div>
              <div style={{ ...secLabel, marginTop: 8 }} title="Turns with the target">Offset (target's facing)</div>
              {(['Right', 'Up', 'Forward'] as const).map((lbl, i) => (
                <div key={lbl} style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                  <span style={{ width: 46, fontSize: 11, color: 'var(--muted)' }}>{lbl}</span>
                  <input type="range" min={-4} max={4} step={0.05} value={fl.offset[i]} onChange={(e) => { const o = [...fl.offset] as [number, number, number]; o[i] = Number(e.target.value); setFollow({ offset: o }); }} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)' }} />
                  <input type="number" step={0.1} value={Number(fl.offset[i].toFixed(2))} onChange={(e) => { const o = [...fl.offset] as [number, number, number]; o[i] = Number(e.target.value); setFollow({ offset: o }); }} style={fieldStyle} />
                </div>
              ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 6 }}>
                <span style={{ width: 46, fontSize: 11, color: 'var(--muted)' }}>Lag</span>
                <input type="number" min={0} step={1} value={fl.lag} onChange={(e) => setFollow({ lag: Math.max(0, Math.round(Number(e.target.value))) })} style={fieldStyle}
                  title="Frames to trail behind (target needs position keys)" />
                <span style={{ fontSize: 10, color: 'var(--muted)' }}>frames</span>
              </div>
              {followChain && <div style={{ fontSize: 10.5, marginTop: 7, color: followChain.loop ? 'var(--danger)' : 'var(--accent)', wordBreak: 'break-word' }}>{followChain.text}</div>}
              <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>Its own position keys stack on top.</div>
            </>)}
          </>)}
        </Section>

        <Section id="model-anim" label="Animation">
          {(<>
            <div style={{ fontSize: 11.5, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.clip.name ?? 'no clip'}</div>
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
            {held && <div style={{ fontSize: 10, color: 'var(--warn)', marginTop: 6, lineHeight: 1.5 }}>Timed by {pair?.holderName}</div>}
            <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>Pick clips on the Animate tab.</div>
          </>)}
        </Section>
      </>)}
      {!a && <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>Click a survivor to select it.</div>}
    </Panel>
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
              <span title={active ? 'Active, tabs edit this one' : 'Click to make active'} style={{ width: 6, height: 6, borderRadius: 999, flexShrink: 0, background: active ? 'var(--warn)' : 'transparent', border: active ? 'none' : '1px solid var(--line)' }} />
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
        title={full ? `Limit is ${MAX_ACTORS}` : undefined}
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
