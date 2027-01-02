// SPDX-License-Identifier: GPL-3.0-or-later
//
// Edappally junction and its flyover, laid out in edappallyRoads.ts. Two decks of two lanes each pass on
// either side of the metro's piers on teal steel girders, with autorickshaws waiting in their shade; NH 66
// crosses below. Shapes, colours and what stands where follow photographs taken in the street; nothing of a
// photograph is used here, and signs are redrawn. roadSurface.ts draws the lanes on the decks, and the
// traffic of traffic.ts drives over them.
import * as THREE from 'three';
import type { TrackSpline } from '../sim/spline';
import { asphalt } from './asphalt';
import {
  COLUMN_R_M, DECK_COLUMNS, DECK_EDGE_M, DECK_MID_M, GIRDER_M, NH66, OPEN_DECK, POLICE_POST, SLIP_HALF_M, YARDS, buildJunction, serviceWidth,
  type Course, type Junction,
} from './edappallyRoads';
import { GeoBatch, at, disposeGroup, frameAt, seededRandom, type PathLike, type Profile } from './geoKit';
import type { MallSystem } from './malls';
import { bridgeRoad } from './roadBridges';
import { FLYOVER_STRETCH, MEDIAN_HALF_M, ROAD_CENTRE_M, SERVICE_STRETCH, kerbAt, roadHalfAt } from './roadPlan';
import { SiteMaterials, edgesOf, grain, word, type Pt } from './siteKit';
import type { FixedPlant } from './vegPlacement';
import { buildVehicleFleet, type VehicleKind } from './vehicles';

const TEAL = 0x1f8f86;
const WHITE = 0xe9e7df;
const YELLOW = 0xe7b92c;
/** Layers on the ground: what lies on top of what. */
const Y = { apron: 0.06, lane: 0.1, nh66: 0.12, paint: 0.145, kerb: 0.27 } as const;
const LANE_HALF = NH66.half - 0.55;
/** The junction is open, without a median or kerbs, between these, in metres to the right of the track. */
const BOX = { left: -20.5, right: 22.5 } as const;

/** Where each pattern is on the texture of bands, and how often it comes back. Its bands run along a path. */
const BANDS = {
  white: { u0: 1 / 8, uv: [0, 1 / 16] },
  yellow: { u0: 3 / 8, uv: [0, 1 / 16] },
  blocks: { u0: 3 / 4, uv: [0, 1 / 24] },
} satisfies Record<string, { u0: number; uv: [number, number] }>;
type Kerb = 'white' | 'yellow';
/** A standing vehicle further off than this is too small to miss. */
const SEEN_M = 380;

const every = (from: number, to: number, step: number): number[] => {
  const n = Math.max(1, Math.ceil((to - from) / step));
  return Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
};
/** The same section on the other side of its path. */
const onSide = (side: number, p: Profile): Profile => (side === 1 ? p : p.map(([x, y]): [number, number] => [-x, y]).reverse());

/** Palms beside the flyover, hedges in the median of NH 66 and trees on the islands and verges. */
export function junctionTrees(metro: TrackSpline): FixedPlant[] {
  const j = buildJunction(metro);
  const out: FixedPlant[] = [];
  const put = (kind: FixedPlant['kind'], [x, z]: Pt, scale: number, stretch?: number): void => void out.push({ kind, x, z, scale, stretch });
  const on = (path: PathLike, a: number, r: number): Pt => {
    const p = path.sampleAt(a);
    return [p.x + p.rx * r, p.z + p.rz * r];
  };
  const rand = seededRandom(66);
  for (const s of [...every(10886, 10918, 8), ...every(10972, 11046, 8)]) put('areca', on(j.road, s, kerbAt(s, 1) - serviceWidth(s, 1) - 1.7), 0.62 + rand() * 0.14, 1.15);
  const [a0, a1] = [j.alongAt(BOX.right) - 5, j.alongAt(BOX.left) + 5];
  for (const a of [...every(8, a0, 4.2), ...every(a1, j.nh66.length - 8, 4.2)]) put('shrub', on(j.nh66, a, (rand() - 0.5) * 0.5), 0.66 + rand() * 0.24, 0.95);
  for (const a of [...every(24, a0 - 14, 21), ...every(a1 + 14, j.nh66.length - 20, 21)]) put('areca', on(j.nh66, a, 0), 0.6 + rand() * 0.15, 1.2);
  // Rain trees and gulmohars behind the footpaths of NH 66
  for (const [i, a] of every(30, a0 - 78, 27).entries()) put(i % 3 ? 'gulmohar' : 'rainTree', on(j.nh66, a, NH66.half + 5.2), 0.5 + rand() * 0.15);
  for (const [s, v, kind, scale] of [
    [10921.5, 30.5, 'gulmohar', 0.5], [10912, 24.2, 'shrub', 0.9], [10916, 24.4, 'shrub', 0.8], [10924, 24, 'shrub', 0.9],
    [10960, 27.5, 'gulmohar', 0.52], [10968, 23.6, 'shrub', 1], [10962.5, 23.2, 'shrub', 0.8], [10957, 24, 'shrub', 0.9], [10943.5, 45.5, 'shrub', 0.9],
    [10931, -23, 'shrub', 0.9], [10926, -20.6, 'shrub', 0.8],
    // Round the parking yards
    [10892.5, 25.5, 'rainTree', 0.5], [10870, 24, 'gulmohar', 0.55], [10909, 42.5, 'mango', 0.5],
    [10971, 50.5, 'rainTree', 0.5], [10998, 41, 'gulmohar', 0.55], [10987, 52, 'mango', 0.5], [10981, 31.5, 'gulmohar', 0.45],
    [10913, -29.5, 'gulmohar', 0.55], [10895, -33, 'mango', 0.5], [10926, -46, 'rainTree', 0.5], [10905, -53, 'gulmohar', 0.5],
  ] as const) put(kind, j.place(s, v), scale);
  return out;
}

export interface JunctionSite extends MallSystem {
  update: (elapsedSec: number, eye: THREE.Vector3) => void;
}

export function buildEdappallyJunction(metro: TrackSpline): JunctionSite {
  const j = buildJunction(metro);
  const site = new SiteMaterials();
  const { std, tex, lit } = site;
  // Vertex colours do for everything without a pattern. Only what throws a shadow worth drawing goes into `solid`.
  const painted = std({ vertexColors: true, roughness: 0.62, metalness: 0.1 });
  const mats = Object.assign(site.mats, {
    solid: painted,
    trim: painted,
    concrete: std({
      map: tex(256, 256, (ctx) => {
        ctx.fillStyle = '#b3b0a6';
        ctx.fillRect(0, 0, 256, 256);
        grain(ctx, 256, 256, 900, 0.07, 12);
        ctx.fillStyle = 'rgba(40,38,34,0.25)';
        for (const x of [0, 128]) ctx.fillRect(x, 0, 2, 256);
        ctx.fillRect(0, 126, 256, 2);
      }, true),
      roughness: 0.95,
    }),
    asphalt: asphalt(std({
      map: tex(256, 256, (ctx) => {
        ctx.fillStyle = '#43474b';
        ctx.fillRect(0, 0, 256, 256);
        grain(ctx, 256, 256, 2600, 0.06, 31);
        const rand = seededRandom(9);
        // Patches where the road was dug up
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = `rgba(20,22,25,${0.12 + rand() * 0.14})`;
          ctx.fillRect(rand() * 220, rand() * 220, 14 + rand() * 40, 10 + rand() * 50);
        }
      }, true),
      roughness: 0.94,
    })),
    pavers: std({
      map: tex(128, 128, (ctx) => {
        const rand = seededRandom(5);
        ctx.fillStyle = '#6d675f';
        ctx.fillRect(0, 0, 128, 128);
        for (let y = 0; y < 8; y++) {
          for (let x = -1; x < 5; x++) {
            const v = 128 + rand() * 30;
            ctx.fillStyle = rand() < 0.3 ? `rgb(${v + 14},${v - 18},${v - 30})` : `rgb(${v + 2},${v - 3},${v - 12})`;
            ctx.fillRect(x * 32 + (y % 2) * 16, y * 16, 30.5, 14.5);
          }
        }
      }, true),
      roughness: 0.95,
    }),
    tiles: std({
      map: tex(128, 128, (ctx) => {
        const rand = seededRandom(6);
        for (let y = 0; y < 4; y++) {
          for (let x = 0; x < 4; x++) {
            const v = 128 + rand() * 26;
            ctx.fillStyle = `rgb(${v + 8},${v},${v - 8})`;
            ctx.fillRect(x * 32, y * 32, 31, 31);
          }
        }
        ctx.fillStyle = '#c9a227';
        ctx.fillRect(48, 0, 14, 128);
      }, true),
      roughness: 0.95,
    }),
    soil: std({
      map: tex(128, 128, (ctx) => {
        ctx.fillStyle = '#675848';
        ctx.fillRect(0, 0, 128, 128);
        const rand = seededRandom(7);
        for (let i = 0; i < 1300; i++) {
          ctx.fillStyle = rand() < 0.62 ? `rgba(70,104,48,${0.3 + rand() * 0.5})` : `rgba(${92 + rand() * 34},${76 + rand() * 26},58,0.5)`;
          ctx.fillRect(rand() * 128, rand() * 128, 2 + rand() * 4, 2 + rand() * 4);
        }
      }, true),
      roughness: 1,
    }),
    lawn: std({
      map: tex(128, 128, (ctx) => {
        ctx.fillStyle = '#4c6b34';
        ctx.fillRect(0, 0, 128, 128);
        const rand = seededRandom(8);
        for (let i = 0; i < 1500; i++) {
          ctx.fillStyle = `rgba(${60 + rand() * 60},${92 + rand() * 50},${36 + rand() * 24},0.6)`;
          ctx.fillRect(rand() * 128, rand() * 128, 1.5, 3);
        }
      }, true),
      roughness: 1,
    }),
    /** Kerbs in two colours and the blocks on the outer face of the decks, in a column each: see BANDS. */
    bands: std({
      map: tex(128, 256, (ctx) => {
        for (const [col, [a, b]] of [['#efeee8', '#1b1c1e'], ['#e9bd2a', '#1b1c1e']].entries()) {
          for (let i = 0; i < 16; i++) {
            ctx.fillStyle = i % 2 ? a : b;
            ctx.fillRect(col * 32, i * 16, 32, 16);
          }
        }
        ['#1f8f86', '#ecebe4', '#2f78b7', '#ecebe4', '#e7b92c', '#ecebe4', '#1f8f86', '#2f78b7'].forEach((c, i) => {
          ctx.fillStyle = c;
          ctx.fillRect(64, i * 32, 64, 32);
        });
        grain(ctx, 128, 256, 500, 0.07, 3);
      }, true),
      roughness: 0.78,
    }),
    signs: lit(std({ map: signSheet(tex), roughness: 0.5 }), 0, 0.12, 0.35),
    red: lit(std({ color: 0x8c1512, roughness: 0.4 }), 1.3, 1.6, 2.6, 0xff2a1c),
    lamp: lit(std({ color: 0xf6f3e6, roughness: 0.4 }), 0, 0.5, 3, 0xfff0cc),
  });
  mats.signs.emissiveMap = mats.signs.map;

  const flyover = drawFlyover(metro).build(mats, ['bands', 'trim']);
  flyover.name = 'edappally-flyover';
  const ground = drawGround(j);
  const furniture = drawFurniture(j);
  const groundGroup = ground.build(mats, ['asphalt', 'pavers', 'tiles', 'soil', 'lawn', 'trim', 'bands']);
  groundGroup.name = 'edappally-junction';
  const furnitureGroup = furniture.build(mats, ['signs', 'red', 'lamp', 'trim']);
  furnitureGroup.name = 'edappally-furniture';
  const vehicles = drawVehicles(j);

  const home = j.nh66.sampleAt(j.alongAt(ROAD_CENTRE_M));
  vehicles.update(0, new THREE.Vector3(home.x, 0, home.z));
  site.setWeather('day');
  return {
    groups: [flyover, groundGroup, furnitureGroup, vehicles.group],
    setWeather: (mode, wet) => site.setWeather(mode, wet),
    update: (sec, eye) => {
      const d = Math.hypot(eye.x - home.x, eye.z - home.z);
      furnitureGroup.visible = d < 700;
      vehicles.group.visible = d < 700;
      if (d < 700) vehicles.update(sec, eye);
    },
    dispose: () => {
      for (const g of [flyover, groundGroup, furnitureGroup]) disposeGroup(g);
      vehicles.dispose();
      site.dispose();
    },
  };
}

// --- The flyover ------------------------------------------------------------------------------------------

function drawFlyover(metro: TrackSpline): GeoBatch {
  const b = new GeoBatch();
  const { from, to } = FLYOVER_STRETCH;
  const path = bridgeRoad(metro, 0.03);
  const steps = every(from, to, 5);
  const edge = (s: number): number => roadHalfAt(s) + DECK_EDGE_M;
  const [inner, slab] = [MEDIAN_HALF_M, -0.36];
  // What is thin or in the shade does with half as many steps
  const coarse = every(from, to, 10);
  const open = every(OPEN_DECK.from, OPEN_DECK.to, 10);
  const post = new THREE.CylinderGeometry(0.055, 0.055, 1, 4, 1, true);
  for (const side of [1, -1]) {
    const p = (s: number, pts: (e: number) => Profile): Profile => onSide(side, pts(edge(s)));
    b.ribbon('concrete', path, steps, (s) => p(s, (e) => [[inner, 0], [e, 0], [e, slab], [inner, slab]]), { closed: true, caps: true, uv: [0.25, 0.25] });
    // Kerbs in black and white; a low wall with blocks of colour outside, and a rail on both
    for (const [x0, x1] of [[inner, inner + 0.34], [null, null]] as const) {
      const at0 = (e: number): [number, number] => (x0 === null ? [e - 0.36, e] : [x0, x1]);
      const top = x0 === null ? 0.72 : 0.5;
      b.ribbon('bands', path, steps, (s) => p(s, (e) => [[at0(e)[0], 0], [at0(e)[0], top], [at0(e)[1], top], [at0(e)[1], 0]]), BANDS.white);
      const rail = (e: number): number => (at0(e)[0] + at0(e)[1]) / 2;
      b.ribbon('trim', path, coarse, (s) => p(s, (e) => [[rail(e) - 0.05, 1.12], [rail(e) + 0.05, 1.12], [rail(e) + 0.05, 1.02], [rail(e) - 0.05, 1.02]]), { closed: true, color: 0xd7dcdb });
      for (let s = from + 1; s < to; s += 3) b.add('trim', post, frameAt(path, s, side * rail(edge(s)), (1.06 + top) / 2).scale(new THREE.Vector3(1, 1.06 - top, 1)), 0x8e9899);
    }
    b.ribbon('bands', path, steps, (s) => p(s, (e) => [[e + 0.02, 0.7], [e + 0.02, slab + 0.02]]), BANDS.blocks);
    b.ribbon('trim', path, steps, (s) => p(s, () => [[inner - 0.01, slab], [inner - 0.01, 0.5]]), { color: 0xa9a79c });

    // Steel girders, darker in the shade between them
    const webs = [0.9, 3.1, 5.3, 7.5];
    for (const w of webs) {
      const at0 = (e: number): number => inner + (w * (e - inner)) / 8.4;
      const low = -GIRDER_M + 0.02;
      b.ribbon('trim', path, open, (s) => p(s, (e) => [
        [at0(e) + 0.09, slab], [at0(e) + 0.09, low + 0.05], [at0(e) + 0.28, low], [at0(e) - 0.28, low], [at0(e) - 0.09, low + 0.05], [at0(e) - 0.09, slab],
      ]), { color: TEAL });
    }
    for (let s = OPEN_DECK.from + 3; s < OPEN_DECK.to; s += 6.25) b.box('trim', 6.8, 0.55, 0.12, frameAt(path, s, side * DECK_MID_M, -0.85), 0x196f69);

    // Earth between walls at both ends
    for (const [a, c] of [[from, OPEN_DECK.from], [OPEN_DECK.to, to]]) {
      b.ribbon('concrete', path, every(a, c, 5), (s) => {
        const low = Math.min(slab, -path.sampleAt(s).y);
        return p(s, (e) => [[inner + 0.12, slab + 0.02], [e - 0.14, slab + 0.02], [e - 0.14, low], [inner + 0.12, low]]);
      }, { closed: true, caps: true, uv: [0.25, 0.25] });
    }
    // Painted columns under teal heads
    for (const s of side < 0 ? DECK_COLUMNS.left : DECK_COLUMNS.right) {
      const f = frameAt(path, s, side * DECK_MID_M, -GIRDER_M);
      const foot = path.sampleAt(s).y - GIRDER_M;
      if (foot < 1.6) continue;
      b.box('solid', 7.4, 0.5, 1.5, f.clone().multiply(at(0, -0.25, 0)), TEAL);
      b.box('solid', 4.4, 0.4, 1.4, f.clone().multiply(at(0, -0.7, 0)), 0x1b7f77);
      for (const x of [-3.05, -1, 1, 3.05]) b.box('trim', 0.5, 0.1, 0.5, f.clone().multiply(at(x, 0.03, 0)), 0x2b2f31);
      const drum = (y0: number, y1: number, color: number, r = COLUMN_R_M): void => {
        const g = new THREE.CylinderGeometry(r, r, y1 - y0, 16, 1, y0 > 0);
        b.add('solid', g, f.clone().multiply(at(0, -foot + (y0 + y1) / 2, 0)), color);
        g.dispose();
      };
      drum(0, 0.3, 0x3b3d3e, 1.05);
      drum(0.3, 1.15, YELLOW);
      drum(1.15, 1.4, 0x1c1d1f);
      drum(1.4, Math.max(1.5, foot - 0.85), 0xdcd9cc);
    }
  }
  post.dispose();
  return b;
}

// --- The ground -------------------------------------------------------------------------------------------

/** A flat or kerbed piece of ground with any outline. */
function plate(b: GeoBatch, key: string, poly: readonly Pt[], y: number, kerb?: Kerb): void {
  const g = new THREE.ShapeGeometry(new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z))));
  g.rotateX(-Math.PI / 2);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.4, uv.getY(i) * 0.4);
  b.add(key, g, at(0, y, 0));
  g.dispose();
  for (const e of edgesOf(poly)) {
    if (!kerb) {
      b.box('trim', e.len, y, 0.02, e.m.clone().multiply(at(0, y / 2, 0)), 0x9c988c);
      continue;
    }
    const face = new THREE.PlaneGeometry(e.len, y);
    const { u0, uv: [, v] } = BANDS[kerb];
    const along = face.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < 4; i++) along.setXY(i, u0, along.getX(i) * e.len * v);
    b.add('bands', face, e.m.clone().multiply(at(0, y / 2, 0)));
    face.dispose();
  }
}

/** Line on the ground beside a path. */
function stripe(b: GeoBatch, path: PathLike, steps: number[], r: number | ((s: number) => number), half = 0.07, color = WHITE): void {
  const at0 = typeof r === 'number' ? (): number => r : r;
  b.ribbon('trim', path, steps, (s) => [[at0(s) - half, Y.paint], [at0(s) + half, Y.paint]], { color });
}

function zebra(b: GeoBatch, path: PathLike, a: number, r0: number, r1: number, long = 3): void {
  for (let r = r0 + 0.35; r < r1 - 0.2; r += 1) b.ribbon('trim', path, [a, a + long], [[r, Y.paint], [r + 0.5, Y.paint]], { color: WHITE });
}

const arrowShape = (() => {
  // Ahead, left and right; +y of the shape is the way ahead
  const poly = (pts: Array<[number, number]>): THREE.Shape => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  return {
    ahead: [poly([[-0.09, 0], [0.09, 0], [0.09, 2.2], [0.4, 2.2], [0, 3.4], [-0.4, 2.2], [-0.09, 2.2]])],
    left: [poly([[-0.09, 0], [0.09, 0], [0.09, 2.5], [-0.6, 2.5], [-0.6, 2.9], [-1.3, 2.38], [-0.6, 1.86], [-0.6, 2.28], [-0.09, 2.28]])],
  };
})();
/** `ahead` is the way traffic goes: 1 along the path, -1 against it. */
function arrow(b: GeoBatch, path: PathLike, a: number, r: number, ahead: 1 | -1, kind: 'ahead' | 'left'): void {
  const g = new THREE.ShapeGeometry(arrowShape[kind]);
  g.rotateX(-Math.PI / 2);
  b.add('trim', g, frameAt(path, a, r, Y.paint, ahead === 1 ? 0 : Math.PI), WHITE);
  g.dispose();
}

function drawGround(j: Junction): GeoBatch {
  const b = new GeoBatch();
  const { road, nh66 } = j;
  const slipSpots = j.slips.flatMap(({ path }) => every(0, path.length, 2).map((a) => path.sampleAt(a)));
  const { from, to } = SERVICE_STRETCH;
  const inner = (s: number, side: number): number => kerbAt(s, side) - serviceWidth(s, side);
  const sides = [1, -1] as const;
  /** Where NH 66 meets a line along the road: distance along the road of its near and far kerbs. */
  const crossing = (right: number): [number, number] => {
    const clear = (s: number): boolean => {
      const [x, z] = j.place(s, ROAD_CENTRE_M + right);
      return j.toNh66(x, z) > NH66.half;
    };
    let [a, c] = [10900, 10990];
    while (clear(a) && a < 10990) a += 0.25;
    while (clear(c) && c > 10900) c -= 0.25;
    return [a, c];
  };

  // Paving below the decks, lanes beside them, and NH 66 over both
  b.ribbon('pavers', road, every(from, to, 6), (s) => [[-inner(s, -1) - 0.3, Y.apron], [inner(s, 1) + 0.3, Y.apron]], { uv: [0.4, 0.4] });
  const long = every(from, to, 6);
  for (const side of sides) b.ribbon('asphalt', road, long, (s) => onSide(side, [[inner(s, side), Y.lane], [kerbAt(s, side), Y.lane]]), { uv: [0.12, 0.12] });
  const nhSteps = every(0, nh66.length, 5);
  b.ribbon('asphalt', nh66, nhSteps, [[-NH66.half, Y.nh66], [NH66.half, Y.nh66]], { uv: [0.12, 0.12] });
  for (const { path } of j.slips) b.ribbon('asphalt', path, every(0, path.length, 3), [[-SLIP_HALF_M, Y.lane], [SLIP_HALF_M, Y.lane]], { uv: [0.12, 0.12] });

  // --- NH 66: median, lines, footpaths
  const box = { from: j.alongAt(BOX.right), to: j.alongAt(BOX.left) };
  const arms = [[0, box.from], [box.to, nh66.length]] as const;
  for (const [a, c] of arms) {
    const steps = every(a, c, 5);
    const M = NH66.median;
    b.ribbon('bands', nh66, steps, [[-M, Y.nh66], [-M, Y.kerb + 0.12], [-M + 0.16, Y.kerb + 0.12]], BANDS.yellow);
    b.ribbon('bands', nh66, steps, [[M - 0.16, Y.kerb + 0.12], [M, Y.kerb + 0.12], [M, Y.nh66]], BANDS.yellow);
    b.ribbon('soil', nh66, steps, [[-M + 0.16, Y.kerb + 0.1], [M - 0.16, Y.kerb + 0.1]], { uv: [0.4, 0.4] });
    const nose = a === 0 ? c : a;
    b.box('trim', 2 * M, 0.3, 0.3, frameAt(nh66, nose, 0, 0.27), YELLOW);
    const marks = every(a + (a === 0 ? 0 : 3.6), c - (a === 0 ? 3.6 : 0), 5);
    for (const side of sides) {
      stripe(b, nh66, marks, side * (M + 0.35));
      for (let s = a + 4; s < c - 12; s += 9) stripe(b, nh66, [s, s + 3], side * ((M + LANE_HALF) / 2));
      // The outer line stops where the slip roads join
      let run: number[] = [];
      const flush = (): void => {
        if (run.length > 1) stripe(b, nh66, run, side * LANE_HALF);
        run = [];
      };
      for (const s of marks) {
        const p = nh66.sampleAt(s);
        const r = side * NH66.half;
        if (onSlip(p.x + p.rx * r, p.z + p.rz * r, 1)) flush();
        else run.push(s);
      }
      flush();
      for (const s of a === 0 ? [c - 20, c - 46] : [a + 20, a + 46]) {
        // Towards the junction only, where vehicles keep to the left of the median
        const ahead = a === 0 ? 1 : -1;
        if (side === ahead) continue;
        for (const lane of [1.27, 0.73]) arrow(b, nh66, s, -ahead * ((M + LANE_HALF) / 2) * lane, ahead, 'ahead');
      }
    }
  }
  function onSlip(x: number, z: number, room: number): boolean {
    return slipSpots.some((p) => Math.hypot(p.x - x, p.z - z) < SLIP_HALF_M + room);
  }
  const [zr, zl] = [box.from - 3.6, box.to + 0.6];
  for (const a of [zr, zl]) for (const side of sides) zebra(b, nh66, a, side < 0 ? -LANE_HALF : NH66.median, side < 0 ? -NH66.median : LANE_HALF);
  stripe(b, nh66, [zr - 1.5, zr - 1.1], -(NH66.median + LANE_HALF) / 2, (LANE_HALF - NH66.median) / 2 - 0.3);
  stripe(b, nh66, [zl + 4.1, zl + 4.5], (NH66.median + LANE_HALF) / 2, (LANE_HALF - NH66.median) / 2 - 0.3);

  /** Raised footpath beside a path, broken where a road joins. */
  function footpath(path: PathLike, steps: number[], side: number, at0: (s: number) => number, blocked: (x: number, z: number, s: number) => boolean, keep = 2): void {
    let run: number[] = [];
    const flush = (): void => {
      if (run.length > 1) {
        const few = run.filter((_, i) => i % keep === 0 || i === run.length - 1);
        b.ribbon('bands', path, few, (s) => onSide(side, [[at0(s), 0], [at0(s), Y.kerb], [at0(s) + 0.22, Y.kerb]]), BANDS.white);
        b.ribbon('tiles', path, few, (s) => onSide(side, [[at0(s) + 0.22, Y.kerb - 0.01], [at0(s) + NH66.path, Y.kerb - 0.01], [at0(s) + NH66.path, 0]]), { uv: [0.45, 0.5] });
      }
      run = [];
    };
    for (const s of steps) {
      const p = path.sampleAt(s);
      const free = [0.3, 1.2, NH66.path].every((o) => {
        const r = side * (at0(s) + o);
        return !blocked(p.x + p.rx * r, p.z + p.rz * r, s);
      });
      if (free) run.push(s);
      else flush();
    }
    flush();
  }
  /** Whether a spot is on a lane or footpath beside the flyover. */
  const onRoad = (x: number, z: number, room = 0): boolean => {
    const c = metroSide(j, x, z);
    return c !== null && Math.abs(c.r) < kerbAt(c.s, c.r) + room;
  };
  for (const side of sides) {
    footpath(nh66, every(0, nh66.length, 2.5), side, () => NH66.half, (x, z) => onSlip(x, z, 0) || onRoad(x, z, 0.1) || inIsland(j, x, z));
    footpath(road, every(from, to, 2.5), side, (s) => kerbAt(s, side), (x, z, s) =>
      j.toNh66(x, z) < NH66.half || onSlip(x, z, 0) || inIsland(j, x, z) || (Math.abs(s - 10808) < 46 && Math.sign(s - 10808) === side && Math.abs(s - 10808) > 1) || CHERANALLUR(s, side));
  }
  for (const { path } of j.slips) {
    footpath(path, every(0, path.length, 2.5), -1, () => SLIP_HALF_M, (x, z) => j.toNh66(x, z) < NH66.half + 0.1 || onRoad(x, z, 0.1), 1);
    for (const r of [-SLIP_HALF_M + 0.3, SLIP_HALF_M - 0.3]) stripe(b, path, every(path.length * 0.24, path.length * 0.76, 3), r);
  }
  for (const yard of YARDS) plate(b, 'pavers', yard.outline.map(([s, v]) => j.place(s, v)), 0.2);
  for (const island of j.islands) plate(b, 'lawn', island, Y.kerb, 'yellow');

  // --- Lanes beside the flyover: lines, stop lines, crossings
  for (const side of sides) {
    const c = (inner(10940, side) + kerbAt(10940, side)) / 2;
    const [near, far] = crossing(side * c);
    const before = side < 0;
    for (const [a, e] of [[from + 34, near - 5.2], [far + 5.2, to - 34]]) {
      const steps = every(a, e, 5);
      stripe(b, road, steps, (s) => side * (inner(s, side) + 0.3));
      if (side === 1) for (let s = Math.max(a, 10884); s < Math.min(e, 11040) - 8; s += 9) stripe(b, road, [s, s + 3], (q) => side * ((inner(q, side) + kerbAt(q, side)) / 2));
    }
    const [r0, r1] = [inner(10940, side), kerbAt(10940, side)];
    for (const a of [near - 4, far + 1]) zebra(b, road, a, side < 0 ? -r1 : r0, side < 0 ? -r0 : r1);
    const stop = before ? near - 5.4 : far + 5;
    stripe(b, road, [stop, stop + 0.4], (side * (r0 + r1)) / 2, (r1 - r0) / 2 - 0.3);
    arrow(b, road, before ? near - 16 : far + 16, side * (r0 + (r1 - r0) * (before ? 0.5 : 0.27)), before ? 1 : -1, 'ahead');

    // A bed between the lanes and the flyover on the mall's side, and a kerb round the space under the decks
    const gap = crossing(side * 9);
    for (const [a, e] of [[OPEN_DECK.from, gap[0] - 2.5], [gap[1] + 2.5, OPEN_DECK.to]]) {
      const steps = every(a, e, 4);
      b.ribbon('bands', road, steps, onSide(side, [[10.05, 0], [10.05, 0.25], [10.35, 0.25], [10.35, 0]]), BANDS.yellow);
      const bed = steps.filter((s) => inner(s, side) > 12.1);
      if (bed.length > 2) {
        b.ribbon('soil', road, bed, (s) => onSide(side, [[10.35, 0.2], [inner(s, side) - 0.4, 0.2]]), { uv: [0.4, 0.4] });
        b.ribbon('bands', road, bed, (s) => onSide(side, [[inner(s, side) - 0.4, 0], [inner(s, side) - 0.4, 0.27], [inner(s, side) - 0.1, 0.27], [inner(s, side) - 0.1, 0]]), BANDS.white);
        for (const s of [bed[0], bed[bed.length - 1]]) b.box('trim', inner(s, side) - 10.4, 0.27, 0.3, frameAt(road, s, (side * (10.3 + inner(s, side))) / 2, 0.135), YELLOW);
      }
    }
  }
  // Planted ground between the decks, round the metro's piers
  for (const [a, e] of [[from, 10928.5], [10956, to]]) {
    const steps = every(a, e, 5);
    b.ribbon('soil', road, steps, [[-1.3, 0.36], [1.3, 0.36]], { uv: [0.4, 0.4] });
    for (const side of sides) b.ribbon('bands', road, steps, onSide(side, [[1.28, 0.38], [MEDIAN_HALF_M, 0.38], [MEDIAN_HALF_M, 0]]), BANDS.white);
  }
  return b;
}

/** Cheranallur Road comes in from the right here. */
const CHERANALLUR = (s: number, side: number): boolean => side === 1 && s > 10996 && s < 11013;

function metroSide(j: Junction, x: number, z: number): { s: number; r: number } | null {
  let best = Infinity;
  let out = { s: 0, r: 0 };
  for (let s = SERVICE_STRETCH.from; s <= SERVICE_STRETCH.to; s += 5) {
    const p = j.road.sampleAt(s);
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d >= best) continue;
    best = d;
    out = { s, r: (x - p.x) * p.rx + (z - p.z) * p.rz };
  }
  return best > 60 ** 2 ? null : out;
}

function inIsland(j: Junction, x: number, z: number): boolean {
  return j.islands.some((poly) => {
    let hit = false;
    for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
      const [[ax, az], [bx, bz]] = [poly[i], poly[k]];
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
    }
    return hit;
  });
}

// --- Signs, signals, the police post ----------------------------------------------------------------------

/** Where each sign is on the sheet, from the top, as a share of its height. */
const SIGN_ROWS = 4;
const SIGNS = ['city', 'north', 'aluva', 'police'] as const;
type Sign = (typeof SIGNS)[number];

function signSheet(tex: SiteMaterials['tex']): THREE.CanvasTexture {
  return tex(1024, 1024, (ctx) => {
    const sans = 'Arial, sans-serif';
    const malayalam = '"Noto Sans Malayalam", "Malayalam Sangam MN", sans-serif';
    const ways: Array<[string, string, string]>[] = [
      [['←', 'Aluva', 'ആലുവ'], ['↑', 'Vyttila', 'വൈറ്റില'], ['→', 'Ernakulam', 'എറണാകുളം']],
      [['←', 'Ernakulam', 'എറണാകുളം'], ['↑', 'Kozhikode', 'കോഴിക്കോട്'], ['→', 'Aluva', 'ആലുവ']],
      [['←', 'Vyttila', 'വൈറ്റില'], ['↑', 'Ernakulam', 'എറണാകുളം'], ['→', 'Kozhikode', 'കോഴിക്കോട്']],
    ];
    ways.forEach((list, row) => {
      const y = row * 256;
      ctx.fillStyle = '#0b6a33';
      ctx.fillRect(0, y, 1024, 256);
      ctx.strokeStyle = '#f4f7f4';
      ctx.lineWidth = 7;
      ctx.strokeRect(10, y + 10, 1004, 236);
      list.forEach(([sign, name, local], i) => {
        const x = 34 + i * 330;
        word(ctx, sign, x, y + 116, `800 84px ${sans}`, '#f4f7f4');
        word(ctx, name, x + (i === 1 ? 52 : 88), y + 108, `700 ${name.length > 7 ? 42 : 52}px ${sans}`, '#f4f7f4');
        word(ctx, local, x + 6, y + 200, `700 44px ${malayalam}`, '#f4f7f4');
      });
    });
    ctx.fillStyle = '#1d3f86';
    ctx.fillRect(0, 768, 1024, 256);
    ctx.fillStyle = '#f4f7f4';
    ctx.fillRect(0, 980, 1024, 16);
    word(ctx, 'TRAFFIC AID POST', 60, 880, `800 92px ${sans}`, '#f4f7f4', 3);
    word(ctx, 'ട്രാഫിക് എയ്ഡ് പോസ്റ്റ്', 64, 958, `700 56px ${malayalam}`, '#f4f7f4');
  });
}

function signPlane(which: Sign): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(1, 1);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const row = SIGNS.indexOf(which);
  for (let i = 0; i < 4; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / SIGN_ROWS);
  return g;
}

function drawFurniture(j: Junction): GeoBatch {
  const b = new GeoBatch();
  const { nh66, road } = j;
  const GREY = 0x8c9599;

  // Gantry signs over the traffic that comes to the junction on NH 66. `ahead` is its way along the path.
  const gantry = (path: PathLike, a: number, r0: number, r1: number, ahead: 1 | -1, which: Sign, h = 7): void => {
    const f = frameAt(path, a, (r0 + r1) / 2, 0, ahead === 1 ? 0 : Math.PI);
    const w = Math.abs(r1 - r0);
    for (const x of [-w / 2, w / 2]) b.box('solid', 0.26, h + 0.6, 0.26, f.clone().multiply(at(x, (h + 0.6) / 2, 0)), GREY);
    for (const y of [h + 0.5, h - 1.9]) b.box('solid', w, 0.2, 0.2, f.clone().multiply(at(0, y, 0)), GREY);
    const g = signPlane(which);
    const sw = Math.min(w - 0.8, 8.8);
    b.box('solid', sw + 0.16, sw / 4 + 0.16, 0.1, f.clone().multiply(at(0, h - 0.7, 0.18)), 0x6f787b);
    b.add('signs', g, f.clone().multiply(at(0, h - 0.7, 0.25)).scale(new THREE.Vector3(sw, sw / 4, 1)));
    g.dispose();
  };
  gantry(nh66, j.alongAt(BOX.right) - 88, -NH66.half - 0.9, -NH66.median + 0.2, 1, 'city');
  gantry(nh66, j.alongAt(BOX.left) + 74, NH66.median - 0.2, NH66.half + 0.9, -1, 'north');

  // Signals: near-side masts with an arm, red while NH 66 flows
  const signal = (m: THREE.Matrix4, arm: number, red: boolean): void => {
    b.box('solid', 0.2, 5.6, 0.2, m.clone().multiply(at(0, 2.8, 0)), 0x2b2f31);
    b.box('solid', Math.abs(arm), 0.12, 0.12, m.clone().multiply(at(arm / 2, 5.5, 0)), 0x2b2f31);
    for (const [x, y] of [[0, 2.9], [arm, 5.1]]) {
      b.box('solid', 0.42, 1.2, 0.3, m.clone().multiply(at(x, y, 0.12)), 0x17191a);
      for (const k of [0, 1, 2]) {
        const g = new THREE.CircleGeometry(0.13, 12);
        const lit = k === (red ? 0 : 2);
        const place = m.clone().multiply(at(x, y + 0.37 - k * 0.37, 0.285));
        if (lit && red) b.add('red', g, place);
        else b.add('trim', g, place, lit ? 0x35e07a : [0x3c1513, 0x3d3012, 0x12331f][k]);
        g.dispose();
      }
    }
  };
  const [zr, zl] = [j.alongAt(BOX.right) - 5.6, j.alongAt(BOX.left) + 5.6];
  signal(frameAt(nh66, zr, -NH66.half - 0.7), 3.6, false);
  signal(frameAt(nh66, zl, NH66.half + 0.7, 0, Math.PI), 3.6, false);
  signal(frameAt(road, 10927.5, -kerbAt(10927, -1) - 0.7), 2.6, true);
  signal(frameAt(road, 10959.5, kerbAt(10960, 1) + 0.7, 0, Math.PI), 2.8, true);

  // Lamps in the median of NH 66
  for (const [a, e] of [[16, j.alongAt(BOX.right) - 16], [j.alongAt(BOX.left) + 16, nh66.length - 10]]) {
    for (const s of every(a, e, 30)) {
      b.box('solid', 0.16, 8.8, 0.16, frameAt(nh66, s, 0, 4.4), 0x9aa3a8);
      b.box('solid', 4.4, 0.09, 0.1, frameAt(nh66, s, 0, 8.7), 0x9aa3a8);
      for (const x of [-2.2, 2.2]) b.box('lamp', 0.8, 0.1, 0.28, frameAt(nh66, s, x, 8.62));
    }
  }
  // Tubes under the decks light the space below at night
  for (const side of [-1, 1]) {
    for (const s of [10875, 10899, 10920, 10943, 10972, 11000, 11025, 11050]) b.box('lamp', 1.3, 0.08, 0.1, frameAt(road, s, side * DECK_MID_M, 4.35));
  }

  // The traffic aid post on the island
  const [ps, pv] = POLICE_POST;
  const post = frameAt(road, ps, pv - ROAD_CENTRE_M, Y.kerb, -Math.PI / 2 - 0.25);
  b.box('trim', 5.6, 0.3, 3.9, post.clone().multiply(at(0, 0.1, 0)), 0x9c988c);
  b.box('trim', 5, 2.9, 3.3, post.clone().multiply(at(0, 1.65, 0)), 0xe9ecee);
  b.box('trim', 5.04, 0.7, 3.34, post.clone().multiply(at(0, 0.6, 0)), 0x274f9a);
  b.box('solid', 6.2, 0.14, 4.8, post.clone().multiply(at(0, 3.24, 0.3, 0.06)), 0x2c5fa8);
  b.box('solid', 1, 2, 0.06, post.clone().multiply(at(-1.5, 1.3, 1.68)), 0x3d5a78);
  for (const x of [0.3, 1.6]) b.box('solid', 1, 0.95, 0.06, post.clone().multiply(at(x, 1.85, 1.68)), 0x24333c);
  const g = signPlane('police');
  b.add('signs', g, post.clone().multiply(at(0, 2.78, 1.72)).scale(new THREE.Vector3(3.6, 0.9, 1)));
  g.dispose();

  // Red and white barriers keep the turns apart below the metro
  for (const [s, r, yaw] of [[10930, -8, 0.2], [10930, 8, 0], [10957, -8, 0.2], [10957.5, 8, 0]] as const) {
    for (const k of [-1, 0, 1]) {
      const m = frameAt(road, s, r + k * 1.5, 0.45, yaw);
      b.box('trim', 1.4, 0.8, 0.4, m, k ? 0xc93326 : 0xeceae2);
    }
  }
  return b;
}

// --- Vehicles ---------------------------------------------------------------------------------------------

/** Few colours, as each look of each vehicle is kept in memory by itself. */
const LOOKS = [0, 2, 5] as const;

type Standing = { kind: VehicleKind; colour: number; m: THREE.Matrix4 };

/** Autos under the decks, and a queue at each red light. */
function standing(j: Junction): Standing[] {
  const out: Standing[] = [];
  const rand = seededRandom(544);
  /** `turn` 0 faces Aluva, half a turn faces the city. */
  const put = (kind: VehicleKind, s: number, r: number, turn: number, y: number = Y.lane): void =>
    void out.push({ kind, colour: LOOKS[Math.floor(rand() * LOOKS.length)], m: frameAt(j.road, s, r, y, turn) });
  for (const [side, list] of [[1, [10872, 10875.2, 10878.4, 10893, 10896.2, 10899.4, 10902.6, 10971, 10974.2, 10977.4, 10992, 10995.2, 11018]], [-1, [10892, 10895.2, 10898.4, 10917, 10968, 10971.2, 10974.4, 10996, 10999.2, 11002.4]]] as const) {
    for (const s of list) put('auto', s, side * 7.9, side * (Math.PI / 2) + (rand() - 0.5) * 0.16, Y.apron);
  }
  for (const [s, r] of [[10884.5, 3.9], [11024, 3.9], [11044, -4.2], [11030, -7.6]] as const) put(rand() < 0.5 ? 'hatchback' : 'sedan', s, r, Math.PI / 2 + 0.05, Y.apron);
  const left = (s: number): number => -kerbAt(s, -1) + serviceWidth(s, -1) / 2;
  let s = 10924;
  for (const kind of ['hatchback', 'auto', 'suv', 'bus', 'sedan'] as const) {
    s -= kind === 'bus' ? 6.2 : 2.6;
    put(kind, s, left(s), Math.PI);
    s -= kind === 'bus' ? 7 : 3.4;
  }
  for (const [lane, start, list] of [[0.27, 10964, ['sedan', 'auto', 'hatchback', 'suv']], [0.75, 10964.5, ['bus', 'auto', 'hatchback']]] as const) {
    let at0: number = start;
    for (const kind of list) {
      at0 += kind === 'bus' ? 6.2 : 2.6;
      put(kind, at0, kerbAt(at0, 1) - serviceWidth(at0, 1) * (1 - lane), 0);
      at0 += kind === 'bus' ? 7 : 3.4;
    }
  }
  for (const { rows } of YARDS) {
    for (const [from, to, turn] of rows) {
      const [[ax, az], [bx, bz]] = [j.place(...from), j.place(...to)];
      const len = Math.hypot(bx - ax, bz - az);
      for (let d = 1.3; d < len - 1; d += 2.75) {
        if (rand() < 0.22) continue;
        const k = d / len;
        const kind = (['hatchback', 'sedan', 'hatchback', 'suv', 'auto'] as const)[Math.floor(rand() * 5)];
        const yaw = Math.atan2((bz - az) * turn, -(bx - ax) * turn) + (rand() - 0.5) * 0.08;
        out.push({ kind, colour: LOOKS[Math.floor(rand() * LOOKS.length)], m: at(ax + (bx - ax) * k, 0.2, az + (bz - az) * k, 0, yaw) });
      }
    }
  }
  return out;
}

/** What stands about the junction, and the vehicles that cross below the flyover on NH 66. */
function drawVehicles(j: Junction): { group: THREE.Group; update: (sec: number, eye: THREE.Vector3) => void; dispose: () => void } {
  const path: Course = j.nh66;
  const looks: ReadonlyArray<[VehicleKind, number]> = [['hatchback', 2], ['auto', 1], ['sedan', 3], ['suv', 5], ['bus', 0], ['hatchback', 6], ['sedan', 0]];
  const mid = (NH66.median + LANE_HALF) / 2;
  const lanes = [mid - 1.75, mid + 1.95];
  const moving = Array.from({ length: 16 }, (_, i) => {
    const [dir, lane] = [i % 2 ? 1 : -1, (i >> 1) % 2];
    // One lane never overtakes itself: cars in it share a speed and start well apart
    return { dir, r: -dir * lanes[lane], start: (((i >> 2) + lane * 0.4 + (dir > 0 ? 0.2 : 0)) / 4) * path.length, v: lane ? 8.5 : 11 };
  });
  const still = standing(j);
  const fleet = buildVehicleFleet([
    ...moving.map((_, i) => ({ kind: looks[i % looks.length][0], colour: looks[i % looks.length][1], lit: true })),
    ...still.map((v) => ({ ...v, lit: false })),
  ]);
  fleet.group.name = 'edappally-vehicles';
  const m = new THREE.Matrix4();
  /** Where the eye was when the standing ones were last checked. */
  const seen = new THREE.Vector3(Infinity, 0, 0);
  return {
    group: fleet.group,
    dispose: fleet.dispose,
    update: (sec, eye) => {
      moving.forEach((c, i) => {
        const run = (c.start + sec * c.v) % (path.length - 8);
        const p = path.sampleAt(4 + (c.dir > 0 ? run : path.length - 8 - run));
        // +Z of the model is its front; ahead on the path is its right turned a quarter to the left
        m.makeRotationY(Math.atan2(p.rz * c.dir, -p.rx * c.dir)).setPosition(p.x + p.rx * c.r, Y.nh66 + 0.01, p.z + p.rz * c.r);
        fleet.place(i, m);
      });
      if (eye.distanceToSquared(seen) < 20 ** 2) return;
      seen.copy(eye);
      still.forEach((v, i) => {
        const e = v.m.elements;
        fleet.show(moving.length + i, Math.hypot(e[12] - eye.x, e[14] - eye.z) < SEEN_M);
      });
    },
  };
}
