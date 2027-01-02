// SPDX-License-Identifier: GPL-3.0-or-later
import { mallZones } from './malls';
import { aluvaZones } from './aluva';
import { blueZones } from './blueSites';
import { brandZones } from './brandSites';
import { flyoverZones } from './vyttilaFlyover';
import * as THREE from 'three';
import type { TrackSpline } from '../sim/spline';
import type { StationData, WeatherMode } from '../types';
import { SOUTH_TURN, TRUSS_BRIDGE, platformZone } from './corridor';
import { GeoBatch, at, canvasTexture, frameAt, ribbonSteps, seededRandom, type PathLike, type Profile } from './geoKit';
import { MEDIAN_HALF_M, NO_ROAD, RAIL_BRIDGES, SERVICE_STRETCH, hasRoad, onRoadBridge, roadHalfAt, type RoadBridge } from './roadPlan';
import { BRIDGE_COLUMNS, BRIDGE_DEPTH_M, COLUMN_RIGHT_M, PARAPET_M, bridgeRoad } from './roadBridges';
import { OVERBRIDGE, OVERBRIDGE_PIERS, overbridge } from './southRoad';
import { byWeather, mix, rainOf } from '../sim/weather';
import { asphalt } from './asphalt';

/**
 * Everything built beside the road under the viaduct: kerbs, footpaths, shopfronts, overhead
 * wires and billboards, plus set pieces modelled on the real places: the road flyover under the steel
 * bridge before Thrippunithura, the buildings round the turn before Ernakulam South, and S. A. Road's
 * bridge over the railway behind that station.
 * All shop names and advertisements are invented.
 */

export interface StreetBuilding {
  sApprox: number;
  h: number;
  flat: number[];
}

export interface Streetscape {
  /** Kerbs, footpaths, wires, billboards and shopfronts of one stretch of road. */
  dress: (from: number, to: number, buildings: StreetBuilding[], blocked: (x: number, z: number, r: number) => boolean) => THREE.Group;
  /** The two set pieces; always in the scene, shown when near. */
  group: THREE.Group;
  update: (worldS: number) => void;
  setWeather: (mode: WeatherMode, wet?: number) => void;
  dispose: () => void;
}

export interface Circle {
  x: number;
  z: number;
  r: number;
}

const ATLAS_W = 2048;
const ATLAS_H = 1024;

const SHOPS: Array<[string, string, string]> = [
  ['ബേക്കറി  BAKERY', '#c2261f', '#fff4d0'],
  ['TEXTILES  ടെക്സ്റ്റൈൽസ്', '#6d1b4f', '#ffe9a8'],
  ['MEDICALS  മെഡിക്കൽസ്', '#0b7a3e', '#ffffff'],
  ['HOTEL · MEALS READY', '#f2c21b', '#8a1410'],
  ['MOBILES & SERVICE', '#1457b8', '#ffffff'],
  ['GOLD & DIAMONDS', '#4b1220', '#e9c46a'],
  ['FOOTWEAR', '#f4f1ea', '#b3201c'],
  ['OPTICALS', '#0f8ea6', '#ffffff'],
  ['SUPERMARKET  സൂപ്പർമാർക്കറ്റ്', '#e2571e', '#ffffff'],
  ['TYRES · BATTERIES', '#16181c', '#ffd21f'],
  ['ELECTRICALS', '#f7f7f2', '#1b3f8b'],
  ['FURNITURE  ഫർണിച്ചർ', '#5b3a1e', '#ffeccb'],
  ['TAILORING', '#28706b', '#ffffff'],
  ['HARDWARE · PAINTS', '#f0a81c', '#1d1d1d'],
  ['BOOKS & STATIONERY', '#23356f', '#ffe27a'],
  ['ചായക്കട  TEA · SNACKS', '#176b43', '#fff3b8'],
  ['BEAUTY PARLOUR', '#d6438a', '#ffffff'],
  ['TOURS & TRAVELS', '#0c69a8', '#fff04d'],
  ['FRUITS  പഴം പച്ചക്കറി', '#3c8c2a', '#ffffff'],
  ['HOME APPLIANCES', '#a11622', '#ffffff'],
];

function makeAtlas(): THREE.CanvasTexture {
  return canvasTexture(ATLAS_W, ATLAS_H, (ctx) => {
    const r = seededRandom(41);
    const font = (px: number, w = 800) => `${w} ${px}px Inter, "Noto Sans Malayalam", "Malayalam Sangam MN", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    SHOPS.forEach(([name, bg, fg], i) => {
      const x = (i % 2) * 512;
      const y = Math.floor(i / 2) * 64;
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, 512, 64);
      ctx.fillStyle = fg;
      ctx.font = font(34);
      const k = Math.min(1, 470 / ctx.measureText(name).width);
      ctx.font = font(34 * k);
      ctx.fillText(name, x + 256, y + 33);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 2, y + 2, 508, 60);
    });
    // Shop interiors and shutters, 256 x 192 each
    for (let i = 0; i < 4; i++) {
      const x = i * 256;
      const y = 640;
      if (i === 3) {
        ctx.fillStyle = '#7f8b90';
        ctx.fillRect(x, y, 256, 192);
        for (let k = 0; k < 192; k += 8) {
          ctx.fillStyle = 'rgba(25,32,38,0.4)';
          ctx.fillRect(x, y + k, 256, 2);
          ctx.fillStyle = 'rgba(255,255,255,0.16)';
          ctx.fillRect(x, y + k + 3, 256, 2);
        }
      } else {
        const g = ctx.createLinearGradient(0, y, 0, y + 192);
        g.addColorStop(0, ['#e8d9a8', '#cfe3ea', '#f0e2c6'][i]);
        g.addColorStop(1, ['#4a3a24', '#24353f', '#3f2d20'][i]);
        ctx.fillStyle = g;
        ctx.fillRect(x, y, 256, 192);
        for (let row = 0; row < 4; row++) {
          ctx.fillStyle = 'rgba(40,28,18,0.7)';
          ctx.fillRect(x + 10, y + 46 + row * 32, 236, 3);
          for (let k = 0; k < 18; k++) {
            ctx.fillStyle = `hsl(${Math.floor(r() * 50 + (r() < 0.3 ? 190 : 8))},${18 + r() * 30}%,${28 + r() * 34}%)`;
            const h = 10 + r() * 16;
            ctx.fillRect(x + 12 + k * 13, y + 46 + row * 32 - h, 10, h);
          }
        }
        ctx.fillStyle = 'rgba(20,24,28,0.95)';
        for (const bx of [0, 124, 248]) ctx.fillRect(x + bx, y, 8, 192);
        ctx.fillRect(x, y, 256, 8);
      }
      ctx.fillStyle = 'rgba(30,26,22,0.6)';
      ctx.fillRect(x, y + 180, 256, 12);
    }
    // Four invented advertisements, 1024 x 256 of artwork each
    const ads: Array<[string, string, string, string, string]> = [
      ['#0a3a6b', '#2fa3d8', '#ffffff', 'Monsoon Sale', 'everything for the rains'],
      ['#7a1030', '#e0518a', '#ffe6a3', 'Onam Collection', 'silks · settu mundu'],
      ['#0d5a3a', '#8bc34a', '#ffffff', 'Backwater Homes', 'riverside apartments'],
      ['#f2a900', '#fff1b8', '#5a2a00', 'Filter Coffee', 'freshly ground, every morning'],
    ];
    ads.forEach(([a, b, fg, title, sub], i) => {
      const y = i * 256;
      const g = ctx.createLinearGradient(1024, y, 2048, y + 256);
      g.addColorStop(0, a);
      g.addColorStop(1, b);
      ctx.fillStyle = g;
      ctx.fillRect(1024, y, 1024, 256);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      for (let k = 0; k < 6; k++) {
        ctx.beginPath();
        ctx.arc(1760 + r() * 240, y + r() * 256, 30 + r() * 80, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = fg;
      ctx.textAlign = 'left';
      ctx.font = font(92, 900);
      ctx.fillText(title, 1074, y + 104);
      ctx.font = font(44, 600);
      ctx.fillText(sub, 1078, y + 190);
      ctx.textAlign = 'center';
    });
  });
}

interface FacadeStyle {
  wall: string;
  glass: string;
  trim: string;
  /** How a 6 m by 3.4 m bay is drawn. */
  look: 'windows' | 'balcony' | 'glass' | 'hex' | 'panels';
}

function facadeTexture(st: FacadeStyle, night: boolean, seed: number): THREE.CanvasTexture {
  // Four bays by four floors
  const t = canvasTexture(512, 512, (ctx) => {
    const r = seededRandom(seed);
    ctx.fillStyle = night ? '#000' : st.wall;
    ctx.fillRect(0, 0, 512, 512);
    for (let f = 0; f < 4; f++) {
      for (let b = 0; b < 4; b++) {
        const x = b * 128;
        const y = f * 128;
        const on = r() < 0.55;
        const lit = night ? (on ? ['#ffdf9e', '#fff1cf', '#cfe6ff'][Math.floor(r() * 3)] : '#000') : st.glass;
        const pane = (px: number, py: number, w: number, h: number) => {
          ctx.fillStyle = lit;
          ctx.fillRect(x + px, y + py, w, h);
          if (night) return;
          ctx.fillStyle = 'rgba(255,255,255,0.16)';
          ctx.beginPath();
          ctx.moveTo(x + px, y + py + h);
          ctx.lineTo(x + px + w * 0.55, y + py);
          ctx.lineTo(x + px + w * 0.8, y + py);
          ctx.lineTo(x + px + w * 0.25, y + py + h);
          ctx.fill();
          ctx.strokeStyle = 'rgba(20,24,28,0.75)';
          ctx.lineWidth = 2;
          ctx.strokeRect(x + px, y + py, w, h);
          ctx.beginPath();
          ctx.moveTo(x + px + w / 2, y + py);
          ctx.lineTo(x + px + w / 2, y + py + h);
          ctx.stroke();
        };
        const trim = (px: number, py: number, w: number, h: number) => {
          if (night) return;
          ctx.fillStyle = st.trim;
          ctx.fillRect(x + px, y + py, w, h);
        };
        if (st.look === 'windows') {
          pane(16, 34, 40, 54);
          pane(72, 34, 40, 54);
          trim(8, 26, 112, 7);
          trim(0, 118, 128, 8);
        } else if (st.look === 'balcony') {
          if (!night) {
            ctx.fillStyle = 'rgba(40,44,48,0.4)';
            ctx.fillRect(x + 8, y + 18, 112, 96);
          }
          pane(20, 28, 48, 82);
          pane(82, 36, 28, 44);
          trim(4, 74, 120, 5);
          if (!night) for (let k = 0; k < 15; k++) ctx.fillRect(x + 6 + k * 8, y + 78, 2, 36);
          trim(0, 112, 128, 12);
        } else if (st.look === 'glass') {
          pane(2, 2, 60, 122);
          pane(66, 2, 60, 122);
          trim(0, 104, 128, 8);
        } else if (st.look === 'panels') {
          if (!night) {
            ctx.strokeStyle = 'rgba(0,0,0,0.4)';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, 64, 128);
            ctx.strokeRect(x + 64, y, 64, 128);
          }
          if (b % 2 === 0) pane(12, 40, 104, 44);
        } else {
          // Hexagon screen
          ctx.strokeStyle = night ? 'rgba(255,214,140,0.8)' : st.trim;
          ctx.lineWidth = night ? 2 : 4;
          for (const [hx, hy] of [[32, 32], [96, 32], [0, 96], [64, 96], [128, 96]]) {
            ctx.beginPath();
            for (let k = 0; k <= 6; k++) {
              const a = (k * Math.PI) / 3 + Math.PI / 6;
              ctx.lineTo(x + hx + Math.cos(a) * 36, y + hy + Math.sin(a) * 41);
            }
            ctx.stroke();
          }
        }
      }
    }
  }, true);
  t.repeat.set(1 / 24, 1 / 13.6);
  return t;
}

/** Circles kept clear of mapped buildings and trees so the set pieces have room. */
export function setPieceZones(spline: TrackSpline): Circle[] {
  const out: Circle[] = SOUTH_BUILDINGS.map((b) => {
    const p = spline.sampleAt(b.s);
    return { x: p.x + p.rx * b.right, z: p.z + p.rz * b.right, r: Math.hypot(b.w, b.d) / 2 + 3 };
  });
  for (let k = -10; k <= 10; k++) {
    const p = flyoverPoint(FLYOVER.length / 2 + k * 15);
    out.push({ x: p.x, z: p.z, r: 11 });
  }
  for (const b of BRIDGE_BUILDINGS) out.push({ x: b.x, z: b.z, r: Math.hypot(b.w, b.d) / 2 + 3 });
  return out;
}

// --- Set piece 1: the turn before Ernakulam South ----------------------------------------------------

interface Block {
  w: number;
  d: number;
  h: number;
  style: number;
}

const STYLES: FacadeStyle[] = [
  { wall: '#5e1826', glass: '#2b1a20', trim: '#c79a4a', look: 'panels' }, // maroon jewellery store
  { wall: '#c3c6c8', glass: '#8f979c', trim: '#6e767b', look: 'hex' }, // its grey hexagon tower
  { wall: '#3a3e43', glass: '#1c2a35', trim: '#8c9196', look: 'panels' }, // dark grey showroom
  { wall: '#eef0ef', glass: '#2f6fae', trim: '#cfd5d8', look: 'windows' }, // white, blue windows
  { wall: '#f1eee6', glass: '#33424c', trim: '#7c3423', look: 'windows' }, // hotel, red-brown trim
  { wall: '#e9b9bd', glass: '#33424c', trim: '#ffffff', look: 'balcony' }, // pink and white
  { wall: '#e9dcb9', glass: '#3a3d3a', trim: '#b99b5c', look: 'windows' }, // cream lodge
  { wall: '#f4f4f0', glass: '#31424b', trim: '#c9ccca', look: 'balcony' }, // white block with balconies
  { wall: '#dccbb0', glass: '#2f3d46', trim: '#86583c', look: 'balcony' }, // cream and brown towers
  { wall: '#20445f', glass: '#2d6a94', trim: '#9db6c4', look: 'glass' }, // blue glass offices
];

/** `right` is metres to the right of the driving track; the outside of the bend is to the right. */
const SOUTH_BUILDINGS: Array<Block & { s: number; right: number; sign?: number; roofSign?: boolean }> = [
  { s: 18655, right: 31, w: 24, d: 20, h: 17, style: 0, sign: 5 },
  { s: 18676, right: 35, w: 10, d: 12, h: 31, style: 1 },
  { s: 18702, right: 31, w: 27, d: 20, h: 21, style: 2, sign: 19 },
  { s: 18742, right: 33, w: 24, d: 22, h: 28, style: 3, sign: 7 },
  { s: 18781, right: 32, w: 26, d: 20, h: 18, style: 9, sign: 4 },
  { s: 18640, right: -34, w: 22, d: 18, h: 16, style: 5, sign: 1 },
  { s: 18712, right: -36, w: 24, d: 20, h: 22, style: 4, sign: 3 },
  { s: 18790, right: -34, w: 22, d: 18, h: 14, style: 6, sign: 17 },
];

// --- Set piece 2: the road flyover under the steel bridge before Thrippunithura ----------------------

const FLYOVER = { x: -24.5, z: 17218.5, dx: 0.9735, dz: -0.2284, length: 420, deckM: 6.5, half: 5.6 };

function flyoverPoint(s: number): { x: number; y: number; z: number; rx: number; rz: number } {
  const d = s - FLYOVER.length / 2;
  const k = Math.min(1, Math.max(0, (FLYOVER.length / 2 - 8 - Math.abs(d)) / 120));
  // The western ramp bends away from the road under the viaduct, to come down beside its kerb
  const t = Math.min(1, Math.max(0, (-80 - d) / 130));
  const aside = 8.5 * t * t * (3 - 2 * t);
  const turn = (-8.5 * 6 * t * (1 - t)) / 130;
  const l = Math.hypot(1, turn);
  return {
    x: FLYOVER.x + FLYOVER.dx * d - FLYOVER.dz * aside,
    y: 0.2 + (FLYOVER.deckM - 0.2) * k * k * (3 - 2 * k),
    z: FLYOVER.z + FLYOVER.dz * d + FLYOVER.dx * aside,
    rx: (-FLYOVER.dz - FLYOVER.dx * turn) / l,
    rz: (FLYOVER.dx - FLYOVER.dz * turn) / l,
  };
}

const BRIDGE_BUILDINGS: Array<Block & { x: number; z: number; yaw: number }> = [
  { x: -22, z: 17272, yaw: 0.35, w: 34, d: 15, h: 14, style: 7 }, // inside the bend
  { x: -176, z: 17286, yaw: 0.2, w: 20, d: 20, h: 48, style: 8 },
  { x: -207, z: 17296, yaw: 0.2, w: 20, d: 20, h: 41, style: 8 },
  { x: -168, z: 17176, yaw: -0.1, w: 24, d: 16, h: 17, style: 3 },
];

/** Ground plans of the set pieces' buildings; the front looks along (sin yaw, cos yaw). */
export function setPieceFootprints(spline: TrackSpline): Array<{ x: number; z: number; yaw: number; w: number; d: number }> {
  const south = SOUTH_BUILDINGS.map(({ s, right, w, d }) => {
    const p = spline.sampleAt(s);
    const side = Math.sign(right);
    return { x: p.x + p.rx * right, z: p.z + p.rz * right, yaw: Math.atan2(-side * p.rx, -side * p.rz), w, d };
  });
  return [...south, ...BRIDGE_BUILDINGS.map(({ x, z, yaw, w, d }) => ({ x, z, yaw, w, d }))];
}

/** Middle of the road flyover under the steel bridge, every 5 m. */
export function bridgeRoadLine(): Array<{ x: number; z: number }> {
  return Array.from({ length: FLYOVER.length / 5 + 1 }, (_, i) => flyoverPoint(i * 5));
}

/** What another line's street does differently. */
export interface StreetOptions {
  roadHalf?: number;
  /** Ground that is not level. */
  heightAt?: (x: number, z: number) => number;
  /** Named buildings that invented adverts keep clear of. */
  named?: Circle[];
  /** Leaves out the Blue Line's set pieces. */
  plain?: boolean;
  /** Billboards stand where they were noted, so none are invented. */
  noAds?: boolean;
}

export function buildStreetscape(spline: TrackSpline, stations: StationData[], opts: StreetOptions = {}): Streetscape {
  const roadHalf = opts.roadHalf === undefined ? roadHalfAt : (): number => opts.roadHalf!;
  /**
   * Whether there is a street at ground level with its kerbs beside it. The Blue Line's leaves it, or goes over
   * a bridge, to pass the railway; the junction at Edappally has kerbs of its own.
   */
  const isStreet = opts.roadHalf === undefined ? (s: number): boolean => hasRoad(s) && !onRoadBridge(s) && (s < SERVICE_STRETCH.from || s > SERVICE_STRETCH.to) : (): boolean => true;
  const ground = opts.heightAt ?? (() => 0);
  const atlas = makeAtlas();
  const kerbTex = canvasTexture(32, 64, (ctx) => {
    ctx.fillStyle = '#e4e2da';
    ctx.fillRect(0, 0, 32, 64);
    ctx.fillStyle = '#1d1e20';
    ctx.fillRect(0, 0, 32, 32);
  }, true);
  const pavingTex = canvasTexture(128, 128, (ctx) => {
    const r = seededRandom(6);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const v = 128 + r() * 26;
        ctx.fillStyle = `rgb(${v + 8},${v},${v - 8})`;
        ctx.fillRect(x * 32, y * 32, 31, 31);
      }
    }
    ctx.fillStyle = '#c9a227';
    ctx.fillRect(48, 0, 14, 128);
  }, true);
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const textures: THREE.Texture[] = [atlas, kerbTex, pavingTex];
  const facades = STYLES.map((s, i) => {
    const map = facadeTexture(s, false, 100 + i);
    const glow = facadeTexture(s, true, 100 + i);
    textures.push(map, glow);
    return std({ map, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0, roughness: s.look === 'glass' ? 0.18 : 0.7, metalness: s.look === 'glass' ? 0.4 : 0.05 });
  });
  const mats: Record<string, THREE.MeshStandardMaterial> = {
    paint: std({ vertexColors: true, roughness: 0.7, metalness: 0.1 }),
    kerb: std({ map: kerbTex, roughness: 0.85 }),
    paving: std({ map: pavingTex, roughness: 0.95 }),
    atlas: std({ map: atlas, emissive: 0xffffff, emissiveMap: atlas, emissiveIntensity: 0.12, roughness: 0.5 }),
    asphalt: asphalt(std({ color: 0x33373b, roughness: 0.95 })),
    concrete: std({ color: 0xb9b6ac, roughness: 0.95 }),
    lamp: std({ color: 0xfff3d6, emissive: 0xffdf9f, emissiveIntensity: 0 }),
  };
  facades.forEach((m, i) => (mats[`f${i}`] = m));

  const region = (x: number, y: number, w: number, h: number): THREE.PlaneGeometry => {
    const g = new THREE.PlaneGeometry(1, 1);
    const uv = g.attributes.uv;
    for (let i = 0; i < 4; i++) {
      uv.setXY(i, (x + uv.getX(i) * w) / ATLAS_W, 1 - (y + (1 - uv.getY(i)) * h) / ATLAS_H);
    }
    return g;
  };
  const signGeo = SHOPS.map((_, i) => region((i % 2) * 512, Math.floor(i / 2) * 64, 512, 64));
  const frontGeo = [0, 1, 2, 3].map((i) => region(i * 256, 640, 256, 192));
  const adGeo = [0, 1, 2, 3].map((i) => region(1024, i * 256, 1024, 256));

  /** The road at ground level, measured from the middle of the deck. */
  const road: PathLike = {
    sampleAt: (s) => {
      const p = spline.sampleAt(s);
      const mid = -spline.getTrackCentreAt(s) / 2;
      const [x, z] = [p.x + p.rx * mid, p.z + p.rz * mid];
      return { x, y: ground(x, z), z, rx: p.rx, rz: p.rz };
    },
  };
  const platforms = stations.map((st) => platformZone(st, spline));
  // Invented adverts keep clear of the real, named buildings and their signs
  const named = opts.named ?? [...mallZones(), ...brandZones(), ...blueZones(spline), ...flyoverZones(), ...aluvaZones(spline)];
  const hidesNamed = (x: number, z: number) => named.some((c) => Math.hypot(c.x - x, c.z - z) < 52);
  const atStation = (s: number, pad: number) => platforms.some((z) => s > z.from - pad && s < z.to + pad);

  /** A row of shops along one wall. `a` to `b` runs left to right seen from the street. */
  const shopRow = (b: GeoBatch, ax: number, az: number, bx: number, bz: number, pick: () => number, sign?: number) => {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 5.2));
    const floor = ground((ax + bx) / 2, (az + bz) / 2);
    const w = len / n;
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    // Outward is to the right of a->b turned a quarter: +Z of a plane whose +X runs a->b
    const frame = (t: number, up: number, out: number, tilt = 0) => {
      const m = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(ux, 0, uz),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(-uz, 0, ux)
      );
      m.setPosition(ax + ux * t - uz * out, floor + up, az + uz * t + ux * out);
      return tilt ? m.multiply(at(0, 0, 0, tilt)) : m;
    };
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * w;
      const front = frontGeo[Math.floor(pick() * 4) % 4];
      b.add('atlas', front, frame(t, 1.55, 0.07).scale(new THREE.Vector3(w - 0.35, 3.0, 1)));
      const which = sign ?? Math.floor(pick() * SHOPS.length) % SHOPS.length;
      b.add('atlas', signGeo[which], frame(t, 3.62, 0.42, 0.1).scale(new THREE.Vector3(w - 0.12, 0.95, 1)));
      b.box('paint', w - 0.1, 0.12, 1.3, frame(t, 3.1, 0.65), 0x8f9698);
    }
  };

  function dress(
    from: number,
    to: number,
    buildings: StreetBuilding[],
    blocked: (x: number, z: number, r: number) => boolean
  ): THREE.Group {
    const b = new GeoBatch();
    const r = seededRandom(Math.round(from) + 5);

    // Kerb and footpath, broken where something stands on or beside it
    for (const side of [1, -1] as const) {
      let run: number[] = [];
      const flush = () => {
        if (run.length > 1) {
          const o = (p: Profile): Profile => (side === 1 ? p : p.map(([x, y]) => [-x, y] as [number, number]).reverse());
          const from0 = (list: Profile) => (s: number): Profile => o(list.map(([x, y]) => [roadHalf(s) + x, y] as [number, number]));
          b.ribbon('kerb', road, run, from0([[-0.1, 0.1], [-0.1, 0.34], [0.15, 0.34]]), {
            uv: [1, 0.5],
          });
          b.ribbon('paving', road, run, from0([[0.15, 0.32], [2.35, 0.32], [2.35, 0]]), {
            uv: [0.45, 0.5],
          });
        }
        run = [];
      };
      for (const s of ribbonSteps(spline, from, to, 10)) {
        const p = road.sampleAt(s);
        const d = side * (roadHalf(s) + 1.2);
        if (!isStreet(s) || blocked(p.x + p.rx * d, p.z + p.rz * d, 0.4)) flush();
        else run.push(s);
      }
      flush();
    }

    // Electricity poles with their tangle of wires down one side
    const poleSide = Math.floor(from / 1500) % 2 === 0 ? 1 : -1;
    let last: THREE.Matrix4 | null = null;
    for (let s = from + 8; s < to; s += 34) {
      const p = road.sampleAt(s);
      const d = poleSide * (roadHalf(s) + 1.95);
      if (!isStreet(s) || atStation(s, 24) || blocked(p.x + p.rx * d, p.z + p.rz * d, 0.3)) {
        last = null;
        continue;
      }
      const m = frameAt(road, s, d, 0, (r() - 0.5) * 0.1);
      b.box('paint', 0.24, 8.6, 0.2, m.clone().multiply(at(0, 4.3, 0, 0, 0, (r() - 0.5) * 0.03)), 0xa9a79d);
      for (const u of [8.3, 7.6]) b.box('paint', 1.5, 0.09, 0.09, m.clone().multiply(at(0, u, 0)), 0x5d646a);
      if (r() < 0.22) {
        b.box('paint', 0.9, 1.15, 0.75, m.clone().multiply(at(0, 5.6, 0.4)), 0x6d777c);
        b.box('paint', 0.45, 0.6, 0.4, m.clone().multiply(at(0.2, 1.5, 0.3)), 0x8a9296);
      }
      if (last) {
        for (const [x, u, sag] of [[-0.65, 8.38, 0.55], [0, 8.38, 0.7], [0.65, 8.38, 0.6], [-0.6, 7.68, 0.85], [0.5, 7.68, 1.0], [0.1, 6.3, 1.3]]) {
          const a = new THREE.Vector3(x, u, 0).applyMatrix4(last);
          const c = new THREE.Vector3(x, u, 0).applyMatrix4(m);
          let prev = a;
          for (let k = 1; k <= 4; k++) {
            const t = k / 4;
            const q = a.clone().lerp(c, t);
            q.y -= sag * 4 * t * (1 - t);
            b.beam('paint', prev, q, u < 7 ? 0.05 : 0.028, u < 7 ? 0.05 : 0.028, 0x1b1d20);
            prev = q;
          }
        }
      }
      last = m;
    }

    // Billboards on steel frames where there is open ground
    for (let k = 0; k < (opts.noAds ? 0 : 7); k++) {
      const s = from + r() * (to - from);
      const side = r() < 0.5 ? 1 : -1;
      const d = side * (19 + r() * 9);
      const p = road.sampleAt(s);
      const ad = adGeo[Math.floor(r() * 4)];
      if (k > 3 && r() < 0.5) continue;
      if (!isStreet(s) || atStation(s, 30) || blocked(p.x + p.rx * d, p.z + p.rz * d, 5.5) || hidesNamed(p.x + p.rx * d, p.z + p.rz * d)) continue;
      const m = frameAt(road, s, d, 0, -side * 0.35);
      for (const x of [-3.6, 0, 3.6]) b.box('paint', 0.22, 7.6, 0.22, m.clone().multiply(at(x, 3.8, -0.1)), 0x4c5358);
      b.box('paint', 12.3, 3.3, 0.16, m.clone().multiply(at(0, 9.2, -0.1)), 0x3a4045);
      b.add('atlas', ad, m.clone().multiply(at(0, 9.2, 0)).scale(new THREE.Vector3(12, 3, 1)));
      b.add('atlas', ad, m.clone().multiply(at(0, 9.2, -0.2, 0, Math.PI)).scale(new THREE.Vector3(12, 3, 1)));
    }

    // Shops on the ground floor of whatever faces the road
    for (const q of buildings) {
      if (q.h < 4.6) continue;
      const n = q.flat.length >> 1;
      let area = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        area += q.flat[i * 2] * q.flat[j * 2 + 1] - q.flat[j * 2] * q.flat[i * 2 + 1];
      }
      for (let i = 0; i < n; i++) {
        let ax = q.flat[i * 2];
        let az = q.flat[i * 2 + 1];
        const j = (i + 1) % n;
        let bx = q.flat[j * 2];
        let bz = q.flat[j * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 4 || len > 70) continue;
        // Run the wall so that its outside is on the +Z side of the row
        if (area > 0) [ax, az, bx, bz] = [bx, bz, ax, az];
        const mx = (ax + bx) / 2;
        const mz = (az + bz) / 2;
        let near = { d: Infinity, x: 0, z: 0 };
        for (let s = q.sApprox - 48; s <= q.sApprox + 48; s += 12) {
          const p = road.sampleAt(Math.min(spline.totalLengthM, Math.max(0, s)));
          const d = Math.hypot(p.x - mx, p.z - mz);
          if (d < near.d) near = { d, x: p.x, z: p.z };
        }
        if (near.d > 40) continue;
        const facing = (-(bz - az) * (near.x - mx) + (bx - ax) * (near.z - mz)) / (len * near.d);
        if (facing > 0.72) shopRow(b, ax, az, bx, bz, r);
      }
    }
    const g = b.build(mats, ['paint', 'kerb', 'paving', 'atlas']);
    g.name = 'street';
    return g;
  }

  // --- Set pieces -----------------------------------------------------------------------------------
  const group = new THREE.Group();
  group.name = 'set-pieces';

  const block = (b: GeoBatch, m: THREE.Matrix4, q: Block) => {
    b.box(`f${q.style}`, q.w, q.h, q.d, m.clone().multiply(at(0, q.h / 2, 0)));
    b.box('concrete', q.w + 0.5, 0.9, q.d + 0.5, m.clone().multiply(at(0, q.h + 0.3, 0)));
    b.box('concrete', 4, 2.6, 3.4, m.clone().multiply(at(q.w * 0.2, q.h + 2.05, 0)));
    b.box('paint', 1.5, 1.5, 1.5, m.clone().multiply(at(-q.w * 0.28, q.h + 1.5, q.d * 0.2)), 0x1b2026);
  };

  function southTurn(): THREE.Group {
    const b = new GeoBatch();
    const r = seededRandom(18700);
    for (const q of SOUTH_BUILDINGS) {
      // Front (+Z of the block) turned to the road
      const m = frameAt(road, q.s, q.right + spline.getTrackCentreAt(q.s) / 2, 0, q.right > 0 ? -Math.PI / 2 : Math.PI / 2);
      block(b, m, q);
      if (q.sign === undefined) continue;
      const a = new THREE.Vector3(-q.w / 2 + 0.4, 0, q.d / 2).applyMatrix4(m);
      const c = new THREE.Vector3(q.w / 2 - 0.4, 0, q.d / 2).applyMatrix4(m);
      shopRow(b, a.x, a.z, c.x, c.z, () => 0.1 + r() * 0.6, q.sign);
      const sw = Math.min(q.w - 2, 16);
      b.box('paint', sw + 0.4, 2.3, 0.25, m.clone().multiply(at(0, q.h - 2.4, q.d / 2 + 0.15)), 0x2a2d31);
      b.add('atlas', signGeo[q.sign], m.clone().multiply(at(0, q.h - 2.4, q.d / 2 + 0.3)).scale(new THREE.Vector3(sw, 2, 1)));
    }
    const { from, to } = SOUTH_TURN;
    const steps = ribbonSteps(spline, from, to, 5);
    /** Beside the footings of the piers, short of the edge line. */
    const RAILING_M = 1.95;
    // Purple and green railing along the median, black double-arm lamps
    for (const side of [1, -1]) {
      for (const [u, c] of [[0.75, 0x5b2f86], [1.15, 0x2f8f57]] as const) {
        b.ribbon('paint', road, steps, [[side * RAILING_M - 0.03, u + 0.03], [side * RAILING_M + 0.03, u + 0.03], [side * RAILING_M + 0.03, u - 0.03], [side * RAILING_M - 0.03, u - 0.03]], { closed: true, color: c });
      }
      for (let s = from; s < to; s += 2.5) {
        b.box('paint', 0.06, 1.1, 0.06, frameAt(road, s, side * RAILING_M, 0.65), Math.round(s / 2.5) % 2 ? 0x5b2f86 : 0x2f8f57);
      }
    }
    for (let s = from + 12; s < to; s += 27) {
      for (const side of [1, -1]) {
        const m = frameAt(road, s, side * (roadHalf(s) + 0.7), 0);
        b.box('paint', 0.15, 7.2, 0.15, m.clone().multiply(at(0, 3.6, 0)), 0x16181b);
        for (const e of [1, -1]) {
          b.box('paint', 1.5, 0.08, 0.08, m.clone().multiply(at(e * 0.75, 7.1, 0, 0, 0, e * 0.15)), 0x16181b);
          b.box('lamp', 0.55, 0.1, 0.24, m.clone().multiply(at(e * 1.5, 7.15, 0)));
        }
      }
    }
    // Tall grey noise panels on the outer parapet, with their posts
    const edge = (s: number) => -spline.getTrackCentreAt(s) / 2 + 4.36;
    b.ribbon('paint', spline, steps, [[0, 2.15], [0.06, 2.15], [0.06, 0.98], [0, 0.98]], { closed: true, caps: true, color: 0x9aa3a8, offset: edge });
    for (let s = from; s <= to; s += 2.5) b.box('paint', 0.12, 1.25, 0.12, frameAt(spline, s, edge(s) - 0.05, 1.6), 0x6b7378);
    return b.build(mats, ['paint', 'lamp', 'atlas']);
  }

  /** A road bridge with its ramps, `H` metres from its middle to the edge; piers stand at distances along it. */
  function roadBridge(b: GeoBatch, path: PathLike, length: number, H: number, piers: readonly number[]): void {
    const steps: number[] = [];
    for (let s = 0; s <= length; s += 7) steps.push(s);
    b.ribbon('concrete', path, steps, [[-H, 0.02], [H, 0.02], [H, -0.55], [H - 1.6, -1.3], [-H + 1.6, -1.3], [-H, -0.55]], { closed: true });
    b.ribbon('asphalt', path, steps, [[-H + 0.5, 0.07], [H - 0.5, 0.07]]);
    for (const x of [-H + 0.75, H - 0.75]) b.ribbon('paint', path, steps, [[x - 0.07, 0.1], [x + 0.07, 0.1]], { color: 0xe8e6de });
    for (let s = 6; s < length - 4; s += 9) {
      b.ribbon('paint', path, [s, s + 3.5], [[-0.07, 0.1], [0.07, 0.1]], { color: 0xe8e6de });
    }
    for (const side of [1, -1]) {
      const x = side * (H - 0.22);
      b.ribbon('kerb', path, steps, [[x - 0.22, 0.02], [x - 0.22, 0.5], [x + 0.22, 0.5], [x + 0.22, 0.02]], { uv: [1, 0.5] });
      for (const u of [0.78, 1.12]) {
        b.ribbon('paint', path, steps, [[x - 0.05, u + 0.05], [x + 0.05, u + 0.05], [x + 0.05, u - 0.05], [x - 0.05, u - 0.05]], { closed: true, color: 0xf0f1ee });
      }
      for (let s = 1; s < length; s += 2.4) {
        b.box('paint', 0.11, 0.75, 0.11, frameAt(path, s, x, 0.85), 0x17191c);
      }
    }
    // Piers where the deck is high enough, retaining walls on the ramps
    for (let s = 14; s < length - 10; s += 7) {
      const { y } = path.sampleAt(s);
      if (y >= 1.4 && y < 4.6) b.box('concrete', H * 2 - 0.4, y - 0.4, 7.2, frameAt(path, s, 0, -y / 2 - 0.2));
    }
    for (const s of piers) {
      const { y } = path.sampleAt(s);
      if (y < 4.6) continue;
      b.box('concrete', H * 1.5, 0.9, 1.4, frameAt(path, s, 0, -1.7));
      b.box('concrete', 2.0, y - 2, 1.3, frameAt(path, s, 0, -(y + 2) / 2));
    }
  }

  function railwayOverbridge(): THREE.Group {
    const b = new GeoBatch();
    roadBridge(b, overbridge, OVERBRIDGE.length, OVERBRIDGE.half, OVERBRIDGE_PIERS);
    return b.build(mats, ['paint']);
  }

  /** What carries the road over the railway below the metro; roadSurface.ts draws the lanes on it. */
  function bridgeBelowMetro({ mid, level, ramp }: RoadBridge, columns: (typeof BRIDGE_COLUMNS)[number]): THREE.Group {
    const b = new GeoBatch();
    const [from, to] = [mid - level - ramp, mid + level + ramp];
    const path = bridgeRoad(spline, 0.06);
    const steps = ribbonSteps(spline, from, to, 5);
    const edge = (s: number): number => roadHalfAt(s) + PARAPET_M;
    const under = -BRIDGE_DEPTH_M + 0.06;
    b.ribbon('concrete', path, steps, (s) => {
      const H = edge(s);
      return [[-H, 0], [H, 0], [H, -0.6], [H - 1.6, under], [-H + 1.6, under], [-H, -0.6]];
    }, { closed: true, caps: true });
    // Median round the metro's piers
    b.ribbon('concrete', path, steps, [[-MEDIAN_HALF_M, 0], [-MEDIAN_HALF_M, 0.34], [MEDIAN_HALF_M, 0.34], [MEDIAN_HALF_M, 0]]);
    for (const side of [1, -1]) {
      const mir = (p: Profile): Profile => (side === 1 ? p : p.map(([x, y]) => [-x, y] as [number, number]).reverse());
      b.ribbon('kerb', path, steps, (s) => mir([[edge(s) - 0.4, 0], [edge(s) - 0.4, 0.55], [edge(s), 0.55], [edge(s), 0]]), { uv: [1, 0.5] });
      for (const u of [0.82, 1.15]) {
        b.ribbon('paint', path, steps, (s) => mir([[edge(s) - 0.25, u + 0.05], [edge(s) - 0.15, u + 0.05], [edge(s) - 0.15, u - 0.05], [edge(s) - 0.25, u - 0.05]]), { closed: true, color: 0xf0f1ee });
      }
      for (let s = from + 1; s < to; s += 2.4) b.box('paint', 0.11, 0.7, 0.11, frameAt(path, s, side * (edge(s) - 0.2), 0.85), 0x17191c);
    }
    // Walls hold the ramps up to where the bridge is open below
    for (let s = from + 14; s < to - 10; s += 4) {
      const { y } = path.sampleAt(s);
      if (y >= 1.2 && y < 4.8) b.box('concrete', edge(s) * 2 - 0.4, y - 0.4, 4.1, frameAt(path, s, 0, -y / 2 - 0.2));
    }
    for (const [side, list] of [[-1, columns.left], [1, columns.right]] as const) {
      for (const s of list) {
        const { y } = path.sampleAt(s);
        b.box('concrete', 5.6, 0.8, 1.3, frameAt(path, s, side * COLUMN_RIGHT_M, under - 0.4));
        b.box('concrete', 1.5, y + under - 0.7, 1.2, frameAt(path, s, side * COLUMN_RIGHT_M, (under - 0.7 - y) / 2));
      }
    }
    return b.build(mats, ['paint', 'kerb']);
  }

  function bridgeSurroundings(): THREE.Group {
    const b = new GeoBatch();
    roadBridge(b, { sampleAt: flyoverPoint }, FLYOVER.length, FLYOVER.half, Array.from({ length: 19 }, (_, i) => 21 * (i + 1)));
    for (const q of BRIDGE_BUILDINGS) {
      block(b, at(q.x, 0, q.z, 0, q.yaw), q);
    }
    // Billboards beside the road
    for (const [x, z, yaw, k] of [[-118, 17262, 0.5, 2], [44, 17176, -2.4, 0]]) {
      const m = at(x, 0, z, 0, yaw);
      for (const px of [-4, 0, 4]) b.box('paint', 0.3, 9.9, 0.3, m.clone().multiply(at(px, 4.95, -0.12)), 0x4c5358);
      b.box('paint', 16.4, 4.4, 0.2, m.clone().multiply(at(0, 12, -0.12)), 0x3a4045);
      b.add('atlas', adGeo[k], m.clone().multiply(at(0, 12, 0)).scale(new THREE.Vector3(16, 4, 1)));
      b.add('atlas', adGeo[k], m.clone().multiply(at(0, 12, -0.25, 0, Math.PI)).scale(new THREE.Vector3(16, 4, 1)));
    }
    return b.build(mats, ['paint', 'atlas']);
  }

  const pieces = opts.plain ? [] : [
    { g: southTurn(), mid: (SOUTH_TURN.from + SOUTH_TURN.to) / 2 },
    { g: railwayOverbridge(), mid: (NO_ROAD.from + NO_ROAD.to) / 2 },
    ...RAIL_BRIDGES.map((q, i) => ({ g: bridgeBelowMetro(q, BRIDGE_COLUMNS[i]), mid: q.mid })),
    { g: bridgeSurroundings(), mid: (TRUSS_BRIDGE.from + TRUSS_BRIDGE.to) / 2 },
  ];
  pieces.forEach((p) => group.add(p.g));

  function update(worldS: number): void {
    for (const p of pieces) p.g.visible = Math.abs(p.mid - worldS) < 1300;
  }

  function setWeather(mode: WeatherMode, wet = rainOf(mode)): void {
    facades.forEach((m) => (m.emissiveIntensity = byWeather(mode, wet, 0, 0.35, 0.95)));
    mats.atlas.emissiveIntensity = byWeather(mode, wet, 0.12, 0.4, 0.9);
    mats.lamp.emissiveIntensity = byWeather(mode, wet, 0, 1.2, 3);
    for (const k of ['asphalt', 'paving']) mats[k].roughness = mix(0.95, 0.3, wet);
  }

  function dispose(): void {
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    [...signGeo, ...frontGeo, ...adGeo].forEach((g) => g.dispose());
    Object.values(mats).forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  }

  return { dress, group, update, setWeather, dispose };
}
