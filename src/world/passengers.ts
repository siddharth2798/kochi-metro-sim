// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import type { TrackSpline } from '../sim/spline';
import { DOOR_OFFSETS_M, PLATFORM_TOP_M, PLATFORM_WIDTH_M, platformEdgeAt } from './corridor';
import type { WeatherMode } from '../types';
import { MASK_COLOURS, maskGeometry, maskPicture, wearsMask } from './faceMask';
import { GeoBatch, at, frameAt, seededRandom } from './geoKit';
import type { RiderSpot } from './metroTrain';
import { ABOARD_M, EXIT_LANE_HALF_M, QUEUE_M, STAND_BACK_M, pointOn, stepWalk, walkPath } from './platformRules';
import { WELL_M, within, type Range } from './stationAccess';
import { byWeather, rainOf } from '../sim/weather';
import { PEOPLE_BASE, peopleData, type LodInfo, type PersonInfo } from './peopleData';

/**
 * The people are sculpted by tools/people (Blender) and shipped as one small binary and two texture
 * sheets. Everyone standing or sitting is drawn in a single call; only the people walking through
 * the doors have a skeleton.
 */
const FULL_DETAIL_M = 26;
const VISIBLE_M = 300;
/** Farther off a mask is less than a dot. */
const MASK_M = 90;

const CLOTHES = [
  0xf2f3f1, 0xe9e4d8, 0xb9cfe4, 0x7fa3cc, 0x2f4d86, 0x27354f, 0x8d2f36, 0xc96a5a, 0xd9a441, 0x5f7f5c, 0x9cc0a5, 0x6f5a86,
  0xb98fae, 0x8b8f94, 0x3c4148, 0xc9a58a, 0x4b8a8c, 0xe3c7c7,
];
const SAREES = [0xa8324a, 0x2f7d6b, 0xd08a2e, 0x6a3f86, 0x2f5fa0, 0xc9506e, 0x7f9f4a, 0xe0cfa8, 0x8a2f5f, 0x3f8fa8];

interface Placement {
  matrix: THREE.Matrix4;
  s: number;
  who: 'guard' | 'stand' | 'sit' | 'luggage';
  pick: number;
  tint: number;
}

interface Walker {
  root: THREE.Group;
  mesh: THREE.SkinnedMesh;
  geos: THREE.BufferGeometry[];
  bones: Record<string, THREE.Bone>;
  alighting: boolean;
  door: number;
  delay: number;
  start: number;
  drift: number;
  walk: number;
  heading: number;
  phase: number;
  stride: number;
  mask?: THREE.SkinnedMesh;
}

interface FaceInfo extends LodInfo {
  name: string;
  /** The triangles of the full-detail figure that are left without its own head and hair. */
  body: number;
  bodyTris: number;
}

export interface FaceKit {
  /** The heads made carry one morph target: everyone looking up at the ceiling. */
  /** The same people as `riders().make` gives for the same spots and seed; those that pass `near` in full detail. */
  make: (spots: RiderSpot[], seed: number, near: (at: THREE.Vector3) => boolean) => { people: THREE.BufferGeometry; faces: THREE.BufferGeometry };
  material: THREE.Material;
}

/** The same spots and seed give the same people; `close` gives them the detail to be seen from a few metres. */
export type MakeRiders = (spots: RiderSpot[], seed: number, close?: boolean) => THREE.BufferGeometry;

/** The masks of the people that `MakeRiders` gives for the same spots and seed. */
export interface RiderMasks {
  make: (spots: RiderSpot[], seed: number) => THREE.BufferGeometry;
  material: () => THREE.Material;
}

/** One person with a skeleton, for somebody else to move about. */
export interface Figure {
  /** Stands on y = 0 and faces +Z. */
  root: THREE.Group;
  bones: Record<string, THREE.Bone>;
  /** `phase` is where in the stride, `k` how much of it; the arms hang or swing. */
  stride: (phase: number, k: number) => void;
  /** Full detail from near by. */
  detail: (near: boolean) => void;
}
/** Anybody by the name in people.json, with the clothes dyed; null leaves them as they are. */
export type MakeFigure = (name: string, dye: number | null) => Figure;

/** Ground kept free of the crowd: within `r` of the line from a to b. With `doors`, nobody uses the doors there either. */
export interface KeepClear {
  a: THREE.Vector3;
  b: THREE.Vector3;
  r: number;
  doors?: boolean;
}

export interface PassengerSystem {
  shadowMaterial: THREE.MeshBasicMaterial;
  /** Crowd and guard for one platform. `seats` are where a seated person's hips go. */
  addCrowd: (
    b: GeoBatch,
    from: number,
    to: number,
    side: 1 | -1,
    seed: number,
    seats: THREE.Matrix4[],
    doors: number[],
    luggage?: boolean,
    /** Stairs, escalators and lifts: chainages where nobody stands farther back than `WELL_M.from`. */
    wells?: ReadonlyArray<Range>
  ) => void;
  /** Loads the people; the platforms are usable, just empty, until it finishes. */
  load: () => Promise<void>;
  /** One mesh of low-detail people for the inside of a coach; null until loaded. */
  riders: () => { make: MakeRiders; material: THREE.Material; masks: RiderMasks } | null;
  /** People to be moved one by one; null until loaded. */
  figures: () => MakeFigure | null;
  setKeepClear: (zones: KeepClear[]) => void;
  /** Two in three people put on a face mask, or take it off. */
  setMasked: (on: boolean) => void;
  /** Heads fine enough to fill the screen. Fetched on the first call, which only a close-up makes. */
  loadFaces: () => Promise<FaceKit | null>;
  setWeather: (mode: WeatherMode, wet?: number) => void;
  group: THREE.Group;
  /** False clears the platforms, for a station that is closed. */
  setWaiting: (on: boolean) => void;
  update: (
    dt: number,
    elapsedSec: number,
    berth: { frontS: number; key: number; side: 1 | -1 } | null,
    doorProgress: number,
    worldS: number,
    eye: THREE.Vector3,
    riders: boolean
  ) => void;
  dispose: () => void;
}

/**
 * A picture unpacked away from the page, which a large one would otherwise hold up on its way to the graphics
 * chip. Older versions of Safari cannot turn it the right way up, so they load it the plain way.
 */
async function loadPicture(url: string): Promise<THREE.Texture> {
  const safari = /^((?!chrome|android).)*version\/(\d+).*safari/i.exec(navigator.userAgent)?.[2];
  if (typeof createImageBitmap === 'undefined' || (safari && Number(safari) < 17)) return new THREE.TextureLoader().loadAsync(url);
  const file = await fetch(url);
  if (!file.ok) throw new Error(`${url}: ${file.status}`);
  const texture = new THREE.Texture(
    await createImageBitmap(await file.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  );
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

let pictures: Promise<[THREE.Texture, THREE.Texture]> | null = null;
/** Colour and relief of all people. The stations of every line share them, so they are kept once loaded. */
function peoplePictures(): Promise<[THREE.Texture, THREE.Texture]> {
  pictures ??= Promise.all([loadPicture(`${PEOPLE_BASE}people_colour.webp`), loadPicture(`${PEOPLE_BASE}people_normal.webp`)]).then(
    ([map, normalMap]) => {
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      return [map, normalMap];
    },
    (err: unknown) => {
      // The next line to be built tries again
      pictures = null;
      throw err;
    }
  );
  return pictures;
}

/** Asks for the people before the first station needs them. What fails here is tried again, and reported, by the stations. */
export function fetchPeopleEarly(): void {
  peopleData().catch(() => {});
  peoplePictures().catch(() => {});
}

/** Degrees each of these holds the head down, over a phone; the rest look about level. */
const LOOKS_DOWN: Record<string, number> = { man_phone: 24, woman_kurta: 24, sit_phone: 24 };

/** The head tipped back about the foot of the neck, with the neck bending in between. */
function lookingUp(face: THREE.BufferGeometry, info: PersonInfo): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const turn = THREE.MathUtils.degToRad((LOOKS_DOWN[info.name] ?? 4) + 13);
  const pos = face.attributes.position;
  const nor = face.attributes.normal;
  const p = new Float32Array(pos.count * 3);
  const n = new Float32Array(pos.count * 3);
  const [, ny, nz] = info.neck;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) - ny;
    const a = -turn * smooth(-0.01, 0.1, y);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const z = pos.getZ(i) - nz;
    p.set([pos.getX(i), ny + y * c - z * s, nz + y * s + z * c], i * 3);
    n.set([nor.getX(i), nor.getY(i) * c - nor.getZ(i) * s, nor.getY(i) * s + nor.getZ(i) * c], i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('uv', face.attributes.uv);
  g.setIndex(face.index);
  return g;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function readGeometry(bin: ArrayBuffer, l: LodInfo): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const p16 = new Int16Array(bin, l.pos, l.count * 3);
  const pos = new Float32Array(l.count * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = (p16[i] / 32767) * 2;
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, l.nor, l.count * 4), 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(bin, l.uv, l.count * 2), 2, true));
  const m8 = new Uint8Array(bin, l.mask, l.count * 2);
  g.setAttribute('kmMask', new THREE.BufferAttribute(Float32Array.from(m8, (v) => v / 255), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, l.idx, l.tris * 3), 1));
  return g;
}

const BONES = ['root', 'thighL', 'calfL', 'thighR', 'calfR', 'armL', 'foreL', 'armR', 'foreR'] as const;

/** Skin weights worked out from where each point lies relative to the joints. */
function addSkin(g: THREE.BufferGeometry, info: PersonInfo): void {
  const p = g.attributes.position;
  const idx = new Uint8Array(p.count * 4);
  const wt = new Float32Array(p.count * 4);
  const v = new THREE.Vector3();
  const seg = new THREE.Line3();
  const near = new THREE.Vector3();
  const J = (name: string, k: number) => new THREE.Vector3(...info.bones[name][k]);
  const joints = { L: [0, 1, 2].map((k) => J('armL', k)), R: [0, 1, 2].map((k) => J('armR', k)) };
  const hip = J('legL', 0);
  const knee = J('legL', 1);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const w: [number, number][] = [];
    const left = v.x > 0;
    const [sh, el, wr] = joints[left ? 'L' : 'R'];
    const armBone = left ? 5 : 7;
    const hand = wr.clone().sub(el).setLength(0.2).add(wr);
    const toUpper = seg.set(sh, el).closestPointToPoint(v, true, near).distanceTo(v);
    const toFore = seg.set(el, hand).closestPointToPoint(v, true, near).distanceTo(v);
    // The inner face of the arm is further out than the ribs all the way down
    const armX = v.y > el.y ? sh.x + ((el.x - sh.x) * (sh.y - v.y)) / (sh.y - el.y) : el.x + ((hand.x - el.x) * (el.y - v.y)) / (el.y - hand.y);
    const inner = Math.abs(armX) - (v.y > el.y ? 0.062 : 0.056);
    const isArm = Math.min(toUpper, toFore) < 0.1 && Math.abs(v.x) > inner && v.y > hand.y - 0.05;
    if (isArm) {
      const a = smooth(0.0, 0.13, sh.y + 0.045 - v.y) * smooth(inner, inner + 0.02, Math.abs(v.x));
      const f = smooth(-0.045, 0.045, el.y - v.y);
      w.push([0, 1 - a], [armBone, a * (1 - f)], [armBone + 1, a * f]);
    } else {
      const leg = smooth(-0.03, 0.17, hip.y - v.y);
      const k = smooth(-0.06, 0.06, knee.y - v.y);
      const r = smooth(-0.045, 0.045, v.x);
      const s: [number, number] = left ? [1, r] : [3, 1 - r];
      const o: [number, number] = left ? [3, 1 - r] : [1, r];
      w.push([0, 1 - leg], [s[0], leg * s[1] * (1 - k)], [s[0] + 1, leg * s[1] * k], [o[0], leg * o[1]]);
    }
    const sum = w.reduce((t, x) => t + x[1], 0) || 1;
    w.forEach(([b, x], k) => {
      idx[i * 4 + k] = b;
      wt[i * 4 + k] = x / sum;
    });
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
}

function makeSkeleton(info: PersonInfo): { bones: Record<string, THREE.Bone>; skeleton: THREE.Skeleton } {
  const bones = Object.fromEntries(BONES.map((n) => [n, new THREE.Bone()])) as Record<string, THREE.Bone>;
  const place = (name: string, parent: string, joint: number[], from: number[]) => {
    bones[parent].add(bones[name]);
    bones[name].position.set(joint[0] - from[0], joint[1] - from[1], joint[2] - from[2]);
  };
  for (const s of ['L', 'R']) {
    const leg = info.bones[`leg${s}`];
    const arm = info.bones[`arm${s}`];
    place(`thigh${s}`, 'root', leg[0], [0, 0, 0]);
    place(`calf${s}`, `thigh${s}`, leg[1], leg[0]);
    place(`arm${s}`, 'root', arm[0], [0, 0, 0]);
    place(`fore${s}`, `arm${s}`, arm[1], arm[0]);
  }
  bones.root.updateMatrixWorld(true);
  return { bones, skeleton: new THREE.Skeleton(BONES.map((n) => bones[n])) };
}

export function buildPassengers(spline: TrackSpline): PassengerSystem {
  const uTime = { value: 0 };
  const group = new THREE.Group();
  // Contact shadow that fades out from the feet
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 64;
  const sctx = shadowCanvas.getContext('2d')!;
  const fade = sctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  fade.addColorStop(0, 'rgba(0,0,0,0.75)');
  fade.addColorStop(0.45, 'rgba(0,0,0,0.42)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  sctx.fillStyle = fade;
  sctx.fillRect(0, 0, 64, 64);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const shadowMaterial = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.8, depthWrite: false });
  // The shadows of the waiting crowd are part of the platform: where nobody may stand, they go as well
  const ZONES = 12;
  const uZones = { value: Array.from({ length: ZONES * 2 }, () => new THREE.Vector4()) };
  const ownShadow = shadowMaterial.clone();
  shadowMaterial.onBeforeCompile = (sh) => {
    sh.uniforms.uZones = uZones;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAt;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vAt;\nuniform vec4 uZones[${ZONES * 2}];`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        for (int i = 0; i < ${ZONES}; i++) {
          vec4 a = uZones[i * 2];
          vec2 ab = uZones[i * 2 + 1].xz - a.xz;
          vec2 ap = vAt.xz - a.xz;
          float k = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
          if (a.w > 0.0 && abs(vAt.y - a.y) < 2.0) diffuseColor.a *= smoothstep(a.w - 0.05, a.w + 0.3, length(ap - ab * k));
        }`);
  };
  shadowMaterial.customProgramCacheKey = () => 'km-crowd-shadow';
  const blob = new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2);
  const placements: Placement[] = [];
  const walkers: Walker[] = [];
  const disposables: { dispose: () => void }[] = [shadowMaterial, ownShadow, shadowTex, blob];
  let batch: THREE.BatchedMesh | null = null;
  let people: PersonInfo[] = [];
  let geoIds: [number, number][] = [];
  let personOf: number[] = [];
  let lodState: Int8Array = new Int8Array(0);
  let disposed = false;
  let riderKit: ReturnType<PassengerSystem['riders']> = null;
  let makeFigure: MakeFigure | null = null;
  let fetchFaces: (() => Promise<FaceKit | null>) | null = null;
  let faces: Promise<FaceKit | null> | null = null;
  function loadFaces(): Promise<FaceKit | null> {
    if (!fetchFaces) return Promise.resolve(null);
    // A failed download leaves the plain heads, and the next close-up tries again
    faces ??= fetchFaces().catch(() => (faces = null));
    return faces;
  }

  const lateral = (side: 1 | -1, s: number, d: number) =>
    side === 1 ? platformEdgeAt(spline, s) + d : -spline.getTrackCentreAt(s) - platformEdgeAt(spline, s) - d;

  function addCrowd(
    b: GeoBatch,
    from: number,
    to: number,
    side: 1 | -1,
    seed: number,
    seats: THREE.Matrix4[],
    doors: number[],
    luggage = false,
    wells: ReadonlyArray<Range> = []
  ): void {
    const r = seededRandom(seed);
    const taken: { s: number; d: number }[] = [];
    const add = (who: Placement['who'], m: THREE.Matrix4, s: number) =>
      placements.push({ matrix: m, s, who, pick: Math.floor(r() * 1e6), tint: Math.floor(r() * 1e6) });
    const stand = (who: Placement['who'], s: number, wanted: number, yaw: number) => {
      const d = Math.max(STAND_BACK_M, wanted);
      taken.push({ s, d });
      const m = frameAt(spline, s, lateral(side, s, d), PLATFORM_TOP_M, yaw);
      b.add('blob', blob, m.clone().multiply(at(0, 0.014, 0)));
      add(who, m, s);
    };
    // Figures face +Z of the frame, which points back along the line; turn them to the track
    const toTrack = side === 1 ? -Math.PI / 2 : Math.PI / 2;
    // The guard watches the train in from just behind the yellow line, at the head end
    stand('guard', side === 1 ? from + 3.2 : to - 3.2, STAND_BACK_M, side === 1 ? Math.PI + 0.35 : 0.35);

    /** Not in front of a door, where people get off and those boarding with the train queue. */
    const clear = (s: number, d: number) =>
      doors.every((q) => Math.abs(s - q) > (d < 2.1 ? QUEUE_M + 0.55 : d < 2.9 ? EXIT_LANE_HALF_M + 0.2 : 0));
    /** People keep a shoulder's width off the glass around the wells. */
    const onFloor = (s: number, d: number) => d < WELL_M.from - 0.3 || !wells.some((w) => within(s, w, 0.4));
    const free = (s: number, d: number) => clear(s, d) && onFloor(s, d) && taken.every((t) => Math.hypot(t.s - s, t.d - d) > 0.75);
    const berthFrom = Math.max(from + 4, Math.min(...doors) - 6);
    const berthTo = Math.min(to - 4, Math.max(...doors) + 6);
    const n = 22 + Math.floor(r() * 9);
    for (let i = 0; i < n; i++) {
      // Most wait where the train will stand, a few along the rest of the platform
      const [a, z] = i % 5 ? [berthFrom, berthTo] : [from + 12, to - 12];
      const s = a + ((i + r() * 0.8) / n) * (z - a);
      const d = 1.5 + r() * r() * (PLATFORM_WIDTH_M - 3.1);
      if (!free(s, d)) continue;
      if (r() < 0.24 && free(s + 0.85, d + 0.15)) {
        // Two people talking, half turned to each other
        const lean = side * 0.55;
        stand('stand', s, d, toTrack - lean * 1.6 * side);
        stand('stand', s + 0.85, d + 0.15, toTrack + lean * 1.6 * side);
      } else {
        // Most watch the track; some look up the line for the train
        stand('stand', s, d, toTrack + (r() - 0.5) * (r() < 0.3 ? 2.4 : 0.9));
      }
    }
    if (luggage) {
      const luggagePeople = 4;
      for (let i = 0; i < luggagePeople; i++) {
        for (let attempt = 0; attempt < 24; attempt++) {
          const s = berthFrom + ((i + r()) / luggagePeople) * Math.max(0, berthTo - berthFrom);
          const d = 2.1 + r() * 0.25;
          if (!free(s, d) || taken.some((t) => Math.hypot(t.s - s, t.d - d) < 1.15)) continue;
          stand('luggage', s, d, toTrack + (r() - 0.5) * 0.6);
          break;
        }
      }
    }
    for (const seat of seats) if (r() < 0.42) add('sit', seat, (from + to) / 2);
  }

  // Under station and saloon lights at night people pick up a little of their own colour, like the
  // surfaces round them, so they never fall to black between the lamps
  const uGlow = { value: 0 };
  let masked = false;
  let maskBatch: THREE.BatchedMesh | null = null;
  /** Made when the first mask is put on. */
  let makeMasks: (() => void) | null = null;
  let maskMat: THREE.MeshStandardMaterial | null = null;
  const maskMaterial = (): THREE.MeshStandardMaterial => {
    if (!maskMat) {
      const map = maskPicture();
      maskMat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.9, vertexColors: true });
      maskMat.onBeforeCompile = glowing(0.12);
      maskMat.customProgramCacheKey = () => 'km-mask';
      disposables.push(map, maskMat);
    }
    return maskMat;
  };
  function setMasked(on: boolean): void {
    if (on === masked) return;
    masked = on;
    sinceLod = 1;
    if (on) makeMasks?.();
    if (maskBatch) maskBatch.visible = on;
    for (const a of walkers) if (a.mask) a.mask.visible = on;
  }
  const glowing = (glow: number) => (sh: THREE.WebGLProgramParametersWithUniforms): void => {
    sh.uniforms.uGlow = uGlow;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;')
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb * (${glow.toFixed(2)} + uGlow);`);
  };
  function setWeather(mode: WeatherMode, wet = rainOf(mode)): void {
    uGlow.value = byWeather(mode, wet, 0.03, 0.1, 0.3);
  }

  const SWAY = `float km_ph = batchingMatrix[3].x * 1.7 + batchingMatrix[3].z * 2.3;
          float km_h = smoothstep(0.1, 1.4, position.y);
          transformed.x += sin(uTime * 0.55 + km_ph) * 0.011 * km_h;
          transformed.z += sin(uTime * 0.41 + km_ph * 1.3) * 0.007 * km_h;`;

  function shade(m: THREE.MeshStandardMaterial, batched: boolean): void {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.uniforms.uGlow = uGlow;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 kmMask;\nvarying vec2 vKmMask;\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vKmMask = kmMask;
          ${
            batched
              ? `// Breathing, and a slow shift of weight above planted feet, each in their own time
          ${SWAY}
          transformed += normal * (sin(uTime * 1.55 + km_ph) * 0.0022) * exp(-pow((position.y - 1.2) / 0.16, 2.0));`
              : ''
          }`
        );
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vKmMask;\nuniform float uGlow;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * uGlow;')
        .replace(
          '#include <color_fragment>',
          `#if defined( USE_COLOR )
            diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, step( 0.5, vKmMask.x ) );
          #endif`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor -= 0.3 * vKmMask.y;');
    };
    m.customProgramCacheKey = () => `km-people-${batched}`;
  }

  const tintFor = (name: string, k: number): THREE.Color => {
    const list = name.includes('saree') ? SAREES : CLOTHES;
    // The baked cloth is an off-white, so lift the dye to match
    return new THREE.Color(list[k % list.length]).multiplyScalar(1.3);
  };

  async function load(): Promise<void> {
    const [figures, [map, normalMap]] = await Promise.all([peopleData(), peoplePictures()]);
    if (disposed) return;
    const { bin } = figures;
    people = figures.people;
    const still = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.8, metalness: 0 });
    const moving = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.8, metalness: 0, vertexColors: false });
    shade(still, true);
    disposables.push(still, moving);

    const posed = people.map((p, i) => ({ p, i })).filter(({ p }) => !p.walk);
    const geos = posed.map(({ p }) => p.lod.map((l) => readGeometry(bin, l)));
    const verts = geos.flat().reduce((n, g) => n + g.attributes.position.count, 0);
    const inds = geos.flat().reduce((n, g) => n + g.index!.count, 0);
    batch = new THREE.BatchedMesh(placements.length, verts, inds, still);
    batch.sortObjects = false;
    batch.frustumCulled = false;
    geoIds = geos.map((g) => [batch!.addGeometry(g[0]), batch!.addGeometry(g[1])]);
    const seated = posed.map(({ p }, k) => ({ p, g: geos[k][1], full: geos[k][0] })).filter(({ p }) => p.sit);
    const upright = posed
      .map(({ p }, k) => ({ p, g: geos[k][1], full: geos[k][0] }))
      .filter(({ p }) => !p.sit && p.name !== 'guard' && !p.name.endsWith('_suitcase'));
    disposables.push(...geos.flat());
    const lit = (m: THREE.MeshStandardMaterial, glow = 0.16): THREE.MeshStandardMaterial => {
      m.onBeforeCompile = glowing(glow);
      m.customProgramCacheKey = () => `km-aboard-${glow}`;
      disposables.push(m);
      return m;
    };
    const aboard = lit(new THREE.MeshStandardMaterial({ map, normalMap, vertexColors: true, roughness: 0.8 }));
    interface Close {
      body: THREE.BufferGeometry;
      face: THREE.BufferGeometry;
      raised: THREE.BufferGeometry;
    }
    const cut = new Map<string, THREE.BufferGeometry>();
    const maskOf = (p: PersonInfo, full: THREE.BufferGeometry, far: THREE.BufferGeometry): THREE.BufferGeometry => {
      let g = cut.get(p.name);
      if (!g) {
        g = maskGeometry([full, far], p.head);
        disposables.push(g);
        cut.set(p.name, g);
      }
      return g;
    };
    const seatAll = (b: GeoBatch, spots: RiderSpot[], seed: number, close?: (spot: RiderSpot, p: PersonInfo) => Close | null, inFull = false, masksOnly = false): void => {
      const r = seededRandom(seed);
      const met: string[] = [];
      for (const [i, spot] of spots.entries()) {
        const pool = spot.seated ? seated : upright;
        // Nobody sits within sight of their double
        let k = Math.floor(r() * pool.length);
        if (spot.seated) {
          while (met.includes(pool[k].p.name)) k = (k + 1) % pool.length;
          met.push(pool[k].p.name);
          if (met.length > Math.min(4, pool.length - 1)) met.shift();
        }
        const { p, g: far, full } = pool[k];
        const dye = tintFor(p.name, Math.floor(r() * 1e6));
        if (masksOnly) {
          const m = spot.matrix.clone().multiply(at(0, p.sit ? -p.floor : 0, 0));
          if (wearsMask(seed * 101 + i)) b.add('mask', maskOf(p, full, far), m, MASK_COLOURS[i % 3]);
          continue;
        }
        const fine = close?.(spot, p);
        const g = fine?.body ?? (inFull ? full : far);
        const m = spot.matrix.clone().multiply(at(0, p.sit ? -p.floor : 0, 0));
        const mask = g.attributes.kmMask;
        const col = new Float32Array(mask.count * 3);
        for (let i = 0; i < mask.count; i++) {
          const on = mask.getX(i) > 0.5;
          col[i * 3] = on ? dye.r : 1;
          col[i * 3 + 1] = on ? dye.g : 1;
          col[i * 3 + 2] = on ? dye.b : 1;
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        b.add('people', g, m);
        g.deleteAttribute('color');
        if (fine) {
          b.add('faces', fine.face, m);
          b.add('raised', fine.raised, m);
        }
      }
    };
    const make: MakeRiders = (spots, seed, close = false) => {
      const b = new GeoBatch();
      seatAll(b, spots, seed, undefined, close);
      return b.geometries(true).get('people')!;
    };
    const masks: RiderMasks = {
      make: (spots, seed) => {
        const b = new GeoBatch();
        seatAll(b, spots, seed, undefined, false, true);
        return b.geometries(true).get('mask') ?? new THREE.BufferGeometry();
      },
      material: maskMaterial,
    };
    riderKit = { make, material: aboard, masks };

    fetchFaces = async () => {
      const [list, raw, skin, bumps] = await Promise.all([
        fetch(`${PEOPLE_BASE}faces.json`).then((r) => r.json() as Promise<{ faces: FaceInfo[] }>),
        fetch(`${PEOPLE_BASE}faces.bin`).then((r) => r.arrayBuffer()),
        loadPicture(`${PEOPLE_BASE}faces_colour.webp`),
        loadPicture(`${PEOPLE_BASE}faces_normal.webp`),
      ]);
      skin.colorSpace = THREE.SRGBColorSpace;
      skin.anisotropy = 8;
      disposables.push(skin, bumps);
      if (disposed) {
        skin.dispose();
        bumps.dispose();
        return null;
      }
      const close = new Map<string, Close>();
      for (const f of list.faces) {
        const { p, full } = [...seated, ...upright].find((x) => x.p.name === f.name)!;
        const body = new THREE.BufferGeometry();
        for (const [k, a] of Object.entries(full.attributes)) body.setAttribute(k, a);
        body.setIndex(new THREE.BufferAttribute(new Uint16Array(raw, f.body, f.bodyTris * 3), 1));
        const face = readGeometry(raw, f);
        const raised = lookingUp(face, p);
        disposables.push(body, face, raised);
        close.set(f.name, { body, face, raised });
      }
      const where = new THREE.Vector3();
      return {
        make: (spots, seed, near) => {
          const b = new GeoBatch();
          seatAll(b, spots, seed, (spot, p) => {
            return near(where.setFromMatrixPosition(spot.matrix)) ? close.get(p.name)! : null;
          });
          const made = b.geometries(true);
          const faces = made.get('faces') ?? new THREE.BufferGeometry();
          const raised = made.get('raised');
          if (raised) faces.morphAttributes = { position: [raised.attributes.position], normal: [raised.attributes.normal] };
          return { people: made.get('people')!, faces };
        },
        material: lit(new THREE.MeshStandardMaterial({ map: skin, normalMap: bumps, roughness: 0.62 }), 0.06),
      };
    };
    const of = (test: (p: PersonInfo) => boolean) => posed.map(({ p }, k) => (test(p) ? k : -1)).filter((k) => k >= 0);
    const pools = {
      guard: of((p) => p.name === 'guard'),
      sit: of((p) => p.sit),
      stand: of((p) => !p.sit && p.name !== 'guard' && !p.name.endsWith('_suitcase')),
      luggage: of((p) => p.name.endsWith('_suitcase')),
    };
    if (placements.some((pl) => pl.who === 'luggage') && pools.luggage.length === 0) {
      throw new Error('Airport platform luggage passengers are configured, but suitcase figures are missing from people.json');
    }
    let last = -1;
    personOf = placements.map((pl) => {
      const pool = pools[pl.who];
      let k = pool[pl.pick % pool.length];
      if (k === last && pool.length > 1) k = pool[(pl.pick + 1) % pool.length];
      last = k;
      return k;
    });
    lodState = new Int8Array(placements.length).fill(-1);
    const m = new THREE.Matrix4();
    placements.forEach((pl, i) => {
      const { p } = posed[personOf[i]];
      const id = batch!.addInstance(geoIds[personOf[i]][1]);
      const size = 0.96 + ((pl.pick >> 5) % 100) * 0.0008;
      m.copy(pl.matrix);
      if (p.sit) m.multiply(at(0, -p.floor * size, 0));
      batch!.setMatrixAt(id, m.scale(new THREE.Vector3(size, size, size)));
      batch!.setColorAt(id, pl.who === 'guard' ? new THREE.Color(1, 1, 1) : tintFor(p.name, pl.tint));
      batch!.setVisibleAt(id, false);
    });
    group.add(batch);

    const rand = seededRandom(20170617);
    const movers = people.filter((p) => p.walk);
    const moverGeos = movers.map((p) =>
      p.lod.map((l) => {
        const g = readGeometry(bin, l);
        addSkin(g, p);
        disposables.push(g);
        return g;
      })
    );
    const figure = (p: PersonInfo, geo: THREE.BufferGeometry, dye: THREE.Color): { root: THREE.Group; mesh: THREE.SkinnedMesh; bones: Record<string, THREE.Bone> } => {
      const { bones, skeleton } = makeSkeleton(p);
      const material = moving.clone();
      material.color.copy(new THREE.Color(1, 1, 1));
      const tint = { value: dye };
      shade(material, false);
      const compile = material.onBeforeCompile;
      material.onBeforeCompile = (sh, r) => {
        compile(sh, r);
        sh.uniforms.kmTint = tint;
        sh.fragmentShader = sh.fragmentShader
          .replace('varying vec2 vKmMask;', 'varying vec2 vKmMask;\nuniform vec3 kmTint;')
          .replace('#include <roughnessmap_fragment>', 'diffuseColor.rgb *= mix( vec3( 1.0 ), kmTint, step( 0.5, vKmMask.x ) );\n#include <roughnessmap_fragment>');
      };
      disposables.push(material, skeleton);
      const mesh = new THREE.SkinnedMesh(geo, material);
      mesh.frustumCulled = false;
      const root = new THREE.Group();
      mesh.add(bones.root);
      mesh.bind(skeleton);
      root.add(mesh);
      const shadow = new THREE.Mesh(blob, ownShadow);
      shadow.position.y = 0.015;
      shadow.renderOrder = 2;
      root.add(shadow);
      return { root, mesh, bones };
    };
    const skinned = new Map<string, THREE.BufferGeometry[]>(movers.map((p, k) => [p.name, moverGeos[k]]));
    makeFigure = (name, dye) => {
      const p = people.find((x) => x.name === name)!;
      let geos = skinned.get(name);
      if (!geos) {
        geos = p.lod.map((l) => {
          const g = readGeometry(bin, l);
          addSkin(g, p);
          disposables.push(g);
          return g;
        });
        skinned.set(name, geos);
      }
      const { root, mesh, bones } = figure(p, geos[0], dye === null ? new THREE.Color(1, 1, 1) : new THREE.Color(dye).multiplyScalar(1.3));
      return { root, bones, stride: (phase, k) => pose({ bones, phase }, k), detail: (near) => void (mesh.geometry = geos![near ? 0 : 1]) };
    };
    for (let i = 0; i < 12; i++) {
      const k = i % movers.length;
      const { root, mesh, bones } = figure(movers[k], moverGeos[k][0], tintFor(movers[k].name, Math.floor(rand() * 1e6)));
      root.visible = false;
      group.add(root);
      const alighting = i % 3 === 2;
      const doorIdx = (i * 5 + 1) % DOOR_OFFSETS_M.length;
      walkers.push({
        root,
        mesh,
        geos: moverGeos[k],
        bones,
        alighting,
        door: DOOR_OFFSETS_M[doorIdx],
        // Let people off first
        delay: alighting ? 0.2 + rand() * 0.9 : 4.2 + rand() * 1.8,
        start: 0.55 + rand() * 0.5,
        // Those getting off turn away from the stairwell in the middle of the platform
        drift: alighting ? (doorIdx < 4 ? 1 : -1) * (2 + rand() * 2.5) : (rand() - 0.5) * 9,
        walk: 0,
        heading: NaN,
        phase: rand() * 6,
        stride: 0,
      });
    }

    makeMasks = () => {
      makeMasks = null;
      const wearers = placements.map((_, i) => i).filter((i) => wearsMask(i));
      const kinds = [...new Set(wearers.map((i) => personOf[i]))];
      const cuts = new Map(kinds.map((k) => [k, maskGeometry(geos[k], posed[k].p.head)]));
      disposables.push(...cuts.values());
      const corners = [...cuts.values()].reduce((n, g) => n + g.attributes.position.count, 0);
      const map = maskPicture();
      const cloth = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.9 });
      const glow = glowing(0.1);
      cloth.onBeforeCompile = (sh) => {
        glow(sh);
        sh.uniforms.uTime = uTime;
        // It sways with the one who wears it
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n${SWAY}`);
      };
      cloth.customProgramCacheKey = () => 'km-mask-crowd';
      const own = new THREE.BatchedMesh(placements.length, corners, [...cuts.values()].reduce((n, g) => n + g.index!.count, 0), cloth);
      own.sortObjects = false;
      own.frustumCulled = false;
      const ids = new Map([...cuts].map(([k, g]) => [k, own.addGeometry(g)]));
      const first = ids.values().next().value!;
      placements.forEach((_, i) => {
        const id = own.addInstance(ids.get(personOf[i]) ?? first);
        batch!.getMatrixAt(i, m);
        own.setMatrixAt(id, m);
        own.setColorAt(id, new THREE.Color(MASK_COLOURS[i % 3]));
        own.setVisibleAt(id, false);
      });
      maskBatch = own;
      group.add(own);
      const worn = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.9 });
      worn.onBeforeCompile = glow;
      worn.customProgramCacheKey = () => 'km-mask-walker';
      disposables.push(map, cloth, worn);
      const walkerCuts = movers.map((p, k) => {
        const g = maskGeometry(moverGeos[k], p.head);
        disposables.push(g);
        return g;
      });
      walkers.forEach((a, i) => {
        if (i % 3 === 2) return;
        a.mask = new THREE.SkinnedMesh(walkerCuts[i % movers.length], worn);
        a.mask.frustumCulled = false;
        a.mask.bind(a.mesh.skeleton, a.mesh.bindMatrix);
        a.root.add(a.mask);
      });
    };
    if (masked) makeMasks();
  }

  /** Hips, knees and elbows over one stride; `k` fades the whole gait in and out. */
  function pose(w: Pick<Walker, 'bones' | 'phase'>, k: number): void {
    for (const [side, o] of [['L', 0], ['R', Math.PI]] as const) {
      const a = w.phase + o;
      const swing = Math.sin(a);
      // The knee folds as the leg comes through and is nearly straight at heel strike
      const fold = Math.max(0, Math.sin(a + 1.15 + Math.PI / 2)) ** 1.5;
      w.bones[`thigh${side}`].rotation.x = -k * (0.06 + swing * 0.42);
      w.bones[`calf${side}`].rotation.x = k * (0.1 + fold * 0.85);
      w.bones[`arm${side}`].rotation.x = k * swing * 0.36;
      w.bones[`fore${side}`].rotation.x = -(0.12 + k * (0.2 + Math.max(0, -swing) * 0.3));
    }
    w.bones.root.position.y = -k * 0.018 * (1 + Math.cos(w.phase * 2 + Math.PI));
    w.bones.root.rotation.x = k * 0.035;
  }

  let berthKey = -1;
  let openFor = 0;
  let sinceLod = 1;
  const pos = new THREE.Vector3();

  let waiting = true;
  function setWaiting(on: boolean): void {
    if (on !== waiting) sinceLod = 1;
    waiting = on;
  }

  let keepClear: KeepClear[] = [];
  const closest = new THREE.Vector3();
  const lane = new THREE.Line3();
  function setKeepClear(zones: KeepClear[]): void {
    keepClear = zones;
    for (let i = 0; i < ZONES; i++) {
      const z = zones[i];
      uZones.value[i * 2].set(z?.a.x ?? 0, z?.a.y ?? 0, z?.a.z ?? 0, z ? z.r : 0);
      uZones.value[i * 2 + 1].set(z?.b.x ?? 0, z?.b.y ?? 0, z?.b.z ?? 0, 0);
    }
    sinceLod = 1;
  }
  const inZone = (p: THREE.Vector3, z: KeepClear): boolean => {
    lane.set(z.a, z.b).closestPointToPoint(p, true, closest);
    return Math.abs(closest.y - p.y) < 2 && Math.hypot(closest.x - p.x, closest.z - p.z) < z.r;
  };
  /** Whether a walk along this path would lead through the place of somebody at work. */
  function inTheWay(path: ReturnType<typeof walkPath>, side: 1 | -1): boolean {
    const zones = keepClear.filter((z) => z.doors);
    if (!zones.length) return false;
    return path.slice(1).some((q, i) => [0, 0.25, 0.5, 0.75, 1].some((k) => {
      const s = path[i].s + (q.s - path[i].s) * k;
      const p = spline.sampleAt(s);
      const lat = lateral(side, s, path[i].d + (q.d - path[i].d) * k);
      return zones.some((z) => inZone(pos.set(p.x + p.rx * lat, p.y + PLATFORM_TOP_M, p.z + p.rz * lat), z));
    }));
  }

  function updateCrowd(worldS: number, eye: THREE.Vector3): void {
    if (!batch) return;
    for (let i = 0; i < placements.length; i++) {
      const pl = placements[i];
      let want = -1;
      let mask = false;
      if (waiting && Math.abs(pl.s - worldS) < VISIBLE_M + 160) {
        const d = pos.setFromMatrixPosition(pl.matrix).distanceTo(eye);
        want = d < FULL_DETAIL_M ? 0 : d < VISIBLE_M ? 1 : -1;
        if (want >= 0 && keepClear.some((z) => inZone(pos, z))) want = -1;
        mask = want >= 0 && d < MASK_M && masked && wearsMask(i);
      }
      maskBatch?.setVisibleAt(i, mask);
      if (want === lodState[i]) continue;
      lodState[i] = want;
      batch.setVisibleAt(i, want >= 0);
      if (want >= 0) batch.setGeometryIdAt(i, geoIds[personOf[i]][want]);
    }
  }

  /** Boarders wait beside their door, let people off, then step in; others get off and walk away.
   *  platformRules keeps everyone behind the yellow line except in an open doorway. */
  function update(
    dt: number,
    elapsedSec: number,
    berth: { frontS: number; key: number; side: 1 | -1 } | null,
    doorProgress: number,
    worldS: number,
    eye: THREE.Vector3,
    /** Is there anyone aboard to get off? */
    riders: boolean
  ): void {
    uTime.value = elapsedSec;
    sinceLod += dt;
    if (sinceLod > 0.2) {
      sinceLod = 0;
      updateCrowd(worldS, eye);
    }
    if (!berth) {
      if (berthKey !== -1) {
        berthKey = -1;
        for (const a of walkers) a.root.visible = false;
      }
      return;
    }
    if (berth.key !== berthKey) {
      berthKey = berth.key;
      openFor = 0;
      for (const a of walkers) {
        a.walk = 0;
        a.heading = NaN;
      }
    }
    if (doorProgress > 0.85) openFor += dt;
    const back = berth.side;
    for (const a of walkers) {
      const doorS = berth.frontS + back * a.door;
      const path = walkPath({ ...a, drift: a.drift * -back }, doorS);
      const before = a.walk;
      a.walk = stepWalk(a, path, before, dt, openFor, doorProgress);
      const moving = a.walk > before;
      const { s, d, leg: i } = pointOn(path, a.walk);
      a.root.visible = d > ABOARD_M + 0.05 && (riders || !a.alighting) && !(keepClear.length && inTheWay(path, berth.side));
      if (!a.root.visible) continue;
      const pose0 = spline.sampleAt(s);
      const lat = lateral(berth.side, s, d);
      a.root.position.set(pose0.x + pose0.rx * lat, pose0.y + PLATFORM_TOP_M, pose0.z + pose0.rz * lat);
      const ds = a.walk > 0 ? path[i + 1].s - path[i].s : 0;
      const across = (a.walk > 0 ? path[i + 1].d - path[i].d : -1) * berth.side;
      const want = Math.atan2(pose0.tx * ds + pose0.rx * across, pose0.tz * ds + pose0.rz * across);
      // Turn over a step or two rather than on the spot
      if (Number.isNaN(a.heading)) a.heading = want;
      const turn = Math.atan2(Math.sin(want - a.heading), Math.cos(want - a.heading));
      a.heading += turn * Math.min(1, dt * 6);
      a.root.rotation.y = a.heading;
      a.stride += ((moving ? 1 : 0) - a.stride) * Math.min(1, dt * 7);
      if (moving) a.phase += dt * 1.15 * 4.7;
      a.mesh.geometry = a.geos[a.root.position.distanceTo(eye) < FULL_DETAIL_M ? 0 : 1];
      pose(a, a.stride);
    }
  }

  function dispose(): void {
    disposed = true;
    batch?.dispose();
    maskBatch?.dispose();
    disposables.forEach((d) => d.dispose());
  }

  return { shadowMaterial, addCrowd, load, riders: () => riderKit, figures: () => makeFigure, setKeepClear, loadFaces, setMasked, setWaiting, setWeather, group, update, dispose };
}
