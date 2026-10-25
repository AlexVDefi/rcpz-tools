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

/** What an event is called on the timeline: its palette label, with the item it moves when that matters. */
export function eventLabel(e: LinkEvent, palette: LinkMarker[], items: LinkItem[]): string {
  const m = palette.find((x) => x.event === e.event && x.value === (e.value ?? ''));
  if (m) return m.group === 'Action' || m.group === 'Hands' ? m.label : `${m.group}: ${m.label.toLowerCase()}`;
  const item = items.find((i) => i.fullType === e.value);
  return `${e.event}${item ? ` ${item.label}` : e.value ? ` ${e.value}` : ''}`;
}
