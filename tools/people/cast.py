# SPDX-License-Identifier: GPL-3.0-or-later
"""The people. Each entry yields parts: (name, field, box, step, paint, tint, triangles)."""
import numpy as np
from figure import Figure, lin
from head import Head, smooth
from sculpt import V, cone, noise, smax, smin

FAIR, MID, DARK, DEEP = (0.43, 0.245, 0.150), (0.34, 0.185, 0.108), (0.24, 0.122, 0.069), (0.155, 0.076, 0.043)
WHITE = (0.74, 0.73, 0.70)


def cloth(col, k=0.05):
    def f(p, fig):
        n = noise(p, (900, 260, 900), 5) * k + noise(p, 30, 6) * k * 0.8
        return np.clip(np.array(col, dtype=np.float32) * (1 + n)[..., None], 0, 1)
    return f


def buttoned(under):
    """A shirt front on top of any cloth: placket seams, buttons and a breast pocket."""
    def f(p, fig):
        c = under(p, fig)
        y, z = p[..., 1], p[..., 2]
        x = p[..., 0] - fig.at_x(y)
        front = smooth(0.02, 0.04, z)
        seam = np.exp(-((np.abs(x) - 0.0135) / 0.0021) ** 2) * smooth(1.40, 1.385, y)
        w = np.maximum(np.abs(x - 0.078) - 0.040, np.abs(y - 1.235) - 0.048)
        seam = np.maximum(seam, np.maximum(np.exp(-(w / 0.0021) ** 2), np.exp(-((y - 1.268) / 0.0021) ** 2) * (w < 0)) * 0.9)
        c = c * (1 - 0.26 * seam * front)[..., None]
        v = (y - 0.93) / 0.085
        r = np.sqrt(x ** 2 + ((v - np.round(v)) * 0.085) ** 2)
        on = (y < 1.385) * front
        c = c * (1 - 0.38 * np.exp(-((r - 0.0064) / 0.0019) ** 2) * on)[..., None]
        m = (smooth(0.0060, 0.0052, r) * on * 0.7)[..., None]
        return np.clip(c * (1 - m) + np.array([.80, .78, .72], dtype=np.float32) * m, 0, 1)
    return f


def yoke(under, trim, stitch=(.86, .80, .62)):
    """A worked border round the neck of a kurta, and a short placket below it."""
    def f(p, fig):
        c = under(p, fig)
        q = p - V(*(fig.neck + np.array([0, 0.0, 0.022])))
        r = np.sqrt(q[..., 0] ** 2 + (q[..., 1] * 0.92) ** 2 + q[..., 2] ** 2)
        x, y = np.abs(p[..., 0] - fig.at_x(p[..., 1])), p[..., 1]
        th = np.arctan2(q[..., 0], q[..., 2])
        band = np.where(p[..., 2] > 0.02, np.maximum(x - 0.014, 1.245 - y), 1.0)
        band = np.minimum(band, r - 0.082)
        m = (smooth(0.001, -0.001, band) * 0.85)[..., None]
        c = c * (1 - m) + np.array(trim, dtype=np.float32) * m
        dots = np.where(r < 0.084, np.hypot((th * 11 - np.round(th * 11)) * 0.007, r - 0.0765), np.hypot(x, ((y / 0.013) - np.round(y / 0.013)) * 0.013))
        k = (smooth(0.0030, 0.0022, dots) * smooth(0.001, -0.001, band) * 0.9)[..., None]
        return np.clip(c * (1 - k) + np.array(stitch, dtype=np.float32) * k, 0, 1)
    return f


def denim(col):
    def f(p, fig):
        y = p[..., 1]
        fade = 1 + 0.55 * np.exp(-((y - 0.68) / 0.13) ** 2) * smooth(0, 0.05, p[..., 2]) + 0.35 * np.exp(-((y - 0.48) / 0.06) ** 2) * smooth(0, 0.05, p[..., 2])
        n = 1 + 0.22 * noise(p, (700, 180, 700), 3) + 0.1 * noise(p, 40, 4)
        return np.clip(np.array(col, dtype=np.float32) * (fade * n)[..., None], 0, 1)
    return f


def laid(p, fig, girth, sleeves=True):
    """Where a point lies on the cloth, in metres: round the body and up it, or round a sleeve and along it."""
    u, v = fig.loft.angle(p) * girth, np.array(p[..., 1])
    if not sleeves:
        return u, v
    trunk = fig.torso(p)
    for s in (1, -1):
        sh, el, wr, _, _ = fig.limbs["arm", s]
        mine = fig.arm(p, s) < trunk
        fore = np.linalg.norm(p - V(*((el + wr) / 2)), axis=-1) < np.linalg.norm(p - V(*((sh + el) / 2)), axis=-1)
        for a, b, here, start in ((sh, el, mine & ~fore, 0.0), (el, wr, mine & fore, np.linalg.norm(el - sh))):
            way = (b - a) / np.linalg.norm(b - a)
            e = np.eye(3)[np.argmin(np.abs(way))]
            e = e - (e @ way) * way
            e /= np.linalg.norm(e)
            q = p - V(*a)
            round_it = np.arctan2(q @ V(*np.cross(way, e)), q @ V(*e)) * 0.055
            u, v = np.where(here, round_it, u), np.where(here, sh[1] - start - q @ V(*way), v)
    return u, v


def checks(base, a, b, size=0.034):
    def f(p, fig):
        u, v = (t / size for t in laid(p, fig, 0.15))
        s = lambda t, w: smooth(w, w * 0.7, np.abs(t - np.round(t)))
        c = np.broadcast_to(np.array(base, dtype=np.float32), p.shape).copy()
        for w, col, o in ((0.20, a, 0), (0.09, b, 0.5)):
            for t in (u + o, v + o):
                m = (s(t, w) * 0.62)[..., None]
                c = c * (1 - m) + np.array(col, dtype=np.float32) * m
        return c * (1 + 0.05 * noise(p, 800, 3))[..., None]
    return f


def printed(base, a, b, size=0.045, sleeves=True):
    def f(p, fig):
        u, v = (t / size for t in laid(p, fig, 0.16, sleeves))
        v2 = v + 0.5 * (np.round(u) % 2)
        du, dv = u - np.round(u), v2 - np.round(v2)
        r = np.sqrt(du * du + dv * dv)
        ang = np.arctan2(dv, du)
        petal = r - 0.25 * (0.72 + 0.28 * np.cos(ang * 5))
        c = np.broadcast_to(np.array(base, dtype=np.float32), p.shape).copy()
        for m, col in ((smooth(0.03, -0.01, petal), a), (smooth(0.09, 0.06, r), b)):
            c = c * (1 - m[..., None]) + np.array(col, dtype=np.float32) * m[..., None]
        return c * (1 + 0.06 * noise(p, 600, 3))[..., None]
    return f


def saree_paint(base, border, motif):
    pr = printed(base, motif, border, 0.075, False)
    def f(p, fig):
        c = pr(p, fig)
        e = fig.saree_edge(p)
        zig = 0.75 + 0.25 * np.sign(np.sin(p[..., 1] * 300 + p[..., 0] * 240))
        m = smooth(0.003, -0.001, e)[..., None]
        return c * (1 - m) + np.array(border, dtype=np.float32) * zig[..., None] * m
    return f


def mundu_paint(border):
    def f(p, fig):
        c = cloth(WHITE, 0.03)(p, fig)
        th = fig.skirt_loft("mundu").angle(p)
        y = p[..., 1]
        e = np.minimum(np.abs(y - 0.072) - 0.012, np.where((th > 0.42) & (th < 1), np.abs(th - 0.50) * 0.17 - 0.010, 1))
        m = smooth(0.002, -0.001, e)[..., None]
        return c * (1 - m) + np.array(border, dtype=np.float32) * m
    return f


def flat(col, k=0.03):
    return lambda p, fig: np.clip(np.array(col, dtype=np.float32) * (1 + k * noise(p, 200, 2))[..., None], 0, 1)


def suitcase_paint(base, side):
    base = np.array(lin(base), dtype=np.float32)
    detail = np.array(lin(0x77919a), dtype=np.float32)
    seam = np.array(lin(0x182b35), dtype=np.float32)

    def paint(p, fig):
        c = np.broadcast_to(base, p.shape).copy()
        centre = fig.sway + side * 0.285
        x = np.abs(p[..., 0] - centre)
        front = p[..., 2] > 0.015
        ribs = front & (np.abs(x - 0.075) < 0.008)
        c[ribs] = detail
        c[front & (np.abs(p[..., 1] - 0.47) < 0.006)] = seam
        return c

    return paint


def guard_shirt(p, fig):
    c = cloth(lin(0x86b4d8), 0.04)(p, fig)
    y, x, z = p[..., 1], p[..., 0] - fig.at_x(p[..., 1]), p[..., 2]
    badge = (np.abs(x - 0.075) < 0.026) & (np.abs(y - 1.255) < 0.008) & (z > 0.03)
    c[badge] = (0.02, 0.02, 0.03)
    ep = (y > 1.405) & (np.abs(np.abs(x) - 0.125) < 0.034) & (np.abs(z + 0.01) < 0.024)
    c[ep] = lin(0x16223c)
    return c


def parts(fig, garments, low=1.0):
    """Skin first, trimmed to what the clothes leave showing."""
    H = fig.head
    k = 0.955 if fig.female else 1.0
    out = []
    cover = [g[1] for g in garments if g[6]]

    def hidden(p):
        d = None
        fig.smooth_cloth = True
        for c in cover:
            e = c(p) + 0.010
            d = e if d is None else np.minimum(d, e)
        fig.smooth_cloth = False
        return d

    R = fig.head_rot.astype(np.float32)
    at = V(*fig.head_at)
    base_h = ((fig.neck + np.array([0, -0.02, -0.012])) - fig.head_at) @ fig.head_rot / k

    def face(p):
        q = ((p - at) @ R) / k
        d = np.ones(p.shape[:-1], dtype=np.float32)
        # Features only matter near the head, and the trunk only below it
        near = q[..., 1] > -0.15
        if near.any():
            d[near] = np.minimum(H.face(q[near]), 1)
        d = smin(d, H.neck(q, tuple(base_h)), 0.02) * k
        low_down = p[..., 1] < fig.neck[1] + 0.10
        if low_down.any():
            b = p[low_down]
            d[low_down] = smin(d[low_down], np.minimum(fig.torso(b, 0.0), fig.shoulders(b, -0.004)), 0.034)
        return d

    c = fig.head_at
    skin = lambda p, f: H.skin_colour(((p - at) @ R) / k)
    plain = lambda p, f: np.clip(np.array(H.skin) * (1 + 0.07 * noise(p, 60, 2) + 0.04 * noise(p, 200, 3))[..., None], 0, 1)
    # Head, neck and the skin inside the neckline are one surface, so no seam can show
    def head(p):
        d = face(p)
        low_down = p[..., 1] < fig.neck[1] + 0.05
        if low_down.any():
            d[low_down] = smax(d[low_down], -hidden(p[low_down]), 0.002)
        return smax(d, 1.2 - p[..., 1], 0.002)
    out.append(("head", head, (np.array([-.2, 1.2, -.16]), np.maximum(c + [.10, .14, .15], [.2, 1.47, .16])), .0019, skin, 0, int(3000 * low)))
    if fig.female:
        out.append(("earrings", lambda p: H.earring_sdf(((p - at) @ R) / k) * k, (c - [.10, .07, .04], c + [.10, .0, .04]), .0011,
                    lambda p, f: np.broadcast_to(np.array((.60, .36, .09), dtype=np.float32), p.shape), 0, int(120 * low)))
    if H.glasses:
        out.append(("glasses", lambda p: H.glasses_sdf(((p - at) @ R) / k) * k, (c - [.10, .06, .06], c + [.10, .06, .13]), .0011,
                    lambda p, f: np.broadcast_to(np.array((.012, .010, .010), dtype=np.float32), p.shape), 0, int(420 * low)))
    if H.hair != "bald":
        lo = [.115, .46 if H.hair in ("braid", "long") else .13, .19]
        out.append(("hair", lambda p: H.hair_sdf(((p - at) @ R) / k) * k, (c - lo, c + [.115, .15, .125]), .0024,
                    lambda p, f: H.hair_colour(((p - at) @ R) / k), 0, int((1250 if H.hair in ("braid", "long") else 950) * low)))
    for c in cover:
        c(np.zeros((1, 3), dtype=np.float32))
    for s in (1, -1):
        sh, el, wr, _, _ = fig.limbs["arm", s]
        pts = np.array([sh, el, wr])
        def limb(p, s=s):
            d = smax(smin(fig.arm(p, s), fig.hand(p, s), 0.008), -hidden(p), 0.002)
            if s in fig.cuffs:
                # Nothing of the arm is kept farther up the sleeve than a hand's breadth can show
                end, way = fig.cuffs[s]
                sleeve = np.maximum(fig.arm(p, s) - 0.02, (p - V(*end)) @ V(*way) + 0.022)
                for a, b, r in ((sh, el, 0.075), (el, wr, 0.06)) if way @ (wr - el) > 0.999 * np.linalg.norm(wr - el) else ((sh, el, 0.075),):
                    d = smax(d, -np.maximum(sleeve, cone(p, a, b, r, r)), 0.002)
            return d
        out.append((f"arm{s}", limb, (pts.min(0) - 0.12, np.maximum(pts.max(0), wr) + 0.13), .0028, plain, 0, int(720 * low)))
    outer = []
    for name, fn, bb, step, paint, tint, covers, tris in garments:
        def trimmed(p, fn=fn, over=tuple(outer)):
            d = fn(p)
            if over:
                fig.smooth_cloth = True
                for o in over:
                    d = smax(d, -(o(p) + 0.007), 0.002)
                fig.smooth_cloth = False
            return d
        out.append((name, trimmed, bb, step, paint, tint, int(tris * low)))
        if covers:
            outer.append(fn)
    return out


def G(name, fn, bb, paint, tint=0, cover=True, tris=600, step=.0042):
    return (name, fn, bb, step, paint, tint, cover, tris)


TOP = ([-.42, .74, -.27], [.42, 1.50, .32])
LEGS = ([-.24, 0, -.22], [.24, 1.05, .22])
SKIRT = ([-.27, 0, -.27], [.27, 1.48, .27])


def feet(fig, kind, col, legs=False):
    out = []
    for s in (1, -1):
        an = fig.limbs["leg", s][2]
        y0 = fig.floor
        bb = ([an[0] - .11, y0 - .005, an[2] - .12], [an[0] + .11, y0 + .16, an[2] + .22])
        if kind == "shoe":
            out.append(G(f"shoe{s}", lambda p, s=s: fig.shoe(p, s), bb,
                         lambda p, f, col=col: np.where((p[..., 1] < 0.024 + f.floor)[..., None], np.array(col[1]), np.array(col[0])), 0, True, 190, .0032))
        else:
            H = fig.head
            # No more of the shin than shows under the hem
            shin = 0.085 if legs else 0.16
            def bare(p, s=s):
                from sculpt import smin
                return smax(smin(fig.foot(p, s), fig.leg(p, s), 0.02), p[..., 1] - shin - fig.floor, 0.004)
            bb2 = (bb[0], [bb[1][0], y0 + .32, bb[1][2]])
            out.append(G(f"foot{s}", bare, bb2, lambda p, f: np.clip(np.array(H.skin) * (0.92 + 0.07 * noise(p, 60, 2))[..., None], 0, 1), 0, False, 330, .003))
            out.append(G(f"sandal{s}", lambda p, s=s: fig.sandal(p, s), bb, flat(col[0]), 0, False, 170, .003))
    return out


def make(name):
    L = lin
    if name == "guard":
        f = Figure(name, Head(moustache=1, beard=.12, age=.4, jaw=1.06, skin=DARK), sway=.012, belly=.012, arms=("clasp", "clasp"), look=(0, 2),
                   feet={1: (.135, .01, 16), -1: (.135, -.01, 16)})
        H = f.head
        R, at = f.head_rot.astype(np.float32), V(*f.head_at)
        from sculpt import ellipsoid, box, smin, rot_x
        def cap(p):
            q = (p - at) @ R
            r = np.sqrt((q[..., 0] / .089) ** 2 + ((q[..., 2] + .012) / .108) ** 2)
            y = q[..., 1] - 0.10 * q[..., 2]
            band = np.maximum((r - 1) * .09, np.abs(y - .070) - .021)
            crown = np.maximum(ellipsoid(q, (0, .088, -.006), (.105, .040, .124)), .076 - y)
            peak = smax(ellipsoid(q, (0, .034, .098), (.078, .034, .060)), -ellipsoid(q, (0, .026, .098), (.080, .036, .062)), .001)
            peak = np.maximum(peak, .078 - q[..., 2])
            return np.minimum(smin(band, crown, .008), peak) + 0.0
        def cap_paint(p, fg):
            q = (p - at) @ R
            c = np.broadcast_to(np.array(L(0x141d33), dtype=np.float32), p.shape).copy()
            y = q[..., 1] - 0.10 * q[..., 2]
            c[(np.abs(y - .062) < .0055)] = (0.01, 0.01, 0.012)
            b = np.sqrt(q[..., 0] ** 2 + (y - .080) ** 2) < .011
            c[b & (q[..., 2] > .05)] = (0.62, 0.47, 0.16)
            return c
        g = [G("shirt", lambda p: f.shirt(p, "short", True), TOP, guard_shirt, 0, True, 1000),
             G("trousers", lambda p: f.trousers(p), LEGS, cloth(L(0x1a2540), .08), 0, True, 850),
             G("belt", f.belt, ([-.22, .95, -.18], [.22, 1.02, .2]), flat((.012, .011, .011)), 0, False, 150, .003),
             G("cap", cap, (f.head_at + [-.13, -.03, -.16], f.head_at + [.13, .15, .19]), cap_paint, 0, False, 420, .0024)] + feet(f, "shoe", ((.012, .011, .012), (.01, .01, .01)))
        return f, g
    if name == "man_phone":
        f = Figure(name, Head(moustache=.8, beard=.35, age=.3, skin=MID, seed=2), sway=.018, arms=("pocket", "phone"), look=(-9, 24),
                   feet={1: (.13, .05, 22), -1: (.085, -.01, 8)})
        return f, [G("shirt", lambda p: f.shirt(p, "long", False), TOP, cloth(WHITE), 1, True, 1150),
                   G("trousers", lambda p: f.trousers(p), LEGS, cloth(L(0x3a3b40), .08), 0, True, 850),
                   G("phone", lambda p: f.phone(p, -1), ([-.25, 1.0, .1], [.05, 1.4, .46]), flat((.01, .011, .013)), 0, False, 24, .0025)] + feet(f, "shoe", ((.06, .028, .014), (.02, .012, .008)))
    if name == "man_backpack":
        f = Figure(name, Head(beard=.9, moustache=.9, age=.1, skin=FAIR, seed=3, wide=.98), sway=-.014, arms=("strap", "strap"), look=(16, 3),
                   feet={1: (.09, .0, 10), -1: (.13, .04, 20)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, .015, .86, False), TOP, cloth(WHITE), 1, True, 1000),
                   G("trousers", lambda p: f.trousers(p, .8), LEGS, denim(L(0x33496b)), 0, True, 850),
                   G("pack", f.backpack, ([-.2, .94, -.32], [.2, 1.47, .2]), flat(L(0x23262c), .15), 0, False, 520)] + feet(f, "shoe", ((.62, .61, .58), (.7, .7, .68)))
    if name == "man_mundu":
        f = Figure(name, Head(moustache=.9, age=.9, full=.3, skin=DARK, seed=4), sway=.01, belly=.022, arms=("behind", "behind"), look=(-14, 4),
                   feet={1: (.10, .02, 16), -1: (.10, -.02, 16)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, .020, .84), TOP, cloth(WHITE), 1, True, 1050),
                   G("mundu", f.mundu, LEGS, mundu_paint(L(0xb98a2e)), 0, True, 800)] + feet(f, "sandal", ((.045, .022, .012),))
    if name == "man_office":
        f = Figure(name, Head(moustache=.0, beard=.15, age=.45, skin=MID, full=.4, seed=5), sway=-.016, belly=.014, arms=("strap", "hang"), look=(20, -2),
                   feet={1: (.085, .0, 10), -1: (.13, .03, 20)})
        return f, [G("shirt", lambda p: f.shirt(p, "long", True), TOP, cloth(WHITE), 1, True, 1150),
                   G("trousers", lambda p: f.trousers(p), LEGS, cloth(L(0x22262f), .08), 0, True, 850),
                   G("belt", f.belt, ([-.22, .95, -.18], [.22, 1.02, .2]), flat((.03, .016, .009)), 0, False, 150, .003),
                   G("bag", lambda p: f.sling(p, -1), ([-.33, .74, -.24], [.25, 1.47, .22]), flat(L(0x2a2d33), .12), 0, False, 520)] + feet(f, "shoe", ((.014, .012, .012), (.01, .01, .01)))
    if name == "man_checks":
        f = Figure(name, Head(moustache=1, beard=0, age=.5, skin=DEEP, seed=6, nose=1.08), sway=.016, arms=("over", "under"), look=(-22, 2),
                   feet={1: (.13, .03, 22), -1: (.10, -.01, 8)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False), TOP, checks((.60, .58, .54), L(0x3f6fa3), L(0x9c3b30)), 1, True, 1100),
                   G("trousers", lambda p: f.trousers(p, .3), LEGS, cloth(L(0x6d6150), .08), 0, True, 850)] + feet(f, "sandal", ((.05, .026, .014),), True)
    if name == "woman_saree":
        f = Figure(name, Head(True, hair="bun", age=.5, full=.5, skin=MID, bindi=(.32, .008, .015), seed=7), True, sway=.018, belly=.012, arms=("clasp", "clasp"),
                   look=(12, 4), feet={1: (.09, .02, 14), -1: (.09, -.01, 10)})
        return f, [G("saree", f.saree, SKIRT, saree_paint((.70, .66, .58), L(0xc79a35), (.60, .44, .34)), 1, True, 2100),
                   G("blouse", lambda p: f.shirt(p, "short", True, .010, .9, False), TOP, cloth(L(0x7c1f35)), 0, True, 650)] + feet(f, "sandal", ((.06, .03, .016),))
    if name == "woman_saree_bag":
        f = Figure(name, Head(True, hair="bun", age=.85, full=.2, skin=DARK, bindi=(.32, .008, .015), seed=8), True, sway=-.012, belly=.016, arms=("hang", "carry"),
                   look=(-18, 2), feet={1: (.10, -.01, 14), -1: (.09, .02, 10)})
        return f, [G("saree", f.saree, SKIRT, saree_paint((.72, .70, .64), L(0x8a5a1e), (.48, .52, .46)), 1, True, 2100),
                   G("blouse", lambda p: f.shirt(p, "short", True, .010, .9, False), TOP, cloth(L(0x2c4a3a)), 0, True, 650),
                   G("tote", lambda p: f.tote(p, -1), ([-.36, .3, -.2], [-.08, .95, .26]), flat(L(0x8a6b45), .12), 0, False, 330, .004)] + feet(f, "sandal", ((.03, .016, .012),))
    if name == "man_suitcase":
        f = Figure(name, Head(moustache=.2, beard=.15, age=.25, skin=MID, seed=20), sway=.008, arms=("carry", "hang"),
                   look=(-8, 3), feet={1: (.11, .01, 13), -1: (.10, -.01, 9)})
        return f, [G("shirt", lambda p: f.shirt(p, "long", False, .014), TOP, cloth(L(0xd7d8d1), .04), 1, True, 1050),
                   G("trousers", lambda p: f.trousers(p), LEGS, denim(L(0x26374a)), 0, True, 850),
                   G("case_shell", lambda p: f.suitcase_shell(p, 1), ([.13, .04, -.09], [.44, .55, .12]),
                     suitcase_paint(0x1d526c, 1), 0, False, 650, .003),
                   G("case_hardware", lambda p: f.suitcase_hardware(p, 1), ([.12, -.005, -.02], [.44, .90, .16]),
                     flat(L(0x343e43), .025), 0, False, 280, .0028)] + feet(f, "shoe", ((.06, .028, .014), (.02, .012, .008)))
    if name == "woman_suitcase":
        f = Figure(name, Head(True, hair="bun", age=.55, skin=DARK, bindi=(.28, .008, .015), seed=21), True,
                   sway=-.008, arms=("hang", "carry"), look=(12, 3), feet={1: (.09, .01, 12), -1: (.10, -.01, 10)})
        return f, [G("saree", f.saree, SKIRT, saree_paint((.72, .70, .64), L(0x784c35), (.52, .48, .34)), 1, True, 2100),
                   G("blouse", lambda p: f.shirt(p, "short", True, .010, .9, False), TOP, cloth(L(0x35584a)), 0, True, 650),
                   G("case_shell", lambda p: f.suitcase_shell(p, -1), ([-.44, .04, -.09], [-.13, .55, .12]),
                     suitcase_paint(0x71404f, -1), 0, False, 650, .003),
                   G("case_hardware", lambda p: f.suitcase_hardware(p, -1), ([-.44, -.005, -.02], [-.12, .90, .16]),
                     flat(L(0x343e43), .025), 0, False, 280, .0028)] + feet(f, "sandal", ((.05, .025, .014),))
    if name == "woman_kurta":
        f = Figure(name, Head(True, hair="braid", age=.15, skin=FAIR, seed=9), True, sway=.02, arms=("hang", "phone"), look=(-8, 24),
                   feet={1: (.12, .04, 18), -1: (.08, -.01, 8)})
        return f, [G("kurta", f.kurta, TOP[:1] and ([-.40, .42, -.24], [.40, 1.50, .32]), printed((.72, .69, .64), (.50, .30, .26), (.70, .52, .20)), 1, True, 1500),
                   G("leggings", lambda p: f.trousers(p, 1.2, hem=.06, top=.95), LEGS, cloth(WHITE), 0, True, 560),
                   G("dupatta", f.dupatta, ([-.24, .5, -.27], [.24, 1.5, .25]), cloth(L(0xb8893a), .1), 0, False, 850),
                   G("phone", lambda p: f.phone(p, -1), ([-.25, 1.0, .1], [.05, 1.4, .46]), flat((.35, .05, .07)), 0, False, 24, .0025)] + feet(f, "sandal", ((.10, .05, .02),), True)
    if name == "woman_jeans":
        f = Figure(name, Head(True, hair="long", age=.05, skin=MID, seed=10, lips=1.08), True, sway=-.018, arms=("strap", "hang"), look=(14, 3),
                   feet={1: (.08, .0, 8), -1: (.12, .05, 20)})
        return f, [G("top", lambda p: f.shirt(p, "elbow", False, .014, .80, False), ([-.42, .72, -.27], [.42, 1.5, .32]), cloth(WHITE), 1, True, 1150),
                   G("trousers", lambda p: f.trousers(p, 1.0), LEGS, denim(L(0x26364f)), 0, True, 800),
                   G("bag", lambda p: f.sling(p, 1), ([-.25, .74, -.24], [.33, 1.47, .22]), flat(L(0x6b3a24), .12), 0, False, 520)] + feet(f, "shoe", ((.6, .58, .55), (.68, .68, .66)))
    if name == "woman_churidar":
        f = Figure(name, Head(True, hair="braid", age=.4, full=.4, skin=DEEP, bindi=(.02, .01, .01), seed=11), True, sway=.014, belly=.008, arms=("under", "over"),
                   look=(24, 1), feet={1: (.10, .02, 16), -1: (.09, -.01, 10)})
        return f, [G("kurta", f.kurta, ([-.40, .42, -.24], [.40, 1.50, .32]), cloth(WHITE), 1, True, 1500),
                   G("leggings", lambda p: f.trousers(p, .9, hem=.06, top=.95), LEGS, cloth(L(0x3b2346)), 0, True, 560),
                   G("dupatta", f.dupatta, ([-.24, .5, -.27], [.24, 1.5, .25]), printed((.62, .56, .60), (.35, .12, .28), (.7, .55, .3), .045, False), 0, False, 850)] + feet(f, "sandal", ((.04, .02, .012),), True)
    if name == "man_tee":
        f = Figure(name, Head(age=.0, skin=DARK, seed=12, moustache=.35), sway=.02, arms=("pocket", "hang"), look=(26, 0),
                   feet={1: (.13, .06, 24), -1: (.085, -.01, 8)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, .020, .84, False), TOP, cloth(WHITE), 1, True, 1000),
                   G("trousers", lambda p: f.trousers(p, .6), LEGS, denim(L(0x1c222c)), 0, True, 850)] + feet(f, "shoe", ((.03, .03, .033), (.62, .62, .6)))
    walk = {1: (.095, .0, 6), -1: (.095, .0, 6)}
    if name == "walk_man":
        f = Figure(name, Head(moustache=.9, age=.35, skin=MID, seed=13), arms=("rest", "rest"), feet=walk, rest=True)
        return f, [G("shirt", lambda p: f.shirt(p, "short", False), TOP, cloth(WHITE), 1, True, 1050),
                   G("trousers", lambda p: f.trousers(p), LEGS, cloth(L(0x2b2f38), .08), 0, True, 1000)] + feet(f, "shoe", ((.03, .018, .012), (.012, .01, .01)))
    if name == "walk_student":
        f = Figure(name, Head(beard=.5, moustache=.6, age=.05, skin=FAIR, seed=14), arms=("rest", "rest"), feet=walk, rest=True)
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, .017, .85, False), TOP, cloth(WHITE), 1, True, 1000),
                   G("trousers", lambda p: f.trousers(p, .8), LEGS, denim(L(0x2d4364)), 0, True, 1000),
                   G("pack", f.backpack, ([-.2, .94, -.32], [.2, 1.47, .2]), flat(L(0x4a1f24), .15), 0, False, 480)] + feet(f, "shoe", ((.6, .6, .58), (.7, .7, .68)))
    if name == "walk_kurta":
        f = Figure(name, Head(True, hair="braid", age=.3, skin=MID, bindi=(.3, .01, .02), seed=15), True, arms=("rest", "rest"), feet=walk, rest=True)
        return f, [G("kurta", f.kurta, ([-.42, .42, -.24], [.42, 1.50, .32]), printed((.72, .70, .66), (.32, .40, .50), (.62, .30, .24)), 1, True, 1500),
                   G("leggings", lambda p: f.trousers(p, 1.1, hem=.06, top=.95), LEGS, cloth(L(0x2a2f45)), 0, True, 800),
                   G("dupatta", f.dupatta, ([-.24, .5, -.27], [.24, 1.5, .25]), cloth(L(0x9a4a55), .1), 0, False, 700)] + feet(f, "sandal", ((.05, .025, .014),), True)
    if name == "walk_jeans":
        f = Figure(name, Head(True, hair="long", age=.1, skin=DARK, seed=16), True, arms=("rest", "rest"), feet=walk, rest=True)
        return f, [G("top", lambda p: f.shirt(p, "elbow", False, .014, .80, False), ([-.42, .72, -.27], [.42, 1.5, .32]), cloth(WHITE), 1, True, 1150),
                   G("trousers", lambda p: f.trousers(p, 1.0), LEGS, denim(L(0x223049)), 0, True, 1000)] + feet(f, "shoe", ((.55, .5, .48), (.66, .66, .64)))
    SEAT = ([-.26, .38, -.22], [.26, 1.05, .62])
    CHEST = ([-.42, .80, -.27], [.42, 1.50, .32])
    SCARF = ([-.24, .85, -.27], [.24, 1.5, .25])
    fine = dict(step=.0032)
    if name == "sit_man":
        f = Figure(name, Head(moustache=.9, beard=.1, age=.5, skin=DARK, full=.3, seed=17), belly=.012, arms=("lap", "lap"), look=(10, 4), sit=True,
                   feet={1: (.12, .0, 12), -1: (.12, .03, 12)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, hem=.87), CHEST, buttoned(cloth(WHITE, .03)), 1, True, 1500, **fine),
                   G("trousers", lambda p: f.trousers(p, .3), SEAT, cloth(L(0x33363d), .08), 0, True, 850)] + feet(f, "shoe", ((.03, .018, .012), (.012, .01, .01)))
    if name == "sit_phone":
        f = Figure(name, Head(beard=.45, moustache=.55, age=.05, skin=MID, seed=18, jaw=.97), lean=.02, arms=("lap", "phone"), look=(-6, 24), sit=True,
                   feet={1: (.13, .05, 16), -1: (.11, -.02, 8)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, .015, .87, False), CHEST, cloth(WHITE, .03), 1, True, 1300, **fine),
                   G("trousers", lambda p: f.trousers(p, .7), SEAT, denim(L(0x2d4364)), 0, True, 850),
                   G("phone", lambda p: f.phone(p, -1), ([-.25, 1.0, .1], [.05, 1.4, .46]), flat((.01, .011, .013)), 0, False, 24, .0025)] + feet(f, "shoe", ((.6, .6, .58), (.7, .7, .68)))
    if name == "sit_woman":
        f = Figure(name, Head(True, hair="braid", age=.2, full=.3, skin=FAIR, bindi=(.3, .01, .02), seed=19), True, arms=("lap", "lap"), look=(-12, 5), sit=True,
                   feet={1: (.08, .0, 6), -1: (.08, .02, 6)})
        return f, [G("top", lambda p: f.shirt(p, "elbow", False, .013, .87, False), CHEST, cloth(WHITE, .03), 1, True, 1300, **fine),
                   G("trousers", lambda p: f.trousers(p, .6), SEAT, cloth(L(0x3b2f46), .08), 0, True, 800),
                   G("dupatta", f.dupatta, SCARF, cloth(L(0xb8893a), .05), 0, False, 1500, .003)] + feet(f, "sandal", ((.05, .025, .014),), True)
    if name == "sit_student":
        f = Figure(name, Head(beard=.06, age=.0, skin=FAIR, seed=22, wide=.97, jaw=.95, nose=.95), arms=("lap", "lap"), look=(16, 2), sit=True,
                   feet={1: (.13, .03, 18), -1: (.12, .0, 14)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, .015, .87, False), CHEST, cloth(WHITE, .03), 1, True, 1300, **fine),
                   G("trousers", lambda p: f.trousers(p, .7), SEAT, denim(L(0x26364f)), 0, True, 850)] + feet(f, "shoe", ((.6, .6, .58), (.7, .7, .68)))
    if name == "sit_uncle":
        f = Figure(name, Head(moustache=.8, age=.92, full=.45, skin=MID, seed=23, glasses=True, nose=1.06, wide=1.02), belly=.026, arms=("lap", "lap"), look=(-15, 6), sit=True,
                   feet={1: (.13, .02, 16), -1: (.13, .0, 16)})
        return f, [G("shirt", lambda p: f.shirt(p, "short", False, .018, hem=.87), CHEST, buttoned(checks((.66, .65, .62), L(0x7d94ac), L(0x8a6a58))), 1, True, 1500, **fine),
                   G("trousers", lambda p: f.trousers(p, .2), SEAT, cloth(L(0x57503f), .08), 0, True, 850)] + feet(f, "sandal", ((.045, .022, .012),), True)
    if name == "sit_girl":
        f = Figure(name, Head(True, hair="long", age=.0, skin=MID, seed=24, lips=1.08, eyes=1.05, wide=.98), True, arms=("lap", "lap"), look=(18, 3), sit=True,
                   feet={1: (.08, .02, 6), -1: (.09, .0, 8)})
        return f, [G("top", lambda p: f.shirt(p, "elbow", False, .013, .87, False), CHEST,
                     yoke(printed((.74, .72, .68), (.42, .30, .32), (.60, .50, .30), .036), (.40, .30, .24)), 1, True, 1350, **fine),
                   G("trousers", lambda p: f.trousers(p, 1.0), SEAT, denim(L(0x26364f)), 0, True, 800)] + feet(f, "shoe", ((.6, .58, .55), (.68, .68, .66)))
    if name == "sit_aunty":
        f = Figure(name, Head(True, hair="bun", age=.72, full=.7, skin=DARK, bindi=(.32, .008, .015), seed=25, glasses=True, wide=1.02), True, belly=.014, arms=("lap", "lap"),
                   look=(-18, 4), sit=True, feet={1: (.09, .0, 8), -1: (.09, .02, 8)})
        return f, [G("top", lambda p: f.shirt(p, "elbow", False, .016, .87, False), CHEST, cloth(WHITE, .03), 1, True, 1300, **fine),
                   G("trousers", lambda p: f.trousers(p, .5), SEAT, cloth(L(0x4a2230), .08), 0, True, 800),
                   G("dupatta", f.dupatta, SCARF, printed((.66, .60, .50), (.42, .10, .14), (.62, .42, .16), .030, False), 0, False, 1500, .003)] + feet(f, "sandal", ((.04, .02, .012),), True)
    raise KeyError(name)


CAST = ["guard", "man_phone", "man_backpack", "man_mundu", "man_office", "man_checks", "man_tee", "woman_saree", "woman_saree_bag", "woman_kurta",
        "woman_jeans", "woman_churidar", "walk_man", "walk_student", "walk_kurta", "walk_jeans",
        "sit_man", "sit_phone", "sit_woman", "man_suitcase", "woman_suitcase",
        "sit_student", "sit_uncle", "sit_girl", "sit_aunty"]
