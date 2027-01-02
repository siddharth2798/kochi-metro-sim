// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TrackSpline } from '../../sim/spline';
import type { TrackData } from '../../types';
import { ClearView, OTHER_TRACK, UNDER_ROOF } from '../clearView';
import { SEE_THROUGH, Solids } from '../solids';

const line = new TrackSpline(JSON.parse(readFileSync('public/data/track_blue_line.json', 'utf8')) as TrackData);
const WANT = { lateral: -11.5, height: 13.5 };
const BACK = 42;
const S = 3000;

/** A block beside the track, its middle `lateral` to the right of it and its foot `up` over the rails. */
function block(s: number, lateral: number, long: number, wide: number, up: number, high: number): THREE.Mesh {
  const p = line.sampleAt(s);
  const m = new THREE.Mesh(new THREE.BoxGeometry(wide, high, long), new THREE.MeshBasicMaterial());
  m.position.set(p.x + p.rx * lateral, p.y + up + high / 2, p.z + p.rz * lateral);
  m.rotation.y = Math.atan2(p.tx, p.tz);
  return m;
}

function world(...things: THREE.Object3D[]): { view: ClearView; group: THREE.Group } {
  const group = new THREE.Group();
  if (things.length) group.add(...things);
  return { group, view: new ClearView(() => ({ shown: [group], always: [] })).follow(line) };
}

/** How far to the right of the track a place is, seen from the place `s` on it. */
function rightOf(s: number, at: THREE.Vector3): number {
  const p = line.sampleAt(s);
  return (at.x - p.x) * p.rx + (at.z - p.z) * p.rz;
}

/** A tower where the chase view would stand with the middle of the train at `S`. */
const tower = (): THREE.Mesh => block(S - BACK, -14, 24, 12, -12, 50);

describe('the chase view', () => {
  it('stays at its own place where nothing stands', () => {
    const { at, height } = world().view.chasePlace(S, WANT, BACK);
    expect(rightOf(S, at)).toBeCloseTo(-11.5, 1);
    expect(height).toBe(13.5);
  });

  it('comes closer to the track beside a tower, and keeps its height', () => {
    const { at, height } = world(tower()).view.chasePlace(S, WANT, BACK);
    // The wall is 8 m from the track, and the view keeps 3 m from it
    expect(rightOf(S, at)).toBeGreaterThan(-5.5);
    expect(height).toBe(13.5);
  });

  it('comes down under a roof', () => {
    const { at, height } = world(block(S, 0, 200, 22, 8, 1)).view.chasePlace(S, WANT, BACK);
    expect(height).toBeCloseTo(UNDER_ROOF.height, 5);
    expect(rightOf(S - BACK, at)).toBeCloseTo(UNDER_ROOF.lateral, 1);
  });

  it('is never inside the tower on the way past, and never jumps', () => {
    const house = tower();
    const { view } = world(house);
    // In its own directions: it stands at an angle, and an upright box round it would be larger
    const box = new THREE.Box3().setFromBufferAttribute(house.geometry.attributes.position as THREE.BufferAttribute);
    let before = view.chasePlace(S - 200, WANT, BACK).at;
    for (let s = S - 199; s < S + 200; s++) {
      const { at } = view.follow(line).chasePlace(s, WANT, BACK);
      expect(box.containsPoint(house.worldToLocal(at.clone()))).toBe(false);
      expect(at.distanceTo(before)).toBeLessThan(1.6);
      before = at;
    }
    expect(rightOf(S + 199, before)).toBeCloseTo(-11.5, 1);
  });

  it('sees a tower that is built while it stands there', () => {
    const { view, group } = world();
    view.chasePlace(S, WANT, BACK);
    group.add(tower());
    for (let i = 0; i < 60; i++) view.follow(line).chasePlace(S, WANT, BACK);
    expect(rightOf(S, view.chasePlace(S, WANT, BACK).at)).toBeGreaterThan(-5.5);
  });
});

describe('the trackside view', () => {
  it('takes its own side where that is free', () => {
    const { view } = world();
    expect(rightOf(S, view.tracksidePlace(S, 1))).toBeCloseTo(24, 1);
    expect(rightOf(S, view.tracksidePlace(S + 500, -1)) < 0).toBe(true);
  });

  it('crosses to the other side of a wall', () => {
    expect(rightOf(S, world(block(S, 8, 300, 4, -12, 40)).view.tracksidePlace(S, 1))).toBeCloseTo(-24, 1);
  });

  it('stands over the other track in a station', () => {
    const hall = [block(S, 8, 300, 1, -2, 12), block(S, -8, 300, 1, -2, 12), block(S, 0, 300, 17, 10, 1)];
    expect(rightOf(S, world(...hall).view.tracksidePlace(S, 1))).toBeCloseTo(OTHER_TRACK.lateral, 1);
  });
});

describe('what can stand in the way', () => {
  const a = new THREE.Vector3(0, 10, 0);
  const b = new THREE.Vector3(50, 10, 0);
  const wall = (): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(10, 40, 10));
    m.position.x = 20;
    return m;
  };
  const sight = (o: THREE.Object3D, always = false): number => {
    const solids = new Solids(() => ({ shown: always ? [] : [o], always: always ? [o] : [] }));
    solids.update(true);
    return solids.sight(a, b);
  };

  it('measures up to a wall, and out of a house as well', () => {
    expect(sight(wall())).toBeCloseTo(15, 5);
    const round = wall();
    round.position.x = 0;
    expect(sight(round)).toBeCloseTo(5, 5);
  });

  it('leaves out what is hidden, what moves and what is low', () => {
    const hidden = wall();
    hidden.visible = false;
    expect(sight(hidden)).toBe(Infinity);
    expect(sight(hidden, true)).toBeCloseTo(15, 5);
    const trees = new THREE.Group();
    trees.add(wall());
    trees.userData[SEE_THROUGH] = true;
    expect(sight(trees)).toBe(Infinity);
    const car = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 2));
    car.position.x = 20;
    expect(sight(car)).toBe(Infinity);
  });
});
