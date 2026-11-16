import { useState, type CSSProperties, type ReactNode } from 'react';
import { Panel, Section, Switch, Tool, useMobileUI } from './ui/Panel';
import { IcoChevron, IcoCopy, IcoEye, IcoEyeOff, IcoLock, IcoPlus, IcoTrash, IcoX, Svg } from './ui/icons';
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
  onGroupPhoto?: () => void;
};

const secLabel: CSSProperties = { fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 };
const rowLabel: CSSProperties = { fontSize: 11, color: 'var(--muted)', flexShrink: 0 };
const unit: CSSProperties = { fontSize: 11, color: 'var(--muted)' };
const fieldStyle: CSSProperties = { width: 56, height: 24, boxSizing: 'border-box', fontSize: 12, padding: '0 4px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' };
const selStyle: CSSProperties = { flex: 1, minWidth: 0, height: 24, fontSize: 12, padding: '0 4px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' };
const menuItem: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, padding: '5px 7px', borderRadius: 6, fontSize: 12, cursor: 'pointer', color: 'var(--text)' };
const AXIS = ['X', 'Y', 'Z'];
const MAX_ACTORS = 8;
const IcoFacing = () => <Svg size={12}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></Svg>;

export function ModelPanel({ engine, actors, activeId, selActors, selProps, boneTick, presetNames, onAdd, animals, bump, onClose, onExportPair, onGroupPhoto }: ModelPanelProps) {
  void boneTick;
  const [addOpen, setAddOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const eng = engine;
  const propOnly = selProps > 0 && !selActors.length;
  const a = propOnly ? null : actors.find((x) => x.id === (selActors[selActors.length - 1] ?? activeId)) ?? null;
  const multi = selActors.length + selProps > 1;
  const title = multi ? `${selActors.length + selProps} selected` : propOnly ? 'Prop selected' : a ? a.name : 'Survivors';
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
    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
      <Tool onClick={() => onAdd('duplicate')} disabled={actors.length >= MAX_ACTORS} title="Duplicate with outfit and pose (Ctrl+D)"><IcoCopy /></Tool>
      <Tool active={a.hidden} onClick={() => { eng?.setActorHidden(a.id, !a.hidden); bump(); }} title={a.hidden ? 'Hidden in view and exports' : 'Hide in view and exports'}>{a.hidden ? <IcoEyeOff /> : <IcoEye />}</Tool>
      <Tool active={a.locked} onClick={() => { eng?.setActorLocked(a.id, !a.locked); bump(); }} title={a.locked ? 'Locked in place' : 'Lock in place'}><IcoLock /></Tool>
      <Tool onClick={() => { eng?.clearSelection(); bump(); }} title="Deselect (stays active)"><IcoX size={15} /></Tool>
      <span style={{ flex: 1 }} />
      <Tool danger onClick={() => { const act = eng?.actorById(a.id); if (act && window.confirm(`Delete ${a.name}? Their outfit, pose and animation edits go too. This can't be undone.`)) { eng?.removeActor(act); bump(); } }} disabled={!canDelete}
        title={!canDelete ? 'Need at least one survivor' : 'Delete (Del)'}><IcoTrash /></Tool>
    </div>
  );
  return (
    <Panel id="model" title={title} onClose={onClose} width={320} footer={footer || undefined}>
      <CastStrip actors={actors} activeId={activeId} selActors={selActors} engine={eng} renaming={renaming} setRenaming={setRenaming} bump={bump} onGroupPhoto={onGroupPhoto}
        addOpen={addOpen} setAddOpen={setAddOpen} presetNames={presetNames} onAdd={onAdd} animals={animals} />
      <div style={{ height: 12 }} />
      {a && (<>
        {a.animal && (
          <Section id="model-animal" label="Animal">
            {(<>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <span style={{ ...rowLabel, width: 40 }}>Coat</span>
                <select value={a.animal.texture ?? ''} onChange={(e) => animals.onCoat(a.id, e.target.value || null)} style={selStyle}>
                  {!a.animal.texture && <option value="">{coatLabel(null)}</option>}
                  {animals.coatsOf(a.id).map((c) => <option key={c.name} value={c.name}>{coatLabel(c.name)}{c.dead ? ' (dead)' : ''}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <span style={{ ...rowLabel, width: 40 }}>Clip</span>
                <select value={eng?.actorById(a.id)?.currentClip?.id ?? ''} onChange={(e) => { const c = animals.clipsOf(a.id).find((x) => x.id === e.target.value); if (c) animals.onClip(a.id, c); }} style={selStyle}>
                  {!eng?.actorById(a.id)?.currentClip && <option value="">No clip</option>}
                  {animals.clipsOf(a.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </>)}
          </Section>
        )}
        <Section id="model-transform" label="Transform">
          {(<>
            <div style={{ ...secLabel, marginTop: 0 }} title={a.driven ? 'Edits the position key at the playhead' : undefined}>Position</div>
            {[0, 1, 2].map((i) => (
              <div key={`p${i}`} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <span style={{ ...rowLabel, width: 12 }}>{AXIS[i]}</span>
                <input type="range" min={-8} max={8} step={0.01} value={a.pos[i]} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)', opacity: i === 1 && a.stick ? 0.4 : 1 }} />
                <input type="number" step={0.05} value={Number(a.pos[i].toFixed(3))} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={fieldStyle} />
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }} title="Facing">
              <span style={{ ...rowLabel, width: 12, display: 'grid' }}><IcoFacing /></span>
              <input type="range" min={-180} max={180} step={1} value={facingDeg} disabled={a.autoFace} onChange={(e) => { eng?.setActorFacingDeg(a.id, Number(e.target.value)); bump(); }} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)', opacity: a.autoFace ? 0.4 : 1 }} />
              <input type="number" value={facingDeg} disabled={a.autoFace} onChange={(e) => { eng?.setActorFacingDeg(a.id, Number(e.target.value)); bump(); }} style={fieldStyle} />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', marginTop: 8 }}>
              <Switch on={a.stick} onChange={(v) => { eng?.setActorStick(a.id, v); bump(); }} label="Stick to floor" title="Stand on the prop, floor or ground below" />
              <Switch on={a.autoFace} onChange={(v) => { eng?.setActorAutoFace(a.id, v); bump(); }} label="Auto-face" title="Face the direction of travel" />
            </div>
          </>)}
        </Section>

        {eng && actors.filter((x) => !x.animal).length > 1 && (
          <Section id="model-pair" label="Paired animation">
            <PairSection eng={eng} a={a} actors={actors} bump={bump} onExport={onExportPair} />
          </Section>
        )}

        <Section id="model-follow" label="Follow" defaultOpen={false}>
          {(<>
            <div style={{ marginTop: 6 }}>
              <Switch on={!!a.follow} disabled={!others.length} onChange={(v) => { eng?.setActorFollow(a.id, v ? { target: others[0].id, bone: null, offset: [0, 0, -0.8], lag: 0 } : null); bump(); }}
                label="Follow" title={!others.length ? 'Add another survivor or animal first' : held ? 'Placed by the pair, following unpairs it' : 'Follow another survivor or animal. Its own position keys stack on top.'} />
            </div>
            {fl && (<>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                <span style={{ ...rowLabel, width: 46 }}>Target</span>
                <select value={fl.target} onChange={(e) => setFollow({ target: e.target.value })} style={selStyle}>
                  {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <span style={{ ...rowLabel, width: 46 }}>Bone</span>
                <select value={fl.bone ?? ''} onChange={(e) => setFollow({ bone: e.target.value || null })} style={selStyle}
                  title="Follow a hand or other bone">
                  <option value="">Whole body</option>
                  {(eng?.followBoneOptions(fl.target) ?? []).map((h) => <option key={h.bone} value={h.bone}>{h.label}</option>)}
                </select>
              </div>
              <div style={{ ...secLabel, marginTop: 8 }} title="In the target's facing, so it turns with the target">Offset</div>
              {(['Right', 'Up', 'Forward'] as const).map((lbl, i) => (
                <div key={lbl} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <span style={{ ...rowLabel, width: 46 }}>{lbl}</span>
                  <input type="range" min={-4} max={4} step={0.05} value={fl.offset[i]} onChange={(e) => { const o = [...fl.offset] as [number, number, number]; o[i] = Number(e.target.value); setFollow({ offset: o }); }} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)' }} />
                  <input type="number" step={0.1} value={Number(fl.offset[i].toFixed(2))} onChange={(e) => { const o = [...fl.offset] as [number, number, number]; o[i] = Number(e.target.value); setFollow({ offset: o }); }} style={fieldStyle} />
                </div>
              ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }} title="Frames to trail behind (target needs position keys)">
                <span style={{ ...rowLabel, width: 46 }}>Lag</span>
                <input type="number" min={0} step={1} value={fl.lag} onChange={(e) => setFollow({ lag: Math.max(0, Math.round(Number(e.target.value))) })} style={fieldStyle} />
                <span style={unit}>frames</span>
              </div>
              {followChain && <div style={{ fontSize: 11, marginTop: 8, color: followChain.loop ? 'var(--danger)' : 'var(--accent-text)', wordBreak: 'break-word' }}>{followChain.text}</div>}
            </>)}
          </>)}
        </Section>

        <Section id="model-anim" label="Animation">
          {(<>
            <div style={{ fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title="Pick clips on the Animate tab">{a.clip.name ?? 'No clip'}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
              <span style={{ ...rowLabel, width: 34 }}>Start</span>
              <input type="number" step={0.1} value={Number(a.clip.start.toFixed(2))} onChange={(e) => { eng?.setActorClipTiming(a.id, Number(e.target.value), a.clip.speed, a.clip.loop); bump(); }} style={fieldStyle} />
              <span style={unit}>s</span>
              <span style={{ ...rowLabel, marginLeft: 'auto' }}>Speed</span>
              <input type="number" step={0.05} min={0.05} value={Number(a.clip.speed.toFixed(2))} onChange={(e) => { eng?.setActorClipTiming(a.id, a.clip.start, Number(e.target.value), a.clip.loop); bump(); }} style={fieldStyle} />
            </div>
            <div style={{ marginTop: 8 }}>
              <Switch on={a.clip.loop} onChange={(v) => { eng?.setActorClipTiming(a.id, a.clip.start, a.clip.speed, v); bump(); }} label="Loop" title="Loop this clip" />
            </div>
            {held && <div style={{ fontSize: 11, color: 'var(--warn)', marginTop: 6 }}>Timed by {pair?.holderName}</div>}
          </>)}
        </Section>
      </>)}
      {!a && <div style={{ fontSize: 12, color: 'var(--muted)' }}>Click a survivor to select it</div>}
    </Panel>
  );
}

type StripProps = {
  actors: ActorInfo[]; activeId: string; selActors: string[]; engine: CharacterEngine | null;
  renaming: string | null; setRenaming: (v: string | null) => void; bump: () => void;
  addOpen: boolean; setAddOpen: (v: boolean) => void; presetNames: string[];
  onAdd: (kind: 'blank' | 'preset' | 'duplicate', presetName?: string) => void;
  onGroupPhoto?: () => void;
  animals: AnimalHooks;
};

const hover = {
  onPointerEnter: (e: React.PointerEvent<HTMLElement>) => { e.currentTarget.style.background = 'var(--raised)'; },
  onPointerLeave: (e: React.PointerEvent<HTMLElement>) => { e.currentTarget.style.background = 'transparent'; },
};

export function CastStrip({ actors, activeId, selActors, engine, renaming, setRenaming, bump, addOpen, setAddOpen, presetNames, onAdd, onGroupPhoto, animals }: StripProps) {
  const full = actors.length >= MAX_ACTORS;
  const [picking, setPicking] = useState(false);
  const m = useMobileUI();
  const popover: CSSProperties = { position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 20, marginTop: 4, background: 'var(--float)', border: '1px solid var(--line)', borderRadius: 8, padding: 4, overflow: 'auto', boxShadow: '0 12px 30px -10px rgba(0,0,0,.8)' };
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        <div style={{ ...secLabel, marginBottom: 0, flex: 1 }}>Cast</div>
        <Tool onClick={() => { setAddOpen(!addOpen); setPicking(false); }} disabled={full} active={addOpen && !full}
          title={full ? `Limit is ${MAX_ACTORS}` : 'Add a survivor or animal'}><IcoPlus /></Tool>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
        {actors.map((x) => {
          const sel = selActors.includes(x.id), active = x.id === activeId;
          return (
            <div key={x.id} onClick={() => { const act = engine?.actorById(x.id); if (act) engine?.selectActor(act); bump(); }}
              style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: m ? 40 : 28, padding: '0 4px 0 8px', fontSize: 12, cursor: 'pointer', background: sel ? 'var(--accent-soft)' : 'transparent', color: sel ? 'var(--accent-text)' : 'var(--text)' }}>
              <span title={active ? 'Active, tabs edit this one' : 'Click to make active'} style={{ width: 6, height: 6, borderRadius: 999, flexShrink: 0, background: active ? 'var(--warn)' : 'transparent', border: active ? 'none' : '1px solid var(--line)' }} />
              {renaming === x.id ? (
                <input autoFocus defaultValue={x.name} onClick={(e) => e.stopPropagation()} onBlur={(e) => { engine?.renameActor(x.id, e.target.value.trim() || x.name); setRenaming(null); bump(); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
                  style={{ flex: 1, minWidth: 0, height: 22, fontSize: 12, padding: '0 4px', borderRadius: 4, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' }} />
              ) : (
                <span onDoubleClick={(e) => { e.stopPropagation(); setRenaming(x.id); }} title="Double-click to rename"
                  style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: x.hidden ? 0.45 : 1 }}>{x.name}</span>
              )}
              {x.locked && <span title="Locked" style={{ display: 'grid', color: 'var(--muted)' }}><IcoLock size={12} /></span>}
              <span role="button" title={x.hidden ? 'Show' : 'Hide'} aria-label={x.hidden ? 'Show' : 'Hide'} onClick={(e) => { e.stopPropagation(); engine?.setActorHidden(x.id, !x.hidden); bump(); }}
                style={{ display: 'grid', placeItems: 'center', width: 24, height: 24, cursor: 'pointer', color: 'var(--muted)', opacity: x.hidden ? 0.6 : 1 }}>{x.hidden ? <IcoEyeOff size={13} /> : <IcoEye size={13} />}</span>
            </div>
          );
        })}
      </div>
      {addOpen && !full && picking && (
        <div style={{ ...popover, maxHeight: 360 }}>
          <div onClick={() => setPicking(false)} {...hover} style={{ ...menuItem, color: 'var(--muted)', marginBottom: 4 }}><IcoChevron rot={90} />Back</div>
          <AnimalPicker animals={animals.list} thumb={animals.thumb} onPick={(key) => { animals.onAdd(key); setAddOpen(false); setPicking(false); }} />
        </div>
      )}
      {addOpen && !full && !picking && (
        <div style={{ ...popover, maxHeight: 220 }}>
          <div onClick={() => { onAdd('blank'); setAddOpen(false); }} {...hover} style={menuItem}>Blank survivor</div>
          <div onClick={() => setPicking(true)} {...hover} style={menuItem}><span style={{ flex: 1 }}>Animal</span><IcoChevron rot={-90} /></div>
          <div onClick={() => { onAdd('duplicate'); setAddOpen(false); }} {...hover} style={menuItem}>Duplicate active</div>
          {onGroupPhoto && <div onClick={() => { onGroupPhoto(); setAddOpen(false); }} {...hover} style={menuItem}>Group photo from a crowd file</div>}
          {presetNames.length > 0 && <div style={{ ...secLabel, marginTop: 6, padding: '0 7px' }}>Saved characters</div>}
          {presetNames.map((n) => (
            <div key={n} onClick={() => { onAdd('preset', n); setAddOpen(false); }} {...hover} style={{ ...menuItem, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n}</div>
          ))}
        </div>
      )}
    </div>
  );
}
