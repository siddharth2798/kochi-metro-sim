// SPDX-License-Identifier: GPL-3.0-or-later
//
// Everything beside the Pink Line: roads, mapped buildings, invented houses and shops, greenery,
// traffic, the flyover at Palarivattom and the landmarks. pinkPlan.ts decides what stands where; this
// file draws it in stretches of 500 m round the train, as scenery.ts does for the Blue Line.
//
// The map data loads the first time it is needed, so a run on the Blue Line does not pay for it.
import * as THREE from 'three';
import { PINK_END_C, PINK_STOPS } from '../sim/pinkLine';
import type { TrackSpline } from '../sim/spline';
import { rainOf } from '../sim/weather';
import type { StationData, WeatherMode } from '../types';
import { buildFrontage, type Frontage } from './frontage';
import type { FrontageData } from './frontagePlan';
import { GeoBatch, disposeGroup, type PathLike } from './geoKit';
import { buildInfillBuildings, type InfillSystem } from './infillBuildings';
import { planInfillSteps } from './infillPlan';
import { SEE_THROUGH } from './solids';
import { addPinkFlyover } from './pinkFlyover';
import { PINK_CELL_M } from './pinkGround';
import { buildPinkLandmarks, type PinkLandmarks } from './pinkLandmarks';
import { planPinkLineSteps, type PinkCorridorData, type PinkPlan } from './pinkPlan';
import { PINK_FLYOVER_C, PINK_ROAD } from './pinkRoad';
import { buildPinkTraffic, type PinkTraffic } from './pinkTraffic';
import { buildFlatPolygons, buildProceduralBuildings, type GeomBucket, type SceneryKit } from './scenery';
import { SiteMaterials } from './siteKit';
import { buildStreetscape, type Streetscape } from './streetscape';
import { hashCell } from './vegRandom';
import { buildVegetation, type VegetationSystem } from './vegetation';
import { asphalt } from './asphalt';

export interface PinkScenery {
  group: THREE.Group;
  /** Fetches and plans the surroundings; call it as soon as a trip will need them. */
  load: () => Promise<void>;
  /** `c` is the chainage of the viewpoint, far below zero when the train is nowhere near. */
  update: (c: number, dt: number, elapsedSec: number, camera: THREE.Camera) => void;
  /** Builds the stretch round `c` at once, for use behind a loading screen or on a jump. */
  prewarm: (c: number, camera: THREE.Camera) => void;
  setChunkRadius: (r: number) => void;
  /** Builds no further than this, metres from the train: in smoke the rest is never seen. */
  setReach: (m: number) => void;
  setWeather: (mode: WeatherMode, wet?: number) => void;
  readonly plan: PinkPlan | null;
  dispose: () => void;
}

export interface PinkSceneryOptions {
  blue: TrackSpline;
  /** The pink stations, with `s` along the track to Infopark, and the chainage of such an `s`. */
  stations: StationData[];
  cAt: (s: number) => number;
  heightAt: (x: number, z: number) => number;
  sampleLandCover?: (x: number, z: number) => number;
  kit: SceneryKit;
  dataUrl: string;
  /** Notes on the first line of buildings; without them it comes from the map alone. */
  frontageUrl: string;
}

const CHUNK_M = 500;
const PLASTER = ['#ffffff', '#fbf3dc', '#f3dfae', '#f6e6c9', '#e3eef0', '#cfe0e2', '#f1d3bd', '#e9c7b4', '#dde6cf', '#efe9f2', '#e2ddd2', '#d8d2c4', '#f0c98f', '#c9d6c2'];
/** Heights above the ground sheet: lanes, through roads, the road under the line. */
const ROAD_Y = [0.1, 0.115, 0.13, 0.17];

interface Chunk {
  group: THREE.Group;
  veg: THREE.Group | null;
}

interface World {
  plan: PinkPlan;
  data: PinkCorridorData;
  front: Frontage | null;
  infill: InfillSystem;
  vegetation: VegetationSystem;
  street: Streetscape;
  traffic: PinkTraffic;
  landmarks: PinkLandmarks;
  flyover: THREE.Group;
  road: PathLike;
}

export function buildPinkScenery(opts: PinkSceneryOptions): PinkScenery {
  const { heightAt, kit } = opts;
  const group = new THREE.Group();
  group.name = 'pink-scenery';
  group.visible = false;
  const site = new SiteMaterials();
  Object.assign(site.mats, {
    concrete: site.std({ vertexColors: true, roughness: 0.92 }),
    paint: site.std({ vertexColors: true, roughness: 0.7, metalness: 0.05 }),
    asphalt: asphalt(site.std({ color: 0x34383c, roughness: 0.94 })),
    lamp: site.lit(site.std({ color: 0xfff3d6 }), 0, 1.2, 3, 0xffdf9f),
  });
  /** The Blue Line's house walls and roofs, painted house by house. */
  const painted = (m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    const own = m.clone();
    own.vertexColors = true;
    return own;
  };
  const wallMats = kit.walls.map(painted);
  const terraceMat = painted(kit.terrace);
  let world: World | null = null;
  let prepareWork: Generator<void, void> | null = null;
  let loading: Promise<void> | null = null;
  let weather: WeatherMode = 'day';
  let wetNow = 0;
  let radius = 3;
  let reachM = Infinity;
  const chunks = new Map<number, Chunk>();
  let building: { index: number; work: Generator<void, void> } | null = null;

  function load(): Promise<void> {
    const map = (): Promise<PinkCorridorData> =>
      fetch(opts.dataUrl).then((r) => {
        if (!r.ok) throw new Error(`${opts.dataUrl}: ${r.status}`);
        return r.json() as Promise<PinkCorridorData>;
      });
    const notes = (): Promise<FrontageData | null> =>
      fetch(opts.frontageUrl).then((r) => (r.ok ? (r.json() as Promise<FrontageData>) : null)).catch(() => null);
    loading ??= Promise.all([map(), notes()])
      .then(([data, frontage]) => {
        if (!world && !prepareWork) prepareWork = prepareSteps(data, frontage);
      })
      .catch((err) => {
        console.warn('Surroundings of the Pink Line could not be loaded; the ground stays plain', err);
        loading = null;
      });
    return loading;
  }

  function* prepareSteps(data: PinkCorridorData, frontage: FrontageData | null): Generator<void, void> {
    const plan = yield* planPinkLineSteps({ data, blue: opts.blue, heightAt, sampleLandCover: opts.sampleLandCover, frontage });
    const { land, flyover } = plan;
    // Its footprints go into the index, so it has to come before anything is planted
    const plannedInfill = yield* planInfillSteps(plan.infill);
    yield;
    const infill = buildInfillBuildings(plan.infill, plannedInfill);
    yield;
    const front = frontage && plan.front ? buildFrontage(frontage, plan.front, { heightAt, layers: kit.front }) : null;
    yield;
    const nearPier = (c: number): boolean => {
      const off = (((c - 606) % 25) + 25) % 25;
      return Math.min(off, 25 - off) < 2.3;
    };
    const vegetation = buildVegetation({
      spline: land,
      sampleLandCover: plan.plantCover,
      isBlocked: plan.isBlocked,
      relief: { heightAt, cellM: PINK_CELL_M },
      groundReach: 400,
      groundY: 0.03,
      lush: () => 1.3,
      seed: 5,
      textures: kit.foliage,
      fixed: plan.front?.trees,
      isNoted: plan.front?.isFront,
      notedGreen: plan.front?.greenAt,
      median: {
        centreOffset: 0,
        halfWidth: PINK_ROAD.medianHalf - 0.2,
        topY: 0.38,
        isClear: (c) => c > PINK_ROAD.from && c < PINK_ROAD.to - 60 && !nearPier(c) && !PINK_STOPS.some((st) => Math.abs(st.c - c) < 60),
      },
    });
    yield;
    const street = buildStreetscape(land, opts.stations.map((st) => ({ ...st, s: opts.cAt(st.s) })), {
      roadHalf: PINK_ROAD.half,
      heightAt,
      named: plan.sites.map((b) => ({ x: b.x, z: b.z, r: 1 })),
      plain: true,
      noAds: !!front,
    });
    const road: PathLike = {
      sampleAt: (c) => {
        const p = land.sampleAt(c);
        return { x: p.x, y: heightAt(p.x, p.z) + ROAD_Y[3], z: p.z, rx: p.rx, rz: p.rz };
      },
    };
    const traffic = buildPinkTraffic(road, PINK_ROAD.from + 30, PINK_ROAD.to - 20, { length: flyover.length, sampleAt: flyover.sampleAt }, PINK_FLYOVER_C);
    yield;
    const landmarks = buildPinkLandmarks(plan, heightAt);
    yield;
    const fb = new GeoBatch();
    addPinkFlyover(fb, flyover, heightAt);
    const deck = fb.build(site.mats, ['lamp']);
    deck.name = 'palarivattom-flyover';
    for (const g of [vegetation.group, traffic.group]) g.userData[SEE_THROUGH] = true;
    group.add(infill.group, vegetation.group, traffic.group, landmarks.group, deck);
    world = { plan, data, front, infill, vegetation, street, traffic, landmarks, flyover: deck, road };
    setWeather(weather, wetNow);
  }

  // --- One stretch ------------------------------------------------------------------------------------

  /** A road laid on the ground: straight pieces with round joints. */
  function layRoads(list: PinkCorridorData['roads'], pos: number[], idx: number[]): void {
    for (const [, width, cls, flat] of list) {
      const hw = width / 2;
      const n = flat.length >> 1;
      const up = ROAD_Y[cls];
      let prev = -1;
      for (let i = 0; i < n; i++) {
        const [x, z] = [flat[i * 2], flat[i * 2 + 1]];
        const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
        const [dx, dz] = [flat[b * 2] - flat[a * 2], flat[b * 2 + 1] - flat[a * 2 + 1]];
        const l = Math.hypot(dx, dz) || 1;
        // Wider at a bend, so that the edges stay parallel
        let k = 1;
        if (i > 0 && i < n - 1) {
          const [ex, ez] = [x - flat[a * 2], z - flat[a * 2 + 1]];
          k = Math.min(1.6, (Math.hypot(ex, ez) || 1) / Math.max(0.3, (ex * dx + ez * dz) / l));
        }
        const [nx, nz] = [(-dz / l) * hw * k, (dx / l) * hw * k];
        const at = pos.length / 3;
        pos.push(x - nx, heightAt(x - nx, z - nz) + up, z - nz, x, heightAt(x, z) + up, z, x + nx, heightAt(x + nx, z + nz) + up, z + nz);
        if (prev >= 0) for (const q of [0, 1]) idx.push(prev + q, at + q + 1, prev + q + 1, prev + q, at + q, at + q + 1);
        prev = at;
      }
    }
  }

  const mesh = (pos: number[], idx: number[], mat: THREE.Material, uv?: number[], tint?: number[]): THREE.Mesh | null => {
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (tint) g.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  };

  function* createChunk(w: World, index: number): Generator<void, void> {
    const cg = new THREE.Group();
    cg.name = `pink-chunk-${index}`;
    const chunk: Chunk = { group: cg, veg: null };
    chunks.set(index, chunk);
    group.add(cg);
    const add = (o: THREE.Object3D | null): void => void (o && cg.add(o));
    const from = index * CHUNK_M;
    const to = Math.min(PINK_END_C, from + CHUNK_M);
    const mine = <T extends readonly [number, ...unknown[]]>(list: readonly T[]): T[] => list.filter((q) => q[0] >= from && (q[0] < to || to === PINK_END_C));

    // 1. The road under the line
    const [r0, r1] = [Math.max(from, PINK_ROAD.from), Math.min(to, PINK_ROAD.to)];
    if (r1 > r0) {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      const cols = [-PINK_ROAD.half, -PINK_ROAD.half / 2, 0, PINK_ROAD.half / 2, PINK_ROAD.half];
      const steps: number[] = [];
      for (let c = r0; c < r1; c += 6) steps.push(c);
      steps.push(r1);
      steps.forEach((c, i) => {
        const p = w.road.sampleAt(c);
        for (const o of cols) {
          pos.push(p.x + p.rx * o, p.y, p.z + p.rz * o);
          uv.push(o / 25 + 0.5, c * 0.065);
        }
        if (i) for (let k = 0; k < 4; k++) {
          const a = i * 5 + k;
          idx.push(a - 5, a + 1, a, a - 5, a - 4, a + 1);
        }
      });
      add(mesh(pos, idx, kit.mainRoad, uv));
    }
    yield;

    // 2. Water and side roads
    const waters = buildFlatPolygons(mine(w.data.waters) as Array<[number, number[]]>, 0.12);
    if (waters) {
      const p = waters.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)) + 0.12);
      add(new THREE.Mesh(waters, kit.water));
    }
    const cpos: number[] = [];
    const cidx: number[] = [];
    const cuv: number[] = [];
    for (const [, width, flat] of mine(w.data.canals)) {
      const fine: number[] = [];
      for (let i = 0; i + 3 < flat.length; i += 2) {
        const n = Math.max(1, Math.ceil(Math.hypot(flat[i + 2] - flat[i], flat[i + 3] - flat[i + 1]) / 10));
        for (let k = 0; k < n; k++) fine.push(flat[i] + ((flat[i + 2] - flat[i]) * k) / n, flat[i + 1] + ((flat[i + 3] - flat[i + 1]) * k) / n);
      }
      fine.push(flat[flat.length - 2], flat[flat.length - 1]);
      const near: number[] = [];
      for (let i = 0; i < fine.length; i += 2) if (heightAtHand(w, fine[i], fine[i + 1])) near.push(fine[i], fine[i + 1]);
      layRoads([[0, width, 0, near]], cpos, cidx);
    }
    for (let i = 0; i < cpos.length; i += 3) {
      cpos[i + 1] -= 0.035;
      cuv.push(cpos[i] * 0.025, cpos[i + 2] * 0.025);
    }
    add(mesh(cpos, cidx, kit.water, cuv));
    yield;
    for (const [major, mat] of [[true, kit.majorRoad], [false, kit.minorRoad]] as const) {
      const pos: number[] = [];
      const idx: number[] = [];
      layRoads(mine(w.data.roads).filter((r) => r[2] > 0 === major), pos, idx);
      add(mesh(pos, idx, mat));
    }
    yield;

    // 3. Mapped buildings
    const list = mine(w.plan.buildings);
    const bucket = (): GeomBucket => ({ pos: [], uv: [], idx: [] });
    const walls = kit.walls.map(bucket);
    const [terrace, tiles, parapet] = [bucket(), bucket(), bucket()];
    const all = [...walls, terrace, tiles, parapet];
    const tints = all.map((): number[] => []);
    const paint = new THREE.Color();
    const props: Array<{ x: number; y: number; z: number; span: number; kind: 'tank' | 'penthouse' | 'ac' }> = [];
    for (const [i, [c, h, look, flat]] of list.entries()) {
      const at0 = all.map((b) => b.pos.length);
      const p0 = props.length;
      let [low, sum] = [Infinity, 0];
      let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let k = 0; k < flat.length; k += 2) {
        const y = heightAt(flat[k], flat[k + 1]);
        low = Math.min(low, y);
        sum += y;
        [x0, x1, z0, z1] = [Math.min(x0, flat[k]), Math.max(x1, flat[k]), Math.min(z0, flat[k + 1]), Math.max(z1, flat[k + 1])];
      }
      const floor = (sum * 2) / flat.length;
      const area = (x1 - x0) * (z1 - z0);
      const roofStyle = h <= 8 && area >= 30 && area <= 210 && look !== 3 && look !== 1 ? 1 : 0;
      buildProceduralBuildings([{ sApprox: c, h, cidx: look, roofStyle, flat }], walls, terrace, tiles, parapet, props);
      // The kit builds from 0 up: lift the house to its floor and let the walls run down to the slope
      all.forEach((b, k) => {
        for (let v = at0[k] + 1; v < b.pos.length; v += 3) b.pos[v] = b.pos[v] === 0 ? low - 0.3 : b.pos[v] + floor;
      });
      for (let k = p0; k < props.length; k++) props[k].y += floor;
      const u = hashCell(Math.round(x0), Math.round(z0), 9);
      const age = 0.8 + 0.2 * hashCell(Math.round(z1), Math.round(x1), 10);
      // Glass offices keep their glass; plaster comes in the colours of the town
      paint.set(look === 3 ? '#ffffff' : PLASTER[Math.floor(u * PLASTER.length)]).multiplyScalar(age);
      all.forEach((b, k) => {
        if (k === walls.length) paint.setScalar(0.42 + 0.34 * ((u * 7.3) % 1));
        for (let v = at0[k]; v < b.pos.length; v += 3) tints[k].push(paint.r, paint.g, paint.b);
      });
      if (i % 25 === 24) yield;
    }
    walls.forEach((b, i) => add(mesh(b.pos, b.idx, wallMats[i], b.uv, tints[i])));
    add(mesh(terrace.pos, terrace.idx, terraceMat, terrace.uv, tints[walls.length]));
    add(mesh(tiles.pos, tiles.idx, kit.tiles, tiles.uv));
    add(mesh(parapet.pos, parapet.idx, kit.parapet, parapet.uv));
    yield;
    const m4 = new THREE.Matrix4();
    for (const kind of ['tank', 'penthouse', 'ac'] as const) {
      const some = props.filter((p) => p.kind === kind);
      if (!some.length) continue;
      const inst = new THREE.InstancedMesh(kit.props[kind].geo, kit.props[kind].mat, some.length);
      some.forEach((p, i) => inst.setMatrixAt(i, m4.makeRotationY(kind === 'tank' ? 0 : (i * 0.7) % Math.PI).setPosition(p.x, p.y, p.z)));
      add(inst);
    }

    // 4. Kerbs, footpaths, wires, hoardings and shop fronts
    if (r1 > r0) {
      yield;
      const taken = (x: number, z: number, r: number): boolean => sideRoads(w, x, z, r);
      add(w.street.dress(r0, r1, list.map(([c, h, , flat]) => ({ sApprox: c, h, flat })), taken));
      const spots: number[] = [];
      for (let c = Math.ceil(r0 / 27) * 27, k = 0; c < r1; c += 27, k++) {
        if (PINK_STOPS.some((st) => Math.abs(st.c - c) < 64)) continue;
        const side = k % 2 ? 1 : -1;
        const p = w.road.sampleAt(c);
        const o = side * (PINK_ROAD.half + 0.55);
        if (!taken(p.x + p.rx * o, p.z + p.rz * o, 0.3)) spots.push(p.x + p.rx * o, p.y - 0.1, p.z + p.rz * o, -p.rx * side, -p.rz * side);
      }
      const n = spots.length / 5;
      if (n) {
        const poles = new THREE.InstancedMesh(poleGeo, kit.lampPole, n);
        const bulbs = new THREE.InstancedMesh(bulbGeo, kit.lampBulb, n);
        for (let i = 0; i < n; i++) {
          const [x, y, z, ix, iz] = spots.slice(i * 5, i * 5 + 5);
          m4.makeBasis(new THREE.Vector3(ix, 0, iz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-iz, 0, ix)).setPosition(x, y, z);
          poles.setMatrixAt(i, m4);
          bulbs.setMatrixAt(i, m4);
        }
        cg.add(poles, bulbs);
      }
    }

    // 5. The noted front row
    if (w.front) {
      yield;
      yield* w.front.build(from, to, cg, []);
    }

    // 6. Invented houses and shops, then grass, bushes and trees
    w.infill.buildChunk(from, to);
    chunk.veg = w.vegetation.buildChunk(from, to);
    cg.add(chunk.veg);
  }

  const poleGeo = new THREE.CylinderGeometry(0.07, 0.1, 7.4, 6);
  poleGeo.translate(0, 3.7, 0);
  const bulbGeo = new THREE.BoxGeometry(1.5, 0.1, 0.26);
  bulbGeo.translate(0.7, 7.38, 0);

  /** Canals run on far beyond the ground that is drawn for the line. */
  const heightAtHand = (w: World, x: number, z: number): boolean => {
    for (let c = 0; c <= PINK_END_C; c += 40) {
      const p = w.plan.land.sampleAt(c);
      if (Math.hypot(p.x - x, p.z - z) < 400) return true;
    }
    return false;
  };
  /** Side roads that meet the main one, and the walls of buildings: no kerb or pole goes there. */
  const sideRoads = (w: World, x: number, z: number, r: number): boolean => {
    for (const [, width, , f] of w.data.roads) {
      if (Math.abs(f[0] - x) > 320 || Math.abs(f[1] - z) > 320) continue;
      for (let i = 0; i + 3 < f.length; i += 2) {
        const [dx, dz] = [f[i + 2] - f[i], f[i + 3] - f[i + 1]];
        const t = Math.max(0, Math.min(1, ((x - f[i]) * dx + (z - f[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - f[i] - dx * t, z - f[i + 1] - dz * t) < width / 2 + r) return true;
      }
    }
    return false;
  };

  function dropChunk(index: number): void {
    const k = chunks.get(index);
    if (!k || !world) return;
    chunks.delete(index);
    if (k.veg) world.vegetation.disposeChunk(k.veg);
    world.infill.disposeChunk(index * CHUNK_M);
    disposeProps(k.group);
    k.group.removeFromParent();
    if (building?.index === index) building = null;
  }

  /** Shared models stay; everything built for the stretch goes. */
  const shared = new Set<THREE.BufferGeometry>([poleGeo, bulbGeo, kit.props.tank.geo, kit.props.penthouse.geo, kit.props.ac.geo]);
  const disposeProps = (g: THREE.Object3D): void =>
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!shared.has(m.geometry)) m.geometry.dispose();
      if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
    });

  function update(c: number, dt: number, elapsedSec: number, camera: THREE.Camera, atOnce = false): void {
    // From a Blue Line train the first houses show some way before the junction
    const wanted = c > -1300;
    if (!wanted) {
      group.visible = false;
      if (chunks.size) for (const i of [...chunks.keys()]) dropChunk(i);
      return;
    }
    if (!world && !prepareWork) {
      group.visible = false;
      void load();
      return;
    }
    const end = performance.now() + (atOnce ? Infinity : 3);
    if (!world && prepareWork) {
      do {
        if (prepareWork.next().done) {
          prepareWork = null;
          break;
        }
      } while (performance.now() < end);
      if (!world || !atOnce) {
        group.visible = Boolean(world);
        return;
      }
    }
    group.visible = true;
    const w = world!;
    const cur = Math.floor(Math.max(0, c) / CHUNK_M);
    const r = Math.min(radius, Math.max(1, Math.ceil(reachM / CHUNK_M)));
    const [lo, hi] = [Math.max(1, cur - r), Math.min(Math.floor((PINK_END_C - 1) / CHUNK_M), cur + r)];
    for (const i of [...chunks.keys()]) if (i < lo || i > hi) dropChunk(i);
    const bare = !chunks.has(Math.max(1, cur));
    const chunkEnd = atOnce ? Infinity : c > 0 && (bare || building?.index === cur) ? performance.now() + 8 : end;
    do {
      if (!building) {
        let next: number | null = null;
        for (let k = 0; k <= r && next === null; k++) {
          for (const i of [cur + k, cur - k]) if (next === null && i >= lo && i <= hi && !chunks.has(i)) next = i;
        }
        if (next === null) break;
        building = { index: next, work: createChunk(w, next) };
      }
      if (building.work.next().done) building = null;
    } while (performance.now() < chunkEnd);
    if (atOnce) {
      w.infill.flush();
      w.vegetation.flush(camera);
    }
    w.infill.update(camera);
    w.vegetation.update(camera, elapsedSec);
    w.landmarks.update(c);
    w.flyover.visible = Math.abs(c - PINK_FLYOVER_C) < 1700;
    w.traffic.update(c, dt);
  }

  function setWeather(mode: WeatherMode, wet = rainOf(mode)): void {
    weather = mode;
    wetNow = wet;
    site.setWeather(mode, wet);
    wallMats.forEach((m, i) => {
      m.emissive.copy(kit.walls[i].emissive);
      m.emissiveIntensity = kit.walls[i].emissiveIntensity;
    });
    if (!world) return;
    world.infill.setWeather(mode, wet);
    world.front?.setWeather(mode, 1, wet);
    world.vegetation.setWeather(mode, wet);
    world.street.setWeather(mode, wet);
    world.landmarks.setWeather(mode, wet);
  }

  function dispose(): void {
    prepareWork = null;
    for (const i of [...chunks.keys()]) dropChunk(i);
    if (world) {
      world.infill.dispose();
      world.front?.dispose();
      world.vegetation.dispose();
      world.street.dispose();
      world.traffic.dispose();
      world.landmarks.dispose();
      disposeGroup(world.flyover);
    }
    site.dispose();
    [...wallMats, terraceMat].forEach((m) => m.dispose());
    poleGeo.dispose();
    bulbGeo.dispose();
    group.removeFromParent();
  }

  return {
    group,
    load,
    update: (c, dt, t, camera) => update(c, dt, t, camera),
    prewarm: (c, camera) => update(c, 0, 0, camera, true),
    setReach: (m) => void (reachM = m),
    setChunkRadius: (r) => void (radius = Math.max(2, Math.min(4, Math.round(r)))),
    setWeather,
    get plan() {
      return world?.plan ?? null;
    },
    dispose,
  };
}
