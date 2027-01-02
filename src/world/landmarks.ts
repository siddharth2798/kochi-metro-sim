// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (c) 2026 siddharth2798 and Kochi Metro Blue Line Simulator contributors
// Procedural 3D architectural landmarks along the Kochi Metro Blue Line (Aluva ↔ Thrippunithura).
// Real-world landmark names are used strictly as nominative geographic references in this
// unofficial fan prototype; no third-party logo files or copyrighted murals are copied. Shop signs in
// malls.ts are redrawn in code to resemble the real ones.

import * as THREE from 'three';
import { buildEdappallyJunction } from './edappallyJunction';
import { junctionZones } from './edappallyRoads';
import { ROAD_CENTRE_M, roadHalfAt } from './roadPlan';
import type { WeatherMode } from '../types';
import { buildMalls, mallZones } from './malls';
import { aluvaZones, buildAluva } from './aluva';
import { blueZones, buildBlueSites } from './blueSites';
import { brandZones, buildBrandSites } from './brandSites';
import { buildJlnRound, JLN_ROUND_ZONES, type JlnRound } from './jlnRound';
import { buildJlnStadium, JLN_STADIUM_ZONE, stadiumGround } from './jlnStadium';
import { setPieceZones } from './streetscape';
import { JETTY_CLEAR, buildVyttilaJetty, type JettySystem } from './vyttilaJetty';
import { buildVyttilaFlyover, flyoverZones } from './vyttilaFlyover';
import { GeoBatch, at } from './geoKit';
import type { TrackSpline } from '../sim/spline';
import { byWeather, rainOf } from '../sim/weather';
import { asphalt } from './asphalt';

export interface LandmarkSystem {
  group: THREE.Group;
  jetty: JettySystem;
  exclusionZones: Array<{ x: number; z: number; r: number }>;
  setWeather: (mode: WeatherMode, wet?: number) => void;
  setAluvaOpen: (open: boolean) => void;
  update: (elapsedSec: number, eye: THREE.Vector3) => void;
  addDiners: JlnRound['addDiners'];
  dispose: () => void;
}

interface SignOpts {
  bg: string;
  fg: string;
  accent?: string;
  title: string;
  subtitle?: string;
  w?: number;
  h?: number;
  border?: string;
  fontSize?: number;
  subSize?: number;
  bold?: boolean;
}

/** Crisp architectural fascia / rooftop signboard texture (original procedural typography). */
function makeSignTex(opts: SignOpts, textures: THREE.Texture[]): THREE.CanvasTexture {
  const w = opts.w ?? 1024;
  const h = opts.h ?? 192;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = opts.bg;
  ctx.fillRect(0, 0, w, h);

  if (opts.accent) {
    ctx.fillStyle = opts.accent;
    ctx.fillRect(0, 0, w, Math.round(h * 0.1));
    ctx.fillRect(0, Math.round(h * 0.9), w, Math.round(h * 0.1));
  }
  if (opts.border) {
    ctx.strokeStyle = opts.border;
    ctx.lineWidth = Math.max(4, Math.round(h * 0.04));
    ctx.strokeRect(4, 4, w - 8, h - 8);
  }

  ctx.fillStyle = opts.fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const weight = opts.bold === false ? '700' : '900';
  if (opts.subtitle) {
    ctx.font = `${weight} ${opts.fontSize ?? Math.round(h * 0.36)}px Inter, "Noto Sans Malayalam", sans-serif`;
    ctx.fillText(opts.title, w / 2, h * 0.4);
    ctx.font = `700 ${opts.subSize ?? Math.round(h * 0.2)}px Inter, "Noto Sans Malayalam", sans-serif`;
    ctx.globalAlpha = 0.92;
    ctx.fillText(opts.subtitle, w / 2, h * 0.72);
    ctx.globalAlpha = 1;
  } else {
    ctx.font = `${weight} ${opts.fontSize ?? Math.round(h * 0.46)}px Inter, "Noto Sans Malayalam", sans-serif`;
    ctx.fillText(opts.title, w / 2, h / 2 + 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  textures.push(tex);
  return tex;
}

/** Procedural curtain-wall glass facade texture with subtle mullions & lit interior floors. */
function makeCurtainWallTex(
  baseHex: string,
  mullionHex: string,
  litHex: string,
  cols: number,
  rows: number,
  seedInit: number,
  textures: THREE.Texture[],
  emissive = false
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = emissive ? '#000000' : baseHex;
  ctx.fillRect(0, 0, w, h);

  let s = seedInit >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const cw = w / cols;
  const rh = h / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const litRoll = rand();
      if (emissive) {
        if (litRoll > 0.62) {
          ctx.fillStyle = litHex;
          ctx.globalAlpha = 0.55 + rand() * 0.45;
          ctx.fillRect(col * cw + 3, r * rh + 4, cw - 6, rh - 8);
        }
      } else {
        ctx.fillStyle = litRoll > 0.72 ? litHex : baseHex;
        ctx.globalAlpha = litRoll > 0.72 ? 0.28 : 0.9;
        ctx.fillRect(col * cw + 2, r * rh + 3, cw - 4, rh - 6);
        // Subtle vertical sky sheen
        const grad = ctx.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
        grad.addColorStop(0, 'rgba(255,255,255,0.16)');
        grad.addColorStop(1, 'rgba(0,0,0,0.18)');
        ctx.fillStyle = grad;
        ctx.globalAlpha = 1;
        ctx.fillRect(col * cw + 2, r * rh + 3, cw - 4, rh - 6);
      }
    }
  }
  ctx.globalAlpha = 1;
  if (!emissive) {
    ctx.strokeStyle = mullionHex;
    ctx.lineWidth = 3;
    for (let r = 0; r <= rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * rh);
      ctx.lineTo(w, r * rh);
      ctx.stroke();
    }
    for (let col = 0; col <= cols; col++) {
      ctx.beginPath();
      ctx.moveTo(col * cw, 0);
      ctx.lineTo(col * cw, h);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  textures.push(tex);
  return tex;
}

/** Circular rooftop helipad marking texture. */
function makeHelipadTex(textures: THREE.Texture[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#36414a';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 96, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 118px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('H', 128, 134);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.push(tex);
  return tex;
}

/** Maharaja's College football & athletics ground turf texture. */
function makePitchTex(textures: THREE.Texture[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2f6d34';
  ctx.fillRect(0, 0, 512, 512);
  // Mowed stripes
  for (let i = 0; i < 16; i++) {
    if (i % 2 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(i * 32, 0, 32, 512);
    }
  }
  // Red mud athletics running track oval around edge
  ctx.strokeStyle = '#a85a38';
  ctx.lineWidth = 34;
  ctx.strokeRect(24, 24, 464, 464);
  // White football pitch markings
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 5;
  ctx.strokeRect(64, 72, 384, 368);
  ctx.beginPath();
  ctx.moveTo(64, 256);
  ctx.lineTo(448, 256);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 256, 48, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeRect(176, 72, 160, 62);
  ctx.strokeRect(176, 378, 160, 62);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.push(tex);
  return tex;
}

/** Red-brick colonial facade texture (Maharaja's College / GCDA / heritage Kerala blocks). */
function makeBrickTex(textures: THREE.Texture[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9a4332';
  ctx.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 16; r++) {
    const off = (r % 2) * 16;
    for (let col = -1; col < 9; col++) {
      ctx.fillStyle = (r + col) % 3 === 0 ? '#a94e3b' : '#8d3a2a';
      ctx.fillRect(col * 32 + off + 1, r * 16 + 1, 30, 14);
    }
  }
  // White arched colonial window bays
  ctx.fillStyle = '#f2ede4';
  for (const wx of [44, 128, 212]) {
    for (const wy of [56, 172]) {
      ctx.fillRect(wx - 18, wy - 20, 36, 56);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(wx - 12, wy - 14, 24, 44);
      ctx.fillStyle = '#f2ede4';
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.push(tex);
  return tex;
}

/**
 * Helper: attaches a landmark Group aligned to the track spline at `s`.
 * `rightOffsetM > 0` = WEST / RIGHT side (southbound); `rightOffsetM < 0` = EAST / LEFT side (southbound).
 * Inside the returned group: local `+Z` = track forward (south), local `+X` = EAST (`-rx`), local `-X` = WEST (`+rx`).
 */
function placeAlongSpline(
  spline: TrackSpline,
  s: number,
  rightOffsetM: number,
  y = 0,
  extraYaw = 0
): { g: THREE.Group; x: number; z: number; poseY: number } {
  const pose = spline.sampleAt(s);
  const g = new THREE.Group();
  const x = pose.x + pose.rx * rightOffsetM;
  const z = pose.z + pose.rz * rightOffsetM;
  g.position.set(x, y, z);
  g.rotation.y = pose.yaw + extraYaw;
  return { g, x, z, poseY: pose.y };
}

/** Precomputes exclusion circles before chunked OSM scenery builds so generic boxes don't overlap hero landmarks. */
export function getLandmarkExclusionZones(spline: TrackSpline): Array<{ x: number; z: number; r: number }> {
  const pts: Array<[number, number, number]> = [
    [4420, -78, 92], // Muttom Depot yard
    [7180, 92, 44], // Kalamassery industrial west
    [8200, -48, 46], // CUSAT east
    [12160, 48, 46], // Changampuzha Park
    [16100, 56, 48], // Lisie Hospital
    [17560, 48, 36], // Chennai Silks
    [18125, 86, 86], // Maharaja's College Ground + heritage blocks
    [22580, -82, 74], // Vyttila Mobility Hub + Water Metro
    [27335, -66, 36], // Choice Paradise tower
  ];
  return [
    ...pts.map(([s, off, r]) => {
      const p = spline.sampleAt(s);
      return { x: p.x + p.rx * off, z: p.z + p.rz * off, r };
    }),
    ...JETTY_CLEAR.map(({ x, z, r }) => {
      // The hub's frame: x away from the line, z along it
      const p = spline.sampleAt(22590);
      return { x: p.x - p.rx * (82 + x) + p.tx * z, z: p.z - p.rz * (82 + x) + p.tz * z, r };
    }),
    JLN_STADIUM_ZONE,
    ...JLN_ROUND_ZONES,
    ...setPieceZones(spline),
    ...mallZones(),
    ...brandZones(),
    ...blueZones(spline),
    ...flyoverZones(),
    ...junctionZones(spline),
    ...aluvaZones(spline),
  ];
}

/**
 * Builds the real-world Kochi Metro Blue Line corridor landmarks from
 * `kochi_metro_scenery_landmarks.pdf`, aligned accurately to the track spline.
 */
export function buildCorridorLandmarks(
  spline: TrackSpline,
  groundAt: (x: number, z: number) => number = () => 0
): LandmarkSystem {
  const group = new THREE.Group();
  group.name = 'kochi-metro-landmarks';
  const exclusionZones = getLandmarkExclusionZones(spline);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  // Dynamic lighting handles updated by setWeather() & update()
  const signMaterials: THREE.MeshStandardMaterial[] = [];
  const glowMaterials: Array<{ mat: THREE.MeshStandardMaterial; day: number; monsoon: number; night: number }> = [];
  const beacons: THREE.MeshBasicMaterial[] = [];
  const floodlightBulbs: THREE.MeshStandardMaterial[] = [];
  let jetty!: JettySystem;

  const makeSignMat = (opts: SignOpts, emissiveDay = 0.08, emissiveNight = 1.15): THREE.MeshStandardMaterial => {
    const tex = makeSignTex(opts, textures);
    const m = trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: emissiveDay,
        roughness: 0.35,
        metalness: 0.08,
        side: THREE.DoubleSide,
      })
    );
    signMaterials.push(m);
    glowMaterials.push({ mat: m, day: emissiveDay, monsoon: emissiveNight * 0.65, night: emissiveNight });
    return m;
  };

  // Shared materials
  const concreteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xcbd0d2, roughness: 0.86, metalness: 0.05 }));
  const concreteDarkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7b8387, roughness: 0.9 }));
  const asphaltMat = asphalt(trackMat(new THREE.MeshStandardMaterial({ color: 0x2a2f34, roughness: 0.88 })));
  const steelMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.38, metalness: 0.72 }));
  const tileRoofMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x9d422d, roughness: 0.78 }));
  const whiteWallMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1f5f7, roughness: 0.68 }));
  const creamWallMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.72 }));
  const tealMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x00a1a8, roughness: 0.32, metalness: 0.2 }));
  const ksrtcRedMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc2272d, roughness: 0.35, metalness: 0.18 }));
  const ksrtcYellowMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.38 }));
  const privGreenMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.36 }));
  const privBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.36 }));
  const glassDarkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0e2a3a, roughness: 0.12, metalness: 0.78 }));
  const goldMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd4a02c, roughness: 0.32, metalness: 0.72 }));
  const brickMat = trackMat(new THREE.MeshStandardMaterial({ map: makeBrickTex(textures), roughness: 0.85 }));
  const helipadMat = trackMat(new THREE.MeshStandardMaterial({ map: makeHelipadTex(textures), roughness: 0.8 }));
  const pitchMat = trackMat(new THREE.MeshStandardMaterial({ map: makePitchTex(textures), roughness: 0.9 }));

  const beaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff2b2b }));
  beacons.push(beaconMat);
  const floodBulbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff7dc),
      emissiveIntensity: 0.25,
    })
  );
  floodlightBulbs.push(floodBulbMat);

  // Reusable small vehicle helpers
  const busBodyGeo = trackGeo(new THREE.BoxGeometry(2.55, 2.75, 10.6));
  const busWinGeo = trackGeo(new THREE.BoxGeometry(2.6, 0.9, 9.2));
  const beaconGeo = trackGeo(new THREE.SphereGeometry(0.9, 8, 8));

  const addBus = (parent: THREE.Group, x: number, y: number, z: number, yaw: number, mat: THREE.Material) => {
    const bg = new THREE.Group();
    bg.position.set(x, y, z);
    bg.rotation.y = yaw;
    const b = new THREE.Mesh(busBodyGeo, mat);
    b.position.y = 1.6;
    const w = new THREE.Mesh(busWinGeo, glassDarkMat);
    w.position.y = 2.0;
    bg.add(b, w);
    parent.add(bg);
  };

  // Helper: green highway board on a mast past the kerb, over the lanes of those who drive towards `dir`
  const addHighwayBoard = (s: number, dir: 1 | -1, label: string) => {
    const { g } = placeAlongSpline(spline, s, ROAD_CENTRE_M, 0, dir === 1 ? 0 : Math.PI);
    // Vehicles keep left, which is +X here once the group looks their way
    const half = roadHalfAt(s);
    const w = Math.min(7.4, half - 1.4);
    const [x, y, mast] = [1.8 + w / 2, 6.3, half + 1.1];
    const sign = makeSignMat({ bg: '#0b6623', fg: '#ffffff', title: label, w: 768, h: 128, border: '#f8fafc' }, 0.08, 0.85);
    sign.side = THREE.FrontSide;
    const plane = trackGeo(new THREE.PlaneGeometry(w, w / 6));
    const board = new THREE.Mesh(plane, sign);
    board.position.set(x, y, -0.12);
    board.rotation.y = Math.PI;
    // Bare metal behind, so that traffic the other way does not see mirrored text
    const back = new THREE.Mesh(plane, steelMat);
    back.position.set(x, y, -0.09);
    const post = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, y + 0.4, 0.28)), steelMat);
    post.position.set(mast, (y + 0.4) / 2, 0.06);
    const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(mast - 1.8, 0.2, 0.16)), steelMat);
    arm.position.set((mast + 1.8) / 2, y, 0.06);
    g.add(board, back, post, arm);
    group.add(g);
  };

  // Helper: end wall and red lamps behind the buffer stops (the stops themselves come with the track)
  const addTerminusEnd = (sPos: number, dirSign: 1 | -1) => {
    const pose = spline.sampleAt(sPos);
    const tc = spline.getTrackCentreAt(sPos);
    const bg = new THREE.Group();
    bg.position.set(pose.x, pose.y, pose.z);
    bg.rotation.y = pose.yaw;
    const stopLampMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: new THREE.Color(0xff1111), emissiveIntensity: 1.6 })
    );
    glowMaterials.push({ mat: stopLampMat, day: 1.4, monsoon: 2.8, night: 4.5 });
    const lampGeo = trackGeo(new THREE.SphereGeometry(0.11, 10, 8));
    for (const tx of [0, tc]) {
      const lamp = new THREE.Mesh(lampGeo, stopLampMat);
      lamp.position.set(tx, 1.75, -dirSign * 0.42);
      bg.add(lamp);
    }
    const abut = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.0, 2.2, 1.3)), concreteMat);
    abut.position.set(tc * 0.5, 0.95, -dirSign * 1.1);
    bg.add(abut);
    group.add(bg);
  };

  // =========================================================================
  // #1 Aluva: dead end of the line and the footbridge over the highway
  // =========================================================================
  const aluva = buildAluva(spline);
  group.add(...aluva.groups);

  // =========================================================================
  // #2 Highway board (s = 205m)
  // =========================================================================
  addHighwayBoard(205, -1, 'NH 544  ↑ ANGAMALY');

  // #3 Muttom Yard & Depot is built by src/world/depot.ts (mounted in main.ts)

  // =========================================================================
  // #4 Kalamassery Industrial Warehouse (s = 7180m, west/right; HMT itself sits far inland off the line)
  // =========================================================================
  {
    const { g: gw } = placeAlongSpline(spline, 7180, 92, 0);
    const wh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(36, 9.5, 78)), steelMat);
    wh.position.y = 4.75;
    gw.add(wh);
    const contMat1 = trackMat(new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.6 }));
    const contMat2 = trackMat(new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.6 }));
    const contGeo = trackGeo(new THREE.BoxGeometry(2.6, 2.8, 12));
    for (let ci = 0; ci < 4; ci++) {
      const cm = new THREE.Mesh(contGeo, ci % 2 === 0 ? contMat1 : contMat2);
      cm.position.set(-21, 1.4, -22 + ci * 14);
      gw.add(cm);
    }
    group.add(gw);
  }

  // =========================================================================
  // #5 CUSAT Campus Gate & Academic Blocks (s = 8200m, east/left)
  // =========================================================================
  {
    const { g } = placeAlongSpline(spline, 8210, -40, 0);
    // Grand entrance arch
    const colGeo = trackGeo(new THREE.BoxGeometry(2.2, 10.5, 2.2));
    const c1 = new THREE.Mesh(colGeo, creamWallMat);
    c1.position.set(-16, 5.25, -10);
    const c2 = new THREE.Mesh(colGeo, creamWallMat);
    c2.position.set(-16, 5.25, 10);
    const beam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.8, 3.4, 24)), whiteWallMat);
    beam.position.set(-16, 10.4, 0);
    const cusatSign = makeSignMat({ bg: '#0e3766', fg: '#facc15', title: 'CUSAT', subtitle: 'COCHIN UNIVERSITY OF SCIENCE & TECHNOLOGY', w: 1024, h: 176, border: '#facc15' });
    const sFace = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(21, 3.4)), cusatSign);
    sFace.position.set(-17.5, 10.4, 0);
    sFace.rotation.y = -Math.PI / 2;
    // Academic heritage block behind gate with sloped Kerala tile roof
    const bldg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(26, 14, 52)), creamWallMat);
    bldg.position.set(8, 7, 0);
    const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(28, 6.2, 4)), tileRoofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(0.75, 1, 1.48);
    roof.position.set(8, 17, 0);
    g.add(c1, c2, beam, sFace, bldg, roof);
    group.add(g);
  }

  // #6 LuLu Mall and its skywalk, #13 Seematti and Pothys at Kaloor
  const malls = buildMalls(spline);
  group.add(...malls.groups);
  // Ginger, Njalakam Juma Masjid, Kinder Hospital, ibis, Centre Square Mall, Malayala Manorama
  const brands = buildBrandSites(spline);
  group.add(...brands.groups);
  // The other named places: Aluva to CUSAT, Panampilly Nagar, GCDA with Samridhi, and the Vyttila flyover
  const blue = buildBlueSites(spline);
  const flyover = buildVyttilaFlyover();
  // The junction of NH 66 and NH 544 with its own flyover
  const edappally = buildEdappallyJunction(spline);
  group.add(...blue.groups, ...flyover.groups, ...edappally.groups);

  // =========================================================================
  // #7 Edappally: signs before the junction of NH 66 and NH 544 (s = 10940m)
  // =========================================================================
  addHighwayBoard(10712, 1, 'NH 544  EDAPPALLY');

  // =========================================================================
  // #8 Changampuzha Park & Cultural Complex (s = 12160m, west/right)
  // =========================================================================
  {
    const { g } = placeAlongSpline(spline, 12170, 46, 0);
    const lawn = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(54, 88)), pitchMat);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.y = 0.13;
    // Traditional Kerala octagonal terracotta pavilion
    const stageBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(8, 8.8, 1.3, 8)), creamWallMat);
    stageBase.position.set(0, 0.65, 0);
    const stageRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(11.5, 4.8, 8)), tileRoofMat);
    stageRoof.position.set(0, 7.6, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const pil = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.32, 4.4, 8)), whiteWallMat);
      pil.position.set(Math.cos(a) * 6.5, 3.3, Math.sin(a) * 6.5);
      g.add(pil);
    }
    // Stepped open-air amphitheater rings
    for (let r = 0; r < 3; r++) {
      const step = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(14 + r * 3.2, 14 + r * 3.2, 0.65 + r * 0.65, 16, 1, false, Math.PI * 0.15, Math.PI * 0.7)),
        concreteMat
      );
      step.position.set(0, 0.32 + r * 0.32, 0);
      g.add(step);
    }
    const cSign = makeSignMat({ bg: '#4a1d1f', fg: '#fde68a', title: 'CHANGAMPUZHA PARK', subtitle: 'ചങ്ങമ്പുഴ സാംസ്കാരിക കേന്ദ്രം', w: 768, h: 150, border: '#f59e0b' });
    const cs = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(14, 2.7)), cSign);
    cs.position.set(18, 4.2, 0);
    cs.rotation.y = Math.PI / 2;
    g.add(lawn, stageBase, stageRoof, cs);
    group.add(g);
  }

  // =========================================================================
  // #9 Palarivattom: board for the flyover of NH 66 (s = 13000m)
  // =========================================================================
  {
    addHighwayBoard(12890, 1, 'NH 66  PALARIVATTOM');
  }

  // =========================================================================
  // #10 Jawaharlal Nehru International Stadium (Kaloor), at its mapped place 265 m from the line
  // =========================================================================
  const jlnY = stadiumGround(groundAt);
  group.add(buildJlnStadium({ dark: concreteDarkMat, steel: steelMat, bulbs: floodBulbMat }, jlnY, trackGeo, trackMat));
  const jlnRound = buildJlnRound(jlnY, groundAt);
  group.add(...jlnRound.groups);

  // =========================================================================
  // #12 Lisie Hospital Campus (s = 16100m, west/right off Banerji Road)
  // =========================================================================
  {
    const { g } = placeAlongSpline(spline, 16105, 56, 0);
    const hGlass = makeCurtainWallTex('#d8e6ef', '#7ba4bd', '#ffffff', 10, 8, 808, textures, false);
    const hMat = trackMat(new THREE.MeshStandardMaterial({ map: hGlass, roughness: 0.4 }));
    const mainW = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(36, 36, 62)), hMat);
    mainW.position.y = 18;
    const wing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(26, 26, 24)), whiteWallMat);
    wing.position.set(16, 13, 18);
    const hSign = makeSignMat({ bg: '#ffffff', fg: '#0c4a6e', accent: '#dc2626', title: '✚  LISIE HOSPITAL', subtitle: 'ERNAKULAM · KOCHI', w: 1024, h: 192, border: '#0c4a6e' }, 0.14, 1.25);
    const hs = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(24, 4.4)), hSign);
    hs.position.set(18.3, 33, 0);
    hs.rotation.y = Math.PI / 2;
    g.add(mainW, wing, hs);
    group.add(g);
  }

  // =========================================================================
  // #14 MG Road — The Chennai Silks (west) (s = 17560m)
  // =========================================================================
  {
    const cGlass = makeCurtainWallTex('#254b6e', '#e2e8f0', '#e0f2fe', 8, 7, 1010, textures, false);
    const cMat = trackMat(new THREE.MeshStandardMaterial({ map: cGlass, roughness: 0.16, metalness: 0.65 }));
    // The Chennai Silks (west/right) + glass skybridge edge
    const { g: gw } = placeAlongSpline(spline, 17560, 46, 0);
    const silks = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(30, 26, 54)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xfde2e4, roughness: 0.45 }))
    );
    silks.position.y = 13;
    const goldBand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(30.6, 2.2, 54.6)), goldMat);
    goldBand.position.y = 24.5;
    const tcsSign = makeSignMat({ bg: '#831843', fg: '#fde047', title: 'THE CHENNAI SILKS', subtitle: 'MG ROAD FLAGSHIP', w: 1024, h: 180, border: '#fde047' }, 0.24, 1.5);
    const tf = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(28, 5.2)), tcsSign);
    tf.position.set(15.4, 21.5, 0);
    tf.rotation.y = Math.PI / 2;
    const bridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(16, 2.8, 4.2)), cMat);
    bridge.position.set(22, 13.6, 0);
    gw.add(silks, goldBand, tf, bridge);
    group.add(gw);
  }

  // =========================================================================
  // #15 Maharaja's College Ground & Heritage Campus (s = 18125m, west/right)
  // =========================================================================
  {
    const { g } = placeAlongSpline(spline, 18100, 86, 0);
    const field = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(110, 128)), pitchMat);
    field.rotation.x = -Math.PI / 2;
    field.position.y = 0.13;
    // Colonial red-brick heritage academic blocks with terracotta hip roofs along back edge
    for (const bz of [-42, 42]) {
      const hall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22, 11.5, 42)), brickMat);
      hall.position.set(-40, 5.75, bz);
      const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(24, 5.6, 4)), tileRoofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(0.75, 1, 1.4);
      roof.position.set(-40, 14.2, bz);
      g.add(hall, roof);
    }
    const mhSign = makeSignMat({ bg: '#7c2d12', fg: '#fef3c7', title: "MAHARAJA'S COLLEGE", subtitle: 'HERITAGE CAMPUS · EST. 1875', w: 1024, h: 176, border: '#fde68a' });
    const ms = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(24, 4.1)), mhSign);
    ms.position.set(50, 5.2, 0);
    ms.rotation.y = Math.PI / 2;
    g.add(field, ms);
    group.add(g);
  }

  // =========================================================================
  // #18 Vyttila Mobility Hub, Water Metro Jetty (s = 22580m, east/left — HERO!)
  // =========================================================================
  {
    const { g } = placeAlongSpline(spline, 22590, -82, 0);
    const pad = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(92, 128)), asphaltMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.17;
    // Arched wave-roof bus terminal bays
    const hubHall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(36, 9, 98)), concreteMat);
    hubHall.position.set(16, 4.5, 0);
    const archRoof = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(20, 20, 104, 18, 1, false, 0, Math.PI)), steelMat);
    archRoof.rotation.z = Math.PI / 2;
    archRoof.rotation.y = Math.PI / 2;
    archRoof.scale.set(0.32, 1, 1);
    archRoof.position.set(16, 9.4, 0);
    const hSign = makeSignMat({ bg: '#0c4a6e', fg: '#ffffff', accent: '#10b981', title: 'VYTTILA MOBILITY HUB', subtitle: 'വൈറ്റില മൊബിലിറ്റി ഹബ്', w: 1024, h: 192 });
    const hs = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(34, 6.2)), hSign);
    hs.position.set(-2.4, 8.8, 0);
    hs.rotation.y = -Math.PI / 2;
    g.add(pad, hubHall, archRoof, hs);

    // 14 parked red/yellow KSRTC & green/blue private buses!
    for (let i = 0; i < 14; i++) {
      const col = i < 7 ? -22 : -8;
      const row = -48 + (i % 7) * 16;
      const mat = i % 3 === 0 ? ksrtcRedMat : i % 3 === 1 ? ksrtcYellowMat : i % 2 === 0 ? privGreenMat : privBlueMat;
      addBus(g, col, 0.2, row, 0.48, mat);
    }

    // The Water Metro jetty, its canal and boats
    jetty = buildVyttilaJetty(makeSignMat({ bg: '#006f78', fg: '#ffffff', title: 'KOCHI WATER METRO', subtitle: 'VYTTILA TERMINAL', w: 768, h: 150 }));
    g.add(jetty.group);
    group.add(g);
  }

  // =========================================================================
  // #19 Kaniyampuzha River Bridge & Pettah Crossing (s = 24840m)
  // =========================================================================
  {
    const { g, poseY } = placeAlongSpline(spline, 24830, ROAD_CENTRE_M, 0);
    const rSign = makeSignMat({ bg: '#0f4c5c', fg: '#e0f2fe', title: 'KANIYAMPUZHA RIVER', subtitle: 'കണിയാമ്പുഴ പുഴ', w: 768, h: 140 });
    const rs = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(10, 1.8)), rSign);
    rs.position.set(-6.2, poseY - 0.6, 0);
    rs.rotation.y = -Math.PI / 2;
    // Parallel steel truss suburban railway bridge beside the metro viaduct
    const truss = new GeoBatch();
    const PANEL = 92 / 12;
    const pt = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    for (const x of [-3.3, 3.3]) {
      for (const y of [-2.5, 2.5]) truss.box('steel', 0.42, 0.42, 92, at(x, y, 0));
      for (let i = 0; i <= 12; i++) {
        const z = -46 + i * PANEL;
        truss.box('steel', 0.3, 5, 0.3, at(x, 0, z));
        if (i < 12) truss.beam('steel', pt(x, i < 6 ? 2.5 : -2.5, z), pt(x, i < 6 ? -2.5 : 2.5, z + PANEL), 0.24, 0.24);
      }
    }
    for (let i = 0; i <= 12; i++) truss.box('steel', 6.6, 0.26, 0.26, at(0, 2.5, -46 + i * PANEL));
    const rTruss = new THREE.Mesh(trackGeo(truss.geometries().get('steel')!), steelMat);
    rTruss.position.set(36, 4.2, 0);
    const rDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.6, 1.1, 96)), concreteDarkMat);
    rDeck.position.set(36, 1.6, 0);
    g.add(rs, rTruss, rDeck);
    group.add(g);
  }

  // =========================================================================
  // #20 Choice Paradise (Choice Towers) — 40-Story 137 m Skyscraper (s = 27335m, NE/left — HERO!)
  // =========================================================================
  {
    const { g } = placeAlongSpline(spline, 27340, -66, 0);
    const cpTex = makeCurtainWallTex('#d8e1e8', '#7e90a0', '#fff7d6', 6, 30, 1212, textures, false);
    const cpEmit = makeCurtainWallTex('#000000', '#000000', '#fff7d6', 6, 30, 1212, textures, true);
    const cpMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: cpTex,
        emissiveMap: cpEmit,
        emissive: new THREE.Color(0xffe9b0),
        emissiveIntensity: 0.14,
        roughness: 0.2,
        metalness: 0.56,
      })
    );
    glowMaterials.push({ mat: cpMat, day: 0.12, monsoon: 0.72, night: 1.55 });

    const podium = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(36, 12, 32)), whiteWallMat);
    podium.position.y = 6;
    const shaft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(27, 118, 24)), cpMat);
    shaft.position.y = 71;
    // Distinctive stepped crown reaching 137 m!
    const crown1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(21, 5.5, 19)), whiteWallMat);
    crown1.position.y = 132.5;
    const crown2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14, 3.2, 13)), tealMat);
    crown2.position.y = 136.5;
    const heli = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(7.2, 7.2, 0.35, 18)), helipadMat);
    heli.position.y = 138.3;
    const cpBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    cpBeacon.position.set(0, 140.2, 0);
    const cpSign = makeSignMat({ bg: '#0b2545', fg: '#ffffff', accent: '#38bdf8', title: 'CHOICE PARADISE', subtitle: '40 FLOORS · 137 m', w: 768, h: 160 }, 0.25, 1.65);
    const cps = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(24, 4.8)), cpSign);
    cps.position.set(-13.8, 126, 0);
    cps.rotation.y = -Math.PI / 2;
    g.add(podium, shaft, crown1, crown2, heli, cpBeacon, cps);
    group.add(g);
  }

  // =========================================================================
  // #22 Tripunithura Terminal — Kerala Heritage Roof & Southern Buffer (s = 27918m)
  // =========================================================================
  {
    addTerminusEnd(spline.totalLengthM - 1.5, -1);
    const { g, poseY } = placeAlongSpline(spline, 27895, -1.85, 0);
    // Terracotta hipped roofs in the Kerala manner on two wings, one each side, clear of the platforms
    const hip = (w: number, l: number, h: number): THREE.BufferGeometry => {
      const [x, z, r] = [w / 2, l / 2, l / 2 - w / 2];
      const v = {
        a: [-x, 0, -z], b: [x, 0, -z], c: [x, 0, z], d: [-x, 0, z],
        m: [0, h, -r], n: [0, h, r],
      };
      const faces = [v.a, v.m, v.b, v.c, v.n, v.d, v.b, v.m, v.n, v.b, v.n, v.c, v.d, v.n, v.m, v.d, v.m, v.a];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(faces.flat(), 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(faces.flatMap(([px, py, pz]) => [pz / 4, (px + py) / 4]), 2));
      geo.computeVertexNormals();
      return geo;
    };
    const roofGeo = trackGeo(hip(8.6, 61, 3.4));
    const wallGeo = trackGeo(new THREE.BoxGeometry(6.5, 6.2, 58));
    const bandGeo = trackGeo(new THREE.BoxGeometry(6.8, 0.4, 58.4));
    const pierGeo = trackGeo(new THREE.BoxGeometry(0.9, poseY - 4.6, 0.9));
    for (const sx of [-14.2, 14.2]) {
      const wing = new THREE.Mesh(wallGeo, creamWallMat);
      wing.position.set(sx, poseY - 1.5, -19);
      const roof = new THREE.Mesh(roofGeo, tileRoofMat);
      roof.position.set(sx, poseY + 1.75, -19);
      const goldBand = new THREE.Mesh(bandGeo, goldMat);
      goldBand.position.set(sx, poseY + 1.4, -19);
      g.add(wing, roof, goldBand);
      for (const z of [-46, -28, -10, 8]) {
        const pier = new THREE.Mesh(pierGeo, creamWallMat);
        pier.position.set(sx, (poseY - 4.6) / 2, z);
        g.add(pier);
      }
    }
    const postGeo = trackGeo(new THREE.BoxGeometry(0.4, poseY + 8, 0.4));
    for (const x of [-8, 8]) {
      const post = new THREE.Mesh(postGeo, steelMat);
      post.position.set(x, (poseY + 8) / 2, 18.4);
      g.add(post);
    }
    const tSign = makeSignMat(
      { bg: '#6b1d28', fg: '#fde68a', title: 'TRIPUNITHURA TERMINAL', subtitle: 'തൃപ്പൂണിത്തുറ ടെർമിനൽ · ROYAL HERITAGE', w: 1024, h: 192, border: '#f59e0b' },
      0.16,
      1.35
    );
    const ts = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(18, 3.3)), tSign);
    ts.position.set(0, poseY + 6.4, 18);
    ts.rotation.y = Math.PI;
    g.add(ts);
    group.add(g);
  }

  function setWeather(mode: WeatherMode, wet = rainOf(mode)): void {
    malls.setWeather(mode, wet);
    jetty.setWeather(mode, wet);
    brands.setWeather(mode, wet);
    blue.setWeather(mode, wet);
    flyover.setWeather(mode, wet);
    edappally.setWeather(mode, wet);
    aluva.setWeather(mode, wet);
    jlnRound.setWeather(mode, wet);
    for (const g of glowMaterials) {
      g.mat.emissiveIntensity = byWeather(mode, wet, g.day, g.monsoon, g.night);
    }
    for (const fb of floodlightBulbs) {
      fb.emissiveIntensity = byWeather(mode, wet, 0.25, 2.4, 4.8);
    }
  }

  // Each landmark is shown from as far away as its height makes it worth seeing
  const box = new THREE.Box3();
  group.updateMatrixWorld(true);
  const reach = group.children.map((o) => {
    box.setFromObject(o);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    return { o, x: c.x, z: c.z, d: 800 + size.y * 14 + Math.max(size.x, size.z) / 2 };
  });

  let aluvaOpen = false;
  const aluvaDeadEnd = aluva.groups.find((o) => o.name === 'aluva-dead-end') ?? aluva.groups[0];

  function update(elapsedSec: number, eye: THREE.Vector3): void {
    for (const r of reach) {
      r.o.visible = !(aluvaOpen && r.o === aluvaDeadEnd) && Math.hypot(eye.x - r.x, eye.z - r.z) < r.d;
    }
    jlnRound.update(eye);
    blue.update(elapsedSec);
    flyover.update(elapsedSec, eye);
    edappally.update(elapsedSec, eye);
    // Aviation red obstruction beacon pulse
    const pulse = 0.55 + 0.45 * Math.sin(elapsedSec * 4.2);
    beaconMat.color.setRGB(pulse > 0.7 ? 1 : 0.35, 0.08, 0.08);
    jetty.update(elapsedSec);
  }

  function dispose(): void {
    jetty.dispose();
    malls.dispose();
    jlnRound.dispose();
    brands.dispose();
    blue.dispose();
    flyover.dispose();
    edappally.dispose();
    aluva.dispose();
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  }

  return {
    group,
    jetty,
    exclusionZones,
    setWeather,
    setAluvaOpen: (open) => {
      aluvaOpen = open;
      if (aluvaDeadEnd) aluvaDeadEnd.visible = !open;
    },
    update,
    addDiners: jlnRound.addDiners,
    dispose,
  };
}
