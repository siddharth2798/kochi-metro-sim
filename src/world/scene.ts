// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { chaseInTunnel, tracksideInTunnel, tracksideLook, tunnelAnchor, type TunnelTrack } from './tunnelCamera';
import type { ClearView } from './clearView';
import { PHONE, viewSize } from '../phone';
import type { CameraMode, GraphicsSettings, SplinePose, WeatherMode } from '../types';
import type { TrackSpline } from '../sim/spline';
import { createEnvMapper } from './pbrTextures';
import type { GeoMeta, LoadedGeoLayers, TerrainShape } from './geoLayers';
import type { LiveWeatherInfo } from './weatherApi';
import { CLEAR_SIGHT_M, isNight, isRain, mix, reachInSmoke, skyShare, wetnessIn } from '../sim/weather';
import { mixHex } from './geoKit';

/** Ground built to its own shape beside another line, in the same material as the terrain. */
export interface GroundCorridor {
  shape: TerrainShape;
  patch: (bounds: GeoMeta['bounds']) => THREE.BufferGeometry;
}

/** A burst in the sky as a light on the city. */
export interface BurstLight {
  at: THREE.Vector3;
  colour: THREE.Color;
  /** 0 to about 1. */
  power: number;
}

export interface SceneRig {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  sunLight: THREE.DirectionalLight;
  camera: THREE.PerspectiveCamera;
  /** Draws the scene as the camera sees it. Use this rather than `renderer.render`, or far surfaces flicker. */
  draw: () => void;
  weather: WeatherMode;
  applyWeather: (mode: WeatherMode) => void;
  applyLiveWeather: (info: LiveWeatherInfo) => void;
  /** Dawn visibility override for First Train Out (120..300 m), or null to restore weather. */
  setDawnSight: (sightM: number | null) => void;
  /** Darkens outdoor light, fog and sky inside underground sections (0 in the open, 1 inside the tunnel). */
  setTunnelDarkness: (amount: number) => void;
  /** The sky of a challenge that brings its own rain and sight. Returns how hard it rains, 0 to 1. */
  setStorm: (to: { rain: number; sightM: number | null } | null, dt: number, atOnce?: boolean) => number;
  /** The darkest night of the month: no moon, and the two main lights are free for fireworks. */
  setNewMoon: (on: boolean) => void;
  /** Points those two lights at the brightest bursts. Only while there is no moon. `open` is 1 under the sky and 0 under a roof. */
  lightFromBursts: (bursts: readonly [BurstLight, BurstLight], open: number) => void;
  applyGraphics: (g: GraphicsSettings) => void;
  /** Draws with this share of the quality's resolution along each side, 1 for all of it. */
  setResolution: (share: number) => void;
  /**
   * Looking down at the desk there is small lettering to read, so the picture gets more of the display's own
   * pixels. Not while looking ahead: there the scenery would get them too, and frames took a quarter longer.
   */
  setDeskView: (on: boolean) => void;
  attachTerrain: (geo: LoadedGeoLayers, spline: TrackSpline, cut?: (material: THREE.Material) => void, corridor?: GroundCorridor) => void;
  updateEnvironment: (dt: number, focusPos: THREE.Vector3, elapsedSec: number) => void;
  updateCamera: (
    mode: CameraMode,
    dt: number,
    leadPose: SplinePose,
    midPose: SplinePose,
    speedMs: number,
    /** Puts the camera at the driver's eye; used in cab mode. */
    placeInCab: (camera: THREE.PerspectiveCamera) => void,
    towing?: boolean,
    /** Given on a line that runs below the street somewhere. */
    tunnel?: TunnelTrack,
    /** Keeps the outside views clear of houses. Without it they stay at their own place. */
    clear?: ClearView
  ) => number;
  /** Puts the camera straight to its place on the next frame, for a train that starts somewhere else. */
  cutCamera: () => void;
  resize: () => void;
  dispose: () => void;
}

export function exteriorCameraOffsets(
  mode: Exclude<CameraMode, 'cab'>,
  side = 1,
  towing = false
): { lateral: number; height: number } {
  // The other track is on the right of the train, so the view is from the left
  if (mode === 'chase') return { lateral: towing ? -16 : -11.5, height: 13.5 };
  return { lateral: side * 24, height: 6.5 };
}

/** The middle of the train is this far behind its front. */
const MID_BACK_M = 33;
/** The trackside camera stays until the front of the train is this far past it. */
const TRACKSIDE_STAYS_M = 115;
/** It stands on one side of the line for a while, then on the other. */
const tracksideSide = (anchorS: number): 1 | -1 => (Math.floor(anchorS / 200) % 2 === 0 ? 1 : -1);

function makeFallbackGroundTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2d4536';
  ctx.fillRect(0, 0, size, size);
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 38;
    const palette = ['#284032', '#35503f', '#3b4a41', '#424743', '#2d4834'];
    ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(220, 220);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Where the near and far slices of a frame meet, in metres from the camera. */
const SLICE_M = 25;
/** Radius of the sky. */
const SKY_M = 5200;

/** Where the light comes from, as seen from the middle of the shadow map. */
const SUN_FROM = {
  // From the side and a little ahead on the way south: light from behind the camera hides every shadow
  day: new THREE.Vector3(-144, 126, 58),
  grey: new THREE.Vector3(88, 122, -68),
  morning: new THREE.Vector3(178, 82, 34),
  night: new THREE.Vector3(-60, 90, -55),
};
/** Daylight under an open sky, where the sun does most of the work, and under full cloud, where the sky does. */
const DAYLIGHT = {
  // The sky light is warm here for the light that sunny ground throws back; without it all shade is navy
  open: { sun: 5, hemi: 1, env: 0.6, fill: 0.12, exposure: 0.92, tint: new THREE.Color('#ffe6c2'), sky: new THREE.Color('#ffead0') },
  cloud: { sun: 2.35, hemi: 1.02, env: 1, fill: 0.5, exposure: 1.06, tint: new THREE.Color('#fff1d4'), sky: new THREE.Color('#d2efff') },
};
/** The shadow map lies this far ahead of the camera: shadows behind it are not seen. */
const SHADOW_AHEAD_M = 70;
/** Fewer pixels than this for each one of the page, along a side, look like a fault. */
const LEAST_RATIO = 0.7;

export function createSceneRig(canvas: HTMLCanvasElement): SceneRig {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(...viewSize(), false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#050e13');
  const fog = new THREE.FogExp2(0xc4dce2, 0.00062);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.1, // The driver's own shirt is 20 cm from the eye, and in the corners of the picture this cuts away nearly twice as far
    6500
  );

  // Physical single-scattering Rayleigh + Mie GLSL sky dome with procedural fBM clouds!
  const skyUniforms = {
    uSunDir: { value: new THREE.Vector3(0.48, 0.42, -0.46).normalize() },
    uTime: { value: 0 },
    uCloudCover: { value: 0.38 },
    uCloudDark: { value: 0.12 },
    uTurbidity: { value: 1.85 },
    uNightAmt: { value: 0.0 },
    uHorizonTint: { value: new THREE.Color('#dcebf0') },
    uZenithTint: { value: new THREE.Color('#1f61a8') },
    uWindVec: { value: new THREE.Vector2(0.012, 0.006) },
    uRainAmt: { value: 0.0 },
    uMoon: { value: 1.0 },
    uBurstDir: { value: new THREE.Vector3(0, 1, 0) },
    uBurst: { value: new THREE.Color(0, 0, 0) },
    /** The fog of the world, where it also hides the sky. */
    uFogCol: { value: fog.color },
    uFogDensity: { value: 0 },
  };
  const skyGeo = new THREE.SphereGeometry(SKY_M, 40, 24);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uCloudCover;
      uniform float uCloudDark;
      uniform float uTurbidity;
      uniform float uNightAmt;
      uniform vec3 uHorizonTint;
      uniform vec3 uZenithTint;
      uniform vec2 uWindVec;
      uniform float uRainAmt;
      uniform float uMoon;
      uniform vec3 uBurstDir;
      uniform vec3 uBurst;
      uniform vec3 uFogCol;
      uniform float uFogDensity;
      varying vec3 vDir;

      // Compact hash & 4-octave smooth fBM for realistic tropical cumulus / monsoon stratus!
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = rot * p * 2.08 + vec2(13.1, 7.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        vec3 sun = normalize(uSunDir);
        float elev = max(dir.y, 0.001);
        float cosTheta = dot(dir, sun);

        // Optical depth approximation (zenith -> horizon airmass increase)
        float airmass = exp(-elev * 3.1);
        float rayleighPhase = 0.75 * (1.0 + cosTheta * cosTheta);

        // Henyey-Greenstein Mie forward scattering (solar aureole + humid coastal haze!)
        float g = 0.76;
        float g2 = g * g;
        float mieDenom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
        float miePhase = (1.0 - g2) / (4.0 * 3.14159 * pow(mieDenom, 1.5));

        // Base Rayleigh gradient blended smoothly with humid Kochi horizon scatter
        vec3 daySky = mix(uZenithTint, uHorizonTint, pow(clamp(airmass, 0.0, 1.0), 0.72));
        float sunElev = clamp(sun.y, -0.2, 1.0);
        vec3 warmScatter = vec3(1.0, 0.62, 0.34) * pow(max(0.0, 1.0 - sunElev * 1.4), 1.6) * airmass;

        // Rayleigh blue sheen + Mie humid sun glow
        vec3 scat = daySky * (0.86 + 0.16 * rayleighPhase);
        scat += (vec3(1.0, 0.90, 0.74) + warmScatter * 0.65) * min(miePhase * 0.18 * uTurbidity, 1.35) * (1.0 - uRainAmt * 0.75) * (1.0 - uNightAmt);
        scat += warmScatter * 0.42 * (1.0 - uNightAmt);

        // Crisp solar disc + corona in day / clear weather
        float sunDisc = smoothstep(0.9985, 0.99945, cosTheta) * (1.0 - uNightAmt) * (1.0 - uRainAmt * 0.85);
        scat += vec3(3.0, 2.75, 2.2) * sunDisc;

        // Rich Ernakulam tropical night dome (deep indigo + soft teal-amber city skyglow + moon!)
        vec3 nightCol = mix(vec3(0.025, 0.055, 0.12), vec3(0.065, 0.15, 0.21), airmass);
        vec3 cityGlow = vec3(0.11, 0.14, 0.15) * pow(clamp(airmass, 0.0, 1.0), 2.4);
        float moonDot = max(dot(dir, normalize(vec3(-0.38, 0.44, -0.45))), 0.0);
        float moonDisc = smoothstep(0.9986, 0.9993, moonDot);
        float moonHalo = pow(moonDot, 16.0) * 0.22;
        nightCol += cityGlow + vec3(0.75, 0.86, 1.0) * (moonDisc * 1.6 + moonHalo) * (1.0 - uRainAmt * 0.9) * uMoon;
        // Haze lit up round a burst
        nightCol += uBurst * (pow(max(dot(dir, uBurstDir), 0.0), 7.0) * 0.16 + airmass * 0.03);

        vec3 skyCol = mix(scat, nightCol, uNightAmt);

        // Planar atmospheric cloud layer above horizon (soft fades near horizon!)
        if (dir.y > 0.025 && uCloudCover > 0.02) {
          vec2 cuv = dir.xz / (dir.y + 0.16);
          cuv = cuv * 0.78 + uWindVec * uTime;
          float n1 = fbm(cuv);
          float n2 = fbm(cuv * 2.15 + vec2(-uTime * 0.008, uTime * 0.004));
          float density = smoothstep(1.0 - uCloudCover * 0.92, 1.02 - uCloudCover * 0.25, n1 * 0.75 + n2 * 0.35);
          // Fade softly into distant aerial haze
          float hFade = smoothstep(0.025, 0.22, dir.y);
          density *= hFade;

          // Silver-lining sun forward scatter + dark storm base
          float litEdge = clamp(0.45 + 0.55 * n2 + max(cosTheta, 0.0) * 0.35, 0.0, 1.0);
          vec3 cloudBright = mix(vec3(0.98, 0.99, 1.0), vec3(0.16, 0.21, 0.27), uNightAmt);
          vec3 cloudShade = mix(vec3(0.56, 0.65, 0.72), vec3(0.08, 0.11, 0.16), uNightAmt);
          cloudBright = mix(cloudBright, vec3(0.54, 0.62, 0.67), uCloudDark);
          cloudShade = mix(cloudShade, vec3(0.24, 0.31, 0.35), uCloudDark);
          vec3 cloudCol = mix(cloudShade, cloudBright, litEdge) * mix(0.55, 1.0, max(uMoon, 1.0 - uNightAmt));
          cloudCol += uBurst * pow(max(dot(dir, uBurstDir), 0.0), 4.0) * 0.3 * litEdge;
          cloudCol += vec3(1.0, 0.88, 0.68) * pow(max(cosTheta, 0.0), 8.0) * 0.28 * (1.0 - uNightAmt) * (1.0 - uCloudDark * 0.7);
          skyCol = mix(skyCol, cloudCol, density * (0.78 + uCloudDark * 0.18));
        }

        // Seamless ground-horizon skirt matching aerial fog tint
        if (dir.y < 0.0) {
          float gBlend = smoothstep(0.0, -0.15, dir.y);
          vec3 skirt = mix(uHorizonTint * 0.78, vec3(0.03, 0.06, 0.09), uNightAmt);
          skyCol = mix(skyCol, skirt, gBlend);
        }

        if (uFogDensity > 0.0) {
          // The cloud base is 130 m up, and the way to it is longer the lower one looks
          float hidden = dir.y > 0.001 ? 130.0 / dir.y * uFogDensity : 9.0;
          // three.js lays its fog on after the tone mapping, so none is due here
          vec3 fogShown = linearToOutputTexel(vec4(uFogCol, 1.0)).rgb;
          skyCol = mix(skyCol, fogShown, 1.0 - exp(-hidden * hidden));
        }

        gl_FragColor = vec4(skyCol, 1.0);
        #include <logdepthbuf_fragment>
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  // Lights
  const hemiLight = new THREE.HemisphereLight(0xcceeff, 0x3b4d3e, 0.95);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4dd, 2.25);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 380;
  const shSize = 115;
  sunLight.shadow.camera.left = -shSize;
  sunLight.shadow.camera.right = shSize;
  sunLight.shadow.camera.top = shSize;
  sunLight.shadow.camera.bottom = -shSize;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const fillLight = new THREE.DirectionalLight(0x7ac7d6, 0.45);
  fillLight.position.set(-40, 25, 40);
  scene.add(fillLight);

  // Large fallback ground plane beyond the Copernicus DEM bounding box (seamless distant plain)
  const fallbackTex = makeFallbackGroundTexture();
  const groundMat = new THREE.MeshStandardMaterial({
    map: fallbackTex,
    roughness: 0.94,
    metalness: 0.02,
  });
  // In small pieces and well below the terrain: as two 42 km triangles its depth was so inexact
  // that for single frames the whole plane came out in front of the ground, which made it flash.
  const groundGeo = new THREE.PlaneGeometry(42000, 42000, 120, 120);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -2.2, 9500);
  ground.receiveShadow = true;
  scene.add(ground);

  // Attached Copernicus GLO-30 + ESA WorldCover terrain handle
  let terrainHandle: ReturnType<LoadedGeoLayers['buildTerrainMesh']> | null = null;
  const envMapper = createEnvMapper(renderer);
  let envKey = '';

  // Stars for Night mode
  const starCount = 1100;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(Math.random() * 0.86 + 0.11);
    const r = 4600;
    starPositions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
    starPositions[i * 3 + 1] = Math.cos(phi) * r;
    starPositions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xe6f4ff,
    size: 2.2,
    transparent: true,
    opacity: 0.82,
    sizeAttenuation: false,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.visible = false;
  stars.frustumCulled = false;
  scene.add(stars);

  // Rain streaks for Monsoon / Live rain mode
  // An ordinary rainy day draws the first 1300; a cloudburst draws them all
  const rainDrops = 3000;
  const RAINY_DAY_DROPS = 1300;
  const rainBaseOffsets = new Float32Array(rainDrops * 3);
  const rainSpeeds = new Float32Array(rainDrops);
  const rainPositions = new Float32Array(rainDrops * 6);
  for (let i = 0; i < rainDrops; i++) {
    rainBaseOffsets[i * 3] = (Math.random() - 0.5) * 95;
    rainBaseOffsets[i * 3 + 1] = Math.random() * 48;
    rainBaseOffsets[i * 3 + 2] = (Math.random() - 0.5) * 95;
    rainSpeeds[i] = 27 + Math.random() * 14;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  rainGeo.setDrawRange(0, RAINY_DAY_DROPS * 2);
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xc2e2ea,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;
  scene.add(rainMesh);

  let weather: WeatherMode = 'day';
  let newMoon = false;
  let currentCamMode: CameraMode = 'chase';
  let lightningTimer = 9;
  /** The weather a challenge brings; it moves towards `stormTo`. */
  let storm: { rain: number; sightM: number; smoke?: number } | null = null;
  let windVec = new THREE.Vector2(4.2, -2.2);

  // Smooth camera tracking state
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  let camInitialized = false;
  let tracksideAnchorS = -999;
  let tracksideUnderground = false;
  const tracksidePos = new THREE.Vector3();

  function rebuildEnvMap(top: string, hor: string, gnd: string, sun: string, sDir: THREE.Vector3): void {
    const key = [top, hor, gnd, sun, ...sDir.toArray()].join();
    if (key === envKey) return;
    envKey = key;
    scene.environment = envMapper.draw(top, hor, gnd, sun, sDir);
  }

  let tunnelDarkness = 0;

  const sunFrom = new THREE.Vector3();

  /** Sun and sky for a dry day; `cover` is the share of the sky in cloud. */
  function setDaylight(cover: number): void {
    const { open, cloud } = DAYLIGHT;
    const k = THREE.MathUtils.smoothstep(cover, 0.5, 0.95);
    sunLight.color.lerpColors(open.tint, cloud.tint, k);
    sunLight.intensity = mix(open.sun, cloud.sun, k);
    hemiLight.color.lerpColors(open.sky, cloud.sky, k);
    hemiLight.intensity = mix(open.hemi, cloud.hemi, k);
    fillLight.intensity = mix(open.fill, cloud.fill, k);
    scene.environmentIntensity = mix(open.env, cloud.env, k);
    renderer.toneMappingExposure = mix(open.exposure, cloud.exposure, k);
  }

  function applyWeather(mode: WeatherMode): void {
    weather = mode;
    tunnelDarkness = 0;
    sunFrom.copy(mode === 'day' ? SUN_FROM.day : isNight(mode) ? SUN_FROM.night : SUN_FROM.grey);
    scene.environmentIntensity = 1;
    if (mode === 'day') {
      const sDir = SUN_FROM.day.clone().normalize();
      skyUniforms.uSunDir.value.copy(sDir);
      skyUniforms.uZenithTint.value.set('#2a6fc0');
      skyUniforms.uHorizonTint.value.set('#dfedf4');
      skyUniforms.uCloudCover.value = 0.5;
      skyUniforms.uCloudDark.value = 0.05;
      skyUniforms.uTurbidity.value = 1.45;
      skyUniforms.uNightAmt.value = 0.0;
      skyUniforms.uRainAmt.value = 0.0;
      skyUniforms.uWindVec.value.set(0.014, 0.007);

      fog.color.set('#cbe2ec');
      // Thick enough to take the ground into the sky before the horizon, where it would end in a grey line
      fog.density = 0.00082 / Math.max(0.55, currentDetailScale);
      hemiLight.groundColor.set('#445842');
      fillLight.color.set('#80d4dc');
      setDaylight(skyUniforms.uCloudCover.value);
      groundMat.color.set('#8ea094');
      groundMat.roughness = 0.94;
      groundMat.metalness = 0.02;
      if (terrainHandle) {
        terrainHandle.material.color.set('#ffffff');
        terrainHandle.material.roughness = 1.0;
      }
      stars.visible = false;
      rainMesh.visible = false;
      rebuildEnvMap('#2168b2', '#dcebf0', '#3d5242', '#fff3d1', sDir);
    } else if (mode === 'night') {
      const sDir = new THREE.Vector3(-0.38, 0.44, -0.45).normalize();
      skyUniforms.uSunDir.value.copy(sDir);
      skyUniforms.uZenithTint.value.set('#050d1e');
      skyUniforms.uHorizonTint.value.set('#122d3e');
      skyUniforms.uCloudCover.value = 0.34;
      skyUniforms.uCloudDark.value = 0.45;
      skyUniforms.uTurbidity.value = 1.0;
      skyUniforms.uNightAmt.value = 1.0;
      skyUniforms.uRainAmt.value = 0.0;
      skyUniforms.uWindVec.value.set(0.008, 0.005);

      fog.color.set('#0d2232');
      fog.density = 0.00095 / Math.max(0.55, currentDetailScale);
      hemiLight.color.set('#376a8c');
      hemiLight.groundColor.set('#111d24');
      hemiLight.intensity = 0.72;
      sunLight.color.set('#9ec6f2');
      sunLight.intensity = 0.78;
      fillLight.color.set('#1e7e86');
      fillLight.intensity = 0.36;
      groundMat.color.set('#3d4c52');
      groundMat.roughness = 0.85;
      groundMat.metalness = 0.08;
      if (terrainHandle) {
        terrainHandle.material.color.set('#7a8e9c');
        terrainHandle.material.roughness = 0.92;
      }
      stars.visible = true;
      rainMesh.visible = false;
      renderer.toneMappingExposure = 1.18;
      rebuildEnvMap('#09192b', '#1a3b4e', '#0d161b', '#b8d8ff', sDir);
    } else if (mode === 'night-rain') {
      const sDir = new THREE.Vector3(-0.38, 0.44, -0.45).normalize();
      skyUniforms.uSunDir.value.copy(sDir);
      skyUniforms.uZenithTint.value.set('#070e18');
      skyUniforms.uHorizonTint.value.set('#142a36');
      skyUniforms.uCloudCover.value = 0.9;
      // The clouds are lit from below by the city, so far less grey than by day
      skyUniforms.uCloudDark.value = 0.12;
      skyUniforms.uTurbidity.value = 1.0;
      skyUniforms.uNightAmt.value = 1.0;
      skyUniforms.uRainAmt.value = 1.0;
      skyUniforms.uWindVec.value.set(0.036, 0.015);

      fog.color.set('#11242f');
      fog.density = 0.0017 / Math.max(0.55, currentDetailScale);
      hemiLight.color.set('#34586e');
      hemiLight.groundColor.set('#10191d');
      hemiLight.intensity = 0.68;
      sunLight.color.set('#8fb0cc');
      sunLight.intensity = 0.42;
      fillLight.color.set('#1e6a72');
      fillLight.intensity = 0.34;
      groundMat.color.set('#323f44');
      groundMat.roughness = 0.36;
      groundMat.metalness = 0.2;
      if (terrainHandle) {
        terrainHandle.material.color.set('#65767f');
        terrainHandle.material.roughness = 0.5;
      }
      stars.visible = false;
      rainMat.color.set('#7f9aa6');
      rainMat.opacity = 0.34;
      rainMesh.visible = true;
      renderer.toneMappingExposure = 1.18;
      rebuildEnvMap('#0a151f', '#1a3340', '#0b1317', '#7f9db4', sDir);
    } else {
      // Rain by day
      const sDir = new THREE.Vector3(0.32, 0.56, -0.25).normalize();
      skyUniforms.uSunDir.value.copy(sDir);
      skyUniforms.uZenithTint.value.set('#2c3e47');
      skyUniforms.uHorizonTint.value.set('#6a8288');
      skyUniforms.uCloudCover.value = 0.88;
      skyUniforms.uCloudDark.value = 0.82;
      skyUniforms.uTurbidity.value = 2.6;
      skyUniforms.uNightAmt.value = 0.0;
      skyUniforms.uRainAmt.value = 1.0;
      skyUniforms.uWindVec.value.set(0.036, 0.015);

      fog.color.set('#5e757c');
      fog.density = 0.00165 / Math.max(0.55, currentDetailScale);
      hemiLight.color.set('#9cbcc4');
      hemiLight.groundColor.set('#263630');
      hemiLight.intensity = 0.92;
      sunLight.color.set('#bdd4db');
      sunLight.intensity = 0.88;
      fillLight.color.set('#3c7a7e');
      fillLight.intensity = 0.44;
      groundMat.color.set('#667775');
      groundMat.roughness = 0.36;
      groundMat.metalness = 0.2;
      if (terrainHandle) {
        terrainHandle.material.color.set('#8da0a0');
        terrainHandle.material.roughness = 0.55;
      }
      stars.visible = false;
      rainMat.color.set('#c2e2ea');
      rainMat.opacity = 0.44;
      rainMesh.visible = true;
      renderer.toneMappingExposure = 1.04;
      rebuildEnvMap('#334750', '#6d858c', '#24332c', '#d0e2e6', sDir);
    }
    if (newMoon) dimForNewMoon();
    if (storm) applySky(storm);
  }

  let currentDetailScale = 1.0;
  let fullRatio = renderer.getPixelRatio();
  let quality: GraphicsSettings['quality'] = 'balanced';
  let deskView = false;
  let share = 1;

  function setResolution(to: number): void {
    share = to;
    renderer.setPixelRatio(Math.min(fullRatio, Math.max(LEAST_RATIO, fullRatio * share)));
  }

  function chooseRatio(): void {
    const most = quality === 'performance' ? 1.0 : quality === 'balanced' && (!deskView || PHONE) ? 1.5 : 2.0;
    fullRatio = Math.min(window.devicePixelRatio || 1, most);
    setResolution(share);
  }

  function setDeskView(on: boolean): void {
    if (on === deskView) return;
    deskView = on;
    chooseRatio();
  }

  function applyGraphics(g: GraphicsSettings): void {
    const effQuality = (quality = g.powerSaver ? 'performance' : g.quality);
    chooseRatio();
    renderer.setSize(...viewSize(), false);

    const useShadows = !g.powerSaver && g.shadows && effQuality !== 'performance';
    renderer.shadowMap.enabled = useShadows;
    sunLight.castShadow = useShadows;
    const shRes = PHONE && effQuality !== 'ultra' ? 1024 : 2048;
    if (sunLight.shadow.mapSize.x !== shRes) {
      sunLight.shadow.mapSize.set(shRes, shRes);
      sunLight.shadow.map?.dispose();
      sunLight.shadow.map = null;
    }

    currentDetailScale = Math.max(0.5, Math.min(1.5, g.detailPct / 100));
    camera.far = Math.round(4500 * currentDetailScale + 2000);
    camera.updateProjectionMatrix();
    applyWeather(weather);
  }

  const seeThrough = new Set<THREE.Material>();
  const solid = new Set<THREE.Material>();

  /**
   * One depth buffer cannot tell apart a cab desk 30 cm away and two roofs 5 cm apart at 2 km: far
   * surfaces would flicker. So a frame is drawn in two slices, near and far, each with a depth range
   * of its own. The solid things nearby come first, because they save the graphics chip from shading
   * what they hide; glass, rain and the like nearby come last. A logarithmic depth buffer also cures
   * the flicker, but then every hidden surface is shaded: a frame took more than twice as long.
   */
  function draw(): void {
    const gl = renderer.getContext();
    const { near, far: clear } = camera;
    // What the smoke has swallowed is not drawn at all, and the sky comes as near as that
    const far = storm?.smoke === undefined ? clear : Math.min(clear, reachInSmoke(storm.sightM, storm.smoke));
    skyDome.scale.setScalar(Math.min(1, (far * 0.97) / SKY_M));
    const { background } = scene;
    const shadows = renderer.shadowMap.autoUpdate;
    const slice = (from: number, to: number, d0: number, d1: number): void => {
      camera.near = from;
      camera.far = to;
      camera.updateProjectionMatrix();
      gl.depthRange(d0, d1);
      renderer.render(scene, camera);
    };
    const show = (list: Set<THREE.Material>, on: boolean): void => list.forEach((m) => void (m.visible = on));
    scene.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const q of Array.isArray(m) ? m : [m]) if (q.visible) (q.transparent ? seeThrough : solid).add(q);
    });

    const prevMatrixAuto = scene.matrixWorldAutoUpdate;
    scene.updateMatrixWorld();
    scene.matrixWorldAutoUpdate = false;
    try {
      // The slices overlap by a hair, so that no gap shows between them
      show(seeThrough, false);
      slice(near, SLICE_M + 0.01, 0, 0.5);
      show(seeThrough, true);
      scene.background = null; // A background colour would wipe what is there
      renderer.autoClear = false;
      renderer.shadowMap.autoUpdate = false;
      slice(SLICE_M - 0.01, far, 0.5, 1);
      show(solid, false);
      slice(near, SLICE_M + 0.01, 0, 0.5);
      show(solid, true);
    } finally {
      seeThrough.clear();
      solid.clear();
      gl.depthRange(0, 1);
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = shadows;
      scene.matrixWorldAutoUpdate = prevMatrixAuto;
      scene.background = background;
    }
    camera.near = near;
    camera.far = clear;
    camera.updateProjectionMatrix();
  }

  let dawnSightM: number | null = null;
  const DAWN_FOG_DARK = new THREE.Color('#1c2c3a');
  const DAWN_FOG_LIGHT = new THREE.Color('#667b8a');
  const DAWN_ZENITH_DARK = new THREE.Color('#0c1b33');
  const DAWN_ZENITH_LIGHT = new THREE.Color('#2a5586');
  const DAWN_HORIZON_DARK = new THREE.Color('#283b4a');
  const DAWN_HORIZON_LIGHT = new THREE.Color('#8ba0ad');
  const DAWN_SUN_DARK = new THREE.Color('#8ca8c7');
  const DAWN_SUN_LIGHT = new THREE.Color('#ffd3ae');

  const STORM = {
    zenith: [new THREE.Color('#2b3a43'), new THREE.Color('#56656a')],
    horizon: [new THREE.Color('#6f7e82'), new THREE.Color('#87969a')],
    hemi: [new THREE.Color('#a3bcc6'), new THREE.Color('#a9bcc1')],
    sun: [new THREE.Color('#e6dcc2'), new THREE.Color('#bdd0d6')],
  };
  function applyStorm(rain: number, sightM: number): void {
    const wet = wetnessIn(rain);
    const tint = (to: THREE.Color, pair: THREE.Color[]) => to.lerpColors(pair[0], pair[1], rain);
    const sDir = skyUniforms.uSunDir.value.set(0.32, 0.56, -0.25).normalize();
    sunFrom.copy(SUN_FROM.grey);
    scene.environmentIntensity = 1;
    // Under a dark sky there is no blue to reflect, whether it rains yet or not
    rebuildEnvMap('#334750', '#6d858c', '#24332c', '#d0e2e6', sDir);
    tint(skyUniforms.uZenithTint.value as THREE.Color, STORM.zenith);
    tint(skyUniforms.uHorizonTint.value as THREE.Color, STORM.horizon);
    skyUniforms.uCloudCover.value = 0.9;
    // In a cloudburst there are no clouds to see, only grey
    skyUniforms.uCloudDark.value = 0.86 - 0.3 * rain;
    skyUniforms.uTurbidity.value = 2.6;
    skyUniforms.uRainAmt.value = Math.max(0.7, wet);
    // The shader multiplies this by the time, so the clouds would race if it changed with the rain
    skyUniforms.uWindVec.value.set(0.05, 0.016);
    tint(fog.color, STORM.horizon);
    fog.density = 1.732 / sightM;
    skyUniforms.uFogDensity.value = fog.density;
    tint(hemiLight.color, STORM.hemi);
    hemiLight.intensity = 0.9 + 0.1 * rain;
    tint(sunLight.color, STORM.sun);
    sunLight.intensity = 0.95 - 0.55 * rain;
    mixHex(hemiLight.groundColor, 0x445842, 0x263630, wet);
    mixHex(fillLight.color, 0x80d4dc, 0x3c7a7e, wet);
    fillLight.intensity = 0.42;
    mixHex(groundMat.color, 0x8ea094, 0x667775, wet);
    groundMat.roughness = mix(0.94, 0.36, wet);
    groundMat.metalness = mix(0.02, 0.2, wet);
    if (terrainHandle) {
      mixHex(terrainHandle.material.color, 0xffffff, 0x8da0a0, wet);
      terrainHandle.material.roughness = mix(1, 0.55, wet);
    }
    renderer.toneMappingExposure = 1.02;
    // A few thin drops first
    const onset = Math.min(1, rain / 0.12);
    windVec.set(4.2 + 9 * rain, -2.2 - 3 * rain);
    rainGeo.setDrawRange(0, Math.round(rainDrops * Math.min(1, 0.12 * onset + rain * 0.88)) * 2);
    rainMat.color.set('#d3e2e6');
    rainMat.opacity = (0.3 + 0.2 * rain) * onset;
    rainMesh.visible = rain > 0.02;
  }

  const SMOKE = {
    fog: [new THREE.Color('#dccfb8'), new THREE.Color('#8c7b66')],
    fill: [new THREE.Color('#80d4dc'), new THREE.Color('#b0a088')],
    zenith: [new THREE.Color('#3f86c4'), new THREE.Color('#6e6253')],
    horizon: [new THREE.Color('#e9dcc0'), new THREE.Color('#94836d')],
    sky: [new THREE.Color('#ffead0'), new THREE.Color('#e2c8a4')],
  };
  /** Morning: low in the east, so that it comes in from the side and throws long shadows once it is through. */
  const MORNING_SUN = SUN_FROM.morning.clone().normalize();
  const MORNING_TINT = new THREE.Color('#ffbd74');
  /** What shiny things mirror: sky, horizon, ground and sun, in clear air and in the thick of it. */
  const MIRRORED = [['#2168b2', '#7a6c5a'], ['#dcebf0', '#9a8870'], ['#3d5242', '#4a4236'], ['#ffe2b0', '#b8a07c']].map((p) => p.map((c) => new THREE.Color(c)));
  const mirrored = new THREE.Color();
  /** Over a dry day, which the weather has set already. */
  function applySmoke(smoke: number, sightM: number): void {
    const tint = (to: THREE.Color, pair: THREE.Color[]) => to.lerpColors(pair[0], pair[1], smoke);
    setDaylight(mix(0.5, 0.95, smoke));
    sunFrom.copy(SUN_FROM.morning);
    skyUniforms.uSunDir.value.copy(MORNING_SUN);
    // In small steps, for each one is drawn anew
    const step = Math.round(smoke * 40) / 40;
    const [top, hor, gnd, sun] = MIRRORED.map(([clear, thick]) => `#${mirrored.lerpColors(clear, thick, step).getHexString()}`);
    rebuildEnvMap(top, hor, gnd, sun, MORNING_SUN);
    tint(fog.color, SMOKE.fog);
    fog.density = 1.732 / sightM;
    // Thin smoke lies low, with the sky open above it
    skyUniforms.uFogDensity.value = fog.density * skyShare(smoke);
    tint(skyUniforms.uZenithTint.value as THREE.Color, SMOKE.zenith);
    tint(skyUniforms.uHorizonTint.value as THREE.Color, SMOKE.horizon);
    tint(hemiLight.color, SMOKE.sky);
    hemiLight.intensity *= mix(0.85, 0.95, smoke);
    // Or wet stains on the deck gleam blue in the brown
    tint(fillLight.color, SMOKE.fill);
    // It breaks through late, and then warm
    const through = (1 - smoke) ** 1.5;
    sunLight.color.lerp(MORNING_TINT, 0.9);
    sunLight.intensity *= mix(0.25, 1.8, through);
  }

  function applySky(s: { rain: number; sightM: number; smoke?: number }): void {
    if (s.smoke === undefined) applyStorm(s.rain, s.sightM);
    else applySmoke(s.smoke, s.sightM);
  }

  /** Brings the sky of a challenge, over some seconds unless it is `atOnce`; null gives the ordinary one back. */
  function setStorm(to: { rain: number; sightM: number | null; smoke?: number } | null, dt: number, atOnce = false): number {
    if (!to) {
      if (storm) {
        storm = null;
        skyUniforms.uFogDensity.value = 0;
        windVec.set(4.2, -2.2);
        rainGeo.setDrawRange(0, RAINY_DAY_DROPS * 2);
        applyWeather(weather);
      }
      return isRain(weather) ? 1 : 0;
    }
    const far = to.sightM ?? CLEAR_SIGHT_M;
    // Smoke and rain each change things the other leaves alone, so between them the plain day comes back
    if (storm && (storm.smoke === undefined) !== (to.smoke === undefined)) {
      storm = null;
      applyWeather(weather);
    }
    if (!storm || atOnce) storm = { rain: to.rain, sightM: far, smoke: to.smoke };
    const k = 1 - Math.exp(-dt / 3.5);
    storm.rain += (to.rain - storm.rain) * k;
    // By share, so that the last hundred metres take as long to close as the first thousand
    storm.sightM *= (far / storm.sightM) ** k;
    if (storm.smoke !== undefined && to.smoke !== undefined) storm.smoke += (to.smoke - storm.smoke) * k;
    applySky(storm);
    return storm.rain;
  }

  function setDawnSight(sightM: number | null): void {
    if (sightM === null) {
      if (dawnSightM !== null) {
        dawnSightM = null;
        applyWeather(weather);
      }
      return;
    }
    dawnSightM = sightM;
    const t = Math.max(0, Math.min(1, (sightM - 120) / (300 - 120)));
    skyUniforms.uSunDir.value.set(0.76, 0.05 + 0.14 * t, 0.38).normalize();
    sunFrom.copy(isNight(weather) ? SUN_FROM.night : SUN_FROM.grey);
    scene.environmentIntensity = 1;
    skyUniforms.uZenithTint.value.copy(DAWN_ZENITH_DARK).lerp(DAWN_ZENITH_LIGHT, t);
    skyUniforms.uHorizonTint.value.copy(DAWN_HORIZON_DARK).lerp(DAWN_HORIZON_LIGHT, t);
    skyUniforms.uCloudCover.value = 0.62 - 0.14 * t;
    skyUniforms.uCloudDark.value = 0.52 - 0.28 * t;
    skyUniforms.uTurbidity.value = 1.6;
    skyUniforms.uNightAmt.value = 0.68 - 0.52 * t;
    skyUniforms.uRainAmt.value = 0;

    fog.color.copy(DAWN_FOG_DARK).lerp(DAWN_FOG_LIGHT, t);
    fog.density = 1.732 / Math.max(40, sightM);

    hemiLight.color.set('#5a7a96').lerp(new THREE.Color('#bfd6e4'), t);
    hemiLight.groundColor.set('#18242b').lerp(new THREE.Color('#34463d'), t);
    hemiLight.intensity = 0.48 + 0.44 * t;
    sunLight.color.copy(DAWN_SUN_DARK).lerp(DAWN_SUN_LIGHT, t);
    sunLight.intensity = 0.22 + 0.78 * t;
    fillLight.color.set('#285a68').lerp(new THREE.Color('#66aab6'), t);
    fillLight.intensity = 0.22 + 0.2 * t;

    stars.visible = t < 0.25;
    rainMesh.visible = false;
    renderer.toneMappingExposure = 1.12 - 0.06 * t;
  }

  const TUNNEL_FOG = new THREE.Color('#090d10');
  const TUNNEL_SKY = new THREE.Color('#040709');
  let baseFogColor = new THREE.Color('#cfe4ea');
  let baseFogDensity = 0.00058;
  let baseHemi = 1.02;
  let baseSun = 2.35;
  let baseFill = 0.5;
  let baseRain = false;
  let baseStars = false;
  let baseEnv = 1;
  let baseZenith = new THREE.Color('#0d4a8e');
  let baseHorizon = new THREE.Color('#b6dce4');

  function captureBaseForTunnel(): void {
    baseFogColor.copy(fog.color);
    baseFogDensity = fog.density;
    baseHemi = hemiLight.intensity;
    baseSun = sunLight.intensity;
    baseFill = fillLight.intensity;
    baseRain = rainMesh.visible;
    baseStars = stars.visible;
    baseEnv = scene.environmentIntensity;
    baseZenith.copy(skyUniforms.uZenithTint.value);
    baseHorizon.copy(skyUniforms.uHorizonTint.value);
  }

  function setTunnelDarkness(amount: number): void {
    const clamped = Math.max(0, Math.min(1, amount));
    if (clamped <= 0.001) {
      if (tunnelDarkness > 0) {
        // Back to the very sky the train left, which may be the live one
        mixTunnel(0);
        tunnelDarkness = 0;
      }
      return;
    }
    if (tunnelDarkness <= 0) captureBaseForTunnel();
    tunnelDarkness = clamped;
    mixTunnel(clamped);
  }

  function mixTunnel(clamped: number): void {
    fog.color.copy(baseFogColor).lerp(TUNNEL_FOG, clamped);
    fog.density = baseFogDensity + (0.0042 - baseFogDensity) * clamped;
    hemiLight.intensity = baseHemi * (1 - clamped) + 0.14 * clamped;
    sunLight.intensity = baseSun * (1 - clamped);
    fillLight.intensity = baseFill * (1 - clamped) + 0.06 * clamped;
    skyUniforms.uZenithTint.value.copy(baseZenith).lerp(TUNNEL_SKY, clamped);
    skyUniforms.uHorizonTint.value.copy(baseHorizon).lerp(TUNNEL_FOG, clamped);
    rainMesh.visible = baseRain && clamped < 0.35;
    stars.visible = baseStars && clamped < 0.25;
    // No surface down there has a daylight sky to reflect; the one at night is dark enough
    scene.environmentIntensity = baseEnv * (1 - clamped * (isNight(weather) ? 0.2 : 0.84));
  }

  /** Where the main light comes from while there is no moon. */
  const burstFrom = new THREE.Vector3(-60, 90, -55);

  function dimForNewMoon(): void {
    skyUniforms.uCloudCover.value = 0.2;
    hemiLight.intensity = 0.62;
    sunLight.intensity = 0;
    // Its usual teal would draw a streak on water, from nowhere
    fillLight.intensity = 0;
    rebuildEnvMap('#07121f', '#17303f', '#0b1216', '#1b2d3c', skyUniforms.uSunDir.value);
  }

  function setNewMoon(on: boolean): void {
    if (on === newMoon) return;
    newMoon = on;
    skyUniforms.uMoon.value = on ? 0 : 1;
    skyUniforms.uBurst.value.setRGB(0, 0, 0);
    renderer.shadowMap.autoUpdate = true;
    if (!on) {
      fillLight.position.set(-40, 25, 40);
      fillLight.color.set('#1e7e86');
    }
    applyWeather(weather);
  }

  const toBurst = new THREE.Vector3();
  function lightFromBursts([first, second]: readonly [BurstLight, BurstLight], open: number): void {
    if (!newMoon) return;
    const glow = skyUniforms.uBurst.value;
    glow.setRGB(0, 0, 0);
    sunLight.intensity = first.power * 1.9 * open;
    // Nothing to cast shadows with between bursts
    renderer.shadowMap.autoUpdate = first.power * open > 0.02;
    if (first.power > 0) {
      sunLight.color.copy(first.colour);
      toBurst.copy(first.at).sub(camera.position).normalize();
      skyUniforms.uBurstDir.value.copy(toBurst);
      // The light must stand above the ground for its shadow map
      toBurst.y = Math.max(toBurst.y, 0.25);
      burstFrom.copy(toBurst.normalize()).multiplyScalar(140);
      glow.copy(first.colour).multiplyScalar(first.power);
    }
    // This one casts no shadows and would shine through roofs
    fillLight.intensity = second.power * 0.7 * open;
    if (second.power > 0) {
      fillLight.color.copy(second.colour);
      fillLight.position.copy(second.at).sub(camera.position).normalize().multiplyScalar(60);
    }
    hemiLight.intensity = 0.62 + (first.power + second.power) * 0.32;
  }

  function applyLiveWeather(info: LiveWeatherInfo): void {
    applyWeather(info.suggestedMode);
    skyUniforms.uCloudCover.value = Math.max(0.18, Math.min(0.95, info.cloudCoverPct / 100));
    const rad = (info.windDirDeg * Math.PI) / 180;
    const speedFactor = Math.max(0.008, Math.min(0.05, info.windSpeedKmh * 0.0012));
    skyUniforms.uWindVec.value.set(Math.sin(rad) * speedFactor, Math.cos(rad) * speedFactor);
    if (weather === 'day') setDaylight(skyUniforms.uCloudCover.value);
    windVec.set(Math.sin(rad) * Math.max(1.8, info.windSpeedKmh * 0.3), Math.cos(rad) * Math.max(1.2, info.windSpeedKmh * 0.2));
  }

  function attachTerrain(geo: LoadedGeoLayers, spline: TrackSpline, cut?: (material: THREE.Material) => void, corridor?: GroundCorridor): void {
    if (terrainHandle) {
      scene.remove(terrainHandle.mesh);
      terrainHandle.dispose();
    }
    terrainHandle = geo.buildTerrainMesh(spline, corridor?.shape);
    if (corridor) {
      // The patch is tinted by its corners; the terrain around it keeps the plain map colours
      const n = terrainHandle.mesh.geometry.attributes.position.count;
      terrainHandle.mesh.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      terrainHandle.material.vertexColors = true;
      const patch = new THREE.Mesh(corridor.patch(geo.meta.bounds), terrainHandle.material);
      patch.receiveShadow = true;
      terrainHandle.mesh.add(patch);
    }
    cut?.(terrainHandle.material);
    cut?.(groundMat);
    scene.add(terrainHandle.mesh);
    applyWeather(weather);
  }

  applyWeather('day');

  const UP = new THREE.Vector3(0, 1, 0);
  const WHITE = new THREE.Color(1, 1, 1);
  const sunBack = new THREE.Vector3();
  const sunRight = new THREE.Vector3();
  const sunUp = new THREE.Vector3();
  const shadowMid = new THREE.Vector3();

  function updateEnvironment(dt: number, focusPos: THREE.Vector3, elapsedSec: number): void {
    skyUniforms.uTime.value = elapsedSec;
    skyDome.position.copy(focusPos);
    stars.position.copy(focusPos);

    const from = newMoon ? burstFrom : sunFrom;
    camera.getWorldDirection(shadowMid).setY(0).multiplyScalar(SHADOW_AHEAD_M).add(focusPos);
    // Move the shadow map in whole texels, or every shadow edge crawls while the camera moves
    sunBack.copy(from).normalize();
    sunRight.crossVectors(UP, sunBack).normalize();
    sunUp.crossVectors(sunBack, sunRight);
    const texel = (2 * shSize) / sunLight.shadow.mapSize.x;
    const a = shadowMid.dot(sunRight);
    const b = shadowMid.dot(sunUp);
    const target = sunLight.target.position
      .copy(shadowMid)
      .addScaledVector(sunRight, Math.round(a / texel) * texel - a)
      .addScaledVector(sunUp, Math.round(b / texel) * texel - b);
    sunLight.position.copy(target).add(from);

    if (storm ? storm.rain > 0.02 : isRain(weather)) {
      const posArr = rainGeo.attributes.position.array as Float32Array;
      const falling = rainGeo.drawRange.count / 2;
      for (let i = 0; i < falling; i++) {
        let oy = rainBaseOffsets[i * 3 + 1] - rainSpeeds[i] * dt;
        if (oy < -14) oy += 62;
        rainBaseOffsets[i * 3 + 1] = oy;

        const rx = focusPos.x + rainBaseOffsets[i * 3];
        const ry = focusPos.y + oy;
        const rz = focusPos.z + rainBaseOffsets[i * 3 + 2];

        const base = i * 6;
        posArr[base] = rx;
        posArr[base + 1] = ry;
        posArr[base + 2] = rz;
        posArr[base + 3] = rx - windVec.x * 0.06;
        posArr[base + 4] = ry + 1.55;
        posArr[base + 5] = rz - windVec.y * 0.06;
      }
      rainGeo.attributes.position.needsUpdate = true;

      lightningTimer -= dt;
      if (lightningTimer <= 0) {
        lightningTimer = 11 + Math.random() * 9;
      }
      const flash = lightningTimer < 0.16 ? 1.0 - lightningTimer / 0.16 : 0;
      const night = isNight(weather);
      if (storm) {
        // Lightning belongs to the worst of it
        const lit = storm.rain > 0.6 ? flash : 0;
        hemiLight.intensity += lit * 0.85;
        fog.color.lerp(WHITE, lit * 0.3);
        return;
      }
      hemiLight.intensity = (night ? 0.68 : 0.92) + flash * 0.85;
      fog.color.setHex(flash > 0.2 ? (night ? 0x3d5563 : 0x8ea9b2) : night ? 0x11242f : 0x5e757c);
    }
  }

  function updateCamera(
    mode: CameraMode,
    dt: number,
    leadPose: SplinePose,
    midPose: SplinePose,
    speedMs: number,
    placeInCab: (camera: THREE.PerspectiveCamera) => void,
    towing = false,
    tunnel?: TunnelTrack,
    clear?: ClearView
  ): number {
    const modeChanged = mode !== currentCamMode;
    currentCamMode = mode;
    const smooth = Math.min(1, dt * 6.5);

    if (mode === 'cab') {
      placeInCab(camera);
      camPos.copy(camera.position);
      camera.getWorldDirection(camLook).multiplyScalar(52).add(camera.position);
      camInitialized = true;
      return leadPose.s;
    }

    if (mode === 'chase') {
      const ref = towing ? leadPose : midPose;
      const backDist = towing ? 86 : 42;
      const cameraS = Math.max(0, ref.s - backDist);
      const own = exteriorCameraOffsets('chase', 1, towing);
      const place = clear?.chasePlace(ref.s, own, backDist);
      const targetPos = place?.at ?? new THREE.Vector3(
        ref.x - ref.tx * backDist + ref.rx * own.lateral,
        ref.y + own.height,
        ref.z - ref.tz * backDist + ref.rz * own.lateral
      );
      const lookBack = towing ? 58 : 16;
      const targetLook = new THREE.Vector3(
        leadPose.x - leadPose.tx * lookBack,
        leadPose.y + 2.0,
        leadPose.z - leadPose.tz * lookBack
      );
      const over = tunnel?.overAt(cameraS) ?? 0;
      if (tunnel && over > 0) targetPos.lerp(tunnel.pointAt(cameraS, tunnel.offsetAt(cameraS), place?.height ?? own.height), over);
      const depth = tunnel?.depthAt(cameraS) ?? 0;
      if (tunnel && depth > 0) {
        const shot = chaseInTunnel(tunnel, cameraS, leadPose.s);
        targetPos.lerp(shot.from, depth);
        targetLook.lerp(shot.look, depth);
      }
      if (!camInitialized || modeChanged) {
        camPos.copy(targetPos);
        camLook.copy(targetLook);
        camInitialized = true;
      } else {
        camPos.lerp(targetPos, smooth);
        camLook.lerp(targetLook, Math.min(1, dt * 8));
      }
      camera.position.copy(camPos);
      camera.lookAt(camLook);
      if (Math.abs(camera.fov - 56) > 0.1) {
        camera.fov = 56;
        camera.updateProjectionMatrix();
      }
      return cameraS;
    }

    const reanchor =
      modeChanged ||
      tracksideAnchorS < -100 ||
      leadPose.s - tracksideAnchorS > TRACKSIDE_STAYS_M ||
      tracksideAnchorS - leadPose.s > 260;
    const wasUnderground = tracksideUnderground;
    if (reanchor) {
      const near = tunnel ? tunnelAnchor(tunnel, leadPose.s, speedMs > 2) : 0;
      tracksideUnderground = tunnel?.below(near) ?? false;
      if (tunnel && tracksideUnderground) {
        tracksideAnchorS = near;
        tracksidePos.copy(tracksideInTunnel(tunnel, near));
      } else {
        // In whole tens, so that the next place is known while the train is on its way
        tracksideAnchorS = Math.floor((leadPose.s + (speedMs > 2 ? 95 : 42)) / 10) * 10;
        const side = tracksideSide(tracksideAnchorS);
        const offsets = exteriorCameraOffsets('trackside', side);
        const longitudinal = Math.min(95, Math.max(40, tracksideAnchorS - midPose.s));
        if (clear) tracksidePos.copy(clear.tracksidePlace(tracksideAnchorS - (speedMs > 2 ? MID_BACK_M : 0), side));
        else tracksidePos.set(
          midPose.x + leadPose.tx * longitudinal + leadPose.rx * offsets.lateral,
          leadPose.y + offsets.height,
          midPose.z + leadPose.tz * longitudinal + leadPose.rz * offsets.lateral
        );
      }
    } else if (!tracksideUnderground) {
      const next = tracksideAnchorS + TRACKSIDE_STAYS_M + 95;
      clear?.prepareTrackside(next - MID_BACK_M, tracksideSide(next));
    }
    const targetLook = tunnel && tracksideUnderground
      ? tracksideLook(tunnel, tracksideAnchorS, leadPose.s)
      : new THREE.Vector3(midPose.x, midPose.y + 2.0, midPose.z);
    // Flying to the next place would take it through the train or the tunnel's walls
    const cut = reanchor && (tracksideUnderground || wasUnderground);
    if (!camInitialized || modeChanged || cut) {
      camPos.copy(tracksidePos);
      camLook.copy(targetLook);
      camInitialized = true;
    } else {
      camPos.lerp(tracksidePos, smooth);
      camLook.lerp(targetLook, Math.min(1, dt * 6.5));
    }
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    if (Math.abs(camera.fov - 50) > 0.1) {
      camera.fov = 50;
      camera.updateProjectionMatrix();
    }
    return tracksideAnchorS;
  }

  function cutCamera(): void {
    camInitialized = false;
    tracksideAnchorS = -999;
  }

  function resize(): void {
    const [w, vh] = viewSize();
    const h = Math.max(1, vh);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  function dispose(): void {
    terrainHandle?.dispose();
    envMapper.dispose();
    groundGeo.dispose();
    groundMat.dispose();
    fallbackTex.dispose();
    skyGeo.dispose();
    skyMat.dispose();
    starGeo.dispose();
    starMat.dispose();
    rainGeo.dispose();
    rainMat.dispose();
    renderer.dispose();
  }

  return {
    renderer,
    scene,
    sunLight,
    camera,
    draw,
    get weather() {
      return weather;
    },
    applyWeather,
    applyLiveWeather,
    setDawnSight,
    setTunnelDarkness,
    setStorm,
    setNewMoon,
    lightFromBursts,
    applyGraphics,
    setResolution,
    setDeskView,
    attachTerrain,
    updateEnvironment,
    updateCamera,
    cutCamera,
    resize,
    dispose,
  };
}
