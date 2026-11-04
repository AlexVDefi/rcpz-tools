export type P2 = [number, number];

function hull(pts: P2[]): P2[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: P2[]) => { const h: P2[] = []; for (const q of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return [...half(p), ...half([...p].reverse())];
}

function closestOnSegment(c: P2, a: P2, b: P2): P2 {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
  const t = l > 1e-12 ? Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[1] - a[1]) * dz) / l)) : 0;
  return [a[0] + dx * t, a[1] + dz * t];
}

/** How far the centre of mass has to move (on the floor plane) to sit over the support: the hull of the
 *  supporting points widened by `margin`. Zero when it already does. */
export function supportFix(com: P2, support: P2[], margin: number): P2 {
  if (!support.length) return [0, 0];
  const h = hull(support);
  if (h.length >= 3) {
    let inside = true;
    for (let i = 0; i < h.length; i++) {
      const a = h[i], b = h[(i + 1) % h.length];
      if ((b[0] - a[0]) * (com[1] - a[1]) - (b[1] - a[1]) * (com[0] - a[0]) < 0) { inside = false; break; }
    }
    if (inside) return [0, 0];
  }
  let best: P2 = h[0], bd = Infinity;
  for (let i = 0; i < h.length; i++) {
    const q = h.length === 1 ? h[0] : closestOnSegment(com, h[i], h[(i + 1) % h.length]), d = Math.hypot(q[0] - com[0], q[1] - com[1]);
    if (d < bd) { bd = d; best = q; }
  }
  if (bd <= margin) return [0, 0];
  const k = (bd - margin) / bd;
  return [(best[0] - com[0]) * k, (best[1] - com[1]) * k];
}
