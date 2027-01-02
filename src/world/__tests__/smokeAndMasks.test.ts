import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MASKED_SHARE, maskGeometry, wearsMask, type HeadPose } from '../faceMask';
import { lampThrough } from '../slowTrain';
import { BANK, bankSpots, puffSpots } from '../stationSmoke';

interface Lod { count: number; tris: number; pos: number; nor: number; idx: number }
const { people } = JSON.parse(readFileSync('public/people/people.json', 'utf8')) as { people: { name: string; neck: [number, number, number]; head: HeadPose; lod: Lod[] }[] };
const raw = gunzipSync(readFileSync('public/people/people.bin.gzip'));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
function figure(l: Lod): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(new Int16Array(bin, l.pos, l.count * 3), (v) => (v / 32767) * 2), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, l.nor, l.count * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, l.idx, l.tris * 3), 1));
  return g;
}

describe('face masks', () => {
  it('sits on the lower face of everybody', () => {
    let tris = 0;
    for (const p of people) {
      const forms = p.lod.map(figure);
      const g = maskGeometry(forms, p.head);
      tris += g.index!.count / 3;
      // Held level, it goes from under the eyes to below the chin, and from one ear to the other
      const [turn, down] = p.head.turn.map(THREE.MathUtils.degToRad);
      const level = new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler(down, turn, 0, 'YXZ'))
        .scale(new THREE.Vector3().setScalar(p.head.size))
        .setPosition(...p.head.at)
        .invert();
      const at = g.attributes.position.clone().applyMatrix4(level) as THREE.BufferAttribute;
      const { min, max } = new THREE.Box3().setFromBufferAttribute(at);
      expect(max.x - min.x, p.name).toBeGreaterThan(0.12);
      expect(Math.abs(max.x + min.x), p.name).toBeLessThan(0.02);
      expect(min.y, p.name).toBeLessThan(-0.09);
      expect(max.y, p.name).toBeLessThan(0.02);
      expect([...at.array].every(Number.isFinite), p.name).toBe(true);

      // The nose does not come through it, in neither form
      const cloth = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const ray = new THREE.Raycaster();
      const frame = level.clone().invert();
      for (const y of [-0.025, -0.045, -0.065]) {
        ray.set(new THREE.Vector3(0, y, 0.3).applyMatrix4(frame), new THREE.Vector3(0, 0, -1).transformDirection(frame));
        const [mask] = ray.intersectObject(cloth);
        expect(mask, p.name).toBeDefined();
        for (const f of forms) {
          const [skin] = ray.intersectObject(new THREE.Mesh(f));
          expect(mask.distance, `${p.name} at ${y}`).toBeLessThan(skin.distance);
        }
      }
    }
    // Next to nothing beside the one who wears it
    expect(tris / people.length).toBeLessThan(200);
  });

  it('is worn by about two in three, always the same ones', () => {
    const on = Array.from({ length: 3000 }, (_, i) => wearsMask(i));
    expect(on.filter(Boolean).length / 3000).toBeCloseTo(MASKED_SHARE, 1);
    expect(on).toEqual(Array.from({ length: 3000 }, (_, i) => wearsMask(i)));
  });
});

describe('smoke in a station', () => {
  const spots = puffSpots(100, 220, 1.6, 4.4);

  it('fills the hall from end to end, also with fewer clouds', () => {
    const few = spots.slice(0, Math.round(spots.length * 0.45));
    for (const list of [spots, few]) {
      for (let s = 90; s < 230; s += 20) expect(list.filter((p) => p.s >= s && p.s < s + 20).length).toBeGreaterThan(3);
      expect(list.some((p) => p.lat < -2)).toBe(true);
      expect(list.some((p) => p.lat > 7)).toBe(true);
    }
  });

  it('hangs above the floor and below the roof', () => {
    for (const p of spots) {
      expect(p.up).toBeGreaterThan(p.floor);
      expect(p.up).toBeLessThan(7);
    }
  });
});

describe('smoke along the line', () => {
  const spots = bankSpots(1000, 1600, 4.2);

  it('stands in banks with open track between them, thinner towards the end', () => {
    const step = BANK.m + BANK.gapM;
    for (const p of spots) {
      expect((p.s - 1000) % step).toBeLessThanOrEqual(BANK.m);
      expect(p.s).toBeLessThan(1600);
      expect(p.up).toBeGreaterThan(p.floor);
    }
    const inBank = (i: number) => spots.filter((p) => Math.floor((p.s - 1000) / step) === i).length;
    expect(inBank(0)).toBeGreaterThan(inBank(4));
    expect(inBank(4)).toBeGreaterThan(8);
  });

  it('lets the tail lamps through a little farther than the train they hang on', () => {
    expect(lampThrough(0, 90)).toBe(1);
    expect(lampThrough(90, 90)).toBeGreaterThan(0.5);
    expect(lampThrough(150, 90)).toBeGreaterThan(0.1);
    expect(lampThrough(300, 90)).toBeLessThan(0.01);
  });
});
