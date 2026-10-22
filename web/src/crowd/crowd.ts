// A group photo: a ranked crowd file of look codes laid out as staggered rows, each survivor on a
// pose drawn from a hand-picked set. Pure and seeded, so the same file + seed rebuilds the same photo.
import type { ParsedChar } from '../save/save-import';
import { parseLookCode } from '../save/look-code.ts';

export type CrowdEntry = { account: string; score: number | null; look: ParsedChar };
export type CrowdLayout = {
  rows: number; spacing: number; rowDepth: number; rise: number; jitter: number; turnDeg: number;
  stagger?: number;     // share of the spacing every other row shifts sideways
  faceCamera?: number;  // 0 = everyone faces straight ahead, 1 = everyone turns fully toward the camera
  curve?: number;       // 0 = straight rows, 1 = the row ends bend back by about a third of the row's width
  yawDeg?: number;      // the whole formation turns about its centre
  offsetX?: number; offsetZ?: number;
};
export type CrowdSlot = { pos: [number, number, number]; facing: number; row: number };
export type PoseChoice = { name: string; armed: boolean };

export const DEFAULT_LAYOUT: CrowdLayout = { rows: 8, spacing: 0.5, rowDepth: 0.55, rise: 0, jitter: 0.12, turnDeg: 20, stagger: 0.5, faceCamera: 0.5, curve: 0, yawDeg: 0, offsetX: 0, offsetZ: 0 };

/** Every line holding a look code, in file order. A line may lead with `account<TAB>score<TAB>`. */
export function parseCrowdFile(text: string): { entries: CrowdEntry[]; skipped: number } {
  const entries: CrowdEntry[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('PZSS1;');
    if (at < 0) continue;
    const look = parseLookCode(line.slice(at));
    if (!look.ok) { skipped++; continue; }
    const lead = line.slice(0, at).split('\t').map((s) => s.trim()).filter(Boolean);
    const score = lead[1] != null && Number.isFinite(Number(lead[1])) ? Number(lead[1]) : null;
    entries.push({ account: lead[0] || look.username || look.name || `Survivor ${entries.length + 1}`, score, look });
  }
  return { entries, skipped };
}

export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Slots most prominent first: front row before back, centre before edges, so rank 1 stands front and centre.
 *  Survivors face +Z, the front camera's side, so the front row has the largest z. */
export function layoutCrowd(n: number, opt: CrowdLayout, rand: () => number): CrowdSlot[] {
  const o = { ...DEFAULT_LAYOUT, ...opt };
  const rows = Math.max(1, Math.min(n, Math.round(o.rows)));
  const perRow = Math.ceil(n / rows);
  const halfWidth = Math.max(o.spacing, ((perRow - 1) / 2) * o.spacing);
  const yaw = o.yawDeg! * Math.PI / 180, cy = Math.cos(yaw), sy = Math.sin(yaw);
  const slots: CrowdSlot[] = [];
  for (let r = 0; r < rows; r++) {
    const count = Math.min(perRow, n - r * perRow);
    if (count <= 0) break;
    const stagger = r % 2 ? o.spacing * o.stagger! : 0;
    const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => Math.abs(a - (count - 1) / 2) - Math.abs(b - (count - 1) / 2) || a - b);
    for (const i of order) {
      // Three draws per slot whatever the settings, so a slider never reshuffles who stands where.
      const jx = rand() * 2 - 1, jz = rand() * 2 - 1, jt = rand() * 2 - 1;
      const x = (i - (count - 1) / 2) * o.spacing + stagger + jx * o.jitter * o.spacing;
      const bend = o.curve! * 0.35 * halfWidth * (x / halfWidth) ** 2;
      const z = -r * o.rowDepth + jz * o.jitter * o.rowDepth - bend;
      const arcTurn = o.curve! > 0 ? Math.atan2(2 * o.curve! * 0.35 * x / halfWidth, 1) : 0;
      const facing = jt * o.turnDeg * Math.PI / 180 - Math.atan2(x, 6 + r * o.rowDepth) * o.faceCamera! - arcTurn;
      slots.push({ pos: [x * cy + z * sy + o.offsetX!, r * o.rise, -x * sy + z * cy + o.offsetZ!], facing: facing + yaw, row: r });
    }
  }
  return slots;
}

export type Garment = { name: string; location: string; layer?: number; blood?: string[]; allowTint?: boolean; textureChoices?: string[]; baseTextures?: string[] };
export type OutfitPiece = { name: string; tint: number[] | null; textureChoice: number | null; baseTexture: number | null };

const TORSO = new Set('tanktop tshirt shortsleeveshirt shirt sweater sweaterhat jersey jacket jacket_down jacket_bulky jackethat jackethat_bulky jacketsuit fullsuit fullsuithead fullsuitheadscba boilersuit fulltop bathrobe fullrobe bodycostume dress longdress'.split(' '));
const LEGS = new Set('legs1 torso1legs1 pants pants_skinny pantsextra shortpants shortsshort skirt longskirt dress longdress fullsuit fullsuithead fullsuitheadscba boilersuit bathrobe fullrobe bodycostume'.split(' '));
// Clothing mods add their own body locations (kiu3, fsshirt, twtrenchcoat). Those go by the body parts the
// item script lists in BloodLocation, and by the location's name when it lists none.
const TORSO_NAME = /shirt|jacket|coat|sweater|jumper|hoodie|blouse|dress|robe|suit/;
const LEGS_NAME = /pants|trouser|skirt|jeans|dress|robe/;
const BLOOD_TORSO = new Set(['shirt', 'shirtlongsleeves', 'shirtnosleeves', 'jumper', 'jumpernosleeves', 'jacket', 'longjacket', 'upperbody']);
const BLOOD_LEGS = new Set(['trousers', 'shortsshort', 'upperlegs', 'lowerbody']);

/** What the worn garments cover. Leggings, long johns and a mod's leotard count as covered legs. */
export function coverage(worn: Pick<Garment, 'location' | 'layer' | 'blood'>[]): { torso: boolean; legs: boolean; feet: boolean } {
  const out = { torso: false, legs: false, feet: false };
  for (const g of worn) {
    const l = g.location, blood = g.blood ?? [];
    if (l === 'shoes') out.feet = true;
    if (TORSO.has(l)) out.torso = true;
    if (LEGS.has(l)) out.legs = true;
    if ((g.layer ?? -1) >= 0 || l.startsWith('underwear')) continue; // a vanilla location says it all
    if (TORSO_NAME.test(l) || blood.some((b) => BLOOD_TORSO.has(b))) out.torso = true;
    if (blood.length ? blood.some((b) => BLOOD_LEGS.has(b)) : LEGS_NAME.test(l)) out.legs = true;
  }
  return out;
}

const WARDROBE = {
  top: 'Tshirt_DefaultTEXTURE_TINT Tshirt_WhiteTINT Tshirt_PoloTINT Tshirt_PoloStripedTINT Tshirt_WhiteLongSleeveTINT Tshirt_Rock Tshirt_Indie Shirt_FormalTINT Shirt_Denim Shirt_Lumberjack Shirt_Lumberjack_Green Shirt_HawaiianTINT Shirt_FormalWhite_ShortSleeveTINT Jumper_RoundNeck Jumper_VNeck Jumper_PoloNeck Jumper_DiamondPatternTINT HoodieDOWN_WhiteTINT',
  topFemale: 'Shirt_CropTopTINT',
  bottom: 'Trousers_Denim Trousers_JeanBaggy Trousers_DefaultTEXTURE_TINT Trousers_WhiteTINT Trousers_Suit Trousers_Black Trousers_NavyBlue Shorts_LongDenim',
  bottomFemale: 'Skirt_Knees Skirt_Normal Skirt_Long Shorts_ShortDenim',
  dress: 'Dress_Knees Dress_Normal Dress_Long',
  shoes: 'Shoes_TrainerTINT Shoes_BlueTrainers Shoes_RedTrainers Shoes_Black Shoes_Brown Shoes_BlackBoots Shoes_WorkBoots Shoes_HikingBoots',
  socks: 'Socks_Ankle Socks_Long',
  belt: 'Belt',
  hat: 'Hat_BaseballCapBlue Hat_BaseballCapGreen Hat_BaseballCapRed Hat_Beany Hat_BucketHat',
  hatFemale: 'Hat_SummerHat Hat_Beret',
  eyes: 'Glasses_Normal Glasses_Aviators Glasses_Sun Glasses_Round_Normal',
  eyesFemale: 'Glasses_CatsEye Glasses_JackieO',
  watch: 'WristWatch_Left_ClassicBlack WristWatch_Left_ClassicBrown WristWatch_Left_DigitalBlack',
};
const WARDROBE_TINTS = [[0.16, 0.2, 0.36], [0.45, 0.13, 0.13], [0.17, 0.33, 0.2], [0.82, 0.8, 0.74], [0.2, 0.2, 0.22], [0.5, 0.36, 0.22], [0.36, 0.45, 0.58], [0.6, 0.6, 0.6], [0.55, 0.3, 0.42], [0.75, 0.62, 0.32]];

/** Clothes for someone who would stand in the photo undressed: bottoms when the legs are bare, and a whole
 *  civilian outfit when the torso is bare too. A shirtless survivor in trousers is left as the player dressed them.
 *  `find` looks a clothing item up in the loaded game, so anything the catalog lacks is skipped. */
export function pickOutfit(gender: 'male' | 'female', worn: Pick<Garment, 'location' | 'layer' | 'blood'>[], find: (name: string) => Garment | undefined, rand: () => number): OutfitPiece[] {
  const has = coverage(worn), at = new Set(worn.map((g) => g.location));
  // Every draw happens whatever is worn, so one survivor's outfit never shifts with another slot's result.
  const draw = (both: string, female = '') => {
    const pool = (gender === 'female' && female ? `${both} ${female}` : both).split(' ').map(find).filter((g): g is Garment => !!g);
    const g = pool.length ? pool[Math.floor(rand() * pool.length)] : null, tint = WARDROBE_TINTS[Math.floor(rand() * WARDROBE_TINTS.length)], variant = rand();
    if (!g) return null;
    const index = (list?: string[]) => (list && list.length > 1 ? Math.floor(variant * list.length) : null);
    return { name: g.name, tint: g.allowTint ? tint : null, textureChoice: index(g.textureChoices), baseTexture: index(g.baseTextures) };
  };
  const dress = draw(WARDROBE.dress), top = draw(WARDROBE.top, WARDROBE.topFemale), bottom = draw(WARDROBE.bottom, WARDROBE.bottomFemale);
  const shoes = draw(WARDROBE.shoes), socks = draw(WARDROBE.socks), belt = draw(WARDROBE.belt);
  const hat = draw(WARDROBE.hat, WARDROBE.hatFemale), eyes = draw(WARDROBE.eyes, WARDROBE.eyesFemale), watch = draw(WARDROBE.watch);
  const chance = [rand(), rand(), rand(), rand(), rand()];
  if (has.legs) return [];
  const out: (OutfitPiece | null)[] = [];
  if (!has.torso && gender === 'female' && dress && chance[0] < 0.25) out.push(dress);
  else out.push(has.torso ? null : top, bottom, chance[1] < 0.6 && !at.has('belt') ? belt : null);
  if (!has.feet) out.push(shoes, at.has('socks') ? null : socks);
  if (!has.torso) {
    if (!at.has('hat') && !at.has('fullhat') && chance[2] < 0.3) out.push(hat);
    if (!at.has('eyes') && chance[3] < 0.25) out.push(eyes);
    if (!at.has('leftwrist') && chance[4] < 0.5) out.push(watch);
  }
  return out.filter((p): p is OutfitPiece => !!p);
}

/** One pose name per entry (null = no pose). Someone holding something draws from the poses marked
 *  armed when there are any, everyone else from the rest; an empty pool falls back to every pose. */
export function pickPoses(entries: CrowdEntry[], poses: PoseChoice[], rand: () => number): (string | null)[] {
  return pickPosesFor(entries.map((e) => (e.look.held?.length ?? 0) > 0), poses, rand);
}

/** pickPoses for people already in a scene, given only whether each one holds something. */
export function pickPosesFor(holding: boolean[], poses: PoseChoice[], rand: () => number): (string | null)[] {
  if (!poses.length) return holding.map(() => null);
  const armed = poses.filter((p) => p.armed), plain = poses.filter((p) => !p.armed);
  return holding.map((holds) => {
    const pool = (holds ? armed : plain).length ? (holds ? armed : plain) : poses;
    return pool[Math.floor(rand() * pool.length)].name;
  });
}
