// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The first line of buildings, walls, trees and ground on both sides of the Blue Line, as noted by eye
 * along the road and stored in `public/data/frontage.json`. This file turns the notes into places in
 * the world: a mapped building keeps its mapped outline, any other one gets a plot measured from the
 * road, trimmed until it keeps clear of roads, water, railways, stations and its neighbours.
 *
 * Pure and deterministic, without Three.js, so that the tests check exactly what the game shows.
 */
import type { TrackSpline } from '../sim/spline';
import { createFootprintIndex, type FootprintIndex } from './footprints';
import { PARAPET_M } from './roadBridges';
import { ROAD_CENTRE_M, kerbAt, onRoadBridge, roadHalfAt } from './roadPlan';
import { CROWN_R, type FixedPlant, type PlantKind } from './vegPlacement';
import { hashCell } from './vegRandom';

/** How far balconies stand out from the wall. */
export const BALCONY_M = 1.15;

export type FrontKind =
  | 'shops' | 'mixed' | 'office' | 'glass' | 'showroom' | 'hotel' | 'hospital' | 'flats' | 'house' | 'shed' | 'school'
  | 'church' | 'mosque' | 'temple' | 'petrol' | 'mall' | 'hall' | 'site' | 'stall' | 'walkway' | 'other';
export type FrontRoof = 'flat' | 'truss' | 'tile' | 'sheet' | 'dome';
export type EdgeKind = 'wall' | 'grille' | 'sheet' | 'hedge' | 'rail' | 'gate';
export type GroundKind = 'paved' | 'tiles' | 'soil' | 'grass' | 'wild' | 'parking' | 'water';
export type ThingKind = 'hoarding' | 'tower' | 'bus' | 'transformer' | 'statue' | 'arch' | 'autos' | 'footbridge';

/** Chainages `a` to `b`, and `r` metres from the middle of the road; `d` is the side seen from Aluva. */
interface Stretch {
  d: 'L' | 'R';
  a: number;
  b: number;
}
export interface BuildingNote extends Stretch {
  r: number;
  dep: number;
  /** A point inside the mapped outline this building has. */
  at?: [number, number];
  t: FrontKind;
  /** Floors, the ground floor included. */
  f: number;
  /** Wall colour, and the colour of its trim and boards. */
  w: string;
  x: string;
  roof: FrontRoof;
  g: string[];
  trade?: string;
  /** Only public places have their own name. */
  n?: string;
}
export interface EdgeNote extends Stretch {
  r: number;
  t: EdgeKind;
  h: number;
  w: string;
}
export interface GroundNote extends Stretch {
  t: GroundKind;
}
export interface TreeNote {
  d: 'L' | 'R';
  s: number;
  r: number;
  t: string;
  h: number;
  n?: number;
  a?: number;
  b?: number;
}
export interface ThingNote {
  d: 'L' | 'R';
  s: number;
  r: number;
  t: ThingKind;
  w?: number;
  h?: number;
}
export interface FrontageData {
  buildings: BuildingNote[];
  edges: EdgeNote[];
  grounds: GroundNote[];
  trees: TreeNote[];
  things: ThingNote[];
}

export interface FrontBuilding {
  /** Chainage of its middle, which decides the scenery chunk. */
  s: number;
  side: 1 | -1;
  /** Outline as [x0, z0, x1, z1, ...]. */
  flat: number[];
  /** Direction from the building to the road. */
  toRoad: [number, number];
  floors: number;
  /** Top of the walls. */
  h: number;
  look: BuildingNote;
  mapped: boolean;
  seed: number;
}
export interface FrontEdge {
  s: number;
  t: EdgeKind;
  h: number;
  w: string;
  /** Points along the road as [x, z, x, z, ...]. */
  line: number[];
  seed: number;
}
export interface FrontGround {
  s: number;
  t: GroundKind;
  /** Four corners: near the road at `a` and `b`, then away from it at `b` and `a`. */
  quad: number[];
}
export interface FrontThing {
  s: number;
  side: 1 | -1;
  t: ThingKind;
  x: number;
  z: number;
  /** Turns +z of a model towards the road. */
  yaw: number;
  w: number;
  h: number;
  seed: number;
}
export interface FrontagePlan {
  buildings: FrontBuilding[];
  edges: FrontEdge[];
  grounds: FrontGround[];
  trees: FixedPlant[];
  things: FrontThing[];
  /** Cars standing on the parking noted before the buildings. `roll` picks the model and paint. */
  parked: Array<{ s: number; x: number; z: number; yaw: number; roll: number }>;
  /** Mapped outlines drawn as part of the front row; nothing else should draw them. */
  takesOutline(flat: ArrayLike<number>): boolean;
  /** Whether a spot belongs to the noted strip, where nothing random may stand. */
  isFront(x: number, z: number, margin?: number): boolean;
  /** How green the ground is on the noted strip, or null where the notes do not say. */
  greenAt(x: number, z: number): number | null;
}

export interface FrontageSource {
  /** Half width that a station takes up at a chainage on one side, from the middle of the road; 0 between stations. */
  stationHalfAt?: (s: number, side: number) => number;
  /** Whether a building here is drawn by hand elsewhere already. */
  isDrawn?: (x: number, z: number) => boolean;
  spline: TrackSpline;
  /**
   * Middle of the road, to the right of the spline, and half its width by chainage, on one side (1 right, -1 left)
   * where the two differ. `path` is the footpath's width, which walls and forecourts keep off. The Blue Line's
   * without it.
   */
  road?: { centre: number; halfAt: (s: number, side: 1 | -1) => number; path?: number };
  data: FrontageData;
  /** Outlines of mapped buildings. */
  outlines: ReadonlyArray<ArrayLike<number>>;
  /** Side roads, water, railways, stations and landmarks: everything solid but buildings. */
  obstacles: FootprintIndex;
}

/** Width of the footpath behind the kerb. */
export const FOOTPATH_M = 2.4;
/** The viaduct's edge and the train's envelope; crowns stay further out than this. */
const CROWN_CLEAR_M = 6.2;
/** Without a building the front strip ends here. */
const OPEN_DEPTH_M = 27;
const MAX_DEPTH_M = 62;
const CELL_M = 5;
const MIN_WIDTH_M = 3.6;
const MIN_DEPTH_M = 4;

const sideOf = (d: 'L' | 'R'): 1 | -1 => (d === 'L' ? -1 : 1);

/** Height of the walls, by use: shops and halls have tall ground floors. */
export function wallHeight(t: FrontKind, floors: number): number {
  const n = Math.max(1, Math.round(floors));
  const ground = t === 'showroom' || t === 'mall' || t === 'hall' ? 4.8 : t === 'shed' ? 5.4 : t === 'church' ? 7.5 : t === 'mosque' || t === 'temple' ? 4.6
    : t === 'petrol' ? 5.6 : t === 'stall' ? 2.7 : t === 'walkway' ? 2.9 : t === 'house' ? 3.3 : t === 'shops' || t === 'mixed' || t === 'glass' || t === 'hotel' || t === 'hospital' ? 4 : 3.6;
  const upper = t === 'house' ? 3.1 : t === 'glass' || t === 'mall' ? 3.7 : 3.25;
  return ground + (n - 1) * upper;
}

const areaOf = (f: ArrayLike<number>): number => {
  let a = 0;
  for (let i = 0, n = f.length; i < n; i += 2) {
    const j = (i + 2) % n;
    a += f[i] * f[j + 1] - f[j] * f[i + 1];
  }
  return a / 2;
};

function contains(f: ArrayLike<number>, x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) {
    if (f[i + 1] > z !== f[j + 1] > z && x < ((f[j] - f[i]) * (z - f[i + 1])) / (f[j + 1] - f[i + 1]) + f[i]) hit = !hit;
  }
  return hit;
}

/** The outline without points that barely bend it. */
function tidy(f: ArrayLike<number>): number[] {
  let pts: Array<[number, number]> = [];
  for (let i = 0; i < f.length; i += 2) pts.push([f[i], f[i + 1]]);
  for (let round = 0; round < 2; round++) {
    pts = pts.filter((p, i) => {
      if (pts.length <= 4) return true;
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[(i + 1) % pts.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const off = Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / l;
      return off > 0.35 && Math.hypot(p[0] - a[0], p[1] - a[1]) > 0.3;
    });
  }
  return pts.length >= 3 ? pts.flat() : Array.from(f);
}

/** Whether a four-sided plot keeps `margin` clear: overlapping discs cover all of it. */
function quadClear(index: FootprintIndex, q: readonly number[], margin: number): boolean {
  const w = Math.max(Math.hypot(q[2] - q[0], q[3] - q[1]), Math.hypot(q[4] - q[6], q[5] - q[7]));
  const d = Math.max(Math.hypot(q[6] - q[0], q[7] - q[1]), Math.hypot(q[4] - q[2], q[5] - q[3]));
  const nw = Math.max(1, Math.ceil(w / 2));
  const nd = Math.max(1, Math.ceil(d / 2));
  const r = Math.hypot(w / nw, d / nd) / 2 + margin;
  for (let i = 0; i < nw; i++) {
    for (let k = 0; k < nd; k++) {
      const [u, v] = [(i + 0.5) / nw, (k + 0.5) / nd];
      const x = (q[0] * (1 - u) + q[2] * u) * (1 - v) + (q[6] * (1 - u) + q[4] * u) * v;
      const z = (q[1] * (1 - u) + q[3] * u) * (1 - v) + (q[7] * (1 - u) + q[5] * u) * v;
      if (index.isBlocked(x, z, r)) return false;
    }
  }
  return true;
}

/** Hoardings are turned this far from the road towards the traffic, in radians. */
const HOARDING_TURN = 0.5;
/** The board of a hoarding: its width, and the way along it as seen from the front. */
export function hoardingBoard(p: { side: number; yaw: number; w: number }): { w: number; ux: number; uz: number } {
  const turn = p.yaw - p.side * HOARDING_TURN;
  return { w: Math.max(1.2, Math.min(16, p.w)), ux: Math.cos(turn), uz: -Math.sin(turn) };
}

/** What each noted tree is drawn as: the plant, its height at scale 1, and how slender it is. */
const TREES: Record<string, { kind: PlantKind; tall: number; slim: number }> = {
  rain: { kind: 'rainTree', tall: 13.5, slim: 1 },
  mango: { kind: 'mango', tall: 11.5, slim: 1 },
  jack: { kind: 'jackfruit', tall: 13, slim: 1 },
  gulmohar: { kind: 'gulmohar', tall: 8.8, slim: 1 },
  almond: { kind: 'gulmohar', tall: 8.8, slim: 1.25 },
  ashoka: { kind: 'jackfruit', tall: 13, slim: 2.3 },
  teak: { kind: 'jackfruit', tall: 13, slim: 1.25 },
  coconut: { kind: 'coconut', tall: 12.5, slim: 1 },
  areca: { kind: 'areca', tall: 9.5, slim: 1 },
  banana: { kind: 'banana', tall: 3.2, slim: 1 },
  bamboo: { kind: 'areca', tall: 9.5, slim: 1 },
  shrub: { kind: 'shrub', tall: 1.7, slim: 1 },
  flower: { kind: 'shrub', tall: 1.7, slim: 1.1 },
  creeper: { kind: 'shrub', tall: 1.7, slim: 1 },
};

export function planFrontage(src: FrontageSource): FrontagePlan {
  const g = planFrontageSteps(src);
  for (;;) {
    const step = g.next();
    if (step.done) return step.value;
  }
}

/** The same, yielding often enough that it can run between frames. */
export function* planFrontageSteps(src: FrontageSource): Generator<void, FrontagePlan> {
  const { spline, data, obstacles } = src;
  const { centre, halfAt }: NonNullable<FrontageSource['road']> = src.road ?? { centre: ROAD_CENTRE_M, halfAt: kerbAt };
  const path = src.road?.path ?? FOOTPATH_M;
  const end = spline.totalLengthM;
  const clampS = (s: number): number => Math.max(0, Math.min(end, s));
  /** A spot `r` metres from the middle of the road. */
  const spot = (s: number, side: number, r: number): [number, number] => {
    const p = spline.sampleAt(clampS(s));
    const o = centre + side * r;
    return [p.x + p.rx * o, p.z + p.rz * o];
  };

  // Track points for finding the chainage and distance of an outline
  const line: Array<{ s: number; x: number; z: number; rx: number; rz: number }> = [];
  for (let s = 0; s <= end; s += CELL_M) {
    const p = spline.sampleAt(s);
    line.push({ s, x: p.x + p.rx * centre, z: p.z + p.rz * centre, rx: p.rx, rz: p.rz });
  }
  const locate = (x: number, z: number, hint?: number): { s: number; r: number } => {
    let best = Infinity;
    let at = line[0];
    const from = hint === undefined ? 0 : Math.max(0, Math.floor((hint - 250) / CELL_M));
    const to = hint === undefined ? line.length - 1 : Math.min(line.length - 1, Math.ceil((hint + 250) / CELL_M));
    for (let i = from; i <= to; i++) {
      const d = (line[i].x - x) ** 2 + (line[i].z - z) ** 2;
      if (d < best) {
        best = d;
        at = line[i];
      }
    }
    return { s: at.s, r: (x - at.x) * at.rx + (z - at.z) * at.rz };
  };

  // Mapped outlines by 40 m square, to find the one at a spot
  const outlineCells = new Map<string, number[]>();
  src.outlines.forEach((f, i) => {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < f.length; k += 2) {
      x0 = Math.min(x0, f[k]);
      x1 = Math.max(x1, f[k]);
      z0 = Math.min(z0, f[k + 1]);
      z1 = Math.max(z1, f[k + 1]);
    }
    for (let cx = Math.floor(x0 / 40); cx <= Math.floor(x1 / 40); cx++) {
      for (let cz = Math.floor(z0 / 40); cz <= Math.floor(z1 / 40); cz++) {
        const k = `${cx},${cz}`;
        const list = outlineCells.get(k);
        if (list) list.push(i);
        else outlineCells.set(k, [i]);
      }
    }
  });
  const outlineAt = (x: number, z: number): number =>
    outlineCells.get(`${Math.floor(x / 40)},${Math.floor(z / 40)}`)?.find((i) => contains(src.outlines[i], x, z)) ?? -1;

  yield;
  const taken = new Set<number>();
  const buildings: FrontBuilding[] = [];
  /** Buildings only: every mapped outline that stands, then the plots as they are placed. */
  const built = createFootprintIndex();

  /** Whether a balcony would reach over the parapet of a road bridge, which passes upper floors at their height. */
  const crowdsBridge = (flat: number[], hint: number): boolean =>
    !src.road && flat.some((_, i) => {
      if (i % 2 === 1) return false;
      const { s, r } = locate(flat[i], flat[i + 1], hint);
      return onRoadBridge(s) && Math.abs(r) < roadHalfAt(s) + PARAPET_M + BALCONY_M + 0.2;
    });
  const add = (note: BuildingNote, flat: number[], mapped: boolean): void => {
    let [cx, cz] = [0, 0];
    for (let i = 0; i < flat.length; i += 2) {
      cx += (flat[i] * 2) / flat.length;
      cz += (flat[i + 1] * 2) / flat.length;
    }
    const s = clampS(mapped ? locate(cx, cz).s : (note.a + note.b) / 2);
    const side = sideOf(note.d);
    const p = spline.sampleAt(s);
    buildings.push({
      s, side, flat, toRoad: [-side * p.rx, -side * p.rz], floors: Math.max(1, Math.round(note.f)), h: wallHeight(note.t, note.f),
      look: crowdsBridge(flat, s) ? { ...note, g: note.g.filter((v) => v !== 'balcony') } : note,
      mapped, seed: hashCell(Math.round(cx * 4), Math.round(cz * 4), 911),
    });
  };
  const drawn = (i: number): boolean => {
    const f = src.outlines[i];
    let [x, z] = [0, 0];
    for (let k = 0; k < f.length; k += 2) {
      x += (f[k] * 2) / f.length;
      z += (f[k + 1] * 2) / f.length;
    }
    return !!src.isDrawn?.(x, z);
  };
  /**
   * The mapped outline as it is drawn, or null where it cannot be used. Corners that the map puts on the
   * road or footpath are moved back to the edge.
   */
  const usable = (i: number): number[] | null => {
    if (taken.has(i)) return null;
    const f = Array.from(src.outlines[i]);
    if (Math.abs(areaOf(f)) < 9 || drawn(i)) return null;
    let side = 0;
    for (let k = 0; k < f.length; k += 2) side += Math.sign(locate(f[k], f[k + 1]).r);
    side = Math.sign(side);
    // Twice, since on a bend a moved corner can come nearer to another part of the road
    for (let n = 0; n < f.length * 2; n += 2) {
      const k = n % f.length;
      const { s, r: at } = locate(f[k], f[k + 1]);
      const short = Math.max(halfAt(s, side < 0 ? -1 : 1) + 0.5, src.stationHalfAt?.(s, side) ?? 0) - at * side;
      if (short <= 0) continue;
      if (short > 9 || side === 0) return null;
      const p = spline.sampleAt(s);
      f[k] += p.rx * side * short;
      f[k + 1] += p.rz * side * short;
    }
    return Math.abs(areaOf(f)) > 12 ? tidy(f) : null;
  };

  /** How often a noted plot falls on each outline, out of fifteen spots over its front part. */
  const hitsOf = (note: BuildingNote): Map<number, number> => {
    const hits = new Map<number, number>();
    for (const u of [0.15, 0.32, 0.5, 0.68, 0.85]) {
      for (const o of [2, 4.5, 7]) {
        const i = outlineAt(...spot(note.a + (note.b - note.a) * u, sideOf(note.d), note.r + o));
        if (i >= 0) hits.set(i, (hits.get(i) ?? 0) + 1);
      }
    }
    return hits;
  };
  const spanOf = (i: number, hint: number): number => {
    const f = src.outlines[i];
    const along = Array.from({ length: f.length / 2 }, (_, k) => locate(f[k * 2], f[k * 2 + 1], hint).s);
    return Math.max(...along) - Math.min(...along);
  };
  // One outline on the map can be a whole row of buildings that were noted one by one
  const rows = new Map<number, number[]>();
  for (const note of data.buildings) {
    for (const [i, n] of hitsOf(note)) if (n >= 6) rows.set(i, [...(rows.get(i) ?? []), note.b - note.a]);
  }
  yield;
  for (const [i, widths] of rows) {
    const at = locate(src.outlines[i][0], src.outlines[i][1]).s;
    if (widths.length > 1 && spanOf(i, at) > Math.max(...widths) * 1.3) taken.add(i);
  }

  const later: BuildingNote[] = [];
  for (const [k, note] of data.buildings.entries()) {
    const at = note.at ? outlineAt(note.at[0], note.at[1]) : -1;
    // An outline across the road was a mistake in the notes
    const i = at >= 0 && Math.sign(locate(note.at![0], note.at![1]).r) === sideOf(note.d) ? at : -1;
    const flat = i >= 0 ? usable(i) : null;
    if (flat) add(note, flat, true);
    else if (i < 0 || !drawn(i)) later.push(note);
    // Drawn from the note, or as a plot in its place, but never as before
    if (i >= 0) taken.add(i);
    if (k % 25 === 24) yield;
  }
  const plots: BuildingNote[] = [];
  for (const note of later) {
    // Noted without its number, but the map has this very building
    const found = [...hitsOf(note)].sort((p, q) => q[1] - p[1])
      .find(([i, n]) => n >= 3 && !taken.has(i) && spanOf(i, (note.a + note.b) / 2) < (note.b - note.a) * 2.2 + 8)?.[0];
    const flat = found === undefined ? null : usable(found);
    if (flat) {
      taken.add(found!);
      add(note, flat, true);
    } else plots.push(note);
  }
  yield;
  src.outlines.forEach((f, i) => {
    if (!taken.has(i)) built.addPolygon(f);
  });
  for (const b of buildings) built.addPolygon(b.flat);
  for (const note of plots) {
    const plot = placePlot(note);
    if (!plot) continue;
    built.addPolygon(plot);
    add(note, plot, false);
    yield;
  }

  /** The largest plot near the noted one that is free, or null. */
  function placePlot(note: BuildingNote): number[] | null {
    const side = sideOf(note.d);
    const a0 = Math.max(4, Math.min(note.a, note.b));
    const b0 = Math.min(end - 4, Math.max(note.a, note.b));
    const nearest = Math.max(halfAt(a0, side), halfAt(b0, side)) + FOOTPATH_M + 0.2;
    const want = Math.max(nearest, note.r);
    const depth = Math.max(MIN_DEPTH_M, Math.min(34, note.dep || 10));
    const quad = (a: number, b: number, r: number, dep: number): number[] => {
      const [ax, az] = spot(a, side, r);
      const [bx, bz] = spot(b, side, r);
      const l = Math.hypot(bx - ax, bz - az) || 1;
      // Square to its own front, away from the road
      let [nx, nz] = [-(bz - az) / l, (bx - ax) / l];
      const p = spline.sampleAt((a + b) / 2);
      if ((nx * p.rx + nz * p.rz) * side < 0) [nx, nz] = [-nx, -nz];
      return [ax, az, bx, bz, bx + nx * dep, bz + nz * dep, ax + nx * dep, az + nz * dep];
    };
    let best: number[] | null = null;
    let bestScore = 0;
    // Back from the road where it is tight, or towards it where a railway runs close behind
    for (const back of [0, 1.5, -1.5, 3, -3, 5, -5, 8, -8, 12, -12, -16]) {
      if (want + back < nearest) continue;
      for (const dk of [1, 0.75, 0.55, 0.4]) {
        const dep = depth * dk;
        if (dep < MIN_DEPTH_M) continue;
        for (const [ta, tb] of [[0, 0], [0.12, 0], [0, 0.12], [0.12, 0.12], [0.3, 0], [0, 0.3], [0.25, 0.25], [0.5, 0], [0, 0.5]]) {
          const a = a0 + (b0 - a0) * ta;
          const b = b0 - (b0 - a0) * tb;
          if (b - a < MIN_WIDTH_M) continue;
          const score = (b - a) * (0.5 + 0.5 * dk) * (1 - Math.abs(back) * 0.035);
          if (score <= bestScore) continue;
          const q = quad(a, b, want + back, dep);
          if (!quadClear(obstacles, q, 0) || !quadClear(built, q, -0.35)) continue;
          best = q;
          bestScore = score;
        }
      }
    }
    return best;
  }

  buildings.sort((p, q) => p.s - q.s);
  const solid = createFootprintIndex();
  for (const b of buildings) solid.addPolygon(b.flat);

  yield;
  // --- How deep the front strip is, every few metres on each side -----------------------------------
  const cells = line.length;
  const near = { '-1': new Float32Array(cells).fill(Infinity), '1': new Float32Array(cells).fill(Infinity) };
  const far = { '-1': new Float32Array(cells), '1': new Float32Array(cells) };
  for (const b of buildings) {
    for (let i = 0; i < b.flat.length; i += 2) {
      const j = (i + 2) % b.flat.length;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.flat[j] - b.flat[i], b.flat[j + 1] - b.flat[i + 1]) / 3));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const at = locate(b.flat[i] + (b.flat[j] - b.flat[i]) * t, b.flat[i + 1] + (b.flat[j + 1] - b.flat[i + 1]) * t, b.s);
        const c = Math.round(at.s / CELL_M);
        const r = at.r * b.side;
        near[b.side][c] = Math.min(near[b.side][c], r);
        far[b.side][c] = Math.max(far[b.side][c], Math.min(MAX_DEPTH_M, r));
      }
    }
  }
  yield;
  const noted = { '-1': new Uint8Array(cells), '1': new Uint8Array(cells) };
  for (const n of [...data.buildings, ...data.edges, ...data.grounds]) {
    for (let c = Math.max(0, Math.floor(n.a / CELL_M)); c <= Math.min(cells - 1, Math.ceil(n.b / CELL_M)); c++) noted[sideOf(n.d)][c] = 1;
  }
  for (const b of data.edges) {
    for (let c = Math.max(0, Math.floor(b.a / CELL_M)); c <= Math.min(cells - 1, Math.ceil(b.b / CELL_M)); c++) {
      far[sideOf(b.d)][c] = Math.max(far[sideOf(b.d)][c], Math.min(MAX_DEPTH_M, b.r + 1.5));
    }
  }
  const strip = createFootprintIndex();
  const cellQuad = (c: number, side: 1 | -1, r0: number, r1: number): number[] => {
    const [a, b] = [c * CELL_M - CELL_M / 2, c * CELL_M + CELL_M / 2];
    return [...spot(a, side, r0), ...spot(b, side, r0), ...spot(b, side, r1), ...spot(a, side, r1)];
  };
  // Large grounds reach further back than the strip
  for (const b of buildings) strip.addPolygon(b.flat);
  for (const side of [-1, 1] as const) {
    for (let c = 0; c < cells; c++) {
      if (!noted[side][c]) continue;
      strip.addPolygon(cellQuad(c, side, halfAt(c * CELL_M, side), Math.max(OPEN_DEPTH_M, far[side][c] + 0.5)));
    }
  }

  yield;
  // --- Ground between the footpath and the fronts ----------------------------------------------------
  const kindOf = { '-1': new Array<GroundKind | null>(cells).fill(null), '1': new Array<GroundKind | null>(cells).fill(null) };
  const DEFAULT: Partial<Record<FrontKind, GroundKind>> = { house: 'soil', shed: 'soil', site: 'soil', temple: 'soil', church: 'paved', school: 'soil' };
  for (const b of data.buildings) {
    for (let c = Math.max(0, Math.ceil(b.a / CELL_M)); c <= Math.min(cells - 1, Math.floor(b.b / CELL_M)); c++) kindOf[sideOf(b.d)][c] ??= DEFAULT[b.t] ?? 'paved';
  }
  for (const g of data.grounds) {
    for (let c = Math.max(0, Math.round(g.a / CELL_M)); c <= Math.min(cells - 1, Math.round(g.b / CELL_M)); c++) kindOf[sideOf(g.d)][c] = g.t;
  }
  const grounds: FrontGround[] = [];
  const green = createFootprintIndex();
  const bare = createFootprintIndex();
  for (const side of [-1, 1] as const) {
    for (let c = 0; c < cells; c++) {
      const t = kindOf[side][c];
      if (!t) continue;
      const s = c * CELL_M;
      const r0 = halfAt(s, side) + path - 0.1;
      const front = Math.min(near[side][c], near[side][Math.max(0, c - 1)], near[side][Math.min(cells - 1, c + 1)]);
      const openPlot = !Number.isFinite(front);
      const r1 = openPlot ? Math.max(OPEN_DEPTH_M - 5, r0 + 3) : front + 1.2;
      if (r1 - r0 < 0.6) continue;
      const q = cellQuad(c, side, r0, r1);
      if (t === 'grass' || t === 'wild') {
        green.addPolygon(q);
        continue;
      }
      if (t === 'water') continue;
      bare.addPolygon(q);
      // In short pieces outwards, so that a side road cuts out only its own part
      const parts = Math.ceil((r1 - r0) / 6);
      for (let k = 0; k < parts; k++) {
        const piece = cellQuad(c, side, r0 + ((r1 - r0) * k) / parts, r0 + ((r1 - r0) * (k + 1)) / parts);
        const mx = (piece[0] + piece[2] + piece[4] + piece[6]) / 4;
        const mz = (piece[1] + piece[3] + piece[5] + piece[7]) / 4;
        if (!obstacles.isBlocked(mx, mz, 0)) grounds.push({ s, t, quad: piece });
      }
    }
  }

  yield;
  // --- Walls and fences ------------------------------------------------------------------------------
  const edges: FrontEdge[] = [];
  for (const e of data.edges) {
    const side = sideOf(e.d);
    const n = Math.max(1, Math.ceil((e.b - e.a) / 2.5));
    let run: number[] = [];
    let runS = e.a;
    const flush = (): void => {
      if (run.length >= 4) edges.push({ s: clampS(runS), t: e.t, h: Math.max(0.4, Math.min(6, e.h)), w: e.w, line: run, seed: hashCell(Math.round(runS), side, 57) });
      run = [];
    };
    for (let i = 0; i <= n; i++) {
      const s = e.a + ((e.b - e.a) * i) / n;
      if (s < 2 || s > end - 2) continue;
      const [x, z] = spot(s, side, Math.max(e.r, halfAt(s, side) + path + 0.15));
      if (obstacles.isBlocked(x, z, 0.3) || solid.isBlocked(x, z, 0.05)) {
        flush();
        continue;
      }
      if (!run.length) runS = s;
      run.push(x, z);
    }
    flush();
  }
  edges.sort((p, q) => p.s - q.s);

  yield;
  // --- Parked cars: a row in front of the buildings, and one along the footpath where it is deep enough ---
  const parked: FrontagePlan['parked'] = [];
  const fences = createFootprintIndex();
  for (const e of edges) fences.addPolyline(e.line, 0.2);
  for (const side of [-1, 1] as const) {
    for (let c = 1; c < cells - 1; c++) {
      if (kindOf[side][c] !== 'parking') continue;
      const s = c * CELL_M;
      const r0 = halfAt(s, side) + FOOTPATH_M;
      const front = Math.min(near[side][c - 1], near[side][c], near[side][c + 1]);
      const r1 = Number.isFinite(front) ? front : OPEN_DEPTH_M - 5;
      const rows = r1 - r0 > 15 ? [r1 - 3.2, r0 + 2.8] : r1 - r0 > 5.2 ? [r1 - 3] : [];
      const p = spline.sampleAt(s);
      for (const [k, at] of rows.entries()) {
        for (const ds of [-1.25, 1.25]) {
          const h = (n: number): number => hashCell(Math.round(s * 4 + ds), side * 7 + k, n);
          if (h(1) > (k ? 0.4 : 0.6)) continue;
          const [x, z] = spot(s + ds, side, at + h(2) * 0.4);
          const clear = [-1.7, 0, 1.7].every((o) => {
            const [px, pz] = [x + p.rx * o, z + p.rz * o];
            return !obstacles.isBlocked(px, pz, 0.8) && !solid.isBlocked(px, pz, 0.8) && !fences.isBlocked(px, pz, 0.9);
          });
          if (clear) parked.push({ s, x, z, yaw: Math.atan2(p.rx, p.rz) + (h(3) < 0.5 ? 0 : Math.PI), roll: h(4) });
        }
      }
    }
  }
  parked.sort((p, q) => p.s - q.s);

  yield;
  // --- Trees ---------------------------------------------------------------------------------------
  const trees: FixedPlant[] = [];
  const plant = (note: TreeNote, s: number, r: number, jitter: number): void => {
    const look = TREES[note.t] ?? TREES.mango;
    const side = sideOf(note.d);
    const base = halfAt(s, side);
    let out = Math.max(base + 0.7, r);
    let [x, z] = spot(s, side, out);
    // A tree noted inside a plot stands before the building
    while (out > base + 1 && solid.isBlocked(x, z, 0.4)) {
      out -= 0.5;
      [x, z] = spot(s, side, out);
    }
    if (solid.isBlocked(x, z, 0.3) || obstacles.isBlocked(x, z, 0.4)) return;
    const tall = Math.max(0.5, note.h * jitter);
    // Trees are cut back on the viaduct's side; low bushes need not be
    const room = tall > 5 ? Math.max(1.3, out - CROWN_CLEAR_M) : 9;
    const scale = Math.max(0.2, Math.min(tall / look.tall / look.slim, room / CROWN_R[look.kind]));
    trees.push({ kind: look.kind, x, z, scale, stretch: Math.max(0.6, Math.min(2.6, tall / (look.tall * scale))) });
  };
  for (const note of data.trees) {
    const n = Math.max(1, Math.min(40, Math.round(note.n ?? 1)));
    if (n === 1 || note.a === undefined || note.b === undefined || note.b <= note.a) {
      plant(note, note.s, note.r, 1);
      continue;
    }
    for (let i = 0; i < n; i++) {
      const h = (k: number): number => hashCell(Math.round(note.s) * 8 + i, sideOf(note.d) * 3 + k, 77);
      plant(note, note.a + ((note.b - note.a) * (i + 0.2 + 0.6 * h(1))) / n, note.r + (h(2) - 0.4) * 3, 0.8 + 0.35 * h(3));
    }
  }

  yield;
  // --- Hoardings, masts, shelters --------------------------------------------------------------------
  const things: FrontThing[] = [];
  for (const note of data.things) {
    const side = sideOf(note.d);
    const p = spline.sampleAt(clampS(note.s));
    const low = halfAt(note.s, side) + (note.t === 'bus' ? 1.5 : 1.2);
    const w = note.w ?? 4;
    const pad = note.t === 'hoarding' ? Math.min(1, w / 6) : 0.6;
    let placed = false;
    const yaw = Math.atan2(-side * p.rx, -side * p.rz);
    /** A board is turned towards the traffic, and no end of it may reach into a building. */
    const hitsBuilding = (x: number, z: number): boolean => {
      if (note.t !== 'hoarding') return false;
      const board = hoardingBoard({ side, yaw, w });
      for (const u of [-1, -0.5, 0, 0.5, 1]) {
        const [bx, bz] = [x + (board.ux * u * board.w) / 2, z + (board.uz * u * board.w) / 2];
        if (built.isBlocked(bx, bz, 0.4) || solid.isBlocked(bx, bz, 0.4)) return true;
      }
      return false;
    };
    // A few metres along or across, clear of the building that it was seen against
    for (const along of [0, -3, 3, -6, 6]) {
      for (const r of [note.r, note.r + 2, note.r - 2, note.r - 5, note.r + 5, low]) {
        if (placed) break;
        const [x, z] = spot(note.s + along, side, Math.max(low, r));
        if (obstacles.isBlocked(x, z, pad) || solid.isBlocked(x, z, pad) || hitsBuilding(x, z)) continue;
        things.push({
          s: clampS(note.s), side, t: note.t, x, z, yaw, w, h: note.h ?? 3,
          seed: hashCell(Math.round(note.s), side, 31),
        });
        placed = true;
      }
    }
  }
  things.sort((p, q) => p.s - q.s);

  const takenFlat = new Set([...taken].map((i) => outlineKey(src.outlines[i])));
  return {
    buildings, edges, grounds, trees, things, parked,
    takesOutline: (flat) => takenFlat.has(outlineKey(flat)),
    isFront: (x, z, margin = 0) => strip.isBlocked(x, z, margin),
    greenAt: (x, z) => (green.isBlocked(x, z, 0) ? 1 : bare.isBlocked(x, z, 0) ? 0 : null),
  };
}

const outlineKey = (f: ArrayLike<number>): string => `${f.length}:${f[0]}:${f[1]}:${f[2]}:${f[3]}`;
