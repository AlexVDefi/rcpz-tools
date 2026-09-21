import { useEffect, useMemo, useState } from 'react';
import { parseWorklist, worklistProgress, STATUS_COLOR, type Worklist } from './anim-worklist';
import type { CharacterEngine } from './render/character-engine';

type Props = {
  engine: CharacterEngine;
  clipNames: string[];       // every clip in the loaded game / mods, to flag list entries nothing can open
  boneTick: number;
  onClose: () => void;
  bump: () => void;
  toast: (msg: string) => void;
};

const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '7px 9px', fontSize: 12.5 } as const;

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

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000bb', zIndex: 480, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(760px, 94vw)', height: 'min(720px, 90vh)', display: 'flex', flexDirection: 'column', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '14px 16px 10px' }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>Worklist</span>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>the clips this project sets out to author</span>
          <span style={{ flex: 1 }} />
          <span role="button" onClick={onClose} title="Close (Esc)" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px', fontSize: 15 }}>✕</span>
        </div>

        {current && !importing ? (<>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 16px', background: '#00000033', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>{current.name}</span>
            <div style={{ flex: 1, height: 7, borderRadius: 999, background: '#ffffff14', overflow: 'hidden', minWidth: 60 }}>
              <div style={{ width: `${pct}%`, height: '100%', background: STATUS_COLOR.done, transition: 'width .2s' }} />
            </div>
            <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap' }}><b style={{ color: 'var(--text)' }}>{progress.done}</b> / {progress.total} done ({pct}%)</span>
          </div>

          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 16px 10px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ color: 'var(--muted)', fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '.05em' }}>
                  <th style={{ textAlign: 'left', padding: '8px 0', fontWeight: 500 }}>Group</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 500, width: 58 }}>Done</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 500, width: 58 }}>WIP</th>
                  <th style={{ textAlign: 'right', padding: '8px 0', fontWeight: 500, width: 52 }}>Total</th>
                  <th style={{ width: 90 }} />
                </tr>
              </thead>
              <tbody>
                {progress.groups.map((g) => (
                  <tr key={g.group} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={{ padding: '7px 0' }}>{g.group}</td>
                    <td style={{ textAlign: 'right', padding: '7px 10px', color: g.done ? STATUS_COLOR.done : 'var(--muted)' }}>{g.done}</td>
                    <td style={{ textAlign: 'right', padding: '7px 10px', color: g.wip ? STATUS_COLOR.wip : 'var(--muted)' }}>{g.wip}</td>
                    <td style={{ textAlign: 'right', padding: '7px 0', color: 'var(--muted)' }}>{g.total}</td>
                    <td style={{ padding: '7px 0 7px 10px' }}>
                      <div style={{ height: 5, borderRadius: 999, background: '#ffffff14', overflow: 'hidden' }}>
                        <div style={{ width: `${g.total ? (g.done / g.total) * 100 : 0}%`, height: '100%', background: STATUS_COLOR.done }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!!missing.length && (
              <div title={missing.slice(0, 40).join('\n')} style={{ marginTop: 12, fontSize: 11.5, color: '#ffd23f', lineHeight: 1.5 }}>
                {missing.length} clip{missing.length === 1 ? '' : 's'} on this list are not in the currently loaded game / mods, so they cannot be opened or exported here. They stay on the list.
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, padding: '10px 16px 14px', borderTop: '1px solid var(--line)' }}>
            <button className="secondary" onClick={() => setImporting(true)} style={{ padding: '8px 14px', fontSize: 12.5, borderRadius: 6, border: '1px solid var(--line)' }}>Replace list…</button>
            <span style={{ flex: 1 }} />
            <button className="secondary" onClick={() => { engine.setClipStatus(current.items.map((i) => i.name), 'todo'); bump(); toast('progress reset'); }}
              title="Put every clip back to 'to do' (the list itself is kept)" style={{ padding: '8px 14px', fontSize: 12.5, borderRadius: 6, border: '1px solid var(--line)' }}>Reset progress</button>
            <button className="secondary" onClick={() => { engine.loadWorklist(null); bump(); setImporting(true); toast('worklist removed'); }}
              title="Drop the list and its progress. Your animation edits are untouched." style={{ padding: '8px 14px', fontSize: 12.5, borderRadius: 6, border: '1px solid var(--line)' }}>Remove list</button>
          </div>
        </>) : (<>
          <div style={{ padding: '2px 16px 10px', fontSize: 12, color: 'var(--muted)', lineHeight: 1.55 }}>
            Paste a list of clip names, or open a markdown document. Only fenced code blocks are read, the
            nearest heading above names each group, and series like <code>Bob_IdleExt01 .. Bob_IdleExt05</code> expand.
            {current && <span style={{ color: '#ffd23f' }}> Loading replaces the current list and its progress.</span>}
          </div>
          <div style={{ display: 'flex', gap: 8, padding: '0 16px 10px', alignItems: 'center' }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="list name" style={{ ...input, flex: 1 }} />
            <button className="secondary" onClick={pickFile} style={{ padding: '7px 14px', fontSize: 12.5, borderRadius: 6, border: '1px solid var(--line)', whiteSpace: 'nowrap' }}>Open .md / .txt…</button>
          </div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={'## Tier 1 - locomotion\n```\nBob_Idle   Bob_Walk   Bob_Run\nBob_IdleExt01 .. Bob_IdleExt05\n```'}
            spellCheck={false}
            style={{ flex: 1, minHeight: 0, margin: '0 16px', resize: 'none', ...input, fontFamily: 'ui-monospace, monospace', fontSize: 12, lineHeight: 1.5 }} />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '12px 16px 14px' }}>
            <span style={{ fontSize: 11.5, color: 'var(--muted)', flex: 1, minWidth: 0 }}>
              {preview
                ? <>Found <b style={{ color: 'var(--text)' }}>{preview.items.length}</b> clips in {new Set(preview.items.map((i) => i.group)).size} groups{previewMissing ? <span style={{ color: '#ffd23f' }}> · {previewMissing} not in this install</span> : null}</>
                : 'Nothing pasted yet.'}
            </span>
            {current && <button className="secondary" onClick={() => setImporting(false)} style={{ padding: '8px 14px', fontSize: 12.5, borderRadius: 6, border: '1px solid var(--line)' }}>Cancel</button>}
            <button disabled={!preview?.items.length} onClick={() => preview && load(preview)}
              style={{ padding: '9px 18px', fontSize: 12.5, borderRadius: 6, whiteSpace: 'nowrap', cursor: preview?.items.length ? 'pointer' : 'default', border: `1px solid ${preview?.items.length ? 'var(--accent)' : 'var(--line)'}`, background: preview?.items.length ? 'var(--accent)' : 'var(--panel)', color: preview?.items.length ? '#fff' : 'var(--muted)' }}>
              Load {preview?.items.length || ''} clips
            </button>
          </div>
        </>)}
      </div>
    </div>
  );
}
