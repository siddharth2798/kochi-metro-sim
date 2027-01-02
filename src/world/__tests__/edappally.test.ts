// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TrackSpline } from '../../sim/spline';
import type { StationData, TrackData } from '../../types';
import { platformZone } from '../corridor';
import { COLUMN_R_M, DECK_COLUMNS, DECK_MID_M, GIRDER_M, NH66, POLICE_POST, SLIP_HALF_M, YARDS, buildJunction, serviceWidth } from '../edappallyRoads';
import { EDAPPALLY_FLYOVER, FLYOVER_STRETCH, ROAD_CENTRE_M, kerbAt, roadHalfAt, roadRiseAt } from '../roadPlan';
import type { OsmCorridorData } from '../scenery';
import { pierSpots } from '../viaduct';

const read = <T>(f: string): T => JSON.parse(readFileSync(`public/data/${f}`, 'utf8')) as T;
const blue = new TrackSpline(read<TrackData>('track_blue_line.json'));
const stations = read<StationData[]>('stations.json');
const osm = read<OsmCorridorData>('osm_corridor.json');
const j = buildJunction(blue);
const BUS_M = 3.2;
/** Distance from the nearest slip road's middle. */
const toSlip = (x: number, z: number): number => Math.min(...j.slips.flatMap(({ path }) => Array.from({ length: Math.ceil(path.length) }, (_, a) => {
  const p = path.sampleAt(a);
  return Math.hypot(p.x - x, p.z - z);
})));

describe('Edappally junction and its flyover', () => {
  it('leaves the ground and comes back to it without a step', () => {
    const { from, to } = FLYOVER_STRETCH;
    expect(roadRiseAt(from)).toBe(0);
    expect(roadRiseAt(to)).toBe(0);
    expect(roadRiseAt(EDAPPALLY_FLYOVER.mid)).toBeCloseTo(6.2, 5);
    for (let s = from; s < to; s++) {
      expect(Math.abs(roadRiseAt(s + 1) - roadRiseAt(s)), `at ${s}`).toBeLessThan(0.075);
      expect(Math.abs(roadHalfAt(s + 1) - roadHalfAt(s)), `at ${s}`).toBeLessThan(0.15);
    }
  });

  it('keeps the platforms at Edappally level, high enough for the flyover', () => {
    const z = platformZone(stations.find((s) => s.code === 'EDAP')!, blue);
    for (let s = z.from; s <= z.to; s += 5) expect(blue.sampleAt(s).y, `at ${s}`).toBeCloseTo(17.5, 1);
  });

  it('leaves room for buses below the girders where NH 66 passes', () => {
    let crossed = 0;
    for (let s = FLYOVER_STRETCH.from; s < FLYOVER_STRETCH.to; s++) {
      for (let r = -roadHalfAt(s); r <= roadHalfAt(s); r += 2) {
        if (j.toNh66(...j.place(s, ROAD_CENTRE_M + r)) > NH66.half) continue;
        crossed++;
        expect(roadRiseAt(s) - GIRDER_M - 0.12, `at ${s}`).toBeGreaterThan(BUS_M + 1);
      }
    }
    expect(crossed).toBeGreaterThan(100);
  });

  it('stands on columns beside NH 66 and the lanes, as do the piers of the metro', () => {
    for (const [side, list] of [[-1, DECK_COLUMNS.left], [1, DECK_COLUMNS.right]] as const) {
      for (const s of list) {
        expect(j.toNh66(...j.place(s, ROAD_CENTRE_M + side * DECK_MID_M)), `column at ${s}`).toBeGreaterThan(NH66.half + COLUMN_R_M);
        expect(DECK_MID_M + COLUMN_R_M).toBeLessThan(kerbAt(s, side) - serviceWidth(s, side));
      }
    }
    for (const { s } of pierSpots(blue, stations)) {
      if (s < 10850 || s > 11050) continue;
      expect(j.toNh66(...j.place(s, ROAD_CENTRE_M)), `pier at ${s}`).toBeGreaterThan(NH66.half + 0.5);
    }
  });

  it('takes the place of the mapped roads across it, which merged into one sheet of tarmac', () => {
    const left = osm.roads.flatMap(j.onGround);
    expect(left.length).not.toBe(osm.roads.length);
    for (const [, , major, f] of left) {
      for (const v of f) expect(Number.isFinite(v)).toBe(true);
      if (!major) continue;
      for (let i = 0; i < f.length; i += 2) expect(toSlip(f[i], f[i + 1])).toBeGreaterThan(SLIP_HALF_M);
    }
    expect(j.withMap(osm).roads).toHaveLength(left.length + j.roads.length);
  });

  it('keeps yards, islands and the police post off the roads', () => {
    const spots = [...YARDS.flatMap((y) => y.outline), POLICE_POST].map(([s, v]) => ({ s, v, at: j.place(s, v) }));
    for (const { s, v, at } of spots) {
      expect(j.toNh66(...at), `${s} ${v}`).toBeGreaterThan(NH66.half);
      expect(toSlip(...at), `${s} ${v}`).toBeGreaterThan(SLIP_HALF_M + NH66.path);
      expect(Math.abs(v - ROAD_CENTRE_M), `${s} ${v}`).toBeGreaterThan(kerbAt(s, v - ROAD_CENTRE_M));
    }
    for (const island of j.islands) for (const at of island) expect(j.toNh66(...at)).toBeGreaterThan(NH66.half);
  });
});
