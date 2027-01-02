# SPDX-License-Identifier: GPL-3.0-or-later
"""Heads: skull, features, hair and the paint that goes on them. Origin is between the ears."""
import numpy as np
from sculpt import V, box, chain, cone, ellipsoid, noise, rot_x, rot_y, rot_z, smax, smin, sphere

EYE = (0.0315, 0.006, 0.0700)
EYE_R = 0.0128


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class Head:
    def __init__(self, female=False, age=0.3, jaw=1.0, nose=1.0, wide=1.0, lips=1.0, full=0.0, hair="short",
                 beard=0.0, moustache=0.0, skin=(0.42, 0.24, 0.145), hair_col=(0.012, 0.009, 0.008), bindi=None,
                 glasses=False, eyes=1.0, chin=1.0, seed=1):
        self.__dict__.update(locals())
        # What makes one face differ from the next: lower face, jaw width, brow width, eye slant, and a little
        # unevenness between the two sides
        self.own = np.random.default_rng(seed * 101 + 3).uniform(-1, 1, 6).astype(np.float32)

    def local(self, p):
        """Bends space a little, the same for shape and paint, so features stay under their colour."""
        a, b, c, d, e, f = self.own
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        front = smooth(0.0, 0.06, z)
        low, high = smooth(0.0, -0.07, y), smooth(0.01, 0.06, y)
        x2 = x * (1 - 0.045 * b * low - 0.03 * c * high) + front * 0.0011 * e * np.sin(y * 38 + f)
        y2 = y * (1 - 0.05 * a * low) - front * (np.abs(x) - 0.03) * 0.045 * d + front * x * 0.018 * f
        return np.stack([x2, y2, z], -1).astype(np.float32)

    # The lid edges, as heights over the middle of the eye
    def lids(self, x):
        k = self.eyes * (1.30 if self.female else 1.04)
        return 0.0050 * k - 25 * x ** 2 + x * 0.10, -0.0043 * k + 15 * x ** 2 + x * 0.10

    # Mirror to one side; the face is near enough symmetrical at this scale
    def face(self, p):
        fem = self.female
        jw = self.jaw * (0.80 if fem else 1.0)
        nz = self.nose * (0.86 if fem else 1.0)
        full = self.full
        q = self.local(p)
        # Rounded where the halves meet, or a crease runs down the middle of the nose
        a = np.abs(q[..., 0])
        q[..., 0] = np.where(a < 0.003, a * a / 0.006 + 0.0015, a) / self.wide
        d = ellipsoid(q, (0, 0.036, -0.014), (0.0735, 0.083, 0.094))
        d = smin(d, ellipsoid(q, (0, -0.022, 0.018), ((0.0550 if fem else 0.0585) + full * 0.005, 0.072, 0.062)), 0.035)
        cy = -0.087 if fem else -0.0905
        d = smin(d, chain(q, [(0.052 * jw, -0.03, -0.012), (0.0445 * jw, -0.060, 0.012), (0.014, cy, 0.053)],
                          [0.015, 0.0165, 0.015], 0.015), 0.030)
        d = smin(d, ellipsoid(q, (0, cy, 0.060), (0.019 * jw * self.chin, 0.0145 * self.chin, 0.0165)), 0.022)
        # Cheekbone, and the soft cheek that carries it down to the jaw
        d = smin(d, ellipsoid(q, (0.039, -0.013, 0.050), (0.022 + full * 0.004, 0.022, 0.0205)), 0.028)
        d = smin(d, ellipsoid(q, (0.031, -0.042, 0.044), (0.025 + full * 0.005, 0.031, 0.0215 + full * 0.003)), 0.030)
        # Brow, sockets, eyeballs and lids
        d = smin(d, cone(q, (0.008, 0.0255, 0.0790 if fem else 0.0805), (0.043, 0.0275, 0.0625 if fem else 0.064), 0.0085, 0.0075),
                 0.022 if fem else 0.018)
        ex, ey, ez = EYE
        d = smax(d, -ellipsoid(q, (ex, ey + 0.001, ez + 0.0205), (0.0190, 0.0120, 0.0135)), 0.0125)
        ball = sphere(q, EYE, EYE_R)
        lid = sphere(q, EYE, EYE_R + 0.0016)
        e = q - V(*EYE)
        up, dn = self.lids(e[..., 0])
        upper = smax(lid, up - e[..., 1], 0.0008)
        lower = smax(lid, e[..., 1] - dn, 0.0008)
        d = smin(d, np.minimum(upper, lower), 0.0050)
        # The fold over the upper lid
        fold = np.abs(e[..., 1] - up - 0.0042) + 0.6 * np.maximum(0, np.abs(e[..., 0]) - 0.011)
        d = d + 0.0009 * np.exp(-(fold / 0.0011) ** 2) * smooth(EYE_R + 0.010, EYE_R + 0.002, np.linalg.norm(e, axis=-1))
        d = np.minimum(d, ball)
        # Nose
        nb = 0.0835 if fem else 0.0870
        d = smin(d, chain(q, [(0, 0.019, nb - 0.005), (0, -0.006, nb + 0.0050), (0, -0.0240, nb + 0.0125 * nz)],
                          [0.0060, 0.0062, 0.0086 * nz], 0.008), 0.0125)
        d = smin(d, ellipsoid(q, (0.0104 * nz, -0.0280, nb + 0.0010), (0.0068 * nz, 0.0064, 0.0092)), 0.0065)
        d = smax(d, -ellipsoid(q, (0.0060 * nz, -0.0345, nb + 0.0050), (0.0032, 0.0036, 0.0050)), 0.002)
        # Mouth: the two lips meet in a gentle bow, corners a touch up
        d = smin(d, ellipsoid(q, (0, -0.0535, 0.0670), (0.0285, 0.0195, 0.0185)), 0.016)
        hi, lo = self.lip_fields(q)
        d = smin(d, np.minimum(hi, lo), 0.0040)
        d = smax(d, -chain(q, [(0.0262, -0.0535, 0.0770), (0.013, -0.0556, 0.0885), (0, -0.0560, 0.0925)],
                           [0.0006, 0.0009, 0.0010], 0.001), 0.0024)
        d = smax(d, -cone(q, (0, -0.0385, 0.0915), (0, -0.0460, 0.0925), 0.0016, 0.0022), 0.006)
        # Fold from nose to mouth deepens with age
        d = d + 0.0015 * max(0.0, self.age - 0.15) * np.exp(-(cone(q, (0.018, -0.03, 0.08), (0.031, -0.054, 0.068), 0, 0) / 0.0040) ** 2)
        # Ear
        r = rot_y(0.42) @ rot_x(-0.16)
        c = (0.0755, -0.002, -0.006)
        ear = ellipsoid(q, c, (0.0065, 0.0305, 0.0175), r)
        ear = smax(ear, -ellipsoid(q, (0.0815, 0.001, -0.003), (0.0065, 0.0205, 0.0098), r), 0.004)
        ear = smin(ear, sphere(q, (0.0748, -0.026, -0.0015), 0.0062), 0.006)
        ear = smin(ear, cone(q, (0.0775, -0.013, 0.004), (0.0785, 0.010, -0.0005), 0.0022, 0.0022), 0.003)
        return smin(d, ear, 0.005) * 0.9

    def lip_fields(self, q, r=0.0):
        L = self.lips * (1.12 if self.female else 0.95)
        hi = chain(q, [(0.0245, -0.0538, 0.0745), (0.013, -0.0520, 0.0830), (0.0040, -0.0508, 0.0854), (0, -0.0516, 0.0850)],
                   [0.0010 + r, 0.0032 * L + r, 0.0036 * L + r, 0.0034 * L + r], 0.002)
        lo = chain(q, [(0.0235, -0.0552, 0.0745), (0.012, -0.0596, 0.0822), (0, -0.0610, 0.0848)],
                   [0.0010 + r, 0.0040 * L + r, 0.0047 * L + r], 0.002)
        return hi, lo

    def neck(self, p, base, r=0.056):
        """`base` is the foot of the neck in head space."""
        f = 0.76 if self.female else 0.94
        d = cone(p, (0, -0.045, -0.024), base, 0.0505 * f, r * f)
        for s in (-1, 1):
            d = smin(d, cone(p, (s * 0.05 * f, -0.03, -0.018), (s * 0.012, base[1] - 0.004, base[2] + 0.040), 0.008, 0.0075),
                     0.030)
        if not self.female:
            d = smin(d, sphere(p, (0, -0.108, 0.028), 0.009), 0.02)
        return d

    def earring_sdf(self, p):
        x = np.stack([np.abs(p[..., 0]) / self.wide, p[..., 1], p[..., 2]], -1)
        d = sphere(x, (0.0800, -0.0290, 0.0015), 0.0030)
        d = smin(d, cone(x, (0.0802, -0.0335, 0.0015), (0.0802, -0.0400, 0.0015), 0.0014, 0.0050), 0.001)
        return smax(d, -0.0425 - p[..., 1], 0.001)

    def glasses_sdf(self, p):
        x, y, z = np.abs(p[..., 0]) / self.wide, p[..., 1], p[..., 2]
        u, v = np.abs((x - 0.0335) / 0.0235), np.abs((y - 0.0015) / 0.0180)
        ring = ((u ** 2.6 + v ** 2.6 + 1e-9) ** (1 / 2.6) - 1) * 0.0195
        plane = z - (0.0945 - 3.6 * x ** 2)
        d = np.sqrt(ring ** 2 + plane ** 2) - 0.0014
        q = np.stack([x, y, z], -1)
        d = np.minimum(d, cone(q, (0, 0.0065, 0.0970), (0.0115, 0.0060, 0.0940), 0.0013, 0.0013))
        return np.minimum(d, chain(q, [(0.0565, 0.0065, 0.0830), (0.0745, 0.0085, 0.012), (0.0770, 0.006, -0.008)], [0.0013, 0.0014, 0.0013], 0.001))

    def hairline(self, p):
        """Positive where scalp hair grows."""
        th = np.abs(np.arctan2(p[..., 0], p[..., 2] + 0.01))
        xs = np.array([0, 0.45, 0.8, 1.05, 1.3, 1.5, 1.72, 2.1, 2.6, 3.15])
        if self.female:
            ys = np.array([0.080, 0.076, 0.061, 0.041, 0.018, -0.002, 0.012, -0.045, -0.075, -0.082])
        else:
            rec = 0.010 * self.age
            ys = np.array([0.076 + rec, 0.078 + rec * 2, 0.065 + rec, 0.040, 0.006, -0.020, 0.008, -0.034, -0.062, -0.070])
        h = p[..., 1] - np.interp(th, xs, ys)
        return h + noise(p, 95, 5) * 0.0022 + noise(p, 330, 6) * 0.0014

    def strands(self, p, fine, seed):
        """Noise drawn out along the way the hair is combed: back from the face, down behind the ears."""
        a = np.arctan2(p[..., 0], p[..., 1] + 0.035)
        run = p[..., 2] * 0.10
        if not self.female:
            # Brushed over to one side
            a = a + 2.2 * p[..., 2] * smooth(0.03, 0.09, p[..., 1])
            run = p[..., 2] * 0.35
        r = np.sqrt(p[..., 0] ** 2 + (p[..., 1] + 0.035) ** 2)
        return noise(np.stack([a * 0.1, run, r * 0.12], -1), (fine, fine, fine), seed)

    def hair_sdf(self, p):
        if self.hair == "bald":
            return np.full(p.shape[:-1], 1.0, dtype=np.float32)
        ax = np.abs(p[..., 0])
        cran = ellipsoid(p, (0, 0.036, -0.014), (0.0735 * self.wide, 0.083, 0.094))
        cran = smin(cran, ellipsoid(p, (0, -0.02, -0.032), (0.063, 0.06, 0.062)), 0.03)
        top = smooth(0.02, 0.1, p[..., 1])
        grows = self.hairline(p)
        if self.female:
            thick = 0.0085 + 0.0045 * top
            streak = self.strands(p, 260, 3) * 0.0016 + self.strands(p, 620, 4) * 0.0007
            # Combed back from a centre parting
            part = 0.0062 * np.exp(-(ax / 0.0030) ** 2) * smooth(-0.045, 0.02, p[..., 2])
        else:
            side = smooth(0.055, 0.075, ax)
            thick = 0.0050 + (0.0150 - 0.004 * side) * top + 0.0035 * noise(p, 30, self.seed) * top
            streak = (self.strands(p, 230, 3) * 0.0022 + self.strands(p, 560, 4) * 0.0010) * (0.35 + 0.65 * top)
            part = 0.0
        # Hair leaves the scalp at nothing and gains its depth over a finger's width
        lift = smooth(-0.003, 0.038, grows)
        d = cran - 0.0010 - (thick + streak) * lift + part * lift
        d = smax(d, -grows * 0.8, 0.003)
        if self.hair == "bun":
            tw = noise(np.stack([np.arctan2(p[..., 0], p[..., 1] - 0.01) * 0.02, p[..., 2], p[..., 1] * 0.1], -1), 330, 4) * 0.0016
            d = smin(d, ellipsoid(p, (0, 0.004, -0.126), (0.039, 0.035, 0.029)) - tw, 0.014)
        if self.hair in ("braid", "long"):
            n = 11
            pts = [(0.0, -0.03 - i * 0.034, -0.098 - 0.012 * np.sin(i * 0.3) - (0.0 if i < 2 else 0.012)) for i in range(n)]
            if self.hair == "braid":
                y = p[..., 1]
                bump = 0.0042 * np.abs(np.sin(y * 92 + np.sign(p[..., 0]) * 0.8)) + noise(p, 260, 8) * 0.0008
                d = smin(d, chain(p, pts, [0.027 - i * 0.0013 for i in range(n)], 0.01, ((0, 0, 1), 0.72)) - bump, 0.014)
            else:
                st = noise(np.stack([p[..., 0], p[..., 1] * 0.06, p[..., 2]], -1), 330, 8) * 0.0022
                pts = [(0.0, 0.0 - i * 0.026, -0.082 - (0.016 if i > 3 else i * 0.005)) for i in range(n)]
                d = smin(d, chain(p, pts, [0.06, 0.064, 0.067, 0.068, 0.068, 0.066, 0.063, 0.058, 0.05, 0.04, 0.028], 0.02,
                                  ((0, 0, 1), 0.45)) - st, 0.034)
        return d

    def beard_mask(self, p):
        """0..1 cover of facial hair."""
        ax = np.abs(p[..., 0])
        y, z = p[..., 1], p[..., 2]
        lip = np.exp(-((y + 0.0445) / 0.0052) ** 2) * smooth(0.031, 0.022, ax) * smooth(0.066, 0.078, z)
        lip = lip * (1 - 0.5 * np.exp(-(ax / 0.002) ** 2))
        low = smooth(-0.020, -0.045, y + ax * 0.25 - 0.012) * smooth(-0.022, 0.006, z)
        mouth = smooth(0.0085, 0.0125, np.sqrt((ax * 0.42) ** 2 + (y + 0.0555) ** 2))
        side = smooth(0.047, 0.058, ax) * smooth(0.012, -0.004, y) * smooth(-0.012, 0.004, z) * smooth(0.05, 0.036, z)
        jaw = np.maximum(low * mouth, side)
        return np.clip(lip * self.moustache, 0, 1), np.clip(jaw * self.beard, 0, 1)

    def skin_colour(self, p):
        """Paint for a point on the face, in linear colour."""
        s = np.array(self.skin, dtype=np.float32)
        q = self.local(p)
        q[..., 0] = np.abs(q[..., 0]) / self.wide
        x, y, z = q[..., 0], q[..., 1], q[..., 2]
        c = np.broadcast_to(s, p.shape).copy()
        mott = 1 + 0.07 * noise(p, 55, 2) + 0.05 * noise(p, 190, 3) + 0.05 * noise(p, 620, 4)
        c *= mott[..., None]

        def blend(mask, col, k=1.0):
            nonlocal c
            m = np.clip(mask * k, 0, 1)[..., None]
            c = c * (1 - m) + np.array(col, dtype=np.float32) * m

        warm = s * np.array([1.16, 0.88, 0.82])
        for ctr, r in (((0.042, -0.022, 0.06), 0.022), ((0, -0.025, 0.1), 0.014), ((0.079, -0.004, -0.004), 0.024)):
            blend(np.exp(-(sphere(q, ctr, 0) / r) ** 2), warm, 0.6)
        # A little darker round the eyes; the shade of a shaven lip and jaw on men
        blend(np.exp(-(((x - 0.031) / 0.020) ** 2 + ((y - 0.002) / 0.012) ** 2)) * smooth(0.04, 0.06, z), s * 0.66, 0.42)
        if not self.female:
            blend(smooth(-0.028, -0.05, y + x * 0.2) * smooth(-0.01, 0.02, z), s * np.array([0.80, 0.84, 0.90]), 0.45)
        # Lips
        hi, lo = self.lip_fields(q)
        lip = np.minimum(hi, lo)
        lipc = (s * np.array([0.98, 0.62, 0.62])) if not self.female else (s * 0.42 + np.array([0.165, 0.012, 0.028]))
        blend(smooth(0.0008, -0.0006, lip), lipc, 0.88)
        seam = -0.0560 + 0.0024 * np.clip(x / 0.0255, 0, 1) ** 2
        blend(np.exp(-((y - seam) / 0.0009) ** 2) * smooth(0.0265, 0.021, x) * smooth(0.068, 0.075, z), s * 0.16, 0.85)
        # Eyes
        e = q - np.array(EYE, dtype=np.float32)
        rad = np.linalg.norm(e, axis=-1)
        on = smooth(EYE_R + 0.0008, EYE_R + 0.0003, rad)
        look = np.sqrt(e[..., 0] ** 2 + (e[..., 1] + 0.0003) ** 2)
        blend(on, (0.56, 0.51, 0.47))
        # The lid shades the top of the eye, and the corners are pinker
        blend(on * smooth(0.0005, 0.0050, e[..., 1]), (0.20, 0.16, 0.14), 0.75)
        blend(on * smooth(0.0085, 0.0125, np.abs(e[..., 0])), (0.34, 0.17, 0.14), 0.7)
        blend(on * smooth(0.0066, 0.0060, look), (0.012, 0.006, 0.004))
        blend(on * smooth(0.0056, 0.0044, look), (0.060, 0.025, 0.011))
        blend(on * smooth(0.0028, 0.0023, look), (0.002, 0.002, 0.002))
        blend(on * smooth(0.0011, 0.0006, np.sqrt((x * np.sign(p[..., 0]) - np.sign(p[..., 0]) * EYE[0] - 0.0018) ** 2 + (e[..., 1] - 0.0022) ** 2)),
              (0.9, 0.9, 0.9))
        # Lash line along the lid edges
        up, dn = self.lids(e[..., 0])
        near = smooth(EYE_R + 0.004, EYE_R + 0.0012, rad)
        lash = np.exp(-((e[..., 1] - up - 0.0003) / (0.0013 if self.female else 0.0009)) ** 2) * smooth(0.0150, 0.0125, np.abs(e[..., 0]))
        blend(lash * near, (0.004, 0.003, 0.003), 0.95)
        low = np.exp(-((e[..., 1] - dn + 0.0002) / 0.0007) ** 2) * smooth(0.0145, 0.011, np.abs(e[..., 0]))
        blend(low * near, s * 0.2, 0.6 if self.female else 0.35)
        crease = np.exp(-((e[..., 1] - up - 0.0042) / 0.0008) ** 2) * smooth(0.0145, 0.010, np.abs(e[..., 0]))
        blend(crease * smooth(EYE_R + 0.009, EYE_R + 0.002, rad), s * 0.5, 0.6)
        # Eyebrows, drawn as short hairs: level at the nose, highest two thirds out
        t = np.clip((x - 0.011) / 0.038, 0, 1)
        hy = 0.0268 + (0.0052 if self.female else 0.0040) * np.sin(np.clip(t * 1.12, 0, 1) * np.pi * 0.86)
        th = (0.0024 if self.female else 0.0036) * (0.75 + 0.5 * t - 1.0 * t ** 2.2)
        hairs = 0.72 + 0.5 * noise(np.stack([x - y * 0.8, y * 0.3, z * 0.2], -1), 900, 6)
        brow = np.exp(-((y - hy) / np.maximum(th, 0.0006)) ** 2) * smooth(0.0095, 0.0145, x) * smooth(0.0505, 0.045, x) * smooth(0.03, 0.05, z)
        blend(brow * (hairs + 0.2), self.brow_colour(), 1.1)
        # Facial hair
        st = 0.6 + 0.6 * noise(np.stack([p[..., 0], p[..., 1] * 0.35, p[..., 2]], -1), 800, 7)
        lipm, jawm = self.beard_mask(p)
        blend(lipm * np.clip(st + 0.35, 0, 1), self.brow_colour(), 1.25)
        blend(jawm * np.clip(st, 0, 1), self.brow_colour())
        # Shadow of hair at the hairline
        if self.hair != "bald":
            edge = self.hairline(p) + 0.0045 * self.strands(p, 700, 13)
            blend(smooth(-0.0045, 0.0035, edge), self.brow_colour(), 0.92)
        if self.bindi is not None:
            blend(smooth(0.0036, 0.0030, np.sqrt(p[..., 0] ** 2 + (y - 0.0335) ** 2)) * smooth(0.06, 0.07, z), self.bindi)
        return np.clip(c, 0, 1)

    def grey(self):
        return float(np.clip(self.age - 0.55, 0, 1)) * 1.6

    def brow_colour(self):
        g = min(0.6, self.grey())
        return tuple(np.array(self.hair_col) * (1 - g) + np.array([0.16, 0.155, 0.15]) * g)

    def hair_colour(self, p):
        c = np.array(self.hair_col, dtype=np.float32)
        n = self.strands(p, 330, 9) * 0.6 + self.strands(p, 900, 10) * 0.6
        grey = self.grey()
        w = np.clip(self.strands(p, 760, 11) * 0.6 + grey, 0, 1) * min(1.0, grey * 1.3)
        out = c * np.clip(1.5 + 1.5 * n, 0.45, 4)[..., None]
        return np.clip(out * (1 - w[..., None]) + np.array([0.30, 0.29, 0.28]) * w[..., None], 0, 1)
