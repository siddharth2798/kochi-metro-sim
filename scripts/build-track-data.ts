// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

interface GeoFeature {
  type: string;
  id?: string;
  geometry: {
    type: string;
    coordinates: number[] | number[][];
  };
  properties: Record<string, unknown> & {
    '@relations'?: Array<{ rel: number; role: string }>;
    name?: string;
    'name:ml'?: string;
    'name:hi'?: string;
    ref?: string;
    railway?: string;
    network?: string;
  };
}

interface GeoCollection {
  type: string;
  features: GeoFeature[];
}

interface DprProfiles {
  engineering: {
    maxOperatingSpeedKmh: number;
    viaductRailElevationM: number;
    stationRailElevationM: number;
    stationLevelHalfWindowM: number;
  };
  table_5_1_curves: Array<{
    minRadiusM: number;
    permittedSpeedKmh: number;
  }>;
  table_5_6_vertical_profile: Array<{
    fromM: number;
    toM: number;
    railFromM: number;
    railToM: number;
    gradientPct: number;
  }>;
}

export interface TrackSample {
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  radius: number;
  grade: number;
  limitKmh: number;
}

export interface StationData {
  index: number;
  name: string;
  nameMl: string;
  nameHi: string;
  code: string;
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  platformSide: 'left' | 'right' | 'both';
  hasIsland: boolean;
  schedSec: number;
  isDemoEnd: boolean;
  isTerminal: boolean;
  lat: number;
  lon: number;
}

const ROOT = process.cwd();
const RAW_GEO_PATH = path.join(ROOT, 'data/raw/export.geojson');
const DPR_PATH = path.join(ROOT, 'data/raw/dpr_profiles.json');
const OUT_DIR = path.join(ROOT, 'data/processed');
const PUBLIC_DATA_DIR = path.join(ROOT, 'public/data');

// Aluva origin (node/4021153223 on relation 7752157)
const ALUVA_LAT = 10.1102298;
const ALUVA_LON = 76.3493897;
const EARTH_R = 6371000;
const COS_LAT0 = Math.cos((ALUVA_LAT * Math.PI) / 180);
/** Mapped station point to the nose of a stopped forward train. */
const STOP_PAST_STATION_POINT_M = 25.5;
/** End of the track to the nose of a train at the southern terminal, clear of the buffer stop. */
const BUFFER_ROOM_M = 14;
const SAMPLE_STEP_M = 5;
const TARGET_REL = 7752157; // Aluva => Thrippunithura Terminal

const FALLBACK_CODES: Record<string, string> = {
  Aluva: 'ALVA',
  Pulinchodu: 'PNCU',
  Companypady: 'CPPY',
  Ambattukavu: 'AATK',
  Muttom: 'MUTT',
  'Kalamassery Town': 'KLMT',
  'Cochin University': 'CCUV',
  Pathadipalam: 'PDPM',
  Edappally: 'EDAP',
  'Changampuzha Park': 'CGPP',
  Palarivattom: 'PARV',
  'JLN Stadium': 'JLSD',
  Kaloor: 'KALR',
  'Town Hall': 'LSSE',
  'M. G. Road': 'MGRD',
  "Maharaja's College": 'MACE',
  'Ernakulam South': 'ERNS',
  Kadavanthra: 'KDVN',
  Elamkulam: 'ELMK',
  Vyttila: 'VYTL',
  Thykoodam: 'TYKD',
  Petta: 'PETA',
  Vadakkekotta: 'VKT',
  'SN Junction': 'SNJN',
  'Thrippunithura Terminal': 'TRPT',
};

const FALLBACK_HINDI: Record<string, string> = {
  Aluva: 'आलुवा',
  Pulinchodu: 'पुलिंचोडु',
  Companypady: 'कंपनीपडी',
  Ambattukavu: 'अम्बाटुकावु',
  Muttom: 'मुट्टम',
  'Kalamassery Town': 'कलमश्शेरी टाउन',
  'Cochin University': 'कोचीन यूनिवर्सिटी',
  Pathadipalam: 'पत्तडिपालम',
  Edappally: 'इडप्पल्ली',
  'Changampuzha Park': 'चंगम्पुझा पार्क',
  Palarivattom: 'पालारिवट्टम',
  'JLN Stadium': 'जे. एल. एन. स्टेडियम',
  Kaloor: 'कलूर',
  'Town Hall': 'टाउन हॉल',
  'M. G. Road': 'एम. जी. रोड',
  "Maharaja's College": 'महाराजास कॉलेज',
  'Ernakulam South': 'एर्नाकुलम साउथ',
  Kadavanthra: 'कडवंत्रा',
  Elamkulam: 'इलंकुलम',
  Vyttila: 'वैट्टिला',
  Thykoodam: 'तैकूडम',
  Petta: 'पेट्टा',
  Vadakkekotta: 'वडक्केकोट्टा',
  'SN Junction': 'एस. एन. जंक्शन',
  'Thrippunithura Terminal': 'त्रिप्पुनिथुरा टर्मिनल',
};

const FALLBACK_ML: Record<string, string> = {
  Aluva: 'ആലുവാ',
  Pulinchodu: 'പുളിഞ്ചോട്',
  Companypady: 'കമ്പനിപ്പടി',
  Ambattukavu: 'അമ്പാട്ട്കാവ്',
  Muttom: 'മുട്ടം',
  'Kalamassery Town': 'കളമശ്ശേരി',
  'Cochin University': 'കൊച്ചിൻ യൂണിവേഴ്സിറ്റി',
  Pathadipalam: 'പത്തടിപ്പാലം',
  Edappally: 'ഇടപ്പള്ളി',
  'Changampuzha Park': 'ചങ്ങമ്പുഴ പാർക്ക്',
  Palarivattom: 'പാലാരിവട്ടം',
  'JLN Stadium': 'ജെ. എൽ. എൻ സ്റ്റേഡിയം',
  Kaloor: 'കലൂർ',
  'Town Hall': 'ടൗൺ ഹാൾ',
  'M. G. Road': 'എം. ജി റോഡ്',
  "Maharaja's College": 'മഹാരാജാസ് കോളേജ്',
  'Ernakulam South': 'എറണാകുളം തെക്ക്',
  Kadavanthra: 'കടവന്ത്ര',
  Elamkulam: 'ഇളങ്കുളം',
  Vyttila: 'വൈറ്റില',
  Thykoodam: 'തൈക്കൂടം',
  Petta: 'പേട്ട',
  Vadakkekotta: 'വടക്കേക്കോട്ട',
  'SN Junction': 'എസ്എൻ ജംഗ്ഷൻ',
  'Thrippunithura Terminal': 'തൃപ്പൂണിത്തുറ ടെർമിനൽ',
};

function projectToLocal(lon: number, lat: number): { x: number; z: number } {
  const x = ((lon - ALUVA_LON) * Math.PI) / 180 * EARTH_R * COS_LAT0;
  // +Z is south so +X east, +Y up, +Z south forms a right-handed frame
  const z = -((lat - ALUVA_LAT) * Math.PI) / 180 * EARTH_R;
  return { x, z };
}

function haversineDistM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.sqrt(a));
}

function resampleUniform(path: THREE.Vector2[], stepM: number): { points: THREE.Vector2[]; lengthM: number } {
  const cum = new Float64Array(path.length);
  for (let i = 1; i < path.length; i++) cum[i] = cum[i - 1] + path[i].distanceTo(path[i - 1]);
  const lengthM = cum[path.length - 1];
  const points: THREE.Vector2[] = [];
  let j = 0;
  for (let s = 0; s <= lengthM; s += stepM) {
    while (j < path.length - 2 && cum[j + 1] < s) j++;
    const seg = cum[j + 1] - cum[j];
    points.push(path[j].clone().lerp(path[j + 1], seg > 1e-9 ? (s - cum[j]) / seg : 0));
  }
  return { points, lengthM };
}

/** Two box passes of ±halfWinAt(p) samples; the window shrinks at the ends so both termini stay put. */
function smoothPath(points: THREE.Vector2[], halfWinAt: (p: THREE.Vector2) => number): THREE.Vector2[] {
  // Ease the window itself so a change of smoothing strength never kinks the track.
  const raw = points.map(halfWinAt);
  const win = raw.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - 20); k <= Math.min(raw.length - 1, i + 20); k++, n++) sum += raw[k];
    return Math.round(sum / n);
  });
  let cur = points;
  for (let pass = 0; pass < 2; pass++) {
    cur = cur.map((_, i) => {
      const h = Math.min(win[Math.min(i, win.length - 1)], i, cur.length - 1 - i);
      const sum = new THREE.Vector2();
      for (let k = i - h; k <= i + h; k++) sum.add(cur[k]);
      return sum.multiplyScalar(1 / (2 * h + 1));
    });
  }
  return cur;
}

function speedLimitFromRadius(radiusM: number): number {
  if (radiusM >= 400) return 80;
  if (radiusM >= 300) return 70;
  if (radiusM >= 200) return 55;
  if (radiusM >= 150) return 45;
  if (radiusM >= 100) return 40;
  return 35;
}

function round(v: number, digits = 3): number {
  const p = 10 ** digits;
  const r = Math.round(v * p) / p;
  return Object.is(r, -0) ? 0 : r;
}

function main(): void {
  const geo = JSON.parse(fs.readFileSync(RAW_GEO_PATH, 'utf8')) as GeoCollection;
  const dpr = JSON.parse(fs.readFileSync(DPR_PATH, 'utf8')) as DprProfiles;

  // Strictly select relation 7752157 (Aluva => Thrippunithura Terminal)
  const routeFeature = geo.features.find(
    (f) =>
      f.geometry.type === 'LineString' &&
      f.id === `relation/${TARGET_REL}` &&
      f.properties.network === 'Kochi Metro'
  );
  if (!routeFeature) {
    throw new Error(`Could not find relation/${TARGET_REL} with network="Kochi Metro"`);
  }

  let rawCoords = (routeFeature.geometry.coordinates as number[][]).slice();
  const dStart = haversineDistM(rawCoords[0][1], rawCoords[0][0], ALUVA_LAT, ALUVA_LON);
  const dEnd = haversineDistM(
    rawCoords[rawCoords.length - 1][1],
    rawCoords[rawCoords.length - 1][0],
    ALUVA_LAT,
    ALUVA_LON
  );
  if (dStart > dEnd) {
    rawCoords = rawCoords.reverse();
    console.log(`Reversed relation/${TARGET_REL} (dStart=${dStart.toFixed(0)}m > dEnd=${dEnd.toFixed(0)}m)`);
  }

  // Deduplicate near-identical points
  const controlPts: THREE.Vector3[] = [];
  for (const [lon, lat] of rawCoords) {
    const { x, z } = projectToLocal(lon, lat);
    const p = new THREE.Vector3(x, 0, z);
    if (controlPts.length === 0 || controlPts[controlPts.length - 1].distanceTo(p) >= 0.5) {
      controlPts.push(p);
    }
  }

  // Fit centripetal CatmullRomCurve3 in XZ
  const curve = new THREE.CatmullRomCurve3(controlPts, false, 'centripetal', 0.5);
  // True arc-length resampling. Three's own getSpacedPoints() measures the whole 28 km with only
  // 200 chords by default, which left "5 m" steps anywhere from 0.3 m to 15 m apart: the world
  // rushed and crawled past at constant train speed, and coaches bunched up or drifted apart.
  const dense: THREE.Vector2[] = [];
  const denseCount = controlPts.length * 80;
  for (let i = 0; i <= denseCount; i++) {
    const p = curve.getPoint(i / denseCount);
    dense.push(new THREE.Vector2(p.x, p.z));
  }
  const first = resampleUniform(dense, SAMPLE_STEP_M);
  // OSM nodes are hand-placed, so take the corner-to-corner jitter out of the alignment, then
  // resample again because smoothing shortens the inside of each curve slightly.
  // The steel bridge before Thrippunithura was built on a 152 m radius; OSM draws it as a corner.
  const bridge = projectToLocal(76.34958, 9.95538);
  const eased = resampleUniform(
    smoothPath(first.points, (p) => (Math.hypot(p.x - bridge.x, p.y - bridge.z) < 240 ? 21 : 4)),
    SAMPLE_STEP_M
  );
  const totalLength = eased.lengthM;
  const samples = eased.points.map((p, i) => ({ s: i * SAMPLE_STEP_M, x: p.x, z: p.y }));

  // Extract strictly the 25 Kochi Metro stops on relation 7752157
  const stopFeatures = geo.features.filter((f) => {
    const p = f.properties;
    if (p.railway !== 'stop' || p.network !== 'Kochi Metro' || f.geometry.type !== 'Point') {
      return false;
    }
    return (p['@relations'] ?? []).some((r) => r.rel === TARGET_REL);
  });

  if (stopFeatures.length !== 25) {
    throw new Error(`Expected 25 stops on relation/${TARGET_REL}, found ${stopFeatures.length}`);
  }

  // Map each stop to its exact arc length s along the resampled spline
  const rawStations = stopFeatures.map((f) => {
    const [lon, lat] = f.geometry.coordinates as number[];
    const { x, z } = projectToLocal(lon, lat);
    let bestS = 0;
    let bestDist = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const dx = samples[i].x - x;
      const dz = samples[i].z - z;
      const d = dx * dx + dz * dz;
      if (d < bestDist) {
        bestDist = d;
        bestS = samples[i].s;
      }
    }
    // Refine within ±5m using linear segment interpolation
    const baseIdx = Math.min(samples.length - 2, Math.max(0, Math.floor(bestS / SAMPLE_STEP_M)));
    let refinedS = bestS;
    let minD = Math.sqrt(bestDist);
    for (let k = Math.max(0, baseIdx - 2); k <= Math.min(samples.length - 2, baseIdx + 2); k++) {
      const a = samples[k];
      const b = samples[k + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      if (len2 <= 1e-6) continue;
      const proj = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
      const px = a.x + abx * proj;
      const pz = a.z + abz * proj;
      const d = Math.hypot(x - px, z - pz);
      if (d < minD) {
        minD = d;
        refinedS = a.s + (b.s - a.s) * proj;
      }
    }

    const name = String(f.properties.name ?? '').trim();
    const rawMl = String(f.properties['name:ml'] ?? '').replace(/\u200d/g, '').trim();
    const nameMl = rawMl || FALLBACK_ML[name] || name;
    const nameHi = String(f.properties['name:hi'] ?? '').trim() || FALLBACK_HINDI[name] || name;
    const code = String(f.properties.ref ?? '').trim() || FALLBACK_CODES[name] || 'STN';
    return {
      name,
      nameMl,
      nameHi,
      code,
      // Keep room for the front of the platform and the buffer stop beyond a terminal stop
      s: Math.min(refinedS, totalLength - 32),
      lat,
      lon,
      offsetDist: minD,
    };
  });

  rawStations.sort((a, b) => a.s - b.s);

  // Compute smoothed horizontal tangents and curvature radius at each 5m sample
  const halfWin = 3; // ±15m chord smoothing reduces OSM node jitter
  const curWin = 5; // ±25m arc span for curvature radius estimate
  const txArr = new Float64Array(samples.length);
  const tzArr = new Float64Array(samples.length);
  const rawRadius = new Float64Array(samples.length);

  for (let i = 0; i < samples.length; i++) {
    const i0 = Math.max(0, i - halfWin);
    const i1 = Math.min(samples.length - 1, i + halfWin);
    const dx = samples[i1].x - samples[i0].x;
    const dz = samples[i1].z - samples[i0].z;
    const len = Math.hypot(dx, dz) || 1;
    txArr[i] = dx / len;
    tzArr[i] = dz / len;
  }

  for (let i = 0; i < samples.length; i++) {
    const i0 = Math.max(0, i - curWin);
    const i1 = Math.min(samples.length - 1, i + curWin);
    const ds = samples[i1].s - samples[i0].s;
    const cross = txArr[i0] * tzArr[i1] - tzArr[i0] * txArr[i1];
    const dot = txArr[i0] * txArr[i1] + tzArr[i0] * tzArr[i1];
    const dTheta = Math.abs(Math.atan2(cross, dot));
    // Clamp mapping artefacts tighter than the 90 m minimum used on the line
    rawRadius[i] = dTheta < ds / 10000 ? 10000 : Math.max(90, ds / dTheta);
  }

  // The bridge over the railway at Ernakulam South was built on a 152 m radius (Onmanorama, 22 July
  // 2019). The map draws the bend a little tighter in places than that.
  const crossing = projectToLocal(76.29238, 9.96569);
  for (let i = 0; i < samples.length; i++) {
    if (Math.hypot(samples[i].x - crossing.x, samples[i].z - crossing.z) < 105) rawRadius[i] = Math.max(152, rawRadius[i]);
  }

  // One speed board per curve: each unbroken restricted stretch runs at its tightest limit,
  // instead of stepping 70/55/45/40 within a few metres as the radius estimate tapers.
  const limitArr = Float64Array.from(rawRadius, speedLimitFromRadius);
  for (let i = 0; i < samples.length; ) {
    if (limitArr[i] >= 80) {
      i++;
      continue;
    }
    let j = i;
    let zoneMin = 80;
    while (j < samples.length && limitArr[j] < 80) zoneMin = Math.min(zoneMin, limitArr[j++]);
    limitArr.fill(zoneMin, i, j);
    i = j;
  }

  // Rail height y(s) above the flat ground plane. DPR Sec. 5.2.2 puts stations at 12.5 m (concourse
  // below) and the viaduct between them at 8.5-9.0 m, i.e. a "hump" profile: trains climb into a
  // station, which helps them brake, and roll downhill out of it.
  const stationLevelHalf = dpr.engineering.stationLevelHalfWindowM;
  const stationY = dpr.engineering.stationRailElevationM;
  const viaductBaseY = dpr.engineering.viaductRailElevationM + 0.5;
  // The steel bridge clears a road flyover that is itself already off the ground
  const bridgeClearanceY = 14.5;
  const smooth01 = (t: number) => {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  };
  const yArr = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    let nearestDist = Infinity;
    for (const st of rawStations) {
      nearestDist = Math.min(nearestDist, Math.abs(st.s - 33 - samples[i].s));
    }
    const bridgeDist = Math.hypot(samples[i].x - bridge.x, samples[i].z - bridge.z);
    const midY = viaductBaseY + (bridgeClearanceY - viaductBaseY) * (1 - smooth01((bridgeDist - 90) / 260));
    yArr[i] = stationY + (midY - stationY) * smooth01((nearestDist - 65) / 260);
  }

  // Vertical curves, then dead level through every platform
  let ySmooth = yArr;
  for (let pass = 0; pass < 2; pass++) {
    const src = ySmooth;
    ySmooth = src.map((_, i) => {
      const h = Math.min(8, i, src.length - 1 - i);
      let sum = 0;
      for (let k = i - h; k <= i + h; k++) sum += src[k];
      return sum / (2 * h + 1);
    });
  }
  for (const st of rawStations) {
    for (let i = 0; i < samples.length; i++) {
      const w = smooth01((Math.abs(samples[i].s - (st.s - 33)) - stationLevelHalf) / 90);
      if (w < 1) ySmooth[i] = stationY + (ySmooth[i] - stationY) * w;
    }
  }

  // Lift Aluva above the NH 544 bridge, then ease back to the mapped profile north of Pulinchodu.
  for (let i = 0; i < samples.length; i++) {
    const lift = 1 - smooth01((samples[i].s - 150) / 600);
    ySmooth[i] += 4.5 * lift;
  }

  // At Kalamassery (HMT Road) and beside Ernakulam Town (ROAD_BRIDGES in src/world/roadPlan.ts) a road
  // goes over the railway on a bridge below the line, which stays high enough above it for buses. At
  // Edappally the road's own flyover over NH 66 passes below the concourse, so the whole station is higher.
  const overRoads = [
    { y: 14.6, up: 6880, from: 7140, to: 7235, down: 7620 },
    { y: 17.5, up: 10180, from: 10725, to: 10890, down: 11460 },
    { y: 14.6, up: 15865, from: 16030, to: 16080, down: 16440 },
  ];
  for (const b of overRoads) {
    for (let i = 0; i < samples.length; i++) {
      const { s } = samples[i];
      const w = smooth01((s - b.up) / (b.from - b.up)) * (1 - smooth01((s - b.to) / (b.down - b.to)));
      ySmooth[i] += (b.y - ySmooth[i]) * w;
    }
  }

  // The gradient the train feels is the slope of the track you can see
  const smoothGrades = ySmooth.map((_, i) => {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(samples.length - 1, i + 1);
    return (ySmooth[i1] - ySmooth[i0]) / Math.max(1, samples[i1].s - samples[i0].s);
  });

  // Compute final 3D unit tangents (tx, ty, tz)
  const trackSamples: TrackSample[] = [];
  for (let i = 0; i < samples.length; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(samples.length - 1, i + 1);
    const ds = Math.max(0.001, samples[i1].s - samples[i0].s);
    const dy = ySmooth[i1] - ySmooth[i0];
    const slope = dy / ds;
    const norm = Math.hypot(txArr[i], slope, tzArr[i]) || 1;
    const s = samples[i].s;
    const sampleY = ySmooth[i];

    trackSamples.push({
      s: round(s, 2),
      x: round(samples[i].x, 2),
      y: round(sampleY, 3),
      z: round(samples[i].z, 2),
      tx: round(txArr[i] / norm, 4),
      ty: round(slope / norm, 4),
      tz: round(tzArr[i] / norm, 4),
      radius: round(rawRadius[i], 1),
      grade: round(smoothGrades[i], 5),
      limitKmh: limitArr[i],
    });
  }

  // Verify zero NaN values
  for (let i = 0; i < trackSamples.length; i++) {
    const sp = trackSamples[i];
    if (
      !Number.isFinite(sp.s) ||
      !Number.isFinite(sp.x) ||
      !Number.isFinite(sp.y) ||
      !Number.isFinite(sp.z) ||
      !Number.isFinite(sp.tx) ||
      !Number.isFinite(sp.ty) ||
      !Number.isFinite(sp.tz) ||
      !Number.isFinite(sp.radius) ||
      !Number.isFinite(sp.grade) ||
      !Number.isFinite(sp.limitKmh)
    ) {
      throw new Error(`NaN/Infinity detected at track sample index ${i}`);
    }
  }

  // Build station timetable by integrating realistic travel time along the speed-limited profile
  const stations: StationData[] = [];
  let accumTime = 0;
  for (let i = 0; i < rawStations.length; i++) {
    const st = rawStations[i];
    if (i > 0) {
      const prev = rawStations[i - 1];
      const travelSec = estimateSegmentSeconds(prev.s, st.s, trackSamples);
      accumTime += travelSec;
    }
    const idx = Math.min(trackSamples.length - 1, Math.max(0, Math.round(st.s / SAMPLE_STEP_M)));
    const sp = trackSamples[idx];
    const hasIsland = st.name === 'Muttom';
    stations.push({
      index: i,
      name: st.name,
      nameMl: st.nameMl,
      nameHi: st.nameHi,
      code: st.code,
      // Trains stop with the nose at the far end of the platform (src/sim/berth.ts)
      s: round(Math.min(st.s + STOP_PAST_STATION_POINT_M, totalLength - BUFFER_ROOM_M), 2),
      x: sp.x,
      y: sp.y,
      z: sp.z,
      tx: sp.tx,
      tz: sp.tz,
      platformSide: 'both',
      hasIsland,
      schedSec: Math.round(accumTime),
      isDemoEnd: st.name === 'Kalamassery Town',
      isTerminal: i === rawStations.length - 1,
      lat: round(st.lat, 7),
      lon: round(st.lon, 7),
    });
    // Add 30s dwell time before departure to next station
    if (i < rawStations.length - 1) {
      accumTime += 30;
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DATA_DIR, { recursive: true });

  const trackPayload = {
    meta: {
      name: 'Kochi Metro Blue Line (Phase I): Aluva => Thrippunithura Terminal',
      osmRelation: TARGET_REL,
      attribution: '© OpenStreetMap contributors (ODbL) · DPR Table 5.1 & 5.6 (Aug 2011)',
      stepM: SAMPLE_STEP_M,
      totalLengthM: round(totalLength, 2),
      sampleCount: trackSamples.length,
      stationCount: stations.length,
      aluvaOrigin: { lat: ALUVA_LAT, lon: ALUVA_LON },
    },
    samples: trackSamples,
  };

  const trackJson = JSON.stringify(trackPayload);
  const stationsJson = JSON.stringify(stations, null, 2);

  fs.writeFileSync(path.join(OUT_DIR, 'track_blue_line.json'), trackJson);
  fs.writeFileSync(path.join(OUT_DIR, 'stations.json'), stationsJson);
  fs.writeFileSync(path.join(PUBLIC_DATA_DIR, 'track_blue_line.json'), trackJson);
  fs.writeFileSync(path.join(PUBLIC_DATA_DIR, 'stations.json'), stationsJson);
  fs.copyFileSync(path.join(OUT_DIR, 'trainsets.json'), path.join(PUBLIC_DATA_DIR, 'trainsets.json'));

  console.log(`Built track_blue_line.json: ${trackSamples.length} samples, ${totalLength.toFixed(1)} m total`);
  console.log(`Track JSON size: ${(Buffer.byteLength(trackJson) / 1024).toFixed(1)} KB`);
  console.log(`Stations (${stations.length}):`);
  for (const st of stations) {
    console.log(
      `  ${String(st.index + 1).padStart(2, ' ')}. ${st.code.padEnd(4, ' ')} ${st.name.padEnd(25, ' ')} s=${st.s.toFixed(0).padStart(5, ' ')}m  y=${st.y.toFixed(1)}m  sched=${Math.floor(st.schedSec / 60)}:${String(st.schedSec % 60).padStart(2, '0')}`
    );
  }
  const minR = Math.min(...trackSamples.map((p) => p.radius));
  const minL = Math.min(...trackSamples.map((p) => p.limitKmh));
  const minG = Math.min(...trackSamples.map((p) => p.grade));
  const maxG = Math.max(...trackSamples.map((p) => p.grade));
  const minY = Math.min(...trackSamples.map((p) => p.y));
  const maxY = Math.max(...trackSamples.map((p) => p.y));
  console.log(`Stats: minR=${minR.toFixed(1)}m, minLimit=${minL}km/h, grade=[${(minG * 100).toFixed(2)}%, ${(maxG * 100).toFixed(2)}%], y=[${minY.toFixed(2)}m, ${maxY.toFixed(2)}m]`);
  console.log(`Demo slice (Aluva -> Kalamassery Town): ${(stations[5].s - stations[0].s).toFixed(0)} m`);
}

function estimateSegmentSeconds(sStart: number, sEnd: number, samples: TrackSample[]): number {
  // Simple forward-backward trapezoidal speed profile with accel 0.85 m/s², brake 0.85 m/s², 12% margin
  const dt = 0.5;
  const maxA = 0.85;
  const maxB = 0.85;
  let s = sStart;
  let v = 0;
  let t = 0;

  while (s < sEnd - 0.5 && t < 600) {
    const idx = Math.min(samples.length - 1, Math.max(0, Math.round(s / SAMPLE_STEP_M)));
    const rem = Math.max(0, sEnd - s);
    let targetMs = (samples[idx].limitKmh / 3.6) * 0.94;
    // Look ahead for curve limits
    for (let k = 1; k <= 40 && idx + k < samples.length; k++) {
      const dist = k * SAMPLE_STEP_M;
      const lim = (samples[idx + k].limitKmh / 3.6) * 0.94;
      const allow = Math.sqrt(Math.max(0, lim * lim + 2 * maxB * dist));
      if (allow < targetMs) targetMs = allow;
    }
    const stopAllow = Math.sqrt(Math.max(0, 2 * maxB * Math.max(0, rem - 2)));
    if (stopAllow < targetMs) targetMs = stopAllow;

    if (v < targetMs - 0.1) v = Math.min(targetMs, v + maxA * dt);
    else if (v > targetMs + 0.1) v = Math.max(targetMs, v - maxB * dt);
    else v = targetMs;

    s += Math.max(0.5, v * dt);
    t += dt;
  }
  return Math.round(t * 1.0 + 1);
}

main();
