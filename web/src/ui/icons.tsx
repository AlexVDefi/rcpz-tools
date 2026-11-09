import type { ReactNode } from 'react';

const I = ({ size = 15, children }: { size?: number; children: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
type P = { size?: number };

export const IcoAutoPose = ({ size }: P) => <I size={size}><circle cx={12} cy={4.5} r={2} /><path d="M12 7.5v6M8 21l4-7.5 4 7.5M6.5 10.5 12 9l5.5 1.5" /><path d="M19.5 2.5v3M18 4h3" /></I>;
export const IcoLimb = ({ size }: P) => <I size={size}><circle cx={6} cy={18} r={2.2} /><circle cx={18} cy={6} r={2.2} /><path d="M7.6 16.4 16.4 7.6" /></I>;
export const IcoItemNodes = ({ size }: P) => <I size={size}><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" /><path d="M12 12 20 7.5M12 12 4 7.5M12 12v9" /></I>;
export const IcoFingers = ({ size }: P) => <I size={size}><path d="M18 11V6a2 2 0 0 0-4 0v5" /><path d="M14 10V4a2 2 0 0 0-4 0v6" /><path d="M10 10.5V6a2 2 0 0 0-4 0v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" /></I>;
export const IcoPivot = ({ size }: P) => <I size={size}><circle cx={12} cy={12} r={8} /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /><circle cx={12} cy={12} r={1.4} fill="currentColor" /></I>;
export const IcoReset = ({ size }: P) => <I size={size}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></I>;
export const IcoMirror = ({ size }: P) => <I size={size}><path d="M12 3v18" strokeDasharray="2 2.5" /><path d="M8.5 7 3 17h5.5zM15.5 7 21 17h-5.5z" /></I>;
export const IcoCopy = ({ size }: P) => <I size={size}><rect x={9} y={9} width={12} height={12} rx={2} /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></I>;
export const IcoPaste = ({ size }: P) => <I size={size}><rect x={8} y={2} width={8} height={4} rx={1} /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M9 14h6M12 11v6" /></I>;
export const IcoPin = ({ size }: P) => <I size={size}><path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" /></I>;
export const IcoTree = ({ size }: P) => <I size={size}><path d="M6 3v12" /><circle cx={6} cy={18} r={2.5} /><circle cx={18} cy={6} r={2.5} /><path d="M18 8.5a9 9 0 0 1-9 9" /></I>;
export const IcoHere = ({ size }: P) => <I size={size}><path d="M12 3v12M7 10l5 5 5-5" /><path d="M5 21h14" /></I>;
export const IcoSliders = ({ size }: P) => <I size={size}><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx={15} cy={6} r={2} /><circle cx={9} cy={12} r={2} /><circle cx={17} cy={18} r={2} /></I>;
export const IcoSave = ({ size }: P) => <I size={size}><path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7M7 3v4a1 1 0 0 0 1 1h7" /></I>;
export const IcoSaveAs = ({ size }: P) => <I size={size}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h6" /><path d="M14 2v5h5" /><path d="M19 7v4M18 16v6M15 19h6" /></I>;
export const IcoNewAnim = ({ size }: P) => <I size={size}><rect x={3} y={3} width={18} height={18} rx={3} /><path d="M12 8v8M8 12h8" /></I>;
export const IcoExport = ({ size }: P) => <I size={size}><path d="M12 15V3M7 8l5-5 5 5" /><path d="M20 15v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4" /></I>;
export const IcoLibrary = ({ size }: P) => <I size={size}><rect x={3} y={3} width={7} height={7} rx={1.5} /><rect x={14} y={3} width={7} height={7} rx={1.5} /><rect x={3} y={14} width={7} height={7} rx={1.5} /><rect x={14} y={14} width={7} height={7} rx={1.5} /></I>;
export const IcoBookmark = ({ size }: P) => <I size={size}><path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" /></I>;
export const IcoSpread = ({ size }: P) => <I size={size}><path d="M12 2 2 7l10 5 10-5z" /><path d="M2 17l10 5 10-5M2 12l10 5 10-5" /></I>;
export const IcoTrash = ({ size }: P) => <I size={size}><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></I>;
export const IcoMore = ({ size }: P) => <I size={size}><circle cx={5} cy={12} r={1.3} fill="currentColor" /><circle cx={12} cy={12} r={1.3} fill="currentColor" /><circle cx={19} cy={12} r={1.3} fill="currentColor" /></I>;
export const IcoChevron = ({ size = 12, rot = 0 }: P & { rot?: number }) => <span style={{ display: 'grid', transform: rot ? `rotate(${rot}deg)` : undefined }}><I size={size}><path d="M6 9l6 6 6-6" /></I></span>;
export const IcoHandOpen = ({ size }: P) => <I size={size}><path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" /></I>;
export const IcoHandGrab = ({ size }: P) => <I size={size}><path d="M18 11.5V9a2 2 0 0 0-4 0v1.4M14 10V8a2 2 0 0 0-4 0v2M10 9.9V9a2 2 0 0 0-4 0v5" /><path d="M6 14a2 2 0 0 0-4 0M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8 2 2 0 1 1 4 0" /></I>;
export const IcoPlay = ({ size }: P) => <I size={size}><path d="M7 4v16l13-8z" /></I>;
export const IcoSnow = ({ size }: P) => <I size={size}><path d="M12 2v20M4.9 4.9l14.2 14.2M2 12h20M4.9 19.1 19.1 4.9" /><path d="M9 4l3 2 3-2M9 20l3-2 3 2M4 9l2 3-2 3M20 9l-2 3 2 3" /></I>;
export const IcoFrame = ({ size }: P) => <I size={size}><rect x={6} y={3} width={12} height={18} rx={2} /><path d="M10 9h4M10 13h4" /></I>;
export const IcoMagnet = ({ size }: P) => <I size={size}><path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15" /><path d="m5 8 4 4M12 15l4 4" /></I>;
export const IcoUser = ({ size }: P) => <I size={size}><circle cx={12} cy={7.5} r={4} /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></I>;
export const IcoShirt = ({ size }: P) => <I size={size}><path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z" /></I>;
export const IcoSword = ({ size }: P) => <I size={size}><path d="M14.5 17.5 3 6V3h3l11.5 11.5" /><path d="m13 19 6-6M16 16l4 4M19 21l2-2" /></I>;
export const IcoBlocks = ({ size }: P) => <I size={size}><rect x={3} y={13} width={8} height={8} rx={1} /><rect x={13} y={13} width={8} height={8} rx={1} /><rect x={8} y={3} width={8} height={8} rx={1} /></I>;
export const IcoFilm = ({ size }: P) => <I size={size}><rect x={3} y={3} width={18} height={18} rx={2} /><path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4" /></I>;
export const IcoSideCollapse = ({ size }: P) => <I size={size}><rect x={3} y={3} width={18} height={18} rx={2} /><path d="M15 3v18M8 9l3 3-3 3" /></I>;
export const IcoSideExpand = ({ size }: P) => <I size={size}><rect x={3} y={3} width={18} height={18} rx={2} /><path d="M15 3v18M11 9l-3 3 3 3" /></I>;
export const IcoMove =({ size }: P) => <I size={size}><path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3" /></I>;
export const IcoTarget =({ size }: P) => <I size={size}><path d="M5 3l14 9-6 1.5L10 20z" /></I>;
export const IcoX = ({ size = 12 }: P) => <I size={size}><path d="M6 6l12 12M18 6 6 18" /></I>;
