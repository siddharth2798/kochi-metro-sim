// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { MetroTrain } from '../metroTrain';

/** Takes every drawing call and does nothing. */
const pen: unknown = new Proxy(() => pen, { get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : pen), set: () => true, apply: () => pen });

describe('the metro train', () => {
  let train: MetroTrain;
  beforeAll(async () => {
    const image = { data: new Uint8ClampedArray(64 * 64 * 4) };
    const ctx = new Proxy({}, { get: (_t, key) => (key === 'createImageData' ? () => image : () => pen), set: () => true });
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    const { createMetroTrainKit } = await import('../metroTrain');
    train = createMetroTrainKit().createTrain({ id: 'KMRL-09', name: 'Bhavani', nameMl: 'ഭവാനി' } as never, 'ALVA');
  });

  const meshes = (root: THREE.Object3D): THREE.Mesh[] => {
    const out: THREE.Mesh[] = [];
    root.traverse((o) => o instanceof THREE.Mesh && out.push(o));
    return out;
  };

  it('has a proper place for every corner', () => {
    for (const m of meshes(train.group)) {
      for (const name of ['position', 'normal'] as const) expect(m.geometry.attributes[name].array.every(Number.isFinite)).toBe(true);
    }
  });

  it('carries nothing on the roof but the air-conditioning units', () => {
    // Away from the units the roof is bare sheet: no plates along its edges
    const top = new THREE.Vector3();
    for (const m of meshes(train.coaches[1])) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        top.fromBufferAttribute(p, i);
        if (Math.abs(top.z + 0.75) < 1.5) expect(top.y).toBeLessThan(3.75);
      }
    }
  });

  it('turns the roof and the housings on it outwards', () => {
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let faces = 0;
    for (const m of meshes(train.coaches[1])) {
      const { index, attributes } = m.geometry;
      if (!index) continue;
      for (let i = 0; i < index.count; i += 3) {
        [a, b, c].forEach((v, k) => v.fromBufferAttribute(attributes.position, index.getX(i + k)));
        // The long sides of a housing and the crown of the sheet, seen from the left
        const side = a.y > 3.4 && Math.min(a.x, b.x, c.x) > 1.05 && Math.max(a.z, b.z, c.z) - Math.min(a.z, b.z, c.z) > 4;
        if (!side) continue;
        faces++;
        expect(b.sub(a).cross(c.sub(a)).x).toBeGreaterThan(0);
      }
    }
    expect(faces).toBeGreaterThan(7);
  });

  it('moves open leaves clear of the body, with a shadow only then', () => {
    const shadows = () => meshes(train.group).filter((m) => m.material instanceof THREE.MeshBasicMaterial && m.material.color.getHex() === 0 && m.material.transparent);
    train.setDoors(0);
    expect(shadows()).toHaveLength(6);
    expect(shadows().every((m) => !m.visible)).toBe(true);
    train.setDoors(1);
    expect(shadows().every((m) => m.visible)).toBe(true);
    for (const m of shadows()) {
      expect(Math.abs(m.parent!.position.x)).toBeGreaterThan(0.05);
      expect(Math.abs(m.parent!.position.z)).toBeCloseTo(0.66);
    }
  });

  it('fits out each coach in few meshes, all of it within the walls', () => {
    for (const c of train.coaches) {
      const all = meshes(c);
      expect(all.length).toBeLessThan(32);
      expect(all.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3, 0)).toBeLessThan(45_000);
    }
    // Seats, rails, posters and lining share one mesh, which has one picture
    const lined = meshes(train.coaches[1]).filter((m) => (m.material as THREE.MeshStandardMaterial).map && m.geometry.attributes.uv && m.geometry.index!.count > 9000);
    expect(lined.length).toBeGreaterThan(0);
    const p = new THREE.Vector3();
    for (const m of lined) {
      const { position, uv } = m.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        expect(Math.abs(p.fromBufferAttribute(position, i).x)).toBeLessThan(1.5);
        expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
        expect(uv.getX(i)).toBeLessThanOrEqual(1);
      }
    }
  });
});
