// SPDX-License-Identifier: GPL-3.0-or-later
//
// Edappally junction, where NH 544 goes over NH 66 on a flyover with a deck on each side of the metro's piers.
// The map has both highways as pairs of 18 m strips that run over each other, so that the whole junction came
// out as one sheet of asphalt. This file lays it out instead: NH 66 with its median, the lanes at ground level
// beside the flyover, the free-left slip roads and the islands between them. Courses are those of the map
// (OpenStreetMap, ODbL); what stands where follows photographs. edappallyJunction.ts draws it.
// No Three.js, so that the drawing, the map's roads and the tests all use the same numbers.
import type { TrackSpline } from '../sim/spline';
import type { PathLike } from './geoKit';
import { EDAPPALLY_FLYOVER, ROAD_CENTRE_M, SERVICE_STRETCH, kerbAt } from './roadPlan';
import type { OsmCorridorData } from './scenery';
import { polyPath, type Pt, type Zone } from './siteKit';

type MapRoad = OsmCorridorData['roads'][number];
/** Metres along the line, and to the right of the driving track. */
export type Spot = readonly [number, number];
export type Course = PathLike & { length: number };

/** NH 66 from the north-west, past the mall, to the south-east: the middle of its median. */
const NH66_COURSE: readonly Spot[] = [
  [10822, 318], [10846.9, 280], [10855, 266], [10870, 233], [10877, 203], [10885, 175], [10898.9, 128], [10916.7, 76],
  [10927.3, 45], [10937.5, 18], [10943.7, -6], [10955.5, -54.8], [10958.7, -66.7], [10961, -74.8], [10974.5, -103.7],
  [10998.6, -168.5], [11017.6, -211.1], [11036.7, -251.3], [11054.3, -280.5],
];
export const NH66 = { median: 1.2, half: 9.6, path: 2.4 } as const;

export const SLIP_HALF_M = 2.7;
/** Free-left roads, in the direction of their traffic, so that each has its island on the right. */
const SLIPS: ReadonlyArray<{ name: string; course: readonly Spot[] }> = [
  { name: 'NH 66 to Aluva', course: [[10912, 76], [10916.5, 61], [10918.5, 48], [10916, 36], [10907, 26.5], [10893, 19.5], [10880, 15.8], [10868, 13]] },
  { name: 'Kochi to NH 66', course: [[11002, 15.8], [10991, 16.4], [10981, 19.6], [10972.5, 26.5], [10964, 35], [10954.5, 45], [10945, 55], [10935.5, 66], [10926.5, 79], [10918, 92]] },
  { name: 'Aluva to the bypass', course: [[10885, -15], [10898, -15.5], [10910, -17.6], [10921, -22.5], [10930.5, -30.5], [10939, -41], [10946, -53], [10952, -66], [10956.5, -80]] },
];

/** The deck ends this far from the middle of the road, past the kerb. */
export const DECK_EDGE_M = 0.5;
/** From the carriageway to the underside of the girders. */
export const GIRDER_M = 1.4;
/** Middle of each deck, where its columns stand, from the middle of the road. */
export const DECK_MID_M = 5.95;
export const COLUMN_R_M = 0.75;
/** Between these the flyover stands on columns, and beyond them on earth between walls. */
export const OPEN_DECK = { from: 10846, to: 11134 } as const;
/** Columns of the left and right deck: every 25 m beside the metro's piers, and clear of NH 66, which crosses askew. */
export const DECK_COLUMNS = {
  left: [10862, 10887, 10910, 10932, 10959, 10987, 11012, 11037, 11062, 11087, 11112],
  right: [10862, 10887, 10908, 10928.5, 10955.5, 10987, 11012, 11037, 11062, 11087, 11112],
} as const;

/** Where the police post stands on the island; the map has its outline as a building. */
export const POLICE_POST: Spot = [10951.4, 35.4];
/**
 * Paved yards where cars and autos park, on the open corners. Each row of parked vehicles runs from one spot
 * to another; they face to the right of that way (1) or to its left (-1).
 */
export const YARDS: ReadonlyArray<{ outline: readonly Spot[]; rows: ReadonlyArray<readonly [Spot, Spot, 1 | -1]> }> = [
  {
    outline: [[10968, 49], [10996, 49], [10996, 27], [10986, 27.5], [10968, 40.5]],
    rows: [[[10970, 46], [10994, 46], 1], [[10993, 30], [10993, 42], 1]],
  },
  { outline: [[10891.5, 27], [10896, 27.5], [10902, 31], [10908, 36.5], [10909.5, 41], [10894, 41]], rows: [[[10895.5, 37.5], [10910, 37.5], 1]] },
  {
    outline: [[10894, -28], [10911, -28], [10922, -31.5], [10929.5, -43], [10922, -46], [10911, -59], [10901.5, -46]],
    rows: [[[10900, -39.5], [10911, -54.5], -1], [[10913, -31.5], [10925, -41.5], 1]],
  },
];

/** Width of the lanes at ground level. On the mall's side there are two of them about the junction. */
export function serviceWidth(s: number, side: number): number {
  return side < 0 ? 4.4 : 4.4 + 1.6 * Math.min(1, Math.max(0, (kerbAt(s, 1) - 15.2) / 5.4));
}

/** Smooth course through points, every few metres. */
function smooth(pts: readonly Spot[]): Spot[] {
  const out: Spot[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
    const n = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 4));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const at = (q: 0 | 1): number =>
        0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3);
      out.push([at(0), at(1)]);
    }
  }
  return [...out, pts[pts.length - 1]];
}

export interface Junction {
  nh66: Course;
  slips: ReadonlyArray<{ name: string; path: Course }>;
  /** Kerbed islands between the slip roads and the junction. */
  islands: readonly Pt[][];
  /** Middle of the road under the metro, at street level. */
  road: PathLike;
  place(s: number, v: number): Pt;
  /** Distance along NH 66 at which it passes `v` metres to the right of the track. */
  alongAt(v: number): number;
  /** From the middle of NH 66. */
  toNh66(x: number, z: number): number;
  /** What is left of a mapped road once the junction takes the place of some. */
  onGround(road: MapRoad): MapRoad[];
  /** The junction's own roads in the form of the map's. */
  roads: readonly MapRoad[];
  withMap(osm: OsmCorridorData): OsmCorridorData;
}

const plans = new WeakMap<TrackSpline, Junction>();

/** The plan, worked out once for each line, as the map, the trees and the drawing all ask for it. */
export function buildJunction(metro: TrackSpline): Junction {
  let plan = plans.get(metro);
  if (!plan) plans.set(metro, (plan = planJunction(metro)));
  return plan;
}

function planJunction(metro: TrackSpline): Junction {
  const place = (s: number, v: number): Pt => {
    const p = metro.sampleAt(s);
    return [p.x + p.rx * v, p.z + p.rz * v];
  };
  const pathOf = (c: readonly Spot[]): Course => polyPath(smooth(c).map(([s, v]) => place(s, v)));
  const nh66 = pathOf(NH66_COURSE);
  const slips = SLIPS.map(({ name, course }) => ({ name, path: pathOf(course) }));

  const line: Array<{ s: number; x: number; z: number; rx: number; rz: number }> = [];
  for (let s = SERVICE_STRETCH.from - 60; s <= SERVICE_STRETCH.to + 60; s += 2) {
    const { x, z, rx, rz } = metro.sampleAt(s);
    line.push({ s, x, z, rx, rz });
  }
  /** Where a spot lies beside the line, or null for one that is further off than the junction reaches. */
  const local = (x: number, z: number): Spot | null => {
    let best = Infinity;
    let p = line[0];
    for (const q of line) {
      const d = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d < best) [best, p] = [d, q];
    }
    const s = p.s + (x - p.x) * p.rz - (z - p.z) * p.rx;
    const v = (x - p.x) * p.rx + (z - p.z) * p.rz;
    return best > 340 ** 2 ? null : [s, v];
  };
  const spots: Array<{ a: number; x: number; z: number; rx: number; rz: number; v: number }> = [];
  for (let a = 0; a <= nh66.length; a += 2) {
    const p = nh66.sampleAt(a);
    spots.push({ a, ...p, v: local(p.x, p.z)![1] });
  }
  const nearest = (x: number, z: number): (typeof spots)[number] => spots.reduce((a, b) => ((b.x - x) ** 2 + (b.z - z) ** 2 < (a.x - x) ** 2 + (a.z - z) ** 2 ? b : a));
  const toNh66 = (x: number, z: number): number => {
    const p = nearest(x, z);
    return Math.abs((x - p.x) * p.rx + (z - p.z) * p.rz) + Math.max(0, Math.hypot(x - p.x, z - p.z) - 20);
  };
  const alongAt = (v: number): number => spots.reduce((a, b) => (Math.abs(b.v - v) < Math.abs(a.v - v) ? b : a)).a;

  const road: PathLike = {
    sampleAt: (s) => {
      const p = metro.sampleAt(s);
      return { x: p.x + p.rx * ROAD_CENTRE_M, y: 0, z: p.z + p.rz * ROAD_CENTRE_M, rx: p.rx, rz: p.rz };
    },
  };
  const pastKerb = (s: number, v: number): number => Math.abs(v - ROAD_CENTRE_M) - kerbAt(s, v - ROAD_CENTRE_M);

  const islands = slips.map(({ path }): Pt[] => {
    // The edge along the slip road, as far as it keeps off the lane and NH 66, and the corner between those two
    const edge: Pt[] = [];
    for (let a = 0; a <= path.length; a += 1.5) {
      const p = path.sampleAt(a);
      const r = SLIP_HALF_M + 0.3;
      const q: Pt = [p.x + p.rx * r, p.z + p.rz * r];
      const [s, v] = local(...q)!;
      if (toNh66(...q) > NH66.half + 0.5 && pastKerb(s, v) > 0.5) edge.push(q);
    }
    const mid = local(...edge[edge.length >> 1])!;
    const side = Math.sign(mid[1] - ROAD_CENTRE_M);
    const v = ROAD_CENTRE_M + side * (kerbAt(mid[0], side) + 0.5);
    const p = nh66.sampleAt(alongAt(v));
    // Which side of NH 66 the island is on
    const k = Math.sign((edge[edge.length >> 1][0] - p.x) * p.rx + (edge[edge.length >> 1][1] - p.z) * p.rz);
    const corner = [0, 2.5].map((off): Pt => {
      const c = nh66.sampleAt(alongAt(v + side * off));
      const r = k * (NH66.half + 0.5 + (2.5 - off));
      return [c.x + c.rx * r, c.z + c.rz * r];
    });
    const last = edge[edge.length - 1];
    /** Along the kerb of the lane, which is not straight, from a spot on the slip road's side to the corner. */
    const beside = (q: Pt): Pt[] => {
      const [s0] = local(...q)!;
      const [s1] = local(...corner[0])!;
      const n = Math.floor(Math.abs(s1 - s0) / 3);
      return Array.from({ length: n }, (_, i) => s0 + ((s1 - s0) * (i + 0.5)) / n)
        .map((s) => place(s, ROAD_CENTRE_M + side * (kerbAt(s, side) + 0.5)));
    };
    // Start of the corner next to the end of the edge
    return Math.hypot(last[0] - corner[1][0], last[1] - corner[1][1]) < Math.hypot(last[0] - edge[0][0], last[1] - edge[0][1]) && toNh66(...last) < toNh66(...edge[0])
      ? [...edge, corner[1], corner[0], ...beside(edge[0]).reverse()]
      : [...edge, ...beside(last), corner[0], corner[1]];
  });

  const flat = (path: Course, r = 0): number[] => {
    const out: number[] = [];
    for (let a = 0; a < path.length; a += 8) {
      const p = path.sampleAt(a);
      out.push(p.x + p.rx * r, p.z + p.rz * r);
    }
    const p = path.sampleAt(path.length);
    return [...out, p.x + p.rx * r, p.z + p.rz * r];
  };
  const lane = (side: 1 | -1, from: number, to: number): number[] => {
    const out: number[] = [];
    for (let s = from; s <= to; s += 8) out.push(...place(s, ROAD_CENTRE_M + side * (kerbAt(s, side) - serviceWidth(s, side) / 2)));
    return out;
  };
  const roads: MapRoad[] = [
    [10940, 2 * (NH66.half + 1), 1, flat(nh66)],
    ...slips.map(({ path }): MapRoad => [10930, 2 * SLIP_HALF_M + 1.6, 1, flat(path)]),
    ...([1, -1] as const).flatMap((side) => [[SERVICE_STRETCH.from, EDAPPALLY_FLYOVER.mid], [EDAPPALLY_FLYOVER.mid, SERVICE_STRETCH.to]].map(
      ([a, b]): MapRoad => [Math.round((a + b) / 2), side < 0 ? 4.8 : 6, 1, lane(side, a + 1, b)]
    )),
  ];

  const slipSpots = slips.flatMap(({ path }) => Array.from({ length: Math.ceil(path.length / 3) }, (_, i) => path.sampleAt(i * 3)));
  /** Whether a piece of mapped road is where the junction has its own. */
  const isGone = (major: boolean, x: number, z: number, dx: number, dz: number): boolean => {
    const at = local(x, z);
    if (!at) return false;
    const [s, v] = at;
    if (s > SERVICE_STRETCH.from && s < SERVICE_STRETCH.to && pastKerb(s, v) < 0.8) return true;
    if (!major) return toNh66(x, z) < NH66.half && Math.abs(v) < 280;
    if (slipSpots.some((p) => Math.hypot(p.x - x, p.z - z) < 7)) return true;
    const p = nearest(x, z);
    if (Math.hypot(p.x - x, p.z - z) > 16) return false;
    return Math.abs(dx * p.rx + dz * p.rz) / (Math.hypot(dx, dz) || 1) < 0.7;
  };
  const home = metro.sampleAt(EDAPPALLY_FLYOVER.mid);
  const onGround = (r: MapRoad): MapRoad[] => {
    const f = r[3];
    if (!f.some((_, i) => i % 2 === 0 && Math.hypot(f[i] - home.x, f[i + 1] - home.z) < 420)) return [r];
    const runs: number[][] = [];
    let run: number[] = [];
    let cut = false;
    const flush = (): void => {
      if (run.length >= 4) runs.push(run);
      run = [];
    };
    for (let i = 0; i + 3 < f.length; i += 2) {
      const [dx, dz] = [f[i + 2] - f[i], f[i + 3] - f[i + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 3));
      const gone = Array.from({ length: n }, (_, k) => isGone(r[2] === 1, f[i] + (dx * (k + 0.5)) / n, f[i + 1] + (dz * (k + 0.5)) / n, dx, dz));
      for (let k = 0; k < n; k++) {
        if (gone[k]) {
          cut = true;
          flush();
          continue;
        }
        if (run.length === 0) run.push(f[i] + (dx * k) / n, f[i + 1] + (dz * k) / n);
        if (k === n - 1 || gone[k + 1]) run.push(f[i] + (dx * (k + 1)) / n, f[i + 1] + (dz * (k + 1)) / n);
      }
    }
    flush();
    return cut ? runs.map((p): MapRoad => [r[0], r[1], r[2], p]) : [r];
  };

  return {
    nh66, slips, islands, road, place, alongAt, toNh66, onGround, roads,
    withMap: (osm) => ({ ...osm, roads: [...osm.roads.flatMap(onGround), ...roads] }),
  };
}

/** Circles that keep mapped and invented buildings off the police post and the parking yards. */
export function junctionZones(metro: TrackSpline): Zone[] {
  const around = ([s, v]: Spot, r: number): Zone => {
    const p = metro.sampleAt(s);
    return { x: p.x + p.rx * v, z: p.z + p.rz * v, r };
  };
  return [around(POLICE_POST, 4.5), ...YARDS.flatMap(({ rows }) => rows.flatMap(([a, b]) => [0.15, 0.5, 0.85].map((k) => around([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], 4))))];
}
