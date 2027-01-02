// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Builds the front row beside a line from its plan: each building on its own outline, with the
 * floors, colours, roof and details that were noted for it. Trains run about 13 m up, so roofs and
 * upper floors get as much care as shopfronts.
 *
 * Everything goes into two batches that share one layered texture: `mass` for walls and roofs, which
 * throw shadows, and `trim` for thin and pierced parts, which do not. Boards go into a third.
 */
import * as THREE from 'three';
import { BALCONY_M, hoardingBoard, type FrontBuilding, type FrontEdge, type FrontGround, type FrontThing } from './frontagePlan';
import { AD_COUNT, FRONT_LAYER, FRONT_REPEAT, boardText, type LayerName, type Lettering } from './frontageTextures';
import { seededRandom } from './vegRandom';

export type RGB = readonly [number, number, number];
type V3 = readonly [number, number, number];

const tmp = new THREE.Color();
/** Linear colour of a #rrggbb string; anything else gives the fallback. */
export function rgb(hex: string | undefined, fallback = '#e6dfd0'): RGB {
  tmp.set(/^#[0-9a-f]{6}$/i.test(hex ?? '') ? hex! : fallback);
  return [tmp.r, tmp.g, tmp.b];
}
const mul = (c: RGB, k: number): RGB => [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const WHITE: RGB = [1, 1, 1];
const TRIM = rgb('#e9e5da');
const CONCRETE = rgb('#b4b0a6');
const STEEL = rgb('#6c7479');
const INK = rgb('#1b1e21');

export class Batch {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  /** Texture layer, and a number that tells one window from the next. */
  readonly look: number[] = [];
  readonly idx: number[] = [];
  /** Height of the ground below each corner, where the ground is not level. */
  readonly foot: number[] = [];

  /** Stands everything added since the last call on the ground, whose height `groundAt` gives. */
  raise(groundAt: (x: number, z: number) => number, footings?: number): void {
    for (let v = this.foot.length; v * 3 < this.pos.length; v++) {
      const y = groundAt(this.pos[v * 3], this.pos[v * 3 + 2]);
      this.foot.push(y);
      // Walls run down to the lowest corner of the plot
      this.pos[v * 3 + 1] = footings !== undefined && this.pos[v * 3 + 1] < 0.001 ? footings : this.pos[v * 3 + 1] + y;
    }
  }

  /** Corners counter-clockwise from outside. `uvs` are u0, v0, u1, v1 for a panel. */
  quad(a: V3, b: V3, c: V3, d: V3, layer: number, colour: RGB, uvs: readonly [number, number, number, number], id = 0): void {
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-6) return;
    nx /= l;
    ny /= l;
    nz /= l;
    const base = this.pos.length / 3;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    for (let i = 0; i < 4; i++) {
      this.nor.push(nx, ny, nz);
      this.col.push(colour[0], colour[1], colour[2]);
      this.look.push(layer, id);
    }
    const [u0, v0, u1, v1] = uvs;
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  geometry(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(this.nor, (v) => Math.round(v * 127)), 3, true));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(Uint8Array.from(this.col, (v) => Math.round(Math.sqrt(v) * 255)), 3, true));
    g.setAttribute('look', new THREE.Float32BufferAttribute(this.look, 2));
    if (this.foot.length) g.setAttribute('foot', new THREE.Float32BufferAttribute(this.foot, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export interface FrontBatches {
  mass: Batch;
  trim: Batch;
  boards: Batch;
}

/** A frame on a wall: `u` along it, `y` up, `o` outwards. */
interface Face {
  x: number;
  z: number;
  ux: number;
  uz: number;
  len: number;
  /** 1 where it looks straight at the road, -1 where it looks away. */
  toRoad: number;
}

const point = (f: Face, u: number, y: number, o: number): V3 => [f.x + f.ux * u - f.uz * o, y, f.z + f.uz * u + f.ux * o];

/** Texture coordinates for a panel `w` by `h` metres; layers that do not tile are stretched over it. */
function cover(layer: LayerName, w: number, h: number, u = 0, v = 0): [number, number, number, number] {
  const rep = FRONT_REPEAT[layer];
  return rep ? [u / rep, v / rep, (u + w) / rep, (v + h) / rep] : [0, 0, 1, 1];
}

let nextId = 1;
const freshId = (): number => (nextId = (nextId % 4093) + 1);

function panel(b: Batch, f: Face, u0: number, u1: number, y0: number, y1: number, o: number, layer: LayerName, colour: RGB, uvs?: [number, number, number, number]): void {
  if (u1 - u0 < 0.02 || y1 - y0 < 0.02) return;
  b.quad(point(f, u0, y0, o), point(f, u1, y0, o), point(f, u1, y1, o), point(f, u0, y1, o), FRONT_LAYER[layer], colour, uvs ?? cover(layer, u1 - u0, y1 - y0, u0, y0), freshId());
}

/** The same from both sides, for railings and gates. */
function pierced(b: Batch, f: Face, u0: number, u1: number, y0: number, y1: number, o: number, layer: LayerName, colour: RGB): void {
  const uvs: [number, number, number, number] = layer === 'rail' ? [0, 0, (u1 - u0) / 1.2, 1] : cover(layer, u1 - u0, y1 - y0);
  panel(b, f, u0, u1, y0, y1, o, layer, colour, uvs);
  b.quad(point(f, u1, y0, o), point(f, u0, y0, o), point(f, u0, y1, o), point(f, u1, y1, o), FRONT_LAYER[layer], colour, uvs, freshId());
}

/** Box in the frame of a wall. `skip` names faces to leave out: f(ront) k (back) l r t u(nderside). */
function box(b: Batch, f: Face, u0: number, u1: number, y0: number, y1: number, o0: number, o1: number, layer: LayerName, colour: RGB, skip = 'k'): void {
  const L = FRONT_LAYER[layer];
  const [w, h, d] = [u1 - u0, y1 - y0, o1 - o0];
  const P = (u: number, y: number, o: number): V3 => point(f, u, y, o);
  if (!skip.includes('f')) b.quad(P(u0, y0, o1), P(u1, y0, o1), P(u1, y1, o1), P(u0, y1, o1), L, colour, cover(layer, w, h));
  if (!skip.includes('k')) b.quad(P(u1, y0, o0), P(u0, y0, o0), P(u0, y1, o0), P(u1, y1, o0), L, colour, cover(layer, w, h));
  if (!skip.includes('r')) b.quad(P(u1, y0, o1), P(u1, y0, o0), P(u1, y1, o0), P(u1, y1, o1), L, colour, cover(layer, d, h));
  if (!skip.includes('l')) b.quad(P(u0, y0, o0), P(u0, y0, o1), P(u0, y1, o1), P(u0, y1, o0), L, colour, cover(layer, d, h));
  if (!skip.includes('t')) b.quad(P(u0, y1, o1), P(u1, y1, o1), P(u1, y1, o0), P(u0, y1, o0), L, colour, cover(layer, w, d));
  if (!skip.includes('u')) b.quad(P(u0, y0, o0), P(u1, y0, o0), P(u1, y0, o1), P(u0, y0, o1), L, mul(colour, 0.8), cover(layer, w, d));
}

/** Upright cylinder, or a cone or drum with different radii. */
function drum(b: Batch, x: number, y0: number, y1: number, z: number, r0: number, r1: number, layer: LayerName, colour: RGB, sides = 10, cap = true): void {
  const L = FRONT_LAYER[layer];
  for (let i = 0; i < sides; i++) {
    const [a, c] = [(-i / sides) * Math.PI * 2, (-(i + 1) / sides) * Math.PI * 2];
    const p = (t: number, r: number, y: number): V3 => [x + Math.cos(t) * r, y, z + Math.sin(t) * r];
    const top0 = p(a, r1, y1);
    b.quad(p(a, r0, y0), p(c, r0, y0), r1 < 0.02 ? top0 : p(c, r1, y1), top0, L, colour, [i * 0.2, 0, i * 0.2 + 0.2, (y1 - y0) * 0.25]);
    if (cap && r1 > 0.02) b.quad([x, y1, z], p(a, r1, y1), p(c, r1, y1), [x, y1, z], L, mul(colour, 0.92), [0, 0, 0.2, 0.2]);
  }
}

function dome(b: Batch, x: number, y: number, z: number, r: number, layer: LayerName, colour: RGB, tall = 1): void {
  const rings = 5;
  for (let i = 0; i < rings; i++) {
    const [a, c] = [(i / rings) * 1.52, ((i + 1) / rings) * 1.52];
    drum(b, x, y + Math.sin(a) * r * tall, y + Math.sin(c) * r * tall, z, Math.cos(a) * r, Math.cos(c) * r, layer, colour, 14, false);
  }
}

// --- Outlines -----------------------------------------------------------------------------------------

function facesOf(flat: readonly number[], toRoad: readonly [number, number]): Face[] {
  const n = flat.length / 2;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1];
  }
  const out: Face[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [p, q] = area > 0 ? [j, i] : [i, j];
    const [ax, az, bx, bz] = [flat[p * 2], flat[p * 2 + 1], flat[q * 2], flat[q * 2 + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.25) continue;
    const [ux, uz] = [(bx - ax) / len, (bz - az) / len];
    out.push({ x: ax, z: az, ux, uz, len, toRoad: -uz * toRoad[0] + ux * toRoad[1] });
  }
  return out;
}

/** Smallest rectangle around the outline, as the face of its long side seen from the road. */
interface Rect {
  face: Face;
  w: number;
  d: number;
  /** How much of the rectangle the outline fills. */
  fill: number;
}
function rectOf(flat: readonly number[], faces: readonly Face[]): Rect {
  const n = flat.length / 2;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1];
  }
  let best: Rect | null = null;
  for (const f of faces) {
    if (f.len < 2) continue;
    let [u0, u1, o0, o1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      const [dx, dz] = [flat[i * 2] - f.x, flat[i * 2 + 1] - f.z];
      const u = dx * f.ux + dz * f.uz;
      const o = -dx * f.uz + dz * f.ux;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      o0 = Math.min(o0, o);
      o1 = Math.max(o1, o);
    }
    const [w, d] = [u1 - u0, o1 - o0];
    // Of rectangles about as small, the one that looks at the road
    const cost = w * d * (1.06 - 0.06 * f.toRoad);
    if (best && cost >= best.w * best.d * (1.06 - 0.06 * best.face.toRoad)) continue;
    const [x, , z] = point(f, u0, 0, o1);
    best = { face: { x, z, ux: f.ux, uz: f.uz, len: w, toRoad: f.toRoad }, w, d, fill: Math.abs(area / 2) / (w * d) };
  }
  if (best) return best;
  const f = faces[0];
  return { face: f, w: f.len, d: 1, fill: 0 };
}

function flatRoof(b: Batch, flat: readonly number[], y: number, layer: LayerName, colour: RGB, rise?: (x: number, z: number) => number): void {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < flat.length; i += 2) pts.push(new THREE.Vector2(flat[i], flat[i + 1]));
  const rep = FRONT_REPEAT[layer] ?? 4;
  const L = FRONT_LAYER[layer];
  const base = b.pos.length / 3;
  for (const p of pts) {
    b.pos.push(p.x, y + (rise?.(p.x, p.y) ?? 0), p.y);
    b.nor.push(0, 1, 0);
    b.col.push(colour[0], colour[1], colour[2]);
    b.look.push(L, 0);
    b.uv.push(p.x / rep, p.y / rep);
  }
  const cross = (i: number, j: number, k: number): number => (pts[j].x - pts[i].x) * (pts[k].y - pts[i].y) - (pts[k].x - pts[i].x) * (pts[j].y - pts[i].y);
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(pts, [])) {
    // With z to the south, clockwise on the map faces up
    if (cross(i, j, k) > 0) b.idx.push(base + i, base + k, base + j);
    else b.idx.push(base + i, base + j, base + k);
  }
}

/** Two slopes over a rectangle with the ridge along its longer side; `hip` slopes the ends as well. */
function ridgeRoof(b: Batch, r: Rect, y: number, over: number, pitch: number, layer: LayerName, colour: RGB, hip: boolean, gable: RGB | null, under: boolean): number {
  // Turn the frame so that u runs along the ridge
  let f = r.face;
  let [w, d] = [r.w, r.d];
  if (d > w) {
    const [x, , z] = point(f, w, 0, 0);
    f = { x, z, ux: f.uz, uz: -f.ux, len: d, toRoad: 0 };
    // Its outside is now the right-hand end of the first front
    [w, d] = [d, w];
  }
  const L = FRONT_LAYER[layer];
  const half = d / 2 + over;
  const rise = half * pitch;
  const e = y - over * pitch * 0.4;
  const top = e + rise;
  const slope = Math.hypot(half, rise);
  const rep = FRONT_REPEAT[layer] ?? 3;
  const inset = hip ? Math.min(w / 2 + over - 0.05, half) : 0;
  const P = (u: number, yy: number, o: number): V3 => point(f, u, yy, o);
  const [u0, u1, m] = [-over, w + over, -d / 2];
  const uv = (len: number): [number, number, number, number] => [0, 0, len / rep, slope / rep];
  const wide = u1 - u0;
  b.quad(P(u0, e, over), P(u1, e, over), P(u1 - inset, top, m), P(u0 + inset, top, m), L, colour, uv(wide));
  b.quad(P(u1, e, -d - over), P(u0, e, -d - over), P(u0 + inset, top, m), P(u1 - inset, top, m), L, mul(colour, 0.95), uv(wide));
  if (hip) {
    b.quad(P(u1, e, over), P(u1, e, -d - over), P(u1 - inset, top, m), P(u1 - inset, top, m), L, mul(colour, 0.97), uv(half * 2));
    b.quad(P(u0, e, -d - over), P(u0, e, over), P(u0 + inset, top, m), P(u0 + inset, top, m), L, mul(colour, 0.97), uv(half * 2));
  } else if (gable) {
    const g = FRONT_LAYER.plaster;
    b.quad(P(w, y, 0), P(w, y, -d), P(w, top - over * pitch * 0.4, m), P(w, top - over * pitch * 0.4, m), g, gable, [0, 0, d / 4, 1]);
    b.quad(P(0, y, -d), P(0, y, 0), P(0, top - over * pitch * 0.4, m), P(0, top - over * pitch * 0.4, m), g, gable, [0, 0, d / 4, 1]);
  }
  if (under) {
    const dark = mul(colour, 0.4);
    b.quad(P(u1, e - 0.04, over), P(u0, e - 0.04, over), P(u0 + inset, top - 0.04, m), P(u1 - inset, top - 0.04, m), L, dark, uv(wide));
    b.quad(P(u0, e - 0.04, -d - over), P(u1, e - 0.04, -d - over), P(u1 - inset, top - 0.04, m), P(u0 + inset, top - 0.04, m), L, dark, uv(wide));
  }
  return top;
}

// --- Buildings ----------------------------------------------------------------------------------------

const SHEETS = ['#7f97a8', '#4f7f9f', '#8d9a93', '#9b5a48', '#b4b8b6', '#5c8a72', '#86898b', '#a8462f'].map((h) => rgb(h));
const TILES = ['#a5482c', '#96402a', '#8a4632', '#b1573a', '#7c3d2e'].map((h) => rgb(h));
const TANKS = ['#15181b', '#15181b', '#e9ecec', '#2a5d92', '#d8c14a'].map((h) => rgb(h));
const GLASS = ['#5f8798', '#6d93a0', '#54727f', '#7fa39c', '#4b6472'].map((h) => rgb(h));
const BOARDS = ['#b3261e', '#0b6e4f', '#1d4e89', '#f2b705', '#e9e4d4', '#7a1f3d', '#d9480f', '#f4f4f0', '#343a40', '#5b2f86'].map((h) => rgb(h));

/** A board with words on it, lit from behind at night. Keeps the shape of the letters. */
function board(out: FrontBatches, f: Face, u0: number, u1: number, y0: number, y1: number, o: number, colour: RGB, text: string, letters: Lettering, depth = 0.12): void {
  const [w, h] = [u1 - u0, y1 - y0];
  if (w < 0.6 || h < 0.25) return;
  box(out.trim, f, u0, u1, y0, y1, o - depth, o - 0.015, 'flat', mul(colour, 0.55));
  const at = letters.find(text);
  out.boards.quad(point(f, u0, y0, o), point(f, u1, y0, o), point(f, u1, y1, o), point(f, u0, y1, o), 0, colour, [0, 0, 0, 0]);
  if (!at) return;
  let lh = h * 0.84;
  let lw = lh * at.aspect;
  if (lw > w * 0.94) {
    lh *= (w * 0.94) / lw;
    lw = w * 0.94;
  }
  const [mu, my] = [(u0 + u1) / 2, (y0 + y1) / 2];
  const q = (u: number, y: number): V3 => point(f, u, y, o + 0.03);
  out.boards.quad(q(mu - lw / 2, my - lh / 2), q(mu + lw / 2, my - lh / 2), q(mu + lw / 2, my + lh / 2), q(mu - lw / 2, my + lh / 2), 1, colour, [at.u0, at.v0, at.u1, at.v1]);
}

/** Cut-out letters on a wall, without a board. */
function lettersOn(out: FrontBatches, f: Face, mid: number, y: number, maxW: number, h: number, ink: RGB, text: string, letters: Lettering, o: number): void {
  const at = letters.find(text);
  if (!at) return;
  const lh = Math.min(h, maxW / at.aspect);
  const lw = lh * at.aspect;
  const q = (u: number, yy: number): V3 => point(f, u, yy, o);
  out.boards.quad(q(mid - lw / 2, y), q(mid + lw / 2, y), q(mid + lw / 2, y + lh), q(mid - lw / 2, y + lh), 2, ink, [at.u0, at.v0, at.u1, at.v1]);
}

export function buildFrontBuilding(out: FrontBatches, b: FrontBuilding, letters: Lettering): void {
  const { look, h, floors } = b;
  const { mass, trim } = out;
  const rnd = seededRandom(Math.floor(b.seed * 1e9) + 17);
  const g = new Set(look.g);
  const t = look.t;
  const faces = facesOf(b.flat, b.toRoad);
  if (!faces.length) return;
  const rect = rectOf(b.flat, faces);
  const wall = mul(rgb(look.w), 0.96 + 0.06 * rnd());
  const accent = rgb(look.x, '#8a5a44');
  const glassTint = GLASS[Math.floor(rnd() * GLASS.length)];
  const name = (look.n ?? '').toUpperCase();
  // The wall that carries the name and the entrance
  const main = faces.reduce((a, f) => (f.toRoad * Math.min(f.len, 14) > a.toRoad * Math.min(a.len, 14) ? f : a));

  if (t === 'petrol') return petrol(out, b, rect, accent, letters, rnd);
  if (t === 'site') return frameOnly(out, b, faces, rnd);
  if (t === 'walkway') return walkway(out, rect, h, wall, accent);

  const shopLike = t === 'shops' || t === 'mixed' || t === 'stall' || (t === 'other' && look.trade !== undefined && look.trade !== '');
  const glassy = t === 'glass' || t === 'showroom' || t === 'mall';
  const groundH = floors > 1 ? h - (floors - 1) * (t === 'house' ? 3.1 : t === 'glass' || t === 'mall' ? 3.7 : 3.25) : h;
  const storey = floors > 1 ? (h - groundH) / (floors - 1) : 0;
  const skin: LayerName = t === 'shed' ? 'plaster' : t === 'glass' || (glassy && rnd() < 0.6) ? 'cladding' : 'plaster';

  for (const f of faces) {
    panel(mass, f, 0, f.len, 0, h, 0, skin, f === main ? wall : mul(wall, 0.97));
    if (f.toRoad < -0.45 || f.len < 1.8) continue;
    const front = f.toRoad > 0.55;
    dressWall(f, front);
  }

  function windowRow(f: Face, y: number, front: boolean, k: number): void {
    const bay = t === 'house' ? 3.4 : t === 'hotel' || t === 'hospital' || t === 'flats' ? 3.1 : 3.3;
    const n = Math.max(1, Math.floor(f.len / bay));
    const w = f.len / n;
    const wide = t === 'office' || t === 'hospital' || t === 'hotel' ? 1.9 : 1.55;
    const kind: LayerName = t === 'house' || t === 'temple' ? 'window' : t === 'school' ? 'window' : 'slider';
    const deep = front && (g.has('balcony') || t === 'flats');
    for (let i = 0; i < n; i++) {
      const mid = (i + 0.5) * w;
      const seed = Math.floor(b.seed * 97 + i) % (t === 'flats' ? 2 : 3);
      if (deep && seed === 0 && w > 2.4) {
        // Balcony with its door
        const half = Math.min(w / 2 - 0.12, 1.6);
        panel(trim, f, mid - half * 0.8, mid + half * 0.8, y + 0.05, y + 2.3, 0.03, 'slider', WHITE);
        box(mass, f, mid - half, mid + half, y - 0.14, y + 0.02, 0, BALCONY_M, 'plaster', mix(wall, TRIM, 0.5));
        if (b.seed < 0.5) box(trim, f, mid - half, mid + half, y, y + 0.95, BALCONY_M - 0.12, BALCONY_M, 'plaster', g.has('bands') ? accent : mix(wall, accent, 0.3), '');
        else pierced(trim, f, mid - half, mid + half, y + 0.02, y + 1, BALCONY_M - 0.05, 'rail', STEEL);
        continue;
      }
      if (!front && (i + k) % 2 === 1 && t !== 'hotel' && t !== 'hospital') continue;
      const ww = Math.min(wide, w - 0.5);
      if (ww < 0.5) continue;
      const small = !front && (i + k) % 3 === 0;
      const [wh, y0] = small ? [0.6, y + 1.7] : [1.35, y + 0.95];
      panel(trim, f, mid - (small ? 0.4 : ww / 2), mid + (small ? 0.4 : ww / 2), y0, y0 + wh, 0.03, small ? 'louvre' : kind, WHITE);
      if (front && !g.has('bands') && t !== 'hotel') box(trim, f, mid - ww / 2 - 0.2, mid + ww / 2 + 0.2, y0 + wh + 0.08, y0 + wh + 0.17, 0, 0.5, 'plaster', mix(wall, TRIM, 0.6));
      if ((g.has('acs') && rnd() < 0.5) || (rnd() < 0.1 && t !== 'house')) {
        const at = mid + ww / 2 + 0.05;
        if (at + 0.85 < f.len) box(trim, f, at, at + 0.82, y + 0.25, y + 0.85, 0.08, 0.42, 'louvre', TRIM, '');
      }
    }
  }

  function groundFloor(f: Face): void {
    const top = Math.min(3.1, groundH - 0.75);
    if (t === 'stall') {
      panel(trim, f, 0.15, f.len - 0.15, 0.9, 2.2, 0.03, 'shopfront', WHITE);
      box(trim, f, 0, f.len, 2.25, 2.33, 0, 1.3, 'sheet', accent, 'k');
      return;
    }
    if (shopLike) {
      const n = Math.max(1, Math.round(f.len / 3.5));
      const w = f.len / n;
      for (let i = 0; i < n; i++) {
        const [a, c] = [i * w + 0.16, (i + 1) * w - 0.16];
        const roll = rnd();
        const kind: LayerName = roll < 0.24 ? 'shutter' : roll < 0.5 ? 'shopfront' : roll < 0.72 ? 'office' : roll < 0.88 ? 'clothes' : 'glazing';
        panel(trim, f, a, c, 0.18, top, 0.04, kind, kind === 'shutter' ? mix(WHITE, accent, roll < 0.1 ? 0.6 : 0.08) : WHITE);
        box(trim, f, i * w - 0.14, i * w + 0.14, 0, top + 0.1, 0, 0.14, 'plaster', mix(wall, TRIM, 0.4));
      }
      box(trim, f, f.len - 0.14, f.len + 0.14, 0, top + 0.1, 0, 0.14, 'plaster', mix(wall, TRIM, 0.4));
      box(mass, f, -0.05, f.len + 0.05, 0, 0.18, 0, 0.9, 'paving', TRIM);
      if (g.has('awning')) {
        // Sheet on brackets, sloping to the street
        const [y0, y1, o] = [top - 0.25, top + 0.25, 1.9];
        const c = SHEETS[Math.floor(b.seed * 31) % SHEETS.length];
        trim.quad(point(f, 0, y0, o), point(f, f.len, y0, o), point(f, f.len, y1, 0.05), point(f, 0, y1, 0.05), FRONT_LAYER.sheet, c, [0, 0, f.len / 2.4, 0.8]);
        trim.quad(point(f, f.len, y0 - 0.04, o), point(f, 0, y0 - 0.04, o), point(f, 0, y1 - 0.04, 0.05), point(f, f.len, y1 - 0.04, 0.05), FRONT_LAYER.sheet, mul(c, 0.45), [0, 0, f.len / 2.4, 0.8]);
      } else box(mass, f, 0, f.len, top + 0.06, top + 0.18, 0, 1.05, 'plaster', mix(wall, CONCRETE, 0.5));
      shopBoards(f, top + 0.24, Math.min(top + 1.3, groundH + (floors > 1 ? 0.55 : 0.5)));
      return;
    }
    if (glassy || t === 'hotel' || t === 'office' || t === 'hospital' || t === 'hall') {
      const high = Math.min(groundH - 0.7, glassy ? 4 : 2.9);
      const n = Math.max(1, Math.round(f.len / 3.2));
      const w = f.len / n;
      for (let i = 0; i < n; i++) {
        const solid = !glassy && !g.has('glassbay') && i % 3 === 1;
        if (solid) panel(trim, f, i * w + 0.5, (i + 1) * w - 0.5, 1, 2.5, 0.03, 'slider', WHITE);
        else panel(trim, f, i * w + 0.1, (i + 1) * w - 0.1, 0.12, high, 0.04, 'office', WHITE);
      }
      // Porch over the entrance
      const pw = Math.min(f.len * 0.6, 8);
      if (f === main && t !== 'showroom') {
        const m = f.len / 2;
        box(mass, f, m - pw / 2, m + pw / 2, high + 0.1, high + 0.5, 0, 3, 'plaster', mix(accent, TRIM, 0.35), 'k');
        for (const u of [m - pw / 2 + 0.3, m + pw / 2 - 0.3]) box(trim, f, u - 0.17, u + 0.17, 0, high + 0.1, 2.4, 2.74, 'plaster', TRIM, 'tu');
      }
      if (t === 'showroom' || (look.trade && !name)) {
        const y = Math.min(high + 0.15, h - 1.2);
        board(out, f, 0.1, f.len - 0.1, y, y + 1.1, 0.24, accent, f === main ? boardText(look.trade, 0, rnd()) : '', letters);
      }
      return;
    }
    if (t === 'shed') {
      const n = Math.max(1, Math.round(f.len / 6));
      const w = f.len / n;
      const high = Math.min(groundH - 1.2, 4);
      for (let i = 0; i < n; i++) {
        panel(trim, f, i * w + 0.5, (i + 1) * w - 0.5, 0, high, 0.04, g.has('glassbay') ? 'office' : rnd() < 0.7 ? 'shutter' : 'dark', WHITE);
      }
      panel(trim, f, 0, f.len, high + 0.1, h, 0.05, 'sheet', mix(WHITE, accent, 0.25));
      if (g.has('sign') || look.trade) board(out, f, f.len * 0.12, f.len * 0.88, h - 1.1, h, 0.26, accent, boardText(look.trade, 0, rnd()), letters);
      return;
    }
    // Houses, schools and the rest: a door and windows
    const m = f.len / 2;
    panel(trim, f, m - 0.6, m + 0.6, 0.3, 2.45, 0.04, 'door', WHITE);
    windowRow({ ...f, len: Math.max(1.5, m - 1) }, 0.1, true, 0);
    const [x, , z] = point(f, m + 1, 0, 0);
    windowRow({ ...f, x, z, len: Math.max(1.5, m - 1) }, 0.1, true, 1);
    if (f === main && (t === 'house' || t === 'temple' || t === 'other') && f.len > 5) {
      const pw = Math.min(f.len * 0.5, 4.5);
      box(mass, f, m - pw / 2, m + pw / 2, 2.75, 2.95, 0, 2.6, 'plaster', mix(wall, TRIM, 0.4));
      for (const u of [m - pw / 2 + 0.2, m + pw / 2 - 0.2]) box(trim, f, u - 0.15, u + 0.15, 0, 2.75, 2.2, 2.5, 'plaster', TRIM, 'tu');
      box(mass, f, m - pw / 2, m + pw / 2, 0, 0.3, 0, 2.6, 'pavers', TRIM);
    }
  }

  function shopBoards(f: Face, y0: number, y1: number): void {
    const n = Math.max(1, Math.round(f.len / (look.trade && !look.trade.includes(',') ? 9 : 5)));
    const w = f.len / n;
    for (let i = 0; i < n; i++) {
      if (i > 0 && rnd() < 0.12) continue;
      const c = i === 0 ? accent : BOARDS[Math.floor(rnd() * BOARDS.length)];
      const lift = i % 2 ? 0.1 * rnd() : 0;
      board(out, f, i * w + 0.08, (i + 1) * w - 0.08, y0 + lift, y1, 0.3 + 0.1 * rnd(), c, boardText(look.trade, i, rnd()), letters);
    }
  }

  function dressWall(f: Face, front: boolean): void {
    const street = front || (f.toRoad > 0.2 && f.len > 5);
    if (t === 'church' || t === 'mosque') {
      const n = Math.max(1, Math.floor(f.len / 3.6));
      for (let i = 0; i < n; i++) {
        const m = ((i + 0.5) * f.len) / n;
        if (t === 'church') panel(trim, f, m - 0.75, m + 0.75, 1, Math.min(h - 0.8, 4.2), 0.04, 'archwin', WHITE);
        else {
          // A mosque has prayer halls one above the other, each with its row of arches
          for (let k = 0; k < floors; k++) {
            const y = k ? groundH + (k - 1) * storey : 0;
            panel(trim, f, m - 0.75, m + 0.75, y + 0.7, y + (k ? storey : groundH) - 0.4, 0.04, 'archwin', WHITE);
          }
        }
        box(trim, f, m - (0.5 * f.len) / n - 0.15, m - (0.5 * f.len) / n + 0.15, 0, h, 0, 0.25, 'plaster', mix(accent, TRIM, 0.6), 'ku');
      }
      if (t === 'mosque') {
        for (let k = 1; k < floors; k++) {
          const y = groundH + (k - 1) * storey;
          box(trim, f, 0, f.len, y - 0.1, y + 0.12, 0, 0.32, 'plaster', mix(accent, TRIM, 0.6));
        }
      }
      if (f === main) panel(trim, f, f.len / 2 - 1.1, f.len / 2 + 1.1, 0.1, 3, 0.06, 'door', WHITE);
      return;
    }
    if (street) groundFloor(f);
    else if (f.len > 4) windowRow(f, 0.2, false, 0);

    for (let k = 1; k < floors; k++) {
      const y = groundH + (k - 1) * storey;
      if (street && glassy && !(t === 'showroom' && !g.has('glassbay') && rnd() < 0.3)) {
        panel(trim, f, 0.25, f.len - 0.25, y + 0.35, y + storey - 0.1, 0.04, 'curtain', glassTint, [0, 0, Math.max(1, Math.round(f.len / 4)), 1]);
      } else if (street && t === 'office' && !g.has('balcony')) {
        panel(trim, f, 0.2, f.len - 0.2, y, y + storey, 0.03, 'ribbon', mix(wall, WHITE, 0.3), [0, 0, Math.max(1, Math.round(f.len / 5)), 1]);
      } else if (street && g.has('glassbay')) {
        const [a, c] = [f.len * 0.3, f.len * 0.7];
        panel(trim, f, a, c, y + 0.1, y + storey, 0.05, 'curtain', glassTint, [0, 0, Math.max(1, Math.round((c - a) / 4)), 1]);
        for (const [o, len] of [[0, a], [c, f.len - c]]) {
          const [x, , z] = point(f, o, 0, 0);
          if (len > 1.8) windowRow({ ...f, x, z, len }, y, true, k);
        }
      } else windowRow(f, y, street, k);
      if (street && g.has('bands')) box(mass, f, -0.05, f.len + 0.05, y - 0.16, y + 0.12, 0, 0.55, 'plaster', mix(accent, TRIM, rnd() < 0.5 ? 0.2 : 0.75));
      else if (!street && f.len > 3) box(trim, f, 0, f.len, y - 0.05, y + 0.04, 0, 0.05, 'plaster', mix(wall, CONCRETE, 0.35));
      else if (street) box(trim, f, 0, f.len, y - 0.06, y + 0.05, 0, 0.1, 'plaster', mix(wall, CONCRETE, 0.3));
      if (street && g.has('grille') && f.len > 6) {
        panel(trim, f, f.len * 0.42, f.len * 0.58, y + 0.2, y + storey - 0.2, 0.06, 'jali', TRIM);
      }
      if (street && k === 1 && shopLike && g.has('sign') && f.len > 9 && rnd() < 0.55) {
        board(out, f, f.len * 0.08, f.len * 0.45, y + storey - 1, y + storey - 0.1, 0.3, BOARDS[Math.floor(rnd() * BOARDS.length)], boardText(look.trade, 3, rnd()), letters);
      }
    }
    if (street && g.has('fins')) {
      const n = Math.max(2, Math.round(f.len / 2.6));
      for (let i = 0; i <= n; i++) {
        const u = Math.min(f.len - 0.12, Math.max(0.12, (i * f.len) / n));
        box(trim, f, u - 0.12, u + 0.12, floors > 1 ? groundH : 2.9, h + 0.3, 0, 0.45, 'plaster', mix(accent, TRIM, 0.4));
      }
    }
    if (street && (g.has('columns') || g.has('arches')) && floors > 1) {
      const n = Math.max(2, Math.round(f.len / 4));
      for (let i = 0; i <= n; i++) {
        const u = Math.min(f.len - 0.25, Math.max(0.25, (i * f.len) / n));
        box(trim, f, u - 0.22, u + 0.22, 0, groundH - 0.1, 1.1, 1.5, 'plaster', mix(wall, TRIM, 0.5), 'tu');
      }
      box(mass, f, 0, f.len, groundH - 0.3, groundH, 0, 1.6, 'plaster', mix(wall, TRIM, 0.4));
    }
    // Paint lies behind the windows, which stand 3 cm or more off the wall: in one plane the two would flicker
    if (g.has('mural') && !front && f.len > 5) panel(trim, f, 0.6, f.len - 0.6, 1, h - 0.8, 0.015, 'flat', accent);
    if (g.has('stairs') && front && f.len > 8 && floors > 1) {
      // Stair tower with pierced blocks
      const u = f.len - 1.7;
      box(mass, f, u - 1.4, u + 1.4, 0, h + 0.6, 0, 0.5, 'plaster', mix(wall, accent, 0.35), 'ku');
      panel(trim, f, u - 0.8, u + 0.8, 2.8, h - 0.3, 0.53, 'jali', TRIM);
    }
  }

  roofs();

  if (name) {
    const w = main.len * 0.86;
    const y = look.roof === 'flat' || look.roof === 'truss' ? h + 0.1 : h - 1.4;
    const tall = Math.min(2.1, 0.8 + floors * 0.18);
    if (y > h) {
      // On a frame above the parapet, so that it is read from the train as well
      const at = letters.find(name);
      const lw = Math.min(w, tall * (at?.aspect ?? 6)) / 2 + 0.3;
      box(trim, main, main.len / 2 - lw, main.len / 2 + lw, h + 0.85, h + 0.95, -0.3, -0.2, 'flat', STEEL, '');
      for (const u of [main.len / 2 - lw, main.len / 2, main.len / 2 + lw - 0.08]) box(trim, main, u, u + 0.08, h, h + 1 + tall * 0.7, -0.4, -0.32, 'flat', STEEL, '');
      lettersOn(out, main, main.len / 2, h + 1, w, tall, mix(accent, WHITE, 0.15), name, letters, -0.2);
    } else lettersOn(out, main, main.len / 2, y, w, 1.1, accent, name, letters, 0.12);
  }

  function roofs(): void {
    const parapet = mix(wall, TRIM, 0.35);
    const boxy = rect.fill > 0.78;
    if (t === 'church') return churchTop();
    if (look.roof === 'tile' && boxy) {
      ridgeRoof(mass, rect, h, 0.75, 0.5, 'tile', TILES[Math.floor(rnd() * TILES.length)], true, null, false);
      if (floors > 1 && t === 'house' && main.len > 6) {
        // Lean-to over the ground floor
        const c = TILES[Math.floor(b.seed * 13) % TILES.length];
        const y = groundH - 0.1;
        mass.quad(point(main, -0.2, y - 0.55, 1.5), point(main, main.len + 0.2, y - 0.55, 1.5), point(main, main.len + 0.2, y + 0.2, 0), point(main, -0.2, y + 0.2, 0), FRONT_LAYER.tile, c, [0, 0, main.len / 2.6, 0.65]);
      }
      return;
    }
    if (look.roof === 'sheet' && boxy) {
      ridgeRoof(mass, rect, h, 0.5, 0.26, 'sheet', t === 'shed' ? mix(SHEETS[Math.floor(rnd() * SHEETS.length)], WHITE, 0.15) : SHEETS[Math.floor(rnd() * SHEETS.length)], false, wall, false);
      return;
    }
    flatRoof(mass, b.flat, h, 'terrace', mix(WHITE, wall, 0.15));
    // Parapet with a coping, seen from both sides out of the train
    const ph = look.roof === 'truss' ? 0.75 : 0.95;
    for (const f of faces) {
      panel(mass, f, 0, f.len, h, h + ph, 0, 'plaster', parapet);
      mass.quad(point(f, f.len, h, -0.16), point(f, 0, h, -0.16), point(f, 0, h + ph, -0.16), point(f, f.len, h + ph, -0.16), FRONT_LAYER.plaster, mul(parapet, 0.86), [0, 0, f.len / 4, 0.24]);
      mass.quad(point(f, 0, h + ph, 0.05), point(f, f.len, h + ph, 0.05), point(f, f.len, h + ph, -0.2), point(f, 0, h + ph, -0.2), FRONT_LAYER.plaster, g.has('bands') ? mix(accent, TRIM, 0.5) : TRIM, [0, 0, f.len / 4, 0.06]);
    }
    if (look.roof === 'tile') {
      flatRoof(mass, b.flat, h + ph, 'tile', TILES[Math.floor(rnd() * TILES.length)]);
      return;
    }
    if (look.roof === 'truss' || look.roof === 'sheet') {
      const colour = SHEETS[Math.floor(rnd() * SHEETS.length)];
      const eaves = h + 2.5;
      if (boxy) ridgeRoof(mass, rect, eaves, 0.45, 0.2, 'sheet', colour, false, null, true);
      else flatRoof(mass, b.flat, eaves, 'sheet', colour);
      for (const f of faces) {
        const n = Math.max(1, Math.round(f.len / 4));
        for (let i = 0; i < n; i++) box(trim, f, (i * f.len) / n + 0.1, (i * f.len) / n + 0.2, h, eaves + 0.1, -0.3, -0.2, 'flat', STEEL, 'tu');
      }
      tank(0.72, 0.3, h);
      return;
    }
    if (look.roof === 'dome' || t === 'mosque') {
      const [cx, , cz] = point(rect.face, rect.w / 2, 0, -rect.d / 2);
      const r = Math.min(rect.w, rect.d) * 0.26;
      const c = mix(accent, WHITE, 0.25);
      drum(mass, cx, h, h + r * 0.45, cz, r, r, 'plaster', TRIM, 14, false);
      dome(mass, cx, h + r * 0.45, cz, r * 1.06, 'flat', c, 1.12);
      drum(trim, cx, h + r * 1.6, h + r * 1.6 + 1.6, cz, 0.09, 0.02, 'flat', rgb('#d2ab46'), 6);
      if (t === 'mosque') {
        // At the two ends of the front wall itself, since the plot is not always square
        for (const u of [0.7, main.len - 0.7]) {
          const [x, , z] = point(main, u, 0, -0.7);
          drum(mass, x, 0, h + 5, z, 0.62, 0.52, 'plaster', TRIM, 10);
          drum(mass, x, h + 3.6, h + 3.85, z, 0.95, 0.95, 'plaster', c, 10);
          dome(mass, x, h + 5, z, 0.62, 'flat', c, 1.3);
        }
      }
      return;
    }
    // What stands on a terrace: the stair head, water tanks, chillers, masts and a hoarding
    const area = rect.w * rect.d * rect.fill;
    if (boxy && area > 55 && Math.min(rect.w, rect.d) > 5.5) {
      const [w, d] = [Math.min(3.4, rect.w * 0.4), Math.min(4.2, rect.d * 0.4)];
      const u = b.seed < 0.5 ? 0.6 : rect.w - w - 0.6;
      const f = rect.face;
      const back = -rect.d + 0.6;
      box(mass, f, u, u + w, h, h + 2.5, back, back + d, 'plaster', parapet, 'tu');
      box(mass, f, u - 0.25, u + w + 0.25, h + 2.5, h + 2.65, back - 0.25, back + d + 0.25, 'terrace', TRIM, '');
      panel(trim, f, u + 0.6, u + 1.5, h + 0.1, h + 2.1, back + d + 0.03, 'door', WHITE);
      if (rnd() < 0.7) {
        const [x, , z] = point(f, u + w / 2, 0, back + d / 2);
        drum(mass, x, h + 2.65, h + 4, z, 0.7, 0.7, 'flat', TANKS[Math.floor(rnd() * TANKS.length)]);
      } else tank(0.75, 0.4, h);
      if (area > 160) tank(0.5, 0.7, h);
    } else if (area > 20) tank(0.5, 0.6, h);
    if ((t === 'office' || t === 'hotel' || t === 'hospital' || glassy) && boxy) {
      const n = 2 + Math.floor(rnd() * 4);
      for (let i = 0; i < n; i++) {
        const u = rect.w * 0.35 + i * 1.5;
        if (u + 1.1 < rect.w - 0.8) box(trim, rect.face, u, u + 1.05, h + 0.15, h + 1.25, -2.4, -1.5, 'louvre', TRIM, 'u');
      }
    }
    if (g.has('mast')) lattice(out, point(rect.face, rect.w * 0.6, 0, -rect.d * 0.55), h, 11, 0.45);
    if (g.has('hoarding') && main.len > 6) {
      const w = Math.min(main.len * 0.8, 11);
      adBoard(out, main, main.len / 2 - w / 2, main.len / 2 + w / 2, h + 1.6, h + 1.6 + w * 0.36, -0.7, b.seed, h);
    }
  }

  function tank(u: number, v: number, y: number): void {
    const [x, , z] = point(rect.face, rect.w * u, 0, -rect.d * v);
    if (!insideOutline(b.flat, x, z)) return;
    box(trim, { ...rect.face, x, z }, -0.7, 0.7, y, y + 0.7, -0.7, 0.7, 'concrete', WHITE, 'u');
    drum(mass, x, y + 0.7, y + 1.95, z, 0.66, 0.62, 'flat', TANKS[Math.floor(rnd() * TANKS.length)]);
    drum(mass, x, y + 1.95, y + 2.1, z, 0.3, 0.26, 'flat', INK, 8);
  }

  function churchTop(): void {
    const f = rect.face;
    ridgeRoof(mass, rect, h, 0.4, 0.75, look.roof === 'tile' ? 'tile' : 'sheet', look.roof === 'tile' ? TILES[0] : SHEETS[4], false, wall, false);
    // Stepped front with a tower on each side and a cross in the middle
    const m = rect.w / 2;
    const towers = rect.w > 11 ? [0, rect.w - 2.8] : [m - 1.6];
    const top = h + (rect.w > 11 ? 4 : 6);
    for (const u of towers) {
      const w = rect.w > 11 ? 2.8 : 3.2;
      box(mass, f, u, u + w, 0, top, -w + 0.3, 0.5, 'plaster', wall, 'u');
      panel(trim, f, u + 0.6, u + w - 0.6, top - 3, top - 0.7, 0.54, 'archwin', WHITE);
      const [x, , z] = point(f, u + w / 2, 0, 0.4 - w / 2);
      drum(mass, x, top, top + 3, z, w * 0.62, 0.05, 'flat', mix(accent, WHITE, 0.1), 4, false);
      cross(x, z, top + 2.9, 1.3);
    }
    if (towers.length === 2) {
      const [x, , z] = point(f, m, 0, 0.1);
      cross(x, z, h + rect.w * 0.3, 1.8);
    }
  }

  function cross(x: number, z: number, y: number, s: number): void {
    const f: Face = { ...rect.face, x, z };
    box(trim, f, -0.09, 0.09, y, y + s, -0.09, 0.09, 'flat', WHITE, '');
    box(trim, f, -s * 0.32, s * 0.32, y + s * 0.6, y + s * 0.6 + 0.17, -0.09, 0.09, 'flat', WHITE, '');
  }
}

function insideOutline(flat: readonly number[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    if (flat[i + 1] > z !== flat[j + 1] > z && x < ((flat[j] - flat[i]) * (z - flat[i + 1])) / (flat[j + 1] - flat[i + 1]) + flat[i]) hit = !hit;
  }
  return hit;
}

function petrol(out: FrontBatches, b: FrontBuilding, r: Rect, accent: RGB, letters: Lettering, rnd: () => number): void {
  const { mass, trim } = out;
  const f = r.face;
  const deep = Math.max(5, r.d * 0.55);
  // Canopy over the pumps, kiosk behind it
  box(mass, f, 0, r.w, 4.9, 5.7, -deep, 0, 'cladding', WHITE, 'u');
  box(trim, f, 0.02, r.w - 0.02, 4.88, 4.9, -deep, 0, 'flat', TRIM, 'tklrf');
  panel(trim, f, 0, r.w, 4.95, 5.4, 0.02, 'flat', accent);
  board(out, f, r.w * 0.3, r.w * 0.7, 4.95, 5.65, 0.1, accent, boardText('petrol', 0, rnd()), letters);
  const n = Math.max(2, Math.round(r.w / 7));
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) * r.w) / n;
    box(trim, f, u - 0.2, u + 0.2, 0, 4.9, -deep / 2 - 0.2, -deep / 2 + 0.2, 'flat', TRIM, 'tu');
    box(mass, f, u - 1.6, u + 1.6, 0, 0.22, -deep / 2 - 0.6, -deep / 2 + 0.6, 'concrete', WHITE, 'u');
    for (const o of [-1, 1]) box(mass, f, u + o - 0.35, u + o + 0.35, 0.22, 1.9, -deep / 2 - 0.28, -deep / 2 + 0.28, 'flat', mix(accent, WHITE, 0.2), 'u');
  }
  const kiosk = Math.min(r.w * 0.6, 9);
  if (r.d - deep > 3) {
    box(mass, f, 1, 1 + kiosk, 0, 3.4, -r.d, -deep - 0.8, 'plaster', rgb(b.look.w), 'u');
    panel(trim, f, 1.2, 0.8 + kiosk, 0.2, 2.6, -deep - 0.76, 'office', WHITE);
  }
}

/** Covered footpath: a roof on two rows of posts, open on every side. */
function walkway(out: FrontBatches, r: Rect, h: number, post: RGB, roof: RGB): void {
  const f = r.face;
  box(out.mass, f, -0.3, r.w + 0.3, h - 0.18, h, -r.d - 0.3, 0.3, 'sheet', roof, '');
  const n = Math.max(1, Math.round(r.w / 6));
  for (let i = 0; i <= n; i++) {
    const u = 0.1 + (i * (r.w - 0.2)) / n;
    for (const o of [-0.1, 0.1 - r.d]) box(out.mass, f, u - 0.09, u + 0.09, 0, h - 0.18, o - 0.09, o + 0.09, 'flat', post, 'tu');
  }
}

/** Slabs and columns of a building that is going up. */
function frameOnly(out: FrontBatches, b: FrontBuilding, faces: readonly Face[], rnd: () => number): void {
  const { mass, trim } = out;
  for (let k = 1; k <= b.floors; k++) {
    const y = (b.h / b.floors) * k;
    flatRoof(mass, b.flat, y, 'concrete', WHITE);
    for (const f of faces) {
      panel(mass, f, 0, f.len, y - 0.35, y, 0, 'concrete', WHITE);
      const n = Math.max(1, Math.round(f.len / 4));
      for (let i = 0; i < n; i++) {
        const u = (i * f.len) / n;
        box(mass, f, u, u + 0.35, y - b.h / b.floors, y - 0.3, -0.38, -0.03, 'concrete', WHITE, 'tu');
        if (k < b.floors && rnd() < (b.seed < 0.5 ? 0.1 : 0.4)) panel(mass, f, u + 0.35, (i + 1) * (f.len / n), y - b.h / b.floors, y - 0.35, -0.2, 'laterite', WHITE);
        if (k === b.floors) box(trim, f, u + 0.12, u + 0.2, y, y + 1.1, -0.2, -0.12, 'flat', rgb('#7a4a32'), 'u');
      }
    }
  }
}

// --- Walls, fences and ground ---------------------------------------------------------------------------

export function buildFrontEdge(out: FrontBatches, e: FrontEdge): void {
  const colour = rgb(e.w);
  const { mass, trim } = out;
  const n = e.line.length / 2 - 1;
  for (let i = 0; i < n; i++) {
    const [ax, az, bx, bz] = e.line.slice(i * 2, i * 2 + 4);
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.1) continue;
    const f: Face = { x: ax, z: az, ux: (bx - ax) / len, uz: (bz - az) / len, len, toRoad: 0 };
    if (e.t === 'wall') {
      box(mass, f, 0, len, 0, e.h, -0.1, 0.1, e.seed < 0.16 ? 'laterite' : 'plaster', e.seed < 0.16 ? WHITE : colour, 'tulr');
      box(trim, f, 0, len, e.h, e.h + 0.09, -0.16, 0.16, 'plaster', mix(colour, CONCRETE, 0.5), i === 0 || i === n - 1 ? 'u' : 'ulr');
      if (i % 2 === 0) box(trim, f, -0.16, 0.16, 0, e.h + 0.2, -0.17, 0.17, 'plaster', mul(colour, 0.95), 'u');
    } else if (e.t === 'grille') {
      const low = Math.min(0.6, e.h * 0.4);
      box(mass, f, 0, len, 0, low, -0.1, 0.1, 'plaster', colour, 'ulr');
      pierced(trim, f, 0, len, low, e.h, 0, 'rail', mix(STEEL, INK, e.seed));
      if (i % 2 === 0) box(trim, f, -0.16, 0.16, 0, e.h + 0.1, -0.16, 0.16, 'plaster', colour, 'u');
    } else if (e.t === 'sheet') {
      box(mass, f, 0, len, 0.05, e.h, -0.04, 0.04, 'sheet', colour, 'tulr');
      box(trim, f, -0.05, 0.05, 0, e.h + 0.15, -0.12, 0.12, 'flat', STEEL, 'u');
    } else if (e.t === 'hedge') {
      box(mass, f, -0.1, len + 0.1, 0, e.h * (0.92 + 0.12 * Math.sin(i * 2.4)), -0.42, 0.42, 'leaves', WHITE, 'u');
    } else if (e.t === 'gate') {
      pierced(trim, f, 0.1, len - 0.1, 0.08, e.h, 0, 'gate', mix(colour, INK, 0.25));
      box(mass, f, -0.22, 0.22, 0, e.h + 0.45, -0.22, 0.22, 'plaster', mix(colour, TRIM, 0.6), 'u');
      if (i === n - 1) box(mass, f, len - 0.22, len + 0.22, 0, e.h + 0.45, -0.22, 0.22, 'plaster', mix(colour, TRIM, 0.6), 'u');
    } else pierced(trim, f, 0, len, 0.32, 0.32 + e.h, 0, 'rail', colour);
  }
}

const GROUND_LAYER: Partial<Record<FrontGround['t'], LayerName>> = { paved: 'paving', tiles: 'pavers', soil: 'soil', parking: 'paving' };

export function buildFrontGround(b: Batch, g: FrontGround): void {
  const layer = GROUND_LAYER[g.t];
  if (!layer) return;
  const q = g.quad;
  const rep = FRONT_REPEAT[layer] ?? 5;
  const base = b.pos.length / 3;
  let area = 0;
  for (let i = 0; i < 8; i += 2) {
    const j = (i + 2) % 8;
    area += q[i] * q[j + 1] - q[j] * q[i + 1];
    b.pos.push(q[i], 0.075, q[i + 1]);
    b.nor.push(0, 1, 0);
    b.uv.push(q[i] / rep, q[i + 1] / rep);
    b.col.push(0.86, 0.85, 0.83);
    b.look.push(FRONT_LAYER[layer], 0);
  }
  if (area > 0) b.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  else b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

// --- Things ---------------------------------------------------------------------------------------------

function adBoard(out: FrontBatches, f: Face, u0: number, u1: number, y0: number, y1: number, o: number, seed: number, foot: number): void {
  const { trim, mass } = out;
  const layer = `ad${Math.floor(seed * AD_COUNT * 7.3) % AD_COUNT}` as LayerName;
  const n = Math.max(1, Math.round((u1 - u0) / 4));
  for (let i = 0; i <= n; i++) {
    const u = u0 + 0.3 + ((u1 - u0 - 0.6) * i) / n;
    box(trim, f, u - 0.09, u + 0.09, foot, y1, o - 0.42, o - 0.24, 'flat', STEEL, 'tu');
  }
  box(mass, f, u0, u1, y0, y1, o - 0.16, o - 0.02, 'flat', INK, '');
  panel(trim, f, u0 + 0.08, u1 - 0.08, y0 + 0.08, y1 - 0.08, o, layer, WHITE);
}

/** Lattice mast that tapers upwards. */
function lattice(out: FrontBatches, foot: V3, y: number, tall: number, half: number): void {
  const steps = Math.max(3, Math.round(tall / 4));
  const L = FRONT_LAYER.lattice;
  for (let k = 0; k < steps; k++) {
    const r = (t: number): number => half * (1 - 0.68 * t);
    const [y0, y1] = [y + (tall * k) / steps, y + (tall * (k + 1)) / steps];
    const [r0, r1] = [r(k / steps), r((k + 1) / steps)];
    const c = k % 2 ? rgb('#e8e8e6') : rgb('#c2402c');
    const ring: Array<[number, number]> = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
    ring.forEach(([ax, az], i) => {
      const [bx, bz] = ring[(i + 1) % 4];
      const p = (sx: number, sz: number, rr: number, yy: number): V3 => [foot[0] + sx * rr, yy, foot[2] + sz * rr];
      const uv: [number, number, number, number] = [0, 0, 1, Math.max(1, Math.round((y1 - y0) / (r0 * 2)))];
      out.trim.quad(p(ax, az, r0, y0), p(bx, bz, r0, y0), p(bx, bz, r1, y1), p(ax, az, r1, y1), L, c, uv);
      out.trim.quad(p(bx, bz, r0, y0), p(ax, az, r0, y0), p(ax, az, r1, y1), p(bx, bz, r1, y1), L, c, uv);
    });
  }
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1;
    drum(out.trim, foot[0] + Math.cos(a) * 0.7, y + tall - 2.4, y + tall - 0.4, foot[2] + Math.sin(a) * 0.7, 0.16, 0.16, 'flat', TRIM, 6);
  }
}

export function buildFrontThing(out: FrontBatches, p: FrontThing): void {
  const { mass, trim } = out;
  // +z of the frame looks at the road
  const f: Face = { x: p.x, z: p.z, ux: Math.cos(p.yaw), uz: -Math.sin(p.yaw), len: 1, toRoad: 1 };
  if (p.t === 'hoarding') {
    const { w, ux, uz } = hoardingBoard(p);
    const tall = Math.max(1, Math.min(8, p.h));
    // Turned towards the traffic, as they stand here
    const t: Face = { ...f, ux, uz };
    const foot = w < 3 ? 1.6 : 4.6;
    adBoard(out, t, -w / 2, w / 2, foot, foot + tall, 0, p.seed, 0);
    const back: Face = { x: p.x, z: p.z, ux: -t.ux, uz: -t.uz, len: 1, toRoad: 0 };
    panel(trim, back, -w / 2 + 0.08, w / 2 - 0.08, foot + 0.08, foot + tall - 0.08, 0.2, `ad${Math.floor(p.seed * 41) % AD_COUNT}` as LayerName, WHITE);
  } else if (p.t === 'tower') {
    lattice(out, [p.x, 0, p.z], 0, Math.max(12, Math.min(45, p.h)), 1.3);
    box(mass, f, 2, 4, 0, 1.9, -1, 0.4, 'louvre', TRIM, 'u');
  } else if (p.t === 'bus') {
    const w = Math.max(4, Math.min(10, p.w));
    box(mass, f, -w / 2, w / 2, 2.6, 2.75, -1.1, 1, 'cladding', TRIM, '');
    for (const u of [-w / 2 + 0.2, w / 2 - 0.3]) box(trim, f, u, u + 0.1, 0.3, 2.6, -0.95, -0.85, 'flat', STEEL, 'tu');
    panel(trim, f, -w / 2 + 0.3, w / 2 - 0.3, 0.9, 2.4, -0.95, `ad${Math.floor(p.seed * 23) % AD_COUNT}` as LayerName, WHITE);
    box(trim, f, -w / 2 + 0.5, w / 2 - 0.5, 0.7, 0.78, -0.85, -0.4, 'flat', STEEL, '');
  } else if (p.t === 'transformer') {
    for (const u of [-1.1, 1.1]) box(trim, f, u - 0.12, u + 0.12, 0, 7.6, -0.12, 0.12, 'concrete', WHITE, 'u');
    for (const y of [3, 6.2, 7.2]) box(trim, f, -1.4, 1.4, y, y + 0.14, -0.1, 0.1, 'flat', STEEL, '');
    box(mass, f, -0.65, 0.65, 3.14, 4.5, -0.45, 0.45, 'louvre', rgb('#8d979b'), '');
    for (const [o, turn] of [[1.3, 1], [-1.3, 0]]) pierced(trim, f, -1.7, 1.7, 0, 1.7, turn ? o : o, 'rail', STEEL);
  } else if (p.t === 'statue') {
    box(mass, f, -1, 1, 0, 1.8, -1, 1, 'cladding', TRIM, 'u');
    const c = rgb('#8a7446');
    drum(mass, p.x, 1.8, 3.4, p.z, 0.42, 0.28, 'flat', c, 8);
    drum(mass, p.x, 3.4, 3.7, p.z, 0.4, 0.14, 'flat', c, 8);
    dome(mass, p.x, 3.72, p.z, 0.2, 'flat', c, 1.3);
  } else if (p.t === 'arch') {
    const w = Math.max(4, Math.min(12, p.w));
    for (const u of [-w / 2, w / 2 - 0.7]) box(mass, f, u, u + 0.7, 0, 5, -0.35, 0.35, 'plaster', TRIM, 'u');
    box(mass, f, -w / 2 - 0.3, w / 2 + 0.3, 5, 6, -0.4, 0.4, 'plaster', rgb('#c9a24a'), '');
  }
}
