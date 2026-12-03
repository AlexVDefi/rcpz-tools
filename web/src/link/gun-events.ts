import type { LinkEvent, LinkItem, LinkMarker } from './contract';

export interface GunState { open: boolean; left: string | null; right: string | null }

/** Where the gun and the props are at a point in the clip, the way Gunworks plays these events. */
export function gunStateAt(events: LinkEvent[], t: number): GunState {
  const s: GunState = { open: false, left: null, right: null };
  for (const e of [...events].sort((a, b) => a.timePc - b.timePc)) {
    if (e.timePc > t + 1e-6) break;
    const v = e.value ?? '';
    if (e.event === 'changeWeaponSprite') s.open = v !== 'original' && v !== '';
    else if (e.event === 'gwSetProp' || e.event === 'gwPartToHand') s.left = v || null;
    else if (e.event === 'gwSetHandProp') s.right = v || null;
    else if (e.event === 'gwPartToGun' && s.left === v) s.left = null;
  }
  return s;
}

/** Parts on the gun at `t`: put back by an event, or there from the start when the first thing that happens to them is coming off. */
export function partsOnGunAt(events: LinkEvent[], t: number): Set<string> {
  const sorted = [...events].sort((a, b) => a.timePc - b.timePc), on = new Set<string>();
  for (const e of sorted) if (e.value && (e.event === 'gwPartToHand' || e.event === 'gwPartToGun') && !sorted.some((x) => x !== e && x.value === e.value && x.timePc < e.timePc && (x.event === 'gwPartToHand' || x.event === 'gwPartToGun')) && e.event === 'gwPartToHand') on.add(e.value);
  for (const e of sorted) {
    if (e.timePc > t + 1e-6) break;
    if (!e.value) continue;
    if (e.event === 'gwPartToGun') on.add(e.value);
    else if (e.event === 'gwPartToHand') on.delete(e.value);
  }
  return on;
}

/** What an event is called on the timeline: its palette label, with the item it moves when that matters. */
export function eventLabel(e: LinkEvent, palette: LinkMarker[], items: LinkItem[]): string {
  const m = palette.find((x) => x.event === e.event && x.value === (e.value ?? ''));
  if (m) return m.group === 'Action' || m.group === 'Hands' ? m.label : `${m.group}: ${m.label.toLowerCase()}`;
  const item = items.find((i) => i.fullType === e.value);
  return `${e.event}${item ? ` ${item.label}` : e.value ? ` ${e.value}` : ''}`;
}
