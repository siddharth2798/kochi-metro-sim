// SPDX-License-Identifier: GPL-3.0-or-later
//
// The first screen, on its own: the line, its trips and the page to pick one on. The game with its 3D world
// is many times larger and is only fetched once this can be seen. What is clicked before then waits for it.
import './style.css';
import { COUNTS_VISITS, cookieAnswer } from './analytics';
import { parseLangMode, type AnnouncementLangMode } from './audio/announcements';
import { SoundEngine } from './audio/soundEngine';
import { ChallengeStore } from './challenges/store';
import { FIRST_DRIVE } from './onboarding/coach';
import { FirstStory } from './onboarding/story';
import { PHONE } from './phone';
import { freeTrip } from './progress/freeTrip';
import { createStationLevels, levelInfo } from './progress/levels';
import { browserStorage, ProgressStore } from './progress/store';
import { FAILED_AT, buildRescueTrack } from './sim/rescueTrack';
import { buildAirportLine } from './sim/airportLine';
import { buildPinkLine } from './sim/pinkLine';
import { TrackSpline, buildNorthboundTrackData, buildReversedStations, buildSouthboundTrackData } from './sim/spline';
import { createPickRules, type TripPick } from './sim/tripPick';
import { createTrips } from './sim/trips';
import { parseWeather } from './sim/weather';
import { buildYardExit } from './sim/yardExit';
import { buildYardRoute } from './sim/yardRoute';
import type { GraphicsSettings, StationData, TrackData, TrainsetInfo, WeatherMode } from './types';
import { challengesTab } from './ui/challengesTab';
import { LaunchOverlay, type LaunchCallbacks } from './ui/launchOverlay';
import { LevelsPage } from './ui/levelsPage';
import { multiplayerTab } from './ui/multiplayerTab';
import { NewsPopup } from './ui/newsPopup';
import { FactDeck } from './ui/rideFacts';
import { RideLoader, type RideView } from './ui/rideLoader';

export const STORAGE_PREFS_KEY = 'kochi_metro_prefs_v1';
export const FIRST_TRIP: TripPick = levelInfo(1).routes[0];
/** Trips by the names used in links (?route=). */
export const LINKED_TRIPS: Record<string, TripPick> = {
  full: { from: 'ALVA', to: 'TRPT' },
  return: { from: 'TRPT', to: 'ALVA' },
  yard: { from: 'MUTT', to: 'YARD' },
  yardOut: { from: 'YARD', to: 'MUTT' },
  pink: { from: 'JLSD', to: 'INFO' },
  pinkReturn: { from: 'INFO', to: 'JLSD' },
  airport: { from: 'ALVA', to: 'AIRP' },
  airportReturn: { from: 'AIRP', to: 'ALVA' },
};
/** The first screen comes up without its picture if that takes longer. */
const PICTURE_WAIT_MS = 3000;

export interface SavedPrefs {
  weather?: WeatherMode;
  paMode?: AnnouncementLangMode;
  graphics?: GraphicsSettings;
  muted?: boolean;
}

/** What the first screen asks of the game. */
export interface HomeActions extends Required<Omit<LaunchCallbacks, 'onOpenLevels' | 'onFirstDrive' | 'onCookies'>> {
  firstDrive: () => void;
  openChallenges: () => void;
  makeRoom: () => void;
  joinRoom: (code: string) => void;
}

export type Home = Awaited<ReturnType<typeof buildHome>>;

async function buildHome(loader: RideLoader) {
  const file = async <T,>(name: string): Promise<T> => (await fetch(`/data/${name}.json`)).json() as Promise<T>;
  // index.html asks for these early, by the same addresses
  const [trackData, allStations, trainsets] = await Promise.all([
    file<TrackData>('track_blue_line'),
    file<StationData[]>('stations'),
    file<TrainsetInfo[]>('trainsets'),
  ]);

  /** The surveyed line, by which everything beside the track is placed. */
  const forwardSpline = new TrackSpline(trackData);
  /** Trains keep left: southbound ones run on the other track, northbound ones on the surveyed line. */
  const southboundSpline = new TrackSpline(buildSouthboundTrackData(trackData));
  const northboundSpline = new TrackSpline(buildNorthboundTrackData(trackData));
  const reversedStations = buildReversedStations(allStations, forwardSpline.totalLengthM);

  // Runs into and out of Muttom Yard, each on its own spline
  const yardRoute = buildYardRoute(forwardSpline, allStations);
  const yardExit = buildYardExit(forwardSpline, allStations, yardRoute);
  // Phase 2, from JLN Stadium to Infopark
  const pinkLine = buildPinkLine(forwardSpline, allStations);
  const pinkStations = pinkLine.axis.stations.slice(1);
  // Phase 3 proposal, from Aluva to Cochin International Airport
  const airLine = buildAirportLine(forwardSpline, allStations);
  const airStations = airLine.axis.stations.slice(1);
  const rescueTrack = buildRescueTrack(buildYardRoute(forwardSpline, allStations, FAILED_AT), allStations);
  const trips = createTrips(southboundSpline, northboundSpline, allStations, reversedStations, yardRoute, pinkLine, yardExit, airLine);

  let prefs: SavedPrefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}') as SavedPrefs;
  } catch {
    prefs = {};
  }
  const codes = (list: readonly StationData[]): string[] => list.map((st) => st.code);
  const qp = new URLSearchParams(window.location.search);
  const progress = new ProgressStore(createStationLevels(codes(allStations), codes(pinkStations), codes(airStations)), {
    // Everything open and no first day: in a copy made with `--mode unlocked`, or to look round while developing
    all: import.meta.env.MODE === 'unlocked' || (import.meta.env.DEV && qp.get('unlock') === '1'),
  });
  const pickRandomTrainset = (avoidId?: string): TrainsetInfo => {
    const pool = avoidId && trainsets.length > 1 ? trainsets.filter((t) => t.id !== avoidId) : trainsets;
    return pool[Math.floor(Math.random() * pool.length)] ?? trainsets[0];
  };
  const trainset = pickRandomTrainset();
  const explicitWeather = parseWeather(qp.get('weather'));
  const chosen = {
    weather: explicitWeather ?? parseWeather(prefs.weather) ?? ('day' as WeatherMode),
    /** Picked here by the player, so the weather outside does not replace it. */
    weatherPicked: false,
    trip: levelInfo(progress.level).routes[0],
  };

  const sound = new SoundEngine();
  sound.langMode = parseLangMode(prefs.paMode);
  sound.setMuted(prefs.muted ?? false);
  const keep = (part: SavedPrefs): void => {
    Object.assign(prefs, part);
    try {
      localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage errors
    }
  };

  let game: HomeActions | null = null;
  let asked: ((game: HomeActions) => void) | null = null;
  /** What the loader shows: the trip that was picked, or a bare line. */
  const loaderView = (pick?: TripPick): RideView => {
    const stops = pick ? trips.between(pick.from, pick.to, Boolean(pick.nonStop))?.stations ?? [] : [];
    return { stops, ...launch.backdrop.picked, train: pick && launch.trainName };
  };
  /** Hands a click to the game, or keeps the first one behind the loader until the game is there. */
  const ask = (action: (game: HomeActions) => void, pick?: TripPick): void => {
    if (game) return action(game);
    if (asked) return;
    asked = action;
    void loader.show(loaderView(pick));
  };

  const launch: LaunchOverlay = new LaunchOverlay(
    document.getElementById('ui-root') as HTMLElement,
    {
      trainset,
      weather: chosen.weather,
      pick: chosen.trip,
      progress,
      blue: allStations,
      pink: pinkStations,
      air: airStations,
      rules: createPickRules(codes(allStations), codes(pinkStations), codes(airStations), (code) => progress.opensStation(code)),
      describe: ({ from, to, nonStop }) => {
        const t = trips.between(from, to, Boolean(nonStop));
        if (!t) return null;
        const last = t.stations[t.stations.length - 1];
        return {
          stops: t.stations.length,
          minutes: Math.max(1, Math.round(last.schedSec / 60)),
          empty: t.stations.some((st) => st.isYard),
          pink: !!t.pinkC,
          air: !!t.airC,
        };
      },
    },
    {
      onChangeWeather: (w) => {
        if (game) return game.onChangeWeather(w);
        chosen.weather = w;
        chosen.weatherPicked = true;
        keep({ weather: w });
      },
      onChangeNonStop: (nonStop) => {
        if (game) return game.onChangeNonStop(nonStop);
        chosen.trip = { ...chosen.trip, nonStop };
      },
      onStart: (pick) => {
        // In the click itself, or the browser keeps the sound off
        sound.unlock();
        ask((g) => g.onStart(pick), pick);
      },
      onOpenMap: () => ask((g) => g.onOpenMap()),
      onOpenLevels: () => levelsPage.show(),
      onFirstDrive: () => firstDrive(),
      onCookies: COUNTS_VISITS ? () => void askCookies((notice) => launch.addStrip(notice)) : undefined,
    }
  );
  const levelsPage = new LevelsPage(document.getElementById('ui-root') as HTMLElement, progress);
  const popup = new NewsPopup(document.getElementById('ui-root') as HTMLElement);
  /** Call from a click, for the sound. */
  const firstDrive = (): void => {
    sound.unlock();
    ask((g) => g.firstDrive(), FIRST_DRIVE);
  };
  /** Tells of what has just opened, if anything has. */
  const announce = (go: (pick: TripPick) => void): void =>
    popup.show(progress.news(), { seen: (level) => progress.announce(level), go });
  const medals = new ChallengeStore();
  launch.addTab(challengesTab(progress, () => ask((g) => g.openChallenges())));
  const multiplayer = multiplayerTab({ make: () => ask((g) => g.makeRoom()), join: (code) => ask((g) => g.joinRoom(code)) });
  launch.addTab(multiplayer.tab);

  // While multiplayer is unavailable, a link to a room opens the first screen like any other
  const roomCode = multiplayer.tab.unavailable ? null : (/^#race=(.+)$/.exec(window.location.hash)?.[1] ?? null);

  // A link into a trip that is not open yet leads to the first screen, and so does every link before the first drive
  const named = { from: qp.get('from') ?? '', to: qp.get('to') ?? '' };
  const route = trips.between(named.from, named.to) ? named : (LINKED_TRIPS[qp.get('route') ?? ''] ?? FIRST_TRIP);
  // A guide page may lead into one trip on any line, once. The copy with everything open has no use for it.
  const free = import.meta.env.MODE === 'unlocked' ? null : freeTrip(qp.get('try'), browserStorage());
  const linkedPick: TripPick | null =
    free ?? (qp.get('start') === '1' && !progress.isNew && progress.opensTrip(route) ? { ...route, nonStop: qp.get('nonstop') === '1' } : null);

  return {
    progress, firstDrive, announce, linkedPick,
    /** The whole visit is one free trip: leaving it loads the page anew. */
    onFreeTrip: free !== null,
    loader, allStations, trainsets, forwardSpline, southboundSpline, northboundSpline, yardRoute, yardExit,
    pinkLine, pinkStations, airLine, airStations, reversedStations, rescueTrack, trips, prefs, pickRandomTrainset, trainset, qp, explicitWeather,
    chosen, sound, launch, loaderView, medals, multiplayer, roomCode,
    /** The page was opened by a link that leads straight into a ride. */
    linked: roomCode !== null || linkedPick !== null,
    /** From a click, into a trip. */
    ride: (pick: TripPick): void => {
      sound.unlock();
      ask((g) => g.onStart(pick), pick);
    },
    get waiting(): boolean {
      return asked !== null;
    },
    /** From now on the game answers, first to what was clicked while it was on its way. */
    connect(actions: HomeActions): void {
      game = actions;
      asked?.(actions);
    },
  };
}

/** Its own file, as most visits have answered already. */
const askCookies = (place: (notice: HTMLElement) => void): Promise<void> => import('./ui/cookieNotice').then((m) => m.askCookies(place));

/** Resolves once the page has been drawn, or soon in a tab that is out of sight and draws nothing. */
const drawn = (): Promise<void> =>
  new Promise((r) => {
    window.setTimeout(r, 200);
    requestAnimationFrame(() => window.setTimeout(r, 0));
  });

export async function openHome(): Promise<void> {
  // PhoneStage sets it too, but only comes with the game
  if (PHONE) document.documentElement.classList.add('phone');
  /** On the page from the start: a blurred picture, then the loader between the first screen and a ride. */
  const loader = new RideLoader(document.getElementById('boot-loader') as HTMLElement, new FactDeck(browserStorage()));
  try {
    const home = await buildHome(loader);
    home.launch.backdrop.start();
    const asks = COUNTS_VISITS && !cookieAnswer();
    // After a link into a ride the question waits on the first screen, as the ride hides that
    if (asks && (home.linked || !home.progress.isNew)) void askCookies((notice) => home.launch.addStrip(notice));
    if (!home.linked) {
      const first = asks ? (page: HTMLElement) => askCookies((notice) => page.append(notice)) : undefined;
      const story = home.progress.isNew ? new FirstStory(document.getElementById('ui-root') as HTMLElement, () => home.firstDrive(), () => home.progress.leaveFirstDrive(), first) : null;
      await Promise.race([story?.ready ?? home.launch.backdrop.ready, new Promise((r) => window.setTimeout(r, PICTURE_WAIT_MS))]);
      if (!home.waiting) {
        loader.lift();
        if (!story) home.announce((pick) => home.ride(pick));
      }
      await drawn();
    }
    const { startGame } = await import('./main');
    await startGame(home);
  } catch (err) {
    console.error(err);
    loader.fail();
  }
}

// A sideways trackpad swipe on a Mac goes back a page and loses the trip. The page's overscroll-behavior
// stops most of it; this also covers browsers that ignore that rule. Nothing in the game scrolls sideways.
window.addEventListener(
  'wheel',
  (e) => {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) e.preventDefault();
  },
  { passive: false }
);
