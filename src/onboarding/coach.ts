// SPDX-License-Identifier: GPL-3.0-or-later
//
// The first drive, step by step: when each lesson begins and what Latha says in it. No screen and no 3D
// here, so that all of it can be tested.
import type { SlowZone } from '../sim/spline';
import type { TripPick } from '../sim/tripPick';

export const FIRST_DRIVE: TripPick = { from: 'CCUV', to: 'EDAP' };
/** There is no low limit on this part of the real line, so the lesson brings its own, this far before the first stop. */
export const LESSON_KMH = 45;
/** A careful drive through the zone, reading the cards on the way, takes this much longer than the timetable has. */
export const LESSON_SEC = 35;
const ZONE_BEFORE_STOP = { from: 590, to: 300 };
/** The lesson starts this far before the limit. */
const SEE_LIMIT_M = 300;
/** A failed stop is tried again from here, at this speed. */
export const RETRY_M = 300;
export const RETRY_MS = 10;
/** Further past the board than this and the stop is tried again. */
const TOO_FAR_M = 12;
/** Close enough to the board to open the doors. */
const NEAR_M = 12;

export const lessonZone = (firstStopS: number): SlowZone => ({ from: firstStopS - ZONE_BEFORE_STOP.from, to: firstStopS - ZONE_BEFORE_STOP.to, kmh: LESSON_KMH });

/** The drive as the coach sees it. */
export interface DriveView {
  speedKmh: number;
  limitKmh: number;
  /** The next lower limit ahead. */
  next: { distM: number; limitKmh: number } | null;
  /** To the stop board; negative beyond it. */
  distM: number;
  /** 1 on the way to the first stop, 2 on the way to the last. */
  leg: 1 | 2;
  station: string;
  doorsOpen: boolean;
  /** The doors have been opened at the station the train stands at. */
  called: boolean;
  green: boolean;
  /** The train is braking itself. */
  protecting: boolean;
  /** The autopilot is driving. */
  auto?: boolean;
}

/**
 * tour: round the screen · wait: doors shut, red signal · away, slow, hold, stop: the four lessons · doors: stopped well ·
 * more: the other buttons, at the first stop · shut: ready to leave it · solo, solostop, solodoors: the second leg ·
 * retry: went too far · back: on the way back for another try · done
 */
export type Phase = 'tour' | 'wait' | 'away' | 'slow' | 'hold' | 'stop' | 'doors' | 'more' | 'shut' | 'solo' | 'solostop' | 'solodoors' | 'retry' | 'back' | 'done';

export const TOUR_STEPS = 6;
export const MORE_STEPS = 6;

export class Coach {
  phase: Phase = 'tour';
  /** Which card of the tour or of the other buttons is up. */
  step = 0;
  overM = 0;

  /** The train stands still while there is something to read. */
  get holding(): boolean {
    return this.phase === 'tour' || this.phase === 'more' || this.phase === 'retry' || this.phase === 'back';
  }

  /** Goes on to the next card. False at the end of the cards. */
  turn(by: 1 | -1): boolean {
    const n = this.phase === 'tour' ? TOUR_STEPS : MORE_STEPS;
    const to = this.step + by;
    if (to >= n) return false;
    this.step = Math.max(0, to);
    return true;
  }

  /** The last card of the tour asks for the doors; after it the drive begins. */
  begin(): void {
    this.phase = 'wait';
  }

  /** The other buttons have been shown. */
  goOn(): void {
    this.phase = 'shut';
  }

  goBack(): void {
    this.phase = 'back';
  }

  /** The train is there again, before the stop. */
  retried(leg: 1 | 2): void {
    this.phase = leg === 1 ? 'stop' : 'solostop';
  }

  update(v: DriveView): void {
    if (this.holding || this.phase === 'done') return;
    if (v.called) {
      if (v.leg === 2) this.phase = 'done';
      else if (this.phase !== 'shut') {
        this.phase = 'more';
        this.step = 0;
      }
      return;
    }
    // They are opening, which takes a moment before the stop counts
    if (v.doorsOpen && (this.phase === 'doors' || this.phase === 'solodoors')) return;
    if (v.distM < -TOO_FAR_M) {
      this.overM = -v.distM;
      this.phase = 'retry';
      return;
    }
    const standing = v.speedKmh < 0.7;
    const there = standing && Math.abs(v.distM) <= NEAR_M;
    if (v.leg === 2) {
      if (v.doorsOpen || !v.green) this.phase = 'shut';
      else this.phase = there ? 'solodoors' : v.distM < 450 ? 'solostop' : 'solo';
      return;
    }
    if (v.doorsOpen || !v.green) this.phase = 'wait';
    else if (there) this.phase = 'doors';
    else if (v.distM < ZONE_BEFORE_STOP.to) this.phase = 'stop';
    else if (v.limitKmh <= LESSON_KMH) this.phase = 'hold';
    else if (v.next && v.next.limitKmh <= LESSON_KMH && v.next.distM < SEE_LIMIT_M) this.phase = 'slow';
    else this.phase = 'away';
  }
}

export interface Lesson {
  /** Small words beside the name. */
  note: string;
  title: string;
  text: string;
  keys: Array<[string, string]>;
  /** Lessons done, of four; null on the second leg. */
  n: number | null;
  /** The speed against a limit: `to` is one still ahead. */
  speed?: { now: number; to?: number; inM?: number; ok?: boolean };
  spot?: 'lever' | 'next' | 'limit' | 'board' | 'doors' | 'signal';
}

const near = (m: number): number => Math.max(0, Math.round(m / 10) * 10);

export function stopWords(distM: number): string {
  const off = Math.abs(distM);
  return off <= 1 ? 'A perfect stop' : off <= 4 ? 'A good stop' : 'Close enough';
}

const stopCard = (v: DriveView, note: string, n: number | null): Lesson => {
  const base = { note, n, spot: 'board' as const };
  if (v.speedKmh < 0.7) {
    return { ...base, title: 'A little further', text: `The board is ${Math.round(v.distM)} m ahead. Give a touch of power, then coast and brake.`, keys: [['W', 'Power'], ['X', 'Coast'], ['S', 'Brake']] };
  }
  if (v.distM > 170 && v.speedKmh < 55) {
    return { ...base, title: 'Now stop at the board', text: `Keep rolling. Start braking when it is about 150 m away.`, keys: [['X', 'Coast'], ['S', 'Brake']] };
  }
  if (v.distM > 45) {
    return { ...base, title: 'Brake now', text: 'Two presses are enough. Ease off a little if the train slows too early.', keys: [['S', 'Brake'], ['W', 'Ease off']] };
  }
  return { ...base, title: 'Nearly there', text: 'Watch the bar at the top. Bring the dot to the middle.', keys: [['S', 'Brake'], ['W', 'Ease off']] };
};

/** What Latha says while the train runs; null when there is nothing to say. */
export function lessonFor(phase: Phase, v: DriveView): Lesson | null {
  switch (phase) {
    case 'wait':
      return v.doorsOpen
        ? { note: 'Lesson 1 of 4', n: 1, title: 'Shut the doors', text: 'We cannot move while they are open.', keys: [['E', 'Shut the doors']], spot: 'doors' }
        : { note: 'Lesson 1 of 4', n: 1, title: 'Wait for green', text: 'The doors are closing. The signal turns green in a moment.', keys: [], spot: 'signal' };
    case 'away':
      return v.speedKmh < 55
        ? { note: 'Lesson 1 of 4', n: 1, title: 'Green. Off we go.', text: 'Press W two or three times and let the speed build to 60.', keys: [['W', 'More power']], spot: 'lever', speed: { now: v.speedKmh } }
        : { note: 'Lesson 1 of 4', n: 1, title: 'That is fast enough', text: 'Press X and let the train roll. It keeps its speed for a long way.', keys: [['X', 'Coast']], spot: 'lever', speed: { now: v.speedKmh } };
    case 'slow': {
      const ok = v.speedKmh <= LESSON_KMH;
      return {
        note: 'Lesson 2 of 4', n: 2, title: `A ${LESSON_KMH} limit is coming`, spot: 'next',
        text: ok ? 'You are slow enough. Coast until we are in it.' : 'Start braking before you reach it, not when you are in it.',
        speed: { now: v.speedKmh, to: LESSON_KMH, inM: near(v.next?.distM ?? 0) },
        keys: ok ? [['X', 'Coast']] : [['S', 'Brake']],
      };
    }
    case 'hold': {
      const ok = v.speedKmh <= LESSON_KMH + 0.5;
      return {
        note: 'Lesson 3 of 4', n: 3, title: ok ? 'Just right. Hold it.' : 'Still a little fast', spot: 'limit',
        text: ok ? `Stay under ${LESSON_KMH} until the sign changes. Coast, and add a little power if you need it.` : v.protecting ? 'The train is braking itself. Bring the speed down first next time.' : `Brake until you are under ${LESSON_KMH}, then coast.`,
        speed: { now: v.speedKmh, ok }, keys: ok ? [['X', 'Coast']] : [['S', 'Brake']],
      };
    }
    case 'stop':
      return stopCard(v, 'Lesson 4 of 4', 4);
    case 'doors':
    case 'solodoors':
      return { note: v.station, n: null, title: stopWords(v.distM), text: `You are ${Math.abs(v.distM).toFixed(1)} m from the board. Open the doors and let people on.`, keys: [['E', 'Open the doors']], spot: 'doors' };
    case 'shut':
      return v.doorsOpen
        ? { note: v.station, n: null, title: 'Next stop, Edappally', text: 'Shut the doors when everyone is on board. They also shut by themselves.', keys: [['E', 'Shut the doors']], spot: 'doors' }
        : { note: v.station, n: null, title: 'Wait for green', text: 'Then it is your train.', keys: [] };
    case 'solo':
      if (v.auto) return { note: v.station, n: null, title: 'The autopilot is driving', text: 'Look round as much as you like. Press A when you want the lever back.', keys: [['A', 'Drive yourself']] };
      if (v.protecting) return { note: v.station, n: null, title: 'Too fast', text: 'The train is braking itself. Stay under the number on the sign.', keys: [['S', 'Brake']], spot: 'limit' };
      return { note: v.station, n: null, title: 'It is your train now', text: 'Keep under the limit, just as before. I will speak up before the station.', keys: [['W', 'Power'], ['X', 'Coast'], ['S', 'Brake']] };
    case 'solostop':
      if (v.auto) return { note: v.station, n: null, title: `${v.station} is close`, text: 'The autopilot will stop by itself, but only your own stops earn points.', keys: [['A', 'Drive yourself']] };
      if (v.speedKmh > 55) return { note: v.station, n: null, title: `${v.station} is close`, text: 'Brake now, and be under 45 with 150 m to go.', keys: [['S', 'Brake']], spot: 'next', speed: { now: v.speedKmh } };
      return stopCard(v, v.station, null);
    default:
      return null;
  }
}

export interface TourCard {
  title: string;
  text: string;
  keys: Array<[string, string]>;
  /** Parts of the screen it points at. */
  spot: 'next' | 'dial' | 'limit' | 'lever' | 'signal' | 'doors' | 'score' | 'map' | 'view' | 'auto' | 'speed' | 'rest';
  big?: [string, string, string];
}

export const TOUR: readonly TourCard[] = [
  { spot: 'next', title: 'Where you are going', text: 'The next station, and how far it is. The yellow words tell you what to do now.', keys: [] },
  { spot: 'dial', title: 'Your speed', text: 'The dial shows how fast the train is going. It is at 0 while people get on.', keys: [] },
  { spot: 'limit', title: 'The speed limit', text: 'Never go above this number. If you do, the train warns you, then brakes by itself.', keys: [] },
  { spot: 'lever', title: 'Power and brake', text: 'One lever does both. Each press moves it one step.', keys: [['W', 'Power'], ['S', 'Brake'], ['X', 'Coast']] },
  { spot: 'signal', title: 'The signal', text: 'Red means wait. It turns green once the doors are shut and the line is clear.', keys: [] },
  { spot: 'doors', title: 'The doors', text: 'Everyone is on board. Shut the doors and we can go.', keys: [['E', 'Open or shut the doors']] },
];

export const MORE: readonly TourCard[] = [
  { spot: 'score', title: 'Time and points', text: 'Your clock, your points so far, and whether you are on time.', keys: [] },
  {
    spot: 'map', title: 'Small map and keys', text: 'The map follows the train. The keys stay here if you forget one.',
    big: ['G', 'Open the big map', 'Drag it, zoom in and look around'], keys: [['Space', 'Emergency brake'], ['H', 'Horn'], ['R', 'Reverse, if you stop too far']],
  },
  { spot: 'view', title: 'Change the view', text: 'See the train from the cab, from behind or from beside the track.', keys: [['C', 'Next view']] },
  { spot: 'auto', title: 'Autopilot', text: 'The train can drive itself. Handy for sightseeing, but it earns no points.', keys: [['A', 'On or off']] },
  { spot: 'speed', title: 'Faster between stops', text: 'Run the game at 2 or 3 times the speed on a long stretch. It slows down by itself before a station.', keys: [] },
  { spot: 'rest', title: 'Sound, full screen, settings', text: 'Everything else is here. Settings also pauses the train.', keys: [['M', 'Sound'], ['Esc', 'Pause']] },
];
