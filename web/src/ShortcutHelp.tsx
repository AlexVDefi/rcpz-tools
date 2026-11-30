import { useEffect, useState } from 'react';
import { getSettings, subscribeSettings, bindLabel, KEY_ACTIONS, type Settings } from './settings';
import { IconBtn } from './ui/Panel';
import { IcoX } from './ui/icons';
import { Dialog } from './ui/Dialog';

type Row = [label: string, keys: string];

const labelOf = (id: string) => KEY_ACTIONS.find((a) => a.id === id)?.label ?? id;

function groups(s: Settings): { title: string; rows: Row[] }[] {
  const k = (id: string): Row => [labelOf(id), bindLabel(s.keys[id])];
  return [
    { title: 'General', rows: [
      ['Search everything', 'Ctrl+K'],
      ['Show this list', '?'],
      ['Fine steps while dragging, scrolling or G/R/S', 'Hold Ctrl'],
      k('undo'), k('redo'),
      k('savePose'),
      k('toggleSidebar'),
      ['Delete selection (undoable)', bindLabel(s.keys.delete)],
      k('deselect'),
    ] },
    { title: 'Playback', rows: [k('playPause'), k('stepPrev'), k('stepNext'), k('clipStart'), k('clipEnd')] },
    { title: 'Camera', rows: [k('viewFrame'), k('viewIso'), k('viewFront'), k('viewBack'), k('viewRight'), k('viewLeft'), k('viewTop'), k('viewBottom'), k('viewOpposite'), k('orbitLeft'), k('orbitRight'), k('orbitUp'), k('orbitDown')] },
    { title: 'Selected survivor or prop', rows: [['Move', 'G'], ['Rotate', 'R'], ['Scale', 'S'], ['Lock to an axis', 'X / Y / Z'], ['Confirm', 'Enter'], ['Duplicate', bindLabel(s.keys.duplicate)]] },
    { title: 'Pose editor', rows: [k('savePose'), k('saveAs'), ['Move handle', 'G'], ['Rotate handle', 'R'], ['Lock to an axis', 'X / Y / Z'], k('copyKeys'), k('pasteKeys'), k('selectAll'), k('deselectAll')] },
    { title: 'Keys and markers', rows: [k('keyPose'), k('autoKey'), k('prevKey'), k('nextKey'), k('smoothKeys'), k('addMarker'), k('prevMarker'), k('nextMarker'), ['Rename marker', 'Double-click'], ['Remove marker', 'Right-click']] },
    { title: 'Freeze, hold and handles', rows: [k('freezeSel'), k('freezeBody'), k('holdItem'), k('gripHand'), k('applyTo'), k('doneNext'), k('propNodes'), k('fingerNodes'), k('equipPanel')] },
    { title: 'Build', rows: [['Place / erase', 'E'], ['Next / previous piece', 'R / Shift+R'], ['Pick a piece', '1-9']] },
  ];
}

export function ShortcutHelp({ onClose, onRebind }: { onClose: () => void; onRebind?: () => void }) {
  const [s, setS] = useState<Settings>(getSettings());
  useEffect(() => subscribeSettings(setS), []);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === '?') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <Dialog onClose={onClose} labelledBy="shortcuts-title" zIndex={500} style={{ width: 760, maxWidth: '94vw', maxHeight: '86vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '12px 12px 12px 16px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span id="shortcuts-title" style={{ flex: 1, fontWeight: 600, fontSize: 14 }}>Keyboard shortcuts</span>
          {onRebind && <button type="button" className="secondary" onClick={onRebind} style={{ height: 26, padding: '0 10px', fontSize: 12 }}>Change keys</button>}
          <IconBtn small title="Close (Esc)" onClick={onClose}><IcoX /></IconBtn>
        </div>
        <div style={{ padding: '6px 16px 16px', overflow: 'auto', columnWidth: 220, columnGap: 28 }}>
          {groups(s).map((g) => (
            <div key={g.title} style={{ breakInside: 'avoid', paddingTop: 10 }}>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>{g.title}</div>
              {g.rows.map(([label, keys]) => (
                <div key={g.title + label} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0', fontSize: 12 }}>
                  <span style={{ flex: 1, minWidth: 0, color: 'var(--text)' }}>{label}</span>
                  <kbd style={{ flexShrink: 0, fontFamily: 'inherit', fontSize: 11, padding: '1px 6px', borderRadius: 4, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)', whiteSpace: 'nowrap' }}>{keys || 'Not set'}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
    </Dialog>
  );
}
