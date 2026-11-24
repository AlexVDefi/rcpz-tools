import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CloudUploads, UploadRow } from './cloud/uploads';
import type { ShareMeta } from './cloud/share-meta';
import { playerUrl } from './cloud/api';
import { fmtBytes } from './cloud/config';
import { Tool } from './ui/Panel';
import { Dialog } from './ui/Dialog';
import { IcoCheck, IcoChevron, IcoCopy, IcoInfo, IcoPlay, IcoRefresh, IcoShare, IcoTrash, IcoX, Svg } from './ui/icons';
import logoUrl from './assets/logo.png';

const isVideo = (r: UploadRow) => r.kind === 'mp4' || (r.content_type?.startsWith('video/') ?? false);
const IcoExternal = ({ size = 14 }: { size?: number }) => <Svg size={size}><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></Svg>;

// The "Shared" tab: a scrollable grid of thumbnails of everything the signed-in user has shared,
// so they can quickly find a past render and grab its link again. Clicking one opens the custom
// share viewer (watermark + details).
export function SharedGallery({ uploads }: { uploads: CloudUploads }) {
  const { rows, used, limit, loading, refresh, remove } = uploads;
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  // keep the open viewer pointed at a valid row as the list changes (e.g. after a delete)
  useEffect(() => {
    if (openIdx === null) return;
    if (!rows.length) setOpenIdx(null);
    else if (openIdx >= rows.length) setOpenIdx(rows.length - 1);
  }, [rows.length, openIdx]);

  const removeRow = useCallback(async (key: string) => { await remove(key); }, [remove]);

  return (
    <div className="overview-enter" style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.1 }}>Shared</div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: 'var(--muted)', fontSize: 11 }}>
            <b style={{ color: 'var(--text)' }}>{fmtBytes(used)}</b> of {fmtBytes(limit)}
          </span>
          <Tool title="Refresh" onClick={() => refresh()} disabled={loading}>{loading ? <span className="spinner" /> : <IcoRefresh />}</Tool>
        </div>
      </div>

      {loading && !rows.length ? (
        <div className="card" style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}><span className="spinner" /></div>
      ) : !rows.length ? (
        <div className="card" style={{ textAlign: 'center', padding: '40px 20px' }}>
          <div style={{ display: 'grid', placeItems: 'center', color: 'var(--line)', marginBottom: 8 }}><IcoShare size={30} /></div>
          <div style={{ color: 'var(--muted)', fontSize: 13 }}>Nothing shared yet. Use <b style={{ color: 'var(--text)' }}>Share online</b> in the Export tab.</div>
        </div>
      ) : (
        <div className="share-grid">
          {rows.map((r, i) => (
            <button key={r.id} className="share-card" onClick={() => setOpenIdx(i)} title="Open">
              {isVideo(r)
                ? <video src={r.url} muted playsInline preload="metadata" />
                : <img src={r.url} alt="" loading="lazy" />}
              <span className="share-kind">{(r.kind || 'file').toUpperCase()}</span>
              {isVideo(r) && <span className="share-play"><IcoPlay size={14} /></span>}
              <span className="share-open">Open</span>
            </button>
          ))}
        </div>
      )}

      {openIdx !== null && rows[openIdx] && (
        <ShareViewer
          rows={rows}
          index={openIdx}
          onIndex={setOpenIdx}
          onClose={() => setOpenIdx(null)}
          onRemove={removeRow}
        />
      )}
    </div>
  );
}

// Custom full-screen viewer for a shared render. Shows the media large with a "PZ Survivor Studio"
// watermark in the bottom-right by default, plus a Details button that reveals what's equipped and
// which mods it comes from. Also the practical actions: copy link, open, delete, and prev/next.
function ShareViewer({ rows, index, onIndex, onClose, onRemove }: {
  rows: UploadRow[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onRemove: (key: string) => Promise<void>;
}) {
  const row = rows[index];
  const [details, setDetails] = useState(true);
  const [copied, setCopied] = useState<'' | 'file' | 'player'>('');
  const [deleting, setDeleting] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const player = playerUrl(row.key);

  const go = useCallback((dir: -1 | 1) => {
    const n = index + dir;
    if (n >= 0 && n < rows.length) { onIndex(n); setConfirmDel(false); setCopied(''); }
  }, [index, rows.length, onIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  const copy = async (which: 'file' | 'player') => {
    try { await navigator.clipboard.writeText(which === 'player' ? player : row.url); setCopied(which); setTimeout(() => setCopied(''), 1500); } catch { /* clipboard blocked */ }
  };
  const del = async () => {
    if (deleting) return;
    setDeleting(true);
    try { await onRemove(row.key); } finally { setDeleting(false); setConfirmDel(false); }
  };

  const linkRow = (which: 'file' | 'player', label: string, title: string, url: string) => (
    <div className="viewer-share-row">
      <span className={'viewer-share-label' + (which === 'player' ? ' player' : '')} title={title}>{label}</span>
      <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="viewer-share-url" />
      <Tool title={copied === which ? 'Copied' : 'Copy link'} active={copied === which} onClick={() => copy(which)}>{copied === which ? <IcoCheck /> : <IcoCopy />}</Tool>
      <a className="viewer-link" href={url} target="_blank" rel="noopener noreferrer" title="Open in a new tab" aria-label="Open in a new tab"><IcoExternal /></a>
    </div>
  );

  // Rendered into <body> so the fixed overlay is always relative to the viewport, never to the
  // Shared tab's animated (transformed) container - which is what pushed the toolbar off-screen.
  return createPortal(
    <Dialog onClose={onClose} label="Shared render" zIndex={550} className="viewer-body" scrimStyle={{ backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }} style={{ boxShadow: undefined }}>
        <div className="viewer-bar">
          <span className="viewer-kind">{(row.kind || 'file').toUpperCase()}</span>
          <span className="viewer-meta">{new Date(row.created_at).toLocaleDateString()} · {fmtBytes(row.size)}</span>
          <span style={{ flex: 1 }} />
          <Tool title="Details: gear and mods" active={details} onClick={() => setDetails((v) => !v)}><IcoInfo /></Tool>
          <Tool title="Close (Esc)" onClick={onClose}><IcoX size={14} /></Tool>
        </div>

        <div className="viewer-stage">
          {rows.length > 1 && <button className="viewer-nav viewer-prev" onClick={() => go(-1)} disabled={index === 0} title="Previous (Left arrow)" aria-label="Previous"><IcoChevron size={18} rot={90} /></button>}
          <div className="viewer-media">
            {isVideo(row)
              ? <video key={row.id} src={row.url} controls autoPlay loop playsInline />
              : <img key={row.id} src={row.url} alt="" />}
            <div className="viewer-watermark">
              <img src={logoUrl} alt="" width={16} height={16} />
              <span>PZ Survivor Studio</span>
            </div>
          </div>
          {details && <ShareDetails meta={row.meta} />}
          {rows.length > 1 && <button className="viewer-nav viewer-next" onClick={() => go(1)} disabled={index === rows.length - 1} title="Next (Right arrow)" aria-label="Next"><IcoChevron size={18} rot={-90} /></button>}
        </div>

        <div className="viewer-share">
          {linkRow('file', 'File', 'Direct link to the file', row.url)}
          {linkRow('player', 'Detailed view', 'Page with the render, name and gear', player)}
        </div>

        <div className="viewer-foot">
          {confirmDel ? (
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--warn)' }}>Delete this share permanently?</span>
              <button className="secondary" onClick={del} disabled={deleting} style={{ height: 28, padding: '0 12px', fontSize: 12, color: 'var(--danger)' }}>{deleting ? 'Deleting' : 'Delete share'}</button>
              <button className="secondary" onClick={() => setConfirmDel(false)} disabled={deleting} style={{ height: 28, padding: '0 12px', fontSize: 12 }}>Cancel</button>
            </span>
          ) : (
            <Tool title="Delete share" danger onClick={() => setConfirmDel(true)}><IcoTrash /></Tool>
          )}
          <span style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: 11 }}>{index + 1} of {rows.length}</span>
        </div>
    </Dialog>,
    document.body,
  );
}

// The details panel: equipped clothing and held items, each tagged with the mod it comes from (or
// "Vanilla"), and a summary of the mods used. Older shares have no captured details.
function ShareDetails({ meta }: { meta: ShareMeta | null }) {
  if (!meta || (!meta.clothing.length && !meta.held.length)) {
    return (
      <div className="viewer-details">
        <div className="viewer-details-title">Details</div>
        <p style={{ color: 'var(--muted)', fontSize: 12, lineHeight: 1.5, margin: 0 }}>
          {meta ? 'Nothing equipped.' : 'No details saved.'}
        </p>
      </div>
    );
  }
  const modTag = (mod: string | null) => (
    <span className="viewer-modtag" style={mod ? undefined : { color: 'var(--muted)', background: 'var(--raised)' }}>{mod || 'Vanilla'}</span>
  );
  return (
    <div className="viewer-details">
      <div className="viewer-details-title">{meta.character || 'Details'}</div>
      {meta.gender && <div className="viewer-details-sub">{meta.gender === 'female' ? 'Female' : 'Male'}</div>}

      {meta.held.length > 0 && (
        <>
          <div className="viewer-details-head">Held ({meta.held.length})</div>
          {meta.held.map((h, i) => (
            <div key={'h' + i} className="viewer-item">
              <span className="viewer-item-name" title={h.name}>{h.display || h.name}</span>
              <span className="viewer-hand" title={`${h.hand === 'left' ? 'Left' : 'Right'} hand`}>{h.hand === 'left' ? 'L' : 'R'}</span>
              {modTag(h.mod)}
            </div>
          ))}
        </>
      )}

      {meta.clothing.length > 0 && (
        <>
          <div className="viewer-details-head">Clothing ({meta.clothing.length})</div>
          {meta.clothing.map((c, i) => (
            <div key={'c' + i} className="viewer-item">
              <span className="viewer-item-name" title={c.name}>{c.display || c.name}</span>
              {modTag(c.mod)}
            </div>
          ))}
        </>
      )}

      {meta.mods.length > 0 && (
        <>
          <div className="viewer-details-head">Mods used ({meta.mods.length})</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {meta.mods.map((m) => <span key={m} className="viewer-modtag" title={m}>{m}</span>)}
          </div>
        </>
      )}
    </div>
  );
}
