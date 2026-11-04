import json
import re
import sys
import zipfile
from pathlib import Path

import numpy as np

# The CMU (BVH conversion release) joint each PZ joint reads its direction from.
SOURCE = {
    'Bip01_Pelvis': 'Hips', 'Bip01_Spine': 'Spine', 'Bip01_Spine1': 'Spine1', 'Bip01_Neck': 'Neck', 'Bip01_Head': 'Head',
    'Bip01_L_Clavicle': 'LeftShoulder', 'Bip01_L_UpperArm': 'LeftArm', 'Bip01_L_Forearm': 'LeftForeArm', 'Bip01_L_Hand': 'LeftHand',
    'Bip01_R_Clavicle': 'RightShoulder', 'Bip01_R_UpperArm': 'RightArm', 'Bip01_R_Forearm': 'RightForeArm', 'Bip01_R_Hand': 'RightHand',
    'Bip01_L_Thigh': 'LeftUpLeg', 'Bip01_L_Calf': 'LeftLeg', 'Bip01_L_Foot': 'LeftFoot', 'L_Toe': 'LeftToeBase',
    'Bip01_R_Thigh': 'RightUpLeg', 'Bip01_R_Calf': 'RightLeg', 'Bip01_R_Foot': 'RightFoot', 'R_Toe': 'RightToeBase',
}
def parse_bvh(text):
    head, motion = text.split('MOTION', 1)
    joints, stack, pending = [], [], None
    for tok in re.findall(r'ROOT\s+\S+|JOINT\s+\S+|End Site|OFFSET[^\n]+|CHANNELS[^\n]+|\{|\}', head):
        if tok.startswith(('ROOT', 'JOINT')):
            joints.append({'name': tok.split()[1], 'parent': stack[-1] if stack else -1, 'offset': np.zeros(3), 'channels': []})
            pending = len(joints) - 1
        elif tok == 'End Site':
            pending = None
        elif tok == '{':
            stack.append(pending)
        elif tok == '}':
            stack.pop()
        elif stack and stack[-1] is not None and tok.startswith('OFFSET'):
            joints[stack[-1]]['offset'] = np.array([float(v) for v in tok.split()[1:4]])
        elif stack and stack[-1] is not None and tok.startswith('CHANNELS'):
            joints[stack[-1]]['channels'] = tok.split()[2:]
    lines = motion.strip().splitlines()
    frames = int(lines[0].split(':')[1])
    data = np.array([[float(v) for v in ln.split()] for ln in lines[2:2 + frames] if ln.strip()], np.float64)
    return joints, data


def rot(axis, deg):
    a = np.radians(deg)
    c, s = np.cos(a), np.sin(a)
    m = np.zeros(a.shape + (3, 3))
    i = 'XYZ'.index(axis)
    j, k = (i + 1) % 3, (i + 2) % 3
    m[..., i, i] = 1
    m[..., j, j] = c
    m[..., k, k] = c
    m[..., j, k] = -s
    m[..., k, j] = s
    return m


def fk(joints, data):
    n = len(data)
    world_p, world_r, col = {}, {}, 0
    for idx, j in enumerate(joints):
        r = np.broadcast_to(np.eye(3), (n, 3, 3)).copy()
        t = np.broadcast_to(j['offset'], (n, 3)).copy()
        for ch in j['channels']:
            v = data[:, col]
            col += 1
            if ch.endswith('position'):
                t[:, 'XYZ'.index(ch[0])] += v
            else:
                r = r @ rot(ch[0], v)
        if j['parent'] < 0:
            world_r[idx], world_p[idx] = r, t
        else:
            pr = world_r[j['parent']]
            world_p[idx] = world_p[j['parent']] + np.einsum('nij,nj->ni', pr, t)
            world_r[idx] = pr @ r
    return {j['name']: world_p[i] for i, j in enumerate(joints)}


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frame(side, up):
    x = unit(side)
    y = unit(up - (up * x).sum(-1, keepdims=True) * x)
    return np.stack([x, y, np.cross(x, y)], -1)


LIMBS = [('Bip01_L_Forearm', 'Bip01_L_UpperArm'), ('Bip01_L_Hand', 'Bip01_L_Forearm'), ('Bip01_R_Forearm', 'Bip01_R_UpperArm'), ('Bip01_R_Hand', 'Bip01_R_Forearm'),
         ('Bip01_L_Calf', 'Bip01_L_Thigh'), ('Bip01_L_Foot', 'Bip01_L_Calf'), ('L_Toe', 'Bip01_L_Foot'), ('Bip01_R_Calf', 'Bip01_R_Thigh'), ('Bip01_R_Foot', 'Bip01_R_Calf'), ('R_Toe', 'Bip01_R_Foot')]
PELVIS_RIGID = ['Bip01_L_Thigh', 'Bip01_R_Thigh', 'Bip01_Spine']
CHEST_RIGID = ['Bip01_Spine1', 'Bip01_Neck', 'Bip01_L_Clavicle', 'Bip01_R_Clavicle', 'Bip01_L_UpperArm', 'Bip01_R_UpperArm']


def pz_rig(pz, names):
    """PZ's own proportions: rigid torso offsets in a pelvis and a chest frame, and each limb bone's length."""
    g = lambda n: pz[:, names.index(n)].astype(np.float64)
    bp = frame(g('Bip01_R_Thigh') - g('Bip01_L_Thigh'), g('Bip01_Spine') - g('Bip01_Pelvis'))
    mid = (g('Bip01_L_UpperArm') + g('Bip01_R_UpperArm')) / 2
    bc = frame(g('Bip01_R_UpperArm') - g('Bip01_L_UpperArm'), g('Bip01_Head') - mid)
    local = lambda B, o, n: np.median(np.einsum('nji,nj->ni', B, g(n) - o), 0)
    return {
        'pelvis': {n: local(bp, g('Bip01_Pelvis'), n) for n in PELVIS_RIGID},
        'chest': {n: local(bc, mid, n) for n in CHEST_RIGID},
        'to_chest': float(np.median(np.linalg.norm(mid - g('Bip01_Pelvis'), axis=-1))),
        'to_head': float(np.median(np.linalg.norm(g('Bip01_Head') - mid, axis=-1))),
        'len': {c: float(np.median(np.linalg.norm(g(c) - g(p), axis=-1))) for c, p in LIMBS},
    }


def retarget(src, rig):
    """Mocap joint positions onto PZ proportions: torso pieces from the frames, limbs as mocap directions at PZ lengths."""
    bp = frame(src['RightUpLeg'] - src['LeftUpLeg'], src['Spine'] - src['Hips'])
    mid_src = (src['LeftArm'] + src['RightArm']) / 2
    bc = frame(src['RightArm'] - src['LeftArm'], src['Head'] - mid_src)
    out = {'Bip01_Pelvis': np.zeros_like(src['Hips'])}
    for n, off in rig['pelvis'].items():
        out[n] = np.einsum('nij,j->ni', bp, off)
    mid = unit(mid_src - src['Hips']) * rig['to_chest']
    for n, off in rig['chest'].items():
        out[n] = mid + np.einsum('nij,j->ni', bc, off)
    out['Bip01_Head'] = mid + unit(src['Head'] - mid_src) * rig['to_head']
    for c, p in LIMBS:
        out[c] = out[p] + unit(src[SOURCE[c]] - src[SOURCE[p]]) * rig['len'][c]
    return out


def canon(p, names):
    o = p[:, names.index('Bip01_Pelvis')][:, None, :]
    p = p - o
    side = p[:, names.index('Bip01_R_Thigh')] - p[:, names.index('Bip01_L_Thigh')]
    yaw = np.arctan2(side[:, 2], side[:, 0])
    c, s = np.cos(-yaw)[:, None], np.sin(-yaw)[:, None]
    x, z = p[..., 0], p[..., 2]
    return np.stack([x * c - z * s, p[..., 1], x * s + z * c], -1)


def main(zip_path, pz_dir, out_dir, step=4):
    pz_man = json.loads((Path(pz_dir) / 'manifest.json').read_text())
    names = pz_man['joints']
    pz = np.fromfile(Path(pz_dir) / 'poses.bin', np.float32).reshape(-1, len(names), 3)
    rig = pz_rig(pz, names)
    toe_fwd = np.sign(np.median(pz[:, names.index('L_Toe'), 2] - pz[:, names.index('Bip01_L_Foot'), 2]))
    g = lambda n: pz[:, names.index(n)].astype(np.float64)
    pz_hand = np.sign(np.median((np.cross(g('Bip01_R_Thigh') - g('Bip01_L_Thigh'), g('Bip01_Spine') - g('Bip01_Pelvis')) * (g('L_Toe') - g('Bip01_L_Foot'))).sum(-1)))
    out, clips, skipped = [], [], 0
    with zipfile.ZipFile(zip_path) as z:
        files = sorted(i.filename for i in z.infolist() if i.filename.lower().endswith('.bvh'))
        for k, f in enumerate(files):
            try:
                joints, data = parse_bvh(z.read(f).decode('latin-1'))
                data = data[1::step]
                pos = fk(joints, data)
                need = set(SOURCE.values()) | {'Hips', 'Spine', 'Head', 'LeftArm', 'RightArm', 'LeftUpLeg', 'RightUpLeg'}
                if any(n not in pos for n in need) or len(data) < 2:
                    skipped += 1
                    continue
                fwd = np.cross(pos['RightUpLeg'] - pos['LeftUpLeg'], pos['Spine'] - pos['Hips'])
                toes = pos['LeftToeBase'] - pos['LeftFoot'] + pos['RightToeBase'] - pos['RightFoot']
                if np.sign(np.median((fwd * toes).sum(-1))) != pz_hand:
                    pos = {k: v * np.array([1.0, 1.0, -1.0]) for k, v in pos.items()}
                tgt = retarget(pos, rig)
                p = canon(np.stack([tgt[n] for n in names], 1), names)
                if np.sign(np.median(p[:, names.index('L_Toe'), 2] - p[:, names.index('Bip01_L_Foot'), 2])) != toe_fwd:
                    p[..., 2] *= -1
                keep, last = [], None
                for i, fr in enumerate(p):
                    if last is not None and np.abs(fr - last).max() < 0.008:
                        continue
                    keep.append(i)
                    last = fr
                clips.append({'rel': 'cmu/' + f.split('/')[-1], 'start': sum(len(x) for x in out), 'count': len(keep)})
                out.append(p[keep].astype(np.float32))
            except Exception as e:
                skipped += 1
                print('skip', f, str(e)[:80])
            if k % 200 == 0:
                print(f'{k}/{len(files)} clips, {sum(len(x) for x in out)} poses', flush=True)
    poses = np.concatenate(out)
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    poses.tofile(Path(out_dir) / 'poses.bin')
    (Path(out_dir) / 'manifest.json').write_text(json.dumps({'joints': names, 'clips': clips, 'frames': len(poses), 'skipped': skipped, 'source': 'CMU Graphics Lab Motion Capture Database, mocap.cs.cmu.edu'}))
    print(f'{len(poses)} poses from {len(clips)} clips, {skipped} skipped')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3])
