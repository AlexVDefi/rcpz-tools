import { useEffect, useMemo, useRef, useState } from 'react';
import type { CharacterEngine, LaneClip, SeqEntry } from './render/character-engine';
import { entryOf, sigOf, type SeqCatalogItem } from './sequence';
import { Switch, Tool } from './ui/Panel';
import { IcoChevron, IcoPlay, IcoPlus, IcoTrash, IcoX } from './ui/icons';

type Timing = { start: number; speed: number; loop: boolean };

/** A clip's file name without the rig prefix every game clip carries. */
export const plainClipName = (name: string): string => name.replace(/^(Child_)?Bob_/, '');

/** A survivor's clip on its timeline lane: drag to move it in time, drag its end to change its speed, click for its settings. */
export function ClipBar({ engine, actorId, clip, fps, xOfF, pxPerFrame, lastX, top, height, active, onOpen, bump, label: shown, owner }: {
  engine: CharacterEngine; actorId: string; clip: LaneClip; fps: number;
  xOfF: (f: number) => number; pxPerFrame: number; lastX: number; top: number; height: number; active: boolean;
  onOpen: (el: HTMLElement) => void; bump: () => void;
  /** The readable name; the file name stays in the tooltip. */
  label?: string;
  /** Whose clip this is, written on the bar where the timeline has no name column. */
  owner?: string;
}) {
  const drag = useRef<{ mode: 'move' | 'stretch'; x0: number; start0: number; len0: number; before: Timing; moved: boolean } | null>(null);
  const [live, setLive] = useState(false);
  if (clip.len <= 0) {
    return (
      <button type="button" title="Not built yet. Click to open" onClick={(e) => onOpen(e.currentTarget)}
        style={{ all: 'unset', boxSizing: 'border-box', position: 'absolute', left: xOfF(clip.start), top, height, padding: '0 6px', display: 'flex', alignItems: 'center', fontSize: 10, borderRadius: 4, border: '1px dashed var(--muted)', color: 'var(--muted)', cursor: 'pointer', whiteSpace: 'nowrap', zIndex: 2 }}>
        Sequence ({clip.seqCount})
      </button>
    );
  }
  const x0 = xOfF(clip.start), w = Math.max(4, xOfF(clip.start + clip.len) - x0);
  const ghosts: number[] = [];
  if (clip.loop && clip.len * pxPerFrame >= 6) for (let f = clip.start + clip.len; xOfF(f) < lastX && ghosts.length < 200; f += clip.len) ghosts.push(f);
  const down = (e: React.PointerEvent, mode: 'move' | 'stretch') => {
    if (e.button !== 0) return;
    e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const t = engine.actorClipTiming(actorId); if (!t) return;
    drag.current = { mode, x0: e.clientX, start0: clip.start, len0: clip.len, before: t, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
    d.moved = true; setLive(true);
    const dF = (e.clientX - d.x0) / Math.max(1e-6, pxPerFrame);
    if (d.mode === 'move') {
      const start = Math.max(0, Math.round(d.start0 + dF));
      engine.setActorClipTiming(actorId, start / fps, d.before.speed, d.before.loop);
    } else {
      const len = Math.max(2, Math.round(d.len0 + dF));
      engine.setActorClipTiming(actorId, d.before.start, Math.max(0.05, Math.min(20, d.before.speed * d.len0 / len)), d.before.loop);
    }
    bump();
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current; drag.current = null; setLive(false);
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (!d) return;
    e.stopPropagation();
    if (d.moved) { engine.commitClipTiming(actorId, d.before); bump(); } else onOpen(e.currentTarget as HTMLElement);
  };
  const tone = active ? 'var(--accent)' : 'var(--muted)';
  const label = clip.segments ? clip.segments.map((s) => s.label).join(' > ') : clip.name;
  const text = `${owner ? `${owner} · ` : ''}${shown ?? clip.name}`;
  return (<>
    {ghosts.map((f) => (
      <div key={f} title="Loops" style={{ position: 'absolute', left: xOfF(f), width: Math.max(2, xOfF(f + clip.len) - xOfF(f)), top: top + 2, height: height - 4, borderRadius: 4, border: `1px dashed color-mix(in srgb, ${tone} 45%, transparent)`, pointerEvents: 'none', zIndex: 1 }} />
    ))}
    <div title={`${owner ? `${owner}: ` : ''}${label} (${clip.speed.toFixed(2)}x). Drag to move, drag the end for speed, click for settings`}
      onPointerDown={(e) => down(e, 'move')} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setLive(false); }}
      style={{ position: 'absolute', left: x0, width: w, top, height, borderRadius: 4, overflow: 'hidden', cursor: live ? 'grabbing' : 'grab', zIndex: 2, touchAction: 'none', fontSize: 10, lineHeight: `${height - 2}px`,
        background: `color-mix(in srgb, ${tone} ${active ? 26 : 16}%, var(--well))`, border: `1px solid color-mix(in srgb, ${tone} 70%, transparent)` }}>
      {clip.segments ? clip.segments.map((s, i) => (
        <div key={i} style={{ position: 'absolute', top: 0, bottom: 0, left: `${(s.start / Math.max(1e-6, clip.len)) * 100}%`, width: `${(s.dur / Math.max(1e-6, clip.len)) * 100}%`, borderLeft: i ? '1px solid color-mix(in srgb, var(--text) 35%, transparent)' : undefined, overflow: 'hidden', pointerEvents: 'none' }}>
          {s.blend > 0 && <div style={{ position: 'absolute', inset: 0, right: 'auto', width: `${(s.blend / Math.max(1e-6, s.dur)) * 100}%`, background: 'linear-gradient(90deg, color-mix(in srgb, var(--warn) 40%, transparent), transparent)' }} />}
          <span style={{ position: 'relative', display: 'block', fontSize: 10, lineHeight: `${height - 2}px`, padding: '0 4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text)' }}>{plainClipName(s.label)}</span>
        </div>
      )) : (
        <span style={{ display: 'block', fontSize: 10.5, fontWeight: active ? 600 : 400, lineHeight: `${height - 2}px`, padding: '0 10px 0 5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: active ? 'var(--text)' : 'color-mix(in srgb, var(--text) 75%, transparent)', pointerEvents: 'none' }}>{text}</span>
      )}
      <div title="Drag to change speed" onPointerDown={(e) => down(e, 'stretch')} onPointerMove={move} onPointerUp={up}
        style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 6, cursor: 'ew-resize', background: `color-mix(in srgb, ${tone} 55%, transparent)` }} />
    </div>
  </>);
}

const num = { width: 54, height: 24, boxSizing: 'border-box', fontSize: 12, padding: '0 6px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' } as const;
const tiny = { width: 24, height: 24 } as const;

/** Everything about when and what a survivor plays: start, speed, loop, and the clips it plays in a row. */
export function ClipMenu({ engine, actorId, at, catalog, currentId, building, onBuild, onClose, bump }: {
  engine: CharacterEngine; actorId: string; at: { left: number; bottom: number };
  catalog: SeqCatalogItem[]; currentId: string | null; building: boolean;
  onBuild: (actorId: string) => void; onClose: () => void; bump: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(false);
  useEffect(() => {
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', off, true); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc); };
  }, [onClose]);
  const info = engine.listActors().find((a) => a.id === actorId);
  const t = engine.actorClipTiming(actorId);
  const entries = engine.actorSequence(actorId);
  const built = engine.actorSeqSig(actorId);
  const stale = !!entries.length && built !== sigOf(entries);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (s ? catalog.filter((c) => c.name.toLowerCase().includes(s)) : catalog.filter((c) => !!c.savedPose)).slice(0, 40);
  }, [catalog, q]);
  if (!info || !t) return null;
  const current = catalog.find((c) => c.id === currentId) ?? null;
  const setTiming = (p: Partial<Timing>) => {
    const before = engine.actorClipTiming(actorId); if (!before) return;
    const n = { ...before, ...p };
    engine.setActorClipTiming(actorId, Math.max(0, n.start), Math.max(0.05, n.speed), n.loop);
    engine.commitClipTiming(actorId, before); bump();
  };
  const write = (next: SeqEntry[]) => { engine.setActorSequence(actorId, next); bump(); };
  const add = (c: SeqCatalogItem) => { write([...entries, entryOf(c)]); setQ(''); setPick(false); };
  const patch = (i: number, p: Partial<SeqEntry>) => write(entries.map((e, k) => (k === i ? { ...e, ...p } : e)));
  const swap = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= entries.length) return; const n = [...entries]; [n[i], n[j]] = [n[j], n[i]]; write(n); };
  const left = Math.max(8, Math.min(at.left, window.innerWidth - 348));

  return (
    <div ref={ref} style={{ position: 'fixed', left, bottom: at.bottom, width: 340, maxHeight: '70vh', overflowY: 'auto', zIndex: 600, padding: 12, display: 'grid', gap: 10,
      background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 16px 40px -12px rgba(0,0,0,.85)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 600, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{info.name}</span>
        <Tool onClick={onClose} title="Close (Esc)"><IcoX size={13} /></Tool>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }} title="Delay before the clip starts">
          Start<input key={`s${t.start}`} type="number" min={0} step={0.1} defaultValue={+t.start.toFixed(2)} onBlur={(e) => setTiming({ start: Number(e.target.value) || 0 })} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} style={num} />s
        </label>
        <label style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
          Speed<input key={`v${t.speed}`} type="number" min={0.05} step={0.05} defaultValue={+t.speed.toFixed(2)} onBlur={(e) => setTiming({ speed: Number(e.target.value) || 1 })} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} style={num} />x
        </label>
        <Switch on={t.loop} onChange={(v) => setTiming({ loop: v })} label="Loop" title="Repeat until the scene ends" />
      </div>

      <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, display: 'grid', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', flex: 1 }} title="Clips played in order, with fades">Sequence</span>
          {!!entries.length && <Tool onClick={() => { if (window.confirm('Clear this sequence?')) write([]); }} title="Clear sequence"><IcoTrash size={13} /></Tool>}
        </div>
        {entries.map((e, i) => (
          <div key={e.key} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 11, color: 'var(--muted)', width: 14 }}>{i + 1}</span>
            <span title={e.name} style={{ fontSize: 12, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.name}</span>
            <input type="number" min={1} step={1} value={e.loops} title="Times to play" onChange={(ev) => patch(i, { loops: Math.max(1, Math.round(Number(ev.target.value) || 1)) })} style={{ ...num, width: 40 }} />
            {i > 0 ? <input type="number" min={0} step={0.05} value={e.blend} title="Fade-in (seconds)" onChange={(ev) => patch(i, { blend: Math.max(0, Number(ev.target.value) || 0) })} style={{ ...num, width: 46 }} /> : <span style={{ width: 46 }} />}
            <button type="button" className="iconbtn" disabled={i === 0} title="Earlier" aria-label="Earlier" onClick={() => swap(i, -1)} style={tiny}><IcoChevron rot={180} /></button>
            <button type="button" className="iconbtn" disabled={i === entries.length - 1} title="Later" aria-label="Later" onClick={() => swap(i, 1)} style={tiny}><IcoChevron /></button>
            <button type="button" className="iconbtn danger" title="Remove" aria-label="Remove" onClick={() => write(entries.filter((_, k) => k !== i))} style={tiny}><IcoX /></button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', position: 'relative' }}>
          <input value={q} placeholder={entries.length ? 'Add another animation' : 'Add an animation'} aria-label="Add an animation"
            onChange={(e) => { setQ(e.target.value); setPick(true); }} onFocus={() => setPick(true)}
            onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) add(results[0]); }}
            style={{ ...num, width: 'auto', flex: 1, height: 28 }} />
          <Tool disabled={!current} onClick={() => current && add(current)} title={current ? `Add ${current.name}` : 'Play an animation first'}><IcoPlus size={14} /></Tool>
          {pick && results.length > 0 && (
            <div style={{ position: 'absolute', left: 0, right: 34, top: '100%', marginTop: 4, maxHeight: 220, overflowY: 'auto', background: 'var(--float)', border: '1px solid var(--line)', borderRadius: 8, padding: 4, zIndex: 2 }}>
              {!q.trim() && <div style={{ fontSize: 11, color: 'var(--muted)', padding: '4px 8px 2px' }}>Saved animations (type to search all)</div>}
              {results.map((c) => (
                <div key={c.id} className="pz-row" onMouseDown={(ev) => { ev.preventDefault(); add(c); }}
                  style={{ padding: '5px 8px', borderRadius: 6, fontSize: 12, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                  <span style={{ color: 'var(--muted)', fontSize: 11, flexShrink: 0 }}>{c.savedPose ? 'Saved' : c.format}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        {!!entries.length && (
          <button type="button" className="pz-tool pz-primary" disabled={building || (!stale && !!built)} onClick={() => onBuild(actorId)} style={{ justifySelf: 'start' }}
            title={stale ? 'Blend and play' : 'Already playing'}>
            {building ? <span className="spinner" /> : <IcoPlay size={13} />}{building ? 'Building' : built && !stale ? 'Playing' : built ? 'Rebuild' : 'Play sequence'}
          </button>
        )}
      </div>
    </div>
  );
}
