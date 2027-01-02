# SPDX-License-Identifier: GPL-3.0-or-later
"""Bodies, hands, clothes and poses. Every part is a distance field plus a paint function."""
import numpy as np
from head import Head, smooth
from sculpt import Loft, V, box, chain, cone, ellipsoid, ik, noise, rot_x, rot_y, rot_z, smax, smin, sphere

MALE = [(0.78, .125, .088, 0, -.004), (0.90, .166, .114, 0, -.008), (1.00, .154, .106, 0, 0), (1.08, .146, .102, 0, .004),
        (1.20, .160, .110, 0, .004), (1.30, .174, .114, 0, -.002), (1.37, .166, .098, 0, -.012), (1.42, .115, .072, 0, -.02),
        (1.46, .058, .054, 0, -.024)]
FEMALE = [(0.78, .135, .092, 0, -.006), (0.90, .172, .118, 0, -.012), (1.00, .150, .104, 0, -.002), (1.09, .124, .088, 0, .004),
          (1.17, .134, .098, 0, .008), (1.255, .150, .120, 0, .014), (1.33, .150, .100, 0, .002), (1.385, .128, .076, 0, -.012),
          (1.43, .082, .056, 0, -.02), (1.46, .050, .046, 0, -.022)]


def lin(h):
    c = np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255]) / 255.0
    return tuple(np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4))


class Figure:
    def __init__(self, name, head, female=False, sway=0.0, lean=0.0, belly=0.0, scale=None, look=(0, 0), feet=None,
                 arms=("hang", "hang"), wear=(), seed=1, rest=False, sit=False):
        self.name, self.head, self.female, self.sway, self.seed = name, head, female, sway, seed
        self.scale = scale or (0.93 if female else 1.0)
        self.wear, self.rest, self.sit, self.look = wear, rest, sit, look
        # A seated figure keeps its trunk where it is; the floor comes up under its feet
        self.floor = 0.405 if sit else 0.0
        rows = np.array(FEMALE if female else MALE, dtype=float)
        t = (rows[:, 0] - 0.9) / 0.5
        rows[:, 3] += sway * (1 - np.clip(t, 0, 1.1) * 1.25)
        rows[:, 4] += lean * np.clip(t, 0, 1.2)
        rows[:, 2] += belly * np.exp(-((rows[:, 0] - 1.08) / 0.09) ** 2)
        rows[:, 4] += belly * 0.7 * np.exp(-((rows[:, 0] - 1.08) / 0.09) ** 2)
        self.loft = Loft(rows)
        top = sway * -0.25
        self.neck = np.array([top, 1.42, -0.024 + lean])
        self.head_at = self.neck + np.array([0, 0.156, 0.036])
        self.head_rot = rot_y(np.radians(look[0])) @ rot_x(np.radians(look[1]))
        w = 0.137 if female else 0.163
        self.arm_r = 0.84 if female else 1.0
        self.limbs = {}
        # Where each sleeve ends and which way the arm runs there, noted by the garment that has them
        self.cuffs = {}
        for i, s in ((0, 1), (1, -1)):
            sh = np.array([top + s * w, 1.362 - (0.004 if female else 0) + s * sway * 0.12, -0.016 + lean])
            wrist, pole, palm, curl = self.arm_pose(arms[i], s, sh)
            elbow, wrist = ik(sh, wrist, 0.272, 0.245, pole)
            self.limbs["arm", s] = (sh, np.array(elbow), np.array(wrist), np.array(palm, dtype=float), curl)
            hip = np.array([sway + s * 0.09, 0.895, -0.004])
            f = (feet or {}).get(s, (0.095, 0.0, 12))
            ank = np.array([s * f[0], 0.082 + self.floor, f[1] - 0.03 + (0.43 if sit else 0)])
            yaw = np.radians(s * f[2])
            knee, _ = ik(hip, ank, 0.415, 0.412, (s * 0.10, 1, 0.6) if sit else (s * 0.16, 0, 1))
            self.limbs["leg", s] = (hip, np.array(knee), ank, yaw)

    def arm_pose(self, kind, s, sh):
        out = {
            "hang": ((sh[0] + s * 0.065, 0.872, 0.02), (s * 0.25, 0, -1), (-s, 0, -0.25), 0.55),
            "rest": ((sh[0] + s * 0.10, 0.875, 0.0), (s * 0.3, 0, -1), (-s, 0, -0.1), 0.45),
            "phone": ((s * 0.095, 1.155, 0.255), (s * 0.55, -1, -0.2), (-s * 0.25, 0.75, -0.65), 0.95),
            "pocket": ((s * 0.198, 0.925, 0.055), (s * 0.6, 0, -1), (-s, 0, 0), 0.4),
            "behind": ((s * 0.035, 0.955, -0.175), (s * 1, 0.1, -0.35), (0, 0, -1), 0.7),
            # The right hand lies over the back of the left one
            "clasp": ((s * 0.052, 0.965 if s > 0 else 0.972, 0.180 if s > 0 else 0.222), (s * 1, -0.2, -0.3), (-s * 0.35, 0, -1), 0.7),
            "strap": ((s * 0.115, 1.215, 0.165), (s * 0.9, -1, -0.2), (-s * 0.2, 0.1, -1), 1.35),
            "over": ((-s * 0.045, 1.185, 0.172), (s * 1, -0.75, 0.2), (0, 0, -1), 0.35),
            "under": ((-s * 0.035, 1.128, 0.150), (s * 1, -0.75, 0.1), (0, 0, -1), 0.45),
            "lap": ((s * 0.10, 1.01, 0.235), (s * 0.9, -0.5, -0.4), (0, -1, -0.2), 0.5),
            "carry": ((sh[0] + s * 0.05, 0.86, 0.03), (s * 0.2, 0, -1), (-s, 0, 0), 1.55),
        }
        return out[kind]

    # --- Bare body -----------------------------------------------------------------------------------
    def arm(self, p, s):
        sh, el, wr, _, _ = self.limbs["arm", s]
        r = self.arm_r
        d = chain(p, [sh, sh * 0.45 + el * 0.55, el], [.049 * r, .043 * r, .036 * r], 0.02)
        m = el * 0.68 + wr * 0.32
        return smin(d, chain(p, [el, m, wr], [.036 * r, .0385 * r, .0245 * r], 0.02), 0.012)

    def hand(self, p, s):
        _, el, wr, n, curl = self.limbs["arm", s]
        r = 0.90 if self.female else 1.0
        d = wr - el
        d /= np.linalg.norm(d)
        n = n - (n @ d) * d
        n /= np.linalg.norm(n)
        side = np.cross(n, d) * s  # towards the thumb: forwards on a hanging arm
        R = np.stack([side, d, n], axis=1).astype(np.float32)
        palm = box(p, wr + d * 0.052 * r, (0.036 * r, 0.044 * r, 0.0125 * r), 0.012, R)
        out = smin(palm, cone(p, wr - d * 0.01, wr + d * 0.025, .0235 * r, .024 * r, (n, 0.75)), 0.018)
        for i, L in enumerate((0.070, 0.078, 0.072, 0.056)):
            b = wr + d * (0.088 - 0.004 * abs(i - 1)) * r + side * (0.0275 - i * 0.0182) * r
            a1 = curl * (0.55 + 0.1 * i)
            a2 = a1 + curl * 0.85
            d1 = d * np.cos(a1) + n * np.sin(a1)
            d2 = d * np.cos(a2) + n * np.sin(a2)
            m = b + d1 * L * 0.55 * r
            f = chain(p, [b - d * 0.012, m, m + d2 * L * 0.5 * r], [.0093 * r, .0083 * r, .0066 * r], 0.004)
            out = smin(out, f, 0.0045)
        t0 = wr + d * 0.022 * r + side * 0.024 * r
        t1 = t0 + (d * 0.55 + side * 0.62 + n * 0.45 * min(curl, 1)) * 0.045 * r
        t2 = t1 + (d * 0.85 + side * 0.12 + n * 0.55 * min(curl, 1)) * 0.034 * r
        return smin(out, chain(p, [t0, t1, t2], [.0135 * r, .0105 * r, .0078 * r], 0.006), 0.012)

    def leg(self, p, s, grow=(0, 0, 0)):
        hip, kn, an, _ = self.limbs["leg", s]
        d = chain(p, [hip, hip * 0.55 + kn * 0.45, kn], [.078 + grow[0], .069 + grow[0], .051 + grow[1]], 0.03)
        m = kn * 0.7 + an * 0.3 + np.array([0, 0, -0.012])
        return smin(d, chain(p, [kn, m, an], [.049 + grow[1], .053 + grow[1], .035 + grow[2]], 0.03), 0.03)

    def foot_frame(self, p, s):
        _, _, an, yaw = self.limbs["leg", s]
        q = p - V(an[0], self.floor, an[2])
        return q @ rot_y(yaw)

    def foot(self, p, s):
        q = self.foot_frame(p, s)
        d = cone(q, (0, 0.075, -0.002), (0, 0.10, 0.0), .035, .036)
        d = smin(d, ellipsoid(q, (0, 0.034, -0.028), (.031, .034, .036)), 0.02)
        d = smin(d, cone(q, (0, 0.052, 0.02), (0.004 * s, 0.026, 0.105), .033, .024, ((0, 1, 0), 0.8)), 0.025)
        for i in range(5):
            x = s * (-0.028 + i * 0.0135)
            d = smin(d, cone(q, (x, 0.024, 0.115 - i * 0.004), (x * 1.03, 0.016, 0.158 - i * 0.0085 - (0 if i else 0.002)),
                             .0105 if i else .0135, .0078 if i else .0115), 0.006)
        return smax(d, 0.008 - q[..., 1], 0.004)

    def torso(self, p, grow=0.0, lo=None, hi=None, cap=0.015):
        return self.loft(p, grow, lo, hi, cap)

    def shoulders(self, p, grow=0.0):
        d = None
        for s in (1, -1):
            sh = self.limbs["arm", s][0]
            a = self.neck + np.array([s * 0.036, -0.004, 0.0])
            r = 0.78 if self.female else 1.0
            e = cone(p, a, sh + np.array([0, 0.002, 0]), .034 * r + grow, .044 * r + grow)
            d = e if d is None else np.minimum(d, e)
        return d

    # --- Folds --------------------------------------------------------------------------------------
    def drape(self, p, amp, f=(17, 26, 17), seed=0):
        """Soft cloth: ridged noise, warped so that creases wander."""
        if self.smooth_cloth:
            return 0.0
        w = p + 0.030 * np.stack([noise(p, 9, seed + 1), noise(p, 9, seed + 2), noise(p, 9, seed + 3)], -1)
        a = 1 - np.abs(noise(w, f, seed + 4)) * 2
        b = noise(w, tuple(2.1 * v for v in f), seed + 5)
        return amp * (0.80 * a + 0.20 * b)

    def head_space(self, p):
        return ((p - V(*self.head_at)) @ self.head_rot.astype(np.float32)) / (0.955 if self.female else 1.0) * self.head_scale

    head_scale = 1.0
    smooth_cloth = False

    # --- Wardrobe -----------------------------------------------------------------------------------
    def shirt(self, p, sleeve="short", tucked=False, fit=0.017, hem=0.83, collar=True, seed=11):
        y = p[..., 1]
        lo = 0.985 if tucked else hem
        blouse = 0.013 * np.exp(-((y - 1.035) / 0.035) ** 2) if tucked else 0.017 * smooth(1.06, 0.93, y)
        d = self.torso(p, fit + blouse, lo=lo, hi=1.452, cap=0.006)
        d = smin(d, self.shoulders(p, fit * 0.55), 0.035)
        d = smax(d, lo - y, 0.006)
        amp = 0.0042 + 0.0035 * smooth(1.25, 1.0, y)
        d = d + self.drape(p, amp, (15, 24, 15), seed)
        for s in (1, -1):
            sh, el, wr, _, _ = self.limbs["arm", s]
            r = self.arm_r
            if sleeve == "short":
                end = sh * 0.22 + el * 0.78
                a = chain(p, [sh, sh * 0.6 + end * 0.4, end], [.049 * r + .007, .052 * r + .007, .052 * r + .009], 0.02)
                ax = (end - sh) / np.linalg.norm(end - sh)
                a = smax(a, (p - V(*end)) @ V(*ax), 0.004)
                a = a + self.drape(p, 0.0032, (24, 24, 24), seed + 20)
            else:
                end = wr if sleeve == "long" else el * 0.45 + wr * 0.55
                a = chain(p, [sh, sh * 0.5 + el * 0.5, el, el * 0.5 + end * 0.5, end],
                          [.049 * r + .006, .048 * r + .006, .044 * r + .008, .040 * r + .007, .031 * r + .006], 0.02)
                ax = (end - el) / np.linalg.norm(end - el)
                a = smax(a, (p - V(*end)) @ V(*ax), 0.003)
                near = np.exp(-(np.linalg.norm(p - V(*el), axis=-1) / 0.085) ** 2)
                a = a + self.drape(p, 0.0030 + 0.0040 * near, (26, 26, 26), seed + 20)
            self.cuffs[s] = (end, ax)
            # However deep the crease, the cloth stays outside the arm
            a = np.minimum(a, smax(self.arm(p, s) - 0.0048, (p - V(*end)) @ V(*ax), 0.003) if sleeve != "short" else a)
            pit = np.exp(-(np.linalg.norm(p - V(*(sh + np.array([-s * 0.03, -0.085, 0.02]))), axis=-1) / 0.10) ** 2)
            # A few creases run from the armpit towards the chest
            run = (p[..., 0] - sh[0]) * s * 0.55 + (y - sh[1])
            d = smin(d, a, 0.030) + 0.0022 * pit * np.sin(run * 120 + 1.6 * noise(p, 14, seed + 9))
        # Open neck, with a band round the edge that stands clear of the skin
        if collar:
            cut = cone(p, self.neck + np.array([0, -0.004, 0.030]), self.neck + np.array([0, 0.09, 0.034]),
                       .047 if not self.female else .044, .058)
            d = smax(d, -cut, 0.006)
            d = self.collar(p, d)
        else:
            f = self.female
            cut = cone(p, self.neck + np.array([0, 0.002 if f else 0.006, 0.026 if f else 0.018]),
                       self.neck + np.array([0, 0.10, 0.03]), .062 if f else .058, .068)
            d = smax(d - 0.0030 * smooth(0.018, 0.013, cut), -cut, 0.0070)
        if collar:
            z = p[..., 2]
            pl = np.abs(p[..., 0] - self.at_x(y))
            d = d - 0.0018 * smooth(0.017, 0.0145, pl) * smooth(0.02, 0.05, z)
        return d

    def collar(self, p, d):
        """A shirt collar: the stand round the neck, and two leaves folded over it to a point."""
        c = self.neck + np.array([0, 0.030, 0.004])
        q = p - V(*c)
        rr = np.sqrt(q[..., 0] ** 2 + q[..., 2] ** 2)
        R = 0.0500 if self.female else 0.0580
        th = np.abs(np.arctan2(q[..., 0], q[..., 2]))
        t = q[..., 1] + q[..., 2] * 0.36
        down = np.maximum(0.017 - t, 0)
        gap = (0.12 + 5.5 * down - th) * 0.05
        point = np.exp(-(np.abs(th - 0.50) / 0.24) ** 1.3)
        stand = np.maximum(np.maximum(np.abs(rr - R) - 0.0030, np.abs(t) - 0.018), gap)
        shell = np.maximum(np.abs(rr - R - 0.0055 - 0.42 * down) * 0.9 - 0.0026, np.maximum(t - 0.019, -0.022 - t))
        # Below the fold the leaf lies on the cloth
        reach = np.sqrt((rr - R) ** 2 + (t - 0.017) ** 2) - (0.038 + 0.044 * point)
        lying = np.maximum(smax(d - 0.0066, reach, 0.003), np.maximum(t - 0.010, R - 0.004 - rr))
        leaf = np.maximum(np.minimum(shell, lying), gap)
        return smin(d, np.minimum(stand, leaf), 0.0025)

    def at_x(self, y):
        return self.loft.at(y)[2]

    def trousers(self, p, slim=0.0, seed=31, top=1.0, hem=0.038):
        y = p[..., 1]
        d = None
        for s in (1, -1):
            hip, kn, an, _ = self.limbs["leg", s]
            g = self.leg(p, s, (.012 - slim * .006, .017 - slim * .010, .024 - slim * .019))
            knee = np.exp(-((y - kn[1]) / 0.085) ** 2)
            low = smooth(0.26, 0.09, y - self.floor)
            crot = np.exp(-(np.linalg.norm(p - V(s * 0.04 + self.sway, 0.83, 0.06), axis=-1) / 0.11) ** 2)
            f = self.drape(p, 0.0022 + 0.0040 * knee + 0.0062 * low + 0.0035 * crot, (13, 34, 13), seed + s)
            if slim < 0.5 and not self.sit:
                ax = p[..., 0] - np.interp(y, [an[1], kn[1], hip[1]], [an[0], kn[0], hip[0]])
                f = f - 0.0032 * np.exp(-(ax / 0.006) ** 2) * smooth(-0.01, 0.03, p[..., 2]) * smooth(0.12, 0.3, y)
            # However thin the cloth and deep the crease, it stays outside the leg
            g = np.minimum(g + f, self.leg(p, s, (.0055, .0055, .0055)))
            if slim > 0.85:
                # Tight at the ankle: it has to clear the heel as well
                g = np.minimum(g, smax(self.foot(p, s) - 0.0045, hem + self.floor - y, 0.003))
            d = g if d is None else smin(d, g, 0.012)
        d = smin(d, self.torso(p, 0.010, lo=0.79, hi=top, cap=0.006), 0.03)
        d = smax(d, y - top, 0.004) if not self.sit else smax(d, y - top - 2 * smooth(0.1, 0.16, p[..., 2]), 0.004)
        fly = np.exp(-(np.abs(p[..., 0] - self.sway - 0.004) / 0.0025) ** 2) * smooth(0.83, 0.86, y) * smooth(0.05, 0.08, p[..., 2])
        return smax(d + 0.002 * fly, hem + self.floor - y, 0.004)

    def belt(self, p):
        d = np.maximum(self.torso(p, 0.0165, lo=0.5, hi=1.4), np.abs(p[..., 1] - 0.985) - 0.0175) - 0.001
        return np.minimum(d, box(p, (self.sway, 0.985, self.loft.at(np.float32(0.985))[1] + 0.017), (0.021, 0.017, 0.004), 0.003))

    def shoe(self, p, s):
        q = self.foot_frame(p, s)
        up = smin(ellipsoid(q, (0, 0.048, -0.028), (.040, .043, .046)),
                  cone(q, (0, 0.050, 0.015), (0.003 * s, 0.036, 0.112), .041, .035, ((0, 1, 0), 0.82)), 0.03)
        up = smin(up, ellipsoid(q, (0.003 * s, 0.031, 0.132), (.040, .026, .042)), 0.02)
        lace = 0.0018 * np.sin(q[..., 2] * 420) * smooth(0.02, 0.035, q[..., 2]) * smooth(0.10, 0.085, q[..., 2]) * smooth(0.018, 0.010, np.abs(q[..., 0]))
        up = smax(up - lace, -cone(q, (0, 0.115, -0.006), (0, 0.16, -0.006), .036, .045), 0.006)
        w = np.interp(q[..., 2], [-0.075, -0.04, 0.03, 0.10, 0.16, 0.18], [0.024, 0.037, 0.036, 0.045, 0.034, 0.012])
        sole = np.maximum(np.maximum(np.abs(q[..., 0] - 0.003 * s) - w, np.abs(q[..., 2] - 0.050) - 0.126), np.abs(q[..., 1] - 0.013) - 0.012)
        return np.minimum(smax(up, 0.015 - q[..., 1], 0.003), sole - 0.0015)

    def sandal(self, p, s):
        q = self.foot_frame(p, s)
        w = np.interp(q[..., 2], [-0.07, -0.04, 0.03, 0.10, 0.155, 0.175], [0.020, 0.034, 0.034, 0.044, 0.034, 0.010])
        sole = np.maximum(np.maximum(np.abs(q[..., 0]) - w, np.abs(q[..., 2] - 0.050) - 0.122), np.abs(q[..., 1] - 0.0065) - 0.006) - 0.001
        strap = np.maximum(np.abs(self.foot(p, s) - 0.0015) - 0.002, np.abs(q[..., 2] - 0.066 - np.abs(q[..., 0]) * 0.5) - 0.013)
        return np.minimum(sole, strap)

    def skirt_loft(self, kind):
        sw = self.sway
        z = 0.012
        if kind == "mundu":
            return Loft([(0.05, .185, .150, 0, z), (0.35, .182, .148, sw * .3, z), (0.65, .182, .142, sw * .7, .004), (0.90, .180, .130, sw, -.004),
                         (1.03, .160, .116, sw, 0)], 2.2)
        if kind == "saree":
            return Loft([(0.02, .205, .180, 0, .012), (0.25, .178, .152, sw * .25, .008), (0.55, .176, .142, sw * .6, 0), (0.80, .188, .136, sw, -.010),
                         (0.92, .186, .132, sw, -.012), (1.02, .160, .114, sw, -.002)], 2.2)
        return Loft([(0.42, .236, .170, 0, .006), (0.62, .222, .160, sw * .6, .002), (0.80, .206, .148, sw, -.006), (0.92, .194, .140, sw, -.010),
                     (1.00, .174, .128, sw, 0), (1.09, .144, .110, sw * .7, .004)], 2.25)

    def saree(self, p, seed=51):
        y = p[..., 1]
        L = self.skirt_loft("saree")
        th = L.angle(p)
        front = np.exp(-((th - 0.10) / 0.42) ** 2)
        grow = smooth(0.98, 0.1, y)
        pl = 0.0085 * front * (0.35 + grow) * np.sin(th * 44 + 0.7 * noise(p, 5, seed))
        sweep = 0.006 * np.sin((y * 34 + th * 3.2) + noise(p, 6, seed + 1) * 2.0) * (1 - front) * smooth(0.12, 0.4, y)
        d = L(p, lo=0.022, hi=1.02, cap=0.005) + pl * 0.8 + sweep * 0.7 + self.drape(p, 0.003, (14, 9, 14), seed)
        # Pallu: across the chest and over the left shoulder
        body = smin(self.torso(p, 0.018, lo=0.9, hi=1.45), self.shoulders(p, 0.012), 0.03)
        x = p[..., 0] - self.at_x(y)
        across = (x * 0.62 - (y - 1.19) * 0.785)
        pleats = 0.0042 * np.sin(across * 240 + noise(p, 7, seed + 3) * 1.2)
        band = np.maximum(np.maximum(body + pleats - 0.0042, -0.022 - body), np.abs(across + 0.012 + 0.05 * smooth(1.15, 1.0, y)) - (0.098 + 0.05 * smooth(1.2, 1.0, y)))
        band = np.maximum(band, -0.05 - x - (y - 1.0) * 0.1 - 0.12)
        band = np.where(p[..., 2] > -0.03, band, np.maximum(band, 1.28 - y))
        d = smin(d, band, 0.006)
        # The free end hangs down the back from the shoulder
        bz = self.loft.at(y)
        bx = np.interp(y, [0.42, 1.40], [0.045, 0.082])
        bw = np.interp(y, [0.42, 0.9, 1.40], [0.150, 0.115, 0.062])
        zz = -(np.interp(y, [0.42, 0.85, 1.0, 1.2, 1.36, 1.42], [.186, .160, .142, .132, .118, .070])) + bz[3] * 0.2
        fold = 0.0095 * np.sin((p[..., 0] - bx) / bw * 11 + noise(p, 4, seed + 5) * 1.4)
        tail = np.maximum(np.maximum(np.abs(p[..., 2] - zz + fold) * 0.8 - 0.0036, np.abs(p[..., 0] - bx) - bw), np.maximum(0.42 - y, y - 1.42))
        return smin(d, tail, 0.012)

    def saree_edge(self, p):
        """Distance to the woven border, for paint."""
        y = p[..., 1]
        x = p[..., 0] - self.at_x(y)
        across = np.abs((x * 0.62 - (y - 1.19) * 0.785) + 0.012 + 0.05 * smooth(1.15, 1.0, y)) - (0.098 + 0.05 * smooth(1.2, 1.0, y))
        body = smooth(0.96, 1.04, y)
        hem = np.abs(y - 0.055) - 0.032
        bx = np.interp(y, [0.42, 1.40], [0.045, 0.082])
        bw = np.interp(y, [0.42, 0.9, 1.40], [0.150, 0.115, 0.062])
        back = smooth(-0.10, -0.12, p[..., 2]) * smooth(0.415, 0.42, y)
        be = np.minimum(np.abs(np.abs(p[..., 0] - bx) - bw + 0.012) - 0.013, np.where(p[..., 2] < -0.1, np.abs(y - 0.50) - 0.07, 1))
        e = np.where(body > 0.5, np.abs(across + 0.012) - 0.013, 1.0)
        e = np.minimum(e, np.where(back > 0.5, be, 1.0))
        return np.minimum(e, hem)

    def mundu(self, p, seed=61):
        y = p[..., 1]
        L = self.skirt_loft("mundu")
        th = L.angle(p)
        d = L(p, lo=0.05, hi=1.03, cap=0.005)
        hang = 0.0062 * noise(np.stack([th * 0.8, y * 0.25, th * 0], -1), (7, 7, 1), seed) * smooth(1.0, 0.6, y)
        pull = 0.0042 * np.sin(y * 30 - th * 4 + noise(p, 5, seed) * 2.4) * smooth(0.4, 0.95, y)
        lap = 0.0075 * smooth(-0.012, 0.0, th - 0.42) * smooth(1.3, 0.8, th)
        return d + hang + pull * 0.8 - lap + self.drape(p, 0.0035, (12, 7, 12), seed)

    def rolled(self, p, s):
        """Goes over a short sleeve and hides its hem: rolled up to just below the elbow, with a thicker band where the cloth is folded over."""
        sh, el, wr, _, _ = self.limbs["arm", s]
        a = (wr - el) / np.linalg.norm(wr - el); end = el + a * 0.062; r = self.arm_r
        d = chain(p, [sh * 0.55 + el * 0.45, el, end], [.054 * r + .0098, .050 * r + .0098, .042 * r + .0095], 0.02) + self.drape(p, 0.0030, (26, 26, 26), 31)
        band = chain(p, [end - a * 0.034, end], [.044 * r + .0125, .042 * r + .0125], 0.004)
        band = smax(band, -((p - V(*(end - a * 0.034))) @ V(*a)), 0.003)
        return smax(smin(d, band, 0.003), (p - V(*end)) @ V(*a), 0.003)

    def kurta(self, p, sleeve="elbow", seed=71):
        y = p[..., 1]
        L = self.skirt_loft("kurta")
        th = L.angle(p)
        flare = smooth(1.0, 0.55, y)
        d = L(p, lo=0.44, hi=1.09, cap=0.004)
        d = d + flare * 0.010 * noise(np.stack([th, y * 0.12, th * 0], -1), (3.4, 6, 1), seed)
        slit = np.maximum(0.013 * smooth(0.86, 0.5, y) - np.abs(p[..., 2] - 0.004), -1) - 0.0
        # The skirt rests on the thighs and knees rather than cutting through them
        for s in (1, -1):
            d = smin(d, np.maximum(self.leg(p, s, (.027, .027, .027)), np.maximum(0.44 - y, y - 0.93)), 0.03)
        d = np.maximum(d, 0.44 - y)
        d = np.where((np.abs(p[..., 0] - self.sway * 0.6) > 0.12) & (y < 0.86), np.maximum(d, slit), d)
        top = self.shirt(p, "short" if sleeve == "short" else "elbow", False, 0.013, 0.95, False, seed + 7)
        return smin(d, top, 0.022) + self.drape(p, 0.0022, (14, 10, 14), seed)

    def dupatta(self, p, seed=81):
        """Worn as a V across the front, both ends down the back."""
        y, z = p[..., 1], p[..., 2]
        body = smin(self.torso(p, 0.0245, lo=0.8, hi=1.45), self.shoulders(p, 0.022), 0.03)
        x = np.abs(p[..., 0] - self.at_x(y))
        line = y - (1.190 + 1.70 * x + 1.6 * x * x)
        wander = noise(p, 7, seed) * 1.3
        # Gathered at the shoulder, looser and wider over the chest. Solid down to the cloth under it
        wide = 0.076 + 0.012 * smooth(0.11, 0.03, x)
        front = smax(np.maximum(body + 0.0040 * np.sin(line * 82 + wander) - 0.0040, -0.022 - body), np.abs(line + 0.004) - wide, 0.005)
        front = np.where(z > -0.03, front, 1.0)
        # Both ends lie on the back and, when standing, on the skirt below it
        lie = body
        if not self.sit:
            lie = smin(body, self.skirt_loft("kurta")(p, 0.016, lo=0.44, hi=1.09), 0.05)
        foot = 0.94 if self.sit else 0.56
        over = smax(np.maximum(lie + 0.0040 * np.sin((x - 0.112) * 165 + wander) - 0.0055, -0.022 - lie), np.abs(x - 0.108) - 0.044, 0.005)
        over = np.where(z < 0.0, smax(over, foot - y, 0.004), 1.0)
        return smin(front, over, 0.010)

    def backpack(self, p):
        y = p[..., 1]
        c = V(self.neck[0], 1.185, self.neck[2] - 0.185)
        d = box(p, c, (0.135, 0.205, 0.075), 0.055) + self.drape(p, 0.003, (12, 12, 12), 91)
        d = smin(d, box(p, c + V(0, -0.075, -0.072), (0.105, 0.095, 0.030), 0.026), 0.006)
        d = d + 0.0025 * np.exp(-((y - 1.285) / 0.003) ** 2)
        body = smin(self.torso(p, 0.024, lo=0.9, hi=1.45), self.shoulders(p, 0.020), 0.03)
        x = np.abs(p[..., 0] - self.at_x(y))
        strap = np.maximum(np.abs(body) - 0.0065, np.abs(x - 0.098) - 0.024)
        strap = np.where((p[..., 2] > -0.11) & (y > 1.08), strap, 1.0)
        return smin(d, strap, 0.006)

    def suitcase_shell(self, p, side=1):
        centre = self.sway + side * 0.285
        return box(p, V(centre, 0.295, 0.015), (0.135, 0.225, 0.09), 0.028)

    def suitcase_hardware(self, p, side=1):
        centre = self.sway + side * 0.285
        rails = chain(
            p,
            [V(centre - side * 0.043, 0.505, 0.015), V(centre - side * 0.043, 0.85, 0.015),
             V(centre + side * 0.043, 0.85, 0.015), V(centre + side * 0.043, 0.505, 0.015)],
            [0.008, 0.008, 0.008, 0.008],
            0.002,
        )
        grip = box(p, V(centre, 0.86, 0.015), (0.065, 0.021, 0.027), 0.011)
        wheels = np.minimum(
            sphere(p, V(centre - side * 0.108, 0.035, 0.11), 0.035),
            sphere(p, V(centre + side * 0.108, 0.035, 0.11), 0.035),
        )
        side_handle = box(p, V(centre + side * 0.137, 0.29, 0.015), (0.012, 0.055, 0.028), 0.01)
        return np.minimum.reduce([rails, grip, wheels, side_handle])

    def sling(self, p, side=1, colour=None):
        """Bag at the hip with its strap over the opposite shoulder."""
        y = p[..., 1]
        x = (p[..., 0] - self.at_x(y)) * side
        c = V(self.sway + side * 0.215, 0.90, -0.03)
        d = box(p, c, (0.045, 0.115, 0.145), 0.03) + self.drape(p, 0.002, (14, 14, 14), 95)
        d = np.minimum(d, box(p, c + V(side * 0.012, 0.045, 0), (0.046, 0.072, 0.147), 0.03))
        body = smin(self.torso(p, 0.026, lo=0.8, hi=1.45), self.shoulders(p, 0.022), 0.03)
        body = body - 0.012 * smooth(1.12, 1.03, y)
        s = np.maximum(np.abs(body) - 0.003, np.abs(x * 0.80 + (y - 1.19) * 0.60) - 0.017)
        return np.minimum(d, np.where(y > 0.98, s, 1.0))

    def tote(self, p, s):
        """Bag held in the hand or hung from the shoulder on its two loops."""
        sh, el, wr, _, _ = self.limbs["arm", s]
        c = V(wr[0] + s * 0.012, wr[1] - 0.31, wr[2] + 0.02)
        d = box(p, c, (0.055, 0.155, 0.155), 0.028) + self.drape(p, 0.006, (10, 12, 10), 97)
        q = p - (c + V(0, 0.15, 0))
        for o in (-0.02, 0.02):
            loop = np.sqrt((np.sqrt((q[..., 2] * 1.35) ** 2 + (q[..., 1] * 0.80) ** 2) - 0.085) ** 2 + (q[..., 0] - o) ** 2) - 0.0055
            d = np.minimum(d, np.where(q[..., 1] > -0.02, loop, 1.0))
        return d

    def phone(self, p, s):
        _, el, wr, n, _ = self.limbs["arm", s]
        d = (wr - el) / np.linalg.norm(wr - el)
        n = n - (n @ d) * d
        n /= np.linalg.norm(n)
        side = np.cross(n, d) * s
        R = np.stack([side, d, n], axis=1).astype(np.float32)
        return box(p, wr + d * 0.105 + n * 0.024, (0.036, 0.076, 0.0042), 0.004, R)
