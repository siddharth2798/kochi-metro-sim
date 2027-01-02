// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TrackSpline } from '../../sim/spline';
import { platformZone } from '../corridor';
import { buildCorridorFootprints, createFootprintIndex } from '../footprints';
import { Batch, buildFrontBuilding, buildFrontEdge, buildFrontThing, type FrontBatches } from '../frontageModels';
import { hoardingBoard, planFrontage, wallHeight, type FrontageData } from '../frontagePlan';
import { FRONT_LAYER, boardText } from '../frontageTextures';
import { getLandmarkExclusionZones } from '../landmarks';
import { ROAD_BRIDGES, ROAD_CENTRE_M, onRoadBridge, roadHalfAt, roadRiseAt } from '../roadPlan';

const load = (name: string) => JSON.parse(readFileSync(`public/data/${name}`, 'utf8'));
const spline = new TrackSpline(load('track_blue_line.json'));
const osm = load('osm_corridor.json');
const data: FrontageData = load('frontage.json');
const rail = load('railway.json');
const zones = getLandmarkExclusionZones(spline);
const platforms = load('stations.json').map((st: Parameters<typeof platformZone>[0]) => platformZone(st, spline));

const obstacles = buildCorridorFootprints({ osm: { ...osm, buildings: [] }, circles: zones, strips: rail.lines.map((l: { p: number[] }) => [5.5, l.p]) });
for (let s = 0; s < spline.totalLengthM; s += 20) obstacles.addTrackStrip(spline, s, Math.min(spline.totalLengthM, s + 20), ROAD_CENTRE_M, roadHalfAt(s + 10) + 0.2);
for (const z of platforms) obstacles.addTrackStrip(spline, z.from - 5, z.to + 5, ROAD_CENTRE_M, 17);
const outlines: number[][] = [...osm.buildings.map((b: [unknown, unknown, unknown, number[]]) => b[3]), ...load('ms_buildings.json').buildings.map((b: [unknown, unknown, unknown, unknown, number[]]) => b[4])];
const stationHalfAt = (s: number): number => (platforms.some((z: { from: number; to: number }) => s > z.from - 5 && s < z.to + 5) ? 17.3 : 0);
const plan = planFrontage({ spline, data, outlines, obstacles, stationHalfAt, isDrawn: (x, z) => zones.some((c) => Math.hypot(x - c.x, z - c.z) < c.r) });

/** Distance from the middle of the road, positive to the right, for a spot near chainage `s`. */
function across(x: number, z: number, s: number): { r: number; s: number } {
  let best = { d: Infinity, r: 0, s };
  for (let at = Math.max(0, s - 160); at <= Math.min(spline.totalLengthM, s + 160); at += 2) {
    const p = spline.sampleAt(at);
    const [dx, dz] = [x - p.x - p.rx * ROAD_CENTRE_M, z - p.z - p.rz * ROAD_CENTRE_M];
    const d = Math.hypot(dx, dz);
    if (d < best.d) best = { d, r: dx * p.rx + dz * p.rz, s: at };
  }
  return best;
}

const letters = { texture: null as never, find: () => ({ u0: 0, v0: 0, u1: 1, v1: 1, aspect: 5 }) };

describe('front row of the Blue Line', () => {
  it('covers both sides from Aluva to Thrippunithura without long gaps', () => {
    for (const d of ['L', 'R']) {
      const spans = [...data.buildings, ...data.edges, ...data.grounds].filter((n) => n.d === d).map((n) => [n.a, n.b]).sort((p, q) => p[0] - q[0]);
      let reach = 0;
      const gaps: string[] = [];
      // Stations and landmarks that are modelled by hand need no notes
      const drawn = (at: number): boolean => {
        // Nobody could look at this stretch, by the river past Vyttila: it stays as the map has it
        if (at > 22900 && at < 23290) return true;
        const p = spline.sampleAt(at);
        return [14, 24, 40, 60].some((r) => {
          const o = ROAD_CENTRE_M + (d === 'L' ? -r : r);
          return obstacles.isBlocked(p.x + p.rx * o, p.z + p.rz * o, 1);
        });
      };
      for (const [a, b] of [...spans, [spline.totalLengthM, spline.totalLengthM]]) {
        if (a - reach > 45 && !drawn((a + reach) / 2)) gaps.push(`${d} ${Math.round(reach)}-${Math.round(a)}`);
        reach = Math.max(reach, b);
      }
      expect(gaps).toEqual([]);
    }
  });

  it('finds a place for nearly every building that was noted', () => {
    expect(plan.buildings.length).toBeGreaterThan(data.buildings.length * 0.9);
  });

  it('keeps every wall off the road and the stations, on its own side', () => {
    const wrong = plan.buildings.filter((b) => {
      for (let i = 0; i < b.flat.length; i += 2) {
        const at = across(b.flat[i], b.flat[i + 1], b.s);
        if (at.r * b.side < Math.max(roadHalfAt(at.s), stationHalfAt(at.s) - 1) + 0.2) return true;
      }
      return false;
    });
    expect(wrong.map((b) => `${b.side} ${Math.round(b.s)}`)).toEqual([]);
  });

  it('places plots clear of roads, water, railway, stations, landmarks and each other', () => {
    const built = createFootprintIndex();
    for (const b of plan.buildings) if (b.mapped) built.addPolygon(b.flat);
    for (const b of plan.buildings) {
      if (b.mapped) continue;
      const [x, z] = [(b.flat[0] + b.flat[4]) / 2, (b.flat[1] + b.flat[5]) / 2];
      expect(obstacles.isBlocked(x, z, 0.5) || built.isBlocked(x, z, 0.5), `${b.side} ${b.s}`).toBe(false);
      built.addPolygon(b.flat);
    }
  });

  it('stands walls, trees, cars and hoardings beside the buildings, not in them', () => {
    const solid = createFootprintIndex();
    for (const b of plan.buildings) solid.addPolygon(b.flat);
    for (const t of [...plan.trees, ...plan.things, ...plan.parked]) {
      expect(solid.isBlocked(t.x, t.z, 0.1)).toBe(false);
      expect(obstacles.isBlocked(t.x, t.z, 0.1)).toBe(false);
    }
    for (const e of plan.edges) for (let i = 0; i < e.line.length; i += 2) expect(solid.isBlocked(e.line[i], e.line[i + 1], 0)).toBe(false);
  });

  it('has no end of a hoarding in a building, one on the map included', () => {
    const built = createFootprintIndex();
    for (const o of outlines) if (!plan.takesOutline(o)) built.addPolygon(o);
    for (const b of plan.buildings) built.addPolygon(b.flat);
    const boards = plan.things.filter((t) => t.t === 'hoarding');
    expect(boards.length).toBeGreaterThan(data.things.filter((t) => t.t === 'hoarding').length * 0.85);
    for (const t of boards) {
      const { w, ux, uz } = hoardingBoard(t);
      for (const k of [-0.5, 0, 0.5]) expect(built.isBlocked(t.x + ux * w * k, t.z + uz * w * k, 0), `board at ${Math.round(t.s)}`).toBe(false);
    }
  });

  it('leaves no random building or plant in the noted strip', () => {
    for (const b of plan.buildings) for (let i = 0; i < b.flat.length; i += 2) expect(plan.isFront(b.flat[i], b.flat[i + 1], 0.1)).toBe(true);
  });

  it('gives sound geometry for everything on it', () => {
    let triangles = 0;
    for (const b of plan.buildings) {
      const out: FrontBatches = { mass: new Batch(), trim: new Batch(), boards: new Batch() };
      buildFrontBuilding(out, b, letters);
      const all = [...out.mass.pos, ...out.trim.pos, ...out.boards.pos];
      expect(all.every(Number.isFinite), `${b.look.t} ${b.s}`).toBe(true);
      expect(out.mass.idx.length).toBeGreaterThan(0);
      let top = 0;
      for (let i = 1; i < out.mass.pos.length; i += 3) top = Math.max(top, out.mass.pos[i]);
      expect(top).toBeGreaterThanOrEqual(wallHeight(b.look.t, b.floors) - 1);
      triangles += (out.mass.idx.length + out.trim.idx.length + out.boards.idx.length) / 3;
    }
    expect(triangles / plan.buildings.length).toBeLessThan(2500);
    const out: FrontBatches = { mass: new Batch(), trim: new Batch(), boards: new Batch() };
    for (const e of plan.edges) buildFrontEdge(out, e);
    for (const t of plan.things) buildFrontThing(out, t);
    expect([...out.mass.pos, ...out.trim.pos].every(Number.isFinite)).toBe(true);
    console.log('triangles per building', Math.round(triangles / plan.buildings.length));
  });

  it('keeps balconies, signs and awnings out of the traffic on the road bridges', () => {
    let near = 0;
    for (const b of plan.buildings) {
      const bridge = ROAD_BRIDGES.find((q) => Math.abs(b.s - q.mid) < q.level + q.ramp + 20);
      if (!bridge) continue;
      const out: FrontBatches = { mass: new Batch(), trim: new Batch(), boards: new Batch() };
      buildFrontBuilding(out, b, letters);
      for (const { pos } of [out.mass, out.trim, out.boards]) {
        for (let i = 0; i < pos.length; i += 3) {
          const at = across(pos[i], pos[i + 2], b.s);
          if (!onRoadBridge(at.s) || Math.abs(at.r) > 40) continue;
          near++;
          if (pos[i + 1] < roadRiseAt(at.s) - 0.5) continue;
          expect(Math.abs(at.r), `${b.look.trade} at ${Math.round(at.s)}, ${pos[i + 1].toFixed(1)} m up`).toBeGreaterThan(roadHalfAt(at.s));
        }
      }
    }
    expect(near).toBeGreaterThan(500);
  });

  it('paints murals behind the windows, not in one plane with them', () => {
    const painted = plan.buildings.filter((b) => b.look.g.includes('mural'));
    expect(painted.length).toBeGreaterThan(5);
    let murals = 0;
    for (const b of painted) {
      const out: FrontBatches = { mass: new Batch(), trim: new Batch(), boards: new Batch() };
      buildFrontBuilding(out, b, letters);
      const { pos, nor, look } = out.trim;
      // Upright panels: which way they face, how far out they are, and the stretch of wall they cover
      const panels = Array.from({ length: pos.length / 12 }, (_, q) => {
        const [nx, ny, nz] = nor.slice(q * 12, q * 12 + 3);
        const at = [0, 3, 6, 9].map((i) => pos.slice(q * 12 + i, q * 12 + i + 3));
        const us = at.map(([x, , z]) => z * nx - x * nz);
        const ys = at.map((p) => p[1]);
        return { nx, ny, nz, out: at[0][0] * nx + at[0][2] * nz, u0: Math.min(...us), u1: Math.max(...us), y0: Math.min(...ys), y1: Math.max(...ys), layer: look[q * 8] };
      }).filter((p) => Math.abs(p.ny) < 0.01);
      for (const m of panels) {
        if (m.layer !== FRONT_LAYER.flat || m.u1 - m.u0 < 3 || m.y1 - m.y0 < 1.5) continue;
        murals++;
        const clash = panels.filter((p) => p !== m && p.nx * m.nx + p.nz * m.nz > 0.999 && Math.abs(p.out - m.out) < 0.01
          && Math.min(p.u1, m.u1) - Math.max(p.u0, m.u0) > 0.05 && Math.min(p.y1, m.y1) - Math.max(p.y0, m.y0) > 0.05);
        expect(clash.length, `${b.look.t} at ${Math.round(b.s)}`).toBe(0);
      }
    }
    expect(murals).toBeGreaterThan(5);
  });

  it('puts a board on each shop that fits what it sells', () => {
    const boards = (trade: string): Set<string> => new Set([0, 0.13, 0.27, 0.41, 0.58, 0.73, 0.86].map((roll) => boardText(trade, 0, roll)));
    expect(boards('textiles')).toContain('TEXTILES');
    expect(boards('textiles')).not.toContain('TILES & SANITARY');
    expect(boards('fuel station')).toEqual(new Set(['PETROL · DIESEL']));
    expect(boards('tiles')).toContain('TILES & SANITARY');
    expect(boards('office space')).toContain('OFFICES');
    expect(boards('water treatment')).not.toContain('BANK · ATM');
  });
});
