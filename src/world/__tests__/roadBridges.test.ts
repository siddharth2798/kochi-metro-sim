// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TrackSpline } from '../../sim/spline';
import type { StationData, TrackData } from '../../types';
import { platformZone } from '../corridor';
import type { RailwayData } from '../railway';
import { BRIDGE_COLUMNS, BRIDGE_DEPTH_M, COLUMN_RIGHT_M, PARAPET_M, bridgeCeiling, roadsBesideBridges } from '../roadBridges';
import { INNER_LANE_M, LANE_M, RAIL_BRIDGES, ROAD_BRIDGES, ROAD_CENTRE_M, hasRoad, onRoadBridge, roadHalfAt, roadRiseAt } from '../roadPlan';
import type { OsmCorridorData } from '../scenery';
import { STALL } from '../teaStall';
import { GIRDER_BOTTOM, clearOfPier } from '../trackShapes';
import { pierSpots } from '../viaduct';

const read = <T>(f: string): T => JSON.parse(readFileSync(`public/data/${f}`, 'utf8')) as T;
const blue = new TrackSpline(read<TrackData>('track_blue_line.json'));
const stations = read<StationData[]>('stations.json');
const osm = read<OsmCorridorData>('osm_corridor.json');
const rails = read<RailwayData>('railway.json').lines;

function toLine(f: readonly number[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 3 < f.length; i += 2) {
    const [dx, dz] = [f[i + 2] - f[i], f[i + 3] - f[i + 1]];
    const t = Math.max(0, Math.min(1, ((x - f[i]) * dx + (z - f[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(f[i] + dx * t - x, f[i + 1] + dz * t - z));
  }
  return best;
}
const reach = 700;
const near = RAIL_BRIDGES.map(({ mid }) => {
  const c = blue.sampleAt(mid);
  return rails.filter((l) => toLine(l.p, c.x, c.z) < reach);
});
const toRail = (i: number, x: number, z: number): number => Math.min(...near[i].map((l) => toLine(l.p, x, z)));
const at = (s: number, right: number): [number, number] => {
  const p = blue.sampleAt(s);
  return [p.x + p.rx * right, p.z + p.rz * right];
};
/** Half the ballast of a track. */
const TRACK_M = 3;
/** Under which a locomotive passes with its pantograph up, 5.61 m. */
const LOCO_M = 5.9;
const BUS_M = 3.2;

describe('road bridges over the railway', () => {
  it('leave no track on the road anywhere on the line', () => {
    let over = 0;
    // Tracks that come near the line at all, by where they do
    const metro = Array.from({ length: Math.floor(blue.totalLengthM / 100) + 1 }, (_, k) => {
      const c = blue.sampleAt(k * 100);
      return rails.filter((l) => toLine(l.p, c.x, c.z) < 90);
    });
    for (let s = 0; s < blue.totalLengthM; s += 2) {
      const lines = metro[Math.round(s / 100)] ?? [];
      if (!hasRoad(s) || lines.length === 0) continue;
      const half = roadHalfAt(s);
      for (let r = -half; r <= half; r += half / 4) {
        const [x, z] = at(s, ROAD_CENTRE_M + r);
        if (Math.min(...lines.map((l) => toLine(l.p, x, z))) > TRACK_M) continue;
        over++;
        expect(0.14 + roadRiseAt(s) - BRIDGE_DEPTH_M, `road at ${s}`).toBeGreaterThan(LOCO_M);
      }
    }
    expect(over).toBeGreaterThan(50);
  });

  it('leave room for a bus below the metro and the heads of its piers', () => {
    const piers = pierSpots(blue, stations);
    for (const { mid, level, ramp } of ROAD_BRIDGES) {
      for (let s = mid - level - ramp; s <= mid + level + ramp; s += 1) {
        expect(blue.sampleAt(s).y + GIRDER_BOTTOM - (0.14 + roadRiseAt(s)), `girders at ${s}`).toBeGreaterThan(BUS_M + 1);
      }
      for (const p of piers.filter((q) => Math.abs(q.s - mid) < level + ramp)) {
        // The head slopes up from 1.75 m deep at 1.25 m to 0.75 m at 4.1 m: see hammerheadGeometry
        const inner = INNER_LANE_M - 1.25 - 0.28;
        const depth = 1.75 - (inner - 1.25) / 2.85;
        expect(blue.sampleAt(p.s).y + GIRDER_BOTTOM - depth - (0.14 + roadRiseAt(p.s)), `pier at ${p.s}`).toBeGreaterThan(BUS_M + 0.15);
      }
    }
  });

  it('start and end at ground level, clear of stations and the tea stall, without a step', () => {
    for (const { mid, level, ramp } of RAIL_BRIDGES) {
      const [from, to] = [mid - level - ramp, mid + level + ramp];
      expect(roadRiseAt(from)).toBe(0);
      expect(roadRiseAt(to)).toBe(0);
      expect(STALL.s > from - 3 && STALL.s < to + 3).toBe(false);
      for (const st of stations) {
        const z = platformZone(st, blue);
        expect(z.to < from - 20 || z.from > to + 20, st.code).toBe(true);
      }
      for (let s = from; s < to; s += 1) expect(Math.abs(roadRiseAt(s + 1) - roadRiseAt(s))).toBeLessThan(0.09);
    }
  });

  it('do not make the metro steeper than it was, and leave its platforms level', () => {
    const steepest = Math.max(...blue.samples.map((p) => Math.abs(p.grade)));
    expect(steepest).toBeLessThan(0.0265);
    for (const code of ['KLMT', 'LSSE']) {
      const z = platformZone(stations.find((s) => s.code === code)!, blue);
      for (let s = z.from; s <= z.to; s += 5) expect(blue.sampleAt(s).y, `${code} at ${s}`).toBeCloseTo(12.5, 1);
    }
  });

  it('stand on columns clear of the tracks, the lanes of side streets and the piers of the metro', () => {
    const cut = osm.roads.flatMap(roadsBesideBridges(blue));
    RAIL_BRIDGES.forEach((_, i) => {
      for (const [side, list] of [[-1, BRIDGE_COLUMNS[i].left], [1, BRIDGE_COLUMNS[i].right]] as const) {
        for (const s of list) {
          expect(roadRiseAt(s), `column at ${s}`).toBeGreaterThan(4.6);
          const [x, z] = at(s, ROAD_CENTRE_M + side * COLUMN_RIGHT_M);
          expect(toRail(i, x, z), `column at ${s}`).toBeGreaterThan(TRACK_M + 1);
          for (const r of cut) expect(toLine(r[3], x, z), `column at ${s} and a road`).toBeGreaterThan(r[1] / 2 + 0.7);
        }
      }
    });
  });

  it('keep the piers of the metro off the tracks', () => {
    const piers = pierSpots(blue, stations);
    RAIL_BRIDGES.forEach(({ mid }, i) => {
      for (const { s } of piers.filter((p) => Math.abs(p.s - mid) < 150)) {
        expect(toRail(i, ...at(s, -blue.getTrackCentreAt(s) / 2)), `pier at ${s}`).toBeGreaterThan(TRACK_M + 0.95 - 0.5);
        expect(clearOfPier(s)).toBe(false);
      }
    });
  });

  it('take the place of the mapped carriageways, which lay across the tracks', () => {
    const trim = roadsBesideBridges(blue);
    let cuts = 0;
    for (const road of osm.roads) {
      const pieces = trim(road);
      if (pieces.length === 1 && pieces[0] === road) continue;
      cuts++;
      for (const [, , , f] of pieces) for (const v of f) expect(Number.isFinite(v)).toBe(true);
    }
    expect(cuts).toBeGreaterThan(8);
    const left = osm.roads.flatMap(trim);
    const reached = (r: OsmCorridorData['roads'][number], i: number): boolean => {
      for (let k = 0; k + 3 < r[3].length; k += 2) {
        const n = Math.ceil(Math.hypot(r[3][k + 2] - r[3][k], r[3][k + 3] - r[3][k + 1]) / 2) || 1;
        for (let j = 0; j <= n; j++) {
          const [x, z] = [r[3][k] + ((r[3][k + 2] - r[3][k]) * j) / n, r[3][k + 1] + ((r[3][k + 3] - r[3][k + 1]) * j) / n];
          const c = blue.sampleAt(RAIL_BRIDGES[i].mid);
          if (Math.hypot(x - c.x, z - c.z) < 200 && toRail(i, x, z) < 1) return true;
        }
      }
      return false;
    };
    RAIL_BRIDGES.forEach((_, i) => {
      expect(osm.roads.some((r) => reached(r, i))).toBe(true);
      expect(left.filter((r) => reached(r, i)).map((r) => [r[0], r[1]])).toEqual([]);
    });
  });

  it('hold the railway\'s wires below them, and only there', () => {
    for (const { mid } of RAIL_BRIDGES) {
      expect(bridgeCeiling(mid, 0)).toBeLessThan(roadRiseAt(mid) - BRIDGE_DEPTH_M + 0.14);
      // Contact wire at 6.17 m is drawn in, but never onto a locomotive's roof at 4.6 m
      expect(bridgeCeiling(mid, 0) - 0.2).toBeGreaterThan(5.6);
      expect(bridgeCeiling(mid, 80)).toBeGreaterThan(8);
    }
    expect(bridgeCeiling(12000, 0)).toBe(Infinity);
    expect(onRoadBridge(12000)).toBe(false);
    expect(INNER_LANE_M + LANE_M + 1.53).toBeLessThan(roadHalfAt(RAIL_BRIDGES[0].mid) + PARAPET_M);
  });
});
