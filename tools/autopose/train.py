import json
import sys
import zlib
from pathlib import Path

import numpy as np

CM_PER_UNIT = 176.8
L1 = ['Bip01_L_Hand', 'Bip01_R_Hand', 'Bip01_L_Foot', 'Bip01_R_Foot', 'Bip01_Pelvis', 'Bip01_Neck']
L2 = L1 + ['Bip01_L_Forearm', 'Bip01_R_Forearm', 'Bip01_L_Calf', 'Bip01_R_Calf', 'Bip01_Head']
L3 = L2 + ['Bip01_L_Clavicle', 'Bip01_R_Clavicle', 'Bip01_Spine1', 'L_Toe', 'R_Toe']
LEVELS = [('l1', L1), ('l2', L2), ('l3', L3)]
HIDDEN = [300, 400, 300, 200]
ALPHA, SCALE = 1.6732632423543772, 1.0507009873554805


def selu(x):
    return SCALE * np.where(x > 0, x, ALPHA * (np.exp(np.minimum(x, 0)) - 1))


def selu_grad(x):
    return SCALE * np.where(x > 0, 1.0, ALPHA * np.exp(np.minimum(x, 0)))


def other_side(j):
    for a, b in (('_L_', '_R_'), ('_R_', '_L_')):
        if a in j:
            return j.replace(a, b)
    if j[:2] in ('L_', 'R_'):
        return ('R_' if j[0] == 'L' else 'L_') + j[2:]
    return j


def mirror(poses, joints):
    out = poses.copy()
    out[:, :, 0] *= -1
    return out[:, [joints.index(other_side(j)) for j in joints], :]


def tilt(poses, rng, deg=8.0):
    a, b = np.radians(rng.uniform(-deg, deg, len(poses))), np.radians(rng.uniform(-deg, deg, len(poses)))
    ca, sa, cb, sb = np.cos(a), np.sin(a), np.cos(b), np.sin(b)
    x, y, z = poses[..., 0], poses[..., 1], poses[..., 2]
    y1, z1 = y * ca[:, None] - z * sa[:, None], y * sa[:, None] + z * ca[:, None]
    x2, y2 = x * cb[:, None] - y1 * sb[:, None], x * sb[:, None] + y1 * cb[:, None]
    return np.stack([x2, y2, z1], -1)


class MLP:
    def __init__(self, sizes, rng):
        self.W = [rng.normal(0, np.sqrt(1.0 / a), (a, b)).astype(np.float32) for a, b in zip(sizes, sizes[1:])]
        self.b = [np.zeros(b, np.float32) for b in sizes[1:]]
        self.m = [np.zeros_like(p) for p in self.W + self.b]
        self.v = [np.zeros_like(p) for p in self.W + self.b]
        self.t = 0

    def forward(self, x, keep=False):
        acts, pre = [x], []
        for i, (W, b) in enumerate(zip(self.W, self.b)):
            z = acts[-1] @ W + b
            pre.append(z)
            acts.append(z if i == len(self.W) - 1 else selu(z))
        return (acts[-1], acts, pre) if keep else acts[-1]

    def step(self, x, y, lr, decay):
        out, acts, pre = self.forward(x, True)
        g = 2 * (out - y) / len(x)
        gW, gb = [], []
        for i in range(len(self.W) - 1, -1, -1):
            if i < len(self.W) - 1:
                g = g * selu_grad(pre[i])
            gW.insert(0, acts[i].T @ g + decay * self.W[i])
            gb.insert(0, g.sum(0))
            g = g @ self.W[i].T
        self.t += 1
        for k, (p, gr) in enumerate(zip(self.W + self.b, gW + gb)):
            self.m[k] = 0.9 * self.m[k] + 0.1 * gr
            self.v[k] = 0.999 * self.v[k] + 0.001 * gr * gr
            mh, vh = self.m[k] / (1 - 0.9 ** self.t), self.v[k] / (1 - 0.999 ** self.t)
            p -= (lr * mh / (np.sqrt(vh) + 1e-8)).astype(np.float32)
        return float(np.mean((out - y) ** 2))


def load(path, sizes):
    blob, net, at = np.fromfile(path, '<f4'), MLP.__new__(MLP), 0
    net.W, net.b = [], []
    for a, b in zip(sizes, sizes[1:]):
        net.W.append(blob[at:at + a * b].reshape(a, b)); at += a * b
        net.b.append(blob[at:at + b]); at += b
    return net


def main(data_dir, out_dir, epochs=40):
    data_dir, out_dir = Path(data_dir), Path(out_dir)
    man = json.loads((data_dir / 'manifest.json').read_text())
    joints = man['joints']
    poses = np.fromfile(data_dir / 'poses.bin', np.float32).reshape(-1, len(joints), 3)
    test_clip = np.zeros(len(poses), bool)
    for c in man['clips']:
        if zlib.crc32(c['rel'].encode()) % 10 == 0:
            test_clip[c['start']:c['start'] + c['count']] = True
    train, test = poses[~test_clip], poses[test_clip]
    keys = np.round(train / 0.02).astype(np.int32).reshape(len(train), -1)
    _, uniq = np.unique(keys, axis=0, return_index=True)
    train = train[np.sort(uniq)]
    train = np.concatenate([train, mirror(train, joints)])
    print(f'{len(poses)} poses from {len(man["clips"])} clips: {len(train)} to train on (mirrored, deduped), {len(test)} held out')
    out_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(7)
    report = {}
    for name, inputs in LEVELS:
        idx = [joints.index(j) for j in inputs]
        net = MLP([len(idx) * 3] + HIDDEN + [len(joints) * 3], rng)
        for ep in range(epochs):
            aug = tilt(train, rng)
            order = rng.permutation(len(aug))
            lr = 1e-3 * (0.5 * (1 + np.cos(np.pi * ep / epochs)))
            loss = 0.0
            for s in range(0, len(order), 256):
                bt = aug[order[s:s + 256]]
                loss = net.step(bt[:, idx].reshape(len(bt), -1), bt.reshape(len(bt), -1), lr, 1e-5)
            if ep % 10 == 9 or ep == epochs - 1:
                pred = net.forward(test[:, idx].reshape(len(test), -1)).reshape(test.shape)
                err = np.linalg.norm(pred - test, axis=-1).mean() * CM_PER_UNIT
                print(f'  {name} epoch {ep + 1}: train mse {loss:.6f}, held-out mean joint error {err:.2f} cm')
        pred = net.forward(test[:, idx].reshape(len(test), -1)).reshape(test.shape)
        per = np.linalg.norm(pred - test, axis=-1).mean(0) * CM_PER_UNIT
        report[name] = {'mean_cm': float(per.mean()), 'per_joint_cm': {j: round(float(e), 2) for j, e in zip(joints, per)}}
        blob = np.concatenate([np.concatenate([W.ravel(), b]) for W, b in zip(net.W, net.b)]).astype('<f4')
        blob.tofile(out_dir / f'{name}.bin')
        report[name]['layers'] = [list(W.shape) for W in net.W]
        report[name]['inputs'] = inputs
    (out_dir / 'autopose.json').write_text(json.dumps({'joints': joints, 'levels': {k: {'inputs': v['inputs'], 'layers': v['layers'], 'file': f'{k}.bin', 'mean_cm': round(v['mean_cm'], 2)} for k, v in report.items()}, 'activation': 'selu'}, indent=1))
    (data_dir / 'report.json').write_text(json.dumps(report, indent=1))
    probe = {}
    for name, inputs in LEVELS:
        idx = [joints.index(j) for j in inputs]
        x = test[:4, idx].reshape(4, -1)
        net = load(out_dir / f'{name}.bin', [len(idx) * 3] + HIDDEN + [len(joints) * 3])
        probe[name] = {'in': x.tolist(), 'out': net.forward(x).tolist()}
    (Path(__file__).resolve().parents[2] / 'web' / 'src' / 'autopose' / 'mlp.probe.json').write_text(json.dumps(probe))
    for name, inputs in LEVELS:
        print(f'{name}: {report[name]["mean_cm"]:.2f} cm mean joint error on held-out clips')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 40)
