// SPDX-License-Identifier: GPL-3.0-or-later
//
// Latha beside the player on the first drive: the cards of the tour and the lessons, drawn over the running game.
import { KeyTrap } from '../ui/challengeKit';
import { LATHA, TICK, button, esc, icon, keyRow, keycap } from '../ui/kit';
import { Coach, MORE, RETRY_M, TOUR, lessonFor, type DriveView, type Phase, type TourCard } from './coach';
import { placeCard, type Box } from './placeCard';
import { tryWords } from './rewind';

export type Spot = TourCard['spot'] | 'board';

export interface FirstDriveHost {
  /** Where a part of the screen is, or null while it is out of sight. */
  boxOf: (spot: Spot) => Box | null;
  shutDoors: () => void;
  /** Takes the train back to RETRY_M before the stop, and calls `backAgain` once it is there. */
  retry: (leg: 1 | 2) => void;
  /** Ends the first drive and goes to the first screen. */
  skip: () => void;
  click: () => void;
}

/** How long the yellow line stays after a way back. */
const NOTE_MS = 5000;

export class FirstDrive {
  /** A first drive is on. */
  on = false;
  private coach = new Coach();
  private readonly root = document.createElement('div');
  private readonly ring: HTMLElement;
  private readonly card: HTMLElement;
  private readonly back: HTMLElement;
  private readonly note: HTMLElement;
  private noteUntil = 0;
  /** Tries at the stop of each leg. */
  private tries = { 1: 1, 2: 1 };
  private leg: 1 | 2 = 1;
  private shown = '';
  private said = '';
  private sayUntil = 0;
  private readonly keys = new KeyTrap((e) => this.onKey(e));

  constructor(container: HTMLElement, private readonly host: FirstDriveHost) {
    this.root.id = 'first-drive';
    this.root.hidden = true;
    this.root.innerHTML = '<div class="fd-ring" aria-hidden="true"></div><div class="fd-card" role="dialog" aria-live="polite"></div>' +
      '<div class="fd-back" hidden><i aria-hidden="true"></i><b></b><span></span></div><div class="fd-note" role="status" hidden></div>';
    this.ring = this.root.querySelector('.fd-ring')!;
    this.card = this.root.querySelector('.fd-card')!;
    this.back = this.root.querySelector('.fd-back')!;
    this.note = this.root.querySelector('.fd-note')!;
    this.card.addEventListener('click', (e) => {
      const what = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do;
      if (what) this.press(what);
    });
    container.appendChild(this.root);
  }

  get phase(): Phase {
    return this.coach.phase;
  }

  /** The train waits while a card is being read. */
  get holding(): boolean {
    return this.on && this.coach.holding;
  }

  /** The autopilot is shown at the first stop, and is of no use before. */
  get beforeFirstStop(): boolean {
    return this.on && this.leg === 1 && this.coach.phase !== 'more' && this.coach.phase !== 'shut';
  }

  start(): void {
    this.on = true;
    this.coach = new Coach();
    this.leg = 1;
    this.shown = '';
    this.said = '';
    this.tries = { 1: 1, 2: 1 };
    this.clearBack();
  }

  stop(): void {
    this.on = false;
    this.clearBack();
    this.root.hidden = true;
    this.keys.set(false);
  }

  /** On the way back, every frame: how far it is to the board now, and how much of the shade is there. */
  showBack(distM: number, cover: number, still: boolean): void {
    this.back.hidden = false;
    this.back.classList.toggle('still', still);
    this.back.style.opacity = String(cover);
    const [figure, words] = still
      ? [`Back ${RETRY_M} m`, 'before the station']
      : [`${Math.abs(Math.round(distM))} m`, distM < 0 ? 'past the board' : 'before the station'];
    const [, b, span] = this.back.children;
    if (b.textContent !== figure) b.textContent = figure;
    if (span.textContent !== words) span.textContent = words;
  }

  /** The train is where the next try begins. */
  backAgain(leg: 1 | 2): void {
    this.coach.retried(leg);
    this.clearBack();
    this.note.textContent = tryWords(++this.tries[leg]);
    this.noteUntil = performance.now() + NOTE_MS;
    this.shown = '';
  }

  private clearBack(): void {
    this.back.hidden = this.note.hidden = true;
    this.noteUntil = 0;
  }

  /** A short word from Latha, on top of the card that is up. */
  say(text: string): void {
    this.said = text;
    this.sayUntil = performance.now() + 5000;
    this.shown = '';
  }

  /** `covered` while the settings or the map lie over the game. */
  update(v: DriveView, covered: boolean): void {
    if (!this.on) return;
    this.leg = v.leg;
    if (!covered) this.coach.update(v);
    const { phase } = this.coach;
    const hide = covered || phase === 'done';
    this.root.hidden = hide;
    this.keys.set(!hide && this.coach.holding);
    if (hide) return;
    if (this.said && performance.now() > this.sayUntil) this.said = '';
    this.card.hidden = phase === 'back';
    this.note.hidden = performance.now() > this.noteUntil;
    if (phase === 'back') {
      this.root.classList.remove('dim');
      this.ring.hidden = true;
      return;
    }
    if (phase === 'tour' || phase === 'more') this.showTour(phase === 'tour' ? TOUR : MORE, v);
    else if (phase === 'retry') this.showRetry(v);
    else this.showLesson(v);
  }

  private showTour(cards: readonly TourCard[], v: DriveView): void {
    const i = this.coach.step;
    const c = cards[i];
    const last = i === cards.length - 1;
    const go = !last ? 'Next' : cards === TOUR ? 'Shut the doors' : 'Drive to Edappally';
    const big = c.big ? `<div class="fd-big">${keycap(c.big[0])}<span><b>${esc(c.big[1])}</b><br>${esc(c.big[2])}</span></div>` : '';
    this.draw(
      `${cards === TOUR ? 'tour' : 'more'}${i}`,
      `${this.head(`${i + 1} of ${cards.length}`)}<h2>${esc(c.title)}</h2><p>${esc(c.text)}</p>${big}${keyRow(c.keys)}
       <div class="fd-nav">${i ? button('back', 'Back', 'quiet') : '<span></span>'}${button('next', go)}</div>`
    );
    this.place(this.host.boxOf(c.spot), true);
    void v;
  }

  private showRetry(v: DriveView): void {
    this.draw(
      'retry',
      `${this.head(esc(v.station))}<h2 class="large">We went past the board</h2>
       <p>${Math.round(this.coach.overM)} m too far. It happens to everyone the first time. Brake a little earlier and it will come.</p>
       ${button('retry', 'Try the stop again', 'main', true)}<p class="fd-small">You start again ${RETRY_M} m before the station.</p>`
    );
    this.place(null, true);
  }

  private showLesson(v: DriveView): void {
    const l = lessonFor(this.coach.phase, v);
    if (!l) {
      this.root.hidden = true;
      return;
    }
    const s = l.speed;
    const now = s ? Math.round(s.now) : 0;
    const speed = !s
      ? ''
      : s.to !== undefined
        ? `<div class="fd-speed"><b data-now>${now}</b>${icon('M4 12 H20 M14 6 L20 12 L14 18', 22)}<i class="fd-sign">${s.to}</i><span>in the next<br><span data-in>${s.inM}</span> m</span></div>`
        : `<div class="fd-speed">${s.ok === undefined ? '' : `<em class="${s.ok ? 'ok' : ''}">${s.ok ? icon(TICK, 22, 3) : '!'}</em>`}<b data-now>${now}</b><span>km/h${s.ok === undefined ? '' : s.ok ? ', under the limit' : ', over the limit'}</span></div>`;
    const steps = l.n === null ? '' : `<div class="fd-steps" aria-hidden="true">${[1, 2, 3, 4].map((k) => `<i class="${k <= l.n! ? 'on' : ''}"></i>`).join('')}</div>`;
    const said = this.said ? `<p class="fd-said">${esc(this.said)}</p>` : '';
    // The figures move all the time; the rest is only drawn again when it changes
    this.draw(
      `${l.title}|${l.text}|${l.note}|${s?.ok}|${this.said}`,
      `${this.head(l.note)}<h2>${esc(l.title)}</h2><p>${esc(l.text)}</p>${said}${speed}${keyRow(l.keys)}${steps}`
    );
    const el = this.card.querySelector('[data-now]');
    if (el && el.textContent !== String(now)) el.textContent = String(now);
    const far = this.card.querySelector('[data-in]');
    if (far) far.textContent = String(s?.inM ?? '');
    this.place(l.spot ? this.host.boxOf(l.spot) : null, false);
  }

  private head(right: string): string {
    return `<div class="fd-who"><img src="${LATHA}" alt="" width="46" height="46"><b>Latha</b><span>${right}</span></div>`;
  }

  private draw(key: string, html: string): void {
    if (key === this.shown) return;
    this.shown = key;
    this.card.innerHTML = `${html}<button type="button" data-do="skip" class="fd-skip">Skip the lesson</button>`;
    if (this.coach.holding) this.card.querySelector<HTMLElement>('.kc-btn.main')?.focus({ preventScroll: true });
  }

  /** With `dim` the rest of the screen goes dark and the card stands beside the part it explains. */
  private place(box: Box | null, dim: boolean): void {
    this.root.classList.toggle('dim', dim);
    this.ring.hidden = !box && !dim;
    const b = box ?? { x: innerWidth / 2, y: innerHeight / 2, w: 0, h: 0 };
    this.ring.classList.toggle('none', !box);
    Object.assign(this.ring.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    if (dim) {
      const p = placeCard(box, { w: this.card.offsetWidth, h: this.card.offsetHeight }, { w: innerWidth, h: innerHeight });
      this.card.dataset.side = p.side ?? '';
      this.card.style.setProperty('--arrow', `${p.arrow}px`);
      Object.assign(this.card.style, { left: `${p.x}px`, top: `${p.y}px` });
      return;
    }
    // While driving it stays in one place, under the small map
    this.card.dataset.side = '';
    const map = this.host.boxOf('map');
    const top = map && map.y < innerHeight / 3 ? map.y + map.h + 14 : 72;
    Object.assign(this.card.style, { left: '16px', top: `${Math.max(14, Math.min(top, innerHeight - this.card.offsetHeight - 30))}px` });
  }

  private press(what: string): void {
    this.host.click();
    const { coach } = this;
    if (what === 'skip') return this.host.skip();
    if (what === 'back') coach.turn(-1);
    else if (what === 'retry') {
      coach.goBack();
      this.host.retry(this.leg);
    } else if (what === 'next' && !coach.turn(1)) {
      if (coach.phase === 'tour') {
        coach.begin();
        this.host.shutDoors();
      } else if (coach.phase === 'more') coach.goOn();
    }
    this.shown = '';
  }

  private onKey(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab') return;
    e.preventDefault();
    if (e.repeat) return;
    if (this.coach.phase === 'back') return;
    const has = (what: string): boolean => !!this.card.querySelector(`[data-do="${what}"]`);
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#first-drive [data-do]')?.dataset.do;
    if (e.key === 'Enter' || e.key === ' ') this.press(focused ?? (has('retry') ? 'retry' : 'next'));
    else if (e.key === 'ArrowRight' && has('next')) this.press('next');
    else if (e.key === 'ArrowLeft' && has('back')) this.press('back');
    else if (e.code === 'KeyE' && this.coach.phase === 'tour' && this.coach.step === TOUR.length - 1) this.press('next');
  }
}
