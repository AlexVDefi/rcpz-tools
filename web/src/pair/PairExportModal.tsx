import { useMemo, useState, type CSSProperties } from 'react';
import type { CharacterEngine } from '../render/character-engine';
import { nativeBridge } from '../platform/native-fs';
import { makeZip } from '../anim-edit/zip';
import { Switch, Tool } from '../ui/Panel';
import { IcoCopy, IcoDownload, IcoFolderDown, IcoX } from '../ui/icons';
import { defaultPairNames, heldNodeXml, holderNodeXml, offsetsRecord, type PairNames } from './grapple-export';

const input: CSSProperties = { height: 28, boxSizing: 'border-box', fontSize: 12, padding: '0 8px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)', minWidth: 0 };
const btn: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 12px', fontSize: 12 };
const label: CSSProperties = { width: 110, fontSize: 12, color: 'var(--muted)' };
const pre: CSSProperties = { margin: 0, padding: 8, fontSize: 11, lineHeight: 1.45, background: 'var(--well)', border: '1px solid var(--line)', borderRadius: 6, overflow: 'auto', maxHeight: 150, whiteSpace: 'pre', fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace' };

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
      if (!ok) { toast('Pair export failed: ' + (errors[0] ?? 'nothing baked')); return; }
      const url = URL.createObjectURL(new Blob([makeZip(out) as BlobPart], { type: 'application/zip' }));
      const a = document.createElement('a'); a.href = url; a.download = `${names.holderAnim}-pair.zip`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      toast(`Exported ${names.holderAnim} + ${names.heldAnim}`);
      onClose();
    } finally { setBusy(false); }
  };
  const saveFolder = async () => {
    const b = nativeBridge(); if (!b?.writeFile || busy) return;
    setBusy(true);
    try {
      const { out, errors, ok } = build();
      if (!ok) { toast('Pair export failed: ' + (errors[0] ?? 'nothing baked')); return; }
      const dir = await b.pickDirectory('pair-export'); if (!dir) return;
      const root = dir.replace(/[\\/]$/, '');
      for (const f of out) await b.writeFile(`${root}/${f.name}`, f.bytes);
      toast(`Wrote ${out.length} files to ${root}`);
      onClose();
    } catch (e) { toast('Export failed: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(false); }
  };

  const row = (text: string, k: keyof PairNames, title: string) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }} title={title}>
      <span style={label}>{text}</span>
      <input value={names[k] as string} onChange={(e) => setName(k, e.target.value)} style={{ ...input, flex: 1 }} />
    </label>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 470, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 96vw)', maxHeight: '92vh', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>Export paired animation</span>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{p.holderName} holds {p.heldName}</span>
          <span style={{ flex: 1 }} />
          <Tool onClick={onClose} title="Close"><IcoX size={15} /></Tool>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }} title="Fills in every name below">
          <span style={label}>Name</span>
          <input value={base} onChange={(e) => { setBase(e.target.value); setNames((n) => ({ ...defaultPairNames(e.target.value), looped: n.looped })); }} style={{ ...input, flex: 1 }} />
        </label>
        {row('Holder clip', 'holderAnim', `${p.holderName}'s ${p.holderClip ?? 'clip'}`)}
        {row('Held clip', 'heldAnim', `${p.heldName}'s ${p.heldClip ?? 'clip'}`)}
        {row('Holder node', 'holderNode', 'Grappler AnimNode name')}
        {row('Held node', 'heldNode', 'Grappled AnimNode name')}
        {row('Grapple type', 'grappleType', 'sharedGrappleType')}
        {row('Label', 'label', 'Grapple editor label')}
        <div style={{ paddingLeft: 118 }}>
          <Switch on={names.looped} onChange={(v) => setName('looped', v)} label="Looping" title="Looping grapple" />
        </div>
        {!g.exact && <div style={{ fontSize: 11, color: 'var(--warn)' }}>Side-on turns lose the forward offset in game</div>}
        {Math.abs(g.side) > 0.001 && <div style={{ fontSize: 11, color: 'var(--muted)' }}>Side needs the PLZ grapple patch</div>}
        {p.stretch != null && Math.abs(p.stretch - 1) > 0.02 && <div style={{ fontSize: 11, color: 'var(--warn)' }}>The held clip plays at {Math.round(100 / p.stretch)}% speed in game</div>}
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4, display: 'flex', alignItems: 'center' }}>
            <span style={{ flex: 1 }}>GrappleOffsets.lua record</span>
            <Tool onClick={() => { void navigator.clipboard?.writeText(lua).then(() => toast('Copied')); }} title="Copy record"><IcoCopy /></Tool>
          </div>
          <pre style={pre}>{lua}</pre>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          {!!nativeBridge()?.writeFile && <button className="secondary" disabled={busy} onClick={() => void saveFolder()} title="Both clips, both AnimNode files and this record" style={btn}><IcoFolderDown size={14} />Save to folder</button>}
          <button disabled={busy} onClick={downloadZip} title="Both clips, both AnimNode files and this record" style={btn}><IcoDownload size={14} />Download zip</button>
        </div>
      </div>
    </div>
  );
}
