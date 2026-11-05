import * as THREE from 'three';
import type { Analysis, FrameKind } from '../physics/analysis';
import type { Touchup } from '../physics/touchup';
import { m3MulV, dot, len, norm, type V3 } from '../physics/vec';
import { toneHex, type Tone } from '../ui/palette';

export const KIND_TONE: Record<FrameKind, Tone> = { air: 'warn', weak: 'sel', strong: 'ok' };
const kindColor = (k: FrameKind) => toneHex(KIND_TONE[k]);
const L_COLOR = () => toneHex('accent'), FORCED_COLOR = () => toneHex('text'), GHOST_OK = () => toneHex('ok'), GHOST_BAD = () => toneHex('danger');
export const GHOST_BAD_MOVE = 0.05, GHOST_BAD_TURN = 10;
const GHOST_BONES: [string, string][] = [
  ['Bip01_Pelvis', 'Bip01_Spine'], ['Bip01_Spine', 'Bip01_Spine1'], ['Bip01_Spine1', 'Bip01_Neck'], ['Bip01_Neck', 'Bip01_Head'],
  ...(['L', 'R'] as const).flatMap((s): [string, string][] => [
    ['Bip01_Neck', `Bip01_${s}_UpperArm`], [`Bip01_${s}_UpperArm`, `Bip01_${s}_Forearm`], [`Bip01_${s}_Forearm`, `Bip01_${s}_Hand`], [`Bip01_${s}_Hand`, `Bip01_${s}_Finger1`],
    ['Bip01_Pelvis', `Bip01_${s}_Thigh`], [`Bip01_${s}_Thigh`, `Bip01_${s}_Calf`], [`Bip01_${s}_Calf`, `Bip01_${s}_Foot`],
  ]),
];

const flat = (color: number, opacity = 0.9) => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity, side: THREE.DoubleSide });
const lineMat = (opts: THREE.LineBasicMaterialParameters) => new THREE.LineBasicMaterial({ depthTest: false, depthWrite: false, transparent: true, ...opts });

/** COM path coloured by support, plus the current frame's COM, momentum arrow, inertia ring and supports.
 *  `toLocal` maps the analysis' world points into the group's parent space. */
export class PhysicsOverlay {
  readonly group = new THREE.Group();
  private com: THREE.Vector3[];
  private ends: { p: THREE.Vector3; on: boolean; forced: boolean }[][];
  private dirToLocal: (v: V3) => THREE.Vector3;
  private comDot: THREE.Mesh;
  private drop: THREE.Line;
  private arrow: THREE.ArrowHelper;
  private ring: THREE.Mesh;
  private feet: THREE.Mesh[] = [];
  private size: number;

  private ghost: { line: THREE.LineSegments; segs: (THREE.Vector3[] | null)[]; bad: boolean[] } | null = null;

  constructor(private res: Analysis, toLocal: (p: V3) => THREE.Vector3, private floorLocalY: number, fix?: Touchup | null) {
    this.size = res.unit;
    this.com = res.frames.map((f) => toLocal(f.com));
    this.ends = res.frames.map((f) => f.ends.map((e) => ({ p: toLocal(e.p), on: e.fulcrum, forced: e.forced })));
    const o = toLocal([0, 0, 0]);
    this.dirToLocal = (v) => toLocal(v).sub(o);
    this.group.renderOrder = 998;

    const geo = new THREE.BufferGeometry().setFromPoints(this.com);
    const cols = new Float32Array(this.com.length * 3), c = new THREE.Color();
    res.frames.forEach((f, i) => { c.setHex(kindColor(f.kind)); cols.set([c.r, c.g, c.b], i * 3); });
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.add(new THREE.Line(geo, lineMat({ vertexColors: true, opacity: 0.9 })));

    this.comDot = this.add(new THREE.Mesh(new THREE.SphereGeometry(0.022 * this.size, 16, 12), flat(toneHex('text'), 0.95)));
    this.drop = this.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), lineMat({ color: toneHex('text'), opacity: 0.35 })));
    this.arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.1, L_COLOR(), 0.05 * this.size, 0.03 * this.size);
    for (const m of [this.arrow.line.material, this.arrow.cone.material] as THREE.Material[]) { m.depthTest = false; m.depthWrite = false; m.transparent = true; }
    this.add(this.arrow);
    this.ring = this.add(new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), flat(L_COLOR(), 0.55)));
    const footGeo = new THREE.RingGeometry(0.025 * this.size, 0.04 * this.size, 24).rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) this.feet.push(this.add(new THREE.Mesh(footGeo, flat(kindColor('strong')))));
    if (fix && fix.flights.length) this.buildGhost(fix, toLocal);
    this.setFrame(0);
  }

  private buildGhost(fix: Touchup, toLocal: (p: V3) => THREE.Vector3) {
    const mpw = this.res.metresPerWorld;
    const segs = fix.frames.map((f, i) => {
      if (!fix.fixes[i]) return null;
      const out: THREE.Vector3[] = [];
      for (const [a, b] of GHOST_BONES) { const pa = f.pose[a], pb = f.pose[b]; if (pa && pb) out.push(toLocal(pa.p), toLocal(pb.p)); }
      return out;
    });
    const bad = fix.fixes.map((x) => !!x && (len(x.move) * mpw > GHOST_BAD_MOVE || 2 * Math.acos(Math.min(1, Math.abs(x.rot[3]))) * 180 / Math.PI > GHOST_BAD_TURN));
    const most = Math.max(0, ...segs.map((s) => s?.length ?? 0));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(2, most) * 3), 3));
    const line = this.add(new THREE.LineSegments(geo, lineMat({ color: GHOST_OK(), opacity: 0.85 })));
    this.ghost = { line, segs, bad };
    const path = fix.after.frames.map((f, i) => (fix.fixes[i] || fix.fixes[i - 1] || fix.fixes[i + 1] ? toLocal(f.com) : null));
    for (let i = 0; i < path.length; i++) {
      if (!path[i] || (i && path[i - 1])) continue;
      let j = i; while (j + 1 < path.length && path[j + 1]) j++;
      this.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(path.slice(i, j + 1) as THREE.Vector3[]), lineMat({ color: toneHex('text'), opacity: 0.8 })));
    }
  }

  private add<T extends THREE.Object3D>(o: T): T { o.renderOrder = 998; o.frustumCulled = false; this.group.add(o); return o; }

  setFrame(i: number) {
    const n = this.com.length; if (!n) return;
    i = Math.max(0, Math.min(n - 1, i));
    const f = this.res.frames[i], c = this.com[i];
    this.comDot.position.copy(c);
    (this.comDot.material as THREE.MeshBasicMaterial).color.setHex(kindColor(f.kind));
    const pos = this.drop.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, c.x, c.y, c.z); pos.setXYZ(1, c.x, this.floorLocalY, c.z); pos.needsUpdate = true;

    const Lm = len(f.L);
    const axis = Lm > 0.5 ? norm(f.L) : [0, 1, 0] as V3;
    const dir = this.dirToLocal(axis).normalize();
    this.arrow.position.copy(c);
    this.arrow.setDirection(dir);
    this.arrow.setLength(Math.max(1e-4, 0.45 * this.size * Math.tanh(Lm / 25)), 0.05 * this.size, 0.03 * this.size);
    // Supports change the momentum freely, so it only means something in the air, where it must hold.
    const air = f.kind === 'air';
    this.arrow.visible = air && Lm > 0.5;
    this.ring.visible = air;
    const gyr = Math.sqrt(Math.max(0, dot(axis, m3MulV(f.inertia, axis))) / this.res.mass) / this.res.metresPerWorld;
    this.ring.position.copy(c);
    this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    this.ring.scale.setScalar(Math.max(1e-4, gyr * this.dirToLocal([1, 0, 0]).length()));

    if (this.ghost) {
      const s = this.ghost.segs[i], attr = this.ghost.line.geometry.getAttribute('position') as THREE.BufferAttribute;
      this.ghost.line.visible = !!s;
      if (s) {
        s.forEach((v, k) => attr.setXYZ(k, v.x, v.y, v.z));
        this.ghost.line.geometry.setDrawRange(0, s.length);
        attr.needsUpdate = true;
        (this.ghost.line.material as THREE.LineBasicMaterial).color.setHex(this.ghost.bad[i] ? GHOST_BAD() : GHOST_OK());
      }
    }

    const ends = this.ends[i];
    this.feet.forEach((m, k) => {
      const e = ends[k];
      m.visible = !!e && e.on;
      if (!e) return;
      m.position.copy(e.p);
      (m.material as THREE.MeshBasicMaterial).color.setHex(e.forced ? FORCED_COLOR() : kindColor('strong'));
    });
  }

  dispose() {
    this.group.removeFromParent();
    const mats = new Set<THREE.Material>(), geos = new Set<THREE.BufferGeometry>();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) for (const x of Array.isArray(m.material) ? m.material : [m.material]) mats.add(x);
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
  }
}
