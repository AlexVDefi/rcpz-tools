import json
import sys
import time
import zlib
from pathlib import Path

import numpy as np
import torch
from torch import nn

CM_PER_UNIT = 176.8
HIDDEN = [768, 768, 768, 512]


def load(d):
    man = json.loads((Path(d) / 'manifest.json').read_text())
    poses = np.fromfile(Path(d) / 'poses.bin', np.float32).reshape(-1, len(man['joints']), 3)
    test = np.zeros(len(poses), bool)
    for c in man['clips']:
        if zlib.crc32(c['rel'].encode()) % 10 == 0:
            test[c['start']:c['start'] + c['count']] = True
    return man['joints'], poses[~test], poses[test]


def other_side(j):
    for a, b in (('_L_', '_R_'), ('_R_', '_L_')):
        if a in j:
            return j.replace(a, b)
    if j[:2] in ('L_', 'R_'):
        return ('R_' if j[0] == 'L' else 'L_') + j[2:]
    return j


def rot_y(a):
    c, s, z, o = torch.cos(a), torch.sin(a), torch.zeros_like(a), torch.ones_like(a)
    return torch.stack([torch.stack([c, z, s], -1), torch.stack([z, o, z], -1), torch.stack([-s, z, c], -1)], -2)


def rot_x(a):
    c, s, z, o = torch.cos(a), torch.sin(a), torch.zeros_like(a), torch.ones_like(a)
    return torch.stack([torch.stack([o, z, z], -1), torch.stack([z, c, -s], -1), torch.stack([z, s, c], -1)], -2)


def rot_z(a):
    c, s, z, o = torch.cos(a), torch.sin(a), torch.zeros_like(a), torch.ones_like(a)
    return torch.stack([torch.stack([c, -s, z], -1), torch.stack([s, c, z], -1), torch.stack([z, z, o], -1)], -2)


class Net(nn.Module):
    def __init__(self, joints):
        super().__init__()
        sizes = [joints * 4] + HIDDEN + [joints * 3]
        layers = []
        for i, (a, b) in enumerate(zip(sizes, sizes[1:])):
            layers.append(nn.Linear(a, b))
            if i < len(sizes) - 2:
                layers.append(nn.SiLU())
        self.f = nn.Sequential(*layers)

    def forward(self, x):
        return self.f(x)


def augment(p, swap, g):
    n = len(p)
    flip = torch.rand(n, generator=g) < 0.5
    m = p[:, swap].clone()
    m[..., 0] *= -1
    p = torch.where(flip[:, None, None], m, p)
    R = rot_y(torch.empty(n).uniform_(-0.35, 0.35, generator=g)) @ rot_x(torch.empty(n).uniform_(-0.14, 0.14, generator=g)) @ rot_z(torch.empty(n).uniform_(-0.14, 0.14, generator=g))
    shift = torch.stack([torch.empty(n).uniform_(-0.06, 0.06, generator=g), torch.empty(n).uniform_(-0.03, 0.03, generator=g), torch.empty(n).uniform_(-0.06, 0.06, generator=g)], -1)
    return p @ R.transpose(1, 2) + shift[:, None, :]


def masks(n, joints, g):
    J = len(joints)
    feet = [joints.index(j) for j in ('Bip01_L_Foot', 'Bip01_R_Foot')]
    hands = [joints.index(j) for j in ('Bip01_L_Hand', 'Bip01_R_Hand')]
    structured = torch.rand(n, J, generator=g) < 0.08
    structured[:, feet] = torch.rand(n, 2, generator=g) < 0.85
    structured[:, hands] = torch.rand(n, 2, generator=g) < 0.55
    uniform = torch.rand(n, J, generator=g) < torch.empty(n, 1).uniform_(0.05, 0.6, generator=g)
    m = torch.where((torch.rand(n, generator=g) < 0.6)[:, None], structured, uniform)
    empty = m.sum(1) == 0
    m[empty, torch.randint(0, J, (int(empty.sum()),), generator=g)] = True
    return m


def inputs(p, m):
    return torch.cat([(p * m[..., None]).flatten(1), m.float()], 1)


def evaluate(net, test, joints):
    J = len(joints)
    given = torch.zeros(len(test), J, dtype=torch.bool)
    for j in ('Bip01_R_Hand', 'Bip01_L_Foot', 'Bip01_R_Foot'):
        given[:, joints.index(j)] = True
    with torch.no_grad():
        out = torch.cat([net(inputs(test[s:s + 4096], given[s:s + 4096])) for s in range(0, len(test), 4096)]).view(-1, J, 3)
    err = (out - test).norm(dim=-1)[:, ~given[0]]
    per = err.mean(0) * CM_PER_UNIT
    names = [j for j, gv in zip(joints, given[0]) if not gv]
    return float(err.mean() * CM_PER_UNIT), dict(zip(names, [round(float(x), 2) for x in per]))


def main(pz_dir, cmu_dir, out_dir, epochs=30, pz_share=0.35):
    torch.manual_seed(7)
    joints, pz_tr, pz_te = load(pz_dir)
    j2, cmu_tr, cmu_te = load(cmu_dir)
    assert joints == j2
    swap = [joints.index(other_side(j)) for j in joints]
    pz_tr, cmu_tr = torch.from_numpy(pz_tr), torch.from_numpy(cmu_tr)
    pz_te, cmu_te = torch.from_numpy(pz_te), torch.from_numpy(cmu_te)
    per_epoch = len(cmu_tr) + len(pz_tr)
    print(f'PZ {len(pz_tr)} train / {len(pz_te)} held out, CMU {len(cmu_tr)} / {len(cmu_te)}; {per_epoch} samples per epoch, {pz_share:.0%} PZ', flush=True)
    net = Net(len(joints))
    opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-4)
    steps = epochs * (per_epoch // 2048)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=1e-3, total_steps=steps, pct_start=0.05)
    g = torch.Generator().manual_seed(7)
    t0, step = time.time(), 0
    for ep in range(epochs):
        net.train()
        for _ in range(per_epoch // 2048):
            k = int(2048 * pz_share)
            batch = torch.cat([pz_tr[torch.randint(0, len(pz_tr), (k,), generator=g)], cmu_tr[torch.randint(0, len(cmu_tr), (2048 - k,), generator=g)]])
            p = augment(batch, swap, g)
            m = masks(len(p), joints, g)
            out = net(inputs(p, m)).view(-1, len(joints), 3)
            w = torch.where(m, 0.3, 1.0)
            loss = (((out - p) ** 2).sum(-1) * w).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            step += 1
        net.eval()
        pz_err, _ = evaluate(net, pz_te, joints)
        cmu_err, _ = evaluate(net, cmu_te, joints)
        print(f'epoch {ep + 1}/{epochs}: loss {loss.item():.6f}, held out with a hand and both feet given: PZ {pz_err:.2f} cm, CMU {cmu_err:.2f} cm ({time.time() - t0:.0f} s)', flush=True)
    pz_err, pz_per = evaluate(net, pz_te, joints)
    cmu_err, cmu_per = evaluate(net, cmu_te, joints)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    lin = [l for l in net.f if isinstance(l, nn.Linear)]
    blob = np.concatenate([np.concatenate([l.weight.detach().numpy().T.ravel(), l.bias.detach().numpy()]) for l in lin]).astype('<f4')
    blob.tofile(out_dir / 'masked.bin')
    layers = [[l.in_features, l.out_features] for l in lin]
    (out_dir / 'autopose.json').write_text(json.dumps({'joints': joints, 'activation': 'silu', 'masked': True, 'levels': {'masked': {'inputs': joints, 'layers': layers, 'file': 'masked.bin', 'mean_cm': round(pz_err, 2)}}}, indent=1))
    (Path(pz_dir) / 'report-torch.json').write_text(json.dumps({'pz_cm': pz_err, 'cmu_cm': cmu_err, 'pz_per_joint': pz_per, 'cmu_per_joint': cmu_per}, indent=1))
    x = inputs(pz_te[:4], masks(4, joints, g))
    with torch.no_grad():
        y = net(x)
    (Path(__file__).resolve().parents[2] / 'web' / 'src' / 'autopose' / 'mlp.probe.json').write_text(json.dumps({'masked': {'in': x.tolist(), 'out': y.tolist()}}))
    print(f'done: PZ {pz_err:.2f} cm, CMU {cmu_err:.2f} cm mean error on the joints not given')
    print('PZ per joint', pz_per)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 30)
