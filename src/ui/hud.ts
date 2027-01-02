// SPDX-License-Identifier: GPL-3.0-or-later
import type { CameraMode, GameMode, Notch, RunSummary, StationData, StationScore, WeatherMode } from '../types';
import type { TrackSpline } from '../sim/spline';
import type { AnnouncementPayload } from '../audio/announcements';
import type { OsmCorridorData } from '../world/scenery';
import type { LiveWeatherInfo } from '../world/weatherApi';
import { isNight, isRain } from '../sim/weather';
import { nextSpeed, type GameSpeed } from '../sim/gameSpeed';
import { nudge } from './challengeKit';
import { KEY_LIST } from './keyList';

export interface HudCallbacks {
  /** Switches on a train that has stood in the yard. */
  onTurnKey: () => void;
  onSelectNotch: (n: Notch) => void;
  onToggleDirection: () => void;
  onToggleAto: () => void;
  /** On to the next speed of the game: 1x, 2x, 3x and back to 1x. */
  onChangeSpeed: () => void;
  onToggleDoors: () => void;
  onHorn: (down: boolean) => void;
  onEmergencyBrake: () => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onOpenMap: () => void;
  onOpenSettings: () => void;
  onRestart: () => void;
  onBackToLaunch: () => void;
  /** Crosses to the other track and starts the trip the other way. */
  onChangeTrack: () => void;
}

export interface HudUpdateData {
  /** The key has not been turned yet, and nothing answers. */
  switchedOff?: boolean;
  speedKmh: number;
  permittedKmh: number;
  staticLimitKmh: number;
  overspeedWarning: boolean;
  brakeSoon: boolean;
  interventionActive: boolean;
  direction: 1 | -1;
  nextRestriction: { distM: number; limitKmh: number } | null;
  notch: Notch;
  atoEnabled: boolean;
  doorsOpen: boolean;
  canOpenDoors: boolean;
  trainS: number;
  nextStation: StationData;
  stations: StationData[];
  distToStopM: number;
  /** The board is beyond what the driver can see, so its distance is not given. */
  boardHidden?: boolean;
  /** Nor may the map show where it is. */
  stopHidden?: boolean;
  routeProgress: number;
  stationIdx: number;
  totalStations: number;
  scoreTotal: number;
  scheduleDeltaSec: number;
  runElapsedSec: number;
  signalState: 'green' | 'red';
  /** The train waits at the platform for the line ahead, longer than it takes to set the signal. */
  heldByChance?: boolean;
  /** Metres to a red signal between stations. */
  redAheadM?: number | null;
  cameraMode: CameraMode;
  /** The cab's own displays are in view, so speed and lever need not be repeated. */
  facingDesk: boolean;
  muted: boolean;
  /** What the game runs at now, and what the player picked for the stretches between stops. */
  gameSpeed: GameSpeed;
  chosenSpeed: GameSpeed;
  /** Why the speed of the game is fixed at the moment; null while the player may change it. */
  speedLock: string | null;
  /** The line the train is running on. */
  line: string;
  gradePct: number;
  weather: WeatherMode;
  /** Place and day of a story, in place of the weather. */
  place?: { title: string; sub: string };
  mode: GameMode;
  dwellRemainingSec: number | null;
  /** What to do next, in place of the usual line at the top. */
  hint?: string;
  boardingPct: number | null;
  stoppedCleanly: boolean;
  spline: TrackSpline;
  osmData: OsmCorridorData | null;
}

const NOTCH_HUMAN: Record<Notch, string> = {
  [-4]: 'Emergency',
  [-3]: 'Brake 3',
  [-2]: 'Brake 2',
  [-1]: 'Brake 1',
  [0]: 'Coast',
  [1]: 'Power 1',
  [2]: 'Power 2',
  [3]: 'Power 3',
};

function fmtCountdown(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/** The keys beside the small map, four to a column. */
function keyColumns(): string {
  const rows = KEY_LIST.filter((r) => r.short);
  return [0, 4, 8].map((i) => `<div class="flex flex-col gap-1">${rows.slice(i, i + 4)
    .map((r) => `<div class="whitespace-nowrap"><kbd class="px-1 py-0.5 rounded bg-white/15 font-mono text-white">${r.key}</kbd> ${r.short}</div>`).join('')}</div>`).join('');
}

/** What the speed button does, for its tooltip and for screen readers. */
export function speedWords(chosen: GameSpeed): string {
  const now = chosen === 1 ? 'Game speed 1x' : `Game speed ${chosen}x between stops, 1x near them`;
  return `${now}. Change to ${nextSpeed(chosen)}x`;
}

export class HudController {
  readonly root: HTMLElement;
  private cb: HudCallbacks;

  private topSubLeftEl!: HTMLElement;
  private distValEl!: HTMLElement;
  private distUnitEl!: HTMLElement;
  private stationNameEl!: HTMLElement;
  private stationActionEl!: HTMLElement;
  private dotRailEl!: HTMLElement;
  private coachTipEl!: HTMLElement;
  private keyBtnEl!: HTMLElement;

  private weatherTextEl!: HTMLElement;
  private weatherSubEl!: HTMLElement;
  private liveWeather: LiveWeatherInfo | null = null;
  private scoreChipEl!: HTMLElement;
  private schedChipEl!: HTMLElement;
  private clockChipEl!: HTMLElement;
  private lineEl!: HTMLElement;

  private speedEl!: HTMLElement;
  private limitCircleEl!: HTMLElement;
  private limitValEl!: HTMLElement;
  private topLimitEl!: HTMLElement;
  private topLimitValEl!: HTMLElement;
  private notchFillEl!: HTMLElement;
  private notchLabelEl!: HTMLElement;
  private dirBtnEl!: HTMLButtonElement;
  private wayEl!: HTMLElement;

  private camBtnLabelEl!: HTMLElement;
  private atoBtnEl!: HTMLButtonElement;
  private atoBtnLabelEl!: HTMLElement;
  private speedBtnEl!: HTMLButtonElement;
  private speedBtnValEl!: HTMLElement;
  private speedBtnLabelEl!: HTMLElement;
  private muteBtnEl!: HTMLButtonElement;
  private muteBtnLabelEl!: HTMLElement;

  private alignWrapEl!: HTMLElement;
  private alignMarkerEl!: HTMLElement;
  private alignTextEl!: HTMLElement;

  private toastEl!: HTMLElement;
  private toastTimeout: number | null = null;
  private pausedBadgeEl!: HTMLElement;
  private summaryEl!: HTMLElement;

  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private mapRangeM = 750;
  private lastDotCount = 0;

  constructor(container: HTMLElement, cb: HudCallbacks) {
    this.cb = cb;
    this.root = document.createElement('div');
    this.root.id = 'hud-root';
    this.root.className = 'pointer-events-none fixed inset-0 z-10 hidden';
    this.root.innerHTML = this.template();
    container.appendChild(this.root);
    this.bindElements();
  }

  /** On the way back for another try the card at the top would show one tip after another. */
  setGoingBack(on: boolean): void {
    this.root.classList.toggle('going-back', on);
  }

  private template(): string {
    return /* html */ `
      <!-- Top-Left Minimal Brand / Score Chip -->
      <div id="hud-brand" class="fixed top-4 left-4 flex items-center gap-2">
        <div class="glass-pill rounded-full px-3.5 py-1.5 flex items-center gap-2.5 text-xs font-bold">
          <span class="w-2 h-2 rounded-full bg-teal-400"></span>
          <span class="text-white tracking-tight">Kochi Metro</span>
          <span id="hud-line" class="text-slate-400 font-semibold">Blue Line</span>
        </div>
        <div id="hud-scored" class="glass-pill rounded-full px-3 py-1.5 flex items-center gap-2.5 text-xs font-bold tabular-nums">
          <span id="hud-clock" class="text-slate-200">00:00</span>
          <span class="w-px h-3 bg-white/20"></span>
          <span id="hud-score" class="text-teal-300">0 pts</span>
          <span class="w-px h-3 bg-white/20"></span>
          <span id="hud-sched" class="text-emerald-300">On time</span>
        </div>
      </div>

      <!-- Top-Center Route Progress Pill (Reference Style with Dotted Station Rail!) -->
      <div class="fixed top-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 max-w-[460px] w-[92vw] sm:w-auto">
        <div id="hud-next" class="relative glass-pill rounded-2xl px-4 py-2.5 min-w-[300px] sm:min-w-[420px]">
          <div class="flex items-center justify-between gap-4 text-[11px] font-medium text-slate-300/90 mb-0.5 h-4">
            <span class="flex min-w-0 items-center gap-2">
              <span id="hud-way" role="status" title="R when stopped"></span>
              <span id="hud-top-sub-left" class="truncate">Next station</span>
            </span>
            <span id="hud-st-action" class="whitespace-nowrap shrink-0"></span>
          </div>
          <div class="flex items-end justify-between gap-5">
            <span id="hud-st-name" class="text-xl font-extrabold text-white tracking-tight truncate leading-8">Pulinchodu</span>
            <span class="flex items-baseline gap-1 whitespace-nowrap shrink-0 tabular-nums" aria-label="Distance to the stop">
              <span id="hud-dist" class="text-[34px] font-extrabold leading-8 text-white tracking-tight">0</span>
              <span id="hud-dist-unit" class="text-sm font-bold text-slate-300">m</span>
            </span>
          </div>
          <div id="hud-dot-rail" class="flex items-center justify-between gap-1 mt-2.5 px-0.5"></div>
          <!-- Speed limit sign beside the card, hung outside it so the card stays centred.
               Narrower desktops get it smaller and higher, clear of the button row the cab view moves up. -->
          <div class="hidden lg:block absolute left-full top-0 min-[1360px]:top-1/2 min-[1360px]:-translate-y-1/2 ml-2.5">
            <div id="hud-top-limit" role="img" class="w-12 h-12 min-[1360px]:w-14 min-[1360px]:h-14 rounded-full bg-white border-[5px] border-red-600 flex items-center justify-center shadow-lg">
              <span id="hud-top-limit-val" class="text-lg min-[1360px]:text-xl font-black text-slate-950 tabular-nums leading-none">80</span>
            </div>
          </div>
        </div>

        <!-- How far the cab is from the stop board, over the last 45 m -->
        <div id="hud-align-wrap" class="hidden glass-pill rounded-2xl px-4 py-2 w-[296px]">
          <div class="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider mb-1.5">
            <span class="text-slate-400">-15m</span>
            <span id="hud-align-text" class="text-amber-300 tabular-nums"></span>
            <span class="text-slate-400">+15m</span>
          </div>
          <div class="relative h-2 rounded-full bg-white/15">
            <div class="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[7%] bg-emerald-400/55 rounded-full"></div>
            <div class="absolute -top-1 -bottom-1 left-1/2 -translate-x-1/2 w-0.5 bg-white"></div>
            <div id="hud-align-marker" class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-amber-300 border-2 border-slate-950 shadow" style="left: 0%"></div>
          </div>
        </div>

        <!-- Score for the stop just made -->
        <div id="hud-toast" class="hidden transition-opacity duration-300" style="opacity: 0"></div>

        <!-- Contextual subtle coach tip pill (hidden while cruising cleanly) -->
        <div id="hud-coach-tip" class="hidden glass-pill rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white/95 shadow-lg text-center"></div>

        <!-- Every ride out of the yard begins with this, whatever the view -->
        <button id="hud-key-btn" class="hidden pointer-events-auto cursor-pointer rounded-full bg-amber-300 hover:bg-amber-200 px-5 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg">Turn the key <kbd class="ml-1 px-1.5 py-0.5 rounded bg-slate-950/15 font-mono">K</kbd></button>

        <!-- Compact pause status indicator (only visible when Esc pauses game) -->
        <div id="hud-paused" class="hidden glass-pill rounded-full px-4 py-1 text-[11px] font-extrabold tracking-widest uppercase text-amber-300 border border-amber-300/40">Paused · Press Esc to resume</div>

        <!-- Hidden PA caption node (kept for API compatibility; bulky 4-line box cleared per UX request) -->
        <div id="hud-pa-caption" class="hidden"></div>
      </div>

      <!-- Top-Right Weather / Status Pill -->
      <div class="fixed top-4 right-4 hidden md:flex items-center gap-2">
        <div class="glass-pill rounded-2xl px-3.5 py-1.5 flex items-center gap-3">
          <div class="text-right leading-tight">
            <div id="hud-weather-text" class="text-xs font-bold text-white">Kochi · Day</div>
            <div id="hud-weather-sub" class="text-[10px] text-slate-400">Open-Meteo live</div>
          </div>
          <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
        </div>
      </div>

      <!-- Bottom-Left Circular Radar Minimap + Dismissible Keybind Strip -->
      <div id="hud-left" class="fixed bottom-7 left-4 flex items-end gap-2.5">
        <div class="relative w-[108px] h-[108px] rounded-full overflow-hidden border-2 border-white/20 shadow-2xl bg-slate-950/80 backdrop-blur-md shrink-0">
          <button id="hud-map-open" title="Open the map (G)" aria-label="Open the map" class="pointer-events-auto cursor-pointer block w-full h-full rounded-full">
            <canvas id="hud-minimap" width="216" height="216" class="w-full h-full block"></canvas>
          </button>
          <span class="absolute bottom-1 left-1/2 -translate-x-1/2 text-[9px] font-black text-white/85 pointer-events-none">N</span>
          <button id="hud-map-plus" class="pointer-events-auto cursor-pointer absolute right-0.5 top-5 w-5 h-5 rounded-full bg-slate-900/90 border border-white/25 text-white text-xs leading-none flex items-center justify-center hover:bg-slate-700">+</button>
          <button id="hud-map-minus" class="pointer-events-auto cursor-pointer absolute right-0.5 bottom-5 w-5 h-5 rounded-full bg-slate-900/90 border border-white/25 text-white text-xs leading-none flex items-center justify-center hover:bg-slate-700">−</button>
        </div>

        <div id="hud-keybinds" class="hidden lg:flex glass-pill rounded-xl px-3 py-2 text-[10px] text-slate-200 gap-3 relative pr-6">
          ${keyColumns()}
          <button id="hud-kb-close" class="pointer-events-auto cursor-pointer absolute top-1 right-1.5 text-slate-400 hover:text-white text-xs leading-none">×</button>
        </div>
      </div>

      <!-- Bottom-Center Ultra-Clean Speed + Limit + Vertical Throttle Pill -->
      <div id="hud-drive" class="fixed bottom-7 left-1/2 -translate-x-1/2">
        <div class="glass-pill rounded-2xl px-4 py-2 flex items-center gap-3.5 shadow-2xl">
          <div class="flex items-baseline gap-1 min-w-[74px] justify-end">
            <span id="hud-speed" class="text-4xl font-extrabold leading-none text-white tabular-nums tracking-tight">0</span>
            <span class="text-[11px] font-semibold text-slate-400">km/h</span>
          </div>

          <!-- Classic Red-Ringed Speed Limit Sign -->
          <div id="hud-limit-circle" class="w-11 h-11 rounded-full bg-white border-[4px] border-red-600 flex items-center justify-center shadow shrink-0">
            <span id="hud-limit-val" class="text-sm font-black text-slate-950 tabular-nums leading-none">80</span>
          </div>

          <!-- Vertical Power / Brake Lever Slider -->
          <div class="relative w-3.5 h-11 rounded-full bg-white/12 overflow-hidden border border-white/15 shrink-0">
            <div class="absolute top-1/2 left-0 right-0 h-px bg-white/40"></div>
            <div id="hud-notch-fill" class="absolute left-0 right-0 bg-amber-400 transition-all duration-100 rounded-full" style="top: 50%; height: 0%"></div>
          </div>

          <button id="hud-notch-label" title="Click to coast (X)" class="pointer-events-auto cursor-pointer text-sm font-bold text-white min-w-[74px] text-left hover:text-teal-300 transition">Coast</button>
          <button id="hud-dir-btn" title="Direction Forward / Reverse (R when stopped)" class="pointer-events-auto cursor-pointer w-7 h-7 rounded-lg bg-teal-500/20 border border-teal-300/40 text-xs font-black text-teal-200 hover:bg-teal-500/35 transition flex items-center justify-center">F</button>
        </div>
      </div>

      <!-- Bottom-Right Sleek Square Icon Controls -->
      <div id="hud-actions" class="fixed bottom-7 right-4 flex items-center gap-1.5">
        <button id="hud-cam-btn" title="Camera (C)" class="pointer-events-auto cursor-pointer glass-pill hover:bg-white/15 transition w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white gap-0.5">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          <span id="hud-cam-label" class="text-[9px] font-bold text-slate-300">Cab</span>
        </button>
        <button id="hud-ato-btn" title="Autopilot (A)" class="pointer-events-auto cursor-pointer glass-pill hover:bg-white/15 transition w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white gap-0.5">
          <span class="w-4 h-4 rounded-full border border-current text-[9px] font-black flex items-center justify-center">A</span>
          <span id="hud-ato-label" class="text-[9px] font-bold text-slate-300">Off</span>
        </button>
        <button id="hud-speed-btn" class="pointer-events-auto cursor-pointer glass-pill hover:bg-white/15 transition w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white gap-0.5">
          <span id="hud-speed-times" class="h-4 text-sm font-black leading-4 tabular-nums">1x</span>
          <span id="hud-speed-label" class="whitespace-nowrap text-[9px] font-bold opacity-80">Speed</span>
        </button>
        <button id="hud-mute-btn" title="Mute (M)" class="pointer-events-auto cursor-pointer glass-pill hover:bg-white/15 transition w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white gap-0.5">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>
          <span id="hud-mute-label" class="text-[9px] font-bold text-slate-300">On</span>
        </button>
        <button id="hud-fs-btn" title="Fullscreen" class="pointer-events-auto cursor-pointer glass-pill hover:bg-white/15 transition hidden sm:flex w-12 h-12 rounded-xl flex-col items-center justify-center text-white">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
        </button>
        <button id="hud-settings-btn" title="Settings (Esc)" class="pointer-events-auto cursor-pointer glass-pill hover:bg-white/15 transition w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        </button>
      </div>

      <!-- Clean Full-Width Bottom Attribution Micro Bar -->
      <div class="fixed bottom-0 left-0 right-0 h-5 bg-slate-950/78 flex items-center justify-center text-[10px] text-white/60 px-3 truncate">
        Unofficial Fan Prototype · © OpenStreetMap contributors (ODbL), Microsoft footprints (ODbL), Copernicus GLO-30 © DLR and Airbus, ESA WorldCover. Weather: Open-Meteo.com
      </div>

      <!-- End-of-Run Summary Modal -->
      <div id="hud-summary" class="hidden pointer-events-auto fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4"></div>
    `;
  }

  private bindElements(): void {
    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector(sel) as T;
    this.topSubLeftEl = q('#hud-top-sub-left');
    this.distValEl = q('#hud-dist');
    this.distUnitEl = q('#hud-dist-unit');
    this.stationNameEl = q('#hud-st-name');
    this.stationActionEl = q('#hud-st-action');
    this.dotRailEl = q('#hud-dot-rail');
    this.coachTipEl = q('#hud-coach-tip');
    this.keyBtnEl = q('#hud-key-btn');
    this.keyBtnEl.addEventListener('click', () => {
      this.cb.onTurnKey();
      // Or the space bar would press it again
      this.keyBtnEl.blur();
    });

    this.weatherTextEl = q('#hud-weather-text');
    this.weatherSubEl = q('#hud-weather-sub');
    this.scoreChipEl = q('#hud-score');
    this.schedChipEl = q('#hud-sched');
    this.clockChipEl = q('#hud-clock');
    this.lineEl = q('#hud-line');

    this.speedEl = q('#hud-speed');
    this.limitCircleEl = q('#hud-limit-circle');
    this.limitValEl = q('#hud-limit-val');
    this.topLimitEl = q('#hud-top-limit');
    this.topLimitValEl = q('#hud-top-limit-val');
    this.notchFillEl = q('#hud-notch-fill');
    this.notchLabelEl = q('#hud-notch-label');
    this.dirBtnEl = q('#hud-dir-btn');
    this.wayEl = q('#hud-way');
    this.dirBtnEl.addEventListener('click', () => this.cb.onToggleDirection());

    this.camBtnLabelEl = q('#hud-cam-label');
    this.atoBtnEl = q('#hud-ato-btn');
    this.atoBtnLabelEl = q('#hud-ato-label');
    this.speedBtnEl = q('#hud-speed-btn');
    this.speedBtnValEl = q('#hud-speed-times');
    this.speedBtnLabelEl = q('#hud-speed-label');
    this.muteBtnEl = q('#hud-mute-btn');
    this.muteBtnLabelEl = q('#hud-mute-label');

    this.alignWrapEl = q('#hud-align-wrap');
    this.alignMarkerEl = q('#hud-align-marker');
    this.alignTextEl = q('#hud-align-text');

    this.toastEl = q('#hud-toast');
    this.pausedBadgeEl = q('#hud-paused');
    this.summaryEl = q('#hud-summary');

    this.minimapCanvas = q('#hud-minimap');
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;

    q('#hud-cam-btn').addEventListener('click', () => this.cb.onCycleCamera());
    this.atoBtnEl.addEventListener('click', () => this.cb.onToggleAto());
    this.speedBtnEl.addEventListener('click', () => this.cb.onChangeSpeed());
    this.muteBtnEl.addEventListener('click', () => this.cb.onToggleMute());
    q('#hud-settings-btn').addEventListener('click', () => this.cb.onOpenSettings());
    q('#hud-fs-btn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.();
      } else {
        void document.exitFullscreen?.();
      }
    });
    q('#hud-notch-label').addEventListener('click', () => this.cb.onSelectNotch(0));
    const mapOpenBtn = q('#hud-map-open');
    mapOpenBtn.addEventListener('click', () => {
      this.cb.onOpenMap();
      // Or the next Enter, once the map is closed, would open it again
      mapOpenBtn.blur();
    });
    q('#hud-map-plus').addEventListener('click', () => {
      this.mapRangeM = Math.max(300, this.mapRangeM - 250);
    });
    q('#hud-map-minus').addEventListener('click', () => {
      this.mapRangeM = Math.min(2600, this.mapRangeM + 350);
    });
    q('#hud-kb-close').addEventListener('click', () => {
      q('#hud-keybinds').classList.add('hidden');
    });
  }

  private renderStationDots(stationCount: number, currentIdx: number): void {
    // Dotted station progress rail (yellow glowing target dot just like the reference!)
    const showCount = Math.min(stationCount, 12);
    if (this.lastDotCount !== showCount) {
      this.lastDotCount = showCount;
      this.dotRailEl.innerHTML = '';
    }
    const windowStart =
      stationCount <= showCount
        ? 0
        : Math.max(0, Math.min(stationCount - showCount, currentIdx - Math.floor(showCount / 3)));

    const parts: string[] = [];
    for (let i = 0; i < showCount; i++) {
      const idx = windowStart + i;
      const done = idx < currentIdx;
      const cur = idx === currentIdx;
      const dotCls = cur
        ? 'w-2.5 h-2.5 rounded-full bg-amber-300 ring-2 ring-amber-300/45 shrink-0'
        : done
          ? 'w-2 h-2 rounded-full bg-blue-500 shrink-0'
          : 'w-2 h-2 rounded-full border border-slate-400/80 bg-slate-900 shrink-0';
      parts.push(`<span class="${dotCls}"></span>`);
      if (i < showCount - 1) {
        const lineCls = done ? 'bg-blue-500/80' : 'bg-white/20';
        parts.push(`<span class="h-[2px] flex-1 ${lineCls}"></span>`);
      }
    }
    this.dotRailEl.innerHTML = parts.join('');
  }

  private drawMinimap(d: HudUpdateData): void {
    const ctx = this.minimapCtx;
    const size = this.minimapCanvas.width;
    const half = size / 2;
    const scale = (half - 16) / this.mapRangeM;
    const center = d.spline.sampleAt(d.trainS);

    ctx.clearRect(0, 0, size, size);
    // Dark circular radar background
    ctx.fillStyle = '#0c1412';
    ctx.fillRect(0, 0, size, size);

    // Subtle concentric range rings
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    for (const frac of [0.45, 0.8]) {
      ctx.beginPath();
      ctx.arc(half, half, half * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Real OpenStreetMap waterways (Periyar River, canals) & street grid on circular radar minimap!
    if (d.osmData) {
      const sMin = d.trainS - this.mapRangeM * 1.4;
      const sMax = d.trainS + this.mapRangeM * 1.4;

      // Water polygons
      ctx.fillStyle = 'rgba(22, 104, 117, 0.55)';
      for (const [sA, flat] of d.osmData.waters) {
        if (sA < sMin || sA > sMax || flat.length < 6) continue;
        ctx.beginPath();
        for (let i = 0; i < flat.length; i += 2) {
          const px = half + (flat[i] - center.x) * scale;
          const py = half + (flat[i + 1] - center.z) * scale;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }

      // Real Kochi roads & junctions
      ctx.lineCap = 'round';
      for (const [sA, , isMajor, flat] of d.osmData.roads) {
        if (sA < sMin || sA > sMax || flat.length < 4) continue;
        ctx.strokeStyle = isMajor ? 'rgba(180, 196, 192, 0.42)' : 'rgba(120, 140, 134, 0.25)';
        ctx.lineWidth = isMajor ? 3.5 : 1.5;
        ctx.beginPath();
        for (let i = 0; i < flat.length; i += 2) {
          const px = half + (flat[i] - center.x) * scale;
          const py = half + (flat[i + 1] - center.z) * scale;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }

    // Track spline segment around the train (North-up!)
    ctx.strokeStyle = 'rgba(180, 210, 200, 0.35)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const sStart = Math.max(0, d.trainS - this.mapRangeM * 1.15);
    const sEnd = Math.min(d.spline.totalLengthM, d.trainS + this.mapRangeM * 1.15);
    let first = true;
    for (let s = sStart; s <= sEnd; s += 25) {
      const p = d.spline.sampleAt(s);
      const px = half + (p.x - center.x) * scale;
      const py = half + (p.z - center.z) * scale;
      if (first) {
        ctx.moveTo(px, py);
        first = false;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    // Inner bright aqua active line
    ctx.strokeStyle = '#14b8a6';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Station pins within radar range
    for (const st of d.stations) {
      const dx = (st.x - center.x) * scale;
      const dy = (st.z - center.z) * scale;
      if (Math.hypot(dx, dy) > half - 6) continue;
      const isTarget = st.index === d.nextStation.index;
      if (d.stopHidden && isTarget) continue;
      ctx.fillStyle = isTarget ? '#facc15' : '#ffffff';
      ctx.beginPath();
      ctx.arc(half + dx, half + dy, isTarget ? 7 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Train heading chevron at centre
    const angle = Math.atan2(center.tx, -center.tz);
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(angle);
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(10, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-10, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Something was pressed that needs the key first. */
  nudgeKey(): void {
    nudge(this.keyBtnEl);
  }

  setLiveWeather(info: LiveWeatherInfo | null): void {
    this.liveWeather = info;
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  /** Challenges keep their own score, so points and punctuality are hidden there. */
  setScored(scored: boolean): void {
    this.root.querySelector('#hud-scored')!.classList.toggle('hidden', !scored);
  }

  update(d: HudUpdateData): void {
    const m = d.distToStopM;
    const far = m >= 1000;
    // Tens of metres while running, single metres for the last stretch, tenths at the board
    this.distValEl.textContent = d.boardHidden ? '' : far
      ? (m / 1000).toFixed(2)
      : m >= 200
        ? String(Math.round(m / 10) * 10)
        : m > 10
          ? String(Math.round(m))
          : Math.abs(m).toFixed(1);
    this.distUnitEl.textContent = d.boardHidden ? 'Out of sight' : far ? 'km' : m < -0.05 ? 'm over' : 'm';
    this.distValEl.style.color = m < -1 ? '#fca5a5' : m <= 180 && !d.boardHidden ? '#fde68a' : '#ffffff';

    this.stationNameEl.textContent = d.nextStation.name;
    this.lineEl.textContent = d.line;

    let left = `${d.nextStation.code} · ${d.nextStation.nameMl}`;
    let action = '';
    let tone = 'text-slate-300';
    let tip = '';
    this.keyBtnEl.classList.toggle('hidden', !d.switchedOff);
    if (d.switchedOff) {
      left = 'The train is switched off';
    } else if (d.interventionActive) {
      left = 'Automatic protection braking';
      action = `Limit ${Math.round(d.permittedKmh)} km/h`;
      tone = 'text-red-400 font-bold';
      tip = 'Over the speed limit. The train is braking itself to a safe speed.';
    } else if (d.doorsOpen) {
      left = d.dwellRemainingSec !== null ? `At the platform · leaves in ${fmtCountdown(d.dwellRemainingSec)}` : 'At the platform';
      if (d.boardingPct !== null && d.boardingPct < 100) {
        action = `Boarding ${Math.round(d.boardingPct)}%`;
        tone = 'text-white font-bold tabular-nums';
      } else {
        action = d.atoEnabled ? 'Closing doors' : d.hint ?? 'Shut the doors (E)';
        tone = 'text-amber-300 font-bold';
      }
    } else if (d.signalState === 'red') {
      left = d.heldByChance ? 'Waiting for the line ahead' : 'Doors shut';
      action = 'Hold · red signal';
      tone = 'text-red-400 font-bold';
    } else if (d.redAheadM != null) {
      left = 'Red signal ahead';
      action = d.speedKmh < 0.5 ? 'Wait for green' : d.brakeSoon && d.notch >= 0 ? 'Brake now' : `Stop in ${Math.round(d.redAheadM / 10) * 10} m`;
      tone = 'text-red-400 font-bold tabular-nums';
    } else if (d.hint !== undefined) {
      action = d.hint;
      tone = 'text-amber-200 font-bold';
    } else if (d.nextStation.isYard && d.stoppedCleanly && d.speedKmh < 0.5 && m < 20) {
      left = d.nextStation.isTurnback ? 'Clear of the crossover' : 'On the stabling line';
      action = d.nextStation.isTurnback ? 'Change cabs (E)' : 'Secure train (E)';
      tone = 'text-emerald-300 font-bold';
      if (m > 2 && !d.nextStation.isTurnback) tip = 'Move up to the 3C board for full marks, or press E to finish here.';
    } else if (d.stoppedCleanly && d.speedKmh < 0.5 && m < 20) {
      left = 'At the platform';
      action = 'Open doors (E)';
      tone = 'text-emerald-300 font-bold';
    } else if (d.brakeSoon && d.notch >= 0) {
      action = 'Brake now';
      tone = 'text-amber-300 font-bold';
    } else if (m <= 180 && m >= -15 && !d.boardHidden) {
      action = d.nextStation.isTurnback ? 'Stop past the crossover' : 'Stop at the 3C board';
      tone = 'text-amber-200 font-bold';
    } else if (d.nextRestriction && d.nextRestriction.limitKmh < 80) {
      action = `${d.nextRestriction.limitKmh} km/h in ${Math.round(d.nextRestriction.distM / 10) * 10} m`;
      tone = 'text-amber-300 font-bold tabular-nums';
    }
    this.topSubLeftEl.textContent = left;
    this.stationActionEl.textContent = action;
    this.stationActionEl.className = `whitespace-nowrap shrink-0 ${tone}`;

    if (tip) {
      this.coachTipEl.textContent = tip;
      this.coachTipEl.classList.remove('hidden');
    } else {
      this.coachTipEl.classList.add('hidden');
    }

    this.renderStationDots(d.totalStations, d.stationIdx);

    // Top-left live run clock, score & cumulative on-time/delay chip
    const totalSec = Math.max(0, Math.floor(d.runElapsedSec));
    this.clockChipEl.textContent = `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
    this.scoreChipEl.textContent = `${d.scoreTotal} pts`;
    const absDelta = Math.abs(Math.round(d.scheduleDeltaSec));
    if (absDelta <= 10) {
      this.schedChipEl.textContent = 'On time';
      this.schedChipEl.className = 'text-emerald-300';
    } else if (d.scheduleDeltaSec > 0) {
      this.schedChipEl.textContent = `+${fmtCountdown(absDelta)} late`;
      this.schedChipEl.className = 'text-amber-300';
    } else {
      this.schedChipEl.textContent = `-${fmtCountdown(absDelta)} early`;
      this.schedChipEl.className = 'text-sky-300';
    }
    if (d.place) {
      this.weatherTextEl.textContent = d.place.title;
      this.weatherSubEl.textContent = d.place.sub;
    } else if (this.liveWeather && this.liveWeather.suggestedMode === d.weather) {
      this.weatherTextEl.textContent = `Kochi · ${this.liveWeather.temperatureC}°C · ${this.liveWeather.label}`;
      this.weatherSubEl.textContent = `Live · Cloud ${Math.round(this.liveWeather.cloudCoverPct)}% · Open-Meteo`;
    } else {
      const wLabel = `${isRain(d.weather) ? 24 : isNight(d.weather) ? 25 : 29}°C · ${isNight(d.weather) ? 'Night' : 'Day'}${isRain(d.weather) ? ', rain' : ''}`;
      this.weatherTextEl.textContent = `Kochi · ${wLabel}`;
      this.weatherSubEl.textContent = this.liveWeather ? `Preset (Live: ${this.liveWeather.temperatureC}°C)` : 'Preset conditions';
    }

    // Bottom-center Speed Capsule
    this.speedEl.textContent = String(Math.round(d.speedKmh));
    this.speedEl.className = d.interventionActive
      ? 'text-4xl font-extrabold leading-none text-red-400 tabular-nums tracking-tight'
      : d.overspeedWarning
        ? 'text-4xl font-extrabold leading-none text-amber-300 tabular-nums tracking-tight'
        : 'text-4xl font-extrabold leading-none text-white tabular-nums tracking-tight';

    const limitText = String(Math.round(d.permittedKmh));
    this.limitValEl.textContent = limitText;
    this.topLimitValEl.textContent = limitText;
    this.topLimitEl.setAttribute('aria-label', `Speed limit ${limitText} km/h`);
    this.topLimitEl.classList.toggle('bg-white', !d.interventionActive);
    this.topLimitEl.classList.toggle('bg-red-100', d.interventionActive);
    this.topLimitEl.classList.toggle('animate-pulse', d.interventionActive);
    this.limitCircleEl.className = d.interventionActive
      ? 'w-11 h-11 rounded-full bg-red-100 border-[4px] border-red-600 flex items-center justify-center shadow shrink-0 animate-pulse'
      : 'w-11 h-11 rounded-full bg-white border-[4px] border-red-600 flex items-center justify-center shadow shrink-0';

    // Vertical glowing throttle/brake bar (emerald green for Power, amber for Brake, red for EB)
    if (d.notch > 0) {
      const hPct = (d.notch / 3) * 50;
      this.notchFillEl.style.top = `${50 - hPct}%`;
      this.notchFillEl.style.height = `${hPct}%`;
      this.notchFillEl.className = 'absolute left-0 right-0 bg-emerald-400 transition-all duration-100 rounded-full';
    } else if (d.notch < 0) {
      const hPct = (Math.abs(d.notch) / 4) * 50;
      this.notchFillEl.style.top = '50%';
      this.notchFillEl.style.height = `${hPct}%`;
      this.notchFillEl.className =
        d.notch === -4
          ? 'absolute left-0 right-0 bg-red-500 transition-all duration-100 rounded-full'
          : 'absolute left-0 right-0 bg-amber-400 transition-all duration-100 rounded-full';
    } else {
      this.notchFillEl.style.top = '50%';
      this.notchFillEl.style.height = '0%';
    }
    this.notchLabelEl.textContent = NOTCH_HUMAN[d.notch];
    const way = d.direction === 1 ? '▲ Forward' : '▼ Reverse';
    if (this.wayEl.textContent !== way) this.wayEl.textContent = way;
    this.wayEl.className = `shrink-0 rounded px-1.5 text-xs font-extrabold leading-4 ${d.direction === 1 ? 'bg-teal-500/30 text-teal-100' : 'bg-amber-400 text-slate-950'}`;
    this.dirBtnEl.textContent = d.direction === 1 ? 'F' : 'R';
    this.dirBtnEl.className =
      d.direction === 1
        ? 'pointer-events-auto cursor-pointer w-7 h-7 rounded-lg bg-teal-500/20 border border-teal-300/40 text-xs font-black text-teal-200 hover:bg-teal-500/35 transition flex items-center justify-center'
        : 'pointer-events-auto cursor-pointer w-7 h-7 rounded-lg bg-amber-500/30 border border-amber-300/70 text-xs font-black text-amber-200 hover:bg-amber-500/45 transition flex items-center justify-center';

    // Bottom-right button states
    this.camBtnLabelEl.textContent =
      d.cameraMode === 'cab' ? 'Cab' : d.cameraMode === 'chase' ? 'Chase' : 'Track';
    this.root.classList.toggle('in-cab', d.cameraMode === 'cab');
    this.root.classList.toggle('facing-desk', d.cameraMode === 'cab' && d.facingDesk);
    this.atoBtnLabelEl.textContent = d.atoEnabled ? 'On' : 'Off';
    this.atoBtnEl.className = d.atoEnabled
      ? 'pointer-events-auto cursor-pointer rounded-xl w-12 h-12 flex flex-col items-center justify-center gap-0.5 bg-teal-500/85 border border-teal-200/60 text-slate-950 font-black transition'
      : 'pointer-events-auto cursor-pointer glass-pill hover:bg-white/15 transition w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white gap-0.5';
    this.speedBtnValEl.textContent = `${d.gameSpeed}x`;
    // Near a stop the button shows what the game goes back to
    this.speedBtnLabelEl.textContent = !d.speedLock && d.chosenSpeed > d.gameSpeed ? `then ${d.chosenSpeed}x` : 'Speed';
    const speedTip = d.speedLock ?? speedWords(d.chosenSpeed);
    const speedKey = `${speedTip} ${d.gameSpeed}`;
    if (this.speedBtnEl.dataset.shown !== speedKey) {
      this.speedBtnEl.dataset.shown = speedKey;
      this.speedBtnEl.title = speedTip;
      this.speedBtnEl.setAttribute('aria-label', speedTip);
      // Still answers a click, to say why it does nothing
      this.speedBtnEl.setAttribute('aria-disabled', String(!!d.speedLock));
      this.speedBtnEl.className = `pointer-events-auto cursor-pointer w-12 h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 transition ${
        d.gameSpeed > 1 ? 'bg-amber-300/90 border border-amber-100/70 text-slate-950' : 'glass-pill hover:bg-white/15 text-white'
      }${d.speedLock ? ' opacity-50' : ''}`;
    }
    this.muteBtnLabelEl.textContent = d.muted ? 'Off' : 'On';
    this.muteBtnEl.style.opacity = d.muted ? '0.55' : '1';

    // Contextual Platform Alignment Bar (-15m to +15m, fades in within 45m while braking before doors open!)
    const showAlign = !d.doorsOpen && d.hint === undefined && d.distToStopM <= 45 && d.distToStopM >= -20;
    this.alignWrapEl.classList.toggle('hidden', !showAlign);
    if (showAlign) {
      const errM = -d.distToStopM;
      const pct = Math.max(0, Math.min(100, ((errM + 15) / 30) * 100));
      this.alignMarkerEl.style.left = `${pct}%`;
      const absErr = Math.abs(errM);
      if (absErr <= 1.0) {
        this.alignMarkerEl.className =
          'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-slate-950 shadow';
        this.alignTextEl.textContent = `EXACT (${errM >= 0 ? '+' : ''}${errM.toFixed(1)} m)`;
        this.alignTextEl.className = 'text-emerald-300 tabular-nums';
      } else {
        this.alignMarkerEl.className =
          'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-amber-300 border-2 border-slate-950 shadow';
        this.alignTextEl.textContent =
          errM < 0 ? `${absErr.toFixed(1)} m SHORT` : `${absErr.toFixed(1)} m OVER`;
        this.alignTextEl.className = errM > 2 ? 'text-red-300 tabular-nums' : 'text-amber-300 tabular-nums';
      }
    }

    // Update circular radar minimap
    this.drawMinimap(d);
  }

  showStopToast(score: StationScore): void {
    const errSign = score.stopErrorM >= 0 ? '+' : '';
    const punct =
      Math.abs(score.scheduleDeltaSec) <= 10
        ? 'On time'
        : score.scheduleDeltaSec > 0
          ? `+${score.scheduleDeltaSec}s`
          : `${score.scheduleDeltaSec}s`;

    this.toastEl.innerHTML = /* html */ `
      <div class="glass-pill-light rounded-2xl px-5 py-3 flex items-center gap-4 min-w-[290px]">
        <div class="w-12 h-12 rounded-xl bg-teal-500/25 border border-teal-300/40 flex flex-col items-center justify-center">
          <span class="text-lg font-extrabold text-teal-200 leading-none tabular-nums">${score.totalPts}</span>
          <span class="text-[8px] font-bold text-teal-400 uppercase">/100</span>
        </div>
        <div class="flex-1">
          <div class="text-sm font-bold text-white">${score.stationName}</div>
          <div class="text-xs text-slate-300 tabular-nums mt-0.5">
            ${score.missed ? '<strong class="text-amber-300">Missed stop</strong> · the train ran through' : `Stop: <strong class="text-emerald-300">${errSign}${score.stopErrorM.toFixed(1)} m</strong> · ${punct}`}
          </div>
          <div class="text-[10px] text-slate-400 mt-0.5 tabular-nums">
            Stop ${score.stopPts} · Time ${score.punctualityPts} · Comfort ${score.comfortPts} · Safe ${score.safetyPts}
          </div>
        </div>
      </div>
    `;
    this.toastEl.classList.remove('hidden');
    requestAnimationFrame(() => (this.toastEl.style.opacity = '1'));

    if (this.toastTimeout !== null) window.clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => {
      this.toastEl.style.opacity = '0';
      window.setTimeout(() => this.toastEl.classList.add('hidden'), 320);
    }, 4200);
  }

  /** `trackChange` names the trip the other way, where the train can cross over and start it. */
  showRunSummary(summary: RunSummary, bestPct: number, trackChange: string | null = null): void {
    const fmtT = (sec: number) => {
      const s = Math.max(0, Math.round(sec));
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    };
    const rows = summary.stationScores
      .map(
        (s) => /* html */ `
        <tr class="border-t border-white/10 text-xs tabular-nums">
          <td class="py-1.5 pr-2 font-semibold text-white">${s.stationName}</td>
          <td class="py-1.5 px-1.5 text-right text-slate-300">${fmtT(s.arrivalSec)}</td>
          <td class="py-1.5 px-1.5 text-right text-slate-400">${fmtT(s.schedSec)}</td>
          <td class="py-1.5 px-1.5 text-right ${s.scheduleDeltaSec > 10 ? 'text-amber-300' : 'text-emerald-300'}">${s.scheduleDeltaSec >= 0 ? '+' : ''}${s.scheduleDeltaSec}s</td>
          <td class="py-1.5 px-1.5 text-right ${!s.missed && Math.abs(s.stopErrorM) <= 1 ? 'text-emerald-300' : 'text-amber-300'}">${s.missed ? 'Missed' : `${s.stopErrorM >= 0 ? '+' : ''}${s.stopErrorM.toFixed(1)}m`}</td>
          <td class="py-1.5 pl-1.5 text-right font-bold text-teal-300">${s.totalPts}</td>
        </tr>`
      )
      .join('');

    this.summaryEl.innerHTML = /* html */ `
      <div class="glass-pill-light rounded-3xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden">
        <div class="p-5 pb-3 border-b border-white/10 flex items-center justify-between">
          <div>
            <div class="text-[11px] font-bold uppercase tracking-widest text-teal-300">Run Complete · ${summary.trainset}</div>
            <h2 class="text-2xl font-extrabold text-white mt-0.5">${summary.title ?? ''}</h2>
          </div>
          <div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-teal-400 to-cyan-600 flex flex-col items-center justify-center text-slate-950 shadow-xl">
            <span class="text-3xl font-black leading-none">${summary.grade}</span>
            <span class="text-[10px] font-extrabold">${summary.pct}%</span>
          </div>
        </div>
        <div class="grid grid-cols-4 gap-2 px-5 py-3 text-center text-xs bg-black/25">
          <div><div class="font-extrabold text-white text-sm tabular-nums">${summary.totalScore}/${summary.maxScore}</div><div class="text-slate-400 text-[10px]">Score</div></div>
          <div><div class="font-extrabold text-emerald-300 text-sm tabular-nums">${summary.avgStopErrorM.toFixed(2)}m</div><div class="text-slate-400 text-[10px]">Avg Error</div></div>
          <div><div class="font-extrabold text-white text-sm tabular-nums">${summary.totalAtpInterventions}</div><div class="text-slate-400 text-[10px]">ATP Trips</div></div>
          <div><div class="font-extrabold text-teal-300 text-sm tabular-nums">${bestPct}%</div><div class="text-slate-400 text-[10px]">Best</div></div>
        </div>
        <div class="px-5 py-2 overflow-y-auto slim-scroll flex-1">
          <table class="w-full text-left">
            <thead>
              <tr class="text-[10px] uppercase tracking-wider text-slate-400">
                <th class="py-1">Station</th><th class="text-right py-1">Arr</th><th class="text-right py-1">Sched</th><th class="text-right py-1">Δ</th><th class="text-right py-1">Stop</th><th class="text-right py-1">Pts</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        ${trackChange ? /* html */ `<div class="px-4 pt-4 border-t border-white/10"><button id="sum-change" class="cursor-pointer w-full py-2.5 rounded-xl bg-white text-slate-950 hover:bg-teal-100 font-extrabold text-sm transition">${trackChange}</button></div>` : ''}
        <div class="p-4 ${trackChange ? 'pt-2.5' : 'border-t border-white/10'} flex gap-2.5">
          <button id="sum-restart" class="cursor-pointer flex-1 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-extrabold text-sm transition">Run Again</button>
          <button id="sum-menu" class="cursor-pointer px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm transition">Menu</button>
        </div>
      </div>
    `;
    this.summaryEl.classList.remove('hidden');
    this.summaryEl.querySelector('#sum-restart')?.addEventListener('click', () => {
      this.summaryEl.classList.add('hidden');
      this.cb.onRestart();
    });
    this.summaryEl.querySelector('#sum-change')?.addEventListener('click', () => {
      this.summaryEl.classList.add('hidden');
      this.cb.onChangeTrack();
    });
    this.summaryEl.querySelector('#sum-menu')?.addEventListener('click', () => {
      this.summaryEl.classList.add('hidden');
      this.cb.onBackToLaunch();
    });
  }

  setPaused(paused: boolean): void {
    this.pausedBadgeEl.classList.toggle('hidden', !paused);
  }

  showPaCaption(_payload: AnnouncementPayload | null): void {
    // Intentionally kept clear so top station/score HUD stays uncluttered while trilingual audio plays!
  }

  hideRunSummary(): void {
    this.summaryEl.classList.add('hidden');
  }
}
