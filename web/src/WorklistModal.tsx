import { useEffect, useMemo, useState } from 'react';
import { parseWorklist, worklistProgress, STATUS_COLOR, type Worklist } from './anim-worklist';
import type { CharacterEngine } from './render/character-engine';
import { IconBtn, Tool } from './ui/Panel';
import { IcoFolderOpen, IcoReset, IcoTrash, IcoX } from './ui/icons';

type Props = {
  engine: CharacterEngine;
  clipNames: string[];       // every clip in the loaded game / mods, to flag list entries nothing can open
  boneTick: number;
  onClose: () => void;
  bump: () => void;
  toast: (msg: string) => void;
};

const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, height: 28, padding: '0 8px', fontSize: 12 } as const;
const btn = { height: 28, padding: '0 12px', fontSize: 12, borderRadius: 6, whiteSpace: 'nowrap' } as const;

/** The worklist: import a list of clips to author, then watch it fill in.
 *
 *  Import reads a markdown or plain-text document and mines only its fenced blocks, so a doc that
 *  discusses clips in prose contributes just the blocks that actually list them. */
export function WorklistModal({ engine, clipNames, boneTick, onClose, bump, toast }: Props) {
  void boneTick;
  const current = engine.worklist();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [importing, setImporting] = useState(!current);

  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);

  const preview = useMemo(() => (text.trim() ? parseWorklist(text, name.trim() || 'Worklist') : null), [text, name]);
  const progress = useMemo(() => worklistProgress(current), [current, boneTick]);
  const have = useMemo(() => new Set(clipNames.map((n) => n.toLowerCase())), [clipNames]);
  const missing = useMemo(() => (current?.items ?? []).filter((i) => !have.has(i.name.toLowerCase())).map((i) => i.name), [current, have]);
  const previewMissing = useMemo(() => (preview?.items ?? []).filter((i) => !have.has(i.name.toLowerCase())).length, [preview, have]);

  const pickFile = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.md,.txt,.markdown,text/plain,text/markdown';
    inp.onchange = async () => {
      const f = inp.files?.[0]; if (!f) return;
      setText(await f.text());
      if (!name.trim()) setName(f.name.replace(/\.[^.]+$/, ''));
    };
    inp.click();
  };

  const load = (w: Worklist) => {
    if (!w.items.length) { toast('no clip names found in that text'); return; }
    engine.loadWorklist(w); bump(); setImporting(false); setText('');
    toast(`worklist loaded: ${w.items.length} clips in ${new Set(w.items.map((i) => i.group)).size} groups`);
  };

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const th = { padding: '8px 10px', fontWeight: 500, textAlign: 'right', width: 58 } as const;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 480, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(760px, 94vw)', height: 'min(720px, 90vh)', display: 'flex', flexDirection: 'column', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden', boxShadow: '0 24px 70px var(--scrim)' }}>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 12px 12px 16px', borderBottom: '1px solid var(--line)' }}>
          <span style={{ flex: 1, fontWeight: 600, fontSize: 14 }} title="Clips you plan to make">Worklist</span>
          <IconBtn small title="Close (Esc)" onClick={onClose}><IcoX /></IconBtn>
        </div>

        {current && !importing ? (<>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 16px', background: 'var(--well)', borderBottom: '1px solid var(--line)' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>{current.name}</span>
            <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'var(--line)', overflow: 'hidden', minWidth: 60 }}>
              <div style={{ width: `${pct}%`, height: '100%', background: STATUS_COLOR.done, transition: 'width .2s' }} />
            </div>
            <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}><b style={{ color: 'var(--text)' }}>{progress.done}</b> / {progress.total} ({pct}%)</span>
          </div>

          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 16px 10px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ color: 'var(--muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em' }}>
                  <th style={{ textAlign: 'left', padding: '8px 0', fontWeight: 500 }}>Group</th>
                  <th style={th}>Done</th>
                  <th style={th}>WIP</th>
                  <th style={{ ...th, padding: '8px 0', width: 52 }}>Total</th>
                  <th style={{ width: 90 }} />
                </tr>
              </thead>
              <tbody>
                {progress.groups.map((g) => (
                  <tr key={g.group} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={{ padding: '6px 0' }}>{g.group}</td>
                    <td style={{ textAlign: 'right', padding: '6px 10px', color: g.done ? STATUS_COLOR.done : 'var(--muted)' }}>{g.done}</td>
                    <td style={{ textAlign: 'right', padding: '6px 10px', color: g.wip ? STATUS_COLOR.wip : 'var(--muted)' }}>{g.wip}</td>
                    <td style={{ textAlign: 'right', padding: '6px 0', color: 'var(--muted)' }}>{g.total}</td>
                    <td style={{ padding: '6px 0 6px 10px' }}>
                      <div style={{ height: 5, borderRadius: 999, background: 'var(--line)', overflow: 'hidden' }}>
                        <div style={{ width: `${g.total ? (g.done / g.total) * 100 : 0}%`, height: '100%', background: STATUS_COLOR.done }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!!missing.length && (
              <div title={missing.slice(0, 40).join('\n')} style={{ marginTop: 12, fontSize: 11, color: 'var(--warn)', lineHeight: 1.5 }}>
                {missing.length} not in this install. Can't open or export, but kept on the list.
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '10px 16px', borderTop: '1px solid var(--line)' }}>
            <button className="secondary" onClick={() => setImporting(true)} style={btn}>Replace list</button>
            <span style={{ flex: 1 }} />
            <Tool title="Reset progress: mark every clip as to do" onClick={() => { if (!window.confirm('Mark every clip as to do?')) return; engine.setClipStatus(current.items.map((i) => i.name), 'todo'); bump(); toast('Progress reset'); }}><IcoReset /></Tool>
            <Tool title="Remove the list. Your edits stay" onClick={() => { engine.loadWorklist(null); bump(); setImporting(true); toast('worklist removed'); }}><IcoTrash /></Tool>
          </div>
        </>) : (<>
          <div style={{ display: 'flex', gap: 6, padding: '12px 16px 10px', alignItems: 'center' }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="List name" style={{ ...input, flex: 1 }} />
            <Tool title="Open a .md or .txt file" onClick={pickFile}><IcoFolderOpen /></Tool>
            <span className="infoi">i<span className="tip" style={{ left: 'auto', right: -9 }}>Paste or open a list. Only names inside <code>```</code> blocks count, grouped by the heading above.</span></span>
          </div>
          {current && <div style={{ padding: '0 16px 8px', fontSize: 11, color: 'var(--warn)' }}>This replaces the current list and progress.</div>}
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={'## Tier 1 - locomotion\n```\nBob_Idle   Bob_Walk   Bob_Run\nBob_IdleExt01 .. Bob_IdleExt05\n```'}
            spellCheck={false}
            style={{ flex: 1, minHeight: 0, margin: '0 16px', resize: 'none', ...input, height: 'auto', padding: '8px', fontFamily: 'ui-monospace, monospace', lineHeight: 1.5 }} />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '12px 16px' }}>
            <span style={{ fontSize: 11, color: 'var(--muted)', flex: 1, minWidth: 0 }}>
              {preview
                ? <>Found <b style={{ color: 'var(--text)' }}>{preview.items.length}</b> clips in {new Set(preview.items.map((i) => i.group)).size} groups{previewMissing ? <span style={{ color: 'var(--warn)' }}> · {previewMissing} not in this install</span> : null}</>
                : 'Nothing pasted yet.'}
            </span>
            {current && <button className="secondary" onClick={() => setImporting(false)} style={btn}>Cancel</button>}
            <button disabled={!preview?.items.length} onClick={() => preview && load(preview)} style={{ ...btn, fontWeight: 600 }}>
              Load {preview?.items.length || ''} clips
            </button>
          </div>
        </>)}
      </div>
    </div>
  );
}
