// SPDX-License-Identifier: GPL-3.0-or-later
//
// The way back to before the stop, for another try at it. The rails look the same everywhere, so a jump would
// pass for driving on: the train is seen to run backwards instead. Where less motion is asked for, the jump
// stays and is made behind a blur. No screen and no 3D here, so that it can be tested.

/** The run back, and the moment at its end before the player drives again. */
const RUN_SEC = 2.2;
const REST_SEC = 0.4;
/** The blur comes, stays long enough to be read, and goes. */
const BLUR_IN = 0.35;
const BLUR_STAY = 1;
const BLUR_OUT = 0.4;
/** A slow frame makes the run back longer, not rougher. */
const MAX_STEP = 1 / 20;

export class Rewind {
  private t = 0;

  constructor(private readonly from: number, private readonly to: number, readonly still: boolean) {}

  step(dt: number): void {
    this.t += Math.min(MAX_STEP, Math.max(0, dt));
  }

  /** Where the train is. */
  get s(): number {
    if (this.still) return this.t < BLUR_IN ? this.from : this.to;
    // Gentle at both ends and no faster than it has to be in between
    const k = Math.min(1, this.t / RUN_SEC);
    return this.from + (this.to - this.from) * (0.5 - Math.cos(Math.PI * k) / 2);
  }

  /** 0 while it stands, 1 at its fastest. */
  get pace(): number {
    return this.still ? 0 : Math.sin(Math.PI * Math.min(1, this.t / RUN_SEC));
  }

  /** How much of the blur, or of the shade behind the figures, is there: 0 to 1. */
  get cover(): number {
    const [into, out] = this.still ? [BLUR_IN, BLUR_OUT] : [0.2, 0.3];
    return Math.max(0, Math.min(1, this.t / into, (this.length - this.t) / out));
  }

  get done(): boolean {
    return this.t >= this.length;
  }

  private get length(): number {
    return this.still ? BLUR_IN + BLUR_STAY + BLUR_OUT : RUN_SEC + REST_SEC;
  }
}

/** The yellow line once the player drives again. `n` is 2 on the second try. */
export const tryWords = (n: number): string => `${{ 2: 'Second', 3: 'Third' }[n] ?? 'Another'} try. Start braking at 150 m.`;
