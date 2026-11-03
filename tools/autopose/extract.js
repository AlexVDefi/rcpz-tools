(() => {
  const e = window.__eng;
  const c = document.querySelector('canvas'), key = Object.keys(c).find((x) => x.startsWith('__reactFiber$'));
  let clips = null;
  for (let f = c[key]; f && !clips; f = f.return) for (let h = f.memoizedState; h; h = h.next) {
    const v = h.memoizedState;
    if (Array.isArray(v) && Array.isArray(v[0]) && v[0].length > 100 && v[0][0] && typeof v[0][0].rel === 'string' && 'format' in v[0][0]) { clips = v[0]; break; }
  }
  if (!clips) return 'no clip list';
  const JOINTS = ['Bip01_Pelvis', 'Bip01_Spine', 'Bip01_Spine1', 'Bip01_Neck', 'Bip01_Head',
    'Bip01_L_Clavicle', 'Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_L_Hand', 'Bip01_R_Clavicle', 'Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_R_Hand',
    'Bip01_L_Thigh', 'Bip01_L_Calf', 'Bip01_L_Foot', 'Bip01_R_Thigh', 'Bip01_R_Calf', 'Bip01_R_Foot', 'L_Toe', 'R_Toe'];
  const human = clips.filter((x) => x.format === 'x' && (x.actor === 'Bob' || x.actor === 'Kate' || !x.actor) && x.best !== false);
  const st = window.__ds = { joints: JOINTS, total: human.length, done: 0, skipped: 0, frames: 0, clips: [], data: [], errors: [] };
  const rot = (q, v) => { const [x, y, z, w] = q, u = [x, y, z], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], t = cr(u, v).map((k) => 2 * k), ct = cr(u, t); return v.map((k, i) => k + w * t[i] + ct[i]); };
  (async () => {
    for (const clip of human) {
      try {
        await e.playClip(clip); e.playing = false;
        if (e.hasCurrentEdits()) { st.skipped++; st.done++; continue; }
        const smp = e.samplePhysics();
        if (!smp) { st.skipped++; st.done++; continue; }
        const rows = [];
        let last = null;
        for (const fr of smp.frames) {
          const P = fr.pose, need = JOINTS.slice(0, 19);
          if (need.some((n) => !P[n])) { rows.length = 0; break; }
          const lt = P.Bip01_L_Thigh.p, rt = P.Bip01_R_Thigh.p, lc = P.Bip01_L_Calf.p, lf = P.Bip01_L_Foot.p, rc = P.Bip01_R_Calf.p, rf = P.Bip01_R_Foot.p;
          const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
          const unit = (d(lt, lc) + d(lc, lf) + d(rt, rc) + d(rc, rf)) / 2 / 0.445;
          const o = P.Bip01_Pelvis.p, rx = rt[0] - lt[0], rz = rt[2] - lt[2], yaw = Math.atan2(rz, rx);
          const cy = Math.cos(-yaw), sy = Math.sin(-yaw);
          const put = (p) => { const x = (p[0] - o[0]) / unit, y = (p[1] - o[1]) / unit, z = (p[2] - o[2]) / unit; return [x * cy - z * sy, y, x * sy + z * cy]; };
          const pts = need.map((n) => put(P[n].p));
          for (const s of ['L', 'R']) { const f = P[`Bip01_${s}_Foot`]; const t = rot(f.q, [0.072 * unit, 0, -0.11 * unit]); pts.push(put([f.p[0] + t[0], f.p[1] + t[1], f.p[2] + t[2]])); }
          const flat = pts.flat();
          if (last && Math.max(...flat.map((v, i) => Math.abs(v - last[i]))) < 0.008) continue;
          last = flat; rows.push(flat);
        }
        if (rows.length) { st.clips.push({ rel: clip.rel, name: clip.name, mod: clip.modName ?? null, start: st.frames, count: rows.length }); for (const r of rows) st.data.push(...r); st.frames += rows.length; }
        else st.skipped++;
      } catch (err) { st.errors.push(`${clip.name}: ${String(err).slice(0, 80)}`); st.skipped++; }
      st.done++;
    }
    st.finished = true;
  })();
  return { human: human.length, all: clips.length };
})()
