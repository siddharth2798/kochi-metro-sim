// SPDX-License-Identifier: GPL-3.0-or-later
//
// Motion blur for the way back. The pillars and lamps of a station pass so fast there that each frame catches
// them somewhere else, which the eye sees as flicker. Every frame is laid thinly over those before it instead.

/** How long a frame can be seen at full speed. */
const LINGER_SEC = 0.09;

export class Trail {
  private readonly el = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;

  /** Lies straight over the picture of the game, below everything that is written on it. */
  constructor(private readonly picture: HTMLCanvasElement) {
    this.el.className = 'fd-trail';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.width = picture.clientWidth;
    this.el.height = picture.clientHeight;
    this.g = this.el.getContext('2d', { alpha: false })!;
    this.g.drawImage(picture, 0, 0, this.el.width, this.el.height);
    this.el.style.opacity = '0';
    picture.after(this.el);
  }

  /** Call once the frame has been drawn. `pace` is 0 while standing and 1 at full speed. */
  add(dt: number, pace: number): void {
    this.g.globalAlpha = 1 - Math.exp(-dt / (LINGER_SEC * Math.max(0.02, pace)));
    this.g.drawImage(this.picture, 0, 0, this.el.width, this.el.height);
    this.el.style.opacity = String(Math.min(1, pace * 4));
  }

  remove(): void {
    this.el.remove();
  }
}
