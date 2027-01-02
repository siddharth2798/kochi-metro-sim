// SPDX-License-Identifier: GPL-3.0-or-later
//
// Everything beside the Aluva -> Airport Phase 3 corridor: OpenStreetMap roads, buildings,
// canals/water, procedural Kerala infill houses, grass/palm trees, and highlighted landmarks.
// Loaded lazily the first time an Airport trip runs so other lines pay no upfront cost.
import * as THREE from 'three';
import type { AirportLine } from '../sim/airportLine';
import type { TrackSpline } from '../sim/spline';
import type { WeatherMode } from '../types';
import { buildAirportLandmarks, type AirportLandmarks } from './airportLandmarks';
import { planAirportLineSteps, type AirportCorridorData, type AirportPlan } from './airportPlan';
import { cutTrenches, groundOpenings } from './airportWorld';
import { buildFrontage, type Frontage } from './frontage';
import type { FrontageData } from './frontagePlan';
import { buildInfillBuildings, type InfillSystem } from './infillBuildings';
import { planInfillSteps } from './infillPlan';
import { SEE_THROUGH } from './solids';
import { buildFlatPolygons, buildProceduralBuildings, type GeomBucket, type SceneryKit } from './scenery';
import { buildVegetation, type VegetationSystem } from './vegetation';
import { hashCell } from './vegRandom';

export interface AirportScenery {
  group: THREE.Group;
  load: () => Promise<void>;
  update: (c: number, dt: number, elapsedSec: number, camera: THREE.Camera) => void;
  prewarm: (c: number, camera: THREE.Camera) => void;
  setWeather: (mode: WeatherMode) => void;
  dispose: () => void;
}

export interface AirportSceneryOptions {
  line: AirportLine;
  blue: TrackSpline;
  sampleLandCover?: (x: number, z: number) => number;
  /** Leaves the Periyar out of the ground and the lawns, which would hide it. */
  cutGround?: (material: THREE.Material) => void;
  kit: SceneryKit;
  dataUrl: string;
  frontageUrl: string;
}

const CHUNK_M = 500;
const PLASTER = [
  '#ffffff',
  '#fbf3dc',
  '#f3dfae',
  '#f6e6c9',
  '#e3eef0',
  '#cfe0e2',
  '#f1d3bd',
  '#e9c7b4',
  '#dde6cf',
  '#e2ddd2',
  '#f0c98f',
  '#c9d6c2',
];
const ROAD_Y = [0.08, 0.1, 0.12];

interface Chunk {
  group: THREE.Group;
  veg: THREE.Group | null;
}

interface World {
  plan: AirportPlan;
  data: AirportCorridorData;
  front: Frontage | null;
  infill: InfillSystem;
  vegetation: VegetationSystem;
  landmarks: AirportLandmarks;
}

export function buildAirportScenery(opts: AirportSceneryOptions): AirportScenery {
  const { kit } = opts;
  const group = new THREE.Group();
  group.name = 'airport-scenery';

  const painted = (m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    const own = m.clone();
    own.vertexColors = true;
    return own;
  };
  const wallMats = kit.walls.map(painted);
  const terraceMat = painted(kit.terrace);
  const lawnMat = new THREE.MeshStandardMaterial({ color: 0x3b7a3d, roughness: 0.96 });
  /** Opens the ground over the river, and over the cutting and the stairs that lead down to the tunnel. */
  const openings = groundOpenings(opts.line);
  const cutGround = (material: THREE.Material): void => {
    opts.cutGround?.(material);
    cutTrenches(material, openings);
  };
  cutGround(lawnMat);
  const apronMat = new THREE.MeshStandardMaterial({ color: 0x8e9396, roughness: 0.88 });
  const runwayStripeMat = new THREE.MeshStandardMaterial({ color: 0xf2f4f0, roughness: 0.7 });

  let world: World | null = null;
  let prepareWork: Generator<void, void> | null = null;
  let loading: Promise<void> | null = null;
  let weather: WeatherMode = 'day';
  const radius = 3;
  const chunks = new Map<number, Chunk>();
  let building: { index: number; work: Generator<void, void> } | null = null;

  function load(): Promise<void> {
    // The notes on the front row are an extra: without them the mapped and invented buildings stand alone
    const notes = (): Promise<FrontageData | null> =>
      fetch(opts.frontageUrl).then((r) => (r.ok ? (r.json() as Promise<FrontageData>) : null)).catch(() => null);
    loading ??= Promise.all([
      fetch(opts.dataUrl).then((r) => {
        if (!r.ok) throw new Error(`${opts.dataUrl}: ${r.status}`);
        return r.json() as Promise<AirportCorridorData>;
      }),
      notes(),
    ])
      .then(([data, frontage]) => {
        if (!world && !prepareWork) prepareWork = prepareSteps(data, frontage);
      })
      .catch((err) => {
        console.warn('Surroundings of the Airport line could not be loaded', err);
        loading = null;
      });
    return loading;
  }

  function* prepareSteps(data: AirportCorridorData, frontage: FrontageData | null): Generator<void, void> {
    const plan = yield* planAirportLineSteps({
      data,
      line: opts.line,
      blue: opts.blue,
      sampleLandCover: opts.sampleLandCover,
      frontage,
    });
    const plannedInfill = yield* planInfillSteps(plan.infill);
    yield;
    const infill = buildInfillBuildings(plan.infill, plannedInfill);
    yield;
    const front = frontage && plan.front ? buildFrontage(frontage, plan.front, { layers: kit.front }) : null;
    yield;
    const vegetation = buildVegetation({
      spline: plan.land,
      sampleLandCover: plan.plantCover,
      isBlocked: plan.isBlocked,
      cutGround,
      groundReach: 440,
      groundY: 0.02,
      lush: () => 1.35,
      seed: 17,
      textures: kit.foliage,
      fixed: plan.front?.trees,
      isNoted: plan.front?.isFront,
      notedGreen: plan.front?.greenAt,
    });
    yield;
    const landmarks = buildAirportLandmarks(plan, data.airfield);
    vegetation.group.userData[SEE_THROUGH] = true;
    group.add(infill.group, vegetation.group, landmarks.group);
    world = { plan, data, front, infill, vegetation, landmarks };
    setWeather(weather);
  }

  function layRoads(list: AirportCorridorData['roads'], pos: number[], idx: number[]): void {
    for (const [, width, cls, flat] of list) {
      const hw = width / 2;
      const n = flat.length >> 1;
      const up = ROAD_Y[cls] ?? 0.09;
      let prev = -1;
      for (let i = 0; i < n; i++) {
        const [x, z] = [flat[i * 2], flat[i * 2 + 1]];
        const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
        const [dx, dz] = [flat[b * 2] - flat[a * 2], flat[b * 2 + 1] - flat[a * 2 + 1]];
        const l = Math.hypot(dx, dz) || 1;
        let k = 1;
        if (i > 0 && i < n - 1) {
          const [ex, ez] = [x - flat[a * 2], z - flat[a * 2 + 1]];
          k = Math.min(1.6, (Math.hypot(ex, ez) || 1) / Math.max(0.3, (ex * dx + ez * dz) / l));
        }
        const [nx, nz] = [(-dz / l) * hw * k, (dx / l) * hw * k];
        const atIdx = pos.length / 3;
        pos.push(x - nx, up, z - nz, x, up, z, x + nx, up, z + nz);
        if (prev >= 0) for (const q of [0, 1]) idx.push(prev + q, atIdx + q + 1, prev + q + 1, prev + q, atIdx + q, atIdx + q + 1);
        prev = atIdx;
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
    cg.name = `airport-chunk-${index}`;
    const chunk: Chunk = { group: cg, veg: null };
    chunks.set(index, chunk);
    group.add(cg);
    const add = (o: THREE.Object3D | null): void => void (o && cg.add(o));
    const from = index * CHUNK_M;
    const to = Math.min(opts.line.endC + 250, from + CHUNK_M);
    const mine = <T extends readonly [number, ...unknown[]]>(list: readonly T[]): T[] => list.filter((q) => q[0] >= from && q[0] < to);

    // 1. Water & canals
    const waters = buildFlatPolygons(mine(w.data.waters) as Array<[number, number[]]>, 0.08);
    if (waters) add(new THREE.Mesh(waters, kit.water));

    const cpos: number[] = [];
    const cidx: number[] = [];
    const cuv: number[] = [];
    layRoads(
      mine(w.data.canals).map(([, width, flat]) => [0, width, 0, flat] as AirportCorridorData['roads'][number]),
      cpos,
      cidx
    );
    for (let i = 0; i < cpos.length; i += 3) {
      cpos[i + 1] = 0.06;
      cuv.push(cpos[i] * 0.025, cpos[i + 2] * 0.025);
    }
    add(mesh(cpos, cidx, kit.water, cuv));

    // Manicured lawns (golf course, parks, seminary gardens)
    const lawnPolys = mine(w.data.greens)
      .filter((g) => g[1] === 0)
      .map((g) => [g[0], g[2]] as [number, number[]]);
    const lawns = buildFlatPolygons(lawnPolys, 0.03);
    if (lawns) add(new THREE.Mesh(lawns, lawnMat));
    yield;

    // 2. OSM side & Airport approach roads
    for (const [major, mat] of [
      [true, kit.majorRoad],
      [false, kit.minorRoad],
    ] as const) {
      const pos: number[] = [];
      const idx: number[] = [];
      layRoads(mine(w.data.roads).filter((r) => r[2] > 0 === major), pos, idx);
      add(mesh(pos, idx, mat));
    }
    yield;

    // 2b. Real mapped CIAL aircraft apron, Runway 09/27 & taxiways inside the terminal chunk
    if (w.data.airfield && from <= 10700 && to > 10700) {
      const af = w.data.airfield;
      const apronGeo = buildFlatPolygons(af.aprons.map((a) => [10700, a] as [number, number[]]), 0.04);
      if (apronGeo) add(new THREE.Mesh(apronGeo, apronMat));
      const rpos: number[] = [];
      const ridx: number[] = [];
      layRoads(
        af.runways.map(([width, flat]) => [10700, width, 1, flat] as AirportCorridorData['roads'][number]),
        rpos,
        ridx
      );
      add(mesh(rpos, ridx, kit.majorRoad));
      // White centerline dashes along Runway 09/27
      if (af.runways.length) {
        const rw = af.runways.reduce((a, b) => (b[0] > a[0] ? b : a));
        const rpts = rw[1];
        if (rpts.length >= 4 && rw[0] >= 40) {
          const spos: number[] = [];
          const sidx: number[] = [];
          for (let i = 0; i + 3 < rpts.length; i += 2) {
            const [x0, z0, x1, z1] = [rpts[i], rpts[i + 1], rpts[i + 2], rpts[i + 3]];
            const len = Math.hypot(x1 - x0, z1 - z0);
            for (let d = 15; d + 30 < len; d += 60) {
              const t0 = d / len;
              const t1 = (d + 30) / len;
              layRoads(
                [[10700, 1.1, 2, [x0 + (x1 - x0) * t0, z0 + (z1 - z0) * t0, x0 + (x1 - x0) * t1, z0 + (z1 - z0) * t1]]],
                spos,
                sidx
              );
            }
          }
          add(mesh(spos, sidx, runwayStripeMat));
        }
      }
    }

    // 3. Mapped OSM buildings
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
      let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let k = 0; k < flat.length; k += 2) {
        [x0, x1, z0, z1] = [Math.min(x0, flat[k]), Math.max(x1, flat[k]), Math.min(z0, flat[k + 1]), Math.max(z1, flat[k + 1])];
      }
      const area = (x1 - x0) * (z1 - z0);
      const roofStyle = h <= 8 && area >= 30 && area <= 210 && look !== 3 && look !== 1 ? 1 : 0;
      buildProceduralBuildings([{ sApprox: c, h, cidx: look, roofStyle, flat }], walls, terrace, tiles, parapet, props);
      const u = hashCell(Math.round(x0), Math.round(z0), 11);
      const age = 0.8 + 0.2 * hashCell(Math.round(z1), Math.round(x1), 13);
      paint.set(look === 3 ? '#ffffff' : PLASTER[Math.floor(u * PLASTER.length)]).multiplyScalar(age);
      all.forEach((b, k) => {
        if (k === walls.length) paint.setScalar(0.42 + 0.34 * ((u * 7.3) % 1));
        for (let v = at0[k]; v < b.pos.length; v += 3) tints[k].push(paint.r, paint.g, paint.b);
      });
      if (i % 30 === 29) yield;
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

    // 4. The noted front row
    if (w.front) {
      yield;
      yield* w.front.build(from, to, cg, []);
    }

    // 5. Infill houses & shops
    w.infill.buildChunk(from, to);
    yield;
    // 6. Lush trees, bushes & grass tufts
    chunk.veg = w.vegetation.buildChunk(from, to);
    add(chunk.veg);
  }

  function stepPrepare(steps = 1): void {
    if (!prepareWork) return;
    for (let i = 0; i < steps; i++) {
      if (prepareWork.next().done) {
        prepareWork = null;
        return;
      }
    }
  }

  function wantedChunks(c: number): number[] {
    const cur = Math.floor(Math.max(0, c) / CHUNK_M);
    const maxChunk = Math.floor((opts.line.endC + 250) / CHUNK_M);
    const out: number[] = [];
    for (let d = 0; d <= radius; d++) {
      for (const idx of d === 0 ? [cur] : [cur + d, cur - d]) {
        if (idx >= 0 && idx <= maxChunk) out.push(idx);
      }
    }
    return out;
  }

  const shared = new Set<THREE.BufferGeometry>([
    kit.props.tank.geo,
    kit.props.penthouse.geo,
    kit.props.ac.geo,
  ]);
  const disposeProps = (g: THREE.Object3D): void => {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!shared.has(m.geometry)) m.geometry.dispose();
      if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
    });
  };

  function stepChunks(c: number): void {
    if (!world) return;
    const want = wantedChunks(c);
    const keep = new Set(want);
    for (const [idx, ch] of chunks) {
      if (!keep.has(idx) && building?.index !== idx) {
        if (ch.veg) world.vegetation.disposeChunk(ch.veg);
        world.infill.disposeChunk(idx * CHUNK_M);
        group.remove(ch.group);
        disposeProps(ch.group);
        chunks.delete(idx);
      }
    }
    if (!building) {
      const next = want.find((idx) => !chunks.has(idx));
      if (next !== undefined) building = { index: next, work: createChunk(world, next) };
    }
    if (building && building.work.next().done) building = null;
  }

  function prewarm(c: number, camera: THREE.Camera): void {
    stepPrepare(1000);
    if (!world) return;
    for (const idx of wantedChunks(c).slice(0, 4)) {
      if (!chunks.has(idx)) {
        const g = createChunk(world, idx);
        while (!g.next().done) {
          // build synchronously behind loading curtain / jump
        }
      }
    }
    world.landmarks.update(c);
    world.vegetation.update(camera, 0);
  }

  function update(c: number, _dt: number, elapsedSec: number, camera: THREE.Camera): void {
    stepPrepare(1);
    if (!world) return;
    stepChunks(c);
    world.landmarks.update(c);
    world.vegetation.update(camera, elapsedSec);
  }

  function setWeather(mode: WeatherMode): void {
    weather = mode;
    world?.landmarks.setWeather(mode);
    world?.front?.setWeather(mode);
    world?.vegetation.setWeather(mode);
  }

  function dispose(): void {
    for (const ch of chunks.values()) {
      if (ch.veg && world) world.vegetation.disposeChunk(ch.veg);
      disposeProps(ch.group);
    }
    chunks.clear();
    lawnMat.dispose();
    apronMat.dispose();
    runwayStripeMat.dispose();
    wallMats.forEach((m) => m.dispose());
    terraceMat.dispose();
    world?.infill.dispose();
    world?.front?.dispose();
    world?.vegetation.dispose();
    world?.landmarks.dispose();
    prepareWork = null;
    world = null;
  }

  return { group, load, update, prewarm, setWeather, dispose };
}
