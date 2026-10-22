import { parseScriptText, prop } from './script-parser.js';
import { HUMAN_ACTORS } from './character-core.js';

const sourceMod = (index, si) => index.sources?.[si]?.modName || null;
const DEAD_TEX = /rotting|skeleton|skinned|butchered/i;
const STOP = new Set(['body', 'and', 'the']);

/** Lowercase name tokens: split on separators, camelCase and digits, drop short and filler words. */
function tokens(s) {
  return String(s || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z]+/).map((t) => t.toLowerCase()).filter((t) => t.length >= 3 && !STOP.has(t));
}
const near = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i >= Math.min(4, a.length, b.length); };
const anyNear = (t, set) => { for (const s of set) if (near(t, s)) return true; return false; };

function prettyName(model) {
  const words = String(model).replace(/_?Body$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').split(/[_\s]+/).filter(Boolean);
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || model;
}

/** Every animal model the loaded scripts define, with the clips its animation set plays. */
export function listAnimals(index) {
  const sets = new Map();   // lowercased "module.name" and bare "name" -> animationsMesh
  const models = [];
  for (const f of index.scriptFiles) {
    if (!/animationsmesh/i.test(f.text)) continue;
    let blocks; try { blocks = parseScriptText(f.text); } catch { continue; }
    for (const mod of blocks) {
      if (mod.type !== 'module') continue;
      for (const b of mod.children) {
        if (b.type === 'animationsMesh') {
          const pre = b.props.get('animationPrefix') || [];
          const set = {
            name: b.name, module: mod.name, meshFile: prop(b, 'meshFile') || null,
            dirs: (b.props.get('animationDirectory') || []).map((d) => d.toLowerCase()),
            include: pre.filter((p) => !p.startsWith('!')).map((p) => p.toLowerCase()),
            exclude: pre.filter((p) => p.startsWith('!')).map((p) => p.slice(1).toLowerCase()),
          };
          for (const k of [`${mod.name}.${b.name}`, b.name]) if (!sets.has(k.toLowerCase())) sets.set(k.toLowerCase(), set);
        } else if (b.type === 'model' && prop(b, 'animationsMesh') && prop(b, 'mesh') && String(prop(b, 'static')).toLowerCase() !== 'true') {
          models.push({ module: mod.name, name: b.name, mesh: prop(b, 'mesh'), setRef: prop(b, 'animationsMesh'), isMod: f.isMod, sourceIndex: f.sourceIndex });
        }
      }
    }
  }
  const clipsByDir = new Map();
  for (const a of index.animClips) {
    const d = String(a.actor).toLowerCase();
    if (!clipsByDir.has(d)) clipsByDir.set(d, []);
    clipsByDir.get(d).push(a);
  }
  const out = [], seen = new Set();
  for (const m of models) {
    const key = `${m.module}.${m.name}`;
    if (seen.has(key.toLowerCase()) || /headless|nohead/i.test(m.name)) continue;
    const ref = m.setRef.includes('.') ? m.setRef : `${m.module}.${m.setRef}`;
    const set = sets.get(ref.toLowerCase()) || sets.get(m.setRef.toLowerCase());
    if (!set || !set.dirs.length || set.dirs.some((d) => HUMAN_ACTORS.has(d)) || /^mannequin/i.test(set.name)) continue;
    seen.add(key.toLowerCase());
    const clips = [];
    for (const d of set.dirs) for (const a of clipsByDir.get(d) || []) {
      const n = a.clip.toLowerCase();
      if (set.include.length && !set.include.some((p) => n.startsWith(p))) continue;
      if (set.exclude.some((p) => n.startsWith(p))) continue;
      clips.push({ id: a.key, name: a.clip, actor: a.actor, format: a.format, isMod: a.isMod, rel: a.rel, sourceIndex: a.sourceIndex, modName: sourceMod(index, a.sourceIndex), best: a.format === 'x' });
    }
    clips.sort((x, y) => x.name.localeCompare(y.name));
    const group = prettyName(set.dirs[0]);
    const words = prettyName(m.name).split(' ');
    if (group.toLowerCase().startsWith(words[0].toLowerCase())) words[0] = group.split(' ')[0];
    out.push({
      key, name: m.name, module: m.module, label: words.join(' '), mesh: m.mesh, animSet: set.name, dirs: set.dirs, prefixes: set.include,
      group, skeleton: /skeleton/i.test(m.name), isMod: m.isMod, modName: sourceMod(index, m.sourceIndex), clips,
    });
  }
  out.sort((a, b) => (a.skeleton - b.skeleton) || a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  return out;
}

/** The idle a freshly placed animal plays: the first plain idle of its set, else any clip. */
export function animalIdleClip(animal) {
  const c = animal.clips;
  return c.find((x) => /_idle0?1$/i.test(x.name)) || c.find((x) => /idle/i.test(x.name) && !/sit|eat|feed|pet/i.test(x.name)) || c.find((x) => /idle/i.test(x.name)) || c[0] || null;
}

/** Every texture under media/textures/Body across the sources, minus the human skins. Breed textures live
 *  in Lua definitions the index never reads, so animalTextures matches them by name instead. */
export async function listAnimalTextures(ctx) {
  const r = ctx.resolver, out = new Map();
  const walk = async (src, dir, rel) => {
    for (const e of await src.listDir(dir)) {
      if (e.kind === 'dir') { if (!/^(makeup|masks|stubble)$/i.test(e.name)) await walk(src, `${dir}/${e.name}`, `${rel}/${e.name}`); continue; }
      if (!/\.png$/i.test(e.name)) continue;
      const name = `${rel}/${e.name.slice(0, -4)}`;
      if (/^(male|female)body|^zombie|^[mf]_/i.test(e.name)) continue;
      if (!out.has(name.toLowerCase())) out.set(name.toLowerCase(), { name, base: e.name.slice(0, -4), isMod: !!src.isMod, modName: src.modName || null });
    }
  };
  for (const src of r.sources) {
    const real = r.realPathIn ? await r.realPathIn(src, 'media/textures/body') : null;
    if (real) { try { await walk(src, real, 'Body'); } catch { /* unreadable source */ } }
  }
  return [...out.values()];
}

/** Textures that fit one animal, best first: its own name, then its species. A texture whose first word
 *  is not the animal's (Turkey_Hen for a chicken hen) is left out; one named for a sibling is pushed down. */
export function animalTextures(animal, all, animals) {
  const siblings = animals.filter((a) => a !== animal && !a.skeleton && a.dirs.some((d) => animal.dirs.includes(d)));
  const own = new Set(tokens(animal.name));
  const shared = new Set([...own].filter((t) => siblings.length && siblings.every((s) => tokens(s.name).includes(t))));
  const distinct = new Set([...own].filter((t) => !shared.has(t)));
  const species = new Set([...own, ...tokens(animal.animSet), ...animal.dirs.flatMap(tokens), ...animal.prefixes.flatMap(tokens)]);
  const sibDistinct = new Set(siblings.flatMap((s) => tokens(s.name)).filter((t) => !own.has(t) && !anyNear(t, own)));
  const kind = new Set([...species].filter((t) => t !== 'skeleton'));
  const scored = [];
  for (const t of all) {
    const tt = tokens(t.base);
    if (!tt.length || !anyNear(tt[0], kind)) continue;
    let score = 0;
    for (const x of tt) {
      if (distinct.has(x)) score += 4; else if (anyNear(x, distinct)) score += 3;
      else if (own.has(x)) score += 2; else if (anyNear(x, species)) score += 1;
      if (!animal.skeleton && (sibDistinct.has(x) || (!own.has(x) && anyNear(x, sibDistinct) && !anyNear(x, own)))) score -= 4;
    }
    scored.push({ ...t, dead: animal.skeleton ? !/skeleton/i.test(t.base) || /butchered/i.test(t.base) : DEAD_TEX.test(t.base), score });
  }
  scored.sort((a, b) => (a.dead - b.dead) || (b.score - a.score) || a.base.localeCompare(b.base));
  return scored;
}

async function readHit(hit) { return hit ? hit.src.readBytes(hit.realPath) : null; }

/** An animal's mesh as glb bytes plus the chosen Body texture's png bytes (null when not found). */
export async function resolveAnimal(ctx, animal, texture) {
  const m = await ctx.resolver.resolveMesh(animal.mesh);
  if (!m || m.unsupported) throw new Error(`animal mesh not found: ${animal.mesh}`);
  const meshGlb = await ctx.converter.convertToGlb(await readHit(m), m.format);
  const tex = texture ? await readHit(await ctx.resolver.resolveTexture(texture)) : null;
  return { meshGlb, texture: tex };
}
