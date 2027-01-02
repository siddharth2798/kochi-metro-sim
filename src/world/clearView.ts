// SPDX-License-Identifier: GPL-3.0-or-later
//
// Keeps the outside views where the train can be seen from. Each has a place that it likes best, and gives it
// up only where something stands there or in between: first it comes closer to the track, where by nature no
// house can be, and at a station it comes down under the roof.
import * as THREE from 'three';
import type { TrackSpline } from '../sim/spline';
import { smooth01 } from '../sim/yardRoute';
import { Solids, type SolidRoots } from './solids';

/** A place beside the track: metres to the right of the train's own rails, and above them. */
export interface Spot {
  lateral: number;
  height: number;
}

/** Behind the train under a roof: clear of the boards over its platform, of a train on the other track and of the beams of the Pink Line. */
export const UNDER_ROOF: Spot = { lateral: 1.2, height: 4.3 };
/** Beside a passing train under a roof, where all else is platform and wall: over the other track. */
export const OTHER_TRACK: Spot = { lateral: 5, height: 4.6 };
/** A camera keeps this far from a wall. */
const ROOM_M = 3;
/** The place is judged once for each of these. */
const STEP_M = 10;
/** The chase view looks this far along the track for what is coming, and behind it for what the way back may bring. */
const AHEAD_M = 160;
/** It is where it has to be this long before, and takes this long to get there. */
const HOLD_M = 14;
const MOVE_M = 46;
/** What the chase view should see: the train's front, its middle and its rear, at the height of the windows. */
const WINDOWS_M = 3.6;
const ON_TRAIN = [0, 30, -25];
/** Its middle, and the front or the rear as well. */
const ENOUGH = 3;
/** The same for the trackside view, whose train comes, passes and goes. Places of its middle, seen from the camera. */
const PASSING = [-95, -61, -27, 7, 41, 75, 109];
const PASSING_UP_M = 2;
/** Rays per frame. One takes well under a millisecond, and a whole trip needs about ten a second. */
const RAYS_A_FRAME = 3;

/** Where the trackside camera may stand, the best first. 1 is the side it would take by itself. */
const TRACKSIDE: ReadonlyArray<readonly [number, number]> = [[1, 24], [-1, 24], [1, 17], [-1, 17], [1, 11], [-1, 11]];
const TRACKSIDE_UP_M = 6.5;

interface ChasePlace {
  /** 0 at its own place beside the track to 1 over the track. */
  over: number;
  /** 1 down under the roof. */
  low: number;
}

interface Judged {
  place: ChasePlace;
  stale: boolean;
}

export class ClearView {
  private readonly solids: Solids;
  private spline: TrackSpline | null = null;
  private setup = '';
  private chase = new Map<number, Judged>();
  private trackside = new Map<number, Spot>();
  private job: { key: string; work: Generator<void, void> } | null = null;

  constructor(roots: () => SolidRoots) {
    this.solids = new Solids(roots, (box) => this.changed(box));
  }

  /** Call once a frame with the track that the train runs on. */
  follow(spline: TrackSpline): this {
    if (spline !== this.spline) {
      this.spline = spline;
      this.forget();
    }
    this.solids.update();
    return this;
  }

  private forget(): void {
    this.chase.clear();
    this.trackside.clear();
    this.job = null;
  }

  /** Something new stands there: what was judged near it has to be judged again. */
  private changed(box: THREE.Box3): void {
    const near = box.clone().expandByScalar(60);
    near.min.y = -Infinity;
    near.max.y = Infinity;
    for (const [i, j] of this.chase) if (near.containsPoint(this.point(i * STEP_M, 0, 0))) j.stale = true;
    for (const i of this.trackside.keys()) if (near.containsPoint(this.point(i * STEP_M, 0, 0))) this.trackside.delete(i);
  }

  private point(s: number, lateral: number, height: number): THREE.Vector3 {
    const p = this.spline!.sampleAt(s);
    return new THREE.Vector3(p.x + p.rx * lateral, p.y + height, p.z + p.rz * lateral);
  }

  /** In a straight line behind the train, as the chase view stands. */
  private behind(s: number, backM: number, lateral: number, height: number): THREE.Vector3 {
    const p = this.spline!.sampleAt(s);
    return new THREE.Vector3(p.x - p.tx * backM + p.rx * lateral, p.y + height, p.z - p.tz * backM + p.rz * lateral);
  }

  /** Under a roof it has to bend with the track: a straight line would end among the benches. */
  private underRoof(s: number, backM: number): THREE.Vector3 {
    return this.point(Math.max(0, s - backM), UNDER_ROOF.lateral, UNDER_ROOF.height);
  }

  /**
   * Where the chase view stands that would like to be at `want`, `backM` behind the place `s` on the train.
   * The first time, and after a jump along the line, all of its surroundings are judged at once.
   */
  chasePlace(s: number, want: Spot, backM: number): { at: THREE.Vector3; height: number } {
    const setup = `${want.lateral}/${want.height}/${backM}`;
    if (setup !== this.setup) {
      this.setup = setup;
      this.chase.clear();
      this.job = null;
    }
    const mid = Math.round(s / STEP_M);
    const reach = Math.ceil((HOLD_M + MOVE_M) / STEP_M);
    const around = Array.from({ length: 2 * reach + 1 }, (_, k) => mid - reach + k);
    const jumped = !around.some((i) => this.chase.has(i));
    if (jumped) this.solids.update(true);
    // What is right beside it cannot wait either
    for (const i of around) {
      if (jumped || (Math.abs(i - mid) < 2 && !this.chase.has(i))) this.finish(`c${i}`, () => this.judgeChase(i, want, backM), this.needs(i));
    }
    this.spend(() => {
      for (let k = 0; k * STEP_M <= AHEAD_M; k++) {
        for (const i of [mid + k, mid - k]) if (this.needs(i)) return [`c${i}`, () => this.judgeChase(i, want, backM)];
      }
      return null;
    });
    for (const i of this.chase.keys()) if (Math.abs(i - mid) * STEP_M > 2 * AHEAD_M) this.chase.delete(i);

    let over = 0;
    let low = 0;
    for (const i of around) {
      const j = this.chase.get(i);
      if (!j) continue;
      const k = 1 - smooth01((Math.abs(i * STEP_M - s) - HOLD_M) / MOVE_M);
      over = Math.max(over, j.place.over * k);
      low = Math.max(low, j.place.low * k);
    }
    return {
      at: this.behind(s, backM, want.lateral * (1 - over), want.height).lerp(this.underRoof(s, backM), low),
      height: want.height + (UNDER_ROOF.height - want.height) * low,
    };
  }

  private needs(i: number): boolean {
    if (i < 0 || i * STEP_M > this.spline!.totalLengthM) return false;
    const j = this.chase.get(i);
    return !j || j.stale;
  }

  private *judgeChase(i: number, want: Spot, backM: number): Generator<void, void> {
    const s = i * STEP_M;
    const towing = backM > 60;
    // How far out from the track there is room for it
    const side = Math.sign(want.lateral) || 1;
    const wall = this.solids.sight(this.behind(s, backM, 0, want.height), this.behind(s, backM, want.lateral + side * ROOM_M, want.height));
    yield;
    const room = Math.min(Math.abs(want.lateral), Math.max(0, wall - ROOM_M));
    const far = 1 - room / Math.abs(want.lateral);
    const inside = this.underRoof(s, backM);
    // Once under a roof it can only leave at the end of it
    const roofed = this.solids.sight(inside, inside.clone().setY(inside.y + want.height - UNDER_ROOF.height)) < Infinity;
    yield;
    let best: ChasePlace = { over: far, low: 0 };
    let most = 0;
    const places: ChasePlace[] = [{ over: far, low: 0 }, { over: 1, low: 0 }, { over: far, low: 1 }];
    for (const place of roofed ? places.slice(2) : places) {
      const seen = yield* this.seen(s, place.low ? inside : this.behind(s, backM, want.lateral * (1 - place.over), want.height), towing);
      if (seen > most) [best, most] = [place, seen];
      if (most >= ENOUGH) break;
    }
    this.chase.set(i, { place: best, stale: false });
  }

  /** How much of the train is seen: its middle counts for two. */
  private *seen(s: number, from: THREE.Vector3, towing: boolean): Generator<void, number> {
    let seen = 0;
    for (const [n, d] of ON_TRAIN.entries()) {
      // A train that is towed is followed from its front
      if (this.solids.sight(from, this.point(s + d - (towing ? 30 : 0), 0, WINDOWS_M)) === Infinity) seen += n ? 1 : 2;
      yield;
    }
    return seen;
  }

  /** Where the trackside view stands at `s`, if it would by itself take the side `side`. */
  tracksidePlace(s: number, side: number): THREE.Vector3 {
    const i = Math.round(s / STEP_M);
    if (!this.trackside.has(i)) {
      this.solids.update(true);
      this.finish(`t${i}`, () => this.judgeTrackside(i, side), true);
    }
    const { lateral, height } = this.trackside.get(i)!;
    return this.point(i * STEP_M, lateral, height);
  }

  /** Looks for its next place while there is time. */
  prepareTrackside(s: number, side: number): void {
    const i = Math.round(s / STEP_M);
    this.spend(() => (this.trackside.has(i) ? null : [`t${i}`, () => this.judgeTrackside(i, side)]));
    for (const k of this.trackside.keys()) if (Math.abs(k - i) * STEP_M > 1000) this.trackside.delete(k);
  }

  private *judgeTrackside(i: number, side: number): Generator<void, void> {
    const s = i * STEP_M;
    let best: Spot = OTHER_TRACK;
    let fewest = Infinity;
    const spots = [...TRACKSIDE.map(([way, far]) => ({ lateral: side * way * far, height: TRACKSIDE_UP_M })), OTHER_TRACK];
    for (const spot of spots) {
      const out = spot === OTHER_TRACK ? spot.lateral * 1.1 : spot.lateral + Math.sign(spot.lateral) * ROOM_M;
      const free = this.solids.sight(this.point(s, 0, spot.height), this.point(s, out, spot.height)) === Infinity;
      yield;
      if (!free) continue;
      const from = this.point(s, spot.lateral, spot.height);
      let hidden = 0;
      for (const d of PASSING) {
        if (this.solids.sight(from, this.point(s + d, 0, PASSING_UP_M)) < Infinity) hidden++;
        yield;
        if (hidden >= fewest) break;
      }
      if (hidden < fewest) [best, fewest] = [spot, hidden];
      // A pole or a sign for a moment does no harm
      if (fewest <= 1) break;
    }
    this.trackside.set(i, best);
  }

  private finish(key: string, make: () => Generator<void, void>, needed: boolean): void {
    if (!needed) return;
    const work = this.job?.key === key ? this.job.work : make();
    while (!work.next().done);
    if (this.job?.key === key) this.job = null;
  }

  private spend(next: () => [string, () => Generator<void, void>] | null): void {
    for (let n = 0; n < RAYS_A_FRAME; n++) {
      if (!this.job) {
        const todo = next();
        if (!todo) return;
        this.job = { key: todo[0], work: todo[1]() };
      }
      if (this.job.work.next().done) this.job = null;
    }
  }
}
