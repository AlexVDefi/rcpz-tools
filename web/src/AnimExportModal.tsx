import { useEffect, useState } from 'react';
import type { GridItem } from './AssetGrid';
import { nativeBridge } from './platform/native-fs';
import { makeZip } from './anim-edit/zip';
import { readExportNaming, writeExportNaming } from './projects';
import type { CharacterEngine } from './render/character-engine';
import type { PoseData } from './usePoseEditor';
import { Segmented, Tool } from './ui/Panel';
import { IcoDownload, IcoFolderDown, IcoX } from './ui/icons';

export type ExportClip = GridItem & { id: string; name: string; rel: string; format: string };
type ExportRow<T extends ExportClip> = T & { savedPose?: { name: string; data: PoseData; base?: unknown } };

type Props<T extends ExportClip> = {
  engine: CharacterEngine;
  rows: ExportRow<T>[];                        // what to export: the library selection, or every edited animation
  clips: T[];                                  // every clip in the loaded game / mods, for baking
  currentClip: string | null;
  saveAsName: string;
  setSaveAsName: (v: string) => void;
  savable: boolean;                            // the open clip carries edits worth baking
  onDownloadX: () => void;
  onSaveToFolder: () => void;
  onClose: () => void;
  toast: (msg: string) => void;
};

const input = { height: 28, boxSizing: 'border-box', background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '0 8px', fontSize: 12 } as const;
const btn = { display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 12px', fontSize: 12, borderRadius: 6, whiteSpace: 'nowrap' } as const;
const label = { fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' } as const;

/** Bake animations to .x: the open one under a new name, or a batch picked in the library. */
export function AnimExportModal<T extends ExportClip>({ engine, rows, clips, currentClip, saveAsName, setSaveAsName, savable, onDownloadX, onSaveToFolder, onClose, toast }: Props<T>) {
  const [affix, setAffix] = useState<'prefix' | 'suffix'>(() => readExportNaming().affix);
  const [affixText, setAffixText] = useState(() => readExportNaming().text);
  const [busy, setBusy] = useState<'zip' | 'folder' | null>(null);
  useEffect(() => { writeExportNaming({ affix, text: affixText }); }, [affix, affixText]);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);

  const bake = async () => {
    const text = affixText.trim();
    const prefix = affix === 'prefix' ? text : '', suffix = affix === 'suffix' ? text : '';
    const ordinary = rows.filter((c) => !c.savedPose);
    const result = await engine.bakeAll(clips, { prefix, suffix, only: ordinary.map((c) => c.rel) });
    for (const row of rows) {
      if (!row.savedPose) continue;
      const base = (row.savedPose.base ?? clips.find((c) => c.name === row.savedPose!.data.clip)) as T | undefined;
      if (!base) { result.errors.push(`${row.savedPose.name}: its animation is not loaded`); continue; }
      try {
        const baked = await engine.bakeClipEdit(base, row.savedPose.data, prefix + row.savedPose.name + suffix);
        result.files.push({ rel: row.rel, ...baked });
      } catch (e) { result.errors.push(`${row.savedPose.name}: ${String((e as Error)?.message ?? e)}`); }
    }
    return result;
  };
  const exportZip = async () => {
    if (!rows.length || busy) return;
    setBusy('zip');
    try {
      const { files, errors } = await bake();
      if (!files.length) { toast('Nothing to export' + (errors.length ? `: ${errors[0]}` : '')); return; }
      const zip = makeZip(files.map((f) => ({ name: f.name + '.x', bytes: new TextEncoder().encode(f.text) })));
      const a = document.createElement('a');
      const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
      a.href = url; a.download = (affix === 'prefix' && affixText.trim() ? affixText.trim().replace(/_+$/, '') + '-' : '') + 'anims.zip';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      toast(`Exported ${files.length} clip${files.length === 1 ? '' : 's'}${errors.length ? ` (${errors.length} skipped)` : ''}`);
      onClose();
    } finally { setBusy(null); }
  };
  const exportToFolder = async () => {
    const b = nativeBridge();
    if (!b?.writeFile || !rows.length || busy) return;
    setBusy('folder');
    try {
      const { files, errors } = await bake();
      if (!files.length) { toast('Nothing to export' + (errors.length ? `: ${errors[0]}` : '')); return; }
      const dir = await b.pickDirectory('anim-bulk-export'); if (!dir) return;
      const root = dir.replace(/[\\/]$/, '');
      for (const f of files) await b.writeFile(`${root}/${f.name}.x`, new TextEncoder().encode(f.text));
      toast(`Wrote ${files.length} clip${files.length === 1 ? '' : 's'} to ${root}${errors.length ? ` (${errors.length} skipped)` : ''}`);
      onClose();
    } catch (e) { toast('Export failed: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(null); }
  };

  const names = rows.map((r) => r.savedPose?.name ?? r.name);
  const sample = (affix === 'prefix' ? affixText : '') + (names[0] || currentClip || 'Bob_Idle') + (affix === 'suffix' ? affixText : '');

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 470, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(480px, 96vw)', display: 'flex', flexDirection: 'column', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 10px 10px 16px', borderBottom: '1px solid var(--line)' }}>
          <span style={{ fontWeight: 600, fontSize: 14, flex: 1 }}>Export animations</span>
          <Tool onClick={onClose} title="Close (Esc)"><IcoX size={14} /></Tool>
        </div>

        {savable && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
            <span style={label}>Open animation</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={saveAsName} onChange={(e) => setSaveAsName(e.target.value)} placeholder={currentClip || 'AnimationSet name'}
                title="New AnimationSet name (blank keeps the clip's name)" style={{ ...input, flex: 1, minWidth: 0 }} />
              <button className="secondary" onClick={() => { onDownloadX(); onClose(); }} title="Download as .x" style={btn}><IcoDownload size={14} />.x</button>
              {!!nativeBridge()?.writeFile && <Tool onClick={() => { onSaveToFolder(); onClose(); }} title="Save .x to a folder"><IcoFolderDown /></Tool>}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 16px' }}>
          <span style={label}>{rows.length ? `${rows.length} animation${rows.length === 1 ? '' : 's'}` : 'Nothing selected'}</span>
          {!!rows.length && (
            <div style={{ maxHeight: 132, overflowY: 'auto', background: 'var(--well)', border: '1px solid var(--line)', borderRadius: 6, padding: '4px 8px' }}>
              {names.map((n, i) => <div key={rows[i].id} style={{ fontSize: 12, lineHeight: '22px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n}</div>)}
            </div>
          )}
          {!rows.length && <span style={{ fontSize: 12, color: 'var(--muted)' }}>Select edited animations or saved poses in the Animate tab.</span>}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ width: 150 }}>
              <Segmented value={affix} onChange={setAffix} options={[{ id: 'prefix', label: 'Prefix' }, { id: 'suffix', label: 'Suffix' }]} />
            </div>
            <input value={affixText} onChange={(e) => setAffixText(e.target.value)} placeholder={affix === 'prefix' ? 'Child_' : '_Edited'}
              title="Added to each set name and file name" style={{ ...input, flex: 1, minWidth: 0 }} />
          </div>
          <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'ui-monospace, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title="File name">{sample}.x</span>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', padding: '10px 16px 14px' }}>
          {!!nativeBridge()?.writeFile && (
            <button className="secondary" disabled={!rows.length || !!busy} onClick={() => void exportToFolder()} title="Write the .x files to a folder" style={btn}>
              <IcoFolderDown size={14} />{busy === 'folder' ? 'Baking' : 'To folder'}
            </button>
          )}
          <button disabled={!rows.length || !!busy} onClick={() => void exportZip()} title="Download the .x files in one .zip" style={{ ...btn, color: 'var(--on-accent)' }}>
            <IcoDownload size={14} />{busy === 'zip' ? 'Baking' : rows.length ? `Export ${rows.length}` : 'Export'}
          </button>
        </div>
      </div>
    </div>
  );
}
