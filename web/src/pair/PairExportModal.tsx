import { useMemo, useState, type CSSProperties } from 'react';
import type { CharacterEngine } from '../render/character-engine';
import { nativeBridge } from '../platform/native-fs';
import { makeZip } from '../anim-edit/zip';
import { defaultPairNames, heldNodeXml, holderNodeXml, offsetsRecord, type PairNames } from './grapple-export';

const input: CSSProperties = { fontSize: 12, padding: '5px 7px', borderRadius: 6, border: '1px solid var(--line)', background: '#14141a', color: 'var(--text)', minWidth: 0 };
const btn = (accent: boolean): CSSProperties => ({ padding: '7px 14px', fontSize: 12.5, borderRadius: 7, cursor: 'pointer', border: `1px solid ${accent ? 'var(--accent)' : 'var(--line)'}`, background: accent ? 'var(--accent)' : 'var(--panel)', color: accent ? '#fff' : 'var(--text)' });
const pre: CSSProperties = { margin: 0, padding: 8, fontSize: 10.5, lineHeight: 1.45, background: '#0b0b10', border: '1px solid var(--line)', borderRadius: 6, overflow: 'auto', maxHeight: 150, whiteSpace: 'pre', fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace' };

type Props = { engine: CharacterEngine; onClose: () => void; toast: (msg: string) => void };

export function PairExportModal({ engine, onClose, toast }: Props) {
  const p = engine.pairState();
  const [base, setBase] = useState('Tackle');
  const [names, setNames] = useState<PairNames>(() => defaultPairNames('Tackle'));
  const [busy, setBusy] = useState(false);
  const setName = (k: keyof PairNames, v: string | boolean) => setNames((n) => ({ ...n, [k]: v }));
  const g = p?.game;
  const lua = useMemo(() => (g ? offsetsRecord(names, g) : ''), [names, g]);
  if (!p || !g) return null;

  const build = () => {
    const { files, errors } = engine.exportPairFiles({ holder: names.holderAnim, held: names.heldAnim });
    const enc = new TextEncoder();
    const out = files.map((f) => ({ name: f.name + '.x', bytes: enc.encode(f.text) }));
    if (files.length === 2) {
      out.push({ name: names.holderNode + '.xml', bytes: enc.encode(holderNodeXml(names, g)) });
      out.push({ name: names.heldNode + '.xml', bytes: enc.encode(heldNodeXml(names)) });
      out.push({ name: 'GrappleOffsets-record.lua', bytes: enc.encode(lua + '\n') });
    }
    return { out, errors, ok: files.length === 2 };
  };
  const downloadZip = () => {
    if (busy) return;
    setBusy(true);
    try {
      const { out, errors, ok } = build();
      if (!ok) { toast('pair export failed: ' + (errors[0] ?? 'nothing baked')); return; }
      const url = URL.createObjectURL(new Blob([makeZip(out) as BlobPart], { type: 'application/zip' }));
      const a = document.createElement('a'); a.href = url; a.download = `${names.holderAnim}-pair.zip`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      toast(`exported ${names.holderAnim} + ${names.heldAnim}`);
      onClose();
    } finally { setBusy(false); }
  };
  const saveFolder = async () => {
    const b = nativeBridge(); if (!b?.writeFile || busy) return;
    setBusy(true);
    try {
      const { out, errors, ok } = build();
      if (!ok) { toast('pair export failed: ' + (errors[0] ?? 'nothing baked')); return; }
      const dir = await b.pickDirectory('pair-export'); if (!dir) return;
      const root = dir.replace(/[\\/]$/, '');
      for (const f of out) await b.writeFile(`${root}/${f.name}`, f.bytes);
      toast(`wrote ${out.length} files to ${root}`);
      onClose();
    } catch (e) { toast('export failed: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(false); }
  };

  const row = (label: string, k: keyof PairNames, title: string) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }} title={title}>
      <span style={{ width: 110, fontSize: 11.5, color: 'var(--muted)' }}>{label}</span>
      <input value={names[k] as string} onChange={(e) => setName(k, e.target.value)} style={{ ...input, flex: 1 }} />
    </label>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000bb', zIndex: 470, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 96vw)', maxHeight: '92vh', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>Export paired animation</span>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{p.holderName} holds {p.heldName}</span>
          <span style={{ flex: 1 }} />
          <span role="button" onClick={onClose} title="Close" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px', fontSize: 15 }}>✕</span>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }} title="Fills in every name below">
          <span style={{ width: 110, fontSize: 11.5, color: 'var(--muted)' }}>Name</span>
          <input value={base} onChange={(e) => { setBase(e.target.value); setNames((n) => ({ ...defaultPairNames(e.target.value), looped: n.looped })); }} style={{ ...input, flex: 1 }} />
        </label>
        {row('Holder clip', 'holderAnim', `${p.holderName}'s ${p.holderClip ?? 'clip'}`)}
        {row('Held clip', 'heldAnim', `${p.heldName}'s ${p.heldClip ?? 'clip'}`)}
        {row('Holder node', 'holderNode', 'Grappler AnimNode name')}
        {row('Held node', 'heldNode', 'Grappled AnimNode name')}
        {row('Grapple type', 'grappleType', 'sharedGrappleType')}
        {row('Label', 'label', 'Grapple editor label')}
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, cursor: 'pointer' }}>
          <input type="checkbox" checked={names.looped} onChange={(e) => setName('looped', e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          Looping grapple
        </label>
        {!g.exact && <div style={{ fontSize: 11, color: '#ffb034' }}>Side-on turns lose the forward offset in game</div>}
        {Math.abs(g.side) > 0.001 && <div style={{ fontSize: 11, color: 'var(--muted)' }}>Side needs the PLZ grapple patch</div>}
        {p.stretch != null && Math.abs(p.stretch - 1) > 0.02 && <div style={{ fontSize: 11, color: '#ffb034' }}>The held clip plays at {Math.round(100 / p.stretch)}% speed in game</div>}
        <div>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4, display: 'flex' }}>
            GrappleOffsets.lua record<span style={{ flex: 1 }} />
            <span role="button" onClick={() => { void navigator.clipboard?.writeText(lua).then(() => toast('copied')); }} style={{ cursor: 'pointer', textTransform: 'none', letterSpacing: 0, color: 'var(--accent)' }}>copy</span>
          </div>
          <pre style={pre}>{lua}</pre>
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--muted)', lineHeight: 1.5 }}>Both clips, both AnimNode files and this record</div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {!!nativeBridge()?.writeFile && <button className="secondary" disabled={busy} onClick={() => void saveFolder()} style={btn(false)}>Save to folder…</button>}
          <button disabled={busy} onClick={downloadZip} style={btn(true)}>Download .zip</button>
        </div>
      </div>
    </div>
  );
}
