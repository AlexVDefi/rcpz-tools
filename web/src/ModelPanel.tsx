import { useState, type CSSProperties, type ReactNode } from 'react';
import { Panel, Section, Switch, Tool, useMobileUI } from './ui/Panel';
import { IcoChevron, IcoCopy, IcoEye, IcoEyeOff, IcoLock, IcoPlus, IcoTimeline, IcoTrash, IcoX, Svg } from './ui/icons';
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
  onOpenTimeline?: () => void;
};

const secLabel: CSSProperties = { fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 };
const rowLabel: CSSProperties = { fontSize: 11, color: 'var(--muted)', flexShrink: 0 };
const unit: CSSProperties = { fontSize: 11, color: 'var(--muted)' };
const fieldStyle: CSSProperties = { width: 56, height: 24, boxSizing: 'border-box', fontSize: 12, padding: '0 4px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' };
const selStyle: CSSProperties = { flex: 1, minWidth: 0, height: 24, fontSize: 12, padding: '0 4px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' };
const menuItem: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, width: '100%', boxSizing: 'border-box', padding: '5px 7px', border: 0, borderRadius: 6, background: 'transparent', fontSize: 12, textAlign: 'left', cursor: 'pointer', color: 'var(--text)' };
const AXIS = ['X', 'Y', 'Z'];
const MAX_ACTORS = 8;
const IcoFacing = () => <Svg size={12}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></Svg>;

export function ModelPanel({ engine, actors, activeId, selActors, selProps, boneTick, presetNames, onAdd, animals, bump, onClose, onExportPair, onGroupPhoto, onOpenTimeline }: ModelPanelProps) {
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
      <Tool onClick={() => { eng?.clearSelection(); bump(); }} title="Deselect (it stays active)"><IcoX size={15} /></Tool>
      <span style={{ flex: 1 }} />
      <Tool danger onClick={() => { const act = eng?.actorById(a.id); if (act) { eng?.removeActor(act); bump(); } }} disabled={!canDelete}
        title={!canDelete ? "Can't delete the last survivor" : 'Delete (Del, Ctrl+Z to undo)'}><IcoTrash /></Tool>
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
                <input type="range" aria-label={`Position ${AXIS[i]}`} min={-8} max={8} step={0.01} value={a.pos[i]} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)', opacity: i === 1 && a.stick ? 0.4 : 1 }} />
                <input type="number" aria-label={`Position ${AXIS[i]} value`} step={0.05} value={Number(a.pos[i].toFixed(3))} disabled={i === 1 && a.stick} onChange={(e) => setPos(i, Number(e.target.value))} style={fieldStyle} />
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }} title="Facing">
              <span style={{ ...rowLabel, width: 12, display: 'grid' }}><IcoFacing /></span>
              <input type="range" aria-label="Facing" min={-180} max={180} step={1} value={facingDeg} disabled={a.autoFace} onChange={(e) => { eng?.setActorFacingDeg(a.id, Number(e.target.value)); bump(); }} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)', opacity: a.autoFace ? 0.4 : 1 }} />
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
                label="Follow" title={!others.length ? 'Add another survivor or animal first' : held ? 'The pair places this survivor. Following unpairs it.' : 'Follow another survivor or animal. Its own position keys stack on top.'} />
            </div>
            {fl && (<>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                <span style={{ ...rowLabel, width: 46 }}>Target</span>
                <select value={fl.target} onChange={(e) => setFollow({ target: e.target.value })} style={selStyle}>
                  {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <span style={{ ...rowLabel, width: 46 }}>Handle</span>
                <select value={fl.bone ?? ''} onChange={(e) => setFollow({ bone: e.target.value || null })} style={selStyle}
                  title="Follow a hand or another handle">
                  <option value="">Whole body</option>
                  {(eng?.followBoneOptions(fl.target) ?? []).map((h) => <option key={h.bone} value={h.bone}>{h.label}</option>)}
                </select>
              </div>
              <div style={{ ...secLabel, marginTop: 8 }} title="Measured from where the target faces, so it turns with it">Offset</div>
              {(['Right', 'Up', 'Forward'] as const).map((lbl, i) => (
                <div key={lbl} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <span style={{ ...rowLabel, width: 46 }}>{lbl}</span>
                  <input type="range" aria-label={`Offset ${lbl}`} min={-4} max={4} step={0.05} value={fl.offset[i]} onChange={(e) => { const o = [...fl.offset] as [number, number, number]; o[i] = Number(e.target.value); setFollow({ offset: o }); }} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)' }} />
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
            {onOpenTimeline && (
              <button type="button" className="secondary" onClick={onOpenTimeline} title="Set start, speed, loop and sequences on the timeline"
                style={{ marginTop: 8, height: 28, padding: '0 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}><IcoTimeline size={14} />Timing</button>
            )}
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
  const menuKeys = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAddOpen(false); setPicking(false); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  const popover: CSSProperties = { position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 20, marginTop: 4, background: 'var(--float)', border: '1px solid var(--line)', borderRadius: 8, padding: 4, overflow: 'auto', boxShadow: '0 12px 30px -10px rgba(0,0,0,.8)' };
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        <div style={{ ...secLabel, marginBottom: 0, flex: 1 }}>Survivors</div>
        <Tool onClick={() => { setAddOpen(!addOpen); setPicking(false); }} disabled={full} active={addOpen && !full}
          title={full ? `The scene holds up to ${MAX_ACTORS}` : 'Add a survivor or animal'}><IcoPlus /></Tool>
      </div>
      <div role="list" aria-label="Survivors in the scene" style={{ display: 'flex', flexDirection: 'column', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
        {actors.map((x) => {
          const sel = selActors.includes(x.id), active = x.id === activeId;
          const select = () => { const act = engine?.actorById(x.id); if (act) engine?.selectActor(act); bump(); };
          return (
            <div key={x.id} role="listitem"
              style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: m ? 40 : 28, padding: '0 4px 0 8px', fontSize: 12, background: sel ? 'var(--accent-soft)' : 'transparent', color: sel ? 'var(--accent-text)' : 'var(--text)' }}>
              {renaming === x.id ? (<>
                <span aria-hidden style={{ width: 6, height: 6, borderRadius: 999, flexShrink: 0, background: active ? 'var(--warn)' : 'transparent', border: active ? 'none' : '1px solid var(--line)' }} />
                <input autoFocus defaultValue={x.name} aria-label="Survivor name" onBlur={(e) => { engine?.renameActor(x.id, e.target.value.trim() || x.name); setRenaming(null); bump(); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }}
                  style={{ flex: 1, minWidth: 0, height: 22, fontSize: 12, padding: '0 4px', borderRadius: 4, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' }} />
              </>) : (
                <button type="button" className="pz-rowbtn" onClick={select} onDoubleClick={() => setRenaming(x.id)} onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); setRenaming(x.id); } }}
                  aria-pressed={sel} aria-label={`${x.name}${active ? ', active' : ''}`} title={active ? 'Active (the tabs edit this one). F2 or double-click to rename' : 'Make active. F2 or double-click to rename'}
                  style={{ gap: 6, minHeight: m ? 40 : 28, color: 'inherit' }}>
                  <span aria-hidden style={{ width: 6, height: 6, borderRadius: 999, flexShrink: 0, background: active ? 'var(--warn)' : 'transparent', border: active ? 'none' : '1px solid var(--line)' }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: x.hidden ? 0.45 : 1 }}>{x.name}</span>
                </button>
              )}
              {x.locked && <span title="Locked" style={{ display: 'grid', color: 'var(--muted)' }}><IcoLock size={12} /></span>}
              <button type="button" className="pz-mini" title={x.hidden ? 'Show' : 'Hide'} aria-label={`${x.hidden ? 'Show' : 'Hide'} ${x.name}`} aria-pressed={!!x.hidden} onClick={() => { engine?.setActorHidden(x.id, !x.hidden); bump(); }}
                style={{ width: 24, height: 24, color: 'var(--muted)', opacity: x.hidden ? 0.6 : 1 }}>{x.hidden ? <IcoEyeOff size={13} /> : <IcoEye size={13} />}</button>
            </div>
          );
        })}
      </div>
      {addOpen && !full && picking && (
        <div style={{ ...popover, maxHeight: 360 }} onKeyDown={menuKeys}>
          <button type="button" autoFocus onClick={() => setPicking(false)} {...hover} style={{ ...menuItem, color: 'var(--muted)', marginBottom: 4 }}><IcoChevron rot={90} />Back</button>
          <AnimalPicker animals={animals.list} thumb={animals.thumb} onPick={(key) => { animals.onAdd(key); setAddOpen(false); setPicking(false); }} />
        </div>
      )}
      {addOpen && !full && !picking && (
        <div role="menu" aria-label="Add" style={{ ...popover, maxHeight: 220 }} onKeyDown={menuKeys}>
          <button type="button" role="menuitem" autoFocus onClick={() => { onAdd('blank'); setAddOpen(false); }} {...hover} style={menuItem}>Blank survivor</button>
          <button type="button" role="menuitem" aria-haspopup="true" onClick={() => setPicking(true)} {...hover} style={menuItem}><span style={{ flex: 1 }}>Animal</span><IcoChevron rot={-90} /></button>
          <button type="button" role="menuitem" onClick={() => { onAdd('duplicate'); setAddOpen(false); }} {...hover} style={menuItem}>Duplicate active</button>
          {onGroupPhoto && <button type="button" role="menuitem" onClick={() => { onGroupPhoto(); setAddOpen(false); }} {...hover} style={menuItem}>Group photo from a crowd file</button>}
          {presetNames.length > 0 && <div role="presentation" style={{ ...secLabel, marginTop: 6, padding: '0 7px' }}>Library</div>}
          {presetNames.map((n) => (
            <button key={n} type="button" role="menuitem" onClick={() => { onAdd('preset', n); setAddOpen(false); }} {...hover} style={{ ...menuItem, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n}</button>
          ))}
        </div>
      )}
    </div>
  );
}
