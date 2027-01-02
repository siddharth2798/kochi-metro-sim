// SPDX-License-Identifier: GPL-3.0-or-later
import { STALL } from './teaStall';
import { blueTrees } from './blueSites';
import { noseStopS } from '../sim/berth';
import * as THREE from 'three';
import type { StationData, TrainsetInfo, WeatherMode } from '../types';
import { TRAIN_CONSTANTS } from '../sim/physics';
import type { TrackSpline } from '../sim/spline';
import { mixHex } from './geoKit';
import type { LoadedGeoLayers } from './geoLayers';
import {
  makeAsphaltPbrSet,
  makeBuildingFacadePbrSet,
  makeTerraceRoofPbrSet,
  makeTileRoofPbrSet,
  makeWaterNormalMap,
} from './pbrTextures';
import {
  createProceduralVehicle,
  disposeSharedVehicleAssets,
  setTrafficHeadlightIntensity,
} from './vehicles';
import type { MetroTrain, MetroTrainKit } from './metroTrain';
import { platformZone } from './corridor';
import type { RailwayData } from './railway';
import { clearOfPier } from './trackShapes';
import { GroundIndex, distanceToPolygon } from './buildingIndex';
import type { Streetscape } from './streetscape';
import { buildCorridorFootprints } from './footprints';
import { buildFrontage } from './frontage';
import { hoardingBoard, planFrontageSteps, type FrontageData, type FrontagePlan } from './frontagePlan';
import { deckHeight, type NorthRoad } from './northRoad';
import { buildHighway, onOwnCourse } from './nh544';
import { drawHighway } from './nh544Road';
import { junctionTrees } from './edappallyJunction';
import { buildJunction } from './edappallyRoads';
import { FOUR_LANE_HALF_M, HIGHWAY_APART, INNER_LANE_M, LANE_M, MEDIAN_HALF_M, ROAD_BRIDGES, ROAD_CENTRE_M, hasRoad, kerbAt, roadHalfAt, roadRiseAt } from './roadPlan';
import { roadsBesideBridges } from './roadBridges';
import { DETOUR, NO_MEDIAN, buildSouthRoad } from './southRoad';
import { asphalt, setAsphaltWeather } from './asphalt';
import { createRoadSurface } from './roadSurface';
import { createTrafficFlow } from './traffic';
import type { PeriyarSystem } from './periyar';
import { buildInfillBuildings } from './infillBuildings';
import { SEE_THROUGH } from './solids';
import { planInfillSteps, type InfillBuilding, type InfillSource } from './infillPlan';
import { buildVegetation, type FoliageTextures } from './vegetation';
import { byWeather, isNight, mix, rainOf } from '../sim/weather';

export interface OsmCorridorData {
  meta: {
    source: string;
    counts: { buildings: number; roads: number; waters: number; parks: number };
  };
  // [sApprox, heightM, colorIdx, [x0, z0, x1, z1, ...]]
  buildings: Array<[number, number, number, number[]]>;
  // [sApprox, widthM, isMajor, [x0, z0, x1, z1, ...]]
  roads: Array<[number, number, number, number[]]>;
  // [sApprox, [x0, z0, x1, z1, ...]]
  waters: Array<[number, number[]]>;
  // [sApprox, [x0, z0, x1, z1, ...]]
  parks: Array<[number, number[]]>;
}

export interface ScenerySystem {
  group: THREE.Group;
  update: (trainS: number, dt: number, elapsedSec: number, oppSouthbound?: boolean) => void;
  /** Takes everything away that stands along the line; `update` builds it again. */
  clear: () => void;
  setWeather: (mode: WeatherMode, wet?: number) => void;
  setChunkRadius: (r: number) => void;
  /** Keeps the other trains off a stretch of the line, or lets them back on. */
  setKeepOut: (zone: { from: number; to: number } | null) => void;
  /** Whether the other trains are there at all. */
  setOtherTrains: (on: boolean) => void;
  setWindowLight: (k: number) => void;
  dispose: () => void;
  aiTrains: AiTrain[];
  /** Materials that another line's surroundings share; `setWeather` here looks after them. */
  kit: SceneryKit;
  /** Every house beside a stretch of the line, for things that go on them. */
  houses: { mapped: (from: number, to: number) => UnifiedBuilding[]; infill: readonly InfillBuilding[] };
}

export interface SceneryKit {
  mainRoad: THREE.MeshStandardMaterial;
  majorRoad: THREE.MeshStandardMaterial;
  minorRoad: THREE.MeshStandardMaterial;
  walls: THREE.MeshStandardMaterial[];
  terrace: THREE.MeshStandardMaterial;
  tiles: THREE.MeshStandardMaterial;
  parapet: THREE.MeshStandardMaterial;
  water: THREE.MeshPhysicalMaterial;
  lampPole: THREE.MeshStandardMaterial;
  lampBulb: THREE.MeshStandardMaterial;
  props: Record<'tank' | 'penthouse' | 'ac', { geo: THREE.BufferGeometry; mat: THREE.Material }>;
  foliage: FoliageTextures;
  /** Painted walls, roofs and boards of the front row, once it is drawn. */
  front?: THREE.DataArrayTexture;
}

const CHUNK_SIZE_M = 500;

interface ChunkHandle {
  index: number;
  group: THREE.Group;
  disposables: THREE.BufferGeometry[];
  /** Set once the chunk's plants are queued. */
  vegChunk: THREE.Group | null;
}

export interface AiTrain {
  train: MetroTrain;
  /** Chainage of the leading end. */
  s: number;
  speedMs: number;
  doors: number;
  /** Seconds left at the platform, or 0 while running. */
  dwell: number;
  /** Station last served, so the train does not stop at it twice. */
  served: number;
}

/** River names in the style of the real fleet, for the trains on the other track. */
const AI_SETS: TrainsetInfo[] = [
  ['KM04', 'Narmada', 'നർമ്മദ'], ['KM07', 'Pampa', 'പമ്പ'], ['KM11', 'Kabani', 'കബനി'],
  ['KM15', 'Kaveri', 'കാവേരി'], ['KM18', 'Yamuna', 'യമുന'], ['KM21', 'Ganga', 'ഗംഗ'],
].map(([id, name, nameMl]) => ({ id, name, nameMl, accent: '#14a5a6' }));

export interface UnifiedBuilding {
  sApprox: number;
  h: number;
  cidx: number;
  roofStyle: number; // 0 = flat concrete parapet terrace, 1 = Kerala Mangalore-tile pitched roof
  flat: number[];
  /** Drawn by frontage.ts instead. */
  front?: boolean;
}

export interface GeomBucket {
  pos: number[];
  uv: number[];
  idx: number[];
}

/** Builds procedural extruded walls + parapet lip / pitched Mangalore roof + rooftop prop anchors! */
export function buildProceduralBuildings(
  items: UnifiedBuilding[],
  wallBuckets: GeomBucket[],
  terraceRoofBucket: GeomBucket,
  tileRoofBucket: GeomBucket,
  parapetBucket: GeomBucket,
  rooftopProps: Array<{ x: number; y: number; z: number; span: number; kind: 'tank' | 'penthouse' | 'ac' }>
): void {
  for (const bldg of items) {
    const { h, cidx, roofStyle, flat } = bldg;
    const n = flat.length >> 1;
    if (n < 3) continue;
    const wb = wallBuckets[cidx % wallBuckets.length];

    let area = 0;
    let cx = 0;
    let cz = 0;
    let minX = 1e9;
    let maxX = -1e9;
    let minZ = 1e9;
    let maxZ = -1e9;
    for (let i = 0; i < n; i++) {
      const x0 = flat[i * 2];
      const z0 = flat[i * 2 + 1];
      cx += x0;
      cz += z0;
      if (x0 < minX) minX = x0;
      if (x0 > maxX) maxX = x0;
      if (z0 < minZ) minZ = z0;
      if (z0 > maxZ) maxZ = z0;
      const j = (i + 1) % n;
      const x1 = flat[j * 2];
      const z1 = flat[j * 2 + 1];
      area += x0 * z1 - x1 * z0;
    }
    cx /= n;
    cz /= n;
    const span = Math.min(maxX - minX, maxZ - minZ);

    // 1. Extrude PBR meter-scaled facade walls
    let uAccum = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = flat[i * 2];
      const z0 = flat[i * 2 + 1];
      const x1 = flat[j * 2];
      const z1 = flat[j * 2 + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 0.3) continue;

      const base = wb.pos.length / 3;
      wb.pos.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, h, z0);
      const u0 = uAccum * 0.068;
      const u1 = (uAccum + segLen) * 0.068;
      const v1 = h * 0.095;
      wb.uv.push(u0, 0, u1, 0, u1, v1, u0, v1);
      if (area >= 0) {
        wb.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      } else {
        wb.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }

      // Low concrete parapet coping wall around flat terraces (starts cleanly at roof level h with zero wall overlap)
      if (roofStyle === 0 && h >= 5.5) {
        const pb = parapetBucket.pos.length / 3;
        const pH = h + 0.72;
        parapetBucket.pos.push(x0, h, z0, x1, h, z1, x1, pH, z1, x0, pH, z0);
        parapetBucket.uv.push(u0, 0, u1, 0, u1, 0.2, u0, 0.2);
        if (area >= 0) {
          parapetBucket.idx.push(pb, pb + 2, pb + 1, pb, pb + 3, pb + 2);
        } else {
          parapetBucket.idx.push(pb, pb + 1, pb + 2, pb, pb + 2, pb + 3);
        }
      }

      uAccum += segLen;
    }

    // 2. Roof geometry: Pitched Kerala Mangalore clay-tile pyramid/hip OR Flat terrace roof!
    if (roofStyle === 1 && span >= 4.0 && span <= 20.0) {
      const ridgeH = h + Math.min(3.4, Math.max(1.4, span * 0.24));
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x0 = flat[i * 2];
        const z0 = flat[i * 2 + 1];
        const x1 = flat[j * 2];
        const z1 = flat[j * 2 + 1];
        // Slight traditional Kerala roof eave overhang outward from centroid
        const ox0 = cx + (x0 - cx) * 1.07;
        const oz0 = cz + (z0 - cz) * 1.07;
        const ox1 = cx + (x1 - cx) * 1.07;
        const oz1 = cz + (z1 - cz) * 1.07;
        const base = tileRoofBucket.pos.length / 3;
        tileRoofBucket.pos.push(ox0, h - 0.08, oz0, ox1, h - 0.08, oz1, cx, ridgeH, cz);
        tileRoofBucket.uv.push(0, 0, Math.hypot(x1 - x0, z1 - z0) * 0.16, 0, 0.5, 1.15);
        tileRoofBucket.idx.push(base, base + 2, base + 1);
      }
    } else {
      const contour: THREE.Vector2[] = [];
      for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(flat[i * 2], flat[i * 2 + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const rBase = terraceRoofBucket.pos.length / 3;
      for (let i = 0; i < n; i++) {
        terraceRoofBucket.pos.push(flat[i * 2], h, flat[i * 2 + 1]);
        terraceRoofBucket.uv.push(flat[i * 2] * 0.08, flat[i * 2 + 1] * 0.08);
      }
      for (const [a, b, c] of tris) {
        terraceRoofBucket.idx.push(rBase + a, rBase + c, rBase + b);
      }

      // Queue realistic Kerala rooftop details (Sintex water tank, stair penthouse, AC chillers)
      if (span >= 7.5 && Math.abs(area * 0.5) >= 65) {
        const roll = Math.abs(Math.floor(cx * 3 + cz * 7)) % 5;
        if (roll === 0 || roll === 2) {
          rooftopProps.push({ x: cx + (maxX - cx) * 0.22, y: h, z: cz, span, kind: 'tank' });
        }
        if (roll === 1 || (h > 13 && span >= 10)) {
          rooftopProps.push({ x: cx - (cx - minX) * 0.18, y: h, z: cz, span, kind: 'penthouse' });
        }
        if (h > 11 && roll === 3) {
          rooftopProps.push({ x: cx, y: h, z: cz + (maxZ - cz) * 0.2, span, kind: 'ac' });
        }
      }
    }
  }
}

export function buildFlatPolygons(items: Array<[number, number[]]>, y: number): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const [, flat] of items) {
    const n = flat.length >> 1;
    if (n < 3) continue;
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(flat[i * 2], flat[i * 2 + 1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      pos.push(flat[i * 2], y, flat[i * 2 + 1]);
      uv.push(flat[i * 2] * 0.025, flat[i * 2 + 1] * 0.025);
    }
    for (const [a, b, c] of tris) idx.push(base + a, base + c, base + b);
  }
  if (idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildOsmRoads(items: Array<[number, number, number, number[]]>, y: number): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const [, width, , flat] of items) {
    const n = flat.length >> 1;
    if (n < 2) continue;
    const hw = width * 0.5;
    for (let i = 0; i < n - 1; i++) {
      const x0 = flat[i * 2];
      const z0 = flat[i * 2 + 1];
      const x1 = flat[(i + 1) * 2];
      const z1 = flat[(i + 1) * 2 + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) continue;
      const nx = (-dz / len) * hw;
      const nz = (dx / len) * hw;
      const b = pos.length / 3;
      pos.push(x0 - nx, y, z0 - nz, x0 + nx, y, z0 + nz, x1 + nx, y, z1 + nz, x1 - nx, y, z1 - nz);
      idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }
    // Round the bends and ends, which straight pieces alone would leave notched
    for (let i = 0; i < n; i++) {
      if (i > 0 && i < n - 1) {
        const [ax, az] = [flat[i * 2] - flat[i * 2 - 2], flat[i * 2 + 1] - flat[i * 2 - 1]];
        const [bx, bz] = [flat[i * 2 + 2] - flat[i * 2], flat[i * 2 + 3] - flat[i * 2 + 1]];
        const [la, lb] = [Math.hypot(ax, az) || 1, Math.hypot(bx, bz) || 1];
        if (ax * bx + az * bz > 0.995 * la * lb) {
          // A slight bend only leaves a thin wedge open on its outside: one triangle closes it
          const turn = ax * bz - az * bx;
          if (Math.abs(turn) < 1e-4 * la * lb) continue;
          const out = turn > 0 ? -hw : hw;
          const [x, z] = [flat[i * 2], flat[i * 2 + 1]];
          const b = pos.length / 3;
          pos.push(x, y, z, x - (az / la) * out, y, z + (ax / la) * out, x - (bz / lb) * out, y, z + (bx / lb) * out);
          idx.push(b, turn > 0 ? b + 1 : b + 2, turn > 0 ? b + 2 : b + 1);
          continue;
        }
      }
      const b = pos.length / 3;
      // Place bend/end caps slightly below the straight quads so overlapping join triangles are never coplanar
      const capY = y - 0.002;
      for (let k = 0; k < 10; k++) {
        const t = (k / 10) * Math.PI * 2;
        pos.push(flat[i * 2] + Math.cos(t) * hw, capY, flat[i * 2 + 1] + Math.sin(t) * hw);
        if (k > 1) idx.push(b, b + k, b + k - 1);
      }
    }
  }
  if (idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Chunked 500m scenery streaming fusing:
 * - REAL OpenStreetMap buildings, roads, waterways & parks
 * - REAL Microsoft Global ML Building Footprints (deduplicated)
 * - REAL ESA WorldCover 10m mask guiding palms & tropical broadleaf trees
 * - Full paired PBR materials (normal + roughness + sparse night emissive maps)
 * - Procedural parapet curbs, Mangalore terracotta roofs & rooftop water tanks/penthouses
 * - Multi-part sculpted Kerala road traffic (hatchbacks, sedans, SUVs, autos, KSRTC buses)
 * - Animated Periyar River normal ripples & 3 oncoming AI Alstom Metropolis trains!
 */
export function* buildScenerySteps(
  spline: TrackSpline,
  osmData: OsmCorridorData | null,
  geoLayers: LoadedGeoLayers | null = null,
  exclusionZones: Array<{ x: number; z: number; r: number }>,
  stations: StationData[],
  trainKit: MetroTrainKit,
  nearRailway: (x: number, z: number, margin: number) => boolean = () => false,
  street: Streetscape | null = null,
  railwayData: RailwayData | null = null,
  north: { road: NorthRoad; periyar: PeriyarSystem } | null = null,
  frontageData: FrontageData | null = null
): Generator<void, ScenerySystem> {
  /** The line with the highway past Aluva as its continuation; the same as the track from 0 on. */
  const land = north?.road.line ?? spline;
  /** The streets that traffic takes round the railway beside Ernakulam Junction. */
  const south = buildSouthRoad(spline);
  /** NH 544 between Aluva and Kalamassery, where it does not run round the viaduct. */
  const highway = buildHighway(spline);
  /** Edappally junction below its flyover, drawn with the landmarks. */
  const junction = buildJunction(spline);
  const mapped = osmData && { ...osmData, roads: [...osmData.roads, ...south.joints] };
  /** Mapped roads to draw on the ground; the highway itself is drawn on its own, and bridges take the place of some. */
  const osm = mapped && {
    ...mapped,
    roads: [...mapped.roads.filter((r) => !north?.road.isReplaced(r)).flatMap(roadsBesideBridges(spline)).flatMap(highway.onGround).flatMap(junction.onGround), ...highway.roads],
  };
  const allRoads = north ? north.road.withMap(mapped) : mapped;
  const mapData = allRoads && junction.withMap(highway.withMap(allRoads));
  /** The river is drawn with its own banks, so its land-cover squares count as wooded bank. */
  const cover = geoLayers?.sampleLandCover;
  const landCover = cover && north
    ? (x: number, z: number): number => {
        const c = cover(x, z);
        return c === 80 && !north.periyar.isRiver(x, z) && nearNorth(x, z) ? 10 : c;
      }
    : cover;
  const home = spline.sampleAt(0);
  function nearNorth(x: number, z: number): boolean {
    return Math.hypot(x - home.x, z - home.z) < 900;
  }

  const group = new THREE.Group();
  group.name = 'scenery-stream';

  const isExcluded = (px: number, pz: number): boolean => {
    for (let i = 0; i < exclusionZones.length; i++) {
      const z = exclusionZones[i];
      const dx = px - z.x;
      const dz = pz - z.z;
      if (dx * dx + dz * dz < z.r * z.r) return true;
    }
    return false;
  };

  const minChunk = Math.floor(land.startM / CHUNK_SIZE_M);
  const maxChunk = Math.floor(spline.totalLengthM / CHUNK_SIZE_M);
  const loadedChunks = new Map<number, ChunkHandle>();
  let activeRadiusChunks = 3;

  // Pre-bucket unified real buildings (OSM + Microsoft ML) by 500m chunk
  const bldgByChunk = new Map<number, UnifiedBuilding[]>();
  const roadByChunk = new Map<number, OsmCorridorData['roads']>();
  const waterByChunk = new Map<number, OsmCorridorData['waters']>();
  const parkByChunk = new Map<number, OsmCorridorData['parks']>();

  const pushChunk = <T,>(map: Map<number, T[]>, sVal: number, item: T) => {
    const ci = Math.max(minChunk, Math.min(maxChunk, Math.floor(sVal / CHUNK_SIZE_M)));
    let list = map.get(ci);
    if (!list) {
      list = [];
      map.set(ci, list);
    }
    list.push(item);
  };

  /** Buildings, water and side roads: what breaks a footpath. */
  const barriers = new GroundIndex();
  const line: { x: number; z: number; rx: number; rz: number; s: number; clear: number }[] = [];
  const platforms = stations.map((st) => platformZone(st, spline));
  for (let s = Math.ceil(land.startM / 8) * 8; s <= spline.totalLengthM; s += 8) {
    const p = land.sampleAt(s);
    // Middle of the deck, and how much room it and the road below need; stations are three times as wide
    const mid = s < 0 ? 0 : -spline.getTrackCentreAt(s) / 2;
    const inStation = platforms.some((z) => s > z.from - 6 && s < z.to + 6);
    line.push({ x: p.x + p.rx * mid, z: p.z + p.rz * mid, rx: p.rx, rz: p.rz, s, clear: inStation ? 15 : s < 0 ? 8.5 : roadHalfAt(s) + 0.4 });
  }

  /** Half the width that a station takes up with its street entrances, which stand further out past a service lane. */
  const besideStation = (z: { from: number; to: number }): number => 17 + Math.max(0, kerbAt((z.from + z.to) / 2, 1) - FOUR_LANE_HALF_M);
  const front = frontageData ? buildFrontage(frontageData, yield* planFront(frontageData)) : null;
  yield;
  /** The first line of buildings on both sides, kept clear of everything that is drawn already. */
  function* planFront(data: FrontageData): Generator<void, FrontagePlan> {
    const obstacles = buildCorridorFootprints({
      osm: mapData && { ...mapData, buildings: [] },
      circles: exclusionZones,
      strips: railwayData?.lines.map((l) => [5.5, l.p] as const),
    });
    for (const a of [...(railwayData?.platforms ?? []), ...(railwayData?.buildings ?? [])]) obstacles.addPolygon(a.p, 2);
    for (let s = 0; s < spline.totalLengthM; s += 20) obstacles.addTrackStrip(spline, s, Math.min(spline.totalLengthM, s + 20), ROAD_CENTRE_M, roadHalfAt(s + 10) + 0.2);
    for (const z of platforms) obstacles.addTrackStrip(spline, z.from - 5, z.to + 5, ROAD_CENTRE_M, besideStation(z));
    yield;
    return yield* planFrontageSteps({
      spline, data, obstacles, isDrawn: isExcluded,
      stationHalfAt: (s) => {
        const z = platforms.find((q) => s > q.from - 5 && s < q.to + 5);
        return z ? besideStation(z) + 0.3 : 0;
      },
      outlines: [...(osmData?.buildings ?? []).map((b) => b[3]), ...(geoLayers?.msBuildings ?? []).map((b) => b[4])],
    });
  }

  /** Files a footprint under the stretch of line it stands beside, unless it stands in the way. */
  const addBuilding = (h: number, cidx: number, roof: number | null, flat: number[]): void => {
    const n = flat.length >> 1;
    if (n < 3 || front?.plan.takesOutline(flat)) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, flat[i * 2]);
      maxX = Math.max(maxX, flat[i * 2]);
      minZ = Math.min(minZ, flat[i * 2 + 1]);
      maxZ = Math.max(maxZ, flat[i * 2 + 1]);
      if (nearRailway(flat[i * 2], flat[i * 2 + 1], 0.8)) return;
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    if (isExcluded(cx, cz) || south.isBlocking(flat) || highway.isBlocking(flat)) return;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < line.length; i += 6) {
      const d = Math.hypot(line[i].x - cx, line[i].z - cz);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const reach = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    if (bestD < reach + 45) {
      const w = Math.ceil((reach + 45) / 8);
      for (let i = Math.max(0, best - w); i <= Math.min(line.length - 1, best + w); i++) {
        const { x, z, rx, rz, s, clear } = line[i];
        // The lanes beside a flyover reach further out, not alike on both sides
        const lanes = s < 0 ? 0 : kerbAt(s, (cx - x) * rx + (cz - z) * rz) + 0.4;
        if (distanceToPolygon(flat, x, z) < (lanes > roadHalfAt(Math.max(0, s)) + 0.4 ? Math.max(clear, lanes) : clear)) return;
      }
    }
    const area = (maxX - minX) * (maxZ - minZ);
    const roofStyle = roof ?? (h <= 8.0 && area >= 30 && area <= 210 && cidx !== 3 && cidx !== 1 ? 1 : 0);
    barriers.addPolygon(flat);
    pushChunk(bldgByChunk, line[best].s, { sApprox: line[best].s, h, cidx, roofStyle, flat });
  };

  let filed = 0;
  /** Time for a break after a good many buildings. */
  const manyFiled = (): boolean => ++filed % 40 === 0;
  for (const [, h, cidx, flat] of north?.road.data.buildings ?? []) {
    addBuilding(h, cidx, null, flat);
    if (manyFiled()) yield;
  }
  for (const r of north?.road.data.roads ?? []) pushChunk(roadByChunk, r[0], r);
  if (osm) {
    for (const [, h, cidx, flat] of osm.buildings) {
      const known = north?.road.look(flat);
      if (known) addBuilding(known[0], known[1], known[2], flat);
      else addBuilding(h, cidx, null, flat);
      if (manyFiled()) yield;
    }
    for (const r of osm.roads) {
      for (const piece of south.onGround(r)) pushChunk(roadByChunk, piece[0], piece);
      const p = spline.sampleAt(r[0]);
      for (let i = 0; i + 3 < r[3].length; i += 2) {
        const dx = r[3][i + 2] - r[3][i];
        const dz = r[3][i + 3] - r[3][i + 1];
        const across = Math.abs(dx * p.rx + dz * p.rz) / (Math.hypot(dx, dz) || 1);
        if (across > 0.6 || south.joints.includes(r)) barriers.addRoad(r[3].slice(i, i + 4), r[1]);
      }
    }
    for (const r of highway.ownCourse) barriers.addRoad(r[3], 10.4);
    for (const w of osm.waters) {
      pushChunk(waterByChunk, w[0], w);
      barriers.addPolygon(w[1]);
    }
    for (const pk of osm.parks) pushChunk(parkByChunk, pk[0], pk);
  }
  for (const [, h, cidx, roofStyle, flat] of geoLayers?.msBuildings ?? []) {
    addBuilding(h, cidx, roofStyle, flat);
    if (manyFiled()) yield;
  }
  yield;

  for (const b of front?.plan.buildings ?? []) {
    barriers.addPolygon(b.flat);
    pushChunk(bldgByChunk, b.s, { sApprox: b.s, h: b.h, cidx: 0, roofStyle: b.look.roof === 'flat' ? 0 : 1, flat: b.flat, front: true });
  }

  // Paired PBR Material Library
  const asphaltPbr = makeAsphaltPbrSet(256);
  const mainRoadMat = asphalt(new THREE.MeshStandardMaterial({
    map: asphaltPbr.map,
    normalMap: asphaltPbr.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: asphaltPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.05,
    side: THREE.DoubleSide,
  }));
  /** The road under the viaduct, with its own lanes; `mainRoadMat` is the Pink Line's. */
  const roadSurface = createRoadSurface(spline);
  const osmMinorRoadMat = asphalt(new THREE.MeshStandardMaterial({
    color: 0x3b4248,
    normalMap: asphaltPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.9,
    metalness: 0.04,
    side: THREE.DoubleSide,
  }));
  const osmMajorRoadMat = asphalt(new THREE.MeshStandardMaterial({
    color: 0x2c333a,
    normalMap: asphaltPbr.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness: 0.84,
    metalness: 0.06,
    side: THREE.DoubleSide,
  }));
  const parkMat = new THREE.MeshStandardMaterial({
    color: 0x285b35,
    roughness: 0.96,
    side: THREE.DoubleSide,
  });

  const facadeSets = [
    makeBuildingFacadePbrSet('stucco', 0),
    makeBuildingFacadePbrSet('apartment', 1),
    makeBuildingFacadePbrSet('terracotta', 2),
    makeBuildingFacadePbrSet('glass', 3),
    makeBuildingFacadePbrSet('stucco', 4),
  ];
  const wallTint = [0xf2ebe0, 0xd8e1e4, 0xe8d0b8, 0xb8cdd6, 0xe5d8ce];
  const bldgWallMats = facadeSets.map(
    (s, i) =>
      new THREE.MeshStandardMaterial({
        color: wallTint[i],
        map: s.map,
        normalMap: s.normalMap,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: s.roughnessMap,
        roughness: 1.0,
        metalness: i === 3 ? 0.35 : 0.06,
        emissive: new THREE.Color(0x000000),
        emissiveMap: s.emissiveMap,
        emissiveIntensity: 0,
        side: THREE.DoubleSide,
      })
  );

  yield;
  const terracePbr = makeTerraceRoofPbrSet(128);
  const roofMat = new THREE.MeshStandardMaterial({
    map: terracePbr.map,
    normalMap: terracePbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: terracePbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });
  const tilePbr = makeTileRoofPbrSet(128);
  const tileRoofMat = new THREE.MeshStandardMaterial({
    map: tilePbr.map,
    normalMap: tilePbr.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: tilePbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const parapetMat = new THREE.MeshStandardMaterial({
    color: 0xd0d4d2,
    roughness: 0.88,
    side: THREE.DoubleSide,
  });

  // Rooftop props (Sintex water tanks, stair-head penthouses, AC chillers)
  const tankMat = new THREE.MeshStandardMaterial({ color: 0x161d24, roughness: 0.55, metalness: 0.1 });
  const penthouseMat = new THREE.MeshStandardMaterial({ color: 0xd8d5ce, roughness: 0.86 });
  const acMat = new THREE.MeshStandardMaterial({ color: 0x8e99a2, roughness: 0.45, metalness: 0.55 });
  const tankGeo = new THREE.CylinderGeometry(0.68, 0.68, 1.35, 8);
  tankGeo.translate(0, 0.68, 0);
  const penthouseGeo = new THREE.BoxGeometry(3.2, 2.35, 2.6);
  penthouseGeo.translate(0, 1.18, 0);
  const acGeo = new THREE.BoxGeometry(1.75, 1.1, 1.1);
  acGeo.translate(0, 0.55, 0);

  // Water with animated scrolling normal map!
  const waterNormal = makeWaterNormalMap(256);
  waterNormal.repeat.set(1.7, 1.7);
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x156572,
    normalMap: waterNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.08,
    metalness: 0.28,
    reflectivity: 1.0,
    clearcoat: 0.85,
    side: THREE.DoubleSide,
  });
  // A second set of ripples, larger and turned, so that the pattern does not show
  waterMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace(
      'mapN.xy *= normalScale;',
      'mapN.xy = (mapN.xy + texture2D( normalMap, mat2( 0.8, -0.6, 0.6, 0.8 ) * vNormalMapUv * 0.31 + 0.37 ).xy * 2.0 - 1.0) * 0.6;\n\tmapN.xy *= normalScale;'
    ));
  };

  const lampPoleMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.52, metalness: 0.62 });
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d6,
    emissive: new THREE.Color(0xffdfa0),
    emissiveIntensity: 0.3,
  });

  yield;
  const footprints = buildCorridorFootprints({
    osm: mapData,
    msBuildings: geoLayers?.msBuildings,
    spline: land,
    circles: exclusionZones,
    stations: platforms.map((z) => ({ s: (z.from + z.to) / 2 })),
    stationHalfLengthM: Math.max(...platforms.map((z) => (z.to - z.from) / 2)) + 5,
    // Ballast, masts and a little margin on each side of every railway track
    strips: railwayData?.lines.map((l) => [5.5, l.p] as const),
  });
  for (const a of [...(railwayData?.platforms ?? []), ...(railwayData?.buildings ?? [])]) footprints.addPolygon(a.p, 2);
  for (const b of front?.plan.buildings ?? []) if (!b.mapped) footprints.addPolygon(b.flat, 0.5);
  for (const e of front?.plan.edges ?? []) footprints.addPolyline(e.line, 0.25);
  for (const g of front?.plan.grounds ?? []) footprints.addPolygon(g.quad);
  for (const t of front?.plan.things ?? []) {
    if (t.t !== 'hoarding') continue;
    const { w, ux, uz } = hoardingBoard(t);
    footprints.addPolyline([t.x - (ux * w) / 2, t.z - (uz * w) / 2, t.x + (ux * w) / 2, t.z + (uz * w) / 2], 1);
  }
  const isNoted = front?.plan.isFront;
  // Adds its own footprints to the index, so it has to come before the vegetation.
  yield;
  const infillSource: InfillSource = {
    spline: land,
    sampleLandCover: landCover,
    footprints,
    osm: mapData,
    msBuildings: geoLayers?.msBuildings,
    isNoted,
  };
  const infill = buildInfillBuildings(infillSource, yield* planInfillSteps(infillSource));
  group.add(infill.group);
  yield;
  /** No planted median where the highway leaves the viaduct, nor on the bridge over the railway, where it is bare concrete. */
  const noMedian = [...HIGHWAY_APART, ...ROAD_BRIDGES.map((b) => ({ from: b.mid - b.level - b.ramp, to: b.mid + b.level + b.ramp })), NO_MEDIAN];
  const vegetation = buildVegetation({
    spline: land,
    sampleLandCover: landCover,
    isBlocked: footprints.isBlocked,
    cutGround: north?.periyar.cut,
    median: {
      centreOffset: ROAD_CENTRE_M, halfWidth: MEDIAN_HALF_M, topY: 0.32, gaps: noMedian,
      isClear: (s) => !noMedian.some((z) => s > z.from - 1 && s < z.to + 1) && clearOfPier(s) && Math.abs(s - STALL.s) > 5 && !platforms.some((z) => s > z.from && s < z.to),
    },
    fixed: [...blueTrees(spline), ...junctionTrees(spline), ...(front?.plan.trees ?? [])],
    isNoted,
    notedGreen: front?.plan.greenAt,
  });
  vegetation.group.userData[SEE_THROUGH] = true;
  group.add(vegetation.group);
  yield;

  const poleGeo = new THREE.CylinderGeometry(0.08, 0.11, 7.2, 5);
  poleGeo.translate(0, 3.6, 0);
  const bulbGeo = new THREE.SphereGeometry(0.32, 6, 5);

  // Road traffic: who drives and how is decided in traffic.ts
  const flow = createTrafficFlow(40, land.startM + 5);
  const rigs = flow.cars.map((car) => {
    const rig = createProceduralVehicle(car.kind, car.colour);
    group.add(rig.group);
    return rig;
  });
  /** The carriageways of the highway: over the river, and where it leaves the viaduct. */
  const overRiver = north ? { south: north.road.carriageway('south'), north: north.road.carriageway('north') } : null;
  const ownWays = { south: highway.way('south'), north: highway.way('north') };
  const highwayDrawing = drawHighway(highway, spline, osm?.roads ?? []);
  group.add(highwayDrawing.group);
  const southLanes = { south: south.lane(1), north: south.lane(-1) };

  // Trains on the other track, calling at every station
  const aiTrains: AiTrain[] = [];
  AI_SETS.forEach((info, i) => {
    const train = trainKit.createTrain(info, 'ALVA');
    train.group.visible = false;
    train.group.userData[SEE_THROUGH] = true;
    group.add(train.group);
    aiTrains.push({ train, s: 1150 + i * 4550, speedMs: 14, doors: 0, dwell: 0, served: -1 });
  });

  let keepOut: { from: number; to: number } | null = null;
  function setKeepOut(zone: { from: number; to: number } | null): void {
    keepOut = zone;
    if (!zone) return;
    for (const ai of aiTrains) {
      const L = TRAIN_CONSTANTS.lengthM;
      if (ai.s < zone.from - 200 || ai.s > zone.to + L + 200) continue;
      ai.s = zone.from > 5000 ? zone.from - 2500 : zone.to + 2500;
      ai.served = -1;
      ai.dwell = 0;
    }
  }

  let otherTrains = true;
  const setOtherTrains = (on: boolean): void => {
    otherTrains = on;
  };

  const oppositeTrack = (s: number) => -spline.getTrackCentreAt(s);

  function updateAiTrain(ai: AiTrain, trainS: number, dt: number, oppSouthbound: boolean): void {
    const dir: 1 | -1 = oppSouthbound ? 1 : -1;
    const L = TRAIN_CONSTANTS.lengthM;
    // Highest speed from which every limit and stop ahead can still be met at a service brake rate
    const brake = 0.75;
    let target = Infinity;
    for (let d = 0; d <= 320; d += 20) {
      const s = ai.s + dir * d;
      if (s < 0 || s > spline.totalLengthM) break;
      const v = spline.sampleAt(s).limitKmh / 3.6 - 0.6;
      target = Math.min(target, Math.sqrt(v * v + 2 * brake * d));
    }
    if (keepOut) {
      const room = dir === 1 ? keepOut.from - ai.s : ai.s - keepOut.to;
      if (room > -5) target = Math.min(target, Math.sqrt(2 * brake * Math.max(0, room - 25)));
    }
    let stop: StationData | null = null;
    let left = Infinity;
    for (const st of stations) {
      if (st.index === ai.served) continue;
      const d = (noseStopS(st, dir === -1) - ai.s) * dir;
      if (d > -3 && d < left) {
        left = d;
        stop = st;
      }
    }
    if (ai.dwell > 0) {
      ai.dwell -= dt;
      ai.doors = ai.dwell > 3 ? Math.min(1, ai.doors + dt / 2.6) : Math.max(0, ai.doors - dt / 2.8);
      return;
    }
    ai.doors = 0;
    if (stop) {
      target = Math.min(target, Math.sqrt(2 * brake * Math.max(0, left)));
      if (left < 0.4 && ai.speedMs < 1.2) {
        ai.speedMs = 0;
        ai.dwell = 24;
        ai.served = stop.index;
        return;
      }
      if (!keepOut) target = Math.max(target, 0.5);
    } else if ((dir === 1 && ai.s > spline.totalLengthM - 40) || (dir === -1 && ai.s < 40)) {
      // End of the line: rejoin at the far end unless the player could see it happen
      if (Math.abs(ai.s - trainS) > 1200) {
        ai.s = dir === 1 ? L + 10 : spline.totalLengthM - L - 10;
        ai.served = -1;
      }
      ai.speedMs = 0;
      return;
    }
    ai.speedMs = target > ai.speedMs ? Math.min(target, ai.speedMs + 0.9 * dt) : Math.max(target, ai.speedMs - 1.1 * dt);
    ai.s += dir * ai.speedMs * dt;
  }

  /** Yields between pieces of work, so a chunk can be spread over many frames. */
  function* createChunk(chunkIdx: number): Generator<void, void> {
    const cg = new THREE.Group();
    cg.name = `scenery-chunk-${chunkIdx}`;
    const disposables: THREE.BufferGeometry[] = [];
    const handle: ChunkHandle = { index: chunkIdx, group: cg, disposables, vegChunk: null };
    loadedChunks.set(chunkIdx, handle);
    group.add(cg);
    const sStart = chunkIdx * CHUNK_SIZE_M;
    const sEnd = Math.min(spline.totalLengthM, sStart + CHUNK_SIZE_M);

    // 1. The road under the viaduct. Past Aluva the highway is drawn with the river.
    const northern = chunkIdx < 0;
    if (!northern) {
      for (const mesh of roadSurface.build(sStart, sEnd)) {
        cg.add(mesh);
        disposables.push(mesh.geometry);
      }
    }

    yield;
    // 2. REAL OpenStreetMap Parks & Greenery
    const cParks = parkByChunk.get(chunkIdx);
    if (cParks?.length) {
      const pGeo = buildFlatPolygons(cParks, 0.06);
      if (pGeo) {
        cg.add(new THREE.Mesh(pGeo, parkMat));
        disposables.push(pGeo);
      }
    }

    // 3. REAL OpenStreetMap Waterways (Periyar River, Edappally/Perandoor/Chambakkara canals w/ animated normal map!)
    const cWaters = waterByChunk.get(chunkIdx);
    if (cWaters?.length) {
      const wGeo = buildFlatPolygons(cWaters, 0.22);
      if (wGeo) {
        cg.add(new THREE.Mesh(wGeo, waterMat));
        disposables.push(wGeo);
      }
    }

    yield;
    // 4. REAL OpenStreetMap Roads & Cross-Streets
    const cRoads = roadByChunk.get(chunkIdx);
    if (cRoads?.length) {
      const major = cRoads.filter((r) => r[2] === 1);
      const minor = cRoads.filter((r) => r[2] === 0);
      const mGeo = buildOsmRoads(major, 0.11);
      if (mGeo) {
        cg.add(new THREE.Mesh(mGeo, osmMajorRoadMat));
        disposables.push(mGeo);
      }
      const sGeo = buildOsmRoads(minor, 0.08);
      if (sGeo) {
        cg.add(new THREE.Mesh(sGeo, osmMinorRoadMat));
        disposables.push(sGeo);
      }
    }

    yield;
    // 5. Unified REAL OSM + Microsoft ML Extruded Buildings + Parapets + Mangalore Tile Roofs + Rooftop Props!
    const cBldgs = bldgByChunk.get(chunkIdx)?.filter((b) => !b.front);
    if (cBldgs && cBldgs.length > 0) {
      const wallBuckets: GeomBucket[] = bldgWallMats.map(() => ({ pos: [], uv: [], idx: [] }));
      const terraceRoofBucket: GeomBucket = { pos: [], uv: [], idx: [] };
      const tileRoofBucket: GeomBucket = { pos: [], uv: [], idx: [] };
      const parapetBucket: GeomBucket = { pos: [], uv: [], idx: [] };
      const rooftopProps: Array<{ x: number; y: number; z: number; span: number; kind: 'tank' | 'penthouse' | 'ac' }> = [];

      for (let i = 0; i < cBldgs.length; i += 30) {
        buildProceduralBuildings(
          cBldgs.slice(i, i + 30),
          wallBuckets,
          terraceRoofBucket,
          tileRoofBucket,
          parapetBucket,
          rooftopProps
        );
        yield;
      }

      const commitBucket = (b: GeomBucket, mat: THREE.Material, cast = false) => {
        if (b.idx.length === 0) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
        g.setIndex(b.idx);
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, mat);
        m.receiveShadow = true;
        m.castShadow = cast;
        cg.add(m);
        disposables.push(g);
      };

      for (const [mi, wb] of wallBuckets.entries()) {
        commitBucket(wb, bldgWallMats[mi]);
        yield;
      }
      commitBucket(terraceRoofBucket, roofMat);
      commitBucket(tileRoofBucket, tileRoofMat);
      commitBucket(parapetBucket, parapetMat);
      yield;

      const tanks = rooftopProps.filter((p) => p.kind === 'tank');
      const penthouses = rooftopProps.filter((p) => p.kind === 'penthouse');
      const acs = rooftopProps.filter((p) => p.kind === 'ac');
      const dummyProp = new THREE.Object3D();

      if (tanks.length) {
        const inst = new THREE.InstancedMesh(tankGeo, tankMat, tanks.length);
        tanks.forEach((p, idx) => {
          dummyProp.position.set(p.x, p.y, p.z);
          dummyProp.rotation.set(0, 0, 0);
          dummyProp.scale.set(1, 1, 1);
          dummyProp.updateMatrix();
          inst.setMatrixAt(idx, dummyProp.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        cg.add(inst);
      }
      if (penthouses.length) {
        const inst = new THREE.InstancedMesh(penthouseGeo, penthouseMat, penthouses.length);
        penthouses.forEach((p, idx) => {
          dummyProp.position.set(p.x, p.y, p.z);
          dummyProp.rotation.set(0, (idx * 0.7) % Math.PI, 0);
          dummyProp.scale.set(1, 1, 1);
          dummyProp.updateMatrix();
          inst.setMatrixAt(idx, dummyProp.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        cg.add(inst);
      }
      if (acs.length) {
        const inst = new THREE.InstancedMesh(acGeo, acMat, acs.length);
        acs.forEach((p, idx) => {
          dummyProp.position.set(p.x, p.y, p.z);
          dummyProp.rotation.set(0, (idx * 1.1) % Math.PI, 0);
          dummyProp.scale.set(1, 1, 1);
          dummyProp.updateMatrix();
          inst.setMatrixAt(idx, dummyProp.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        cg.add(inst);
      }
    }

    if (street && !northern) {
      yield;
      const sg = street.dress(sStart, sEnd, cBldgs ?? [], barriers.isBlocked.bind(barriers));
      sg.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) disposables.push((o as THREE.Mesh).geometry);
      });
      cg.add(sg);
      yield;
    }

    if (front && !northern) yield* front.build(sStart, sEnd, cg, disposables);

    // 6. Houses and shops the map data lacks, then grass, bushes and trees
    infill.buildChunk(sStart, sEnd);
    handle.vegChunk = vegetation.buildChunk(sStart, sEnd);
    cg.add(handle.vegChunk);
    if (northern) return;
    const dummy = new THREE.Object3D();

    yield;
    // 7. Arterial Streetlights along both curbs
    const lampCount = 20;
    const poleInst = new THREE.InstancedMesh(poleGeo, lampPoleMat, lampCount);
    const bulbInst = new THREE.InstancedMesh(bulbGeo, lampBulbMat, lampCount);
    let lamps = 0;
    for (let i = 0; i < lampCount; i++) {
      const s = sStart + (i + 0.5) * (CHUNK_SIZE_M / lampCount);
      if (!hasRoad(s)) continue;
      const pose = spline.sampleAt(Math.min(sEnd, s));
      const side = i % 2 === 0 ? 1 : -1;
      const out = side * (roadHalfAt(Math.min(sEnd, s)) + 0.4) + ROAD_CENTRE_M;
      const lx = pose.x + pose.rx * out;
      const lz = pose.z + pose.rz * out;
      const rise = roadRiseAt(s);
      dummy.position.set(lx, rise, lz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(lamps, dummy.matrix);

      dummy.position.set(lx - pose.rx * side * 0.7, rise + 7.25, lz - pose.rz * side * 0.7);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(lamps++, dummy.matrix);
    }
    poleInst.count = bulbInst.count = lamps;
    poleInst.instanceMatrix.needsUpdate = true;
    bulbInst.instanceMatrix.needsUpdate = true;
    cg.add(poleInst, bulbInst);
  }

  let building: { index: number; work: Generator<void, void> } | null = null;

  /** Draws the traffic, which keeps to the highway where that leaves the viaduct, and goes round Ernakulam Junction. */
  function updateTraffic(trainS: number, dt: number): void {
    flow.update(trainS, dt);
    flow.cars.forEach((car, i) => {
      const { s, dir } = car;
      const body = rigs[i].group;
      body.visible = s > land.startM + 5 && s < spline.totalLengthM - 5;
      if (!body.visible) return;
      const out = car.side * LANE_M + car.drift;
      // The outer lane is on the driver's left both ways, so moving out turns left
      const turn = (dir === 1 ? 0 : Math.PI) + Math.atan2(car.steer * LANE_M, Math.max(4, car.nowMs));
      const side = dir === 1 ? 'south' : 'north';
      // On a carriageway: from its middle, between the two lanes
      const across = -dir * (out - LANE_M / 2);
      if (s < 0 && north && overRiver) {
        const a = north.road.alongAt(s);
        const p = overRiver[side].sampleAt(a);
        const climb = deckHeight(side, a + 2) - deckHeight(side, a - 2);
        body.position.set(p.x + p.rx * across, deckHeight(side, a), p.z + p.rz * across);
        body.rotation.set(-Math.atan2(climb * dir, 4), Math.atan2(p.rz, -p.rx) + turn, 0, 'YXZ');
      } else if (s >= 0 && onOwnCourse(s)) {
        const path = ownWays[side];
        const p = path.sampleAt(s);
        const climb = path.sampleAt(s + 2).y - path.sampleAt(s - 2).y;
        body.position.set(p.x + p.rx * across, p.y, p.z + p.rz * across);
        body.rotation.set(-Math.atan2(climb * dir, 4), Math.atan2(p.rz, -p.rx) + turn, 0, 'YXZ');
      } else if (s > DETOUR.from && s < DETOUR.to) {
        const path = dir === 1 ? southLanes.south : southLanes.north;
        const p = path.sampleAt(s);
        const slope = path.sampleAt(s + 2).y - path.sampleAt(s - 2).y;
        const right = -dir * car.drift;
        body.position.set(p.x + p.rx * right, p.y, p.z + p.rz * right);
        body.rotation.set(-Math.atan2(slope * dir, 4), Math.atan2(p.rz, -p.rx) + turn, 0, 'YXZ');
      } else {
        const pose = land.sampleAt(s);
        const right = ROAD_CENTRE_M - dir * (INNER_LANE_M + out);
        const slope = roadRiseAt(s + 2) - roadRiseAt(s - 2);
        body.position.set(pose.x + pose.rx * right, 0.14 + roadRiseAt(s), pose.z + pose.rz * right);
        body.rotation.set(-Math.atan2(slope * dir, 4), pose.yaw + turn, 0, 'YXZ');
      }
    });
  }

  function dropChunk(idx: number, handle: ChunkHandle): void {
    group.remove(handle.group);
    handle.disposables.forEach((g) => g.dispose());
    infill.disposeChunk(idx * CHUNK_SIZE_M);
    if (handle.vegChunk) vegetation.disposeChunk(handle.vegChunk);
    loadedChunks.delete(idx);
    if (building?.index === idx) building = null;
  }

  function clear(): void {
    for (const [idx, handle] of loadedChunks) dropChunk(idx, handle);
  }

  function update(trainS: number, dt: number, elapsedSec: number, oppSouthbound = false): void {
    // Animate Periyar River / Backwater surface ripples seamlessly
    waterNormal.offset.x = (elapsedSec * 0.032) % 1;
    waterNormal.offset.y = (elapsedSec * 0.019) % 1;

    const curChunk = Math.floor(trainS / CHUNK_SIZE_M);
    const minC = Math.max(minChunk, curChunk - activeRadiusChunks);
    const maxC = Math.min(maxChunk, curChunk + activeRadiusChunks);

    for (const [idx, handle] of loadedChunks) {
      if (idx < minC || idx > maxC) dropChunk(idx, handle);
    }

    // While driving, spend a few milliseconds a frame on the next chunk, nearest ahead first. A jump
    // or the first load (dt = 0) finishes two chunks per call.
    const budgetEnd = performance.now() + (dt === 0 ? Infinity : 3);
    let finished = 0;
    do {
      if (!building) {
        let next: number | null = null;
        for (let k = 0; k <= activeRadiusChunks && next === null; k++) {
          for (const c of oppSouthbound ? [curChunk - k, curChunk + k] : [curChunk + k, curChunk - k]) {
            if (c >= minC && c <= maxC && !loadedChunks.has(c)) {
              next = c;
              break;
            }
          }
        }
        if (next === null) break;
        building = { index: next, work: createChunk(next) };
      }
      if (building.work.next().done) {
        building = null;
        finished++;
      }
    } while (performance.now() < budgetEnd && (dt !== 0 || finished < 2));

    const camera = group.parent?.children.find((o) => (o as THREE.Camera).isCamera) as THREE.Camera | undefined;
    if (dt === 0) {
      // Prewarming behind the loader, or paused.
      infill.flush();
      vegetation.flush(camera);
    }
    if (camera) {
      infill.update(camera);
      vegetation.update(camera, elapsedSec);
    }

    updateTraffic(trainS, dt);
    highwayDrawing.update(trainS);

    for (const ai of aiTrains) {
      updateAiTrain(ai, trainS, dt, oppSouthbound);
      const away = Math.abs(ai.s - trainS);
      ai.train.group.visible = otherTrains && away < 1500;
      if (!ai.train.group.visible) continue;
      ai.train.setNear(away < 320);
      ai.train.setDoors(ai.doors);
      ai.train.place(spline, ai.s, oppSouthbound ? 1 : -1, oppSouthbound ? oppositeTrack : undefined);
    }
  }

  let windowLight = 1;
  let weatherNow: WeatherMode = 'day';
  let wetNow = 0;
  /** 1 as usual; less for a night when people sit by lamps instead. */
  function setWindowLight(k: number): void {
    windowLight = k;
    setWeather(weatherNow, wetNow);
  }

  function setWeather(mode: WeatherMode, wet = rainOf(mode)): void {
    weatherNow = mode;
    wetNow = wet;
    infill.setWeather(mode, wet);
    front?.setWeather(mode, windowLight, wet);
    vegetation.setWeather(mode, wet);
    const night = isNight(mode);
    setAsphaltWeather(night, wet);
    lampBulbMat.emissiveIntensity = byWeather(mode, wet, 0.18, 2.2, 3.8);
    bldgWallMats.forEach((m) => {
      if (night || wet) m.emissive.setHex(0xffffff);
      m.emissiveIntensity = byWeather(mode, wet, 0, 0.3, 0.72) * windowLight;
    });
    mainRoadMat.roughness = mix(night ? 0.56 : 1, 0.24, wet);
    mainRoadMat.metalness = mix(night ? 0.12 : 0.05, 0.26, wet);
    roadSurface.setWeather(night, wet);
    highwayDrawing.setWeather(mode, wet);
    mixHex(waterMat.color, night ? 0x0b2a36 : 0x156572, night ? 0x0b2a36 : 0x234c58, wet);
    setTrafficHeadlightIntensity(byWeather(mode, wet, 0, 0.32, 0.45));
  }

  function dispose(): void {
    for (const handle of loadedChunks.values()) {
      handle.disposables.forEach((g) => g.dispose());
    }
    loadedChunks.clear();
    infill.dispose();
    front?.dispose();
    vegetation.dispose();
    asphaltPbr.dispose();
    mainRoadMat.dispose();
    roadSurface.dispose();
    highwayDrawing.dispose();
    osmMajorRoadMat.dispose();
    osmMinorRoadMat.dispose();
    parkMat.dispose();
    facadeSets.forEach((s) => s.dispose());
    bldgWallMats.forEach((m) => m.dispose());
    terracePbr.dispose();
    roofMat.dispose();
    tilePbr.dispose();
    tileRoofMat.dispose();
    parapetMat.dispose();
    tankMat.dispose();
    penthouseMat.dispose();
    acMat.dispose();
    tankGeo.dispose();
    penthouseGeo.dispose();
    acGeo.dispose();
    waterNormal.dispose();
    waterMat.dispose();
    lampPoleMat.dispose();
    lampBulbMat.dispose();
    poleGeo.dispose();
    bulbGeo.dispose();
    disposeSharedVehicleAssets();
    aiTrains.forEach((ai) => ai.train.dispose());
  }

  function setChunkRadius(r: number): void {
    activeRadiusChunks = Math.max(2, Math.min(5, Math.round(r)));
  }

  const kit: SceneryKit = {
    mainRoad: mainRoadMat, majorRoad: osmMajorRoadMat, minorRoad: osmMinorRoadMat, walls: bldgWallMats, terrace: roofMat,
    tiles: tileRoofMat, parapet: parapetMat, water: waterMat, lampPole: lampPoleMat, lampBulb: lampBulbMat,
    props: { tank: { geo: tankGeo, mat: tankMat }, penthouse: { geo: penthouseGeo, mat: penthouseMat }, ac: { geo: acGeo, mat: acMat } },
    foliage: vegetation.textures,
    front: front?.layers,
  };
  const houses = {
    mapped: (from: number, to: number): UnifiedBuilding[] => [...bldgByChunk.values()].flat().filter((b) => b.sApprox >= from && b.sApprox < to),
    infill: infill.buildings,
  };
  return { group, update, clear, setWeather, setChunkRadius, setKeepOut, setOtherTrains, setWindowLight, dispose, aiTrains, kit, houses };
}
