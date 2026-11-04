import json
import sys
import time
import zlib
from pathlib import Path

import numpy as np
import torch
from torch import nn

CM_PER_UNIT = 176.8
HIDDEN = [1024, 1024, 768, 512]
MAX_GAP = 45


def load(d):
    man = json.loads((Path(d) / 'manifest.json').read_text())
    poses = np.fromfile(Path(d) / 'poses.bin', np.float32).reshape(-1, len(man['joints']), 3)
    clips = [(c['start'], c['count'], zlib.crc32(c['rel'].encode()) % 10 == 0) for c in man['clips'] if c['count'] > 3]
    return man['joints'], poses, clips


def other_side(j):
    for a, b in (('_L_', '_R_'), ('_R_', '_L_')):
        if a in j:
            return j.replace(a, b)
    if j[:2] in ('L_', 'R_'):
        return ('R_' if j[0] == 'L' else 'L_') + j[2:]
    return j


class Net(nn.Module):
    def __init__(self, J):
        super().__init__()
        sizes = [J * 7] + HIDDEN + [J * 3]
        layers = []
        for i, (a, b) in enumerate(zip(sizes, sizes[1:])):
            layers.append(nn.Linear(a, b))
            if i < len(sizes) - 2:
                layers.append(nn.SiLU())
        self.f = nn.Sequential(*layers)

    def forward(self, x):
        return self.f(x)


def yaw_align(src, dst):
    """Rotation about Y and translation that best put the src points on the dst points (both [n,k,3])."""
    cs, cd = src.mean(1, keepdim=True), dst.mean(1, keepdim=True)
    a, b = src - cs, dst - cd
    num = (a[..., 2] * b[..., 0] - a[..., 0] * b[..., 2]).sum(1)
    den = (a[..., 0] * b[..., 0] + a[..., 2] * b[..., 2]).sum(1)
    th = torch.atan2(num, den)
    c, s = torch.cos(th), torch.sin(th)
    def apply(p):
        q = p - cs
        x = q[..., 0] * c[:, None] + q[..., 2] * s[:, None]
        z = -q[..., 0] * s[:, None] + q[..., 2] * c[:, None]
        return torch.stack([x, q[..., 1], z], -1) + cd
    return apply


class Pairs:
    """Two poses from one clip: the later one moved so the planted feet sit where the earlier one had them."""
    def __init__(self, poses, clips, joints, test):
        self.p = torch.from_numpy(poses)
        self.clips = [(s, n) for s, n, t in clips if t == test]
        w = np.array([n for _, n in self.clips], np.float64)
        self.w = torch.from_numpy(w / w.sum())
        self.J = joints
        self.ix = {j: i for i, j in enumerate(joints)}
        self.swap = [joints.index(other_side(j)) for j in joints]

    def sample(self, n, g):
        ci = torch.multinomial(self.w, n, replacement=True, generator=g)
        starts = torch.tensor([self.clips[c][0] for c in ci.tolist()])
        counts = torch.tensor([self.clips[c][1] for c in ci.tolist()])
        i = (torch.rand(n, generator=g) * (counts - 1)).long()
        k = 1 + (torch.rand(n, generator=g) * torch.clamp(counts - 1 - i, max=MAX_GAP)).long()
        j = torch.clamp(i + k, max=counts - 1)
        a, b = self.p[starts + i], self.p[starts + j]
        flip = torch.rand(n, generator=g) < 0.5
        def mirror(x):
            m = x[:, self.swap].clone()
            m[..., 0] *= -1
            return torch.where(flip[:, None, None], m, x)
        a, b = mirror(a), mirror(b)
        ix = self.ix
        both = [ix['Bip01_L_Foot'], ix['L_Toe'], ix['Bip01_R_Foot'], ix['R_Toe']]
        mode = torch.randint(0, 4, (n,), generator=g)
        L, R = both[:2], both[2:]
        out_b = torch.empty_like(b)
        err = torch.empty(n)
        for m, keep in ((0, both), (1, both), (2, L), (3, R)):
            sel = mode == m
            if not sel.any():
                continue
            ap = yaw_align(b[sel][:, keep], a[sel][:, keep])
            bb = ap(b[sel])
            out_b[sel] = bb
            err[sel] = (bb[:, keep] - a[sel][:, keep]).norm(dim=-1).max(1).values
        hands = [ix['Bip01_L_Hand'], ix['Bip01_R_Hand']]
        drag = torch.where(mode < 2, torch.tensor(hands)[torch.randint(0, 2, (n,), generator=g)], torch.where(mode == 2, ix['Bip01_R_Foot'], ix['Bip01_L_Foot']))
        given = torch.zeros(n, len(self.J), dtype=torch.bool)
        given[torch.arange(n), drag] = True
        for m, keep in ((0, both), (1, both), (2, L), (3, R)):
            sel = mode == m
            for kk in keep:
                given[sel, kk] = True
        extra = torch.rand(n, len(self.J), generator=g) < 0.04
        given |= extra
        ok = err < 0.02
        return a[ok], out_b[ok], given[ok]


def inputs(a, b, given):
    return torch.cat([a.flatten(1), (b * given[..., None]).flatten(1), given.float()], 1)


def main(pz_dir, cmu_dir, out_dir, epochs=24, steps=400, pz_share=0.35):
    torch.manual_seed(7)
    g = torch.Generator().manual_seed(7)
    joints, pz, pz_clips = load(pz_dir)
    _, cmu, cmu_clips = load(cmu_dir)
    pz_tr, cmu_tr = Pairs(pz, pz_clips, joints, False), Pairs(cmu, cmu_clips, joints, False)
    tests = {'PZ': Pairs(pz, pz_clips, joints, True).sample(20000, g), 'CMU': Pairs(cmu, cmu_clips, joints, True).sample(20000, g)}
    net = Net(len(joints))
    opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=1e-3, total_steps=epochs * steps, pct_start=0.05)

    def evaluate(t):
        a, b, gv = t
        with torch.no_grad():
            out = torch.cat([net(inputs(a[s:s + 4096], b[s:s + 4096], gv[s:s + 4096])) for s in range(0, len(a), 4096)]).view(-1, len(joints), 3)
        free = ~gv
        err = ((out - b).norm(dim=-1) * free).sum() / free.sum()
        still = ((a - b).norm(dim=-1) * free).sum() / free.sum()
        return float(err * CM_PER_UNIT), float(still * CM_PER_UNIT)

    t0 = time.time()
    for ep in range(epochs):
        net.train()
        for _ in range(steps):
            k = int(2048 * pz_share)
            a1, b1, g1 = pz_tr.sample(int(k * 1.3), g)
            a2, b2, g2 = cmu_tr.sample(int((2048 - k) * 1.3), g)
            a, b, gv = torch.cat([a1, a2]), torch.cat([b1, b2]), torch.cat([g1, g2])
            out = net(inputs(a, b, gv)).view(-1, len(joints), 3)
            w = torch.where(gv, 0.3, 1.0)
            loss = (((out - b) ** 2).sum(-1) * w).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
        net.eval()
        msg = ', '.join(f'{k} {e:.2f} cm (standing still would be {s:.2f})' for k, (e, s) in ((k, evaluate(v)) for k, v in tests.items()))
        print(f'epoch {ep + 1}/{epochs}: loss {loss.item():.6f}, free joints held out: {msg} ({time.time() - t0:.0f} s)', flush=True)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    lin = [l for l in net.f if isinstance(l, nn.Linear)]
    blob = np.concatenate([np.concatenate([l.weight.detach().numpy().T.ravel(), l.bias.detach().numpy()]) for l in lin]).astype('<f4')
    blob.tofile(out_dir / 'pairs.bin')
    layers = [[l.in_features, l.out_features] for l in lin]
    (out_dir / 'autopose.json').write_text(json.dumps({'joints': joints, 'activation': 'silu', 'masked': True, 'pairs': True, 'levels': {'pairs': {'inputs': joints, 'layers': layers, 'file': 'pairs.bin', 'mean_cm': round(evaluate(tests['PZ'])[0], 2)}}}, indent=1))
    a, b, gv = tests['PZ']
    x = inputs(a[:4], b[:4], gv[:4])
    with torch.no_grad():
        y = net(x)
    (Path(__file__).resolve().parents[2] / 'web' / 'src' / 'autopose' / 'mlp.probe.json').write_text(json.dumps({'pairs': {'in': x.tolist(), 'out': y.tolist()}}))
    print('done', {k: evaluate(v) for k, v in tests.items()})


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 24)
