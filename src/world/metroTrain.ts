// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import type { TrackSpline } from '../sim/spline';
import type { TrainsetInfo, WeatherMode } from '../types';
import type { FaceKit, RiderMasks } from './passengers';
import {
  FLOOR, POSTERS, SEAT_LIME, SEAT_M, SEAT_TEAL, addCeilingLines, addFloor, addHoop, addRailLoop, addSeatRow, addStrandPole, joinPrints,
  makeInteriorSheet, overhead, printed,
} from './coachInterior';
import { COACH_LAYOUT, HALF_BOGIE_M } from './corridor';
import { GeoBatch, at, canvasTexture, seededRandom } from './geoKit';
import { byWeather, isNight, mix, rainOf } from '../sim/weather';
import { litByHall } from './hallLight';
import { mirrorSkyline, shadeCoach, type CoachShape } from './trainFinish';

/**
 * Three-coach Kochi Metro train, shared by the player's train and every passing train.
 *
 * All trains use the same geometry, so extra trains cost draw calls but no memory. Coach frames
 * have +Z towards the front, +X to the left of travel and y = 0 at the track datum.
 */
export interface MetroTrain {
  group: THREE.Group;
  coaches: THREE.Group[];
  /** `frontS` is the leading end; `towards` is +1 when running with rising chainage. */
  place: (spline: TrackSpline, frontS: number, towards: 1 | -1, lateral?: (s: number) => number) => void;
  /** Slides the leaves on the platform side: 0 shut, 1 open. */
  setDoors: (progress: number, closing?: boolean, elapsedSec?: number) => void;
  setIdentity: (info: TrainsetInfo, destination: string) => void;
  /** An out-of-service train has nobody aboard. */
  setOccupied: (occupied: boolean) => void;
  /** Drops interiors and running gear from the scene when they are too far away to make out. */
  setNear: (near: boolean) => void;
  /** Gives this train tail lamps of its own, lit and seen through haze; returns how to set how much comes through, 0 to 1. */
  ownTailLamps: () => (through: number) => void;
  dispose: () => void;
}

export interface ParkedTrains {
  group: THREE.Group;
  /** Gives running gear, lamps and fittings only to coaches near the eye. */
  update: (eye: THREE.Vector3) => void;
}

export interface MetroTrainKit {
  createTrain: (info: TrainsetInfo, destination: string) => MetroTrain;
  /**
   * Trains standing empty with their lamps out, all drawn together. `frames` holds one matrix per
   * train for the front, middle and rear coach, each with +Z towards the front of the train.
   */
  createParked: (frames: [THREE.Matrix4[], THREE.Matrix4[], THREE.Matrix4[]]) => ParkedTrains;
  /** Seats people in every train, those already made and those still to come. */
  setRiders: (make: (spots: RiderSpot[], seed: number) => THREE.BufferGeometry, material: THREE.Material, masks?: RiderMasks) => void;
  /** Two in three riders of every train put on a face mask. */
  setMasked: (on: boolean) => void;
  setWeather: (mode: WeatherMode, wet?: number) => void;
  /** Riders near `eye`, a place in the world inside some coach, get heads fit for a close-up; null puts the plain ones back. */
  setCloseUp: (kit: FaceKit | null, eye?: THREE.Vector3) => void;
  /** How far the riders in a close-up have raised their heads, 0 to 1. */
  setLookUp: (k: number) => void;
  /** The lights in the coaches: 1 as usual, less so that people can see out. */
  setCabinLight: (k: number) => void;
  dispose: () => void;
}

const PARKED_DETAIL_M = 130;
export { FLOOR };
const DOOR_TOP = 3.06;
const DOOR_HALF = 0.7;
const WIN_LOW = 1.86;
const WIN_HIGH = 2.86;

/** Half body section: [half-width, height] from sill to roof crown. */
const SECTION: Array<[number, number]> = [
  [1.4, 0.9], [1.43, 1.13], [1.45, 1.5], [1.45, 2.5], [1.435, 2.9], [1.4, 3.1], [1.33, 3.32],
  [1.18, 3.5], [0.92, 3.62], [0.55, 3.7], [0, 3.73],
];

export function halfWidth(y: number): number {
  for (let i = 1; i < SECTION.length; i++) {
    const [w1, y1] = SECTION[i];
    const [w0, y0] = SECTION[i - 1];
    if (y <= y1) return w0 + ((w1 - w0) * Math.max(0, y - y0)) / (y1 - y0);
  }
  return 0;
}

/** Outward normal of the left-hand side at a height, as [x, y]. */
function sideNormal(y: number): [number, number] {
  const e = 0.12;
  const lo = Math.max(0.9, y - e);
  const hi = Math.min(3.72, y + e);
  const dx = halfWidth(hi) - halfWidth(lo);
  const dy = hi - lo;
  const l = Math.hypot(dx, dy);
  return [dy / l, -dx / l];
}

interface Hole {
  z0: number;
  z1: number;
  y0: number;
  y1: number;
}

/** One body side with real openings, as quads that follow the body section. */
function sidePanel(
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  holes: Hole[],
  side: 1 | -1,
  inset = 0,
  inward = false
): THREE.BufferGeometry {
  const uniq = (a: number[]) =>
    [...new Set(a.map((v) => Math.round(v * 1e4) / 1e4))].sort((p, q) => p - q);
  const zs = uniq([z0, z1, ...holes.flatMap((h) => [h.z0, h.z1]).filter((z) => z > z0 && z < z1)]);
  const ys = uniq([
    y0, y1,
    ...SECTION.map((s) => s[1]).filter((y) => y > y0 && y < y1),
    ...holes.flatMap((h) => [h.y0, h.y1]).filter((y) => y > y0 && y < y1),
  ]);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < zs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      const mz = (zs[i] + zs[i + 1]) / 2;
      const my = (ys[j] + ys[j + 1]) / 2;
      if (holes.some((h) => mz > h.z0 && mz < h.z1 && my > h.y0 && my < h.y1)) continue;
      const b = pos.length / 3;
      for (const [z, y] of [[zs[i], ys[j]], [zs[i + 1], ys[j]], [zs[i + 1], ys[j + 1]], [zs[i], ys[j + 1]]]) {
        const [nx, ny] = sideNormal(y);
        const f = inward ? -1 : 1;
        pos.push(side * (halfWidth(y) - inset), y, z);
        nor.push(side * nx * f, ny * f, 0);
        uv.push(z * 0.4, y * 0.4);
      }
      const outwards = (side === 1) !== inward;
      if (outwards) idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
      else idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Smooth surface from a parametric function; u runs across, v runs up. */
function surface(
  fn: (u: number, v: number) => [number, number, number],
  nu: number,
  nv: number,
  uvFn?: (p: [number, number, number], u: number, v: number) => [number, number]
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const p = fn(i / nu, j / nv);
      pos.push(...p);
      uv.push(...(uvFn ? uvFn(p, i / nu, j / nv) : ([i / nu, j / nv] as [number, number])));
    }
  }
  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * row + i;
      idx.push(a, a + 1, a + row + 1, a, a + row + 1, a + row);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// --- Cab end ---------------------------------------------------------------------------------------

/** Where the moulded nose begins, and how far it reaches at each height. */
export const NOSE_Z = 9.25;
/** The steel body ends here; from here on the cab is one moulding, painted black and turquoise. */
const CAB_Z = 7.3;
/** The picture on the moulding, in pixels: the nose unrolled, then the side of the cab. */
const MASK = { w: 1536, h: 1024, nose: 1024, side: 512 };
/** The moulding reaches down to here under the coupler. */
const SKIRT_Y = 0.2;
const maskV = (y: number): number => (y - 0.1) / 3.7;
const NOSE: Array<[number, number]> = [
  [0.42, 1.55], [0.75, 1.74], [1.1, 1.84], [1.5, 1.85], [1.9, 1.79], [2.3, 1.64], [2.7, 1.42], [3.05, 1.17],
  [3.3, 0.94], [3.5, 0.7], [3.62, 0.5], [3.73, 0.3],
];
export function noseReach(y: number): number {
  for (let i = 1; i < NOSE.length; i++) {
    if (y <= NOSE[i][0]) {
      const [y0, l0] = NOSE[i - 1];
      const [y1, l1] = NOSE[i];
      const t = Math.max(0, (y - y0) / (y1 - y0));
      return l0 + (l1 - l0) * t * t * (3 - 2 * t) * 0.35 + (l1 - l0) * t * 0.65;
    }
  }
  return NOSE[NOSE.length - 1][1];
}
/** Under the bumper the skirt draws in, to clear what stands beside the track. */
const noseWidth = (y: number) => (y < 0.62 ? 1.32 - (0.62 - y) : y < 0.9 ? 1.4 - (0.9 - y) * 0.28 : halfWidth(y));
/** Forward position of the nose skin at a point seen from the front. */
export function noseZ(x: number, y: number, lift = 0): number {
  const w = noseWidth(y) || 1e-3;
  const q = Math.min(1, Math.abs(x) / w);
  return NOSE_Z + noseReach(y) * Math.pow(1 - q ** 3.2, 1 / 2.1) + lift;
}
const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The bumper stands proud of the shell, with a hollow in the middle for the coupler. */
function bumperLift(x: number, y: number): number {
  const q = Math.min(1, Math.abs(x) / (noseWidth(y) || 1e-3));
  const proud = 0.06 * (1 - smooth(0.96, 1.0, y)) * smooth(0.56, 0.62, y) * (1 - q ** 8);
  const hollow = (1 - smooth(0.66, 0.74, Math.abs(x))) * (1 - smooth(0.87, 0.93, y)) * smooth(0.31, 0.37, y);
  return proud - 0.45 * hollow;
}
/**
 * Which way the nose faces, from its formula with the kinks of the two outlines rounded off. Normals taken from
 * the triangles follow every kink, and the sun's gleam then runs over the shell in waves.
 */
function noseNormal(x: number, y: number, z: number): THREE.Vector3 {
  const e = 0.16;
  const rounded = (f: (y: number) => number): [number, number] => {
    const [lo, hi] = [Math.max(SKIRT_Y, y - e), Math.min(3.73, y + e)];
    return [Math.max(0.05, (f(lo) + 2 * f(y) + f(hi)) / 4), (f(hi) - f(lo)) / (hi - lo)];
  };
  const [w, dw] = rounded(noseWidth);
  const [l, dl] = rounded(noseReach);
  const q = Math.min(1, Math.abs(x) / w);
  const r = Math.min(1, Math.max(0, (z - NOSE_Z) / l));
  const a = 3.2 * q ** 2.2;
  const b = 2.1 * r ** 1.1;
  return new THREE.Vector3((Math.sign(x) * a) / w, -(a * q * dw) / w - (b * r * dl) / l, b / l).normalize();
}
function noseSkin(): THREE.BufferGeometry {
  const g = surface(
    (u, v) => {
      const y = v < 0.94 ? SKIRT_Y + (v / 0.94) * (3.62 - SKIRT_Y) : 3.62 + ((v - 0.94) / 0.06) * 0.11;
      const a = (1 - u * 2) * (Math.PI / 2);
      const q = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.72);
      const x = -q * noseWidth(y);
      return [x, y, noseZ(x, y, bumperLift(x, y))];
    },
    64,
    76,
    ([, y], u) => [(u * MASK.nose) / MASK.w, maskV(y)]
  );
  const { position, normal } = g.attributes;
  const own = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    // The bumper has edges of its own
    const k = smooth(0.98, 1.06, y);
    if (k === 0) continue;
    own.fromBufferAttribute(normal, i).lerp(noseNormal(position.getX(i), y, position.getZ(i)), k).normalize();
    normal.setXYZ(i, own.x, own.y, own.z);
  }
  return g;
}
/** One side of the moulded cab behind the nose, from the sill up over the roof. */
function cabSide(side: 1 | -1): THREE.BufferGeometry {
  // It reaches a little under the nose, so that no slit shows along the joint
  const g = sidePanel(CAB_Z, NOSE_Z + 0.02, 0.62, 3.73, [], side);
  const { position, uv } = g.attributes;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    if (y < 0.9) position.setX(i, side * noseWidth(y));
    uv.setXY(i, (MASK.nose + ((position.getZ(i) - CAB_Z) / (NOSE_Z - CAB_Z)) * MASK.side) / MASK.w, maskV(y));
  }
  return g;
}
/** A patch lying just off the nose skin, for lamps, displays and lettering. */
function nosePatch(x0: number, x1: number, y0: number, y1: number, lift: number): THREE.BufferGeometry {
  return surface((u, v) => {
    const x = x0 + (x1 - x0) * u;
    const y = y0 + (y1 - y0) * v;
    return [x, y, noseZ(x, y, lift)];
  }, 10, 3);
}

/** Outlines on the nose that both of its pictures need. */
const SURROUND: Array<[number, number]> = [[0, 3.53], [0.38, 3.51], [0.72, 3.42], [0.99, 3.23], [1.13, 2.97], [1.14, 2.7], [1.07, 2.38], [0.93, 2.07], [0.7, 1.78], [0.4, 1.56], [0.1, 1.44], [0, 1.43]];

/**
 * The moulded cab: turquoise shell, black V-shaped screen, black sides with the cab door, grey apron. `rough` gives
 * the same outlines as roughness, in the green channel: glass, then lacquer, then a matt bumper and skirt.
 */
function makeMaskTexture(rough = false): THREE.CanvasTexture {
  type Pt = [number, number];
  const Y = (y: number) => (1 - maskV(y)) * MASK.h;
  /** A point of the nose as seen from the front. */
  const front = ([x, y]: Pt): Pt => {
    const q = Math.min(1, Math.abs(x) / noseWidth(y));
    const a = Math.asin(Math.pow(q, 1 / 0.72));
    return [(0.5 + (Math.sign(x) * a) / Math.PI) * MASK.nose, Y(y)];
  };
  /** A point of the nose as seen from the side. */
  const flank = (s: number) => ([z, y]: Pt): Pt => {
    const r = Math.min(1, Math.max(0, (z - NOSE_Z) / noseReach(y)));
    return front([s * noseWidth(y) * Math.pow(1 - Math.pow(r, 2.1), 1 / 3.2), y]);
  };
  const cab = ([z, y]: Pt): Pt => [MASK.nose + ((z - CAB_Z) / (NOSE_Z - CAB_Z)) * MASK.side, Y(y)];
  const TURQUOISE = '#009298';
  const BLACK = '#0d1114';
  const APRON = '#262c31';

  const SHRINK = rough ? 0.5 : 1;
  const texture = canvasTexture(MASK.w * SHRINK, MASK.h * SHRINK, (ctx) => {
    ctx.scale(SHRINK, SHRINK);
    /** Closed outline with rounded corners, followed in short steps because the picture is unrolled. */
    const path = (pts: Pt[], to: (p: Pt) => Pt, r = 0.12) => {
      ctx.beginPath();
      let begun = false;
      const go = (p: Pt) => {
        const [x, y] = to(p);
        if (begun) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        begun = true;
      };
      const towards = (a: Pt, b: Pt, d: number): Pt => {
        const k = d / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
        return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      };
      const n = pts.length;
      const corners = pts.map((p, i) => {
        const before = pts[(i + n - 1) % n];
        const after = pts[(i + 1) % n];
        const reach = (o: Pt) => Math.min(r, Math.hypot(o[0] - p[0], o[1] - p[1]) / 2);
        return { from: towards(p, before, reach(before)), p, to: towards(p, after, reach(after)) };
      });
      corners.forEach(({ from, p, to: end }, i) => {
        for (let k = 0; k <= 6; k++) {
          const t = k / 6;
          const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
          go([from[0] * a + p[0] * b + end[0] * c, from[1] * a + p[1] * b + end[1] * c]);
        }
        const next = corners[(i + 1) % n].from;
        for (let k = 1; k < 12; k++) go([end[0] + ((next[0] - end[0]) * k) / 12, end[1] + ((next[1] - end[1]) * k) / 12]);
      });
      ctx.closePath();
    };
    const both = (pts: Pt[]): Pt[] => [...pts, ...pts.slice().reverse().map(([x, y]): Pt => [-x, y])];
    const fill = (c: string | CanvasGradient) => {
      ctx.fillStyle = c;
      ctx.fill();
    };
    const line = (c: string, w: number) => {
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.stroke();
    };

    if (rough) {
      const matt = (k: number) => `rgb(0,${Math.round(255 * k)},0)`;
      ctx.fillStyle = matt(0.17);
      ctx.fillRect(0, 0, MASK.w, MASK.h);
      path(both(SURROUND), front, 0.16);
      fill(matt(0.05));
      ctx.fillStyle = matt(0.78);
      ctx.fillRect(0, Y(0.99), MASK.w, MASK.h);
      return;
    }

    ctx.fillStyle = TURQUOISE;
    ctx.fillRect(0, 0, MASK.w, MASK.h);

    // The black of the sides sweeps down from the band over the doors and ends in a point beside the lamps
    const sweep: Pt[] = [[6.9, 3.33], [7.9, 3.33], [8.7, 3.22], [9.28, 2.95], [9.58, 2.5], [9.66, 2.05], [9.6, 1.72], [9.2, 1.95], [6.9, 1.95]];
    for (const s of [-1, 1]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, MASK.nose, MASK.h);
      ctx.clip();
      path(sweep, flank(s), 0.16);
      fill(BLACK);
      ctx.restore();
    }

    // Screen surround, and the glass
    path(both(SURROUND), front, 0.16);
    fill(BLACK);
    line('rgba(0,0,0,0.5)', 3);
    path(both([[0, 3.33], [0.42, 3.31], [0.76, 3.22], [0.97, 3.05], [1.03, 2.84], [1.0, 2.55], [0.87, 2.1], [0.4, 2.06], [0, 2.05]]), front, 0.1);
    const sky = ctx.createLinearGradient(0, Y(3.33), 0, Y(2.05));
    // Only what shows through the glass: the sky in it is mirrored, not painted
    sky.addColorStop(0, '#0e1417');
    sky.addColorStop(0.7, '#141c20');
    sky.addColorStop(1, '#1f292d');
    fill(sky);
    line('rgba(150,168,172,0.3)', 2);
    // The mark of the metro at the foot of the surround
    ctx.beginPath();
    [[[-0.17, 1.68], [-0.17, 1.55]], [[-0.06, 1.68], [-0.155, 1.615], [-0.06, 1.55], [0.02, 1.68], [0.1, 1.55]], [[0.07, 1.63], [0.1, 1.68], [0.18, 1.55]]].forEach((l) =>
      l.forEach((q, i) => {
        const [x, y] = front(q as Pt);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      })
    );
    ctx.lineJoin = 'bevel';
    line('#c5cccd', 4.5);

    // Lamp housings: upright at the inner end, then swept outwards
    for (const s of [-1, 1]) {
      path(LAMP_HOUSING.map(([x, y]): Pt => [s * x, y]), front, 0.06);
      fill('#0b0e10');
      line('rgba(206,222,222,0.55)', 2);
    }

    // Dark bumper and skirt, with ribs at each corner and the hollow for the coupler
    ctx.fillStyle = APRON;
    ctx.fillRect(0, Y(0.99), MASK.w, MASK.h);
    for (const s of [-1, 1]) {
      for (let y = 0.92; y > 0.68; y -= 0.042) {
        path([[s * 0.84, y], [s * 1.2, y], [s * 1.2, y - 0.02], [s * 0.84, y - 0.02]], front, 0.002);
        fill('#0d1012');
      }
    }
    path(both([[0.71, 0.91], [0.71, 0.34]]), front, 0.06);
    fill('#060708');

    // Side of the cab
    ctx.save();
    ctx.beginPath();
    ctx.rect(MASK.nose, 0, MASK.side, MASK.h);
    ctx.clip();
    path(sweep, cab, 0.16);
    fill(BLACK);
    // The crew's door: its joint, tall window and recessed handle
    path([[CREW_DOOR.z0, 3.1], [CREW_DOOR.z1, 3.1], [CREW_DOOR.z1, 1.08], [CREW_DOOR.z0, 1.08]], cab, 0.1);
    line('rgba(0,0,0,0.75)', 4);
    path([[CREW_DOOR.z0 + 0.012, 3.088], [CREW_DOOR.z1 - 0.012, 3.088], [CREW_DOOR.z1 - 0.012, 1.092], [CREW_DOOR.z0 + 0.012, 1.092]], cab, 0.09);
    line('rgba(255,255,255,0.13)', 2);
    path([[7.9, 2.98], [8.22, 2.98], [8.22, 1.78], [7.9, 1.78]], cab, 0.03);
    fill('#1a252b');
    line('#c3cacc', 4);
    path([[8.14, 1.7], [8.34, 1.7], [8.34, 1.47], [8.14, 1.47]], cab, 0.03);
    fill('#067f82');
    line('rgba(0,0,0,0.4)', 2);
    path([[8.17, 1.64], [8.25, 1.64], [8.25, 1.53], [8.17, 1.53]], cab, 0.01);
    fill('#c9cfd0');
    ctx.restore();
  });
  if (rough) texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

const CREW_DOOR = { z0: 7.75, z1: 8.45 };
/** Outline of the right-hand lamp seen from the front, and the two lit lines inside it. */
const LAMP_HOUSING: Array<[number, number]> = [
  [0.61, 1.07], [0.66, 1.25], [0.76, 1.4], [0.95, 1.53], [1.28, 1.66], [1.24, 1.56], [1.05, 1.43], [0.9, 1.29], [0.83, 1.16], [0.8, 1.06],
];
const LAMP_LINES: Array<Array<[number, number]>> = [
  [[0.67, 1.12], [0.715, 1.26], [0.81, 1.385], [0.98, 1.495], [1.19, 1.59]],
  [[0.745, 1.11], [0.785, 1.22], [0.87, 1.335], [1.02, 1.445], [1.18, 1.54]],
];

/** Corrugated roof sheet. One tile is eight ribs across and 2.5 m along; `relief` gives the slopes for the light. */
const RIB_M = 0.085;
function makeRoofTexture(relief: boolean): THREE.CanvasTexture {
  const t = canvasTexture(256, 64, (ctx) => {
    for (let x = 0; x < 256; x++) {
      const a = ((x + 0.5) / 32) * Math.PI * 2;
      // Flat crests with narrow grooves between them
      const groove = Math.pow(0.5 - 0.5 * Math.cos(a), 3);
      if (relief) {
        const slope = -3 * Math.pow(0.5 - 0.5 * Math.cos(a), 2) * 0.5 * Math.sin(a) * -0.75;
        const l = Math.hypot(slope, 1);
        ctx.fillStyle = `rgb(${Math.round(127.5 + (127.5 * slope) / l)},128,${Math.round(127.5 + 127.5 / l)})`;
      } else {
        const v = Math.round(232 - groove * 132);
        ctx.fillStyle = `rgb(${v},${v + 2},${v + 2})`;
      }
      ctx.fillRect(x, 0, 1, 64);
    }
    if (relief) return;
    ctx.fillStyle = 'rgba(60,68,72,0.45)';
    ctx.fillRect(0, 0, 256, 1);
  }, true);
  if (relief) t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Soft dark edge, full at the corner where u and v are 0. */
function makeShadeTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 64, (ctx) => {
    const img = ctx.createImageData(64, 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const d = Math.min(1, Math.hypot(x, 63 - y) / 62);
        img.data[(y * 64 + x) * 4 + 3] = Math.round(255 * 0.62 * (1 - d) ** 1.7);
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

/** Brushed stainless sheet, with a weld line every 2.5 m. */
function makeSteelTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = '#e4e8e9';
    ctx.fillRect(0, 0, 256, 256);
    // The grain is finer than the eye can part from a few metres away, so it is faint
    const r = seededRandom(3);
    for (let y = 0; y < 256; y++) {
      ctx.fillStyle = r() < 0.5 ? `rgba(255,255,255,${r() * 0.06})` : `rgba(70,84,90,${r() * 0.035})`;
      ctx.fillRect(0, y, 256, 1);
    }
    ctx.fillStyle = 'rgba(70,82,88,0.28)';
    ctx.fillRect(0, 0, 1, 256);
  }, true);
}

// --- Lettering ------------------------------------------------------------------------------------

const SIGN = { w: 1024, h: 256 };
type SignKey = 'dest' | 'name' | 'num0' | 'num1' | 'num2' | 'label0' | 'label1' | 'label2';
const SIGN_AT: Record<SignKey, [number, number, number, number]> = {
  dest: [0, 0, 640, 96],
  name: [0, 96, 512, 160],
  num0: [640, 0, 192, 64],
  num1: [832, 0, 192, 64],
  num2: [640, 64, 192, 64],
  label0: [512, 128, 512, 42],
  label1: [512, 170, 512, 42],
  label2: [512, 212, 512, 42],
};
function signUv(g: THREE.BufferGeometry, key: SignKey): THREE.BufferGeometry {
  const [x, y, w, h] = SIGN_AT[key];
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (x + uv.getX(i) * w) / SIGN.w, 1 - (y + (1 - uv.getY(i)) * h) / SIGN.h);
  }
  return g;
}
function drawSigns(ctx: CanvasRenderingContext2D, info: TrainsetInfo, destination: string): void {
  const no = (info.id.replace(/\D+/g, '') || '13').padStart(2, '0');
  ctx.clearRect(0, 0, SIGN.w, SIGN.h);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#050708';
  ctx.fillRect(0, 0, 640, 96);
  ctx.fillStyle = '#ffa826';
  ctx.font = '800 62px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`${no.padStart(4, '0')}  ${destination}`, 320, 50);
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  for (let x = 0; x < 640; x += 6) ctx.fillRect(x, 0, 1.6, 96);
  for (let y = 0; y < 96; y += 6) ctx.fillRect(0, y, 640, 1.6);
  ctx.fillStyle = '#eaf4f4';
  ctx.font = '700 56px "Noto Sans Malayalam", "Malayalam Sangam MN", Inter, sans-serif';
  ctx.fillText(info.nameMl, 256, 138);
  ctx.font = '800 54px Inter, sans-serif';
  ctx.fillText(info.name.toUpperCase(), 256, 212);
  (['A', 'B', 'C'] as const).forEach((c, i) => {
    const [x, y, w, h] = SIGN_AT[`num${i}` as SignKey];
    ctx.font = '800 50px Inter, sans-serif';
    ctx.fillStyle = '#eef3f3';
    ctx.fillText(`${c}1${no}`, x + w / 2, y + h / 2 + 2);
    const [lx, ly, lw, lh] = SIGN_AT[`label${i}` as SignKey];
    ctx.font = '800 32px Inter, sans-serif';
    ctx.fillStyle = '#27343b';
    ctx.fillText(`${c}0${no}  ${info.name.toUpperCase()}`, lx + lw / 2, ly + lh / 2 + 2);
  });
}

// --- Coach construction -------------------------------------------------------------------------------

const PALE = 0xe9ebe6;
/** The light grey of the doors, seen from inside. */
const DOOR_GREY = 0xd3d8d8;
/** How far the lining stands in from the skin. */
const LINING = 0.09;

interface CoachGeos {
  /** Seen at any distance. */
  body: Map<string, THREE.BufferGeometry>;
  /** Seats and running gear. */
  detail: Map<string, THREE.BufferGeometry>;
  /** Platform-side leaves, split by which way they slide. */
  leaves: [Map<string, THREE.BufferGeometry>, Map<string, THREE.BufferGeometry>];
  riders: RiderSpot[];
}

/** A flat outline drawn in [z, y] and laid against the body side, `out` from its skin. */
function onSide(shape: THREE.Shape, side: 1 | -1, out: number, corner = 5): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(shape, corner);
  const { position, normal } = g.attributes;
  for (let i = 0; i < position.count; i++) {
    const [z, y] = [position.getX(i), position.getY(i)];
    const [nx, ny] = sideNormal(y);
    position.setXYZ(i, side * (halfWidth(y) + out), y, z);
    normal.setXYZ(i, side * nx, ny, 0);
  }
  if (side === 1) {
    const idx = g.index!;
    for (let i = 0; i < idx.count; i += 3) {
      const keep = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, keep);
    }
  }
  return g;
}

/** The same outline laid against the inside of the coach, `inset` from the skin. */
function onLining(shape: THREE.Shape, side: 1 | -1, inset: number): THREE.BufferGeometry {
  const g = onSide(shape, side, -inset, 3);
  const { normal } = g.attributes;
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), 0);
  const idx = g.index!;
  for (let i = 0; i < idx.count; i += 3) {
    const keep = idx.getX(i + 1);
    idx.setX(i + 1, idx.getX(i + 2));
    idx.setX(i + 2, keep);
  }
  return g;
}

/** Black rubber with rounded corners round a window, seen from the seats. */
function addInnerFrame(b: GeoBatch, h: Hole, side: 1 | -1, inset: number, wide: number): void {
  const s = roundRect(new THREE.Shape(), h, wide, 0.1);
  s.holes.push(roundRect(new THREE.Path(), h, -0.016, 0.075));
  const g = onLining(s, side, inset + 0.003);
  b.add('inside', g, undefined, 0x171b1d);
  g.dispose();
}

/** Where a flat piece faces into the coach from its side. */
const onWall = (side: 1 | -1, y: number, z: number, inset: number): THREE.Matrix4 => at(side * (halfWidth(y) - inset), y, z, 0, -side * (Math.PI / 2));

function roundRect<T extends THREE.Path>(p: T, h: Hole, grow: number, r: number): T {
  const [x0, x1, y0, y1] = [h.z0 - grow, h.z1 + grow, h.y0 - grow, h.y1 + grow];
  p.moveTo(x0 + r, y0);
  p.lineTo(x1 - r, y0);
  p.quadraticCurveTo(x1, y0, x1, y0 + r);
  p.lineTo(x1, y1 - r);
  p.quadraticCurveTo(x1, y1, x1 - r, y1);
  p.lineTo(x0 + r, y1);
  p.quadraticCurveTo(x0, y1, x0, y1 - r);
  p.lineTo(x0, y0 + r);
  p.quadraticCurveTo(x0, y0, x0 + r, y0);
  return p;
}

/** Slim steel rim with rounded corners round a black seal, and the sides of the opening behind it. */
function addWindowFrame(b: GeoBatch, h: Hole, side: 1 | -1, out: number, deep: number): void {
  const ring = (key: string, outer: number, inner: number, r: number, lift: number, color: number) => {
    const s = roundRect(new THREE.Shape(), h, outer, r + outer);
    s.holes.push(roundRect(new THREE.Path(), h, inner, r + inner));
    const g = onSide(s, side, out + lift);
    b.add(key, g, undefined, color);
    g.dispose();
  };
  ring('paint', 0.034, 0.004, 0.09, 0.008, 0x9da5a8);
  ring('paint', 0.006, -0.028, 0.09, 0.006, 0x0c1012);
  const t = 0.024;
  const mid = (h.y0 + h.y1) / 2;
  const x = (y: number) => side * (halfWidth(y) + out - deep / 2 - 0.002);
  const zc = (h.z0 + h.z1) / 2;
  const w = h.z1 - h.z0;
  for (const y of [h.y0 + t / 2, h.y1 - t / 2]) b.box('paint', deep, t, w, at(x(y), y, zc), 0x0f1315);
  for (const z of [h.z0 + t / 2, h.z1 - t / 2]) b.box('paint', deep, h.y1 - h.y0, t, at(x(mid), mid, z), 0x0f1315);
}

function glazing(h: Hole, side: 1 | -1, inset: number): THREE.BufferGeometry {
  return sidePanel(h.z0, h.z1, h.y0, h.y1, [], side, inset);
}

/** How thick a leaf is, how far its face stands off the body when shut, and how far it swings out to slide. */
const LEAF = { thick: 0.05, proud: 0.006, out: 0.078, slide: 0.66 };

/** One leaf of a double door, shut position. `dir` is the way it opens. Only leaves that move get a shadow. */
function addLeaf(b: GeoBatch, dz: number, dir: 1 | -1, side: 1 | -1, moves: boolean): void {
  const z0 = (dir === 1 ? dz : dz - DOOR_HALF) + 0.006;
  const z1 = z0 + DOOR_HALF - 0.012;
  const [y0, y1] = [FLOOR - 0.002, DOOR_TOP - 0.024];
  const back = LEAF.thick - LEAF.proud;
  const win: Hole = { z0: z0 + 0.145, z1: z1 - 0.145, y0: 1.72, y1: 2.82 };
  for (const inward of [false, true]) {
    const skin = sidePanel(z0, z1, y0, y1, [win], side, inward ? back : -LEAF.proud, inward);
    // Brushed upright, across the grain of the body, so that the two never run into one another
    const { uv } = skin.attributes;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) + 0.6, uv.getX(i));
    if (inward) b.add('inside', skin, undefined, DOOR_GREY);
    else b.add('steel', skin, undefined, 0xf1f4f5);
    skin.dispose();
  }
  addInnerFrame(b, win, side, back, 0.03);
  const warning = printed('seam', 0.085, 0.085);
  b.add('print', warning, onWall(side, 2.24, dz + dir * 0.078, back + 0.004));
  warning.dispose();
  addWindowFrame(b, win, side, LEAF.proud, LEAF.thick - 0.004);
  b.add('glass', glazing(win, side, 0.02));
  // The four edges of the leaf, with a rubber seal down both sides of its face
  const x = (y: number, u: number) => side * (halfWidth(y) + LEAF.proud - u * LEAF.thick);
  const RUBBER = 0x14181a;
  for (const z of [z0, z1]) {
    b.add('steel', surface((u, v) => [x(y0 + (y1 - y0) * v, u), y0 + (y1 - y0) * v, z], 1, 8), undefined, z === (dir === 1 ? z0 : z1) ? RUBBER : 0x8d9598);
  }
  for (const y of [y0, y1]) b.add('steel', surface((u, v) => [x(y, u), y, z0 + (z1 - z0) * v], 1, 1), undefined, 0x8d9598);
  const seam = dir === 1 ? z0 : z1;
  const tail = dir === 1 ? z1 : z0;
  const strip = (from: number, w: number, color: number) =>
    b.add('paint', sidePanel(Math.min(from, from + w), Math.max(from, from + w), y0, y1, [], side, -LEAF.proud - 0.002), undefined, color);
  strip(seam, dir * 0.024, RUBBER);
  strip(tail, -dir * 0.014, 0x2a3033);
  if (!moves) return;
  // Its shadow on the body: behind the trailing edge and below. It lies inside the wall until the leaf comes out.
  const [reach, drop] = [0.17, 0.15];
  const low = Math.max(0.91, y0 - drop);
  const wall = (y: number) => side * (halfWidth(y) + 0.021 - LEAF.out);
  const patch = (za: number, zb: number, ya: number, yb: number, uvFn: (u: number, v: number) => [number, number]) =>
    b.add('shade', surface((u, v) => [wall(ya + (yb - ya) * v), ya + (yb - ya) * v, za + (zb - za) * u], 1, 6, (_p, u, v) => uvFn(u, v)));
  patch(tail, tail + dir * reach, y0, y1, (u) => [u, 0]);
  patch(seam, tail, low, y0, (_u, v) => [1 - v, 0]);
  patch(tail, tail + dir * reach, low, y0, (u, v) => [u, 1 - v]);
}

function addBogie(b: GeoBatch, z: number): void {
  const F = 0x343a3d;
  for (const sx of [-1, 1]) {
    // Fabricated side frame, dropped in the middle
    const f = new THREE.Shape();
    f.moveTo(-1.62, 0.5);
    f.lineTo(-1.55, 0.68);
    f.lineTo(-0.72, 0.68);
    f.lineTo(-0.5, 0.52);
    f.lineTo(0.5, 0.52);
    f.lineTo(0.72, 0.68);
    f.lineTo(1.55, 0.68);
    f.lineTo(1.62, 0.5);
    f.lineTo(0.78, 0.44);
    f.lineTo(0.5, 0.28);
    f.lineTo(-0.5, 0.28);
    f.lineTo(-0.78, 0.44);
    const g = new THREE.ExtrudeGeometry(f, { depth: 0.16, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1 });
    b.add('dark', g, at(sx * 1.03 - 0.08, 0, z, 0, Math.PI / 2, 0), F);
    g.dispose();
    for (const az of [-1.1, 1.1]) {
      const wheel = new THREE.LatheGeometry(
        [[0.08, 0.09], [0.13, 0.09], [0.15, 0.04], [0.32, 0.04], [0.35, 0.067], [0.42, 0.067], [0.425, -0.045], [0.452, -0.052], [0.452, -0.075], [0.34, -0.075], [0.3, -0.03], [0.08, -0.03]].map(
          ([r, y]) => new THREE.Vector2(r, y)
        ),
        28
      );
      b.add('dark', wheel, at(sx * 0.7535, 0.482, z + az, 0, 0, -sx * (Math.PI / 2)), 0x6f7476);
      wheel.dispose();
      const box = new THREE.CylinderGeometry(0.15, 0.15, 0.2, 16);
      b.add('dark', box, at(sx * 1.08, 0.482, z + az, 0, 0, Math.PI / 2), 0x4b5254);
      box.dispose();
      const spring = new THREE.CylinderGeometry(0.1, 0.12, 0.17, 12);
      for (const o of [-0.22, 0.22]) b.add('dark', spring, at(sx * 1.03, 0.61, z + az + o), 0x15181a);
      spring.dispose();
      b.box('dark', 0.1, 0.2, 0.34, at(sx * 0.93, 0.5, z + az * 0.5), 0x5b3a2e);
    }
    const bag = new THREE.CylinderGeometry(0.27, 0.27, 0.24, 20);
    b.add('dark', bag, at(sx * 0.98, 0.76, z), 0x121416);
    bag.dispose();
    // Collector shoe on its insulated beam
    b.box('dark', 0.1, 0.1, 0.9, at(sx * 1.19, 0.34, z), 0x8a6a35);
    b.box('dark', 0.16, 0.04, 0.24, at(sx * 1.27, 0.24, z), 0x3a3f42);
  }
  for (const az of [-1.1, 1.1]) {
    const axle = new THREE.CylinderGeometry(0.075, 0.075, 2.1, 12);
    b.add('dark', axle, at(0, 0.482, z + az, 0, 0, Math.PI / 2), 0x55595b);
    axle.dispose();
    b.box('dark', 0.7, 0.42, 0.46, at(0.12, 0.5, z + az * 0.62), 0x2a2f31);
  }
  b.box('dark', 1.9, 0.22, 0.5, at(0, 0.6, z), F);
}

/** Height of the roof skin at a distance from the middle. */
function roofY(x: number): number {
  for (let i = SECTION.length - 1; i > 0; i--) {
    const [w1, y1] = SECTION[i];
    const [w0, y0] = SECTION[i - 1];
    if (x <= w0) return y1 + ((y0 - y1) * (x - w1)) / (w0 - w1);
  }
  return SECTION[0][1];
}

/** The corrugated sheet from gutter to gutter; its ribs run along the coach. */
function roofSheet(z0: number, z1: number, breaks: number[]): THREE.BufferGeometry {
  const half: Array<[number, number]> = [[halfWidth(3.33), 3.33], ...SECTION.filter(([, y]) => y > 3.34)];
  const line = [...half, ...half.slice(0, -1).reverse().map(([x, y]): [number, number] => [-x, y])];
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const n = line.length - 1;
  const zs = [z0, ...breaks.filter((z) => z > z0 && z < z1).sort((p, q) => p - q), z1];
  return surface(
    (u, v) => {
      const [x, y] = line[Math.round(u * n)];
      return [x, y, zs[Math.round(v * (zs.length - 1))]];
    },
    n,
    zs.length - 1,
    (p, u) => [along[Math.round(u * n)] / (RIB_M * 8), p[2] * 0.4]
  );
}

/** The air-conditioning units: their middles along the coach, and half their length with a ramp at each end. */
const UNIT = { at: [-5.4, 3.9], half: 2.57, ramp: 0.42 };

/** Steel housing of an air-conditioning unit: upright sides with small openings, ramps at both ends, fans on top. */
function addRoofUnit(b: GeoBatch, d: GeoBatch, zc: number): void {
  const half: Array<[number, number]> = [[1.235, 3.42], [1.19, 3.72], [1.06, 3.86], [0.6, 3.92], [0, 3.93]];
  const top = [...half, ...half.slice(0, -1).reverse().map(([x, y]): [number, number] => [-x, y])];
  const flat = top.map(([x]): [number, number] => [x, roofY(Math.abs(x)) - 0.012]);
  const L = UNIT.half - UNIT.ramp;
  const rings: Array<[Array<[number, number]>, number]> = [[flat, zc - UNIT.half], [top, zc - L], [top, zc + L], [flat, zc + UNIT.half]];
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < top.length - 1; i++) {
      // Each face on its own, so that the edges stay crisp
      const corner = (u: number, v: number): [number, number, number] => {
        const [ring, z] = rings[r + Math.round(v)];
        const [x, y] = ring[i + Math.round(u)];
        return [x, y, z];
      };
      const face = surface(corner, 1, 1);
      b.add('paint', face, undefined, r === 1 ? 0x8b9396 : 0x7e8689);
      face.dispose();
    }
  }
  const slot = new THREE.ShapeGeometry(roundRect(new THREE.Shape(), { z0: -0.1, z1: 0.1, y0: -0.045, y1: 0.045 }, 0, 0.035), 4);
  for (const side of [1, -1]) {
    for (const o of [-1.7, -1.02, -0.34, 0.34, 1.02, 1.7]) {
      d.add('paint', slot, at(side * 1.221, 3.55, zc + o, 0, side * (Math.PI / 2), 0).multiply(at(0, 0, 0, -0.149)), 0x0b0e10);
    }
  }
  slot.dispose();
  for (const o of [-1.1, 0, 1.1]) {
    const fan = new THREE.CylinderGeometry(0.36, 0.36, 0.05, 24);
    d.add('dark', fan, at(0, 3.93, zc + o), 0x1c2022);
    fan.dispose();
    for (let k = 0; k < 4; k++) d.box('paint', 0.68, 0.012, 0.02, at(0, 3.962, zc + o, 0, (k * Math.PI) / 4), 0x9aa1a3);
  }
}

/** Riders this near a close-up camera are drawn in full. */
const CLOSE_M = 5.5;
/** How far the overhead rails reach past the seats, and how far a hoop stands from its doorway. */
const RAIL_OVER = 0.5;
const HOOP_CLEAR = 0.1;

/** Someone on board: where they stand, or where their hips rest when seated. */
export interface RiderSpot {
  matrix: THREE.Matrix4;
  seated: boolean;
}

function buildCoach(index: 0 | 1 | 2): CoachGeos {
  const cab = index !== 1;
  // The rear car is the front car turned round, so both are built facing forwards
  const zFront = cab ? NOSE_Z : 10.72;
  const zRear = -10.72;
  const doors = (cab ? COACH_LAYOUT[0].doors : COACH_LAYOUT[1].doors) as readonly number[];
  /** Local side of the platform doors. The rear car is turned, so its platform side is mirrored. */
  const platformSide: 1 | -1 = index === 2 ? -1 : 1;
  const b = new GeoBatch();
  const d = new GeoBatch();
  const rand = seededRandom(100 + index);
  const riders: RiderSpot[] = [];

  /** The slanting panels between the walls and the ceiling. */
  const cove = (side: number, z: number) => at(side * 1.07, 3.17, z, 0, 0, side * -0.55);

  const windows: Hole[] = [];
  const bays = [...doors].sort((p, q) => p - q);
  for (let i = 0; i < bays.length - 1; i++) {
    const a = bays[i] + DOOR_HALF;
    const c = bays[i + 1] - DOOR_HALF;
    const pad = (c - a) * 0.17;
    windows.push({ z0: a + pad, z1: c - pad, y0: WIN_LOW, y1: WIN_HIGH });
  }
  const tail = bays[0] - DOOR_HALF;
  if (tail - zRear > 1.4) windows.push({ z0: zRear + 0.5, z1: tail - 0.4, y0: WIN_LOW, y1: WIN_HIGH });
  if (!cab) windows.push({ z0: -(tail - 0.4), z1: -(zRear + 0.5), y0: WIN_LOW, y1: WIN_HIGH });
  /** Where the steel body ends at the front. */
  const zSteel = cab ? CAB_Z : zFront;
  const doorHoles: Hole[] = doors.map((z) => ({ z0: z - DOOR_HALF, z1: z + DOOR_HALF, y0: FLOOR - 0.02, y1: DOOR_TOP }));
  const holes = [...windows, ...doorHoles];

  const lampDisc = new THREE.CylinderGeometry(0.042, 0.042, 0.02, 14);
  for (const side of [1, -1] as const) {
    b.add('steel', sidePanel(zRear, zSteel, 0.9, 3.1, holes, side));
    // The joint between the upper and lower sheets
    b.add('paint', sidePanel(zRear, zSteel, 1.692, 1.702, doorHoles, side, -0.002), undefined, 0x6d7578);
    // Black band above the doors, with the gutter along the edge of the roof
    b.add('paint', sidePanel(zRear, zSteel, 3.1, 3.33, [], side), undefined, 0x14181b);
    b.box('steel', 0.03, 0.022, zSteel - zRear, at(side * (halfWidth(3.335) + 0.004), 3.335, (zSteel + zRear) / 2), 0xc4cacc);
    b.box('paint', 0.03, 0.05, zSteel - zRear, at(side * 1.415, 0.96, (zSteel + zRear) / 2), 0x3b4346);
    for (const w of windows) {
      addWindowFrame(b, w, side, 0, 0.09);
      b.add('glass', glazing(w, side, 0.025));
    }
    if (cab) {
      b.add('mask', cabSide(side));
      // Grab rails on both sides of the crew's door, and the step under it
      const rail = new THREE.CylinderGeometry(0.016, 0.016, 1.15, 8);
      for (const z of [CREW_DOOR.z0 - 0.14, CREW_DOOR.z1 + 0.14]) {
        b.add('steel', rail, at(side * 1.505, 1.86, z));
        for (const y of [1.3, 2.42]) b.box('steel', 0.07, 0.03, 0.03, at(side * 1.475, y, z));
      }
      rail.dispose();
      b.box('dark', 0.14, 0.05, 0.6, at(side * 1.38, 0.64, 8.1), 0x3b4144);
    }
    // Shut doors on the side away from the platform
    if (side !== platformSide) for (const z of doors) for (const dir of [1, -1] as const) addLeaf(b, z, dir, side, false);
    for (const z of doors) {
      // Door surround, threshold and the indicator lamp over it
      for (const o of [-DOOR_HALF, DOOR_HALF]) b.box('paint', 0.07, DOOR_TOP - FLOOR, 0.03, at(side * 1.43, 2.09, z + o), 0x23282b);
      b.box('paint', 0.09, 0.04, DOOR_HALF * 2, at(side * 1.42, DOOR_TOP, z), 0x23282b);
      b.box('steel', 0.12, 0.05, DOOR_HALF * 2 + 0.1, at(side * 1.42, FLOOR - 0.03, z));
      b.add('amber', lampDisc, at(side * (halfWidth(3.215) + 0.004), 3.215, z, 0, 0, Math.PI / 2 + side * 0.3));
      b.box(
        'intDoorLamp',
        0.032,
        0.018,
        0.16,
        cove(side, z).multiply(at(side * 0.16, -0.035, 0))
      );
    }
    // Lettering
    const flat = (w: number, h: number, key: SignKey, y: number, z: number, out: number) => {
      const g = signUv(new THREE.PlaneGeometry(w, h), key);
      const [, ny] = sideNormal(y);
      b.add('sign', g, at(side * (halfWidth(y) + out), y, z, 0, side * (Math.PI / 2), 0).multiply(at(0, 0, 0, -ny)));
      g.dispose();
    };
    for (const z of [zRear + 0.65, bays[bays.length - 1] + 1.3]) flat(0.64, 0.213, `num${index}` as SignKey, 3.215, z, 0.012);
    flat(1.5, 0.125, `label${index}` as SignKey, 1.5, (bays[1] + bays[2]) / 2, 0.006);
  }

  lampDisc.dispose();

  // Lining, floor and ceiling
  const zi = cab ? 6.95 : zFront;
  for (const side of [1, -1] as const) {
    const lining = sidePanel(zRear, zi, FLOOR, 3.1, holes, side, LINING, true);
    b.add('inside', lining, undefined, PALE);
    lining.dispose();
    b.box('inside', 0.5, 0.05, zi - zRear, cove(side, (zi + zRear) / 2), 0xdfe3e0);
    b.box('strip', 0.13, 0.02, (cab ? 6.7 : zFront - 0.2) - zRear - 0.2, at(side * 0.62, 3.262, ((cab ? 6.7 : zFront - 0.2) + zRear + 0.2) / 2));
  }
  addFloor(b, zRear, zi);
  b.box('inside', 1.75, 0.04, zi - zRear, at(0, 3.29, (zi + zRear) / 2), 0xeef0ec);
  addCeilingLines(d, zRear, zi);
  if (cab) b.box('inside', 2.66, 2.1, 0.06, at(0, FLOOR + 1.05, 6.95), 0xdde1de);
  // Coach end walls around the gangway
  const arch = [[halfWidth(3.175), 3.175], ...SECTION.filter(([, y]) => y > 3.2)].map(([x, y]) => new THREE.Vector2(Math.max(0, x - 0.012), y - 0.012));
  const endCap = new THREE.ExtrudeGeometry(
    new THREE.Shape([...arch, ...arch.slice(0, -1).reverse().map((p) => new THREE.Vector2(-p.x, p.y))]),
    { depth: 0.07, bevelEnabled: false }
  );
  for (const z of cab ? [zRear] : [zRear, zFront]) {
    for (const sx of [-1, 1]) b.box('paint', 0.58, 2.4, 0.07, at(sx * 1.155, 2.12, z), 0x9aa2a4);
    b.add('paint', endCap, at(0, 0, z - 0.035), 0x8f979a);
    b.box('dark', 2.5, 0.35, 0.12, at(0, 0.95, z), 0x23282a);
  }
  endCap.dispose();

  // Seats run lengthways between the doors, with a hoop at each doorway and rails with hand straps overhead
  windows.forEach((w, i) => {
    const color = i === 0 ? SEAT_LIME : SEAT_TEAL;
    const pad = w.z1 - w.z0 > 1.6 ? 0.45 : 0.1;
    const [z0, z1] = [w.z0 - pad, w.z1 + pad];
    for (const side of [1, -1] as const) {
      addSeatRow(d, z0, z1, side, color);
      const n = Math.round((z1 - z0) / SEAT_M);
      for (let k = 0; k < n; k++) {
        const z = z0 + (k + 0.5) * SEAT_M;
        // The seats at one window are kept free: Diwali Sky is watched from there
        const kept = index === 1 && side === -1 && Math.abs(z) < 1.3;
        if (rand() < 0.62 && !kept) riders.push({ matrix: at(side * 1.03, FLOOR, z, 0, (-side * Math.PI) / 2), seated: true });
      }
      addInnerFrame(d, w, side, LINING, 0.045);
      const advert = printed(i % 2 === 0 ? 'coveA' : 'coveB', 1.3, 0.334);
      d.add('print', advert, cove(side, (z0 + z1) / 2).multiply(overhead(side, 0.029)));
      advert.dispose();
    }
    addRailLoop(d, Math.max(zRear + 0.3, z0 - RAIL_OVER), Math.min(zi - 0.3, z1 + RAIL_OVER), color);
  });
  doors.forEach((z, i) => {
    addStrandPole(d, z);
    if (rand() < 0.75) {
      riders.push({ matrix: at((rand() - 0.5) * 0.9, FLOOR, z + 0.35 + rand() * 0.4, 0, rand() * 6.28), seated: false });
    }
    for (const side of [1, -1] as const) {
      const notice = printed('over', 1.18, 0.1);
      d.add('print', notice, onWall(side, DOOR_TOP - 0.055, z, 0.05));
      notice.dispose();
      for (const end of [1, -1]) {
        const edge = z + end * DOOR_HALF;
        // The door pillar: its return to the leaf, a grab handle let into it and a steel plate at its foot
        b.box('inside', 0.06, DOOR_TOP - FLOOR, 0.02, at(side * 1.37, (DOOR_TOP + FLOOR) / 2, edge + end * 0.01), 0xdfe3e1);
        d.box('inside', 0.012, 0.42, 0.045, at(side * (1.45 - LINING), FLOOR + 1.1, edge + end * 0.06), 0x6f7779);
        d.box('inside', 0.012, 0.2, 0.17, at(side * (1.435 - LINING), FLOOR + 0.1, edge + end * 0.09), 0xd5dadc);
        if (edge > zi - 0.5) continue;
        const row = windows.find((w) => Math.abs((end === 1 ? w.z0 : w.z1) - edge) < 1);
        if (row) addHoop(d, edge + end * HOOP_CLEAR, side, end === side);
      }
      const poster = printed(POSTERS[(i * 2 + (side === 1 ? 0 : 1)) % POSTERS.length], 0.3, 0.42);
      const beside = windows.find((w) => w.z0 > z && w.z0 - z < 2);
      if (beside) d.add('print', poster, onWall(side, 2.36, (z + DOOR_HALF + 0.12 + beside.z0 - 0.045) / 2, LINING + 0.006));
      poster.dispose();
      if (i % 2 === 0) {
        const alarm = printed('alarm', 0.13, 0.257);
        const where = z - DOOR_HALF - 0.14;
        d.box('inside', 0.05, 0.27, 0.15, at(side * (1.45 - LINING - 0.02), 2.3, where), 0xf2f3f1);
        d.add('print', alarm, onWall(side, 2.3, where, LINING + 0.047));
        alarm.dispose();
      }
    }
  });

  // Underframe equipment between the bogies
  for (const [z, len, w, h] of [[-3.4, 2.2, 2.3, 0.55], [-0.9, 1.7, 2.35, 0.6], [1.3, 1.5, 2.2, 0.5], [3.4, 1.8, 2.3, 0.56]]) {
    d.box('dark', w, h, len, at(0, 0.88 - h / 2, z), 0x3c4346);
    for (const sx of [-1, 1]) {
      for (let k = 0; k < 6; k++) {
        d.box('dark', 0.02, 0.03, len * 0.7, at(sx * (w / 2 + 0.005), 0.88 - h * (0.2 + k * 0.12), z), 0x181c1e);
      }
      d.box('dark', 0.03, 0.05, 0.12, at(sx * (w / 2 + 0.01), 0.88 - h * 0.12, z + len * 0.4), 0xb8bdbf);
    }
  }
  const tank = new THREE.CylinderGeometry(0.17, 0.17, 1.2, 14);
  for (const sx of [-0.75, 0.75]) d.add('dark', tank, at(sx, 0.66, 5.0, Math.PI / 2), 0x4a5154);
  tank.dispose();
  b.box('dark', 2.62, 0.12, zFront - zRear - 0.1, at(0, 0.87, (zFront + zRear) / 2), 0x23282a);
  for (const z of [HALF_BOGIE_M, -HALF_BOGIE_M]) addBogie(d, z);

  // Roof: corrugated steel, with an air-conditioning unit over each half of the coach
  const edges = UNIT.at.flatMap((z) => [-1, 1].flatMap((e) => [0, 0.25, 0.5].map((o) => z + e * (UNIT.half + o))));
  b.add('roof', roofSheet(zRear, zSteel, [...edges, -10.15, 10.15]));
  for (const z of UNIT.at) addRoofUnit(b, d, z);

  if (cab) {
    const skin = noseSkin();
    b.add('mask', skin);
    skin.dispose();
    // The nose draws to a point at the crown: this closes the gap between that and the roof
    const crown = surface(
      (u, v) => (v === 0 ? [0.86 * (1 - 2 * u), roofY(Math.abs(0.86 * (1 - 2 * u))), NOSE_Z - 0.01] : [0, 3.732, NOSE_Z + noseReach(3.73)]),
      16,
      1,
      () => [(MASK.nose + MASK.side / 2) / MASK.w, maskV(3.65)]
    );
    b.add('mask', crown);
    crown.dispose();
    const dest = signUv(nosePatch(-0.62, 0.62, 3.01, 3.2, 0.012), 'dest');
    b.add('sign', dest);
    dest.dispose();
    const name = signUv(nosePatch(-0.36, 0.36, 1.74, 1.99, 0.012), 'name');
    b.add('sign', name);
    name.dispose();
    for (const s of [-1, 1]) {
      for (const pts of LAMP_LINES) {
        const curve = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(s * x, y, noseZ(x, y, 0.006))));
        const tube = new THREE.TubeGeometry(curve, 20, 0.017, 6);
        b.add(index === 0 ? 'head' : 'tail', tube);
        tube.dispose();
      }
      // Wipers parked across the screen
      const p = (x: number, y: number) => new THREE.Vector3(x, y, noseZ(x, y, 0.035));
      d.beam('dark', p(s * 0.12, 1.99), p(s * 0.7, 2.14), 0.03, 0.02, 0x0a0c0d);
      d.beam('dark', p(s * 0.32, 2.08), p(s * 0.84, 2.2), 0.022, 0.03, 0x0a0c0d);
    }
    // The round lamp in its black ring, on the upper edge of the surround; at the tail it is out
    const ring = new THREE.CylinderGeometry(0.105, 0.12, 0.2, 24);
    b.add('dark', ring, at(0, 3.52, noseZ(0, 3.52) - 0.02, Math.PI / 2), 0x14181a);
    ring.dispose();
    const eye = new THREE.SphereGeometry(0.075, 14, 8);
    const eyeAt = at(0, 3.52, noseZ(0, 3.52) + 0.035);
    if (index === 0) b.add('head', eye, eyeAt);
    else b.add('dark', eye, eyeAt, 0x6b7072);
    eye.dispose();
    // Automatic coupler in the hollow of the bumper: a plate with a cone and a cup
    const face = NOSE_Z + 1.68;
    d.box('dark', 0.24, 0.24, 0.7, at(0, 0.66, face - 0.36), 0x2c3235);
    d.box('dark', 0.5, 0.32, 0.1, at(0, 0.66, face), 0x6d7375);
    const cone = new THREE.CylinderGeometry(0.05, 0.105, 0.15, 16);
    d.add('dark', cone, at(-0.12, 0.66, face + 0.12, Math.PI / 2), 0x8f9698);
    cone.dispose();
    const cup = new THREE.CylinderGeometry(0.105, 0.105, 0.02, 20);
    d.add('dark', cup, at(0.12, 0.66, face + 0.05, Math.PI / 2), 0x0c0e0f);
    cup.dispose();
  }

  const shape: CoachShape = { cab, units: UNIT.at, unitHalf: UNIT.half };
  const leaves = ([1, -1] as const).map((dir) => {
    const l = new GeoBatch();
    for (const z of doors) addLeaf(l, z, dir, platformSide, true);
    return shadeCoach(joinPrints(l.geometries(true)), shape);
  }) as CoachGeos['leaves'];
  return { body: shadeCoach(joinPrints(b.geometries(true)), shape), detail: shadeCoach(joinPrints(d.geometries(true)), shape), leaves, riders };
}

/** Folded gangway bellows with a floor plate, one unit long in Z so it can be stretched to fit. */
function buildBellows(): THREE.BufferGeometry {
  const b = new GeoBatch();
  const folds = 9;
  const side = new THREE.PlaneGeometry(1 / folds, 2.2);
  const top = new THREE.PlaneGeometry(2.3, 1 / folds);
  for (let i = 0; i < folds; i++) {
    const z = (i + 0.5) / folds - 0.5;
    const g = i % 2 === 0 ? 0 : 0.055;
    const c = i % 2 === 0 ? 0x4a5053 : 0x2b2f31;
    for (const s of [-1, 1]) b.box('g', 0.1, 2.25, 1 / folds, at(s * (1.2 - g), 2.12, z), c);
    b.box('g', 2.45 - g * 2, 0.1, 1 / folds, at(0, 3.27 - g, z), c);
    b.box('g', 2.4 - g * 2, 0.1, 1 / folds, at(0, 1.07, z), c);
    // Light grey folds inside, as far as the passengers see
    const pale = i % 2 === 0 ? 0xb4b9b9 : 0x8d9394;
    for (const s of [-1, 1]) b.add('g', side, at(s * (1.144 - g), 2.12, z, 0, -s * (Math.PI / 2)), pale);
    b.add('g', top, at(0, 3.214 - g, z, Math.PI / 2), pale);
  }
  side.dispose();
  top.dispose();
  return b.geometries(true).get('g')!;
}

export function createMetroTrainKit(): MetroTrainKit {
  const geos = [buildCoach(0), buildCoach(1), buildCoach(2)];
  const bellowsGeo = buildBellows();
  const maskTex = makeMaskTexture();
  const maskRough = makeMaskTexture(true);
  const steelTex = makeSteelTexture();
  const roofTex = makeRoofTexture(false);
  const roofRelief = makeRoofTexture(true);
  const shadeTex = makeShadeTexture();
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  /** Lit from within: glows with its own colour and print. */
  const glow = (m: THREE.MeshStandardMaterial) => {
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n totalEmissiveRadiance *= diffuseColor.rgb;'
      );
    };
    return m;
  };
  const mats: Record<string, THREE.Material> = {};
  const steel = litByHall(mirrorSkyline(std({ map: steelTex, color: 0xb9c5cd, roughness: 0.34, metalness: 0.72, vertexColors: true, side: THREE.DoubleSide })));
  const paint = litByHall(std({ roughness: 0.42, metalness: 0.15, vertexColors: true }));
  const roof = litByHall(std({ map: roofTex, normalMap: roofRelief, color: 0xc3c9cb, roughness: 0.42, metalness: 0.6, vertexColors: true }));
  const shade = new THREE.MeshBasicMaterial({ color: 0x000000, map: shadeTex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const dark = litByHall(std({ roughness: 0.72, metalness: 0.35, vertexColors: true }));
  const sheet = makeInteriorSheet();
  const inside = glow(std({ map: sheet, roughness: 0.5, metalness: 0, vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.3 }));
  const strip = std({ color: 0xffffff, emissive: 0xf6faff, emissiveIntensity: 1 });
  const glass = litByHall(mirrorSkyline(std({ color: 0x0c1519, roughness: 0.06, metalness: 0.4, transparent: true, opacity: 0.62, depthWrite: false }), 1.3));
  const screen = new THREE.MeshStandardMaterial({ color: 0xcfe6e2, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.11, depthWrite: false, side: THREE.DoubleSide });
  const mask = litByHall(mirrorSkyline(std({ map: maskTex, roughnessMap: maskRough, roughness: 1, metalness: 0.12, vertexColors: true, side: THREE.DoubleSide }), 1.7));
  const amber = std({ color: 0x3b2204, emissive: 0xff8c14, emissiveIntensity: 0 });
  const head = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });
  const tail = new THREE.MeshBasicMaterial({ color: 0xc81e1e });
  Object.assign(mats, { steel, paint, roof, shade, dark, inside, strip, glass, screen, mask, amber, head, tail });

  // Soft halo so lamps read as lit at a distance after dark
  const haloTex = canvasTexture(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
  const halo = (c: number) =>
    new THREE.SpriteMaterial({ map: haloTex, color: c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const headHalo = halo(0xeaf2ff);
  let lampPicture: THREE.Texture | null = null;
  /** A lamp itself and the glow it makes in haze. */
  const lampTex = (): THREE.Texture => (lampPicture ??= canvasTexture(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [at, a] of [[0, 1], [0.14, 1], [0.24, 0.5], [0.5, 0.16], [1, 0]]) g.addColorStop(at, `rgba(255,255,255,${a})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }));
  const tailHalo = halo(0xff2a20);

  function meshes(
    parent: THREE.Object3D,
    set: Map<string, THREE.BufferGeometry>,
    sign: THREE.Material,
    shadows: boolean,
    overrides?: Record<string, THREE.Material>
  ): void {
    for (const [key, g] of set) {
      const m = new THREE.Mesh(g, key === 'sign' ? sign : (overrides?.[key] ?? mats[key]));
      m.castShadow = shadows && (key === 'steel' || key === 'paint' || key === 'mask' || key === 'dark' || key === 'roof');
      m.receiveShadow = key === 'steel' || key === 'paint' || key === 'mask' || key === 'roof';
      if (key === 'glass') m.renderOrder = 2;
      if (key === 'screen') m.renderOrder = 3;
      m.matrixAutoUpdate = false;
      parent.add(m);
    }
  }

  const parkedMats: THREE.Material[] = [];
  let riders: { geos: THREE.BufferGeometry[]; material: THREE.Material } | null = null;
  /** How far the riders of a close-up have raised their heads, 0 to 1. */
  function setLookUp(k: number): void {
    const f = closeUp?.shown[1].morphTargetInfluences;
    if (f?.length) f[0] = k;
  }

  let closeUp: { hidden: THREE.Object3D; shown: THREE.Mesh[] } | null = null;
  function setCloseUp(kit: FaceKit | null, eye?: THREE.Vector3): void {
    if (closeUp) {
      closeUp.hidden.visible = true;
      for (const m of closeUp.shown) {
        m.removeFromParent();
        m.geometry.dispose();
      }
      closeUp = null;
    }
    if (!kit || !eye || !riders) return;
    const plain = riders;
    const local = new THREE.Vector3();
    cabins.forEach((list, coach) => list.forEach((detail) => {
      if (closeUp) return;
      detail.updateWorldMatrix(true, false);
      detail.worldToLocal(local.copy(eye));
      if (Math.abs(local.x) > 1.5 || Math.abs(local.z) > 11 || local.y < 0 || local.y > 4) return;
      const hidden = detail.children.find((c) => c instanceof THREE.Mesh && c.geometry === plain.geos[coach]);
      if (!hidden) return;
      const made = kit.make(geos[coach].riders, 71 + coach, (p) => Math.hypot(p.x - local.x, p.z - local.z) < CLOSE_M);
      const shown = [new THREE.Mesh(made.people, plain.material), new THREE.Mesh(made.faces, kit.material)];
      for (const m of shown) {
        m.matrixAutoUpdate = false;
        detail.add(m);
      }
      hidden.visible = false;
      closeUp = { hidden, shown };
    }));
  }

  /** Holds the riders of each coach in every train. */
  const cabins: THREE.Group[][] = [[], [], []];
  const seat = (detail: THREE.Group, coach: number) => {
    if (!riders) return;
    const m = new THREE.Mesh(riders.geos[coach], riders.material);
    m.matrixAutoUpdate = false;
    detail.add(m);
    if (masked) putMasks(detail, coach);
  };
  let riderMasks: RiderMasks | null = null;
  let maskGeos: THREE.BufferGeometry[] | null = null;
  let masked = false;
  let worn: THREE.Mesh[] = [];
  function putMasks(detail: THREE.Group, coach: number): void {
    if (!riderMasks) return;
    const { make, material } = riderMasks;
    maskGeos ??= geos.map((g, i) => make(g.riders, 71 + i));
    const m = new THREE.Mesh(maskGeos[coach], material());
    m.matrixAutoUpdate = false;
    detail.add(m);
    worn.push(m);
  }
  function setMasked(on: boolean): void {
    if (on === masked) return;
    masked = on;
    worn.forEach((m) => m.removeFromParent());
    worn = [];
    if (on) cabins.forEach((list, i) => list.forEach((detail) => putMasks(detail, i)));
  }
  function setRiders(make: (spots: RiderSpot[], seed: number) => THREE.BufferGeometry, material: THREE.Material, masks?: RiderMasks): void {
    riderMasks = masks ?? null;
    riders = { geos: geos.map((g, i) => make(g.riders, 71 + i)), material };
    cabins.forEach((list, i) => list.forEach((detail) => seat(detail, i)));
  }

  function createTrain(info: TrainsetInfo, destination: string): MetroTrain {
    const group = new THREE.Group();
    const canvas = document.createElement('canvas');
    canvas.width = SIGN.w;
    canvas.height = SIGN.h;
    const ctx = canvas.getContext('2d')!;
    drawSigns(ctx, info, destination);
    const signTex = new THREE.CanvasTexture(canvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    signTex.anisotropy = 8;
    const sign = new THREE.MeshBasicMaterial({ map: signTex, transparent: true, alphaTest: 0.05 });
    const extDoorMat = std({ color: 0x3b2204, emissive: 0xff8c14, emissiveIntensity: 0 });
    const intDoorLampMat = std({ color: 0x3a0808, emissive: 0xff241c, emissiveIntensity: 0 });
    const trainMats: Record<string, THREE.Material> = { amber: extDoorMat, intDoorLamp: intDoorLampMat };

    const coaches: THREE.Group[] = [];
    const details: THREE.Object3D[] = [];
    const ownCabins: THREE.Group[] = [];
    const leaves: Array<{ group: THREE.Group; shade?: THREE.Object3D; dir: number; out: number }> = [];
    geos.forEach((g, i) => {
      const coach = new THREE.Group();
      coach.rotation.order = 'YXZ';
      const body = new THREE.Group();
      if (i === 2) body.rotation.y = Math.PI;
      meshes(body, g.body, sign, true, trainMats);
      const detail = new THREE.Group();
      meshes(detail, g.detail, sign, false);
      details.push(detail);
      const cabin = new THREE.Group();
      detail.add(cabin);
      cabins[i].push(cabin);
      ownCabins.push(cabin);
      seat(cabin, i);
      body.add(detail);
      g.leaves.forEach((set, k) => {
        const leaf = new THREE.Group();
        meshes(leaf, set, sign, false);
        leaves.push({ group: leaf, shade: leaf.children.find((c) => c instanceof THREE.Mesh && c.material === shade), dir: k === 0 ? 1 : -1, out: i === 2 ? -1 : 1 });
        body.add(leaf);
        // The inner faces are only for those on board
        for (const c of leaf.children) if (c instanceof THREE.Mesh && c.material === inside) details.push(c);
      });
      if (i !== 1) {
        for (const x of [-0.95, 0.95]) {
          const h = new THREE.Sprite(i === 0 ? headHalo : tailHalo);
          h.position.set(x, 1.32, noseZ(x, 1.32, 0.12));
          h.scale.setScalar(i === 0 ? 2.6 : 1.3);
          body.add(h);
        }
      }
      coach.add(body);
      coaches.push(coach);
      group.add(coach);
    });
    const bellows = [0, 1].map(() => {
      const m = new THREE.Mesh(bellowsGeo, dark);
      group.add(m);
      return m;
    });

    const endA = new THREE.Vector3();
    const endB = new THREE.Vector3();
    function place(spline: TrackSpline, frontS: number, towards: 1 | -1, lateral?: (s: number) => number): void {
      coaches.forEach((c, i) => {
        const p = spline.bogiePose(frontS - towards * COACH_LAYOUT[i].centre, HALF_BOGIE_M, lateral);
        c.position.set(p.x, p.y, p.z);
        c.rotation.y = towards === 1 ? p.yaw : p.yaw + Math.PI;
        c.rotation.x = towards === 1 ? -p.pitch : p.pitch;
        c.updateMatrix();
      });
      bellows.forEach((m, i) => {
        endA.set(0, 0, -10.6).applyMatrix4(coaches[i].matrix);
        endB.set(0, 0, 10.6).applyMatrix4(coaches[i + 1].matrix);
        m.position.addVectors(endA, endB).multiplyScalar(0.5);
        m.rotation.y = Math.atan2(endA.x - endB.x, endA.z - endB.z);
        m.scale.z = endA.distanceTo(endB) + 0.06;
      });
    }

    const own: THREE.Material[] = [];
    let doors = -1;
    function setDoors(progress: number, closing = false, elapsedSec = 0): void {
      const sweepClosing = closing || (doors >= 0 && progress < doors - 1e-4);
      const flash = Math.sin(elapsedSec * 12) >= 0;

      // Interior overhead door warning lamp: off when open or closed & locked; flashes red while closing
      const intLit = sweepClosing && flash;
      intDoorLampMat.color.setHex(intLit ? 0xff453a : 0x3a0808);
      intDoorLampMat.emissiveIntensity = intLit ? 2.4 : 0;

      // Exterior bodyside door indicator: lit when open/releasing, flashes while closing, off when closed & locked
      const extActive = progress > 0.01 || sweepClosing;
      const extFlash = !sweepClosing || flash;
      extDoorMat.color.setHex(extActive ? (sweepClosing && extFlash ? 0xffb340 : 0xcc7a14) : 0x3b2204);
      extDoorMat.emissiveIntensity = !extActive ? 0 : sweepClosing ? (extFlash ? 2.0 : 0.25) : 1.3;

      if (progress === doors) return;
      doors = progress;
      // Leaves plug out of the body side, then slide along it
      const plug = Math.min(1, progress / 0.18);
      const slide = Math.max(0, (progress - 0.12) / 0.88);
      for (const l of leaves) {
        l.group.position.set(l.out * plug * LEAF.out, 0, l.dir * slide * LEAF.slide);
        if (l.shade) l.shade.visible = progress > 0;
      }
    }
    setDoors(0);

    return {
      group,
      coaches,
      place,
      setDoors,
      setIdentity: (next, dest) => {
        drawSigns(ctx, next, dest);
        signTex.needsUpdate = true;
      },
      setOccupied: (occupied) => {
        for (const x of ownCabins) x.visible = occupied;
      },
      setNear: (near) => {
        for (const x of details) x.visible = near;
      },
      ownTailLamps: () => {
        // The haze is in `through`, or the lamps would go out with the train they hang on. Laid over it, not added to
        // it: red on top of bright smoke would come out white
        const glow = new THREE.SpriteMaterial({ map: lampTex(), color: 0xff2814, transparent: true, depthWrite: false, fog: false, toneMapped: false });
        const line = new THREE.MeshBasicMaterial({ color: 0xff2814, transparent: true, fog: false, toneMapped: false });
        const halos: THREE.Sprite[] = [];
        coaches[2].traverse((o) => {
          if (o instanceof THREE.Sprite && o.material === tailHalo) {
            o.material = glow;
            halos.push(o);
          } else if (o instanceof THREE.Mesh && o.material === tail) o.material = line;
        });
        own.push(glow, line);
        return (through) => {
          glow.opacity = line.opacity = through;
          for (const h of halos) h.scale.setScalar(1.7);
        };
      },
      dispose: () => {
        for (const m of own) m.dispose();
        signTex.dispose();
        sign.dispose();
        extDoorMat.dispose();
        intDoorLampMat.dispose();
      },
    };
  }

  function createParked(frames: [THREE.Matrix4[], THREE.Matrix4[], THREE.Matrix4[]]): ParkedTrains {
    const group = new THREE.Group();
    const turned = new THREE.Matrix4().makeRotationY(Math.PI);
    const unlit = new THREE.MeshStandardMaterial({ color: 0x59636a, roughness: 0.3 });
    parkedMats.push(unlit);
    const fine: { mesh: THREE.InstancedMesh; frames: THREE.Matrix4[] }[] = [];
    geos.forEach((g, i) => {
      const own = i === 2 ? frames[i].map((f) => f.clone().multiply(turned)) : frames[i];
      const parts = [
        ...[g.body, ...g.leaves].flatMap((s) => [...s]).map(([key, geo]) => ({ key, geo, small: key === 'head' || key === 'tail' })),
        ...[...g.detail].filter(([key]) => key === 'dark' || key === 'paint').map(([key, geo]) => ({ key, geo, small: true })),
      ];
      for (const { key, geo, small } of parts) {
        if (key === 'sign' || key === 'strip' || key === 'inside' || key === 'intDoorLamp' || key === 'shade') continue;
        const mesh = new THREE.InstancedMesh(geo, key === 'head' || key === 'tail' ? unlit : mats[key], frames[i].length);
        own.forEach((f, k) => mesh.setMatrixAt(k, f));
        if (small) {
          mesh.frustumCulled = false;
          fine.push({ mesh, frames: own });
        }
        if (key === 'glass') mesh.renderOrder = 2;
        group.add(mesh);
      }
    });
    const last = new THREE.Vector3(Infinity, 0, 0);
    const at0 = new THREE.Vector3();
    const update = (eye: THREE.Vector3): void => {
      if (last.distanceTo(eye) < 8) return;
      last.copy(eye);
      for (const f of fine) {
        let n = 0;
        for (const m of f.frames) if (at0.setFromMatrixPosition(m).distanceTo(eye) < PARKED_DETAIL_M) f.mesh.setMatrixAt(n++, m);
        f.mesh.count = n;
        f.mesh.visible = n > 0;
        f.mesh.instanceMatrix.needsUpdate = true;
      }
    };
    return { group, update };
  }

  let cabinLight = 1;
  let weatherNow: WeatherMode = 'day';
  let wetNow = 0;
  function setCabinLight(k: number): void {
    cabinLight = k;
    setWeather(weatherNow, wetNow);
  }

  function setWeather(mode: WeatherMode, wet = rainOf(mode)): void {
    weatherNow = mode;
    wetNow = wet;
    const night = isNight(mode);
    inside.emissiveIntensity = byWeather(mode, wet, 0.26, 0.5, 0.78) * cabinLight;
    strip.emissiveIntensity = byWeather(mode, wet, 1.5, 1.9, 2.4) * cabinLight;
    glass.opacity = byWeather(mode, wet, 0.62, 0.5, 0.3);
    headHalo.opacity = byWeather(mode, wet, 0.14, 0.6, 0.85);
    tailHalo.opacity = byWeather(mode, wet, 0.06, 0.5, 0.8);
    head.color.setHex(0xf4f8ff).multiplyScalar(night ? 1.6 : 1.1);
    tail.color.setHex(night ? 0xff2a1c : 0xc81e1e);
    steel.roughness = mix(0.34, 0.2, wet);
    // After dark there is little for the sides to mirror, and they must not sink into the night
    steel.color.setHex(0xb9c5cd).multiplyScalar(night ? 1.35 : 1);
  }

  function dispose(): void {
    riders?.geos.forEach((g) => g.dispose());
    maskGeos?.forEach((g) => g.dispose());
    parkedMats.forEach((x) => x.dispose());
    for (const g of geos) {
      for (const set of [g.body, g.detail, ...g.leaves]) set.forEach((x) => x.dispose());
    }
    bellowsGeo.dispose();
    lampPicture?.dispose();
    for (const m of [...Object.values(mats), headHalo, tailHalo]) m.dispose();
    for (const t of [maskTex, maskRough, steelTex, roofTex, roofRelief, shadeTex, haloTex, sheet]) t.dispose();
  }

  return { createTrain, createParked, setRiders, setMasked, setCloseUp, setLookUp, setWeather, setCabinLight, dispose };
}
