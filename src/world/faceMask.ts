// SPDX-License-Identifier: GPL-3.0-or-later
//
// Face masks for the people on the platforms. Each is cut from the face that wears it, a little way off the skin.
import * as THREE from 'three';
import { canvasTexture } from './geoKit';

/** About two in three people wear one. */
export const MASKED_SHARE = 0.67;
/** Mostly white N95 masks, and some of the light blue ones. */
export const MASK_COLOURS = [0xf2f5f7, 0x9ccbe0, 0xf2f5f7] as const;

/** Whether somebody wears a mask, by any number that stays theirs. */
export function wearsMask(n: number): boolean {
  return (Math.imul(n + 1, 2654435761) >>> 0) / 2 ** 32 < MASKED_SHARE;
}

/** Where somebody's head is: its middle, how far it is turned to the left and held down, and its size. */
export interface HeadPose {
  at: readonly [number, number, number];
  turn: readonly [number, number];
  size: number;
}

/** The axis the cloth is bent round, in front of the middle of the head. */
const AXIS_Z = 0.02;
/** Across the face, in degrees; the last ones on both sides are the seams that the loops hang on. */
const ACROSS = [-68, -52, -36, -22, -10, 0, 10, 22, 36, 52, 68];
const ROWS = 6;
/** Upper and lower edge by the angle from the nose, in metres from the middle of a head of usual size. */
const EDGE: Array<[number, number, number]> = [[0, -0.008, -0.098], [10, -0.013, -0.098], [22, -0.021, -0.096], [36, -0.024, -0.09], [52, -0.026, -0.078], [68, -0.03, -0.064]];
/** The loops: where they leave the cloth, and the angle and height at which they reach the ear. */
const LOOPS: Array<[number, number]> = [[-0.034, 0.012], [-0.06, -0.022]];
const EAR_DEG = 104;
/** The strip of the picture that is plain white, for the loops. */
const PLAIN_V = 0.96;
const CLOTH_V = 0.9;

function edge(deg: number): [number, number] {
  const a = Math.abs(deg);
  const i = Math.max(1, EDGE.findIndex(([d]) => d >= a));
  const [p, q] = [EDGE[i - 1], EDGE[i]];
  const k = (a - p[0]) / (q[0] - p[0]);
  return [p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k];
}

/**
 * A mask made to measure: a sheet stretched over the nose and the chin of this face, its edges lying on the skin,
 * and two loops to each ear. `figures` are the forms in which the wearer is drawn, as the coarse ones bulge here and there. Skin weights come from
 * the first, if it has them.
 */
export function maskGeometry(figures: THREE.BufferGeometry[], head: HeadPose): THREE.BufferGeometry {
  const { skinIndex, skinWeight } = figures[0].attributes;
  const frame = new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(head.turn[1]), THREE.MathUtils.degToRad(head.turn[0]), 0, 'YXZ'))
    .scale(new THREE.Vector3(head.size, head.size, head.size))
    .setPosition(...head.at);
  const level = frame.clone().invert();
  // The triangles of the head, held level
  const tris: Array<{ t: THREE.Triangle; v: number; skin: boolean }> = [];
  figures.forEach(({ attributes: { position, kmMask }, index }, f) => {
    for (let i = 0; i < index!.count; i += 3) {
      const v = index!.getX(i);
      const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, index!.getX(i + k)).applyMatrix4(level));
      if ([a, b, c].every((q) => q.y > -0.15 && q.y < 0.05 && Math.hypot(q.x, q.z) < 0.13))
        tris.push({ t: new THREE.Triangle(a, b, c), v: f ? -1 : v, skin: !kmMask || kmMask.getY(v) < 0.5 });
    }
  });
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  /** How far the head reaches from the axis that way, and the corner it was met at. */
  const reach = (deg: number, y: number, hairToo = false): [number, number] => {
    const a = THREE.MathUtils.degToRad(deg);
    ray.direction.set(-Math.sin(a), 0, -Math.cos(a));
    ray.origin.set(Math.sin(a) * 0.2, y, AXIS_Z + Math.cos(a) * 0.2);
    let [far, at] = [0, tris[0]?.v ?? 0];
    for (const { t, v, skin } of tris) {
      if (!(skin || hairToo) || !ray.intersectTriangle(t.a, t.b, t.c, false, hit)) continue;
      const r = 0.2 - hit.distanceTo(ray.origin);
      if (r > far) [far, at] = [r, v < 0 ? at : v];
    }
    return [far, at];
  };

  const pos: number[] = [];
  const uv: number[] = [];
  const from: number[] = [];
  const idx: number[] = [];
  const put = (deg: number, y: number, r: number, u: number, v: number, corner: number): void => {
    const a = THREE.MathUtils.degToRad(deg);
    hit.set(Math.sin(a) * r, y, AXIS_Z + Math.cos(a) * r).applyMatrix4(frame);
    pos.push(hit.x, hit.y, hit.z);
    uv.push(u, v);
    from.push(corner);
  };

  // The cloth
  const cols = ACROSS.length;
  const ys = ACROSS.map((deg) => Array.from({ length: ROWS + 1 }, (_, j) => edge(deg)[0] + ((edge(deg)[1] - edge(deg)[0]) * j) / ROWS));
  const met = ACROSS.map((deg, i) => ys[i].map((y) => reach(deg, y)));
  let out = met.map((c) => c.map(([r]) => r + 0.005));
  for (let pass = 0; pass < 10; pass++) {
    // Cloth under tension bridges every hollow
    out = out.map((c, i) => c.map((r, j) => {
      const up = j > 0 && j < ROWS ? (c[j - 1] + c[j + 1]) / 2 : 0;
      const side = i > 0 && i < cols - 1 ? (out[i - 1][j] + out[i + 1][j]) / 2 : 0;
      return Math.max(r, up * 0.998, side * 0.998);
    }));
  }
  ACROSS.forEach((deg, i) => {
    for (let j = 0; j <= ROWS; j++) {
      const rim = i === 0 || i === cols - 1 || j === 0;
      // Over the nose the wire bends the upper edge into a smooth arch; the lower one is drawn in under the chin
      const r = rim ? Math.max(met[i][j][0] + 0.002, Math.abs(deg) < 30 ? out[i][j] : 0) : j === ROWS ? Math.max(met[i][j][0] + 0.002, out[i][j - 1] * 0.9) : out[i][j];
      put(deg, ys[i][j], r, i / (cols - 1), CLOTH_V * (1 - j / ROWS), met[i][j][1]);
    }
  });
  const row = ROWS + 1;
  for (let i = 0; i < cols - 1; i++) {
    for (let j = 0; j < ROWS; j++) {
      const a = i * row + j;
      idx.push(a, a + 1, a + row + 1, a, a + row + 1, a + row);
    }
  }
  // The loops
  const last = ACROSS[cols - 1];
  for (const side of [-1, 1]) {
    for (const [y0, y1] of LOOPS) {
      const steps = 3;
      const base = pos.length / 3;
      for (let k = 0; k <= steps; k++) {
        const deg = side * (last - 2 + ((EAR_DEG - last + 2) * k) / steps);
        const y = y0 + ((y1 - y0) * k) / steps;
        const [r, corner] = reach(deg, y, true);
        for (const o of [0.0016, -0.0016]) put(deg, y + o, r + 0.003, 0.5, PLAIN_V, corner);
      }
      for (let k = 0; k < steps; k++) {
        const a = base + k * 2;
        if (side > 0) idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
        else idx.push(a, a + 3, a + 1, a, a + 2, a + 3);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (skinIndex) {
    const four = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => from.flatMap((v) => [0, 1, 2, 3].map((c) => a.getComponent(v, c)));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(four(skinIndex), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(four(skinWeight), 4));
  }
  return g;
}

/** The cloth with its folds, the seam round it and the wire over the nose. */
export function maskPicture(): THREE.Texture {
  return canvasTexture(256, 160, (g) => {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 256, 160);
    const top = 160 * (1 - CLOTH_V);
    const deep = 160 - top;
    const line = (y: number, sag: number, width: number, color: string) => {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(6, top + deep * y);
      g.quadraticCurveTo(128, top + deep * (y + sag), 250, top + deep * y);
      g.stroke();
    };
    // Each fold catches the light above and throws a soft shade below
    for (const y of [0.34, 0.52, 0.7]) {
      line(y + 0.03, 0.03, 9, 'rgba(70,90,105,0.10)');
      line(y, 0.03, 2.5, 'rgba(60,80,95,0.34)');
    }
    line(0.09, 0, 2, 'rgba(60,80,95,0.28)');
    line(0.94, 0, 2, 'rgba(60,80,95,0.28)');
    g.strokeStyle = 'rgba(60,80,95,0.22)';
    for (const x of [7, 249]) {
      g.beginPath();
      g.moveTo(x, top + 4);
      g.lineTo(x, 157);
      g.stroke();
    }
    g.fillStyle = 'rgba(120,135,145,0.25)';
    g.fillRect(96, top + 5, 64, 5);
  });
}
