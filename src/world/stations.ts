// SPDX-License-Identifier: GPL-3.0-or-later
import { noseStopS } from '../sim/berth';
import * as THREE from 'three';
import { LineClock, nextTrains, type Approach, type DueTrain, type PlayerTrain } from '../sim/describer';
import type { ServiceState } from '../sim/service';
import type { StationData, WeatherMode } from '../types';
import type { TrackSpline } from '../sim/spline';
import { DOOR_OFFSETS_M, PLATFORM_TOP_M, PLATFORM_WIDTH_M, floorMarkOffsets, platformEdgeAt, platformZone } from './corridor';
import { GeoBatch, at, canvasTexture, disposeGroup, frameAt, ribbonSteps, seededRandom, type Profile } from './geoKit';
import { buildPassengers, type PassengerSystem } from './passengers';
import { lightHall } from './hallLight';
import { ROOF_TILE_M, dirtyPaint, grimeMap, paintGrime, roofGrimeMap } from './grime';
import { addPierPart, makePierTexture } from './pierLook';
import { stained } from './rainStains';
import { EXIT_LANE_HALF_M, QUEUE_M, YELLOW_LINE_M } from './platformRules';
import {
  LIFT_HALF_M,
  MovingParts,
  PITCH,
  WELL_M,
  addEscalator,
  addLift,
  addShaftDown,
  addShaftUp,
  addStairs,
  addStreetHall,
  addSurfaceHall,
  addWayBoard,
  addWellGuard,
  ceilingGap,
  hallExtent,
  hallRun,
  makeDrives,
  makeWayTexture,
  pieces,
  platformAccess,
  within,
  type Range,
} from './stationAccess';
import { byWeather, isNight, isRain, mix, rainOf } from '../sim/weather';
import { finish } from './steps';

export interface StationsSystem {
  group: THREE.Group;
  lamps: THREE.PointLight[];
  setWeather: (mode: WeatherMode, wet?: number) => void;
  /** The lights of the stations: 1 as usual, 0 while the supply is gone. */
  setPower: (k: number) => void;
  /** Only the two real lamps over the platforms: 1 as usual. */
  setLampLight: (k: number) => void;
  /** `sec` is the time the game has run. `others` are the trains on the track the player's train is not on. */
  updateLights: (worldS: number, weather: WeatherMode, sec?: number, others?: readonly { s: number }[]) => void;
  /** Announces the player's train on the platforms it comes to; `reversed` if it runs towards the start of the line. */
  setPlayerTrain: (train: PlayerTrain | null, reversed: boolean) => void;
  loadPassengers: () => Promise<void>;
  /** People for the inside of the trains, once loaded. */
  riders: PassengerSystem['riders'];
  figures: PassengerSystem['figures'];
  setKeepClear: PassengerSystem['setKeepClear'];
  loadFaces: PassengerSystem['loadFaces'];
  setMasked: PassengerSystem['setMasked'];
  updatePassengers: (
    dt: number,
    elapsedSec: number,
    doorProgress: number,
    worldS: number,
    reversed: boolean,
    eye: THREE.Vector3,
    service: ServiceState
  ) => void;
  dispose: () => void;
}

/** Polished pale blue-grey granite in large slabs with hairline joints. */
function makeGraniteTexture(): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx) => {
    const r = seededRandom(11);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 2; x++) {
        const v = 146 + Math.floor(r() * 18);
        ctx.fillStyle = `rgb(${v - 8},${v + 2},${v + 10})`;
        ctx.fillRect(x * 256, y * 128, 256, 128);
      }
    }
    for (let i = 0; i < 6000; i++) {
      const v = r() < 0.5 ? 105 + r() * 40 : 175 + r() * 50;
      ctx.fillStyle = `rgba(${v - 6},${v},${v + 6},0.22)`;
      ctx.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1 + r() * 2);
    }
    ctx.fillStyle = 'rgba(58,68,78,0.65)';
    for (let i = 0; i < 4; i++) ctx.fillRect(0, i * 128, 512, 1.5);
    for (let i = 0; i < 2; i++) ctx.fillRect(i * 256, 0, 1.5, 512);
  }, true);
}

/** The yellow line with its request painted along it, repeating every 3.2 m. */
function makeLineTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 1280, (ctx) => {
    ctx.fillStyle = '#efc42f';
    ctx.fillRect(0, 0, 64, 1280);
    ctx.fillStyle = '#3a3420';
    ctx.font = '600 40px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.translate(32, 640);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('Please stand behind the yellow line', 0, 2, 900);
  }, true);
}

/** Floor marking at a door, in metres: width along the platform and depth behind the yellow line. */
const MARK = { w: 4.0, d: 1.04 };

/** Queue here at the sides, come out through the middle. The top of the image is away from the train. */
function makeDoorMarkTexture(): THREE.CanvasTexture {
  const k = 256;
  return canvasTexture(MARK.w * k, Math.round(MARK.d * k), (ctx) => {
    ctx.scale(k, k);
    ctx.lineCap = 'butt';
    for (const side of [-1, 1]) {
      const x = (v: number) => MARK.w / 2 + side * v;
      // Out from the yellow line beside the door, then bending away along the platform
      ctx.strokeStyle = side === 1 ? '#f39a1e' : '#efc42f';
      ctx.lineWidth = 0.085;
      ctx.beginPath();
      ctx.moveTo(x(EXIT_LANE_HALF_M), MARK.d);
      ctx.lineTo(x(EXIT_LANE_HALF_M), 0.36);
      ctx.quadraticCurveTo(x(EXIT_LANE_HALF_M), 0.06, x(EXIT_LANE_HALF_M + 0.42), 0.06);
      ctx.lineTo(x(MARK.w / 2), 0.06);
      ctx.stroke();
      // Two people waiting, heads towards the door
      ctx.strokeStyle = '#4b3f6b';
      ctx.lineWidth = 0.05;
      for (const y of [0.34, 0.78]) {
        ctx.beginPath();
        ctx.arc(x(QUEUE_M - 0.12), y, 0.095, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        const mid = side === 1 ? Math.PI : 0;
        ctx.arc(x(QUEUE_M + 0.2), y, 0.185, mid - 1.45, mid + 1.45);
        ctx.stroke();
      }
    }
    // Double arrow out of the train
    ctx.strokeStyle = '#4b3f6b';
    ctx.lineWidth = 0.1;
    ctx.lineJoin = 'miter';
    for (const y of [0.3, 0.52]) {
      ctx.beginPath();
      ctx.moveTo(MARK.w / 2 - 0.3, y + 0.24);
      ctx.lineTo(MARK.w / 2, y);
      ctx.lineTo(MARK.w / 2 + 0.3, y + 0.24);
      ctx.stroke();
    }
  });
}

/** Flamed grey granite along the edge, outside the yellow line. */
function makeCopingTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx) => {
    const r = seededRandom(12);
    ctx.fillStyle = '#9aa5ad';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 6000; i++) {
      const v = 100 + r() * 110;
      ctx.fillStyle = `rgba(${v},${v + 4},${v + 8},0.3)`;
      ctx.fillRect(r() * 256, r() * 256, 1.6, 1.6);
    }
    ctx.fillStyle = 'rgba(60,68,74,0.6)';
    ctx.fillRect(0, 0, 256, 2);
  }, true);
}

/** A potted areca palm: arching fronds with paired leaflets, base at the origin. */
function makePottedPalm(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const r = seededRandom(77);
  const quad = (a: THREE.Vector3, b: THREE.Vector3, tip: THREE.Vector3, w: THREE.Vector3) => {
    const n = b.clone().sub(a).cross(w).normalize();
    if (n.y < 0) n.negate();
    const i = pos.length / 3;
    for (const v of [a, b.clone().add(w), tip, b.clone().sub(w)]) {
      pos.push(v.x, v.y, v.z);
      nor.push(n.x * 0.6, n.y * 0.6 + 0.5, n.z * 0.6);
    }
    idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  for (let f = 0; f < 13; f++) {
    const yaw = f * 2.4 + r() * 0.5;
    const out = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const across = new THREE.Vector3(-out.z, 0, out.x);
    const reach = 0.45 + r() * 0.5;
    const high = 0.75 + r() * 0.75;
    const at0 = (t: number) => out.clone().multiplyScalar(reach * t * t + 0.04).setY(high * (1.25 * t - 0.42 * t * t * t));
    for (let k = 1; k < 7; k++) {
      quad(at0((k - 1) / 6), at0((k - 0.5) / 6), at0(k / 6), across.clone().multiplyScalar(0.006));
    }
    for (let k = 3; k <= 16; k++) {
      const t = k / 16;
      const a = at0(t);
      const len = 0.3 * Math.sin(Math.PI * (0.18 + t * 0.72));
      for (const e of [1, -1]) {
        const d = across.clone().multiplyScalar(e).addScaledVector(out, 0.75).setY(0.12).normalize();
        const tip = a.clone().addScaledVector(d, len).add(new THREE.Vector3(0, -len * 0.35, 0));
        quad(a, a.clone().addScaledVector(d, len * 0.45), tip, out.clone().multiplyScalar(0.012));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** Cream guiding-path tiles with raised bars. One tile is 0.3 m. */
function makeTactileTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 128, (ctx) => {
    ctx.fillStyle = '#d9c48e';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = 'rgba(110,88,40,0.45)';
      ctx.fillRect(12 + i * 30, 8, 16, 112);
      ctx.fillStyle = '#ead9a8';
      ctx.fillRect(12 + i * 30, 8, 12, 110);
    }
    ctx.strokeStyle = 'rgba(100,84,46,0.5)';
    ctx.strokeRect(0, 0, 128, 128);
  }, true);
}

/** Parapet: grey stone panels in black frames. One tile is 1.5 m of wall, floor to capping. */
function makeCladdingTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx) => {
    const r = seededRandom(23);
    ctx.fillStyle = '#17191c';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#a3adb5';
    ctx.fillRect(12, 22, 232, 206);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(70,80,90,0.16)' : 'rgba(225,232,238,0.2)';
      ctx.fillRect(12 + r() * 230, 22 + r() * 204, 2, 2);
    }
    ctx.fillStyle = 'rgba(40,46,52,0.7)';
    ctx.fillRect(127, 22, 2, 206);
  }, true);
}

/** White aluminium louvres above the parapet. */
function makeLouvreTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 128, (ctx) => {
    ctx.fillStyle = '#e6ebec';
    ctx.fillRect(0, 0, 64, 128);
    for (let y = 0; y < 128; y += 16) {
      const g = ctx.createLinearGradient(0, y, 0, y + 16);
      g.addColorStop(0, 'rgba(96,112,120,0.75)');
      g.addColorStop(0.3, 'rgba(160,174,180,0.35)');
      g.addColorStop(0.9, 'rgba(255,255,255,0.5)');
      ctx.fillStyle = g;
      ctx.fillRect(0, y, 64, 16);
    }
  }, true);
}

/** Painted profiled sheeting: roller shutters and the upper walls. */
function makeSheetTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 128, (ctx) => {
    ctx.fillStyle = '#c3c8c6';
    ctx.fillRect(0, 0, 64, 128);
    for (let y = 0; y < 128; y += 16) {
      ctx.fillStyle = 'rgba(70,80,80,0.42)';
      ctx.fillRect(0, y, 64, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(0, y + 4, 64, 3);
    }
  }, true);
}

/** One roof bay from eave to eave: corrugated grey sheet with translucent skylight sheets. */
function makeRoofTextures(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const lights: Array<[number, number, number, number]> = [
    [70, 84, 250, 88], [390, 84, 250, 88], [710, 84, 250, 88],
  ];
  const map = canvasTexture(1024, 256, (ctx) => {
    ctx.fillStyle = '#8f9894';
    ctx.fillRect(0, 0, 1024, 256);
    for (let y = 0; y < 256; y += 8) {
      ctx.fillStyle = 'rgba(52,62,60,0.45)';
      ctx.fillRect(0, y, 1024, 2);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, y + 4, 1024, 2);
    }
    for (const [x, y, w, h] of lights) {
      ctx.fillStyle = '#eef6f6';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(120,140,140,0.35)';
      for (let k = 0; k < h; k += 8) ctx.fillRect(x, y + k, w, 1.5);
    }
  }, true);
  const glow = canvasTexture(1024, 256, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.fillStyle = '#fff';
    for (const [x, y, w, h] of lights) ctx.fillRect(x, y, w, h);
  }, true);
  return { map, glow };
}

/** Sixteen tiles of 128 pixels in one picture, with dirt across them all, so that it does not repeat on each. */
function dirtyTiles(tile: (ctx: CanvasRenderingContext2D) => void, seed: number): THREE.CanvasTexture {
  const t = canvasTexture(512, 512, (ctx) => {
    for (let i = 0; i < 16; i++) {
      ctx.save();
      ctx.translate((i % 4) * 128, Math.floor(i / 4) * 128);
      tile(ctx);
      ctx.restore();
    }
    paintGrime(ctx, { seed, amount: 0.65, tiled: true, runs: 'across' });
  }, true);
  t.repeat.set(0.25, 0.25);
  return t;
}

function makeSolarTexture(): THREE.CanvasTexture {
  return dirtyTiles((ctx) => {
    ctx.fillStyle = '#c4ccd0';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#10233f';
    ctx.fillRect(4, 4, 120, 120);
    ctx.strokeStyle = 'rgba(140,170,205,0.45)';
    for (let i = 24; i < 124; i += 20) {
      ctx.beginPath();
      ctx.moveTo(i, 4);
      ctx.lineTo(i, 124);
      ctx.moveTo(4, i);
      ctx.lineTo(124, i);
      ctx.stroke();
    }
  }, 31);
}

/** White aluminium composite panels on the concourse. One tile is 1.5 m. */
function makePanelTexture(): THREE.CanvasTexture {
  return dirtyTiles((ctx) => {
    ctx.fillStyle = '#dfe3e3';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(90,100,104,0.65)';
    ctx.fillRect(0, 0, 2, 128);
    ctx.fillRect(0, 0, 128, 2);
  }, 32);
}

/** Lush vertical garden foliage texture wrapping Kochi Metro concrete station piers! */
function makeVerticalGardenTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1f4d2e';
  ctx.fillRect(0, 0, 128, 256);
  const rand = seededRandom(321);
  const greens = ['#266639', '#388e3c', '#4caf50', '#1b5e20', '#66bb6a', '#2e7d32'];
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = greens[Math.floor(rand() * greens.length)];
    ctx.beginPath();
    ctx.arc(rand() * 128, rand() * 256, 4 + rand() * 9, 0, Math.PI * 2);
    ctx.fill();
  }
  // Vertical drip-irrigation grid stripes
  ctx.fillStyle = 'rgba(15,40,20,0.28)';
  for (let x = 0; x < 128; x += 32) {
    ctx.fillRect(x, 0, 3, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}


/** Regions of the per-station sign sheet, in pixels. */
const SHEET = { w: 1024, h: 768 };
const REGION = {
  wall: [0, 0, 1024, 200],
  board: [640, 200, 330, 200],
  noEntry: [640, 400, 250, 100],
  clock: [640, 500, 230, 80],
  stop: [890, 400, 110, 130],
  plat1: [0, 460, 150, 270],
  plat2: [150, 460, 150, 270],
  flag1: [300, 520, 60, 110],
  flag2: [360, 520, 60, 110],
} as const;

const NAVY = '#171f52';
const LIME = '#a5c728';

/** The LED boards of a station: both platforms in English, and below them the same in Malayalam. */
const LED_SHEET = { w: 640, h: 520, row: 130 };
/** How long the LED boards stay in one language. */
const LANGUAGE_SEC = 4;

/** Writes text, made smaller where it would be wider than `max`. */
const fitText = (ctx: CanvasRenderingContext2D) => (t: string, x: number, y: number, px: number, max: number, w = 700): void => {
  const font = (size: number) =>
    `${w} ${size}px Inter, "Noto Sans Malayalam", "Malayalam Sangam MN", "Noto Sans Devanagari", sans-serif`;
  ctx.font = font(px);
  const k = Math.min(1, max / ctx.measureText(t).width);
  ctx.font = font(px * k);
  ctx.fillText(t, x, y);
};

/** LED train describer of one platform, in both languages: amber dots on black, and a row for each of the next two trains. */
function drawDescriber(ctx: CanvasRenderingContext2D, platform: 1 | 2, st: StationData, trains: readonly DueTrain[]): void {
  const { w, row: h } = LED_SHEET;
  const text = fitText(ctx);
  ctx.textBaseline = 'middle';
  for (const ml of [false, true]) {
    const y = (platform - 1 + (ml ? 2 : 0)) * h;
    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(0, y, w, h);
    ctx.fillStyle = '#ffa526';
    ctx.shadowColor = '#ff8a00';
    ctx.shadowBlur = 5;
    trains.forEach(({ dest, min }, i) => {
      const mid = y + (i ? 94 : 42);
      const ends = dest.code === st.code;
      ctx.textAlign = 'left';
      text(String(i + 1), 22, mid, 42, 40, 600);
      if (ml) text(ends ? 'ഇവിടെ അവസാനിക്കും' : dest.nameMl, 70, mid, 36, 400, 600);
      else text(ends ? 'Terminates here' : dest.name, 70, mid, 40, 400, 600);
      ctx.textAlign = 'right';
      if (ml) text(`${min} മിനിറ്റ്`, 618, mid, 30, 138, 600);
      else text(`${min} min`, 618, mid, 36, 138, 600);
    });
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(8,8,10,0.55)';
    for (let x = 0; x < w; x += 4) ctx.fillRect(x, y, 1.3, h);
    for (let k = 0; k < h; k += 4) ctx.fillRect(0, y + k, w, 1.3);
  }
}

function makeSignSheet(st: StationData): THREE.CanvasTexture {
  return canvasTexture(SHEET.w, SHEET.h, (ctx) => {
    const text = fitText(ctx);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    // Name on the outside of the building
    ctx.fillStyle = '#f4f6f4';
    ctx.fillRect(0, 0, 1024, 200);
    ctx.fillStyle = '#0b8c8c';
    ctx.fillRect(0, 0, 1024, 16);
    ctx.fillStyle = '#12343a';
    text(st.name, 512, 72, 84, 960, 800);
    text(`${st.nameMl}   ${st.nameHi}`, 512, 154, 50, 960);
    paintGrime(ctx, { seed: 33 + st.index, amount: 0.7, area: [0, 0, 1024, 200] });

    // Navy name board on posts
    ctx.fillStyle = NAVY;
    ctx.fillRect(640, 200, 330, 200);
    ctx.fillStyle = '#3f7fd0';
    ctx.fillRect(640, 382, 330, 18);
    ctx.fillStyle = '#fff';
    text(st.nameMl, 805, 238, 44, 300);
    text(st.name, 805, 292, 44, 300, 800);
    text(st.nameHi, 805, 346, 40, 300);

    // Red plate at the platform ends
    ctx.fillStyle = '#d3242b';
    ctx.fillRect(640, 400, 250, 100);
    ctx.fillStyle = '#fff';
    text('പ്രവേശനം ഇല്ല', 765, 419, 24, 230);
    text('No entry beyond this point', 765, 450, 24, 230, 800);
    text('प्रवेश निषेध', 765, 480, 24, 230);

    // Digital clock
    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(640, 500, 230, 80);
    ctx.fillStyle = '#ff2b20';
    ctx.shadowColor = '#ff2b20';
    ctx.shadowBlur = 8;
    ctx.font = '800 62px ui-monospace, Menlo, monospace';
    ctx.fillText('10:24', 755, 543);
    ctx.shadowBlur = 0;

    // Stop board for three-car trains
    ctx.fillStyle = '#111827';
    ctx.fillRect(890, 400, 110, 130);
    ctx.fillStyle = '#f5c518';
    ctx.fillRect(896, 406, 98, 118);
    ctx.fillStyle = '#111827';
    text('3C', 945, 446, 52, 90, 900);
    text('STOP', 945, 494, 26, 90, 900);

    // Hanging platform numbers: navy with a lime shoulder and a blue disc
    for (const n of [1, 2]) {
      const x = (n - 1) * 150;
      ctx.fillStyle = NAVY;
      ctx.fillRect(x, 460, 150, 270);
      ctx.fillStyle = LIME;
      ctx.beginPath();
      ctx.moveTo(x, 460);
      ctx.lineTo(x + 150, 460);
      ctx.lineTo(x + 150, 585);
      ctx.quadraticCurveTo(x + 148, 602, x + 128, 606);
      ctx.lineTo(x, 628);
      ctx.fill();
      ctx.fillStyle = '#1d6fc4';
      ctx.beginPath();
      ctx.arc(x + 78, 532, 50, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      text(String(n), x + 78, 536, 76, 80, 600);
      text('പ്ലാറ്റ്ഫോം', x + 75, 664, 32, 134);
      text('Platform', x + 75, 700, 27, 134, 600);
      const f = 300 + (n - 1) * 60;
      ctx.fillStyle = NAVY;
      ctx.fillRect(f, 520, 60, 110);
      ctx.fillStyle = LIME;
      ctx.fillRect(f, 520, 60, 58);
      ctx.fillStyle = '#1d6fc4';
      ctx.beginPath();
      ctx.arc(f + 30, 549, 21, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      text(String(n), f + 30, 551, 32, 40);
    }
    // Label on the third-rail cover
    ctx.fillStyle = '#d3242b';
    ctx.fillRect(420, 520, 220, 50);
    ctx.fillStyle = '#fff';
    text('DANGER 750V DC', 530, 546, 24, 200, 800);
  });
}

function signQuad(w: number, h: number, region: keyof typeof REGION): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const [x, y, rw, rh] = REGION[region];
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (x + uv.getX(i) * rw) / SHEET.w, 1 - (y + (1 - uv.getY(i)) * rh) / SHEET.h);
  }
  return g;
}

/** An LED board, showing its English half of the sheet. */
function ledQuad(w: number, h: number, platform: 1 | 2): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - ((platform - uv.getY(i)) * LED_SHEET.row) / LED_SHEET.h);
  return g;
}

export const BAY_M = 7.5;
/** The lower chord of the roof's arches is this far inside the roof. */
const LOWER_CHORD_M = 0.95;
/** Floor of the concourse below the rails. */
const CONCOURSE_FLOOR_M = 5.9;

/** The tube lights hang this far in from the edge of a platform. */
const TUBES_IN_M = 0.9;
/** Half the width of the piers under a station, which stand in the median of the road. */
export const STATION_PIER_HALF_M = 1.1;
/** From the middle of the line to that of a street entrance, which stands on the footpath. */
export const HALL_OUT_M = 13.4;
/** Ceiling of the underground stations: over the platforms, and over the tracks. */
export const STATION_CEILING = { side: 5.6, middle: 6.3, middleHalf: 4.7 } as const;

/**
 * All 25 elevated stations. Platforms, walls, roof and concourse are swept along the track, so
 * they follow every curve and keep a constant gap to the coaches. Everything static is merged into
 * a handful of meshes per station.
 *
 * Built from photographs of the real platforms: polished blue-grey granite with a flamed edge and a
 * thin yellow line, short lengths of guiding tile, round grey-green columns on stone plinths,
 * tubular arches under a corrugated roof with skylight strips, grey panels in black frames with
 * white louvres above, amber LED boards, navy and lime platform signs.
 */
/** All stations of a line, one a step. */
export function* buildStationsSteps(
  spline: TrackSpline,
  stations: StationData[],
  opts: {
    /** Street level under the line; 0 where not given. */
    groundAt?: (s: number) => number;
    /** A station with another road passing under its middle: no columns there, and the street entrances moved out. */
    openBelow?: { code: string; hallShift: number };
    /** How far from the middle of the line the street entrances stand, where the usual place is not free. */
    hallOut?: (s: number, side: 1 | -1) => number;
    /** Where trains go from here, forwards (`up`) and back, if not to the first and last of `stations`. */
    ends?: { up: StationData; down: StationData };
    /** Stations in a tunnel: no roof, no building and no columns down to a street. */
    underground?: (code: string) => boolean;
    /** Platform lights of another line, borrowed while the train is on this one. */
    lamps?: THREE.PointLight[];
    /** Stations whose platforms include a standing traveler with a suitcase. */
    luggageStations?: ReadonlySet<string>;
    /** Frames at street level for the two entrances of an underground station. */
    surfaceHalls?: (code: string) => readonly THREE.Matrix4[];
  } = {}
): Generator<void, StationsSystem> {
  const group = new THREE.Group();
  group.name = 'stations';
  const termini = opts.ends ?? { up: stations[stations.length - 1], down: stations[0] };
  const people = buildPassengers(spline);
  group.add(people.group);

  const tex = {
    granite: makeGraniteTexture(),
    coping: makeCopingTexture(),
    line: makeLineTexture(),
    doorMark: makeDoorMarkTexture(),
    louvre: makeLouvreTexture(),
    tactile: makeTactileTexture(),
    clad: makeCladdingTexture(),
    sheet: makeSheetTexture(),
    solar: makeSolarTexture(),
    panel: makePanelTexture(),
    garden: makeVerticalGardenTexture(),
    way: makeWayTexture(),
    pier: makePierTexture(),
    slab: dirtyPaint('#ffffff', 34),
  };
  const roofTex = makeRoofTextures();
  const signTextures: THREE.Texture[] = [roofTex.map, roofTex.glow];
  const signMats: THREE.MeshStandardMaterial[] = [];

  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  /** Surfaces under the station lights glow faintly with their own colour at night. */
  const lit = (p: THREE.MeshStandardMaterialParameters) =>
    std({ ...p, emissive: p.map ? 0xffffff : p.color, emissiveMap: p.map ?? null, emissiveIntensity: 0 });
  const mats = {
    granite: lit({ map: tex.granite, roughness: 0.24, metalness: 0.05, envMapIntensity: 0.9 }),
    coping: lit({ map: tex.coping, roughness: 0.7 }),
    line: lit({ map: tex.line, roughness: 0.6 }),
    doorMark: lit({ map: tex.doorMark, roughness: 0.4, transparent: true, depthWrite: false }),
    tactile: lit({ map: tex.tactile, roughness: 0.75 }),
    clad: lit({ map: tex.clad, roughness: 0.35 }),
    black: lit({ color: 0x1b1c1f, roughness: 0.22, metalness: 0.1 }),
    louvre: lit({ map: tex.louvre, roughness: 0.5, metalness: 0.1 }),
    plinth: lit({ color: 0xa9b5bf, roughness: 0.5 }),
    white: lit({ color: 0xe9edee, roughness: 0.45 }),
    navy: lit({ color: 0x171f52, roughness: 0.4 }),
    cable: std({ color: 0x2f5f94, roughness: 0.6 }),
    leaf: std({ color: 0x4f8f3a, roughness: 0.6, side: THREE.DoubleSide }),
    sheet: lit({ map: tex.sheet, roughness: 0.55, metalness: 0.2 }),
    steel: lit({ color: 0x7d9691, envMapIntensity: 0.6, roughness: 0.5, metalness: 0.25 }),
    stainless: lit({ color: 0xb9c0c2, roughness: 0.28, metalness: 0.8 }),
    teal: lit({ color: 0x118c8a, roughness: 0.45, metalness: 0.15 }),
    roofIn: std({ map: roofTex.map, emissive: 0xffffff, emissiveMap: roofTex.glow, emissiveIntensity: 0.9, roughness: 0.7 }),
    roofOut: std({ map: roofGrimeMap(), color: 0xc9d0cf, roughness: 0.45, metalness: 0.35 }),
    solar: std({ map: tex.solar, roughness: 0.18, metalness: 0.5 }),
    panel: std({ map: tex.panel, roughness: 0.42, metalness: 0.2 }),
    glass: std({ color: 0x35545c, roughness: 0.08, metalness: 0.7, emissive: 0xffe2ab, emissiveIntensity: 0 }),
    clear: std({ color: 0xcfe4e6, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.25, depthWrite: false }),
    garden: std({ map: tex.garden, roughness: 0.95 }),
    concrete: std({ map: tex.slab, color: 0xb7b4ab, roughness: 0.95 }),
    // As the piers of the viaduct: see pierLook.ts
    pier: stained(std({ map: tex.pier, roughness: 0.95 })),
    led: std({ color: 0xffffff, emissive: 0xf4fbff, emissiveIntensity: 1, roughness: 0.4 }),
    blob: people.shadowMaterial,
    yellow: lit({ color: 0xe9bd2c, roughness: 0.6 }),
    tread: lit({ color: 0x4b5054, roughness: 0.45, metalness: 0.5 }),
    way: lit({ map: tex.way, roughness: 0.5 }),
  };
  tex.slab.repeat.set(0.25, 0.25);
  // Only the edge of the roof and bands outside are teal. At night they glow in their plain colour.
  mats.teal.map = grimeMap(0.5);
  const drives = makeDrives();
  const movingMats = {
    stainless: drives.material(mats.stainless),
    tread: drives.material(mats.tread),
    yellow: drives.material(mats.yellow),
    led: drives.material(mats.led),
    clear: drives.material(mats.clear),
  };
  const litMats = (['granite', 'coping', 'line', 'doorMark', 'tactile', 'clad', 'black', 'sheet', 'louvre', 'plinth', 'white', 'steel', 'stainless', 'teal', 'yellow', 'tread'] as const).map(
    (k) => mats[k]
  );
  litMats.push(movingMats.stainless, movingMats.tread, movingMats.yellow);

  const quads = {
    ext: signQuad(9.2, 1.8, 'wall'),
    entry: signQuad(3.1, 0.6, 'wall'),
    pid1: ledQuad(2.5, 0.51, 1),
    pid2: ledQuad(2.5, 0.51, 2),
    board: signQuad(1.05, 0.64, 'board'),
    noEntry: signQuad(0.8, 0.32, 'noEntry'),
    clock: signQuad(0.8, 0.28, 'clock'),
    stop: signQuad(0.5, 0.59, 'stop'),
    plat1: signQuad(0.62, 1.12, 'plat1'),
    plat2: signQuad(0.62, 1.12, 'plat2'),
    flag1: signQuad(0.24, 0.44, 'flag1'),
    flag2: signQuad(0.24, 0.44, 'flag2'),
  };
  const markGeo = new THREE.PlaneGeometry(MARK.w, MARK.d).rotateX(-Math.PI / 2);
  const columnGeo = new THREE.CylinderGeometry(0.17, 0.17, 1, 14, 1, true);
  const planterGeo = new THREE.CylinderGeometry(0.27, 0.22, 0.62, 18);
  const domeGeo = new THREE.SphereGeometry(0.11, 12, 8);
  const palmGeo = makePottedPalm();

  const T = PLATFORM_TOP_M;
  const W = PLATFORM_WIDTH_M;
  const centre = (s: number) => -spline.getTrackCentreAt(s) * 0.5;
  type Built = {
    shell: THREE.Group; detail: THREE.Group; from: number; to: number; under: boolean;
    st: StationData; ledTex: THREE.CanvasTexture;
    /** What the train describers of platforms 1 and 2 say. */
    shown: [string, string];
  };

  let player: PlayerTrain | null = null;
  let playerReversed = false;
  function setPlayerTrain(train: PlayerTrain | null, reversed: boolean): void {
    player = train;
    playerReversed = reversed;
  }

  /** Booked times towards the end of the line, and back. */
  const clocks = { up: new LineClock(stations, false), down: new LineClock(stations, true) };

  /** Sets the language of the describers of a station, and draws them again if they have something else to say. */
  function updateDescribers(b: Built, worldS: number, sec: number, others: readonly { s: number }[]): void {
    b.ledTex.offset.y = Math.floor(sec / LANGUAGE_SEC) % 2 ? -0.5 : 0;
    for (const platform of [1, 2] as const) {
      // Trains keep left, so those on the right-hand track, at platform 1, are bound for the start of the line
      const reversed = platform === 1;
      const dest = reversed ? termini.down : termini.up;
      const clock = reversed ? clocks.down : clocks.up;
      const code = b.st.code;
      let trains: Approach[] = [];
      if (playerReversed !== reversed) trains = others.map((o) => ({ dest, sec: clock.secTo(code, o.s) }));
      else if (player?.codes.has(code)) trains = [{ dest: player.dest, sec: clock.secTo(code, worldS) }];
      const next = nextTrains(trains, dest, sec - clock.bookedAt(code));
      const shown = next.map((t) => `${t.dest.code} ${t.min}`).join();
      if (b.shown[platform - 1] === shown) continue;
      b.shown[platform - 1] = shown;
      drawDescriber((b.ledTex.image as HTMLCanvasElement).getContext('2d')!, platform, b.st, next);
      b.ledTex.needsUpdate = true;
    }
  }

  function buildStation(st: StationData, i: number): Built {
    const { from, to } = platformZone(st, spline);
    const mid = (from + to) / 2;
    const under = opts.underground?.(st.code) ?? false;
    const steps = ribbonSteps(spline, from, to, 6);
    const shell = new GeoBatch();
    const detail = new GeoBatch();

    const edges = new Map<number, number>();
    const edge = (s: number) => {
      let e = edges.get(s);
      if (e === undefined) edges.set(s, (e = platformEdgeAt(spline, s)));
      return e;
    };
    /** Lateral position `d` metres back from the edge of a platform. */
    const lat = (side: 1 | -1, s: number, d: number) =>
      side === 1 ? edge(s) + d : -spline.getTrackCentreAt(s) - edge(s) - d;
    /** Local frame on a platform: +X away from the track on either side, +Z back along the line. */
    const spot = (side: 1 | -1, s: number, d: number, up: number, yaw = 0) =>
      frameAt(spline, s, lat(side, s, d), up, yaw);
    const rib = (
      b: GeoBatch,
      key: string,
      side: 1 | -1,
      p: Profile,
      o: { closed?: boolean; uv?: [number, number]; caps?: boolean; steps?: number[] } = {}
    ) => {
      const prof: Profile = side === 1 ? p : p.map(([r, u]) => [-r, u] as [number, number]).reverse();
      b.ribbon(key, spline, o.steps ?? steps, prof, {
        closed: o.closed,
        caps: o.caps,
        uv: o.uv,
        v0: from,
        offset: (s) => lat(side, s, 0),
      });
    };
    // --- What hangs over the platforms reaches up to this ---------------------------------------------
    const halfSpan = spline.getTrackCentreAt(mid) / 2 + edge(mid) + W + 0.9;
    const eave = 5.35;
    const roofRise = 3.1;
    const R = (halfSpan * halfSpan + roofRise * roofRise) / (2 * roofRise);
    /** Height of the roof `d` metres back from the edge of a platform, or of an arch `drop` metres inside it. */
    const roofOver = (s: number, d: number, drop: number): number => {
      const x = spline.getTrackCentreAt(s) / 2 + edge(s) + d;
      if (under) return x < STATION_CEILING.middleHalf ? STATION_CEILING.middle : STATION_CEILING.side;
      return eave + roofRise - R + Math.sqrt((R - drop) ** 2 - x * x);
    };
    const bar = (r0: number, r1: number, u0: number, u1: number): Profile => [[r0, u1], [r1, u1], [r1, u0], [r0, u0]];

    const frames: number[] = [];
    const bays = Math.max(1, Math.round((to - from) / BAY_M));
    for (let k = 0; k <= bays; k++) frames.push(from + ((to - from) * k) / bays);
    const bay = (to - from) / bays;
    const moving = new MovingParts();
    const access = { [1]: platformAccess(from, to, bays, 1, under), [-1]: platformAccess(from, to, bays, -1, under) };
    /** Rise of the flights: down to the concourse, or up to the hall over the platforms. */
    const rise = under ? 6.4 : T + CONCOURSE_FLOOR_M;
    const run = rise / PITCH;

    for (const side of [1, -1] as const) {
      // Floor, flamed edge with a shadow gap underneath, yellow line
      const no = side === 1 ? 1 : 2;
      const stopS = noseStopS(st, side === 1);
      const doors = DOOR_OFFSETS_M.map((o) => stopS + side * o);
      const marks = floorMarkOffsets(side === 1 ? to - stopS : stopS - from).map((o) => stopS + side * o);
      const ways = access[side];
      const wells = [ways.lift, ...ways.flights.map((f) => f.taken)];
      const openings = under ? [] : wells;
      for (const [a, b] of pieces(from, to, openings)) {
        const cut = openings.some((o) => within((a + b) / 2, o));
        const span = ribbonSteps(spline, a, b, 6);
        rib(shell, 'granite', side, [[YELLOW_LINE_M.to, T], [cut ? WELL_M.from : W, T]], { uv: [1 / 1.8, 1 / 2.4], steps: span });
        rib(shell, 'concrete', side, [[cut ? WELL_M.from : W + 0.3, T - 0.35], [0.3, T - 0.35]], { steps: span });
      }
      rib(shell, 'coping', side, [[0.3, -0.42], [0.3, T - 0.22], [0, T - 0.22], [0, T], [YELLOW_LINE_M.from, T]], { uv: [0.6, 0.6] });
      rib(shell, 'line', side, [[YELLOW_LINE_M.from, T], [YELLOW_LINE_M.to, T]], { uv: [1 / 0.16, 1 / 3.2] });
      for (const u of [0.12, 0.2, 0.3, 0.42]) {
        rib(detail, 'cable', side, [[0.27, u - 0.42], [0.25, u - 0.4], [0.27, u - 0.36]]);
      }
      // Parapet, with the outside of the building in white panels
      rib(shell, 'clad', side, [[W, T], [W, T + 1.05]], { uv: [1 / 1.05, 1 / 1.5] });
      rib(shell, 'black', side, [[W, T + 1.05], [W + 0.28, T + 1.05]]);
      if (under) rib(shell, 'clad', side, [[W + 0.05, T + 1.05], [W + 0.05, 4.0]], { uv: [1 / 1.05, 1 / 1.5] });
      else rib(shell, 'panel', side, [[W + 0.28, T + 1.05], [W + 0.28, -1.1]], { uv: [1 / 1.5, 1 / 1.5] });
      // Eaves sheeting and rails across the open side
      rib(shell, 'sheet', side, [[W + 0.05, 4.0], [W + 0.05, 5.5]], { uv: [1.6, 0.6] });
      if (!under) rib(shell, 'panel', side, [[W + 0.2, 5.5], [W + 0.2, 4.0]], { uv: [1 / 1.5, 1 / 1.5] });
      rib(shell, 'steel', side, bar(W + 0.02, W + 0.22, 3.86, 4.02), { closed: true });
      // Services above the platform edge
      rib(detail, 'stainless', side, bar(0.3, 0.62, 4.42, 4.52), { closed: true });
      rib(detail, 'steel', side, bar(0.86, 0.94, 4.4, 4.48), { closed: true });

      frames.forEach((s, k) => {
        const last = k === frames.length - 1;
        // Round column on a stone plinth, forked to the arch
        const toWall = !under && within(s, ways.all);
        const c = spot(side, s, toWall ? W - 0.1 : W - 0.42, 0);
        // Under the ground none stands in the way of a flight that goes up
        const inFlight = (at: number) => under && ways.flights.some((f) => (at - f.startS) * f.dir > -0.6 && (at - f.startS) * f.dir < run);
        if (!inFlight(s)) {
          shell.add('steel', columnGeo, c.clone().multiply(at(0, T + 2.2, 0)).scale(new THREE.Vector3(1, 4.4, 1)));
          // Beside the stairs and escalators they stand against the wall, bare, to leave the way free
          if (!toWall) {
            detail.box('plinth', 0.74, 1.1, 0.74, c.clone().multiply(at(0, T + 0.55, 0)));
            detail.box('black', 0.76, 0.1, 0.76, c.clone().multiply(at(0, T + 0.05, 0)));
          }
        }
        const top = new THREE.Vector3(0, 4.6, 0).applyMatrix4(c);
        for (const reach of [2.1, 0.9]) {
          detail.beam('steel', top, new THREE.Vector3(-side * reach, reach > 1 ? 6.75 : 6.2, 0).applyMatrix4(c), 0.13);
        }
        for (const d of [0.46, 0.9]) {
          detail.beam(
            'steel',
            new THREE.Vector3(0, 4.45, 0).applyMatrix4(spot(side, s, d, 0)),
            new THREE.Vector3(0, roofOver(s, d, LOWER_CHORD_M), 0).applyMatrix4(spot(side, s, d, 0)),
            0.035
          );
        }
        if (last) return;
        // One unbroken line of tube lights over the edge
        for (const f of [0.25, 0.75]) detail.box('led', 0.11, 0.06, bay * 0.47, spot(side, s + bay * f, TUBES_IN_M, 4.36));
        if (under) {
          // Recessed LED strips flanked by HVAC/smoke-extract plenum louvres and acoustic soffit ribs
          for (const f of [0.25, 0.75]) {
            const here = s + bay * f;
            if (inFlight(here) || within(here, ways.lift, 1.2)) continue;
            detail.box('led', 0.6, 0.05, bay * 0.3, spot(side, s + bay * f, W - 1.7, 5.57));
            detail.box('black', 0.42, 0.1, bay * 0.42, spot(side, s + bay * f, W - 2.6, 5.56));
          }
          if (!inFlight(s)) detail.box('white', 1.8, 0.14, 0.24, spot(side, s, W - 1.9, 5.52));
          // Fire-hose & SOS emergency beacon cabinet on the wall at every third bay
          if (k % 3 === 1 && !inFlight(s + bay * 0.5) && !within(s + bay * 0.5, ways.lift, 0.6)) {
            const em = spot(side, s + bay * 0.5, W - 0.06, T);
            detail.box('stainless', 0.24, 1.35, 0.78, em.clone().multiply(at(0, 0.85, 0)));
            detail.box('teal', 0.26, 0.18, 0.74, em.clone().multiply(at(0, 1.42, 0)));
            detail.box('led', 0.14, 0.14, 0.14, em.clone().multiply(at(0, 1.59, 0)));
          }
          return;
        }
        // White louvres either side of a glazed window above the parapet
        const s1 = frames[k + 1];
        const facing = side === 1 ? -Math.PI / 2 : Math.PI / 2;
        const lo = T + 1.05;
        const wallH = 3.9 - lo;
        const third = (bay - 0.5) / 3;
        for (const f of [-1, 1]) {
          const m = spot(side, (s + s1) / 2 + f * third, W + 0.1, lo + wallH / 2, facing);
          detail.box('louvre', third - 0.06, wallH, 0.08, m);
        }
        const win = spot(side, (s + s1) / 2, W + 0.1, lo + wallH / 2, facing);
        detail.box('clear', third - 0.06, wallH - 0.1, 0.02, win);
        for (const x of [-0.5, -0.17, 0.17, 0.5]) detail.box('white', 0.06, wallH, 0.07, win.clone().multiply(at(x * (third - 0.08), 0, 0)));
        for (const u of [-0.5, 0, 0.5]) detail.box('white', third, 0.06, 0.07, win.clone().multiply(at(0, u * wallH, 0)));
      });

      // Hanging signs face both ways along the platform
      const hang = (q: keyof typeof quads, w: number, h: number, s: number, d: number, up: number, deep = 0.07, mat = 'sign') => {
        const m = spot(side, s, d, up);
        detail.box('black', w + 0.05, h + 0.05, deep, m);
        detail.add(mat, quads[q], m.clone().multiply(at(0, 0, deep / 2 + 0.012)));
        detail.add(mat, quads[q], m.clone().multiply(at(0, 0, -deep / 2 - 0.012, 0, Math.PI)));
        for (const x of w > 0.7 ? [-w * 0.36, w * 0.36] : [0]) {
          // Up to the sheets of the roof, which slope from one rod to the next
          const rod = roofOver(s, d + side * x, 0.1) - up - h / 2;
          detail.box('steel', 0.05, rod, 0.05, m.clone().multiply(at(x, (h + rod) / 2, 0)));
        }
      };
      const along = (f: number) => from + (to - from) * f;
      /** The place `f` of the way along, moved off the stairs, escalators and lift if it falls among them. */
      const beside = (f: number, half: number) => {
        const s = along(f);
        const [a, b] = ways.all;
        return !within(s, ways.all, half) ? s : s - a < b - s ? a - half : b + half;
      };
      const planterS = [0.055, 0.29, 0.66, 0.955].map((f) => beside(f, 0.5));
      for (const f of [0.1, 0.5, 0.9]) hang(no === 1 ? 'plat1' : 'plat2', 0.62, 1.12, along(f), 1.7, 3.55);
      // LED train describers
      for (const f of [0.24, 0.76]) hang(no === 1 ? 'pid1' : 'pid2', 2.5, 0.51, along(f), 2.25, 3.35, 0.2, 'describer');
      const head = side === 1 ? from : to;
      hang('clock', 0.8, 0.28, head + side * 4, 1.5, 3.3);

      // Navy name boards on black posts, turned to the train
      for (const f of [0.17, 0.4, 0.62, 0.85]) {
        const m = spot(side, beside(f, 1.5), W - 0.95, T, side === 1 ? -Math.PI / 2 : Math.PI / 2);
        for (const x of [-0.56, 0.56]) detail.box('black', 0.07, 2.15, 0.07, m.clone().multiply(at(x, 1.07, 0)));
        detail.box('navy', 1.08, 0.67, 0.06, m.clone().multiply(at(0, 1.82, 0)));
        detail.add('sign', quads.board, m.clone().multiply(at(0, 1.82, 0.042)));
        detail.add('sign', quads.board, m.clone().multiply(at(0, 1.82, -0.042, 0, Math.PI)));
        detail.box('black', 1.1, 0.06, 0.06, m.clone().multiply(at(0, 0.3, 0)));
      }

      // Stairs one way, escalators the other, and the lift between them
      const middle = (WELL_M.from + WELL_M.to) / 2;
      const half = (WELL_M.to - WELL_M.from) / 2;
      for (const f of ways.flights) {
        // The frame of a flight is at its top, and looks down it
        const down = (under ? -f.dir : f.dir) as 1 | -1;
        const m = spot(side, under ? f.startS + f.dir * run : f.startS, middle, under ? T + rise : T, down === 1 ? Math.PI : 0);
        /** Which way the track lies in that frame. */
        const track = side * down;
        if (under) addShaftUp(detail, m, half, STATION_CEILING.side - T, rise, run);
        else {
          const open = f.taken[1] - f.taken[0];
          addShaftDown(detail, m, half, open, rise, run);
          addWellGuard(detail, m, half, open, [track]);
        }
        if (f.kind === 'stairs') addStairs(detail, m, { x0: -half + 0.02, x1: half - 0.02, rise, run, glass: under });
        else for (const x of [1, -1]) addEscalator(detail, moving, m, { x: (x * half) / 2, width: half - 0.02, rise, run, up: x === track });
        const boardS = f.startS - f.dir * 0.5;
        addWayBoard(detail, spot(side, boardS, middle - 0.15, T), f.kind, (x) => under ? STATION_CEILING.side - T : roofOver(boardS, middle - 0.15 + side * x, 0.1) - T);
      }
      addLift(detail, moving, spot(side, ways.liftS, middle, under ? T + rise : T), {
        size: [2 * LIFT_HALF_M, 2 * half],
        door: -side as 1 | -1,
        drop: rise,
        glass: under ? [-rise, STATION_CEILING.side - T - rise] : [0, 2.8],
        shaft: under ? [STATION_CEILING.side - T - rise, 2.5] : [-rise, -0.02],
        floors: [under ? 'lower' : 'upper'],
        startsLow: side === 1,
        cap: !under,
      });

      // The guiding tiles lead from them to the platform edge
      const tile = (s0: number, s1: number, d0: number, d1: number) =>
        rib(detail, 'tactile', side, [[d0, T + 0.007], [d1, T + 0.007]], {
          uv: [1 / 0.3, 1 / 0.3],
          steps: ribbonSteps(spline, s0, s1, 6),
        });
      // The paths meet the edge between the painted places, clear of the queues
      const gaps = marks.slice(1).map((s, k) => (s + marks[k]) / 2);
      const gapNear = (s: number) => gaps.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a));
      const ends = [gapNear(ways.liftS - 5), gapNear(ways.liftS + 5)];
      const heads = ways.flights.map((f) => f.startS - f.dir * 1.0);
      const LANE = [1.6, 2.15] as const;
      tile(Math.min(...ends, ...heads) - 0.3, Math.max(...ends, ...heads) + 0.3, LANE[0], LANE[1]);
      tile(ways.liftS - 0.3, ways.liftS + 0.3, LANE[1], WELL_M.from - 0.05);
      for (const s of heads) tile(s - 0.3, s + 0.3, LANE[1], 3.4);
      for (const s of ends) tile(s - 0.42, s + 0.42, 0.95, LANE[0]);

      // Queue and exit marking at every door, and on along the rest of the platform
      for (const s of marks) {
        const m = spot(side, s, YELLOW_LINE_M.to + MARK.d / 2, T + 0.011, side === 1 ? -Math.PI / 2 : Math.PI / 2);
        detail.add('doorMark', markGeo, m);
      }

      // Perforated steel seats, planters with areca palms, cameras
      const seats: THREE.Matrix4[] = [];
      for (const f of [0.12, 0.33, 0.7, 0.93]) {
        const benchS = beside(f, 1.1);
        const b = spot(side, benchS, W - 0.62, T);
        detail.box('stainless', 0.46, 0.04, 1.9, b.clone().multiply(at(0, 0.45, 0)));
        detail.box('stainless', 0.04, 0.5, 1.9, b.clone().multiply(at(side * 0.235, 0.68, 0, 0, 0, side * -0.12)));
        for (const z of [-0.7, -0.23, 0.23, 0.7]) {
          const seatS = benchS + z;
          const intersectsSupport = frames.some((s) => Math.abs(s - seatS) < 1.1);
          const intersectsPlanter = planterS.some((s) => Math.abs(s - seatS) < 1.1);
          if (!intersectsSupport && !intersectsPlanter) {
            seats.push(b.clone().multiply(at(-side * 0.06, 0, z, 0, -side * (Math.PI / 2))));
          }
        }
        for (const z of [-0.7, 0.7]) detail.box('black', 0.4, 0.44, 0.06, b.clone().multiply(at(0, 0.22, z)));
      }
      for (const s of planterS) {
        const f = (s - from) / (to - from);
        const b = spot(side, s, W - 0.55, T, f * 40);
        detail.add('stainless', planterGeo, b.clone().multiply(at(0, 0.31, 0)));
        detail.add('leaf', palmGeo, b.clone().multiply(at(0, 0.6, 0)));
      }
      for (let k = 1; k < frames.length - 1; k += 3) {
        if (within(frames[k], ways.all)) continue;
        const m = spot(side, frames[k], W - 0.8, 3.35);
        detail.add('white', domeGeo, m);
        detail.box('white', 0.09, 0.09, 0.3, m.clone().multiply(at(0, 0.18, 0.24, 0.2)));
        // Arm from the column
        detail.box('white', 0.42, 0.06, 0.26, m.clone().multiply(at(side * 0.19, 0.13, 0.05)));
      }

      // The platform is hollow; a wall closes it at both ends, down to the deck and past the deck's edge
      for (const s of [from + 0.06, to - 0.06]) {
        const slab = Math.max(0.3, 4.35 - spline.getTrackCentreAt(s) / 2 - edge(s));
        shell.box('concrete', slab, T + 0.41, 0.1, spot(side, s, slab / 2, (T - 0.43) / 2));
        shell.box('concrete', W + 0.27 - slab, T + 1.09, 0.1, spot(side, s, (W + 0.27 + slab) / 2, (T - 1.11) / 2));
      }

      // Both ends: railing, a white equipment cabinet with a black-framed front, red plate, small number
      for (const [s, dir] of [[from + 0.15, 1], [to - 0.15, -1]] as const) {
        const e = spot(side, s, W / 2 + 0.25, T);
        for (const u of [0.35, 0.7, 1.08]) detail.box('stainless', W - 0.6, 0.05, 0.05, e.clone().multiply(at(0, u, 0)));
        for (const x of [-1.85, -0.9, 0, 0.9, 1.85]) detail.box('stainless', 0.05, 1.1, 0.05, e.clone().multiply(at(x, 0.55, 0)));
        const cab = spot(side, s + dir * 1.0, W - 1.45, T, dir === 1 ? Math.PI : 0);
        detail.box('white', 1.15, 2.0, 0.6, cab.clone().multiply(at(0, 1.0, 0)));
        detail.box('black', 1.17, 0.95, 0.03, cab.clone().multiply(at(0, 0.55, 0.315)));
        detail.box('plinth', 1.0, 0.8, 0.03, cab.clone().multiply(at(0, 0.55, 0.335)));
        detail.box('glass', 0.42, 0.26, 0.03, cab.clone().multiply(at(-0.27, 1.65, 0.315)));
        detail.box('glass', 0.42, 0.26, 0.03, cab.clone().multiply(at(0.27, 1.65, 0.315)));
        // `hang` draws both faces
        hang('noEntry', 0.8, 0.32, s + dir * 0.6, 2.4, 2.95);
        hang(no === 1 ? 'flag1' : 'flag2', 0.24, 0.44, s + dir * 0.6, 1.55, 3.05);
      }
      // Stop board at the berthing point of trains on this track, hung clear of the coaches
      const stop = spot(side, stopS, 0.34, 2.95, side === 1 ? Math.PI : 0);
      detail.box('black', 0.54, 0.63, 0.05, stop);
      detail.add('sign', quads.stop, stop.clone().multiply(at(0, 0, 0.036)));
      detail.box('steel', 0.05, 1.3, 0.05, stop.clone().multiply(at(0, 0.92, 0)));
      detail.box('tactile', 0.62, 0.01, 0.3, spot(side, stopS, 0.32, T + 0.014));

      people.addCrowd(detail, from, to, side, (i + 1) * 977 + side, seats, doors, opts.luggageStations?.has(st.code), wells);
    }

    if (under) {
      const h = spline.getTrackCentreAt(mid) / 2 + edge(mid) + W + 0.3;
      const { side, middle, middleHalf: m } = STATION_CEILING;
      // Left out over the flights and the lifts
      const [g0, g1] = ceilingGap(rise, run, side - T);
      const gaps = (k: 1 | -1): Range[] => [
        access[k].lift,
        ...access[k].flights.map((f): Range => {
          const top = f.startS + f.dir * run;
          return f.dir === 1 ? [top - g1, top - g0] : [top + g0, top + g1];
        }),
      ];
      const holes = { [1]: gaps(1), [-1]: gaps(-1) };
      for (const [a, b] of pieces(from, to, [...holes[1], ...holes[-1]])) {
        const s = (a + b) / 2;
        const wide = (k: 1 | -1) => (holes[k].some((o) => within(s, o)) ? spline.getTrackCentreAt(s) / 2 + edge(s) + WELL_M.from : h);
        const [r, l] = [wide(1), wide(-1)];
        shell.ribbon('white', spline, ribbonSteps(spline, a, b, 6), [[r, side], [m, side], [m, middle], [-m, middle], [-m, side], [-l, side]], { offset: centre });
      }
      // Central smoke-exhaust duct plenum along the underground ceiling crown
      shell.ribbon('steel', spline, steps, [[1.1, middle - 0.05], [-1.1, middle - 0.05]], { offset: centre });
      opts.surfaceHalls?.(st.code).forEach((hall, k) => addSurfaceHall(shell, detail, moving, hall, k === 1));
    } else {
    // --- Roof: a shallow arch on lattice trusses ---------------------------------------------------
    const arc = (t: number, drop = 0): [number, number] => {
      const a = Math.asin(halfSpan / R) * t;
      return [(R - drop) * Math.sin(a), eave + roofRise - R + (R - drop) * Math.cos(a)];
    };
    const N = 16;
    const curve = (drop: number): Profile => Array.from({ length: N + 1 }, (_, k) => arc((k / N) * 2 - 1, drop));
    const arcLen = 2 * R * Math.asin(halfSpan / R);
    const roofSteps = ribbonSteps(spline, Math.max(1, from - 1.5), Math.min(spline.totalLengthM - 1, to + 1.5), 6);
    const over = { offset: centre };
    // Each station shows another stretch of the picture
    shell.ribbon('roofOut', spline, roofSteps, curve(0), { ...over, uv: [1 / arcLen, 1 / ROOF_TILE_M], v0: i * 7.3 });
    shell.ribbon('roofIn', spline, roofSteps, curve(0.1).reverse(), { ...over, uv: [1 / arcLen, 1 / bay], v0: from });
    for (const [t0, t1] of [[-0.62, -0.2], [0.2, 0.62]]) {
      const panel: Profile = Array.from({ length: 5 }, (_, k) => arc(t0 + ((t1 - t0) * k) / 4, -0.12));
      const inner = roofSteps.filter((s) => s > from + 6 && s < to - 6);
      if (inner.length > 1) shell.ribbon('solar', spline, inner, panel, { ...over, uv: [0.6, 0.6] });
    }
    for (const t of [-0.92, -0.7, -0.47, -0.23, 0, 0.23, 0.47, 0.7, 0.92]) {
      const [x, y] = arc(t, 0.2);
      detail.ribbon('steel', spline, roofSteps, bar(x - 0.05, x + 0.05, y - 0.08, y + 0.08), { ...over, closed: true });
    }
    // The lower chords end at the walls; only the rafters go on to the eaves
    const toWall = Math.asin((halfSpan - 0.9) / (R - LOWER_CHORD_M)) / Math.asin(halfSpan / R);
    for (const s of frames) {
      const m = frameAt(spline, s, centre(s), 0);
      const low = (t: number) => pt(t * toWall, LOWER_CHORD_M);
      const pt = (t: number, drop: number) => new THREE.Vector3(...arc(t, drop), 0).applyMatrix4(m);
      const K = 14;
      for (let k = 0; k < K; k++) {
        const t0 = (k / K) * 2 - 1;
        const t1 = ((k + 1) / K) * 2 - 1;
        shell.beam('steel', pt(t0, 0.3), pt(t1, 0.3), 0.14, 0.14);
        detail.beam('steel', low(t0), low(t1), 0.11, 0.11);
        detail.beam('steel', low(t0), pt((t0 + t1) / 2, 0.3), 0.06, 0.06);
        detail.beam('steel', pt((t0 + t1) / 2, 0.3), low(t1), 0.06, 0.06);
      }
    }
    for (const s of [roofSteps[0], roofSteps[roofSteps.length - 1]]) {
      const m = frameAt(spline, s, centre(s), 0);
      for (let k = 0; k < N; k++) {
        const a = new THREE.Vector3(...arc((k / N) * 2 - 1, 0.2), 0).applyMatrix4(m);
        const b = new THREE.Vector3(...arc(((k + 1) / N) * 2 - 1, 0.2), 0).applyMatrix4(m);
        shell.beam('teal', a, b, 0.2, 0.32);
      }
    }

    // --- Concourse over the road -------------------------------------------------------------------
    const cFrom = Math.max(from, mid - 44);
    const cTo = Math.min(to, mid + 44);
    const cSteps = ribbonSteps(spline, cFrom, cTo, 6);
    const cw = 9.1;
    const conc = { offset: centre, uv: [1 / 1.5, 1 / 1.5] as [number, number] };
    // Without its top where the stairs, escalators and lifts come down through it, under the platforms
    const reach = bay / 2 + run + 3;
    const { liftS } = access[1];
    for (const [a, b] of pieces(cFrom, cTo, [[liftS - reach, liftS + reach]])) {
      const span = ribbonSteps(spline, a, b, 6);
      if (Math.abs((a + b) / 2 - liftS) < reach) shell.ribbon('panel', spline, span, [[cw, -1.0], [cw, -6.0], [-cw, -6.0], [-cw, -1.0]], conc);
      else shell.ribbon('panel', spline, span, [[-cw, -1.0], [cw, -1.0], [cw, -6.0], [-cw, -6.0]], { ...conc, closed: true, caps: true });
    }
    for (const side of [1, -1]) {
      const band: Profile = [[cw + 0.05, -2.1], [cw + 0.05, -4.1]];
      const p = side === 1 ? band : (band.map(([r, u]) => [-r, u]) as Profile).reverse();
      shell.ribbon('glass', spline, cSteps.slice(2, -2), p, conc);
      const trim: Profile = [[cw + 0.08, -4.6], [cw + 0.08, -5.0]];
      shell.ribbon('teal', spline, cSteps, side === 1 ? trim : (trim.map(([r, u]) => [-r, u]) as Profile).reverse(), conc);
      shell.add('sign', quads.ext, frameAt(spline, mid, centre(mid) + side * (cw + 0.13), -3.1, (side * Math.PI) / 2));
    }
    for (const [s, yaw] of [[cFrom, 0], [cTo, Math.PI]] as const) {
      const m = frameAt(spline, s, centre(s), 0, yaw);
      shell.add('sign', quads.ext, m.clone().multiply(at(0, -3.2, 0.1)));
    }
    /** Rail above the street. */
    const y = spline.sampleAt(mid).y - (opts.groundAt?.(mid) ?? 0);
    const open = opts.openBelow?.code === st.code ? opts.openBelow : null;
    // Rain and road dust mark the piers like those of the open line; under the concourse the water starts lower
    const [railY, street] = [spline.sampleAt(mid).y, spline.sampleAt(mid).y - y];
    addPierPart(shell, railY - CONCOURSE_FLOOR_M, street, () => {
      if (open) for (const x of [-7.6, 7.6]) shell.box('pier', 1.3, 1.5, 27, frameAt(spline, mid, centre(mid) + x, -6.75));
      for (let s = cFrom + 4; s <= cTo - 3; s += 13.3) {
        if (open && Math.abs(s - mid) < 6) continue;
        // One pier in the median with arms to both sides, so that the lanes below stay free
        const m = frameAt(spline, s, centre(s), 0);
        shell.box('pier', 2 * STATION_PIER_HALF_M, y - 6, 1.8, m.clone().multiply(at(0, -(y + 6) / 2, 0)));
        if (Math.round((s - cFrom) / 13.3) % 2 === 0) {
          shell.box('garden', 2 * STATION_PIER_HALF_M + 0.2, 3.6, 2, m.clone().multiply(at(0, -y + 2.2, 0)));
        }
        shell.box('pier', 4.4, 0.9, 1.8, m.clone().multiply(at(0, -7.45, 0)));
        shell.box('pier', 16.6, 1.1, 1.8, m.clone().multiply(at(0, -6.5, 0)));
      }
    });
    // Open platform ends stand on hammerhead piers
    addPierPart(shell, railY - 0.68, street, () => {
      for (const [a, b] of [[from, cFrom], [cTo, to]]) {
        for (let s = a + 6; s < b - 2; s += 12) {
          const m = frameAt(spline, s, centre(s), 0);
          // Up to the underside of the deck
          shell.box('pier', 15.6, 1.42, 1.8, m.clone().multiply(at(0, -1.39, 0)));
          shell.box('pier', 2 * STATION_PIER_HALF_M, y - 2, 1.8, m.clone().multiply(at(0, -(y + 2) / 2, 0)));
        }
      }
    });
    // Street entrances: a glazed hall on each side, with stairs, escalators and a lift
    for (const side of [1, -1] as const) {
      // Over another road both lead away from it, which leaves room for longer flights
      const turned = open !== null && side === 1;
      const limit = open ? 27 : undefined;
      const hallS = mid + side * (16 + (open?.hallShift ?? 0));
      const back = turned ? -1 : 1;
      const out = opts.hallOut?.(hallS, side) ?? HALL_OUT_M;
      const lobbyS = hallS - back * (hallRun(y - CONCOURSE_FLOOR_M, limit) - 4);
      // From just above the pavement to the floor of the concourse
      const rise = spline.sampleAt(hallS).y - (opts.groundAt?.(lobbyS) ?? 0) - CONCOURSE_FLOOR_M - 0.26;
      const hall = frameAt(spline, hallS, centre(mid) + side * out, -CONCOURSE_FLOOR_M, turned ? Math.PI : 0).multiply(at(0, 0, -6.4));
      addStreetHall(shell, detail, moving, hall, { rise, inward: (-side * back) as 1 | -1, reach: out - cw, limit });
      const front = hallExtent(rise, limit)[1];
      detail.add('sign', quads.entry, hall.clone().multiply(at(0, 2.62 - rise, front - 0.55)));
    }
    }
    const signTex = makeSignSheet(st);
    // Apart from the other signs: it is drawn again as the trains come closer
    const ledTex = canvasTexture(LED_SHEET.w, LED_SHEET.h, () => {});
    signTextures.push(signTex, ledTex);
    const sign = std({ map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.25, roughness: 0.5 });
    const describer = std({ map: ledTex, emissive: 0xffffff, emissiveMap: ledTex, emissiveIntensity: 0.25, roughness: 0.5 });
    signMats.push(sign, describer);
    const all = { ...mats, sign, describer };
    const parts = moving.build(movingMats);
    const built: Built = {
      shell: shell.build(all, ['clear']),
      detail: detail.build(all, ['led', 'clear', 'blob', 'sign', 'describer', 'doorMark']),
      from,
      to,
      under,
      st,
      ledTex,
      shown: ['', ''],
    };
    updateDescribers(built, 0, 0, []);
    built.detail.add(...parts);
    built.detail.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.material === mats.doorMark) mesh.renderOrder = 1;
      else if (mesh.material === mats.blob) mesh.renderOrder = 2;
    });
    built.shell.name = `station-${st.code}`;
    group.add(built.shell, built.detail);
    return built;
  }

  yield;
  const built: Built[] = [];
  for (const [i, st] of stations.entries()) {
    built.push(buildStation(st, i));
    yield;
  }
  Object.values(quads).forEach((g) => g.dispose());
  [markGeo, columnGeo, planterGeo, domeGeo, palmGeo].forEach((g) => g.dispose());

  // Two real lights follow the train from station to station; the rest is emissive
  const lamps = opts.lamps ?? [new THREE.PointLight(0xfff1dc, 0, 60, 1.5), new THREE.PointLight(0xfff1dc, 0, 60, 1.5)];
  if (!opts.lamps) lamps.forEach((l) => group.add(l));

  function updateLights(worldS: number, weather: WeatherMode, sec = 0, others: readonly { s: number }[] = []): void {
    let near = built[0];
    let best = Infinity;
    for (const b of built) {
      const mid = (b.from + b.to) / 2;
      const d = Math.abs(mid - worldS);
      b.shell.visible = d < 1700;
      b.detail.visible = d < 420;
      if (b.detail.visible) updateDescribers(b, worldS, sec, others);
      if (d < best) {
        best = d;
        near = b;
      }
    }
    // By day the tubes are on as well, and the skylights help, but the eye is used to more
    const hall = (near.under || isNight(weather) ? 1 : mix(0.6, 0.75, isRain(weather) ? wetNow : 0)) * power * lampLight;
    const lit = (near.under || isNight(weather) ? 1 : isRain(weather) ? 0.35 * wetNow : 0) * power * lampLight;
    // The Blue Line's stations say which hall is lit, unless one of another line is at hand
    if (!opts.lamps || best < 500) {
      const mid = (near.from + near.to) / 2;
      const p = spline.sampleOffset(mid, centre(mid));
      const tubes = spline.getTrackCentreAt(mid) / 2 + platformEdgeAt(spline, mid) + TUBES_IN_M;
      lightHall({ x: p.x, y: p.y, z: p.z, rx: p.pose.rx, rz: p.pose.rz, half: (near.to - near.from) / 2, tubes }, hall);
    }
    if (opts.lamps && best >= 260) return;
    const k = 46 * lit;
    lamps.forEach((l, i) => {
      l.intensity = best < 260 ? k : 0;
      const s = near.from + (near.to - near.from) * (i ? 0.73 : 0.27);
      const p = spline.sampleOffset(s, centre(s));
      l.position.set(p.x, p.y + 4.6, p.z);
    });
  }

  let power = 1;
  let lampLight = 1;
  let weatherNow: WeatherMode = 'day';
  let wetNow = 0;
  function setPower(k: number): void {
    if (k === power) return;
    power = k;
    people.setWaiting(k > 0);
    setWeather(weatherNow, wetNow);
  }

  function setWeather(mode: WeatherMode, wet = rainOf(mode)): void {
    weatherNow = mode;
    wetNow = wet;
    people.setWeather(mode, wet);
    for (const m of litMats) m.emissiveIntensity = byWeather(mode, wet, 0.05, 0.08, 0.03 + 0.17 * power);
    mats.led.emissiveIntensity = movingMats.led.emissiveIntensity = byWeather(mode, wet, 1.1, 1.9, 2.6) * power;
    mats.way.emissiveIntensity = byWeather(mode, wet, 0.3, 0.45, 0.8) * power;
    mats.roofIn.emissiveIntensity = byWeather(mode, wet, 0.85, 0.4, 0.03);
    mats.glass.emissiveIntensity = byWeather(mode, wet, 0.02, 0.3, 0.75) * power;
    signMats.forEach((m) => (m.emissiveIntensity = byWeather(mode, wet, 0.3, 0.5, 0.85) * power));
    mats.panel.roughness = mix(0.42, 0.2, wet);
  }

  function updatePassengers(
    dt: number,
    elapsedSec: number,
    doorProgress: number,
    worldS: number,
    reversed: boolean,
    eye: THREE.Vector3,
    service: ServiceState
  ): void {
    // The escalators and lifts stop with the supply
    if (power > 0) drives.update(dt);
    people.group.visible = people.shadowMaterial.visible = !service.closed;
    // The next platform the train will berth at, or the one it is standing in
    let berth: { frontS: number; key: number; side: 1 | -1 } | null = null;
    // Nobody gets on or off a train that is out of service
    for (const st of service.boarding ? stations : []) {
      const frontS = noseStopS(st, reversed);
      const ahead = reversed ? worldS - frontS : frontS - worldS;
      if (ahead > -130 && ahead < 450) {
        // People head for the doors where the train really stopped, not where it should have
        const stopped = doorProgress > 0 && Math.abs(ahead) < 12;
        berth = { frontS: stopped ? worldS : frontS, key: st.index * 2 + (reversed ? 1 : 0), side: reversed ? 1 : -1 };
        break;
      }
    }
    people.update(dt, elapsedSec, berth, doorProgress, worldS, eye, service.riders);
  }

  function dispose(): void {
    for (const b of built) {
      disposeGroup(b.shell);
      disposeGroup(b.detail);
    }
    people.dispose();
    Object.values(mats).forEach((m) => m.dispose());
    Object.values(movingMats).forEach((m) => m.dispose());
    signMats.forEach((m) => m.dispose());
    Object.values(tex).forEach((t) => t.dispose());
    signTextures.forEach((t) => t.dispose());
  }

  return { group, lamps, setWeather, setPower, setLampLight: (k) => { lampLight = k; }, updateLights, setPlayerTrain, loadPassengers: people.load, riders: people.riders, figures: people.figures, setKeepClear: people.setKeepClear, loadFaces: people.loadFaces, setMasked: people.setMasked, updatePassengers, dispose };
}

export const buildStations = (...args: Parameters<typeof buildStationsSteps>): StationsSystem => finish(buildStationsSteps(...args));
