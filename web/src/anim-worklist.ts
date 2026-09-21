export type WorklistStatus = 'todo' | 'wip' | 'done';
export type WorklistItem = { name: string; group: string; status: WorklistStatus; optional?: boolean };
export type Worklist = { name: string; items: WorklistItem[] };

export const STATUS_CYCLE: WorklistStatus[] = ['todo', 'wip', 'done'];
export const STATUS_LABEL: Record<WorklistStatus, string> = { todo: 'to do', wip: 'in progress', done: 'done' };
export const STATUS_COLOR: Record<WorklistStatus, string> = { todo: '#6b6b78', wip: '#e8a33d', done: '#33cc66' };
export const STATUS_MARK: Record<WorklistStatus, string> = { todo: '○', wip: '◐', done: '●' };

export const nextStatus = (s: WorklistStatus): WorklistStatus => STATUS_CYCLE[(STATUS_CYCLE.indexOf(s) + 1) % STATUS_CYCLE.length];

const IDENT = /^[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]{2,}$/;
const FENCE = /^\s*(?:```|~~~)/;
const HEADING = /^\s*#{1,6}\s+(.+?)\s*$/;

/** "### Tier 1 - base locomotion (23)" -> "Tier 1 - base locomotion". */
function cleanGroup(title: string): string {
  return title.replace(/\s*\((?:about\s*)?\d+\)\s*$/i, '').replace(/^\d+[.)]\s*/, '').trim() || 'Ungrouped';
}

/** The names between a numbered pair, or null when the two aren't one series. */
function expandRange(a: string, b: string): string[] | null {
  const ma = /^(.*?)(\d+)$/.exec(a), mb = /^(.*?)(\d+)$/.exec(b);
  if (!ma || !mb || ma[1] !== mb[1]) return null;
  const lo = Number(ma[2]), hi = Number(mb[2]);
  if (hi < lo || hi - lo > 200) return null;
  const out: string[] = [];
  for (let i = lo; i <= hi; i++) out.push(ma[1] + String(i).padStart(ma[2].length, '0'));
  return out;
}

/** "Bob_Turn45L/R" -> both spellings: each part after a slash replaces that many trailing characters. */
function expandSlash(tok: string): string[] {
  const parts = tok.split('/');
  const head = parts[0];
  if (parts.length === 1) return [head];
  const out = [head];
  for (const p of parts.slice(1)) if (p && p.length < head.length) out.push(head.slice(0, -p.length) + p);
  return out;
}

/** Read a clip worklist out of a markdown or plain-text document.
 *
 *  Only fenced blocks are mined for names, so prose that merely mentions a clip never joins the list.
 *  The nearest heading above names the group; a heading or lead-in line saying optional/deferred/skip
 *  splits its names into a "(optional)" group of their own. `A .. B` and `A01-05` expand as series. */
export function parseWorklist(text: string, name = 'Worklist'): Worklist {
  const items: WorklistItem[] = [];
  const seen = new Set<string>();
  let group = 'Ungrouped', groupOptional = false, leadOptional = false, inFence = false;

  const push = (n: string, optional: boolean) => {
    const k = n.toLowerCase(); if (seen.has(k)) return;
    seen.add(k);
    items.push({ name: n, group: optional ? `${group} (optional)` : group, status: 'todo', ...(optional ? { optional: true } : {}) });
  };

  for (const raw of text.split(/\r?\n/)) {
    if (FENCE.test(raw)) { if (inFence) leadOptional = false; inFence = !inFence; continue; }
    if (!inFence) {
      const h = HEADING.exec(raw);
      if (h) { group = cleanGroup(h[1]); groupOptional = /\b(?:deferred|optional|skip)\b/i.test(h[1]); leadOptional = false; continue; }
      // a blank line must not reset the lead-in: "Optional extras:" and its block are separated by one
      const t = raw.trim();
      if (t) leadOptional = /^optional\b/i.test(t);
      continue;
    }
    const toks = raw.split(/[\s,;]+/).filter(Boolean);
    const optional = groupOptional || leadOptional;
    for (let i = 0; i < toks.length; i++) {
      const cur = toks[i];
      if (/^\.{2,}$/.test(toks[i + 1] || '') && IDENT.test(cur) && IDENT.test(toks[i + 2] || '')) {
        const r = expandRange(cur, toks[i + 2]);
        if (r) { for (const n of r) push(n, optional); i += 2; continue; }
      }
      const dash = /^(.*?\D)(\d+)-(\d+)$/.exec(cur);
      if (dash && IDENT.test(dash[1] + dash[2])) {
        const r = expandRange(dash[1] + dash[2], dash[1] + dash[3].padStart(dash[2].length, '0'));
        if (r) { for (const n of r) push(n, optional); continue; }
      }
      for (const n of expandSlash(cur)) if (IDENT.test(n)) push(n, optional);
    }
  }
  return { name, items };
}

export type WorklistProgress = { total: number; done: number; wip: number; todo: number; groups: { group: string; total: number; done: number; wip: number }[] };

export function worklistProgress(w: Worklist | null | undefined): WorklistProgress {
  const groups = new Map<string, { group: string; total: number; done: number; wip: number }>();
  let done = 0, wip = 0;
  for (const it of w?.items ?? []) {
    let g = groups.get(it.group);
    if (!g) { g = { group: it.group, total: 0, done: 0, wip: 0 }; groups.set(it.group, g); }
    g.total++;
    if (it.status === 'done') { done++; g.done++; }
    else if (it.status === 'wip') { wip++; g.wip++; }
  }
  const total = w?.items.length ?? 0;
  return { total, done, wip, todo: total - done - wip, groups: [...groups.values()] };
}
