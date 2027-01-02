// SPDX-License-Identifier: GPL-3.0-or-later
//
// The fittings of a coach, after photographs of the real one: moulded seats on a steel tube, hoops with clear
// screens beside the doors, poles that open into four strands, looped rails with hand straps. They are swept from
// few sides and share the materials the coach already has; everything printed lies on one small sheet.
import * as THREE from 'three';
import { GeoBatch, at, canvasTexture, seededRandom } from './geoKit';

/** Top of the floor above the rails. */
export const FLOOR = 1.13;
/** Underside of the ceiling, above the floor. */
const CEILING = 2.14;
/** Height of the overhead rails above the floor, and how far they run from the middle. */
const RAIL = { y: 1.93, x: 0.62 };
/** Brushed stainless steel. Its streaks are painted on, so it needs no sky to mirror and stays lit after dark. */
const STEEL = 0xa3abaf;

export const SEAT_TEAL = 0x0b959e;
export const SEAT_LIME = 0x9fc92f;
/** Width of one seat. */
export const SEAT_M = 0.46;

const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

// --- The printed sheet -----------------------------------------------------------------------------------

const SHEET = { w: 1024, h: 512 };
/** Places on the sheet: left, top, width, height. */
const PRINT = {
  plain: [0, 0, 32, 32],
  floor: [0, 40, 288, 288],
  boat: [300, 0, 150, 210],
  trees: [460, 0, 150, 210],
  books: [620, 0, 150, 210],
  kind: [780, 0, 150, 210],
  coveA: [300, 220, 350, 90],
  coveB: [660, 220, 350, 90],
  over: [300, 320, 520, 44],
  seam: [830, 320, 60, 60],
  help: [900, 320, 110, 70],
  alarm: [940, 0, 76, 150],
  grille: [0, 340, 288, 24],
} as const;
export type Print = keyof typeof PRINT;
export const POSTERS: Print[] = ['boat', 'books', 'trees', 'kind'];
/** The floor repeats after this many metres; a margin round its tile keeps the joints clean from afar. */
const TILE = { m: 1.28, margin: 16 };

const spot = (p: Print, u: number, v: number, margin = 1): [number, number] => {
  const [x, y, w, h] = PRINT[p];
  return [(x + margin + u * (w - margin * 2)) / SHEET.w, 1 - (y + margin + (1 - v) * (h - margin * 2)) / SHEET.h];
};

/** A flat print, facing +Z. */
export function printed(p: Print, w: number, h: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const { uv } = g.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ...spot(p, uv.getX(i), uv.getY(i)));
  return g;
}

/** Turns a print to face down from a panel over the seats, its words upright to someone looking that way. */
export const overhead = (side: 1 | -1, drop: number): THREE.Matrix4 =>
  new THREE.Matrix4().makeBasis(v3(0, 0, side), v3(-side, 0, 0), v3(0, -1, 0)).setPosition(0, -drop, 0);

/** Puts a plain piece on the white corner of the sheet, whatever texture coordinates it came with. */
export function plainUv(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const { uv } = g.attributes;
  const [u, v] = spot('plain', 0.5, 0.5);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
  return g;
}

/** Everything printed in a coach. The posters are made up: no brand and no official mark is shown. */
export function makeInteriorSheet(): THREE.CanvasTexture {
  const t = canvasTexture(SHEET.w, SHEET.h, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SHEET.w, SHEET.h);
    const inside = (p: Print, draw: (w: number, h: number) => void) => {
      const [x, y, w, h] = PRINT[p];
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.translate(x, y);
      draw(w, h);
      ctx.restore();
    };
    const wash = (w: number, h: number, top: string, foot: string) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, top);
      g.addColorStop(1, foot);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    const words = (text: string, x: number, y: number, size: number, color: string, weight = 700) => {
      ctx.fillStyle = color;
      ctx.font = `${weight} ${size}px "Inter", "Helvetica Neue", Arial, sans-serif`;
      ctx.fillText(text, x, y);
    };
    const poly = (color: string, pts: number[]) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
      ctx.fill();
    };
    const disc = (color: string, x: number, y: number, r: number) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 7);
      ctx.fill();
    };
    ctx.textBaseline = 'alphabetic';

    // Speckled vinyl, drawn so that it runs on across its own edges
    inside('floor', (w, h) => {
      ctx.fillStyle = '#e9ebec';
      ctx.fillRect(0, 0, w, h);
      const r = seededRandom(7);
      const size = w - TILE.margin * 2;
      for (let i = 0; i < 4200; i++) {
        const [x, y, s] = [r() * size, r() * size, 0.6 + r() * 0.8];
        ctx.fillStyle = r() < 0.45 ? 'rgba(255,255,255,0.8)' : `rgba(40,46,52,${0.1 + r() * 0.24})`;
        for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) ctx.fillRect(TILE.margin + x + ox, TILE.margin + y + oy, s, s);
      }
    });

    inside('boat', (w, h) => {
      wash(w, h, '#ffb347', '#f26b3a');
      disc('#ffe6a3', 104, 62, 24);
      ctx.fillStyle = '#0f6f86';
      ctx.fillRect(0, 128, w, 46);
      poly('#3a2117', [18, 120, 34, 134, 112, 134, 136, 116, 118, 142, 30, 142]);
      poly('#7a4a25', [40, 132, 46, 106, 100, 106, 108, 132]);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 172, w, 38);
      words('Kayal', 12, 30, 24, '#ffffff', 800);
      words('See the city by water', 10, 196, 12, '#0f4a5a');
    });
    inside('trees', (w, h) => {
      wash(w, h, '#d8f0dd', '#8fd0a4');
      for (const [x, k] of [[34, 1], [78, 1.3], [120, 0.9]]) {
        ctx.fillStyle = '#6b4a2c';
        ctx.fillRect(x - 3, 168 - 60 * k, 6, 60 * k);
        for (let i = 0; i < 7; i++) {
          const a = -2.9 + i * 0.45;
          poly('#1f7a45', [x, 168 - 60 * k, x + Math.cos(a) * 30, 168 - 60 * k + Math.sin(a) * 20 + 4, x + Math.cos(a) * 22, 168 - 60 * k + Math.sin(a) * 26]);
        }
      }
      ctx.fillStyle = '#1b6a3c';
      ctx.fillRect(0, 168, w, 42);
      words('Leave the car', 12, 30, 17, '#14532d', 800);
      words('Breathe easier', 12, 194, 14, '#ffffff');
    });
    inside('books', (w, h) => {
      wash(w, h, '#1f4fa3', '#163a7d');
      [['#ffd34d', 96], ['#ef6a4c', 84], ['#ffffff', 104], ['#4fc3c7', 78]].forEach(([c, len], i) => {
        ctx.fillStyle = c as string;
        ctx.fillRect(20, 148 - i * 20, len as number, 17);
      });
      words('Read on', 14, 36, 24, '#ffffff', 800);
      words('the way home', 14, 56, 14, '#bcd3ff');
      words('City library week', 14, 192, 13, '#ffd34d');
    });
    inside('kind', (w, h) => {
      wash(w, h, '#ffdf9e', '#f7b955');
      for (const [x, s, c] of [[50, 1, '#0f8f96'], [98, 0.84, '#e0662f']] as const) {
        disc(c, x, 108 - 30 * s, 14 * s);
        poly(c, [x - 20 * s, 152, x - 16 * s, 98, x + 16 * s, 98, x + 20 * s, 152]);
      }
      words('Offer a seat', 14, 34, 19, '#8a3d12', 800);
      words('It may be harder for', 14, 180, 12, '#5d4630', 600);
      words('them to stand', 14, 195, 12, '#5d4630', 600);
    });
    inside('coveA', (w, h) => {
      wash(w, h, '#1496d6', '#0a6fb4');
      poly('#58c2ee', [0, 90, 90, 40, 150, 90]);
      poly('#8fdcf7', [70, 90, 150, 54, 220, 90]);
      words('One card for metro, bus and boat', 18, 32, 18, '#ffffff');
      words('Tap in. Tap out.', 234, 72, 14, '#e5f7ff', 600);
    });
    inside('coveB', (w, h) => {
      wash(w, h, '#12324f', '#0c2238');
      for (let i = 0; i < 9; i++) disc(i % 2 ? '#ffcf5c' : '#ff8a4c', 20 + i * 39, 70, 8);
      words('Evening walks by the old harbour', 18, 36, 18, '#ffe6a8');
    });
    inside('over', (w, h) => {
      ctx.fillStyle = '#16221f';
      ctx.fillRect(0, 0, w, h);
      poly('#ffffff', [14, 22, 26, 12, 26, 32]);
      poly('#ffffff', [506, 22, 494, 12, 494, 32]);
      words('Stand clear of the doors', 42, 29, 20, '#ffffff', 600);
      disc('#37c871', 316, 22, 7);
      words('Doors open this side', 334, 29, 15, '#9fe8bd', 600);
    });
    inside('seam', (w, h) => {
      ctx.fillStyle = '#ffd21f';
      ctx.fillRect(0, 0, w, h);
      poly('#1b1b1b', [30, 10, 54, 50, 6, 50]);
      poly('#ffd21f', [30, 20, 46, 46, 14, 46]);
      ctx.fillStyle = '#1b1b1b';
      ctx.fillRect(28, 28, 4, 10);
      ctx.fillRect(28, 40, 4, 4);
    });
    inside('help', (w, h) => {
      ctx.fillStyle = '#0d6b46';
      ctx.fillRect(0, 0, w, h);
      disc('#ffffff', 20, 24, 10);
      disc('#0d6b46', 20, 24, 6);
      words('Need help?', 36, 29, 13, '#ffffff');
      words('Use the red button', 8, 54, 10.5, '#d4f5e5', 600);
    });
    inside('alarm', (w, h) => {
      ctx.fillStyle = '#eef0ee';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#20282b';
      ctx.fillRect(10, 10, w - 20, h - 20);
      disc('#d6281e', 38, 48, 19);
      disc('#f2564a', 34, 43, 8);
      ctx.fillStyle = '#9aa5a8';
      for (let i = 0; i < 5; i++) ctx.fillRect(20, 84 + i * 8, 36, 3);
      disc('#39c26d', 38, 130, 4);
    });
    inside('grille', (w, h) => {
      ctx.fillStyle = '#3a4043';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#0f1214';
      for (let x = 2; x < w; x += 12) ctx.fillRect(x, 4, 8, h - 8);
    });
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}

// --- Bent tube ---------------------------------------------------------------------------------------------

/** Rounds the corners of a path. Every corner is cut back by `r`, or by half of the shorter side. */
function rounded(pts: THREE.Vector3[], r: number, steps: number, closed = false): THREE.Vector3[] {
  const n = pts.length;
  return pts.flatMap((p, i) => {
    if (!closed && (i === 0 || i === n - 1)) return [p];
    const before = pts[(i + n - 1) % n];
    const after = pts[(i + 1) % n];
    const cut = Math.min(r, p.distanceTo(before) / 2, p.distanceTo(after) / 2);
    const a = p.clone().lerp(before, cut / p.distanceTo(before));
    const c = p.clone().lerp(after, cut / p.distanceTo(after));
    return Array.from({ length: steps + 1 }, (_, k) => {
      const t = k / steps;
      return a.clone().multiplyScalar((1 - t) ** 2).addScaledVector(p, 2 * t * (1 - t)).addScaledVector(c, t * t);
    });
  });
}

/** A tube along a path that lies in one plane; `flat` is square to that plane. Smooth all round, open at the ends. */
export function pipe(pts: THREE.Vector3[], r: number, sides: number, flat: THREE.Vector3, closed = false, color = STEEL): THREE.BufferGeometry {
  const n = pts.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const tint = new THREE.Color(color);
  const way = v3(0, 0, 0);
  const across = v3(0, 0, 0);
  const out = v3(0, 0, 0);
  pts.forEach((p, i) => {
    const a = pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
    const c = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    way.subVectors(c, a).normalize();
    across.crossVectors(flat, way).normalize();
    for (let k = 0; k < sides; k++) {
      const turn = (k / sides) * Math.PI * 2;
      out.copy(flat).multiplyScalar(Math.cos(turn)).addScaledVector(across, Math.sin(turn));
      pos.push(p.x + out.x * r, p.y + out.y * r, p.z + out.z * r);
      nor.push(out.x, out.y, out.z);
      const shine = color === STEEL ? 0.92 + 0.62 * Math.cos(turn * 2 + 0.6) + 0.15 * out.y : 0.95 + 0.2 * out.y;
      col.push(tint.r * shine, tint.g * shine, tint.b * shine);
    }
  });
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = i * sides;
    const b = ((i + 1) % n) * sides;
    for (let k = 0; k < sides; k++) {
      const l = (k + 1) % sides;
      idx.push(a + k, a + l, b + l, a + k, b + l, b + k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

const addPipe = (b: GeoBatch, g: THREE.BufferGeometry, m?: THREE.Matrix4): void => {
  b.add('inside', g, m);
  g.dispose();
};

/** The same painted streaks on a turned piece. */
function streak(g: THREE.BufferGeometry): void {
  const { normal } = g.attributes;
  const c = new THREE.Color(STEEL);
  const col: number[] = [];
  for (let i = 0; i < normal.count; i++) {
    const k = 0.95 + 0.6 * Math.cos(Math.atan2(normal.getZ(i), normal.getX(i)) * 2 + 0.6);
    col.push(c.r * k, c.g * k, c.b * k);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
}

/** The cone that holds a pole or a rail to the ceiling, wide end up, with its stem down to `foot` above the floor. */
function addHanger(b: GeoBatch, x: number, z: number, foot: number): void {
  const cup = new THREE.CylinderGeometry(0.046, 0.02, 0.13, 8, 1, true);
  streak(cup);
  b.add('inside', cup, at(x, FLOOR + CEILING - 0.065, z));
  cup.dispose();
  const top = CEILING - 0.12;
  if (top > foot) addPipe(b, pipe([v3(x, FLOOR + foot, z), v3(x, FLOOR + top, z)], 0.014, 5, v3(1, 0, 0)));
}

// --- Seats -------------------------------------------------------------------------------------------------

/** The shell from under its front lip over the cushion and up the back: [from the middle of the coach, above the floor, shade]. */
const SHELL: Array<[number, number, number]> = [
  [0.905, 0.352, 0.55], [0.866, 0.392, 0.9], [0.888, 0.438, 1.25], [1.04, 0.436, 1], [1.19, 0.442, 0.84],
  [1.25, 0.5, 0.84], [1.275, 0.68, 1], [1.298, 0.862, 1.16], [1.322, 0.884, 1.3], [1.345, 0.868, 0.9],
];
/** The first point that belongs to the upper edge. */
const TOP = 7;
/** Across one seat: where the corners lie, how far the shell stands out there, and how far its top drops. */
const BUCKET: Array<[number, number, number]> = [[0, -0.02, 0.018], [0.16, 0.004, 0.003], [0.5, -0.008, 0], [0.84, 0.004, 0.003]];

/** One row of seats in a single moulding, along Z, on a steel tube under its front edge. Nothing stands on the floor. */
export function addSeatRow(b: GeoBatch, z0: number, z1: number, side: 1 | -1, color: number): void {
  const n = Math.max(1, Math.round((z1 - z0) / SEAT_M));
  const w = (z1 - z0) / n;
  const across = Array.from({ length: n * BUCKET.length + 1 }, (_, i) => {
    const [t, out, drop] = BUCKET[i % BUCKET.length];
    return { z: z0 + w * (Math.floor(i / BUCKET.length) + t), out, drop };
  });
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const tint = new THREE.Color(color);
  SHELL.forEach(([x, y, shade], j) => {
    const [xa, ya] = SHELL[Math.max(0, j - 1)];
    const [xb, yb] = SHELL[Math.min(SHELL.length - 1, j + 1)];
    const len = Math.hypot(xb - xa, yb - ya);
    for (const { z, out, drop } of across) {
      // Out from the shell is towards whoever sits on it
      const lift = j === 0 || j === SHELL.length - 1 ? 0 : out;
      pos.push(x - ((yb - ya) / len) * lift, y + ((xb - xa) / len) * lift - (j >= TOP ? drop : 0), z);
      const k = shade * (out < -0.01 ? 0.72 : 1);
      col.push(Math.min(1, tint.r * k), Math.min(1, tint.g * k), Math.min(1, tint.b * k));
    }
  });
  const row = across.length;
  for (let j = 0; j < SHELL.length - 1; j++) {
    for (let i = 0; i < row - 1; i++) {
      const a = j * row + i;
      idx.push(a, a + 1, a + row + 1, a, a + row + 1, a + row);
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shell.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  shell.setIndex(idx);
  shell.computeVertexNormals();
  const m = new THREE.Matrix4().makeScale(side, 1, 1).setPosition(0, FLOOR, 0);
  b.add('inside', shell, m);
  shell.dispose();

  // Its rear, which shows through the window from outside, its underside, and the two ends
  const under: Array<[number, number]> = [[1.345, 0.868], [1.345, 0.47], [1.3, 0.384], [0.905, 0.352]];
  const face = (q: THREE.Vector3[], tris: number[][], normal: THREE.Vector3, shade: number) => {
    const g = new THREE.BufferGeometry().setFromPoints(q);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(q.flatMap(() => normal.toArray()), 3));
    g.setIndex(tris.flat());
    b.add('inside', g, m, tint.clone().multiplyScalar(shade).getHex());
    g.dispose();
  };
  const [[x, high], [, low]] = under;
  face([v3(x, low, z0), v3(x, high, z0), v3(x, high, z1), v3(x, low, z1)], [[0, 1, 2], [0, 2, 3]], v3(1, 0, 0), 0.6);
  const [back, front] = [under[2], under[3]];
  face([v3(front[0], front[1], z0), v3(back[0], back[1], z0), v3(back[0], back[1], z1), v3(front[0], front[1], z1)], [[0, 1, 2], [0, 2, 3]], v3(0, -1, 0), 0.34);
  const outline = [...SHELL.map(([x, y], j) => new THREE.Vector2(x, y - (j >= TOP ? BUCKET[0][2] : 0))), ...under.slice(1, 3).map(([x, y]) => new THREE.Vector2(x, y))];
  const tris = THREE.ShapeUtils.triangulateShape(outline, []);
  const turned = THREE.ShapeUtils.isClockWise(outline);
  for (const [z, out] of [[z0, -1], [z1, 1]]) {
    face(outline.map((p) => v3(p.x, p.y, z)), tris.map(([p, q, r]) => ((out === 1) !== turned ? [p, q, r] : [p, r, q])), v3(0, 0, out), 0.8);
  }
  addPipe(b, pipe([v3(side * 0.94, FLOOR + 0.325, z0), v3(side * 0.94, FLOOR + 0.325, z1)], 0.02, 6, v3(1, 0, 0)));
  for (const z of [z0 + 0.3, z1 - 0.3]) b.box('inside', 0.42, 0.035, 0.03, at(side * 1.14, FLOOR + 0.335, z), STEEL);
}

/** The hoop beside a doorway: from the wall under the seat, out and up, over at head height and back to the wall. */
export function addHoop(b: GeoBatch, z: number, side: 1 | -1, help: boolean): void {
  const path = [v3(1.34, 0.325, 0), v3(0.84, 0.325, 0), v3(0.8, 0.7, 0), v3(0.9, 1.86, 0), v3(1.35, 1.86, 0)];
  const m = new THREE.Matrix4().makeScale(side, 1, 1).setPosition(0, FLOOR, z);
  addPipe(b, pipe(rounded(path, 0.2, 3), 0.018, 5, v3(0, 0, 1)), m);
  // The clear sheet in it, and its upper fixing
  const sheet = new THREE.ShapeGeometry(new THREE.Shape(
    [[1.345, 0.5], [0.87, 0.5], [0.85, 0.72], [0.925, 1.62], [0.99, 1.74], [1.345, 1.76]].map(([x, y]) => new THREE.Vector2(x, y))
  ));
  b.add('screen', sheet, m);
  sheet.dispose();
  for (const y of [0.62, 1.56]) b.box('inside', 0.05, 0.03, 0.03, at(side * (y < 1 ? 0.83 : 0.895), FLOOR + y, z), STEEL);
  if (!help) return;
  const note = printed('help', 0.2, 0.127);
  for (const turn of [0, Math.PI]) b.add('print', note, at(side * 1.12, FLOOR + 1.5, z, 0, turn).multiply(at(0, 0, 0.004)));
  note.dispose();
}

// --- Poles and rails ---------------------------------------------------------------------------------------

/** The pole in a doorway: one tube that opens into four strands at hand height and closes again. */
export function addStrandPole(b: GeoBatch, z: number): void {
  const upright = (y0: number, y1: number, r: number) => addPipe(b, pipe([v3(0, FLOOR + y0, z), v3(0, FLOOR + y1, z)], r, 8, v3(1, 0, 0)));
  upright(0, 0.9, 0.021);
  upright(1.84, 2.03, 0.021);
  upright(0, 0.03, 0.045);
  const bow: Array<[number, number]> = [[0.012, 0.86], [0.028, 0.95], [0.072, 1.05], [0.084, 1.18], [0.084, 1.6], [0.07, 1.72], [0.026, 1.81], [0.012, 1.88]];
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    addPipe(b, pipe(bow.map(([r, y]) => v3(c * r, FLOOR + y, z + s * r)), 0.0115, 4, v3(-s, 0, c)));
  }
  addHanger(b, 0, z, CEILING);
}

/** One hand strap: a soft triangle on a short grey spring. */
function strapRing(color: number): THREE.BufferGeometry {
  const ring = [v3(0.022, -0.128, 0), v3(0.068, -0.212, 0), v3(0.05, -0.238, 0), v3(-0.05, -0.238, 0), v3(-0.068, -0.212, 0), v3(-0.022, -0.128, 0)];
  return pipe(ring, 0.0115, 3, v3(0, 0, 1), true, color);
}

/** A rail over both sides of the aisle, joined across at its ends, with its hangers and hand straps. */
export function addRailLoop(b: GeoBatch, z0: number, z1: number, color: number): void {
  const y = FLOOR + RAIL.y;
  const corners = [v3(-RAIL.x, y, z0), v3(RAIL.x, y, z0), v3(RAIL.x, y, z1), v3(-RAIL.x, y, z1)];
  addPipe(b, pipe(rounded(corners, 0.16, 3, true), 0.017, 5, v3(0, 1, 0), true));
  const spans = Math.max(1, Math.round((z1 - z0 - 0.5) / 1.9));
  const ring = strapRing(color);
  const spring = pipe([v3(0, -0.13, 0), v3(0, 0.018, 0)], 0.011, 3, v3(1, 0, 0), false, 0xa9b0b2);
  const straps = Math.max(1, Math.floor((z1 - z0 - 0.5) / 0.42));
  for (const side of [1, -1]) {
    for (let i = 0; i <= spans; i++) addHanger(b, side * RAIL.x, z0 + 0.25 + ((z1 - z0 - 0.5) * i) / spans, RAIL.y);
    for (let i = 0; i < straps; i++) {
      const z = z0 + 0.25 + ((z1 - z0 - 0.5) * (i + 0.5)) / straps;
      // None hangs quite like the next
      const m = at(side * RAIL.x, y, z, 0, 0.75 * side + Math.sin(z * 7.3) * 0.28, Math.sin(z * 4.1) * 0.05);
      b.add('inside', ring, m);
      b.add('inside', spring, m);
    }
  }
  ring.dispose();
  spring.dispose();
}

// --- Floor and ceiling -------------------------------------------------------------------------------------

/** Across the floor: [from the middle, colour, shade]. A dark aisle between two light bands, dim under the seats. */
const BANDS: Array<[number, number, number]> = [
  [-1.37, 0xb9bebf, 0.5], [-0.95, 0xb9bebf, 0.9], [-0.66, 0xb9bebf, 1], [-0.66, 0x767c81, 1], [0.66, 0x767c81, 1], [0.66, 0xb9bebf, 1], [0.95, 0xb9bebf, 0.9], [1.37, 0xb9bebf, 0.5],
];

export function addFloor(b: GeoBatch, z0: number, z1: number): void {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const quad = (i: number, xa: number, xb: number, ua: number, ub: number, za: number, zb: number) => {
    const from = pos.length / 3;
    const [x0, tint, s0] = BANDS[i];
    const [x1, , s1] = BANDS[i + 1];
    for (const [x, z, u, v] of [[xa, za, ua, 0], [xa, zb, ua, (zb - za) / TILE.m], [xb, zb, ub, (zb - za) / TILE.m], [xb, za, ub, 0]]) {
      pos.push(x, FLOOR, z);
      uv.push(...spot('floor', u, v, TILE.margin));
      c.setHex(tint).multiplyScalar(s0 + ((s1 - s0) * (x - x0)) / (x1 - x0));
      col.push(c.r, c.g, c.b);
    }
    idx.push(from, from + 1, from + 2, from, from + 2, from + 3);
  };
  for (let z = z0; z < z1 - 1e-4; z += TILE.m) {
    const end = Math.min(z1, z + TILE.m);
    for (let i = 0; i < BANDS.length - 1; i++) {
      const [x0, x1] = [BANDS[i][0], BANDS[i + 1][0]];
      if (x1 - x0 < 1e-4) continue;
      // The aisle is wider than a tile
      const cuts = x1 - x0 > TILE.m ? [x0, 0, x1] : [x0, x1];
      for (let k = 0; k < cuts.length - 1; k++) quad(i, cuts[k], cuts[k + 1], 0, (cuts[k + 1] - cuts[k]) / TILE.m, z, end);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  b.add('print', g);
  g.dispose();
}

/** The air slots beside the lights, and the joints between the ceiling panels. */
export function addCeilingLines(b: GeoBatch, z0: number, z1: number): void {
  const n = Math.round((z1 - z0) / 2.4);
  const len = (z1 - z0) / n;
  const slot = printed('grille', len - 0.02, 0.055);
  const joint = new THREE.PlaneGeometry(0.9, 0.012);
  const under = FLOOR + CEILING - 0.004;
  for (let i = 0; i < n; i++) {
    const z = z0 + len * (i + 0.5);
    for (const side of [1, -1]) b.add('print', slot, at(side * 0.5, under, z, Math.PI / 2, 0, Math.PI / 2));
    if (i > 0) b.add('inside', joint, at(0, under, z - len / 2, Math.PI / 2), 0x8c9394);
  }
  slot.dispose();
  joint.dispose();
}

/** The printed pieces lie on the sheet and the plain ones on its white corner, so both can be drawn in one go. */
export function joinPrints(set: Map<string, THREE.BufferGeometry>): Map<string, THREE.BufferGeometry> {
  const plain = set.get('inside');
  if (plain) plainUv(plain);
  const print = set.get('print');
  if (!print) return set;
  set.delete('print');
  const both = new GeoBatch();
  for (const g of [plain, print]) if (g) both.add('inside', g);
  plain?.dispose();
  print.dispose();
  return set.set('inside', both.geometries(true).get('inside')!);
}
