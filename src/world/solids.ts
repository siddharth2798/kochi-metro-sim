// SPDX-License-Identifier: GPL-3.0-or-later
//
// "Is there anything between these two points?", asked of the shapes that are drawn and not of a list of
// buildings: houses come from eight places in the code, and a list would miss the next one.
import * as THREE from 'three';

/** Lower things (cars, fences, people in the street) never come between a train on a viaduct and a camera. */
const LOW_M = 5;
/** Objects looked at per call, so that a slow computer does not notice. */
const PER_CALL = 150;

/** Put this in `userData` of a group that moves or that one can see past. */
export const SEE_THROUGH = 'seeThrough';

export interface SolidRoots {
  /** Counted while they are shown. */
  shown: readonly THREE.Object3D[];
  /** Counted also while they are hidden for being far away. */
  always: readonly THREE.Object3D[];
}

interface Part {
  mesh: THREE.Mesh;
  box: THREE.Box3;
}

/** From inside a house its walls must count as well, and those are seen from behind. */
const BOTH_SIDES = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

export class Solids {
  private parts: Part[] = [];
  private known = new WeakMap<THREE.Mesh, Part | null>();
  private sweep: Generator<void, void> | null = null;
  private readonly ray = new THREE.Raycaster();
  private readonly span = new THREE.Box3();
  private readonly hits: THREE.Intersection[] = [];
  private readonly at = new THREE.Vector3();

  /** `onNew` hears of everything that was not there before. */
  constructor(private readonly roots: () => SolidRoots, private readonly onNew: (box: THREE.Box3) => void = () => {}) {}

  /** Looks through the scene a little at a time; call it once a frame. `all` looks through the whole of it now. */
  update(all = false): void {
    if (all) this.sweep = null;
    this.sweep ??= this.look();
    do if (this.sweep.next().done) this.sweep = null;
    while (all && this.sweep);
  }

  private *look(): Generator<void, void> {
    const { shown, always } = this.roots();
    const found: Part[] = [];
    const fresh: THREE.Box3[] = [];
    const stack: Array<[THREE.Object3D, boolean]> = [...shown.map((o) => [o, false] as [THREE.Object3D, boolean]), ...always.map((o) => [o, true] as [THREE.Object3D, boolean])];
    for (let n = 1; stack.length; n++) {
      if (n % PER_CALL === 0) yield;
      const [o, hiddenToo] = stack.pop()!;
      if ((!o.visible && !hiddenToo) || o.userData[SEE_THROUGH]) continue;
      for (const c of o.children) stack.push([c, hiddenToo]);
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) continue;
      let part = this.known.get(mesh);
      if (part === undefined) {
        part = this.partOf(mesh);
        this.known.set(mesh, part);
        if (part) fresh.push(part.box);
      }
      if (part) found.push(part);
    }
    this.parts = found;
    fresh.forEach(this.onNew);
  }

  private partOf(o: THREE.Mesh): Part | null {
    const g = o.geometry;
    if ((o as THREE.InstancedMesh).isInstancedMesh || (g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry || !g.attributes.position) return null;
    if (!g.boundingBox) g.computeBoundingBox();
    o.updateWorldMatrix(true, false);
    const box = g.boundingBox!.clone().applyMatrix4(o.matrixWorld);
    if (!(box.max.y > LOW_M)) return null;
    const mesh = new THREE.Mesh(g, BOTH_SIDES);
    mesh.matrixWorld.copy(o.matrixWorld);
    return { mesh, box };
  }

  /** How far one can see from `a` towards `b`; Infinity if all the way. */
  sight(a: THREE.Vector3, b: THREE.Vector3): number {
    const { ray, span, hits } = this;
    ray.ray.origin.copy(a);
    ray.far = ray.ray.direction.subVectors(b, a).length();
    ray.ray.direction.normalize();
    span.makeEmpty().expandByPoint(a).expandByPoint(b);
    let best = Infinity;
    for (const { mesh, box } of this.parts) {
      if (!box.intersectsBox(span) || (!box.containsPoint(a) && !ray.ray.intersectBox(box, this.at))) continue;
      hits.length = 0;
      mesh.raycast(ray, hits);
      for (const h of hits) best = Math.min(best, h.distance);
    }
    return best;
  }
}
