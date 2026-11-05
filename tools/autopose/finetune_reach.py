import json
import sys
import time
from pathlib import Path

import numpy as np
import torch

from train_pairs import CM_PER_UNIT, MAX_GAP, Net, Pairs, inputs, load, other_side, yaw_align

HAND, HINGE_KNEE, HINGE_REPEAT, SEMI = 0.35, 140, 3, True


def load_weights(net, wdir):
    meta = json.loads((Path(wdir) / 'autopose.json').read_text())['levels']['pairs']
    blob = np.fromfile(Path(wdir) / meta['file'], '<f4')
    o = 0
    for lin, (a, b) in zip([l for l in net.f if isinstance(l, torch.nn.Linear)], meta['layers']):
        lin.weight.data = torch.from_numpy(blob[o:o + a * b].reshape(a, b).T.copy()); o += a * b
        lin.bias.data = torch.from_numpy(blob[o:o + b].copy()); o += b


def save_weights(net, joints, out_dir, mean_cm):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    lin = [l for l in net.f if isinstance(l, torch.nn.Linear)]
    np.concatenate([np.concatenate([l.weight.detach().numpy().T.ravel(), l.bias.detach().numpy()]) for l in lin]).astype('<f4').tofile(out_dir / 'pairs.bin')
    (out_dir / 'autopose.json').write_text(json.dumps({'joints': joints, 'activation': 'silu', 'masked': True, 'pairs': True, 'levels': {'pairs': {'inputs': joints, 'layers': [[l.in_features, l.out_features] for l in lin], 'file': 'pairs.bin', 'mean_cm': mean_cm}}}, indent=1))


class Reach:
    """Hand-to-the-floor pairs from upright to bent, where the bend comes from the hips more than the knees."""
    def __init__(self, poses, man_clips, joints):
        self.p = torch.from_numpy(poses)
        ix = {j: i for i, j in enumerate(joints)}
        self.ix, self.J, self.swap = ix, joints, [joints.index(other_side(j)) for j in joints]
        P = poses
        floor = np.minimum(P[:, ix['Bip01_L_Foot'], 1], P[:, ix['Bip01_R_Foot'], 1])
        hip = P[:, ix['Bip01_Pelvis'], 1] - floor
        hand = np.minimum(P[:, ix['Bip01_L_Hand'], 1], P[:, ix['Bip01_R_Hand'], 1]) - floor
        def knee(S):
            a, b, c = P[:, ix[f'Bip01_{S}_Thigh']], P[:, ix[f'Bip01_{S}_Calf']], P[:, ix[f'Bip01_{S}_Foot']]
            u, v = b - a, c - b
            return 180 - np.degrees(np.arccos(np.clip((u * v).sum(1) / (np.linalg.norm(u, axis=1) * np.linalg.norm(v, axis=1) + 1e-9), -1, 1)))
        k = np.minimum(knee('L'), knee('R'))
        stand = np.percentile(hip, 90)
        low = hand < HAND * stand
        starts = np.array([c['start'] for c in man_clips]); counts = np.array([c['count'] for c in man_clips])
        cid = np.searchsorted(starts, np.arange(len(P)), side='right') - 1
        pos = np.arange(len(P)) - starts[cid]
        hinge = low & (k > HINGE_KNEE) & (hip > 0.75 * stand)
        semi = low & (k > 110) & ~hinge
        idx = np.concatenate([np.flatnonzero(hinge)] * HINGE_REPEAT + ([np.flatnonzero(semi)] if SEMI else []))
        idx = idx[pos[idx] > 2]
        self.idx = torch.from_numpy(idx)
        self.pos = torch.from_numpy(pos)
        self.hand_l = torch.from_numpy(P[:, ix['Bip01_L_Hand'], 1] <= P[:, ix['Bip01_R_Hand'], 1])
        print(f'reach targets: hinge {int(hinge.sum())}, semi {int(semi.sum())}', flush=True)

    def sample(self, n, g):
        b_i = self.idx[torch.randint(0, len(self.idx), (n,), generator=g)]
        back = 1 + (torch.rand(n, generator=g) * torch.clamp(self.pos[b_i], max=MAX_GAP)).long()
        a_i = b_i - torch.minimum(back, self.pos[b_i])
        rise = torch.rand(n, generator=g) < 0.25
        a_i, b_i = torch.where(rise, b_i, a_i), torch.where(rise, a_i, b_i)
        a, b = self.p[a_i], self.p[b_i]
        flip = torch.rand(n, generator=g) < 0.5
        def mirror(x):
            m = x[:, self.swap].clone(); m[..., 0] *= -1
            return torch.where(flip[:, None, None], m, x)
        a, b = mirror(a), mirror(b)
        ix = self.ix
        feet = [ix['Bip01_L_Foot'], ix['L_Toe'], ix['Bip01_R_Foot'], ix['R_Toe']]
        ap = yaw_align(b[:, feet], a[:, feet])
        b = ap(b)
        err = (b[:, feet] - a[:, feet]).norm(dim=-1).max(1).values
        low_l = torch.where(flip, ~self.hand_l[torch.where(rise, a_i, b_i)], self.hand_l[torch.where(rise, a_i, b_i)])
        drag = torch.where(low_l, ix['Bip01_L_Hand'], ix['Bip01_R_Hand'])
        given = torch.zeros(n, len(self.J), dtype=torch.bool)
        given[torch.arange(n), drag] = True
        for f in feet:
            given[:, f] = True
        ok = err < 0.02
        return a[ok], b[ok], given[ok]


def main(pz_dir, cmu_dir, w_in, w_out, steps=1500, reach_share=0.4):
    torch.manual_seed(11)
    g = torch.Generator().manual_seed(11)
    joints, pz, pz_clips = load(pz_dir)
    _, cmu, cmu_clips = load(cmu_dir)
    cmu_man = json.loads((Path(cmu_dir) / 'manifest.json').read_text())['clips']
    pz_tr, cmu_tr = Pairs(pz, pz_clips, joints, False), Pairs(cmu, cmu_clips, joints, False)
    reach = Reach(cmu, cmu_man, joints)
    tests = {'PZ': Pairs(pz, pz_clips, joints, True).sample(20000, g), 'CMU': Pairs(cmu, cmu_clips, joints, True).sample(20000, g), 'reach': reach.sample(8000, g)}
    net = Net(len(joints))
    load_weights(net, w_in)
    opt = torch.optim.AdamW(net.parameters(), lr=2e-4, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=steps)

    def evaluate(t):
        a, b, gv = t
        with torch.no_grad():
            out = torch.cat([net(inputs(a[s:s + 4096], b[s:s + 4096], gv[s:s + 4096])) for s in range(0, len(a), 4096)]).view(-1, len(joints), 3)
        free = ~gv
        return float(((out - b).norm(dim=-1) * free).sum() / free.sum() * CM_PER_UNIT)

    net.eval()
    print('before:', {k: round(evaluate(v), 2) for k, v in tests.items()}, flush=True)
    t0 = time.time()
    for step in range(steps):
        net.train()
        n_r = int(2048 * reach_share); k = int((2048 - n_r) * 0.35)
        parts = [pz_tr.sample(int(k * 1.3), g), cmu_tr.sample(int((2048 - n_r - k) * 1.3), g), reach.sample(int(n_r * 1.4), g)]
        a, b, gv = (torch.cat(x) for x in zip(*parts))
        out = net(inputs(a, b, gv)).view(-1, len(joints), 3)
        loss = (((out - b) ** 2).sum(-1) * torch.where(gv, 0.3, 1.0)).mean()
        opt.zero_grad(); loss.backward(); opt.step(); sched.step()
        if (step + 1) % 250 == 0:
            net.eval()
            print(f'step {step + 1}/{steps}: loss {loss.item():.6f}', {k: round(evaluate(v), 2) for k, v in tests.items()}, f'({time.time() - t0:.0f} s)', flush=True)
    net.eval()
    save_weights(net, joints, w_out, round(evaluate(tests['PZ']), 2))
    print('done', {k: round(evaluate(v), 2) for k, v in tests.items()}, flush=True)


if __name__ == '__main__':
    if len(sys.argv) > 6:
        HAND, HINGE_KNEE, HINGE_REPEAT, SEMI = float(sys.argv[6]), float(sys.argv[7]), int(sys.argv[8]), sys.argv[9] == '1'
    main(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]) if len(sys.argv) > 5 else 1500)
