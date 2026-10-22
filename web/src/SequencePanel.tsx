import { useEffect, useMemo, useRef, useState } from 'react';
import type { CharacterEngine, SeqSegment } from './render/character-engine';

export type SeqEntry = { key: string; rel: string; id: string; name: string; format: string; savedName?: string; loops: number; blend: number };
export type SeqCatalogItem = { id: string; name: string; rel: string; format: string; savedPose?: { name: string; base: { id: string; name: string; rel: string; format: string } } };

export const SEQ_STORE = 'pz-sequence';
export const DEFAULT_BLEND = 0.25;

export function entryOf(c: SeqCatalogItem): SeqEntry {
  const base = c.savedPose?.base ?? c;
  return {
    key: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    rel: base.rel, id: base.id, format: base.format, name: c.name,
    ...(c.savedPose ? { savedName: c.savedPose.name } : {}),
    loops: 1, blend: DEFAULT_BLEND,
  };
}

type Props = {
  engine: CharacterEngine;
  entries: SeqEntry[];
  setEntries: (e: SeqEntry[]) => void;
  catalog: SeqCatalogItem[];
  currentId: string | null;
  builtSig: string | null;               // the entries the playing sequence was built from
  building: boolean;
  onPlay: () => void;
  onClose: () => void;
  isMobile: boolean;
};

export const sigOf = (entries: SeqEntry[]) => JSON.stringify(entries.map((e) => [e.rel, e.savedName ?? '', e.loops, e.blend]));

const field: React.CSSProperties = { width: 46, fontSize: 11.5, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: '#14141a', color: 'var(--text)' };
const tiny: React.CSSProperties = { padding: '1px 6px', fontSize: 11, lineHeight: '16px', borderRadius: 5 };

export function SequencePanel({ engine, entries, setEntries, catalog, currentId, builtSig, building, onPlay, onClose, isMobile }: Props) {
  const [query, setQuery] = useState('');
  const [pickOpen, setPickOpen] = useState(false);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hits = q ? catalog.filter((c) => c.name.toLowerCase().includes(q)) : catalog.filter((c) => !!c.savedPose);
    return hits.slice(0, 40);
  }, [catalog, query]);
  const current = catalog.find((c) => c.id === currentId) ?? null;
  const add = (c: SeqCatalogItem) => { setEntries([...entries, entryOf(c)]); setQuery(''); setPickOpen(false); };
  const patch = (i: number, p: Partial<SeqEntry>) => setEntries(entries.map((e, k) => (k === i ? { ...e, ...p } : e)));
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= entries.length) return; const n = [...entries]; [n[i], n[j]] = [n[j], n[i]]; setEntries(n); };

  const layout: SeqSegment[] | null = builtSig ? engine.sequenceLayout() : null;
  const stale = !!layout && builtSig !== sigOf(entries);
  const total = layout?.length ? layout[layout.length - 1].start + layout[layout.length - 1].dur : 0;
  const headRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!layout || total <= 0) return;
    let raf = 0;
    const tick = () => { const el = headRef.current; if (el) el.style.left = `${Math.min(100, (engine.sequenceTime() / total) * 100)}%`; raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine, layout, total]);

  return (
    <div style={{ borderBottom: '1px solid rgba(255,255,255,.08)', padding: isMobile ? '6px 8px' : '8px 10px', display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' }}>SEQUENCE</span>
        <div style={{ position: 'relative', flex: '1 1 200px', maxWidth: 320 }}>
          <input value={query} placeholder="Add an animation..." onChange={(e) => { setQuery(e.target.value); setPickOpen(true); }} onFocus={() => setPickOpen(true)}
            onBlur={() => setTimeout(() => setPickOpen(false), 150)}
            onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) add(results[0]); if (e.key === 'Escape') setPickOpen(false); }}
            style={{ width: '100%', boxSizing: 'border-box', fontSize: 12, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--line)', background: '#14141a', color: 'var(--text)' }} />
          {pickOpen && results.length > 0 && (
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: '100%', marginBottom: 4, maxHeight: 260, overflowY: 'auto', background: '#16161c', border: '1px solid var(--line)', borderRadius: 8, zIndex: 30, boxShadow: '0 10px 30px -10px rgba(0,0,0,.8)' }}>
              {!query.trim() && <div style={{ fontSize: 10.5, color: 'var(--muted)', padding: '6px 10px 2px' }}>Saved animations (type to search every clip)</div>}
              {results.map((c) => (
                <div key={c.id} onMouseDown={(e) => { e.preventDefault(); add(c); }}
                  style={{ padding: '5px 10px', fontSize: 12, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 8 }}
                  onMouseEnter={(e) => { (e.currentTarget as HTMLDivElement).style.background = 'rgba(255,255,255,.06)'; }}
                  onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.background = ''; }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                  <span style={{ color: 'var(--muted)', fontSize: 10.5, flexShrink: 0 }}>{c.savedPose ? 'saved' : c.format}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <button className="secondary" disabled={!current} title={current ? `Add ${current.name}` : 'Play an animation first'} onClick={() => current && add(current)} style={{ padding: '4px 10px', fontSize: 12 }}>+ current</button>
        <span style={{ flex: 1 }} />
        <button disabled={!entries.length || building} onClick={onPlay}
          title="Stitch the animations together and play them, each fading in from the last one's final pose"
          style={{ padding: '4px 12px', fontSize: 12, borderRadius: 6, border: '1px solid var(--accent)', background: entries.length ? 'var(--accent)' : 'var(--panel)', color: entries.length ? '#fff' : 'var(--muted)', cursor: entries.length && !building ? 'pointer' : 'default' }}>
          {building ? 'building...' : stale ? 'Rebuild & play' : 'Play sequence'}
        </button>
        <button className="secondary" disabled={!entries.length} onClick={() => setEntries([])} style={{ padding: '4px 10px', fontSize: 12 }}>clear</button>
        <span role="button" title="Close the sequence" onClick={onClose} style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px' }}>✕</span>
      </div>

      {entries.length === 0
        ? <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>Add two or more animations to see how they flow into each other. Each one fades in from the last one's final pose over its fade time, like the game blends animations.</div>
        : (
          <div style={{ display: 'flex', alignItems: 'stretch', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
            {entries.map((e, i) => (
              <div key={e.key} style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {i > 0 && (
                  <label title="How long this animation fades in from the previous one's last pose" style={{ display: 'grid', justifyItems: 'center', fontSize: 10, color: 'var(--muted)', gap: 2 }}>
                    fade s
                    <input type="number" min={0} step={0.05} value={e.blend} onChange={(ev) => patch(i, { blend: Math.max(0, Number(ev.target.value) || 0) })} style={field} />
                  </label>
                )}
                <div style={{ border: '1px solid var(--line)', background: 'var(--panel)', borderRadius: 8, padding: '5px 8px', display: 'grid', gap: 4, minWidth: 130, maxWidth: 210 }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
                    <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{i + 1}</span>
                    <span title={e.name} style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.name}</span>
                    {e.savedName && <span style={{ fontSize: 9.5, color: 'var(--muted)', border: '1px solid var(--line)', borderRadius: 999, padding: '0 5px', flexShrink: 0 }}>saved</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <label title="Play it this many times before moving on" style={{ fontSize: 10.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 3 }}>
                      x<input type="number" min={1} step={1} value={e.loops} onChange={(ev) => patch(i, { loops: Math.max(1, Math.round(Number(ev.target.value) || 1)) })} style={{ ...field, width: 38 }} />
                    </label>
                    <span style={{ flex: 1 }} />
                    <button className="secondary" disabled={i === 0} title="Move earlier" onClick={() => move(i, -1)} style={tiny}>&lt;</button>
                    <button className="secondary" disabled={i === entries.length - 1} title="Move later" onClick={() => move(i, 1)} style={tiny}>&gt;</button>
                    <button className="secondary" title="Remove from the sequence" onClick={() => setEntries(entries.filter((_, k) => k !== i))} style={tiny}>✕</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

      {layout && total > 0 && (
        <div title="Click to jump there" onClick={(ev) => { const r = (ev.currentTarget as HTMLDivElement).getBoundingClientRect(); engine.seek(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width))); }}
          style={{ position: 'relative', height: 22, borderRadius: 6, overflow: 'hidden', background: '#101015', border: '1px solid var(--line)', cursor: 'pointer', opacity: stale ? 0.5 : 1 }}>
          {layout.map((s, i) => (
            <div key={i} style={{ position: 'absolute', top: 0, bottom: 0, left: `${(s.start / total) * 100}%`, width: `${(s.dur / total) * 100}%`, borderLeft: i ? '1px solid rgba(255,255,255,.25)' : undefined, background: i % 2 ? 'rgba(91,140,255,.16)' : 'rgba(91,140,255,.08)', overflow: 'hidden' }}>
              {s.blend > 0 && <div title={`fades in over ${s.blend.toFixed(2)} s`} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: `${(s.blend / s.dur) * 100}%`, background: 'linear-gradient(90deg, rgba(255,176,52,.35), rgba(255,176,52,0))' }} />}
              <span style={{ position: 'relative', fontSize: 10.5, lineHeight: '22px', padding: '0 6px', whiteSpace: 'nowrap', color: 'var(--text)' }}>{s.label}</span>
            </div>
          ))}
          <div ref={headRef} style={{ position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1, background: '#5b8cff', pointerEvents: 'none' }} />
        </div>
      )}
      {stale && <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: -4 }}>The sequence changed since it was built: press Rebuild & play to see it.</div>}
    </div>
  );
}
