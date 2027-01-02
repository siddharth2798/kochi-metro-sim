// SPDX-License-Identifier: GPL-3.0-or-later
//
// The first morning, in three pictures. It is there at once, while the game behind it is still being fetched.
import { KeyTrap } from '../ui/challengeKit';
import { esc } from '../ui/kit';

const PAGES: ReadonlyArray<{ picture: string; at: string; lines: [string, string] }> = [
  { picture: '/onboarding/campus.webp', at: '50% 50%', lines: ['Cochin University station, Monday morning.', 'Your first day as a train operator.'] },
  { picture: '/onboarding/latha-platform.webp', at: '30% 30%', lines: ['Latha has driven this line for years.', 'Today Latha sits beside you, and you drive.'] },
  { picture: '/onboarding/latha-cab.webp', at: '14% 40%', lines: ['Edappally is two stations away, 2.6 km.', '“I will show you everything once. Then it is your train.”'] },
];

export class FirstStory {
  private readonly root = document.createElement('div');
  private page = 0;
  private readonly keys = new KeyTrap((e) => this.onKey(e));
  /** The first picture is there, or will not come. */
  readonly ready: Promise<void>;

  /**
   * `driven` is for who knows the game from another device: neither the story nor the first drive.
   * `before` may put a question over the first picture. The story then begins once it is answered.
   */
  constructor(container: HTMLElement, private readonly done: () => void, private readonly driven: () => void, before?: (story: HTMLElement) => Promise<void>) {
    this.root.id = 'first-story';
    this.root.innerHTML = /* html */ `
      ${PAGES.map((p, i) => `<img src="${p.picture}" alt="" style="object-position:${p.at}" ${i ? '' : 'class="on"'}>`).join('')}
      <div class="fs-top"><div class="fs-bars" role="img"></div><div class="fs-skip"><button type="button" data-do="driven" class="kc-btn dark">I have played before</button><button type="button" data-do="skip" class="kc-btn dark">Skip story</button></div></div>
      <div class="fs-foot"><div class="fs-lines" aria-live="polite"></div>
        <div class="fs-nav"><button type="button" data-do="back" class="kc-btn dark big">Back</button><button type="button" data-do="next" class="kc-btn bright big"></button></div></div>`;
    this.root.addEventListener('click', (e) => {
      const what = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do;
      if (what === 'skip') this.finish();
      else if (what === 'driven') this.finish(this.driven);
      else if (what) this.go(this.page + (what === 'back' ? -1 : 1));
    });
    const first = this.root.querySelector('img')!;
    this.ready = first.complete ? Promise.resolve() : new Promise((r) => ['load', 'error'].forEach((ev) => first.addEventListener(ev, () => r(), { once: true })));
    container.appendChild(this.root);
    if (before) {
      this.root.classList.add('asking');
      // Without an answer to wait for, as when the question could not be fetched, the story goes on
      void before(this.root).catch(() => undefined).then(() => this.begin());
    } else {
      this.begin();
    }
  }

  private begin(): void {
    this.root.classList.remove('asking');
    this.keys.set(true);
    this.go(0);
  }

  private go(i: number): void {
    if (i < 0) return;
    if (i >= PAGES.length) return this.finish();
    this.page = i;
    this.root.querySelectorAll('img').forEach((img, k) => img.classList.toggle('on', k === i));
    const bars = this.root.querySelector('.fs-bars')!;
    bars.setAttribute('aria-label', `Part ${i + 1} of ${PAGES.length}`);
    bars.innerHTML = PAGES.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('');
    this.root.querySelector('.fs-lines')!.innerHTML = PAGES[i].lines.map((l) => `<p>${esc(l)}</p>`).join('');
    this.root.querySelector<HTMLElement>('[data-do="back"]')!.style.visibility = i ? '' : 'hidden';
    const next = this.root.querySelector<HTMLElement>('[data-do="next"]')!;
    next.textContent = i === PAGES.length - 1 ? 'Take the seat' : 'Next';
    next.focus({ preventScroll: true });
  }

  private finish(next = this.done): void {
    if (!this.root.isConnected || this.root.classList.contains('over')) return;
    this.keys.set(false);
    // The loader comes up over it, or it fades to the first screen, and then it is no longer needed
    if (next === this.driven) this.root.classList.add('over');
    window.setTimeout(() => this.root.remove(), 400);
    next();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Tab' || e.metaKey || e.ctrlKey) return;
    const onButton = document.activeElement instanceof HTMLButtonElement && this.root.contains(document.activeElement);
    if ((e.key === 'Enter' || e.key === ' ') && onButton && !e.repeat) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Escape') this.finish();
    else if (e.key === 'ArrowLeft') this.go(this.page - 1);
    else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter') this.go(this.page + 1);
  }
}
