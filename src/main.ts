// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import type {
  CameraMode,
  GameMode,
  GraphicsSettings,
  Notch,
 
  StationData,
  StationScore,
  TrainsetInfo,
  WeatherMode,
} from './types';
import type { TrackSpline } from './sim/spline';
import {
  FIXED_DT,
  TRAIN_CONSTANTS,
  createInitialPhysicsState,
  leverNotch,
  setDoorCommand,
  stepPhysics,
  toggleDirection,
  type PhysicsState,
} from './sim/physics';
import { CbtcController, type CbtcStatus } from './sim/cbtc';
import { AtoController } from './sim/ato';
import { StepClock, cruising, easePace, nextSpeed, worldTime, type GameSpeed } from './sim/gameSpeed';
import { buildRunSummary, scoreMissedStop, scoreStationStop } from './sim/scoring';
import { createSceneRig } from './world/scene';
import { playerTrain } from './sim/describer';
import { serviceAt, type ServiceState } from './sim/service';
import { buildViaduct } from './world/viaduct';
import { HALL_OUT_M, buildStationsSteps } from './world/stations';
import { breathe, finishShadersSteps, graphicsCaughtUp, inSlices, uploadTexturesSteps } from './world/steps';
import { buildMuttomDepotSteps } from './world/depot';
import { ClearView } from './world/clearView';
import { buildCorridorLandmarks } from './world/landmarks';
import { buildRescueScene, type RescueScene } from './world/rescueScene';
import { buildTeaStall, type TeaStall } from './world/teaStall';
import { buildFirstTrainScene, type FirstTrainScene } from './world/firstTrainScene';
import type { FaceKit } from './world/passengers';
import { VIEWS, buildDiwaliScene, type DiwaliScene, type DiwaliView } from './world/diwaliScene';
import { buildRaceScene, type RaceScene } from './world/raceScene';
import { buildCoach2Scene, type Coach2Scene } from './world/coach2Scene';
import { buildCorridorScene, type CorridorScene } from './world/corridorScene';
import type { FrontageData } from './world/frontagePlan';
import { buildStreetscape } from './world/streetscape';
import { createMetroTrainKit } from './world/metroTrain';
import { fetchPeopleEarly } from './world/passengers';
import { buildTrain } from './world/train';
import { buildScenerySteps, type OsmCorridorData } from './world/scenery';
import { buildRailwaySteps, loadRailwayData } from './world/railway';
import { loadGeoLayers } from './world/geoLayers';
import { LINKED_TRIPS, STORAGE_PREFS_KEY, type Home } from './home';
import { fetchKochiLiveWeather, type LiveWeatherInfo } from './world/weatherApi';
import { createFireworkSound } from './audio/fireworkSound';
import { createRaceSound } from './audio/raceSound';
import { CabControls } from './ui/cabControls';
import { HudController, type HudCallbacks, type HudUpdateData } from './ui/hud';
import { TouchControls } from './ui/touchControls';
import { PHONE, PhoneStage, viewPoint, viewSize } from './phone';
import { inFront, SteadyFrames } from './world/steadyFrames';
import { buildHighway } from './world/nh544';
import { buildJunction } from './world/edappallyRoads';
import { kerbAt } from './world/roadPlan';
import { buildNorthRoad, loadNorthData } from './world/northRoad';
import { buildPeriyar } from './world/periyar';
import { buildApproachPlanes, type ApproachPlanesSystem } from './world/approachPlanes';
import { kaniyampuzha } from './world/kaniyampuzha';
import { properCase } from './ui/launchOverlay';
import type { RideView } from './ui/rideLoader';
import { SettingsDrawer } from './ui/settingsDrawer';
import { MapModal } from './ui/mapModal';
import { SatelliteMapModal } from './ui/satelliteMapModal';
import { RouteCard, type RouteCardState } from './ui/routeCard';
import { YardGuide } from './ui/yardGuide';
import { ALUVA_CROSSOVER, PINK_CENTRE, TRIPUNITHURA_CROSSOVER, pinkGroundAt } from './sim/pinkLine';
import { TrainKey } from './sim/trainKey';
import { DWELL_SEC, POINTS_SEC, endTripAt, standingAt, toNonStopStations, type JlnLine, type StartedTrip, type Trip } from './sim/trips';
import { buildAirportWorld, cutTrenches, darknessAt, groundOpenings, type AirportWorld } from './world/airportWorld';
import { airportTunnel, type TunnelTrack } from './world/tunnelCamera';
import { buildAirportScenery, type AirportScenery } from './world/airportScenery';
import { buildPinkGround } from './world/pinkGround';
import { buildPinkViaduct } from './world/pinkViaduct';
import { buildPinkScenery } from './world/pinkScenery';
import { blueDistance } from './world/pinkPlan';
import { PINK_FLYOVER_C } from './world/pinkRoad';
import { buildSlowTrain, type SlowTrain } from './world/slowTrain';
import { buildStationSmoke, type StationSmoke } from './world/stationSmoke';
import { BLADE_M } from './world/switchPoints';
import { ChallengeController } from './challenges/controller';
import { IntercomVoice } from './audio/intercom';
import { Coach2Rules, VOICE_LINES } from './challenges/rules/coach2';
import { GreyMorningRules } from './challenges/rules/greyMorning';
import { CorridorRules } from './challenges/rules/corridor';
import { DIWALI } from './challenges/rules/diwali';
import { FirstTrainRules } from './challenges/rules/firsttrain';
import { FriendRace } from './challenges/friendRace';
import { GhostBook } from './challenges/ghost';
import { NoPowerRules, emergencyLight } from './challenges/rules/nopower';
import { RaceRules, bendsOf, startLights } from './challenges/rules/race';
import { TeaRules } from './challenges/rules/tea';
import type { CallKey, ChallengeId, RulesContext, SkyState, StoryShot, TrainTrouble } from './challenges/types';
import { challenge } from './challenges/registry';
import { reducedMotion } from './ui/challengeKit';
import { DiwaliBar } from './ui/diwaliBar';
import { openNote } from './ui/challengesTab';
import { TripResult } from './ui/tripResult';
import { FIRST_DRIVE, LESSON_SEC, RETRY_M, RETRY_MS, lessonZone, type DriveView } from './onboarding/coach';
import { FinishCard } from './onboarding/finishCard';
import { FreeTripCards } from './ui/freeTripCards';
import { FirstDrive, type Spot } from './onboarding/firstDrive';
import type { Box } from './onboarding/placeCard';
import { Rewind } from './onboarding/rewind';
import { Trail } from './onboarding/trail';
import { boxOfElements, boxOfObjects } from './onboarding/screenBox';
import { useUpFreeTrip } from './progress/freeTrip';
import { levelInfo } from './progress/levels';
import { lastOpen, nextTrip } from './progress/nextTrip';
import { browserStorage } from './progress/store';
import type { TripPoints } from './progress/store';
import { RED_NEAR_M, RandomReds } from './sim/randomReds';
import { homeSignals, layStationPoints } from './sim/stationPoints';
import { YardInterlocking, muttomCrossover, smooth01, spurStartS, stopAtRed } from './sim/yardRoute';
import type { TripPick } from './sim/tripPick';
import { isNight, isRain, rainOf, reachInSmoke, wetnessIn } from './sim/weather';

const STORAGE_BEST_KEY = 'kochi_metro_best_pct_v1';

/** Best scores of these trips were kept by route name before trips could run between any two stations. */
const NAMED_TRIPS: Record<string, string> = {
  ALVA_KLMT: 'demo', ALVA_TRPT: 'full', TRPT_ALVA: 'return', JLSD_INFO: 'pink', INFO_JLSD: 'pinkReturn',
};

/** Two trains standing side by side, before a race. */
const STILL = { push: 0, liftAt: 3, shake: 0, flats: 0, sliding: false, lifting: false, sway: 0 };
const FRESH_TEA = { tea: 100, along: 0, across: 0, flow: 0, heat: 1 };

const DEFAULT_GRAPHICS: GraphicsSettings = {
  quality: 'balanced',
  powerSaver: false,
  maxFps: 60,
  detailPct: 100,
  shadows: true,
  autoResolution: true,
};

/** Builds the world behind the first screen, then runs the game in it. */
export async function startGame(home: Home): Promise<void> {
  const {
    loader, allStations, reversedStations, trainsets, forwardSpline, southboundSpline, northboundSpline, yardRoute, yardExit,
    pinkLine, pinkStations, airLine, airStations, rescueTrack, trips, prefs, pickRandomTrainset, qp, explicitWeather, sound,
    launch, medals, multiplayer, progress, loaderView,
  } = home;
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui-root') as HTMLElement;
  const phoneStage = PHONE ? new PhoneStage(document.getElementById('app') as HTMLElement) : null;

  const worldFiles = Promise.all([
    fetch('/data/osm_corridor.json').then((r) => (r.ok ? (r.json() as Promise<OsmCorridorData>) : null)).catch(() => null),
    loadGeoLayers(),
    loadRailwayData(),
    loadNorthData(),
    fetch('/data/frontage.json').then((r) => (r.ok ? (r.json() as Promise<FrontageData>) : null)).catch(() => null),
  ]);
  // The largest download. It comes right after the files that the building of the world waits for, not among them.
  void worldFiles.then(fetchPeopleEarly);
  const yardSignals = { yard: new YardInterlocking(yardRoute), yardOut: new YardInterlocking(yardExit.signals) };
  /** Its route starts further back than the ordinary one, so the yard is at higher chainages. */
  const rescueToYard = yardRoute.stopS - rescueTrack.stopS;

  let trip: Trip = trips.standard('demo');
  let activeSpline: TrackSpline = trip.spline;
  /** Signals of the yard run the train is on; null on every other trip. */
  const yardLocking = (): YardInterlocking | null =>
    trip.scope === 'yard' || trip.scope === 'yardOut' ? yardSignals[trip.scope] : null;
  /** Position on the forward Blue Line that everything placed along it is keyed by. */
  const toWorldS = (s: number): number => trip.blueS(s);
  /** Chainage on the pink line, also for a Blue Line train passing the junction; far away otherwise. */
  const toPinkC = (s: number): number => {
    if (trip.pinkC) return trip.pinkC(s);
    const c = pinkLine.c0S - toWorldS(s);
    return c > 2500 || c < -4000 ? -1e6 : Math.min(500, c);
  };

  let currentGraphics: GraphicsSettings = {
    ...DEFAULT_GRAPHICS,
    ...(prefs.graphics ?? {}),
  };

  // Runtime state — assign a random official Kochi Metro river trainset per ride!
  let currentTrainset: TrainsetInfo = home.trainset;
  let currentWeather: WeatherMode = home.chosen.weather;
  /** The player's own choice, kept while a challenge shows another. */
  let ownWeather: WeatherMode = currentWeather;
  let userOverrodeWeather = home.chosen.weatherPicked;
  let currentMode: GameMode = 'drive';
  /** The trip that Run Again repeats. */
  let currentPick: TripPick = home.chosen.trip;
  let cameraMode: CameraMode = 'chase';
  let inLaunch = true;
  let runFinished = false;
  let isPaused = false;
  /** Moves the camera instead of the usual views: story shots and the challenges page. */
  let director: ((camera: THREE.PerspectiveCamera, dt: number) => void) | null = null;
  /** A story shot from the driver's seat. */
  let stageCab = false;
  /** Speed of the train in a story shot. */
  let stageMs = 0;
  /** Diwali Sky: its world, made when first needed, and where the ride is watched from. */
  let diwali: DiwaliScene | null = null;
  let diwaliView: DiwaliView | null = null;
  /** The story shows the glass of tea on the desk. */
  let stageTea = false;

  /** The world stands and has been drawn once. Until then only the first screen may be used. */
  let worldReady = false;
  let worldDone!: () => void;
  const world = new Promise<void>((done) => (worldDone = done));
  /** The loader is up, and nothing in the game moves. */
  let settingUp = false;

  // Active station list (Demo = Aluva -> Kalamassery Town, 6 stations; Full = all 25 stations)
  let activeStations: StationData[] = trip.stations;
  let targetStationIdx = 1; // Aluva is index 0, first target is Pulinchodu (index 1)
  let scoredStationIndices = new Set<number>();
  let stationScores: StationScore[] = [];
  let segAtpStartCount = 0;
  let segEbStartCount = 0;
  /** The autopilot has driven on the last stretch before the stop ahead, and the stops that it has made. */
  let autoDriven = false;
  const autoStops = new Set<string>();
  let manualNotch: Notch = 0;
  let announcedApproachIdx = -1;
  let announcedDoorsOpenIdx = -1;
  let whistledArrivalIdx = -1;
  let dwellCountdown: number | null = null;
  let dwellElapsed = 0;
  let signalClearTimer = 0; // Realistic 1.4s RED -> GREEN starter signal release delay after doors close!
  let awaitingSignalGreen = false;
  /** Signals that are red by chance on an ordinary trip. */
  const reds = new RandomReds();
  const homes = homeSignals(allStations);
  /** The starter signal is one of them. */
  let heldByChance = false;
  let protecting = false;
  let doorClosingAnnouncing = false;
  let finishDoorClosing: (() => void) | null = null;
  /** What the player picked for this trip, to run at between stops; `gameSpeed` is what holds now. */
  let chosenSpeed: GameSpeed = 1;
  /** Seconds of the world to a second of the player, on its way to `gameSpeed`. */
  let pace = 1;
  /** Seconds until the points have moved and locked; the starter signal stays at red until then. */
  let pointsLeft = 0;
  /** Position of the points at JLN Stadium: 0 for Aluva, 1 for Infopark. */
  let pointsPos = 0;
  /** Non-stop line selection queued before reaching the shared Blue/Pink overlap at JLN. */
  let queuedJlnLine: JlnLine | null = null;
  const pinkOverlapMaxWorldS = pinkLine.out.blueS(0) - 5;
  /** The trip is timed from the signal clearing, not from the points starting to move. */
  let clockFromGreen = false;
  let pendingDoorOpenTimer = 0;
  let pendingDoorCloseTimer = 0;
  let elapsedRenderSec = 0;
  /** The same for the player, whatever the speed of the game: for the driver's head and the redrawing of screens. */
  let elapsedPlayerSec = 0;
  const steps = new StepClock();
  /** Nose of the train one physics step ago, for drawing between steps. */
  let prevSimS = 0;
  /** On the airport line: where the trip runs below the street, for the views from outside. */
  let tunnelFor: { trip: Trip; track?: TunnelTrack } | undefined;
  const tunnel = (): TunnelTrack | undefined => {
    if (tunnelFor?.trip !== trip) tunnelFor = { trip, track: trip.airC && airportTunnel(airLine, trip.spline, trip.airC, trip.scope === 'airport') };
    return tunnelFor.track;
  };

  // Core simulation engines
  const cbtc = new CbtcController();
  const ato = new AtoController();
  let sim: PhysicsState = createInitialPhysicsState(allStations[0].s);
  const trainKey = new TrainKey();

  /** Covers the screen with the loader until the world stands and `begin` has done its work. */
  async function behindLoader(view: RideView, begin: () => void | Promise<void>): Promise<void> {
    if (settingUp) return;
    settingUp = true;
    try {
      await loader.show(view);
      await world;
      loader.progress(0.85);
      fitScreen();
      await begin();
      await loader.arrive();
    } catch (err) {
      console.error(err);
      loader.fail();
      return;
    }
    fitScreen();
    lastFrameMs = performance.now();
    steps.reset();
    settingUp = false;
    // Two frames of the game behind it first, so that it lifts on a moving picture
    requestAnimationFrame(() => requestAnimationFrame(() => loader.lift()));
  }

  /** For what else can be opened from the first screen: at once if the world stands, else after the loader. */
  function whenReady(action: () => void): void {
    if (worldReady && !settingUp) action();
    else void behindLoader(loaderView(), action);
  }

  /** A trip picked on the first screen or on its map. Call from a click, for the sound and a phone's full screen. */
  function startRide(mode: GameMode, pick: TripPick): Promise<void> {
    if (settingUp || !progress.opensTrip(pick)) return Promise.resolve();
    sound.unlock();
    phoneStage?.enter();
    phoneStage?.sync();
    return behindLoader(loaderView(pick), async () => {
      startTrip(mode, pick);
      await sceneryLoaded();
      await drawFirst();
    });
  }

  // A phone may turn while the loader is up and no frames are drawn yet
  window.addEventListener('resize', () => {
    if (settingUp) phoneStage?.sync();
  });

  home.connect({
    onChangeWeather: (w) => {
      if (worldReady) return applyWeatherAll(w);
      // The world is given this weather once it stands
      home.chosen.weather = ownWeather = currentWeather = w;
      userOverrodeWeather = true;
      savePrefs();
    },
    onChangeNonStop: (nonStop) => {
      currentPick = { ...currentPick, nonStop };
    },
    onStart: (pick) => void startRide('drive', pick),
    firstDrive: () => void startFirstDrive(),
    onOpenMap: () => whenReady(() => openMap()),
    openChallenges: () => whenReady(() => challenges.openPage()),
    makeRoom: () => whenReady(() => friendRace.make()),
    joinRoom: (code) => whenReady(() => friendRace.join(code)),
  });
  const { roomCode } = home;
  if (roomCode !== null) void behindLoader({ ...loaderView({ from: 'MACE', to: 'VYTL' }), train: undefined }, () => friendRace.join(roomCode));
  else if (home.linked) void startFromLink();

  /** Counts the work towards the world; `share` is what is done after a step. */
  let done = 0;
  const reached = (share: number): Promise<void> => {
    loader.progress((done = share));
    return breathe();
  };
  /** Runs a long step in slices, creeping towards the share that it will have reached. */
  const sliced = async <T,>(share: number, job: Generator<void, T>): Promise<T> => {
    const made = await inSlices(job, () => loader.progress((done += (share - done) * 0.02)));
    await reached(share);
    return made;
  };

  const [osmData, geoLayers, railwayData, northData, frontageData] = await worldFiles;
  await reached(0.05);

  // 3D World
  const rig = createSceneRig(canvas);
  await breathe();
  osmData?.waters.push(kaniyampuzha(forwardSpline));
  // The highway past Aluva and the river it crosses
  const northRoad = northData ? buildNorthRoad(forwardSpline, northData) : null;
  const periyar = northRoad ? buildPeriyar(northRoad, forwardSpline, osmData) : null;
  await breathe();
  const roadData = northRoad ? northRoad.withMap(osmData) : osmData;
  const mapData = roadData && buildJunction(forwardSpline).withMap(buildHighway(forwardSpline).withMap(roadData));
  const pinkGround = buildPinkGround(blueDistance(forwardSpline));
  const airOpenings = groundOpenings(airLine);
  const airGroundPts = Array.from({ length: Math.ceil(airLine.endC / 40) + 1 }, (_, i) => {
    const p = airLine.pointAt(Math.min(airLine.endC, i * 40));
    return [p.x, p.z] as const;
  });
  const corridorGround = {
    patch: pinkGround.patch,
    shape: (x: number, z: number, height: number, blueM: number): number => {
      const h = pinkGround.shape(x, z, height, blueM);
      if (blueM < 280) return h;
      let d2 = Infinity;
      for (const [ax, az] of airGroundPts) d2 = Math.min(d2, (x - ax) ** 2 + (z - az) ** 2);
      const dAir = Math.sqrt(d2);
      const limit = x > 3400 ? 1500 : 1050;
      const inner = x > 3400 ? 950 : 480;
      if (dAir >= limit) return h;
      const flat = smooth01((dAir - inner) / (limit - inner));
      const own = smooth01((blueM - 280) / 180);
      const target = -0.04 * (1 - flat) + h * flat;
      return h + (target - h) * own;
    },
  };
  await breathe();
  if (geoLayers) {
    rig.attachTerrain(
      geoLayers,
      northRoad?.line ?? forwardSpline,
      (mat) => {
        periyar?.cut(mat);
        cutTrenches(mat, airOpenings);
      },
      corridorGround
    );
  }
  await reached(0.08);
  const viaduct = buildViaduct(forwardSpline, allStations, [
    { ...ALUVA_CROSSOVER, path: trips.crossovers.fromAluva },
    { ...muttomCrossover(yardRoute), path: trips.crossovers.muttom },
    ...layStationPoints(southboundSpline, allStations),
    {
      ...TRIPUNITHURA_CROSSOVER,
      path: {
        sampleAt: (s) => {
          const p = trips.crossovers.fromTripunithura.sampleAt(forwardSpline.totalLengthM - s);
          return { ...p, tx: -p.tx, ty: -p.ty, tz: -p.tz, rx: -p.rx, rz: -p.rz };
        },
      },
    },
  ], { from: pinkLine.toeS - BLADE_M, to: pinkLine.toeS }, [
    // Where the two tracks of the Pink Line leave, and the one to the yard: all against the chainage
    { s: pinkLine.toeS, side: 1, way: -1 },
    { s: pinkLine.toeS, side: -1, way: -1 },
    { s: yardRoute.worldS(spurStartS(forwardSpline, yardRoute)), side: -1, way: -1 },
  ]);
  await breathe();
  const pinkViaduct = buildPinkViaduct(pinkLine, forwardSpline, pinkStations, viaduct.materials);
  await reached(0.1);
  const stations3d = await sliced(0.2, buildStationsSteps(forwardSpline, allStations, {
    // Past the lanes beside the flyover at Edappally
    hallOut: (s, side) => Math.max(HALL_OUT_M, kerbAt(s, side) + 2.4),
  }));
  const pinkStations3d = await sliced(0.24, buildStationsSteps(pinkLine.axis.spline, pinkStations, {
    groundAt: (s) => pinkGroundAt(pinkLine.axis.cAt(s)),
    ends: { up: pinkStations[pinkStations.length - 1], down: pinkLine.axis.stations[0] },
    lamps: stations3d.lamps,
    openBelow: { code: pinkStations.find((st) => Math.abs(pinkLine.axis.cAt(st.s) - PINK_FLYOVER_C) < 5)?.code ?? '', hallShift: 13 },
  }));
  const passengersReady = Promise.all([stations3d.loadPassengers(), pinkStations3d.loadPassengers()])
    .catch((err) => console.warn('Passengers could not be loaded; platforms stay empty', err));
  const trainKit = createMetroTrainKit();
  const depot3d = await sliced(0.27, buildMuttomDepotSteps(forwardSpline, yardRoute, { railway: !railwayData, trains: trainKit, track: viaduct.materials, exit: yardExit }));
  const terrainAt = (x: number, z: number): number => {
    if (!geoLayers) return 0;
    let d2 = Infinity;
    for (let s = 0; s <= forwardSpline.totalLengthM; s += 100) {
      const p = forwardSpline.sampleAt(s);
      d2 = Math.min(d2, (p.x - x) ** 2 + (p.z - z) ** 2);
    }
    return Math.max(0, geoLayers.groundHeight(x, z, Math.sqrt(d2)));
  };
  await breathe();
  const landmarks = buildCorridorLandmarks(forwardSpline, terrainAt);
  await breathe();
  const street = buildStreetscape(forwardSpline, allStations, { noAds: !!frontageData });
  await reached(0.3);
  const railway = railwayData ? await sliced(0.4, buildRailwaySteps(railwayData, forwardSpline, terrainAt)) : null;
  void passengersReady.then(() => {
    const riders = stations3d.riders();
    if (!riders) return;
    trainKit.setRiders(riders.make, riders.material, riders.masks);
    landmarks.addDiners(riders.make, riders.material);
  });
  const train3d = buildTrain(currentTrainset, trainKit);
  train3d.cab.prepare(rig.renderer);
  // The cab works without its driver, should the file not come
  const driverSeated = train3d.cab.seatDriver().catch((err: unknown) => console.warn('No driver in the cab:', err));
  await reached(0.41);
  const scenery = await sliced(0.6, buildScenerySteps(
    forwardSpline,
    osmData,
    geoLayers,
    [...landmarks.exclusionZones, ...depot3d.exclusionZones, ...pinkViaduct.exclusionZones],
    allStations,
    trainKit,
    (x, z, margin) => !!railway?.isNear(x, z, margin) || pinkViaduct.isNear(x, z, margin),
    street,
    railwayData,
    northRoad && periyar ? { road: northRoad, periyar } : null,
    frontageData
  ));
  const pinkScenery = buildPinkScenery({
    blue: forwardSpline, stations: pinkStations, cAt: pinkLine.axis.cAt, heightAt: pinkGround.heightAt,
    sampleLandCover: geoLayers?.sampleLandCover, kit: scenery.kit, dataUrl: `${import.meta.env.BASE_URL}data/pink_corridor.json`,
    frontageUrl: `${import.meta.env.BASE_URL}data/pink_frontage.json`,
  });
  viaduct.openWalls([depot3d.wallOpening, ...pinkViaduct.wallOpenings]);
  depot3d.fitIntoWorld(rig.scene, viaduct.group);
  pinkViaduct.openViaduct(viaduct.group, 0, forwardSpline.totalLengthM);
  viaduct.onChunkBuilt(function* (piece, from, to) {
    yield* depot3d.openViaductSteps(piece, from, to);
    yield* pinkViaduct.openViaductSteps(piece, from, to);
  });
  rig.scene.add(
    rig.camera,
    viaduct.group,
    stations3d.group,
    pinkViaduct.group,
    pinkStations3d.group,
    pinkScenery.group,
    depot3d.group,
    landmarks.group,
    street.group,
    scenery.group,
    ...(railway ? [railway.group] : []),
    ...(periyar?.groups ?? []),
    train3d.group
  );
  await reached(0.62);

  let airWorld: AirportWorld | null = null;
  let airPlanes: ApproachPlanesSystem | null = null;
  function airportWorld(): AirportWorld {
    if (!airWorld) {
      airWorld = buildAirportWorld(airLine, viaduct.materials, stations3d.lamps, northRoad);
      airWorld.setWeather(currentWeather);
      airWorld.setKit(smallThings());
      airPlanes = buildApproachPlanes();
      airPlanes.setWeather(currentWeather);
      rig.scene.add(airPlanes.group);
      void airWorld.stations.loadPassengers().catch((err) => console.warn('Airport passengers skipped', err));
      rig.scene.add(airWorld.group);
    }
    return airWorld;
  }

  let airScenery: AirportScenery | null = null;
  function airportScenery(): AirportScenery {
    if (!airScenery) {
      airScenery = buildAirportScenery({
        line: airLine,
        blue: forwardSpline,
        sampleLandCover: geoLayers?.sampleLandCover,
        cutGround: periyar?.cut,
        kit: scenery.kit,
        dataUrl: `${import.meta.env.BASE_URL}data/airport_corridor.json`,
        frontageUrl: `${import.meta.env.BASE_URL}data/airport_frontage.json`,
      });
      airScenery.setWeather(currentWeather);
      rig.scene.add(airScenery.group);
    }
    return airScenery;
  }

  /** All that can stand between an outside view and the train. What the train runs on itself is left out. */
  const clearView = new ClearView(() => ({
    shown: [
      landmarks.group, street.group, scenery.group, depot3d.group, pinkScenery.group,
      ...(trip.pinkC ? [viaduct.group] : [pinkViaduct.group]),
      ...(airScenery ? [airScenery.group] : []),
    ],
    always: [...stations3d.group.children, ...pinkStations3d.group.children, ...(airWorld?.stations.group.children ?? [])],
  }));

  let liveWeather: LiveWeatherInfo | null = null;

  const steady = new SteadyFrames();

  /** Whether the small things on the decks are drawn. */
  const smallThings = (): boolean => !currentGraphics.powerSaver && currentGraphics.quality !== 'performance';

  function applyGraphicsAll(g: GraphicsSettings): void {
    currentGraphics = { ...g };
    steady.reset();
    rig.setResolution(1);
    rig.applyGraphics(currentGraphics);
    for (const part of [viaduct, pinkViaduct, depot3d, airWorld]) part?.setKit(smallThings());
    const effChunkRadius = currentGraphics.powerSaver
      ? 2
      : Math.max(2, Math.min(4, Math.round((currentGraphics.detailPct / 100) * 3)));
    scenery.setChunkRadius(effChunkRadius);
    pinkScenery.setChunkRadius(effChunkRadius);
    diwali?.setQuality(currentGraphics);
    savePrefs();
  }
  applyGraphicsAll(currentGraphics);

  function savePrefs(): void {
    try {
      localStorage.setItem(
        STORAGE_PREFS_KEY,
        JSON.stringify({
          weather: ownWeather,
          paMode: sound.langMode,
          graphics: currentGraphics,
          muted: sound.isMuted,
        })
      );
    } catch {
      // ignore storage errors
    }
  }

  /** The key and the buttons all come here, so that the choice is kept for the next visit. */
  function toggleMute(): void {
    sound.setMuted(!sound.isMuted);
    if (sound.isMuted) finishDoorClosing?.();
    savePrefs();
  }

  /** `live` is set when the weather comes from outside rather than from the player. */
  function applyWeatherAll(w: WeatherMode, live?: LiveWeatherInfo): void {
    ownWeather = w;
    // A challenge sets its own weather; this one waits until it is left
    if (!challenges.engaged && !(live && firstDrive.on)) showWeather(w, live);
    launch.setWeather(w);
    if (live) return;
    userOverrodeWeather = true;
    savePrefs();
  }

  let wetShown = 0;
  /** Everything along the Blue Line, from dry at 0 to soaked at 1. */
  function dressWorld(wet: number): void {
    wetShown = wet;
    for (const part of [viaduct, stations3d, pinkStations3d, landmarks, street, trainKit, scenery, pinkScenery, railway]) part?.setWeather(currentWeather, wet);
  }

  /** Changes the weather in the world without making it the player's choice. */
  function showWeather(w: WeatherMode, live?: LiveWeatherInfo): void {
    currentWeather = w;
    if (live) rig.applyLiveWeather(live);
    else rig.applyWeather(w);
    dressWorld(rainOf(w));
    depot3d.setWeather(w);
    airWorld?.setWeather(w);
    airScenery?.setWeather(w);
    rescueScene?.setWeather(w);
    periyar?.setWeather(w);
    airPlanes?.setWeather(w);
    train3d.setWeather(w);
    settings.syncState(currentWeather, cameraMode, currentTrainset);
  }

  /** Short trips do not wait out the full time at each platform. */
  function getDwellSec(): number {
    if (challenges.playing) return challenges.rules!.dwellSec(rulesContext());
    return activeStations.length <= 6 ? 10 : DWELL_SEC;
  }

  function resetRun(mode: GameMode, pick: TripPick, reassignTrainset = true): void {
    const next = trips.between(pick.from, pick.to, Boolean(pick.nonStop));
    if (!next) return;
    challengeEmpty = false;
    challengeBrakeFactor = undefined;
    shotSightM = null;
    if (reassignTrainset) {
      currentTrainset = pickRandomTrainset(currentTrainset.id);
      train3d.setTrainset(currentTrainset);
      launch.setAssignedTrainset(currentTrainset);
    }
    currentMode = mode;
    currentPick = pick;
    chosenSpeed = pace = 1;
    beginTrip({ trip: next, s: next.stations[0].s, targetIdx: 1 });
    cameraMode = mode === 'ato' ? 'chase' : 'cab';
    settings.syncState(currentWeather, cameraMode, currentTrainset);
    // The line has to be set before a train leaves JLN Stadium for Infopark, and the points before one leaves for or from the yard
    if ((trips.jlnIndex(trip) === 0 && trips.lineAtJln(trip) === 'pink') || yardLocking()) {
      clockFromGreen = true;
      holdForPoints();
    }
  }

  /** Keeps the starter signal at red while points move. */
  function holdForPoints(): void {
    pointsLeft = POINTS_SEC;
    awaitingSignalGreen = true;
    signalClearTimer = 0;
  }

  /** Puts the train on a new trip, standing where the last one left it or at a station. */
  function beginTrip(start: StartedTrip): void {
    trip = start.trip;
    trainKey.begin(start);
    activeSpline = trip.spline;
    activeStations = trip.stations;
    yardLocking()?.reset();
    sim = createInitialPhysicsState(start.s);
    rig.cutCamera();
    prevSimS = sim.s;
    targetStationIdx = Math.min(activeStations.length - 1, start.targetIdx);
    scoredStationIndices.clear();
    stationScores = [];
    cbtc.reset();
    ato.reset();
    segAtpStartCount = 0;
    segEbStartCount = 0;
    autoDriven = false;
    autoStops.clear();
    manualNotch = 0;
    announcedApproachIdx = -1;
    announcedDoorsOpenIdx = -1;
    whistledArrivalIdx = -1;
    dwellCountdown = null;
    dwellElapsed = 0;
    signalClearTimer = 0;
    awaitingSignalGreen = false;
    reds.reset();
    heldByChance = false;
    doorClosingAnnouncing = false;
    finishDoorClosing = null;
    pendingDoorOpenTimer = 0;
    pendingDoorCloseTimer = 0;
    runFinished = false;
    pointsLeft = 0;
    pointsPos = 0;
    queuedJlnLine = null;
    clockFromGreen = false;
    scenery.setKeepOut(trip.keepOut ?? null);
    hud.hideRunSummary();
    tripResult.hide();
    buildRound(sim.s);
    pinkViaduct.update(toPinkC(sim.s), 8);
    if (trip.pinkC) {
      void pinkScenery.load();
      buildPinkRound();
    }
    const onAir = !!trip.airC;
    landmarks.setAluvaOpen(onAir);
    viaduct.setNorthOpen(onAir);
    if (onAir) {
      const w = airportWorld();
      w.group.visible = true;
      w.update(trip.airC!(sim.s), 8);
      const sc = airportScenery();
      sc.group.visible = true;
      void sc.load().then(() => {
        if (trip.airC) sc.prewarm(trip.airC(sim.s), rig.camera);
      });
    } else {
      if (airWorld) airWorld.group.visible = false;
      if (airScenery) airScenery.group.visible = false;
    }
    rig.setTunnelDarkness(0);
    sound.clearPaQueue();
    sound.unlock();
  }

  /** A train that has just changed cabs in the turnback is empty until its first stop. */
  function tripService(): ServiceState {
    if (challengeEmpty) return { riders: false, boarding: false };
    if (trip.positioning && targetStationIdx === 0) return { riders: false, boarding: true };
    return serviceAt(activeStations, targetStationIdx);
  }

  /** Standing at JLN Stadium on the track towards Aluva, or approaching the junction in non-stop mode. */
  function canChooseLine(): boolean {
    // A challenge sets its own way
    if (challenges.engaged || freeCards || inLaunch || runFinished || !trip.north || trip.scope === 'yard' || trip.airC || !progress.opensStation('INFO')) return false;
    if (currentPick.nonStop) {
      const w = toWorldS(sim.s);
      return !trip.pinkC ? w <= pinkLine.toeS + 1400 && w > pinkLine.toeS + 5 : w > pinkLine.toeS + 5;
    }
    const j = trips.jlnIndex(trip);
    if (j < 0) return false;
    // Not before the train has made its stop here
    const called = targetStationIdx === j + 1 || (targetStationIdx === j && scoredStationIndices.has(j));
    return called && standingAt(activeStations[j], sim.s, sim.speedMs);
  }

  function applyNonStopLineSwitch(line: JlnLine): void {
    const start = trips.switchLineNonStop(trip, line, sim.s);
    trip = start.trip;
    activeSpline = trip.spline;
    activeStations = trip.stations;
    sim.s = start.s;
    prevSimS = start.s;
    targetStationIdx = start.targetIdx;
    // Whatever was being said is about the other line
    sound.clearPaQueue();
    if (tripService().riders) sound.triggerAnnouncement('next', activeStations[targetStationIdx], 'left');
  }

  function chooseLine(line: JlnLine): void {
    const currentChoice = queuedJlnLine ?? trips.lineAtJln(trip);
    if (!canChooseLine() || line === currentChoice) return;
    if (currentPick.nonStop) {
      const w = toWorldS(sim.s);
      if (w > pinkOverlapMaxWorldS) {
        queuedJlnLine = line;
      } else {
        queuedJlnLine = null;
        applyNonStopLineSwitch(line);
      }
      pointsLeft = POINTS_SEC;
      sound.unlock();
      sound.playNotchClick();
      return;
    }
    const atPlatform = targetStationIdx;
    const start = trips.changeLine(trip, line, sim.s);
    trip = start.trip;
    activeSpline = trip.spline;
    activeStations = trip.stations;
    sim.s = start.s;
    prevSimS = start.s;
    targetStationIdx = atPlatform;
    if (sim.doorTarget === 0 && !sim.doorsOpen && pendingDoorOpenTimer <= 0) holdForPoints();
    else pointsLeft = POINTS_SEC;
    sound.unlock();
    sound.playNotchClick();
    sound.clearPaQueue();
  }

  const isOpen = (code: string): boolean => progress.opensStation(code);
  const blueLine = allStations.map((st) => st.code);
  const lines = [blueLine, ['JLSD', ...pinkStations.map((st) => st.code)], ['ALVA', ...airStations.map((st) => st.code)]];

  /** Where a train that has changed track goes from here, as far as the line is open; null if it cannot change. */
  function changeEnd(): string | null {
    if (!trips.trackChangeAt(trip)) return null;
    const { code } = trip.stations[trip.stations.length - 1];
    return code === 'ALVA' ? lastOpen(blueLine, 'ALVA', true, isOpen) : code === 'INFO' ? 'JLSD' : 'ALVA';
  }

  /** From the end of a trip, over the crossover to the other track and off the other way. */
  function changeTrack(): void {
    const change = trips.trackChangeAt(trip);
    const end = changeEnd();
    if (!change || !end) return;
    const start = change.start(sim.s);
    start.trip = endTripAt(start.trip, end);
    if (currentPick.nonStop && start.trip.stations.length > 2) {
      start.trip.routeStations = start.trip.stations;
      start.trip.stations = toNonStopStations(start.trip.stations, 0);
      start.targetIdx = 1;
    }
    chosenSpeed = pace = 1;
    beginTrip(start);
    // Run Again repeats the new trip; a move into the turnback still belongs to the last one
    const last = activeStations[activeStations.length - 1];
    if (!last.isTurnback) currentPick = { from: activeStations[0].code, to: last.code, nonStop: currentPick.nonStop };
    clockFromGreen = true;
    holdForPoints();
  }

  /** What the route card shows, if there is anything to set or to know. */
  function routeCardState(): RouteCardState | null {
    // The yard runs have a card of their own
    if (inLaunch || runFinished || yardLocking()) return null;
    const moving = pointsLeft > 0;
    if (canChooseLine()) {
      const choice = queuedJlnLine ?? trips.lineAtJln(trip);
      return { text: choice === 'pink' ? 'Pink Line to Infopark' : 'Blue Line to Aluva', moving, choice };
    }
    if (trip.crossing && sim.s < trip.crossing.clearS) return { text: trip.crossing.text, moving, choice: null };
    return null;
  }

  /** Says so when a challenge is seen from the driver's seat only. */
  function cabOnly(): boolean {
    if (!challenges.cabOnly) return false;
    challenges.say('This challenge is played from the cab.');
    return true;
  }

  function cycleCamera(): void {
    if (cabOnly()) return;
    if (diwaliView) return setDiwaliView(VIEWS[(VIEWS.indexOf(diwaliView) + 1) % VIEWS.length]);
    const order: CameraMode[] = ['cab', 'chase', 'trackside'];
    cameraMode = order[(order.indexOf(cameraMode) + 1) % order.length];
    settings.syncState(currentWeather, cameraMode, currentTrainset);
  }

  function openDoorsSynced(st: StationData | undefined): void {
    if (sim.speedMs > 0.25 || sim.doorTarget === 1 || pendingDoorOpenTimer > 0) return;
    if (st?.isYard) {
      // No platform in the yard: the doors stay shut and the train is secured
      if (Math.abs(sim.s - st.s) <= 45 && !scoredStationIndices.has(st.index)) {
        manualNotch = -3;
        if (st.isTurnback) {
          // The driver walks to the other cab and the train sets off back to the platform
          beginTrip(trips.fromTurnback(trip, sim.s));
          currentPick = LINKED_TRIPS[trip.scope];
          holdForPoints();
          return;
        }
        recordStationStop(st);
      }
      return;
    }
    pendingDoorCloseTimer = 0;
    if (st && Math.abs(sim.s - st.s) <= 45 && !scoredStationIndices.has(st.index)) {
      recordStationStop(st);
    }
    if (setDoorCommand(sim, true)) sound.playDoorSound();
  }

  function closeDoorsAndAdvance(st: StationData): void {
    if (doorClosingAnnouncing || pendingDoorCloseTimer > 0 || (sim.doorTarget === 0 && !sim.doorsOpen)) return;
    pendingDoorOpenTimer = 0;
    const rec = stationScores.find((r) => r.stationIndex === st.index);
    if (rec && rec.departureSec === undefined) {
      rec.departureSec = Math.round(sim.elapsedSec);
    }
    // Hold starter signal RED until announcement finishes and doors fully shut + 1.4s route clearance!
    awaitingSignalGreen = true;
    signalClearTimer = 1.4;
    const next = activeStations[st.index + 1];
    if (redsAllowed() && st.index > 0 && next && !st.isYard && !next.isYard && scoredStationIndices.has(st.index)) {
      const extraSec = reds.starter(st.code);
      signalClearTimer += extraSec;
      heldByChance = extraSec > 0;
      moveTimetable(extraSec, st.index + 1);
    }
    if (trip.positioning && st.index === 0) {
      // The trip itself starts with this departure
      trip.positioning = false;
      sim.elapsedSec = 0;
    }
    const shutDoors = (): void => {
      finishDoorClosing = null;
      doorClosingAnnouncing = false;
      if (setDoorCommand(sim, false)) sound.playDoorSound();
    };
    // In a challenge the clock is running, and it must not matter whether the sound is on
    if (challenges.playing) {
      shutDoors();
    } else if (tripService().boarding && sound.langMode !== 'off' && !sound.isMuted) {
      doorClosingAnnouncing = true;
      finishDoorClosing = shutDoors;
      sound.triggerAnnouncement('doors_closing', undefined, 'left', {
        onComplete: shutDoors,
      });
    } else {
      shutDoors();
    }
    if (
      targetStationIdx < activeStations.length - 1 &&
      scoredStationIndices.has(st.index)
    ) {
      headForNextStation();
    }
  }

  /** Only ordinary trips that stop on the way meet signals that are red by chance. */
  function redsAllowed(): boolean {
    return !inLaunch && !runFinished && !currentPick.nonStop && !challenges.engaged && !firstDrive.on && !yardLocking() && !trip.tow && !trip.positioning;
  }

  /** What a red signal costs is added to the booked times from this stop on, so that it costs no points. */
  function moveTimetable(sec: number, fromIdx: number): void {
    if (sec <= 0) return;
    activeStations = activeStations.map((st) => (st.index >= fromIdx ? { ...st, schedSec: st.schedSec + sec } : st));
    trip = { ...trip, stations: activeStations };
  }

  /** Metres to a signal ahead of points that is red, once the train is near it. */
  function redAheadM(): number | null {
    const sig = reds.redHome;
    const m = sig ? (sig.s - toWorldS(sim.s)) * (trip.north ? -1 : 1) : Infinity;
    return m > 0 && m <= RED_NEAR_M ? m : null;
  }

  function headForNextStation(): void {
    targetStationIdx += 1;
    sim.peakAbsJerkMs3 = 0;
    segAtpStartCount = cbtc.interventionCount;
    segEbStartCount = sim.ebCount;
    autoDriven = false;
    dwellCountdown = null;
    dwellElapsed = 0;
    const nextSt = activeStations[targetStationIdx];
    if (!inLaunch && !runFinished && tripService().riders) {
      sound.triggerAnnouncement('next', nextSt, 'left');
    }
  }

  /** The driver of a challenge keeps to its own speed, below what the signals allow. */
  function driverCbtc(c: CbtcStatus): CbtcStatus {
    const kmh = challenges.autoKmh;
    // The autopilot stays 3.2 km/h under what it is given
    return kmh ? { ...c, permittedSpeedKmh: Math.min(c.permittedSpeedKmh, kmh + 3.2) } : c;
  }

  /** With the protection switched off only the boards at the track are left. It may also just warn, and not brake. */
  function protection(c: CbtcStatus): CbtcStatus {
    if (challenges.noAutoBrake) return { ...c, interventionActive: false };
    if (!challenges.unprotected) return c;
    return { ...c, permittedSpeedKmh: c.staticLimitKmh, overspeedWarning: false, brakeSoon: false, interventionActive: false };
  }

  /** Grey Morning runs kilometres from the Blue Line and in smoke: nothing of what stands there is ever seen. */
  const farInSmoke = (): boolean => challenges.showing === 'greymorning' && trip.scope === 'pinkReturn';
  const blueWorld = [viaduct.group, scenery.group, depot3d.group, landmarks.group, street.group, ...(railway ? [railway.group] : []), ...(periyar?.groups ?? [])];

  /** How far the surroundings of the Pink Line have to be built, metres from the train. */
  function worldReachM(): number {
    if (!farInSmoke()) return Infinity;
    if (challenges.rules instanceof GreyMorningRules) return challenges.rules.worldM(rulesContext());
    return shotSky?.smoke === undefined ? Infinity : reachInSmoke(shotSky.sightM!, shotSky.smoke);
  }

  /** Builds the Blue Line and what stands along it round a place of this trip, where any of it can be seen. */
  function buildRound(s: number): void {
    if (farInSmoke()) return scenery.clear();
    for (let i = 0; i < 6; i++) scenery.update(toWorldS(s), 0, 0, trip.north);
    viaduct.update(toWorldS(s), 8);
  }

  /** The same for the Pink Line, all at once. */
  function buildPinkRound(): void {
    pinkScenery.setReach(worldReachM());
    pinkScenery.prewarm(toPinkC(sim.s), rig.camera);
  }

  /** The run as the rules of a challenge see it. */
  function rulesContext(): RulesContext {
    return {
      sim, stations: activeStations, targetIdx: targetStationIdx,
      called: scoredStationIndices.has(targetStationIdx), waiting: awaitingSignalGreen, switchedOff: !trainKey.on, protecting,
      bendM: activeSpline.bendAt(sim.s), limitKmh: activeSpline.limitAt(sim.s),
      // The view shakes by the same clock. Several steps may still be due before the next picture
      cabSec: elapsedPlayerSec - steps.left,
    };
  }

  /** Why the speed of the game cannot be changed now, if it cannot. */
  function speedLock(): string | null {
    if (challenges.live) return 'A race against a friend runs at normal speed.';
    return challenges.engaged ? 'Challenges run at normal speed.' : null;
  }

  /** The speed that the player picked, but only between stops: those are made at normal speed. */
  function gameSpeed(): GameSpeed {
    if (chosenSpeed === 1 || inLaunch || runFinished || speedLock()) return 1;
    const last = activeStations[targetStationIdx - 1];
    const next = activeStations[targetStationIdx];
    const between = !!next && cruising({
      sinceStopM: last ? sim.s - last.s : Infinity,
      toStopM: next.s - sim.s,
      speedMs: sim.speedMs,
      forward: sim.direction === 1,
      held: sim.doorsOpen || sim.doorTarget === 1 || doorClosingAnnouncing || awaitingSignalGreen || redAheadM() !== null,
    });
    return between ? chosenSpeed : 1;
  }

  function changeSpeed(): void {
    if (firstDrive.beforeFirstStop) return firstDrive.say('Normal speed for now. You can go faster after the first stop.');
    const why = speedLock();
    if (why) return challenges.say(why);
    chosenSpeed = nextSpeed(chosenSpeed);
  }

  /** Nothing on the desk answers before the key is turned. Says so, and points at the key. */
  function switchedOff(): boolean {
    if (trainKey.on) return false;
    sound.unlock();
    sound.playNotchClick();
    hud.nudgeKey();
    touch?.nudgeKey();
    return true;
  }

  function turnKey(): void {
    sound.unlock();
    if (!trainKey.turn()) return;
    sound.playTrainOn();
    train3d.cab.wake();
  }

  function toggleAto(): void {
    if (switchedOff()) return;
    if (challenges.playing && !challenges.autoKmh) return challenges.say('No autopilot in challenges.');
    if (firstDrive.beforeFirstStop) return firstDrive.say('This stop is yours. The autopilot comes after it.');
    currentMode = currentMode === 'ato' ? 'drive' : 'ato';
    if (currentMode === 'ato') ato.reset();
    else manualNotch = sim.notch;
  }

  function openMap(): void {
    if (challenges.playing) return challenges.say('The map is closed during a challenge.');
    const pose = activeSpline.sampleAt(sim.s);
    if (inLaunch) mapModal.open(pose);
    else satelliteMap.open(pose);
  }

  function toggleGameMap(): void {
    if (!satelliteMap.root.classList.contains('hidden')) {
      satelliteMap.close();
      setPaused(false);
    } else {
      openMap();
    }
  }

  function hornDown(): void {
    if (switchedOff()) return;
    if (!inLaunch && challenges.playing && challenges.rules instanceof FirstTrainRules) {
      sound.unlock();
      sound.playNotchClick();
      challenges.takesKey('horn', { ...rulesContext(), pointedAt: pointedHazard() });
      return;
    }
    sound.hornDown();
    if (!inLaunch) challenges.takesKey('horn', rulesContext());
  }

  /** A key of the intercom, where the challenge has one. */
  function pressCallKey(key: CallKey): boolean {
    if (inLaunch || isPaused || !challenges.press(key, rulesContext())) return false;
    sound.unlock();
    sound.playNotchClick();
    return true;
  }

  function toggleDoorsAction(): void {
    if (switchedOff()) return;
    sound.unlock();
    if (challenges.takesKey('doors', rulesContext())) return;
    if (sim.doorTarget === 1 && challenges.holdsDoors(rulesContext())) return;
    if (firstDrive.on && sim.doorTarget === 0 && sim.speedMs <= 0.25) {
      const off = Math.round(activeStations[targetStationIdx].s - sim.s);
      if (Math.abs(off) > 12) return firstDrive.say(off < 200 ? `Not yet. The board is still ${off} m ahead.` : 'The doors stay shut until we stand at the next station.');
    }
    if (sim.doorTarget === 0 && pendingDoorOpenTimer <= 0) {
      openDoorsSynced(activeStations[targetStationIdx]);
    } else {
      closeDoorsAndAdvance(activeStations[targetStationIdx]);
    }
  }

  function recordStationStop(st: StationData): void {
    scoredStationIndices.add(st.index);
    if (trip.positioning && st.index === 0) {
      sound.playArrivalChime();
      dwellElapsed = 0;
      dwellCountdown = getDwellSec();
      return;
    }
    if (challenges.playing) {
      sound.playArrivalChime();
      dwellElapsed = 0;
      dwellCountdown = getDwellSec();
      return;
    }
    const sc = scoreStationStop({
      station: st,
      stopPosM: sim.s,
      arrivalSec: sim.elapsedSec,
      peakAbsJerkMs3: sim.peakAbsJerkMs3,
      atpInterventionsThisSeg: Math.max(0, cbtc.interventionCount - segAtpStartCount),
      ebCountThisSeg: Math.max(0, sim.ebCount - segEbStartCount),
    });
    stationScores.push(sc);
    if (autoDriven) autoStops.add(st.code);
    sound.playArrivalChime();
    showStop(sc);
    dwellElapsed = 0;
    dwellCountdown = getDwellSec();

    if (st.index === activeStations[activeStations.length - 1].index) {
      runFinished = true;
      const over = trip;
      if (firstDrive.on) {
        const stops = [...stationScores];
        const earned = progress.finishFirstDrive(stops, autoStops);
        window.setTimeout(() => {
          if (trip !== over || inLaunch) return;
          firstDrive.stop();
          finishCard.show(stops, earned, () => backToLaunch());
        }, 1800);
        return;
      }
      if (freeCards) {
        const end = {
          from: activeStations[0].name, to: st.name, stops: [...stationScores], autoStops, isNew: progress.isNew,
          opens: progress.opensTrip(currentPick) ? null : levelInfo(progress.stationLevel(st.code)),
        };
        window.setTimeout(() => {
          if (trip === over && runFinished && !inLaunch) freeCards.finish(end, () => backToLaunch());
        }, 1800);
        return;
      }
      if (!touch) {
        const points = progress.finishTrip({
          stops: stationScores, autoStops, interventions: cbtc.interventionCount, rain: isRain(currentWeather), night: isNight(currentWeather),
        });
        window.setTimeout(() => {
          if (trip === over && runFinished && !inLaunch) showResult(points);
        }, 2400);
        return;
      }
      const summary = buildRunSummary(
        stationScores,
        sim.elapsedSec,
        cbtc.interventionCount,
        sim.ebCount,
        currentMode,
        trip.scope,
        currentTrainset.name,
        currentWeather
      );
      summary.title = `${activeStations[0].name} → ${st.name}`;
      let bestPct = summary.pct;
      try {
        const ran = `${activeStations[0].code}_${st.code}`;
        const key = `${STORAGE_BEST_KEY}_${NAMED_TRIPS[ran] ?? ran}${currentPick.nonStop ? '_nonstop' : ''}`;
        const prev = Number(localStorage.getItem(key) || '0');
        if (summary.pct > prev) localStorage.setItem(key, String(summary.pct));
        else bestPct = prev;
      } catch {
        // ignore storage errors
      }
      window.setTimeout(() => {
        if (runFinished && !inLaunch) {
          hud.showRunSummary(summary, bestPct, trips.trackChangeAt(trip)?.label ?? null);
        }
      }, 2400);
    }
  }

  /** The end of a trip, and over it what its points have opened. */
  function showResult(points: TripPoints): void {
    const end = changeEnd();
    const here = activeStations[activeStations.length - 1];
    const onward = end ? { from: here.code, to: end } : nextTrip(currentPick, lines, isOpen);
    settings.close();
    satelliteMap.close();
    const name = (code: string): string => launch.stationName(code);
    tripResult.show(
      { from: activeStations[0].name, to: here.name, stops: stationScores, autoStops, points, next: `${name(onward.from)} to ${name(onward.to)}` },
      {
        next: () => (end ? changeTrack() : void startRide('drive', { ...onward, nonStop: currentPick.nonStop })),
        again: () => resetRun('drive', currentPick),
        home: () => backToLaunch(),
      }
    );
    announceSoon();
  }

  /** The bar fills first, then the popup comes up over the result. */
  function announceSoon(): void {
    window.setTimeout(() => {
      home.announce((pick) => {
        tripResult.hide();
        if (challenges.engaged) challenges.leave();
        void startRide('drive', pick);
      });
    }, 2200);
  }

  function showStop(score: StationScore): void {
    if (touch) touch.showStop(score);
    else hud.showStopToast(score);
  }

  function setPaused(next: boolean): void {
    isPaused = next;
    // While Latha explains something the train waits, but the player has not paused
    hud.setPaused(next && !firstDrive.holding);
    sound.setPaused(next);
    lastFrameMs = performance.now();
  }

  const airMapPath = Array.from({ length: Math.ceil(airLine.endC / 80) + 1 }, (_, i) => {
    const p = airLine.pointAt(Math.min(airLine.endC, i * 80));
    return { x: p.x, z: p.z };
  });
  const mapModal = new MapModal(
    uiRoot,
    forwardSpline,
    allStations,
    mapData,
    { path: PINK_CENTRE.filter((_, i) => i >= 150 && i % 20 === 0), stations: pinkStations },
    {
      onSelectStation: (st, dir) => {
        const ends = (['north', 'south'] as const).map((way) => lastOpen(blueLine, st.code, way === 'south', isOpen));
        const to = (dir === 'north' ? ends[0] : ends[1]) ?? ends[0] ?? ends[1];
        if (to) void startRide(currentMode, { from: st.code, to, nonStop: currentPick.nonStop });
      },
      lockNote: (st) => (isOpen(st.code) ? null : `Opens at Level ${progress.stationLevel(st.code)}`),
    },
    { path: airMapPath, stations: airStations, dataUrl: `${import.meta.env.BASE_URL}data/airport_corridor.json` }
  );
  const satelliteMap = new SatelliteMapModal(
    uiRoot,
    `${import.meta.env.BASE_URL}data/kochimetro_satellite_tiles/`,
    { xMin: -16225.1, xMax: 15043.9, zMin: -10739.6, zMax: 22940.4 },
    [
      {
        phase: 'Phase 1',
        status: 'Operational',
        color: '#f8fafc',
        path: forwardSpline.samples.map(({ x, z }) => ({ x, z })),
        stations: allStations,
      },
      {
        phase: 'Phase 2',
        status: 'Under construction',
        color: '#e879a9',
        dash: [9, 6],
        path: PINK_CENTRE.filter((_, i) => i >= 150 && i % 20 === 0),
        stations: pinkStations,
      },
      {
        phase: 'Phase 3',
        status: 'Proposed airport link',
        color: '#f59e0b',
        dash: [9, 6],
        path: airMapPath,
        stations: airStations,
      },
    ]
  );

  /** From the first screen, or from the map, into the cab. */
  function startTrip(mode: GameMode, pick: TripPick): void {
    inLaunch = false;
    phoneStage?.enter();
    touch?.closeMenu();
    launch.setVisible(false);
    hud.setVisible(true);
    hud.setScored(true);
    resetRun(mode, pick, false);
    syncPhoneStage();
  }

  // ---- the first drive ----------------------------------------------------------------------------

  /** The clock as the train came within reach of each stop, for a second try. */
  const clockBefore: Partial<Record<1 | 2, number>> = {};
  /** On the way back to before the stop. */
  let goingBack: { leg: 1 | 2; way: Rewind; trail: Trail | null } | null = null;

  function startFirstDrive(): Promise<void> {
    if (settingUp) return Promise.resolve();
    sound.unlock();
    return behindLoader(loaderView(FIRST_DRIVE), async () => {
      beginFirstDrive();
      await sceneryLoaded();
      await drawFirst();
    });
  }

  /** At the platform with the doors open, on a dry day, and with a low limit on the way for the lesson. */
  function beginFirstDrive(): void {
    setGoingBack(null);
    startTrip('drive', FIRST_DRIVE);
    if (currentWeather !== 'day') showWeather('day');
    const zone = lessonZone(activeStations[1].s);
    activeSpline = activeSpline.withLimits([zone]);
    viaduct.signs.setLesson(zone);
    activeStations = activeStations.map((st, i) => (i ? { ...st, schedSec: st.schedSec + LESSON_SEC } : st));
    trip = { ...trip, stations: activeStations };
    sim.doorsOpen = true;
    sim.doorProgress = 1;
    sim.doorTarget = 1;
    clockFromGreen = true;
    delete clockBefore[1];
    delete clockBefore[2];
    firstDrive.start();
  }

  function endFirstDrive(): void {
    viaduct.signs.setLesson(null);
    setGoingBack(null);
    if (!firstDrive.on) return;
    firstDrive.stop();
    progress.leaveFirstDrive();
  }

  function setGoingBack(to: typeof goingBack): void {
    goingBack?.trail?.remove();
    goingBack = to;
    hud.setGoingBack(!!to);
  }

  /** The player sees the train run back to a little before the stop. It counts as standing meanwhile. */
  function goBack(leg: 1 | 2): void {
    sim.speedMs = sim.accelMs2 = sim.demandMs2 = 0;
    manualNotch = 0;
    cbtc.reset();
    const way = new Rewind(sim.s, activeStations[leg].s - RETRY_M, reducedMotion());
    setGoingBack({ leg, way, trail: way.still ? null : new Trail(canvas) });
  }

  /** One frame of the way back. */
  function stepBack(dt: number): void {
    const { leg, way } = goingBack!;
    const before = sim.s;
    way.step(dt);
    sim.s = prevSimS = way.s;
    const jumped = way.still && sim.s !== before;
    // The chase view follows with a delay, which at this speed would leave the train behind
    if (cameraMode === 'chase' || jumped) rig.cutCamera();
    if (jumped) buildRound(sim.s);
    firstDrive.showBack(activeStations[leg].s - sim.s, way.cover, way.still);
    if (!way.done) return;
    setGoingBack(null);
    retryStop(leg);
    firstDrive.backAgain(leg);
  }

  /** A little before the stop, rolling, as if the train had not been there yet. */
  function retryStop(leg: 1 | 2): void {
    sim.s = prevSimS = activeStations[leg].s - RETRY_M;
    sim.speedMs = RETRY_MS;
    sim.accelMs2 = 0;
    sim.demandMs2 = 0;
    sim.direction = 1;
    sim.peakAbsJerkMs3 = 0;
    sim.elapsedSec = clockBefore[leg] ?? sim.elapsedSec;
    currentMode = 'drive';
    manualNotch = 0;
    autoDriven = false;
    cbtc.reset();
    segAtpStartCount = cbtc.interventionCount;
    segEbStartCount = sim.ebCount;
    announcedApproachIdx = announcedDoorsOpenIdx = whistledArrivalIdx = -1;
    sound.clearPaQueue();
    steps.reset();
  }

  /** Where a part of the cab or of the HUD is on the screen. */
  function boxOfSpot(spot: Spot): Box | null {
    const el = (...ids: string[]): Box | null => boxOfElements(ids.map((id) => document.getElementById(id)));
    const inCab = (...actions: string[]): Box | null => {
      if (cameraMode !== 'cab') return null;
      const { cab } = train3d;
      const objects = actions[0] === 'dial' ? [cab.dial] : cab.targets.filter((o) => !cab.hotspotOf(o)?.spare && actions.includes(cab.hotspotOf(o)?.action ?? ''));
      return objects.length ? boxOfObjects(objects, rig.camera, { w: innerWidth, h: innerHeight }) : null;
    };
    switch (spot) {
      case 'next': return el('hud-next');
      case 'board': return el('hud-align-wrap') ?? el('hud-next');
      case 'limit': return el('hud-top-limit') ?? el('hud-limit-circle');
      case 'dial': return inCab('dial') ?? el('hud-drive');
      case 'lever': return inCab('lever') ?? el('hud-drive');
      case 'doors': return inCab('doors') ?? el('hud-next');
      case 'signal': {
        const lights = viaduct.signs.lightsOf(allStations.findIndex((st) => st.code === activeStations[targetStationIdx - 1]?.code), trip.north);
        return boxOfObjects(lights, rig.camera, { w: innerWidth, h: innerHeight });
      }
      case 'score': return el('hud-scored');
      case 'map': return el('hud-left');
      case 'view': return el('hud-cam-btn');
      case 'auto': return el('hud-ato-btn');
      case 'speed': return el('hud-speed-btn');
      case 'rest': return el('hud-mute-btn', 'hud-fs-btn', 'hud-settings-btn');
    }
  }

  function driveView(now: HudUpdateData): DriveView {
    const leg = targetStationIdx >= 2 ? 2 : 1;
    return {
      speedKmh: now.speedKmh, limitKmh: now.staticLimitKmh, next: now.nextRestriction, distM: now.distToStopM, leg,
      station: activeStations[leg].name,
      doorsOpen: sim.doorTarget === 1 && !doorClosingAnnouncing,
      called: leg === 2 ? runFinished : scoredStationIndices.has(1) && sim.doorProgress > 0.95,
      green: now.signalState === 'green', protecting: now.interventionActive, auto: currentMode === 'ato',
    };
  }

  function backToLaunch(): void {
    // Loaded anew, so that a new player gets the first drive as on any first visit
    if (freeCards) return window.location.replace(import.meta.env.BASE_URL);
    endFirstDrive();
    trainKey.begin(null);
    tripResult.hide();
    inLaunch = true;
    sound.quiet();
    phoneStage?.leave();
    syncPhoneStage();
    director = null;
    stageCab = false;
    stageTea = false;
    challengeEmpty = false;
    challengeBrakeFactor = undefined;
    shotSightM = null;
    rig.setDawnSight(null);
    rig.setTunnelDarkness(0);
    landmarks.setAluvaOpen(false);
    viaduct.setNorthOpen(false);
    if (airWorld) airWorld.group.visible = false;
    if (airScenery) airScenery.group.visible = false;
    landmarks.jetty.reset();
    stageMs = 0;
    endCloseUp();
    endDiwali();
    launch.setTabNote('challenges', openNote(progress));
    launch.refreshProgress();
    trip = trips.standard('demo');
    activeSpline = trip.spline;
    scenery.setKeepOut(null);
    currentTrainset = pickRandomTrainset(currentTrainset.id);
    train3d.setTrainset(currentTrainset);
    launch.setAssignedTrainset(currentTrainset);
    hud.setVisible(false);
    hud.hideRunSummary();
    cabControls.setMode('off');
    launch.setVisible(true);
    sound.clearPaQueue();
    cameraMode = 'chase';
    sim = createInitialPhysicsState(allStations[0].s);
    if (!challenges.engaged && ownWeather !== currentWeather) showWeather(ownWeather);
    home.announce((pick) => void startRide('drive', pick));
  }

  // UI Controllers
  const settings = new SettingsDrawer(uiRoot, currentGraphics, sound.langMode, {
    onChangeWeather: (w) => {
      if (challenges.engaged) return challenges.say('This challenge sets its own weather.');
      applyWeatherAll(w);
    },
    onChangeCamera: (c) => {
      if (c !== 'cab' && cabOnly()) return settings.syncState(currentWeather, cameraMode, currentTrainset);
      if (diwaliView) return setDiwaliView(c === 'cab' ? 'cab' : c === 'chase' ? 'roof' : 'drone');
      cameraMode = c;
      settings.syncState(currentWeather, cameraMode, currentTrainset);
    },
    onChangeAnnouncementMode: (m) => {
      sound.langMode = m;
      if (m === 'off') {
        hud.showPaCaption(null);
        finishDoorClosing?.();
      }
      savePrefs();
    },
    onChangeGraphics: (g) => applyGraphicsAll(g),
    onOpenMap: () => openMap(),
    onRestart: () => (challenges.engaged ? challenges.restart() : firstDrive.on ? beginFirstDrive() : resetRun(currentMode, currentPick)),
    onBackToLaunch: () => (challenges.engaged ? challenges.quit() : backToLaunch()),
  });

  const hudCallbacks: HudCallbacks = {
    onTurnKey: () => turnKey(),
    onSelectNotch: (n) => {
      if (switchedOff()) return;
      sound.unlock();
      if (currentMode === 'ato') currentMode = 'drive';
      manualNotch = n;
      sound.playNotchClick();
    },
    onToggleDirection: () => {
      if (switchedOff()) return;
      sound.unlock();
      if (currentMode === 'ato') currentMode = 'drive';
      if (toggleDirection(sim)) {
        manualNotch = 0;
        sound.playNotchClick();
      }
    },
    onToggleAto: () => {
      sound.unlock();
      toggleAto();
    },
    onChangeSpeed: () => {
      sound.unlock();
      changeSpeed();
      sound.playNotchClick();
    },
    onToggleDoors: () => toggleDoorsAction(),
    onHorn: (down) => (down ? hornDown() : sound.hornUp()),
    onEmergencyBrake: () => {
      if (switchedOff()) return;
      sound.unlock();
      currentMode = 'drive';
      manualNotch = -4;
      sound.playNotchClick();
    },
    onCycleCamera: () => cycleCamera(),
    onToggleMute: () => {
      sound.unlock();
      toggleMute();
    },
    onOpenMap: () => openMap(),
    onOpenSettings: () => settings.open(),
    onRestart: () => (challenges.engaged ? challenges.restart() : firstDrive.on ? beginFirstDrive() : resetRun(currentMode, currentPick)),
    onBackToLaunch: () => (challenges.engaged ? challenges.quit() : backToLaunch()),
    onChangeTrack: () => changeTrack(),
  };
  const hud = new HudController(uiRoot, hudCallbacks);
  const tripResult = new TripResult(uiRoot);
  const finishCard = new FinishCard(uiRoot);
  /** There only on a free trip, and then for as long as the page is open. */
  const freeCards = home.onFreeTrip ? new FreeTripCards(uiRoot) : null;
  const firstDrive = new FirstDrive(uiRoot, {
    boxOf: boxOfSpot,
    shutDoors: () => toggleDoorsAction(),
    retry: goBack,
    skip: () => backToLaunch(),
    click: () => {
      sound.unlock();
      sound.playNotchClick();
    },
  });
  /** Takes the place of the HUD on a phone. */
  const touch = PHONE
    ? new TouchControls(uiRoot, { ...hudCallbacks, getNotch: () => (currentMode === 'ato' ? sim.notch : manualNotch), onChooseLine: chooseLine })
    : null;

  /** The size may have changed behind the loader. */
  function fitScreen(): void {
    phoneStage?.sync();
    rig.resize();
    touch?.resize(...viewSize());
  }

  function syncPhoneStage(): void {
    if (!phoneStage || !touch) return;
    if (phoneStage.sync()) {
      rig.resize();
      touch.resize(...viewSize());
    }
    touch.setVisible(!inLaunch && (!challenges.engaged || challenges.playing) && (!diwaliView || diwaliView === 'cab'));
    touch.setTurned(phoneStage.turned);
  }

  const routeCard = new RouteCard(uiRoot, chooseLine);
  const yardGuide = new YardGuide(uiRoot, yardRoute, yardExit);

  /** The live scene with no home screen, no HUD and no train running. */
  function openStage(): void {
    inLaunch = true;
    trainKey.begin(null);
    sound.quiet();
    runFinished = false;
    stageCab = false;
    stageTea = false;
    challengeEmpty = false;
    challengeBrakeFactor = undefined;
    shotSightM = null;
    if (isPaused) setPaused(false);
    settings.close();
    launch.setVisible(false);
    hud.setVisible(false);
    hud.hideRunSummary();
    sound.clearPaQueue();
  }

  /** Stands the train somewhere on a trip, with the world around it built. */
  function stageTrain(s: number, on: Trip): void {
    trip = on;
    activeSpline = trip.spline;
    activeStations = trip.stations;
    scenery.setKeepOut(on.keepOut ?? null);
    sim = createInitialPhysicsState(s);
    rig.cutCamera();
    prevSimS = s;
    scoredStationIndices.clear();
    awaitingSignalGreen = false;
    targetStationIdx = Math.max(0, activeStations.findIndex((st) => st.s >= s - 20));
    buildRound(s);
    if (!on.pinkC) return;
    pinkViaduct.update(toPinkC(s), 8);
    void pinkScenery.load().then(() => {
      if (trip === on) buildPinkRound();
    });
  }

  let closeUpToken = 0;
  /** When the intercom last buzzed. */
  let buzzedAt = -10;
  /** Heads to put on the riders round a story camera, once the train stands in its place. */
  let closeUpWaiting: { kit: FaceKit | null; at: THREE.Vector3 } | null = null;

  function endCloseUp(): void {
    closeUpToken++;
    closeUpWaiting = null;
    trainKit.setCloseUp(null);
  }

  /** A place beside the line, in the world. */
  function spotAt([s, right, up]: [number, number, number], line = forwardSpline): THREE.Vector3 {
    const p = line.sampleAt(s);
    return new THREE.Vector3(p.x + p.rx * right, up, p.z + p.rz * right);
  }

  /** The grip of the rail, and what the protection counts on, where a challenge sets them. */
  function gripNow(): TrainTrouble | null {
    const t = challenges.trouble(rulesContext());
    return t?.grip || t?.atpShare ? t : null;
  }

  function stageShot(shot: StoryShot): void {
    if (shot.weather !== currentWeather) showWeather(shot.weather);
    shotSightM = shot.sightM ?? null;
    shotSky = shot.sky ?? null;
    skyAtOnce = true;
    const onPink = shot.on === 'pink' || shot.on === 'pinkReturn' ? trips.standard(shot.on) : null;
    const on = shot.on === 'rescueOut' ? rescueTrack.out : shot.on === 'rescueTow' ? rescueTrack.tow : shot.on === 'return' ? returnTrip : onPink;
    if (Math.abs(sim.s - shot.trainS) > 1 || !inLaunch || (on ? trip.scope !== on.scope || (!onPink && trip !== on) : trip.scope !== 'full')) stageTrain(shot.trainS, on ?? trips.standard('full'));
    endCloseUp();
    const token = closeUpToken;
    if (shot.aboard) {
      void stations3d.loadFaces().then((kit) => {
        if (token === closeUpToken) closeUpWaiting = { kit, at: spotAt(shot.from, onPink?.spline ?? southboundSpline) };
      });
    }
    stageCab = !!shot.cab;
    cameraMode = shot.cab ? 'cab' : 'chase';
    if (shot.cue === 'ferry-leaves') landmarks.jetty.depart();
    else landmarks.jetty.reset();
    stageTea = shot.cue === 'tea-glass';
    stageCut = shot.cue === 'lights-out' ? -2 : shot.cue === 'dark-station' ? 60 : null;
    stageDark = shot.cue === 'dark-station';
    if (shot.cue === 'tea-stall') teaStallWorld();
    stageMs = shot.trainMs ?? 0;
    if (shot.cue === 'lamp-balcony') {
      diwaliWorld().begin();
      diwaliWorld().story(true);
    } else endDiwali();
    if (shot.cab) {
      director = stageTea ? towardsTheTea(shot.sec) : null;
      return;
    }
    if (shot.cue === 'heart-box') {
      director = towardsTheBox(shot.sec);
      return;
    }
    const [from, to, look, lookTo] = [shot.from, shot.to, shot.look, shot.lookTo ?? shot.look].map((spot) => spotAt(spot, onPink?.spline ?? (shot.aboard ? southboundSpline : forwardSpline)));
    const still = reducedMotion();
    let t = 0;
    const at = new THREE.Vector3();
    director = (camera, dt) => {
      t += dt;
      const k = still ? 1 : smooth01(Math.min(1, t / shot.sec));
      camera.position.lerpVectors(from, to, k);
      camera.lookAt(at.lerpVectors(look, lookTo, k));
      if (camera.fov !== 50) {
        camera.fov = 50;
        camera.updateProjectionMatrix();
      }
    };
  }

  /** From the driver's eyes in to the glass on the desk. */
  function towardsTheTea(sec: number): (camera: THREE.PerspectiveCamera, dt: number) => void {
    const still = reducedMotion();
    const glass = new THREE.Vector3();
    const near = new THREE.Vector3();
    const from = new THREE.Quaternion();
    let t = 0;
    return (camera, dt) => {
      t += dt;
      placeInCab(camera);
      const k = still ? 1 : smooth01(Math.min(1, t / sec));
      train3d.cab.teaAt(glass);
      glass.y += 0.06;
      near.copy(camera.position).lerp(glass, 0.52);
      near.y += 0.02;
      from.copy(camera.quaternion);
      camera.position.lerp(near, k);
      camera.lookAt(glass);
      camera.quaternion.slerpQuaternions(from, camera.quaternion.clone(), Math.min(1, k * 1.6));
    };
  }

  /** Along the middle coach to the box on its seat, with the doctor beside it. */
  function towardsTheBox(sec: number): (camera: THREE.PerspectiveCamera, dt: number) => void {
    const still = reducedMotion();
    const near = new THREE.Vector3();
    const look = new THREE.Vector3();
    let t = 0;
    return (camera, dt) => {
      t += dt;
      const k = still ? 1 : smooth01(Math.min(1, t / sec));
      const w = corridorWorld();
      w.inCoach(camera.position.set(0.75 - 0.35 * k, 2.62 - 0.42 * k, -1.7 + 0.85 * k));
      camera.lookAt(w.boxAt(near).lerp(w.inCoach(look.set(-1.05, 2, 0.5)), 0.45 - 0.2 * k));
      if (camera.fov !== 50) {
        camera.fov = 50;
        camera.updateProjectionMatrix();
      }
    };
  }

  /** The line towards Aluva, for a story that is told there. */
  const returnTrip = trips.standard('return');
  const intercomVoice = new IntercomVoice({
    mixer: () => sound.mixer,
    muted: () => sound.isMuted,
    speaking: (on) => sound.quietenAnnouncements(on),
  });
  let voicesAsked = false;
  let coach2Scene: Coach2Scene | null = null;
  /** The people who wait on the platforms of Coach 2 Calling. */
  function coach2World(): Coach2Scene {
    if (!coach2Scene) {
      const pink = trips.standard('pink');
      coach2Scene = buildCoach2Scene(pink.spline, pink.stations, pinkStations3d.figures, pinkStations3d.setKeepClear);
      rig.scene.add(coach2Scene.group);
    }
    return coach2Scene;
  }
  let stationSmoke: StationSmoke | null = null;
  /** Slower computers draw fewer clouds. */
  const smokeShare = (g: GraphicsSettings): number => (g.powerSaver || g.quality === 'performance' ? 0.45 : g.quality === 'balanced' ? 0.75 : 1);
  function smokeWorld(): StationSmoke {
    if (!stationSmoke) {
      stationSmoke = buildStationSmoke();
      rig.scene.add(stationSmoke.group);
    }
    return stationSmoke;
  }
  let slowTrain: SlowTrain | null = null;
  /** The train that creeps along ahead in Grey Morning, another one than the player's. */
  function slowTrainWorld(): SlowTrain {
    if (!slowTrain) {
      slowTrain = buildSlowTrain(trainKit, trainsets.find((t) => t.name === 'PAMPA' && t.id !== currentTrainset.id) ?? trainsets.find((t) => t.id !== currentTrainset.id)!);
      rig.scene.add(slowTrain.group);
    }
    return slowTrain;
  }
  let corridorScene: CorridorScene | null = null;
  /** The wet slopes, the work zone and the box, made when Green Corridor first needs them. */
  function corridorWorld(): CorridorScene {
    if (!corridorScene) {
      corridorScene = buildCorridorScene(northboundSpline, reversedStations, stations3d.riders(), train3d.coaches[1]);
      rig.scene.add(corridorScene.group);
    }
    return corridorScene;
  }

  /** No Power: seconds since the lights went in a story shot, and whether the station in it is dark. */
  let stageCut: number | null = null;
  let stageDark = false;
  let coachLight = 1;
  let supplyLost = false;
  /** Beyond this the lights of M. G. Road come into sight. */
  const DARK_TO_S = 16_420;
  /** The lights of the train and of the closed station. */
  function updatePowerCut(simDt: number, worldS: number): void {
    const rules = !inLaunch && challenges.rules instanceof NoPowerRules ? challenges.rules : null;
    if (inLaunch && stageCut !== null) stageCut += simDt;
    const since = rules ? sim.elapsedSec : inLaunch ? stageCut : null;
    const light = !trainKey.on ? 0.05 : since === null ? 1 : emergencyLight(since);
    supplyLost = since !== null && since >= 0.35;
    if (inLaunch && stageCut !== null) trainKit.setLookUp(smooth01(Math.min(1, Math.max(0, (stageCut - 0.4) / 1.3))));
    if (light !== coachLight) {
      coachLight = light;
      trainKit.setCabinLight(light);
    }
    stations3d.setPower((rules?.darkTownHall && worldS < DARK_TO_S) || (inLaunch && stageDark) ? 0 : 1);
  }

  let teaStall: TeaStall | null = null;
  function teaStallWorld(): TeaStall {
    if (!teaStall) {
      teaStall = buildTeaStall(forwardSpline, stations3d.riders());
      rig.scene.add(teaStall.group);
    }
    return teaStall;
  }

  /** A challenge run takes over from its screens: the cab, the panels and the driving. */
  function openRun(): void {
    phoneStage?.enter();
    touch?.closeMenu();
    director = null;
    endCloseUp();
    stageCab = false;
    stageTea = false;
    stageMs = 0;
    shotSightM = null;
    landmarks.jetty.reset();
    inLaunch = false;
    currentMode = 'drive';
    launch.setVisible(false);
    hud.setVisible(true);
    hud.setScored(false);
    cameraMode = 'cab';
    syncPhoneStage();
  }

  const bangs = createFireworkSound(() => sound.mixer);
  let bangsSoft = false;
  /** The six newest pictures of a ride, as addresses of images. */
  let pictures: string[] = [];
  let wantsPicture = false;
  /** Where the ride was watched from before the player took the lever. */
  let viewBefore: DiwaliView = 'window';
  let wasAuto = true;
  let roseForFinale = false;

  function diwaliWorld(): DiwaliScene {
    if (!diwali) {
      diwali = buildDiwaliScene({
        rig, spline: forwardSpline, stations: allStations, houses: scenery.houses, jetty: landmarks.jetty, river: scenery.kit.water,
        people: stations3d.riders(), coaches: train3d.coaches, sound: bangs, reducedMotion,
        dimLights: (windows, coachLights, platforms) => {
          scenery.setWindowLight(windows);
          stations3d.setLampLight(platforms);
          trainKit.setCabinLight(coachLights);
        },
      });
      diwali.setQuality(currentGraphics);
    }
    return diwali;
  }

  function setDiwaliView(view: DiwaliView): void {
    diwaliView = view;
    cameraMode = view === 'cab' ? 'cab' : 'chase';
    hud.setVisible(view === 'cab');
    settings.syncState(currentWeather, cameraMode, currentTrainset);
  }

  function beginDiwali(): void {
    const w = diwaliWorld();
    w.story(false);
    w.begin();
    pictures.forEach((p) => URL.revokeObjectURL(p));
    pictures = [];
    wantsPicture = false;
    currentMode = 'ato';
    ato.reset();
    wasAuto = true;
    roseForFinale = false;
    viewBefore = 'window';
    setDiwaliView('window');
  }

  function endDiwali(): void {
    diwali?.end();
    diwaliView = null;
  }

  function takePicture(): void {
    if (!diwaliView || !challenges.playing) return;
    wantsPicture = true;
    sound.unlock();
    diwaliBar.blink();
  }

  /** Straight after the frame is drawn, while the canvas still holds it. */
  function keepPicture(): void {
    wantsPicture = false;
    const [w, h] = [canvas.width, canvas.height];
    const wide = Math.min(w, (h * 16) / 9);
    const tall = (wide * 9) / 16;
    const out = document.createElement('canvas');
    out.width = Math.min(1600, Math.round(wide));
    out.height = Math.round((out.width * 9) / 16);
    out.getContext('2d')!.drawImage(canvas, (w - wide) / 2, (h - tall) / 2, wide, tall, 0, 0, out.width, out.height);
    const ride = pictures;
    out.toBlob((blob) => {
      if (!blob || ride !== pictures) return;
      pictures.push(URL.createObjectURL(blob));
      if (pictures.length > DIWALI.pictures) URL.revokeObjectURL(pictures.shift()!);
    }, 'image/jpeg', 0.9);
  }

  function launchOwn(x: number, y: number): void {
    if (!diwali || !diwaliView || !challenges.playing) return;
    sound.unlock();
    diwali.launch(x, y);
  }

  const diwaliBar = new DiwaliBar(uiRoot, canvas, {
    view: () => cycleCamera(),
    photo: () => takePicture(),
    driver: () => {
      sound.unlock();
      toggleAto();
    },
    sound: () => {
      sound.unlock();
      bangsSoft = !bangsSoft;
      bangs.setSoft(bangsSoft);
    },
    leave: () => challenges.quit(),
    drag: (dx, dy) => {
      // Half a turn across the screen; in the cab the driver's own head does this
      if (diwaliView && diwaliView !== 'cab') diwali?.look((dx / viewSize()[0]) * 2.4, (dy / viewSize()[1]) * 1.5);
    },
    tap: launchOwn,
  });

  /** The failed train and its surroundings, made when a rescue first needs them. */
  let rescueScene: RescueScene | null = null;
  function rescueWorld(): RescueScene {
    if (!rescueScene) {
      rescueScene = buildRescueScene(trainKit, trainsets.find((t) => t.id !== currentTrainset.id) ?? currentTrainset, rescueTrack);
      rescueScene.setWeather(currentWeather);
      rig.scene.add(rescueScene.group);
    }
    return rescueScene;
  }

  let raceScene: RaceScene | null = null;
  /** The other train of a race, made when a race first needs it. */
  function raceWorld(): RaceScene {
    if (!raceScene) {
      raceScene = buildRaceScene({
        kit: trainKit, spline: southboundSpline, bends: bendsOf(southboundSpline), coaches: train3d.coaches, reducedMotion,
        rival: trainsets.find((t) => t.id !== currentTrainset.id) ?? currentTrainset,
      });
      rig.scene.add(raceScene.group);
    }
    return raceScene;
  }
  /** Lights of the start signal that the player last saw change. */
  let lastLights = '';
  const raceSound = createRaceSound(() => sound.mixer);

  let firstTrainScene: FirstTrainScene | null = null;
  /** Where the mouse is on the picture, or what a finger last tapped: a finger cannot stay on a thing and tap Horn. */
  let mouseAt: { x: number; y: number } | null = null;
  let tapped: { id: number | null; atMs: number } | null = null;
  let touchedAt: { x: number; y: number } | null = null;
  const TAP_LASTS_MS = 5000;
  function hazardAt(p: { x: number; y: number }): number | null {
    const maxS = sim.s + (challenges.sightM(rulesContext()) ?? 0);
    return firstTrainScene?.hazardAt(rig.camera, p.x, p.y, ...viewSize(), maxS) ?? null;
  }
  function pointedHazard(): number | null {
    if (mouseAt) return hazardAt(mouseAt);
    return tapped && performance.now() - tapped.atMs < TAP_LASTS_MS ? tapped.id : null;
  }
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') mouseAt = viewPoint(e);
  });
  canvas.addEventListener('pointerleave', () => {
    mouseAt = null;
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    mouseAt = null;
    touchedAt = viewPoint(e);
  });
  canvas.addEventListener('pointerup', (e) => {
    const p = viewPoint(e);
    // A drag looks around instead
    if (touchedAt && Math.hypot(p.x - touchedAt.x, p.y - touchedAt.y) < 12) tapped = { id: hazardAt(p), atMs: performance.now() };
    touchedAt = null;
  });
  let challengeEmpty = false;
  let challengeBrakeFactor: number | undefined;
  let shotSightM: number | null = null;
  let shotSky: SkyState | null = null;
  /** The next sky is there at once, as a new scene or run begins. */
  let skyAtOnce = false;
  function firstTrainWorld(): FirstTrainScene {
    if (!firstTrainScene) {
      firstTrainScene = buildFirstTrainScene(forwardSpline);
      rig.scene.add(firstTrainScene.group);
    }
    return firstTrainScene;
  }

  const ghosts = new GhostBook();
  const raceStations = trips.between('MACE', 'VYTL')!.stations;
  const friendRace: FriendRace = new FriendRace(uiRoot, {
    trains: trainsets.map((t) => properCase(t.name)),
    myTrain: () => trainsets.findIndex((t) => t.id === currentTrainset.id),
    rules: challenge('race').play!.briefing.rules,
    startS: raceStations[0].s,
    openLobby: () => challenges.openLobby('race'),
    leave: () => toMultiplayer(),
    wrongCode: (text) => {
      launch.showTab('multiplayer');
      multiplayer.wrong(text);
    },
    start: (rival, mine, friendTrain) => {
      const rules = new RaceRules(bendsOf(southboundSpline), null, ghosts, rival);
      raceWorld().setRival(trainsets[friendTrain] ?? currentTrainset);
      challenges.startMatch('race', rules, { over: () => friendRace.finished(rules), quit: () => friendRace.close() });
      currentTrainset = trainsets[mine] ?? currentTrainset;
      train3d.setTrainset(currentTrainset);
      return rules;
    },
  });
  const challenges: ChallengeController = new ChallengeController(uiRoot, [allStations, trips.standard('pink').stations], {
    onCallKey: pressCallKey,
    world: { rescue: rescueTrack, trip: (from, to, nonStop) => trips.between(from, to, nonStop)!, blue: southboundSpline, stations: raceStations, ghosts },
    raceFriend: () => toMultiplayer(),
    announce: announceSoon,
    openStage,
    fetchFaces: () => void stations3d.loadFaces(),
    stageShot,
    stageIdle: () => {
      shotSightM = null;
      phoneStage?.leave();
      syncPhoneStage();
      stageShot({
        lines: [], weather: ownWeather, trainS: allStations[14].s, sec: 90,
        from: [16930, 60, 34], to: [17150, 48, 26], look: [17040, 0, 12],
      });
    },
    startRun: (setup, startIdx, doorsOpen) => {
      skyAtOnce = true;
      const next = trips.between(setup.from, setup.to, Boolean(setup.nonStop))!;
      challengeEmpty = Boolean(setup.empty);
      challengeBrakeFactor = setup.brakeFactor;
      openRun();
      if (setup.autoKmh) beginDiwali();
      else endDiwali();
      beginTrip({ trip: next, s: next.stations[startIdx].s, targetIdx: doorsOpen ? startIdx : startIdx + 1 });
      if (doorsOpen) {
        sim.doorsOpen = true;
        sim.doorProgress = 1;
        sim.doorTarget = 1;
        scoredStationIndices.add(startIdx);
      }
      settings.syncState(currentWeather, cameraMode, currentTrainset);
    },
    startPart: (part, setup) => {
      skyAtOnce = true;
      challengeEmpty = Boolean(setup?.empty);
      challengeBrakeFactor = undefined;
      openRun();
      endDiwali();
      beginTrip(part);
      sim.speedMs = part.speedMs ?? 0;
      if (part.waits) {
        clockFromGreen = true;
        holdForPoints();
      }
      settings.syncState(currentWeather, cameraMode, currentTrainset);
    },
    reposition: (s) => {
      sim.s = s;
      rig.cutCamera();
      prevSimS = s;
      sim.speedMs = 0;
      sim.accelMs2 = 0;
      sim.demandMs2 = 0;
      manualNotch = 0;
      cbtc.reset();
      buildRound(s);
    },
    freeze: () => {
      runFinished = true;
      manualNotch = 0;
      sim.speedMs = 0;
      hud.setVisible(false);
    },
    showWeather: (w) => {
      if (w !== currentWeather) showWeather(w);
    },
    restoreWeather: () => {
      if (ownWeather !== currentWeather) showWeather(ownWeather);
    },
    backToLaunch: () => backToLaunch(),
    pictures: () => pictures,
  }, progress, medals);
  /** The first screen, open at the way into a race between friends. */
  function toMultiplayer(): void {
    challenges.leave();
    launch.showTab('multiplayer', true);
  }

  applyWeatherAll(currentWeather);
  const dressedFor = currentWeather;
  sound.onCaption = (payload) => hud.showPaCaption(payload);

  // Looking round the cab and working its desk
  const cabControls = new CabControls(canvas, uiRoot, rig.camera, train3d.cab, {
    getNotch: () => (currentMode === 'ato' ? sim.notch : manualNotch),
    onNotch: (n) => {
      if (switchedOff()) return;
      sound.unlock();
      if (currentMode === 'ato') currentMode = 'drive';
      manualNotch = n;
      sound.playNotchClick();
    },
    onHorn: (down) => (down ? hornDown() : sound.hornUp()),
    onAction: (action) => {
      if (action === 'key') return turnKey();
      if (switchedOff()) return;
      sound.unlock();
      switch (action) {
        case 'doorsOpen':
          if (sim.doorTarget === 0) toggleDoorsAction();
          break;
        case 'doorsClose':
          if (sim.doorTarget === 1) toggleDoorsAction();
          break;
        case 'emergency':
          // A second press releases the button to full service brake
          manualNotch = currentMode !== 'ato' && manualNotch === -4 ? -3 : -4;
          currentMode = 'drive';
          break;
        case 'doors':
          toggleDoorsAction();
          break;
        case 'ato':
          if (currentMode !== 'ato') toggleAto();
          break;
        case 'atoOff':
          if (currentMode === 'ato') toggleAto();
          break;
        case 'pa':
          if (tripService().riders) sound.announceStation(activeStations[targetStationIdx], false);
          break;
        case 'direction':
          if (currentMode === 'ato') currentMode = 'drive';
          if (toggleDirection(sim)) manualNotch = 0;
          break;
        case 'headlight':
        case 'cabLight':
        case 'wiper':
          train3d.toggleSwitch(action);
          break;
      }
      sound.playNotchClick();
    },
  });
  const placeInCab = (camera: THREE.PerspectiveCamera) =>
    train3d.cab.placeCamera(camera, cabControls.look, sim.speedMs, elapsedPlayerSec);

  // Keyboard controls
  /** Of these, the doors, the horn and the autopilot see to it themselves. */
  const NEEDS_POWER = new Set(['ArrowUp', 'KeyW', 'ArrowDown', 'KeyS', 'Space', 'KeyX', 'KeyR']);
  window.addEventListener('keydown', (e) => {
    if (settingUp) return;
    if (inLaunch) {
      if (e.code === 'Escape') mapModal.close();
      return;
    }
    if (
      e.repeat &&
      (e.code === 'KeyE' ||
        e.code === 'KeyR' ||
        e.code === 'KeyH' ||
        e.code === 'KeyC' ||
        e.code === 'KeyA' ||
        e.code === 'KeyM' ||
        e.code === 'KeyG')
    ) {
      return;
    }
    if (!trainKey.on && NEEDS_POWER.has(e.code)) {
      e.preventDefault();
      if (!e.repeat) switchedOff();
      return;
    }
    switch (e.code) {
      case 'KeyK':
        turnKey();
        break;
      case 'ArrowUp':
      case 'KeyW':
        e.preventDefault();
        sound.unlock();
        if (currentMode === 'ato') currentMode = 'drive';
        manualNotch = Math.min(3, manualNotch + 1) as Notch;
        sound.playNotchClick();
        break;
      case 'ArrowDown':
      case 'KeyS':
        e.preventDefault();
        sound.unlock();
        if (currentMode === 'ato') currentMode = 'drive';
        manualNotch = Math.max(-4, manualNotch - 1) as Notch;
        sound.playNotchClick();
        break;
      case 'Space':
        e.preventDefault();
        sound.unlock();
        currentMode = 'drive';
        manualNotch = -4;
        sound.playNotchClick();
        break;
      case 'KeyX':
        sound.unlock();
        if (currentMode === 'ato') currentMode = 'drive';
        manualNotch = 0;
        sound.playNotchClick();
        break;
      case 'KeyE':
        toggleDoorsAction();
        break;
      case 'KeyR':
        sound.unlock();
        if (currentMode === 'ato') currentMode = 'drive';
        if (toggleDirection(sim)) {
          manualNotch = 0;
          sound.playNotchClick();
        }
        break;
      case 'KeyH':
        hornDown();
        break;
      case 'KeyC':
        cycleCamera();
        break;
      case 'KeyA':
        toggleAto();
        break;
      case 'KeyP':
        if (!e.repeat) takePicture();
        break;
      case 'KeyF':
        if (!e.repeat) launchOwn(0, diwaliView === 'cab' ? 0.45 : 0.25);
        break;
      case 'KeyT':
        if (!e.repeat) pressCallKey('T');
        break;
      case 'Digit1':
        if (!pressCallKey('1')) chooseLine('blue');
        break;
      case 'Digit2':
        if (!pressCallKey('2')) chooseLine('pink');
        break;
      case 'Digit3':
        pressCallKey('3');
        break;
      case 'Digit4':
        pressCallKey('4');
        break;
      case 'KeyM':
        toggleMute();
        break;
      case 'KeyG':
        toggleGameMap();
        break;
      case 'Escape':
        if (!satelliteMap.root.classList.contains('hidden')) {
          satelliteMap.close();
          setPaused(false);
        } else if (!mapModal.root.classList.contains('hidden')) {
          mapModal.close();
          setPaused(false);
        } else {
          settings.toggle();
          setPaused(!settings.root.classList.contains('hidden'));
        }
        break;
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyH') sound.hornUp();
  });
  window.addEventListener('blur', () => sound.hornUp());

  window.addEventListener('resize', () => rig.resize());

  // Pre-warm scenery chunks around Aluva (and ?s= target) so first frame is 100% populated!
  for (let i = 0; i < 6; i++) {
    viaduct.update(sim.s, 2);
    await breathe();
    scenery.update(sim.s, 0, 0);
    await reached(0.62 + 0.02 * (i + 1));
  }

  // Optional URL query params for quick direct launch (?start=1&from=EDAP&to=VYTL&cam=cab&weather=night-rain&s=1875&doors=1)
  function startFromLink(): Promise<void> {
    const pick = home.linkedPick!;
    return behindLoader(loaderView(pick), () => arriveFromLink(pick));
  }

  async function arriveFromLink(pick: TripPick): Promise<void> {
    startTrip(freeCards || qp.get('ato') === '1' ? 'ato' : 'drive', pick);
    if (freeCards) {
      cameraMode = 'cab';
      useUpFreeTrip(browserStorage());
    }
    const qs = Number(qp.get('s'));
    if (Number.isFinite(qs) && qs > 0) {
      trainKey.begin(null);
      sim.s = Math.min(activeSpline.totalLengthM - 5, qs);
      // Match targetStationIdx to the nearest upcoming station ahead of jumped position
      const nextAhead = activeStations.findIndex((st) => st.s >= sim.s - 20);
      if (nextAhead > 0) targetStationIdx = nextAhead;
      buildRound(sim.s);
      pinkViaduct.update(toPinkC(sim.s), 8);
      if (trip.airC) airportWorld().update(trip.airC(sim.s), 8);
    }
    await sceneryLoaded();
    const qcam = qp.get('cam');
    if (qcam === 'cab' || qcam === 'chase' || qcam === 'trackside') {
      cameraMode = qcam;
    }
    if (qp.get('doors') === '1') {
      sim.doorsOpen = true;
      sim.doorProgress = 1;
      sim.doorTarget = 1;
      // Already standing at this station, so it counts as served
      const here = activeStations[targetStationIdx];
      if (Math.abs(sim.s - here.s) <= 45) scoredStationIndices.add(here.index);
      dwellElapsed = 0;
    }
    await drawFirst();
  }

  /** The Pink Line and the one to the airport fetch their surroundings when a trip first needs them. */
  async function sceneryLoaded(): Promise<void> {
    if (trip.pinkC) {
      await pinkScenery.load();
      buildPinkRound();
    }
    if (trip.airC) {
      const sc = airportScenery();
      await sc.load();
      sc.prewarm(trip.airC(sim.s), rig.camera);
    }
  }

  /** Places the camera, prepares all shaders and draws two frames, so that nothing hitches or flickers once seen. */
  async function drawFirst(): Promise<void> {
    const bootLead = activeSpline.sampleAt(sim.s);
    const bootMid = activeSpline.sampleAt(Math.max(0, sim.s - 33));
    if (inLaunch) {
      rig.camera.position.set(bootMid.x + Math.sin(0.55) * 54, bootMid.y + 18, bootMid.z - Math.cos(0.55) * 45.9);
      rig.camera.lookAt(bootMid.x, bootMid.y + 2.5, bootMid.z + 6);
    } else {
      rig.updateCamera(cameraMode, 0.016, bootLead, bootMid, sim.speedMs, placeInCab, Boolean(trip.tow), tunnel(), clearView.follow(activeSpline));
    }
    rig.updateEnvironment(0.016, rig.camera.position, 0);
    train3d.update(
      {
        s: sim.s,
        speedMs: sim.speedMs,
        permittedKmh: 80,
        notch: sim.notch,
        direction: sim.direction,
        doorsOpen: sim.doorsOpen,
        doorClosingAnnouncing,
        doorProgress: sim.doorProgress,
        atpWarning: false,
        atoActive: (currentMode as GameMode) === 'ato',
        cameraMode: inLaunch ? 'chase' : cameraMode,
        nextStation: activeStations[targetStationIdx] ?? allStations[0],
        routeStations: trip.routeStations ?? trip.stations,
        stoppingStations: activeStations,
        distToNextM: (activeStations[targetStationIdx]?.s ?? sim.s) - sim.s,
        boardingPct: null,
        inService: true,
        dwellRemainingSec: null,
        switchedOff: !trainKey.on,
        weather: currentWeather,
        elapsedSec: 0,
        playerSec: 0,
        runElapsedSec: 0,
      },
      activeSpline
    );
    await passengersReady;
    await driverSeated;
    const bootWorldS = toWorldS(sim.s);
    stations3d.updateLights(bootWorldS, currentWeather);
    stations3d.updatePassengers(0.016, 0, sim.doorProgress, bootWorldS, trip.north, rig.camera.position, { riders: true, boarding: true });
    loader.progress(0.76);
    await graphicsCaughtUp(rig.renderer);
    // The cab as well, although it may be out of sight. The graphics chip prepares them while the page stays free.
    const prevCabVis = train3d.cab.group.visible;
    train3d.cab.group.visible = true;
    const compiled = rig.renderer.compileAsync(rig.scene, rig.camera);
    train3d.cab.group.visible = prevCabVis;
    await compiled;
    loader.progress(0.8);
    await graphicsCaughtUp(rig.renderer);
    await inSlices(finishShadersSteps(rig.renderer));
    await inSlices(uploadTexturesSteps(rig.renderer, rig.scene));
    await graphicsCaughtUp(rig.renderer);
    // And those of the platform picture on the desk, which the first stop needs
    await train3d.prewarmCctv(rig.renderer, rig.scene, activeSpline, sim.s);
    loader.progress(0.84);
    await graphicsCaughtUp(rig.renderer);
    rig.draw();
    await graphicsCaughtUp(rig.renderer);
    rig.draw();
  }

  // A link goes straight to its own place on the line, which is drawn there
  if (!settingUp) await drawFirst();

  // Non-blocking Open-Meteo.com live weather sync (unless user explicitly locked ?weather=)
  if (!explicitWeather) {
    void fetchKochiLiveWeather().then((info) => {
      if (!info) return;
      liveWeather = info;
      hud.setLiveWeather(info);
      if (!userOverrodeWeather) {
        applyWeatherAll(info.suggestedMode, info);
      }
    });
  }
  void liveWeather;

  // Fixed-timestep 60 Hz simulation loop with user-configurable FPS cap / Power Saver
  let lastFrameMs = performance.now();
  const couplerCamera = { from: new THREE.Vector3(), look: new THREE.Vector3(), title: 'Coupler' };
  let lastHudUpdate = 0;
  let freeCam: (() => void) | null = null;
  /** The trip shown on the train describers of the platforms. */
  let announcedTrip: Trip | null = null;
  let drawnSize = '';

  function frame(nowMs: number): void {
    requestAnimationFrame(frame);
    const fpsCap = currentGraphics.powerSaver ? 30 : currentGraphics.maxFps;
    if (fpsCap > 0 && nowMs - lastFrameMs < 1000 / fpsCap - 1.5) return;
    if (settingUp) return;

    // A slow frame must not slow the train: the simulation catches up on real elapsed time and
    // only gives up on long stalls (tab switched away, laptop asleep).
    const frameMs = nowMs - lastFrameMs;
    const frameDt = Math.min(0.5, frameMs / 1000);
    lastFrameMs = nowMs;

    syncPhoneStage();

    // Behind the picture on the first screen there is nothing to see, so the GPU can rest
    if (inLaunch && launch.backdrop.covers) return;

    // Auto-sync pause state with open Settings / Map overlays (Esc toggles cleanly!)
    const overlayOpen =
      !settings.root.classList.contains('hidden') ||
      !mapModal.root.classList.contains('hidden') ||
      !satelliteMap.root.classList.contains('hidden') ||
      !!touch?.menuOpen;
    // A friend's train does not wait
    const pause = (overlayOpen && !challenges.live) || firstDrive.holding;
    if (isPaused !== pause && !inLaunch) {
      setPaused(pause);
    }

    // Nothing moves behind the satellite map, so the last picture of the world stays up. Drawing it again,
    // blurred, would take the frames that dragging and zooming the map need. A resize clears it.
    rig.setDeskView(cameraMode === 'cab' && !inLaunch && cabControls.atDesk);
    const canvasSize = `${canvas.width} ${canvas.height}`;
    const resting = isPaused && !satelliteMap.root.classList.contains('hidden') && canvasSize === drawnSize;
    drawnSize = canvasSize;
    if (resting) return;

    // The Diwali show has its own way to ease off
    if (!currentGraphics.autoResolution || inLaunch || isPaused || diwaliView || !inFront(document)) steady.rest();
    else if (steady.note(frameMs, fpsCap)) rig.setResolution(steady.share);

    if (goingBack && !overlayOpen) stepBack(frameDt);

    friendRace.frame(sim);
    // Between stops the world runs at the speed the player picked. What the player does does not: the
    // cameras, the desk and the screens go by `frameDt`
    const speed = gameSpeed();
    pace = inLaunch || challenges.engaged ? 1 : easePace(pace, speed, isPaused ? 0 : frameDt);
    const worldDt = worldTime(frameDt, pace);
    const simDt = isPaused ? 0 : worldDt;
    elapsedRenderSec += simDt;
    elapsedPlayerSec += isPaused ? 0 : frameDt;
    if (inLaunch && stageMs) {
      sim.s = prevSimS = sim.s + stageMs * Math.min(0.1, simDt);
      sim.speedMs = stageMs;
    }
    if (diwaliView && challenges.playing) {
      // Whoever takes the lever wants to see the track; giving it back brings the window back
      const auto = currentMode === 'ato';
      if (wasAuto && !auto) {
        if (diwaliView !== 'cab') viewBefore = diwaliView;
        setDiwaliView('cab');
      } else if (!wasAuto && auto) setDiwaliView(viewBefore);
      wasAuto = auto;
      // The platform wall would hide the end of the show from the window
      if (!roseForFinale && currentMode === 'ato' && activeStations[activeStations.length - 1].s - sim.s < 95) {
        roseForFinale = true;
        if (diwaliView === 'window') setDiwaliView('drone');
      }
    }

    const targetSt = activeStations[targetStationIdx] ?? activeStations[activeStations.length - 1];
    if (challenges.playing && challenges.rules!.spline) activeSpline = challenges.rules!.spline();
    // A challenge that sets the grip of the rail replaces the ordinary wet rail
    let railGrip = gripNow();
    const isFinalSt = targetStationIdx >= activeStations.length - 1;
    const atpTargetS = (stationS: number): number => {
      const redM = redAheadM();
      if (redM !== null) return stopAtRed(sim.s + redM, sim.s, stationS);
      return yardLocking()?.atpTargetS(sim.s, stationS) ?? challenges.atpTargetS(rulesContext(), stationS);
    };
    let latestCbtc = protection(cbtc.update(sim.s, sim.speedMs, atpTargetS(targetSt.s), activeSpline, !railGrip && isRain(currentWeather), trip.tow?.share ?? railGrip?.atpShare ?? challengeBrakeFactor));

    if (!inLaunch && !runFinished && !isPaused) {
      // Against a friend both trains keep to one clock, also after a slow frame or a hidden tab
      if (challenges.live) steps.reset(Math.max(0, Math.min(3, friendRace.now - (challenges.rules as RaceRules).t)));
      else steps.add(simDt);
      while (steps.step()) {
        if (redsAllowed() && !trip.pinkC && !trip.airC) {
          moveTimetable(reds.update(FIXED_DT, toWorldS(sim.s), trip.north, sim.speedMs, homes), targetStationIdx);
        }
        const st = activeStations[targetStationIdx];
        const under = activeSpline.profileUnderTrain(sim.s, trip.tow?.lengthM ?? TRAIN_CONSTANTS.lengthM);
        yardLocking()?.update(FIXED_DT, sim.s);
        railGrip = gripNow();
        latestCbtc = protection(cbtc.update(sim.s, sim.speedMs, atpTargetS(st.s), activeSpline, !railGrip && isRain(currentWeather), trip.tow?.share ?? railGrip?.atpShare ?? challengeBrakeFactor));

        let commandNotch: Notch = manualNotch;
        let commandDemand: number | undefined;
        if (currentMode === 'ato' && trainKey.on) {
          sim.direction = 1;
          const atoOut = ato.update(
            FIXED_DT,
            sim,
            driverCbtc(latestCbtc),
            st.index,
            st.s,
            getDwellSec(),
            targetStationIdx >= activeStations.length - 1
          );
          commandNotch = atoOut.notch;
          commandDemand = atoOut.demandMs2;
          if (atoOut.requestDoorsOpen && sim.doorTarget === 0 && pendingDoorOpenTimer <= 0) {
            openDoorsSynced(st);
          }
          if (atoOut.requestDoorsClose && sim.doorTarget === 1) {
            closeDoorsAndAdvance(st);
          }
        }

        // Advance door announcement lead-in timers so speech precedes motion naturally
        if (pendingDoorOpenTimer > 0) {
          pendingDoorOpenTimer -= FIXED_DT;
          if (pendingDoorOpenTimer <= 0) {
            pendingDoorOpenTimer = 0;
            if (setDoorCommand(sim, true)) sound.playDoorSound();
          }
        }
        if (pendingDoorCloseTimer > 0) {
          pendingDoorCloseTimer -= FIXED_DT;
          if (pendingDoorCloseTimer <= 0) {
            pendingDoorCloseTimer = 0;
            if (setDoorCommand(sim, false)) sound.playDoorSound();
          }
        }

        // Approaching station chime / announcement (~240m out)
        const distToSt = st.s - sim.s;
        if (currentMode === 'ato' && sim.speedMs > 0.5 && distToSt < 300) autoDriven = true;
        // The whole train is past the platform and nobody stopped: count it as missed and carry on
        if (
          distToSt < -(TRAIN_CONSTANTS.lengthM + 10) && !st.isYard && !yardLocking() && sim.doorTarget === 0 &&
          challenges.playing && !challenges.rules!.runsThrough
        ) {
          challenges.missed(rulesContext(), st);
          if (runFinished) break;
        } else if (
          distToSt < -(TRAIN_CONSTANTS.lengthM + 10) && !st.isYard && !yardLocking() && sim.doorTarget === 0 &&
          targetStationIdx < activeStations.length - 1
        ) {
          if (!challenges.playing && !scoredStationIndices.has(st.index)) {
            scoredStationIndices.add(st.index);
            const missed = scoreMissedStop(st, sim.elapsedSec);
            stationScores.push(missed);
            showStop(missed);
          }
          headForNextStation();
        }
        // Where the driver cannot tell where the platform is, nothing is said before it is found
        const unknown = challenges.stopHidden(rulesContext());
        const approachFrom = challenges.playing && challenges.rules?.stopHidden ? 60 : 120;
        if (!unknown && distToSt < 240 && distToSt > approachFrom && announcedApproachIdx !== st.index) {
          announcedApproachIdx = st.index;
          if (tripService().riders) sound.triggerAnnouncement('arriving', st, 'left');
        }
        if (!unknown && distToSt <= 95 && distToSt > 10 && !st.isYard && announcedDoorsOpenIdx !== st.index) {
          announcedDoorsOpenIdx = st.index;
          if (tripService().riders) sound.triggerAnnouncement('doors_open', st, 'left');
        }

        // The guard stands at the head end of the platform: two short blasts to
        // clear the edge as the train runs in
        if (distToSt < 135 && distToSt > 40 && sim.speedMs > 4 && trip.scope !== 'rescue' && !challenges.rules?.runsThrough && !challenges.rules?.answer && whistledArrivalIdx !== st.index) {
          whistledArrivalIdx = st.index;
          sound.playGuardWhistle('arrival', distToSt * 0.6, -0.35);
        }

        // Track boarding % & auto-close doors cleanly once boarding reaches 100%!
        if (sim.doorsOpen && scoredStationIndices.has(st.index) && !runFinished) {
          dwellElapsed += FIXED_DT;
          const dwellTotal = getDwellSec();
          dwellCountdown = Math.max(0, dwellTotal - dwellElapsed);
          const pct = (dwellElapsed / Math.max(1, dwellTotal - 2)) * 100;
          if (pct >= 100 && sim.doorTarget === 1) {
            closeDoorsAndAdvance(st);
          }
        } else {
          dwellCountdown = null;
        }

        if (queuedJlnLine && toWorldS(sim.s) <= pinkOverlapMaxWorldS) {
          const nextLine = queuedJlnLine;
          queuedJlnLine = null;
          if (nextLine !== trips.lineAtJln(trip)) applyNonStopLineSwitch(nextLine);
        }

        // Control sets the way out once the train is switched on
        if (pointsLeft > 0 && trainKey.on) pointsLeft = Math.max(0, pointsLeft - FIXED_DT);
        // Unlock, slide over, lock. They go back once a train for Infopark is clear of them.
        const pointsTo = (trip.scope === 'pink' || queuedJlnLine === 'pink') && toPinkC(sim.s) < 260 ? 1 : 0;
        if (pointsPos !== pointsTo && pointsLeft < POINTS_SEC - 0.7) {
          const move = FIXED_DT / 3.2;
          pointsPos = pointsTo > pointsPos ? Math.min(1, pointsPos + move) : Math.max(0, pointsPos - move);
          if (pointsPos === pointsTo && canChooseLine()) sound.playNotchClick();
        }

        // Starter signal aspect release: wait until doors are shut, then count 1.4s -> GREEN!
        if (awaitingSignalGreen && !sim.doorsOpen && sim.doorTarget === 0) {
          signalClearTimer -= FIXED_DT;
          if (signalClearTimer <= 0 && pointsLeft <= 0) {
            awaitingSignalGreen = false;
            heldByChance = false;
            signalClearTimer = 0;
            if (clockFromGreen) sim.elapsedSec = 0;
            clockFromGreen = false;
            sound.playNotchClick();
            if (!runFinished && trip.scope !== 'rescue' && !challenges.rules?.runsThrough) sound.playGuardWhistle('departure', 14, -0.75);
            challenges.doorsShut(rulesContext());
          }
        }

        // Traction interlock: hold train until doors shut, lead-in done, AND starter signal turns GREEN!
        const signalHold =
          awaitingSignalGreen ||
          doorClosingAnnouncing ||
          sim.doorsOpen ||
          pendingDoorOpenTimer > 0 ||
          pendingDoorCloseTimer > 0;
        const trouble = challenges.trouble(rulesContext());
        if (trouble?.dead && commandNotch > 0) {
          commandNotch = manualNotch = 0;
          challenges.say('Nothing happens. The motors have no power.');
        }
        const effects = challenges.playing ? challenges.rules!.drive?.(rulesContext()) : undefined;
        const effectiveNotch: Notch = trouble?.notch
          ?? (effects?.stop ? -4 : (signalHold || effects?.hold) && commandNotch > 0 ? 0 : commandNotch);

        if (signalHold && commandDemand !== undefined) commandDemand = Math.min(0, commandDemand);

        protecting = latestCbtc.interventionActive;
        prevSimS = sim.s;
        stepPhysics(
          sim,
          {
            notch: effectiveNotch,
            demandMs2: commandDemand,
            grade: under.grade,
            radiusM: under.radius,
            atpIntervention: latestCbtc.interventionActive,
            monsoon: !railGrip && isRain(currentWeather),
            grip: railGrip?.grip,
            maxS: activeSpline.totalLengthM,
            towShare: trip.tow?.share,
            brakeFactor: effects?.brakeFactor ?? challengeBrakeFactor,
            tractionShare: effects?.tractionShare,
            dragMs2: effects?.dragMs2,
            dead: trouble?.dead,
          },
          FIXED_DT
        );
        // The trip is timed from the green signal, so the clock does not run before the key is turned
        if (!trainKey.on) sim.elapsedSec = 0;

        if (challenges.playing) {
          challenges.step(rulesContext(), FIXED_DT);
          if (runFinished) break;
          const guardM = challenges.answer();
          // Quieter from far off, but never lost under the motors: it is what the driver listens for
          if (guardM !== null) sound.playGuardWhistle('answer', guardM * 0.3, -0.35);
        }
      }
    }

    // Draw between the last two physics steps, so motion is even at any display refresh rate
    const alpha = isPaused || inLaunch || runFinished ? 1 : steps.between;
    const renderS = Math.abs(sim.s - prevSimS) < 2 ? prevSimS + (sim.s - prevSimS) * alpha : sim.s;

    // Update 3D world & audio
    const leadPose = activeSpline.sampleAt(renderS);
    const midPose = activeSpline.sampleAt(Math.max(0, renderS - 33));
    const worldS = toWorldS(renderS);
    const curTarget = activeStations[targetStationIdx] ?? activeStations[activeStations.length - 1];
    const distToStopM = curTarget.s - sim.s;
    const sky = inLaunch ? shotSky : challenges.sky(rulesContext());
    const stopHidden = !inLaunch && challenges.stopHidden(rulesContext());
    const boardHidden = stopHidden || (!inLaunch && !!sky?.sightM && distToStopM > sky.sightM);

    const holdRedSignal = sim.doorsOpen || awaitingSignalGreen;
    // The run to the yard has its own northbound starter signal, drawn with the depot
    const toYard = trip.scope === 'yard';
    const onRescue = trip.scope === 'rescue';
    const pinkC = toPinkC(renderS);
    const pinkS = pinkC < -1e5 ? -1e6 : pinkLine.axis.sAt(pinkC);
    /** The signal the train is heading for, among the starters of one of the lines. */
    const starter = (list: StationData[]): number => {
      const i = list.findIndex((st) => st.code === curTarget.code);
      return i < 0 ? list.length : trip.north ? list.length - 1 - i : i;
    };
    const blueIdx = starter(allStations);
    // Numbered in the direction of travel, and the pink line starts out the other way
    const pinkUp = trip.scope !== 'pinkReturn';
    const pinkI = pinkStations.findIndex((st) => st.code === curTarget.code);
    const pinkIdx = pinkI < 0 ? pinkStations.length : pinkUp ? pinkI : pinkStations.length - 1 - pinkI;
    const onAir = !!trip.airC;
    const airC = onAir ? trip.airC!(renderS) : -1e6;
    const airS = onAir ? airLine.axis.sAt(airC) : -1e6;
    const airUp = trip.scope !== 'airportReturn';
    const airI = airStations.findIndex((st) => st.code === curTarget.code);
    // Aluva comes before those, and the turnback after them
    const airIdx = !airUp ? airStations.length - 1 - airI : airI < 0 ? airLine.axis.stations.length : airI + 1;
    /** How dark it is round the train itself. */
    const trainDark = onAir ? darknessAt(airLine, airC) : 0;
    train3d.setUnderground(trainDark > 0.2);
    const called = scoredStationIndices.has(targetStationIdx);
    viaduct.signs.holdHome(inLaunch ? null : reds.redHome?.s ?? null, !inLaunch && !!currentPick.nonStop);
    viaduct.updateSignals(
      worldS,
      toYard || onRescue || onAir ? -1 : blueIdx,
      holdRedSignal && !toYard && !onRescue && !onAir && pinkC < 150,
      called ? new Set([blueIdx]) : new Set(),
      trip.north,
      onRescue ? new Set(['KLMT'].filter((code) => !challenges.signalClear(code))) : undefined,
      challenges.rules instanceof RaceRules && challenges.playing ? startLights(challenges.rules.t) : undefined
    );
    pinkViaduct.signs.update(pinkS, pinkIdx, holdRedSignal && !!trip.pinkC, called ? new Set([pinkIdx]) : new Set(), !pinkUp);
    if (onAir) {
      const w = airportWorld();
      w.group.visible = true;
      w.signs.update(airS, airIdx, holdRedSignal, called ? new Set([airIdx]) : new Set(), !airUp);
      w.update(airC);
      const sc = airportScenery();
      sc.group.visible = true;
      sc.update(airC, simDt, elapsedRenderSec, rig.camera);
    } else {
      if (airWorld) airWorld.group.visible = false;
      if (airScenery) airScenery.group.visible = false;
    }
    const alone = farInSmoke();
    for (const g of blueWorld) g.visible = !alone;
    if (!alone) viaduct.update(worldS);
    pinkViaduct.update(pinkC);
    pinkScenery.setReach(worldReachM());
    pinkScenery.update(pinkC, simDt, elapsedRenderSec, rig.camera);
    pinkViaduct.setPoints(smooth01(pointsPos));
    routeCard.update(routeCardState(), smooth01(pointsPos));
    if (trip.keepOut?.openS !== undefined && sim.s > trip.keepOut.openS) {
      trip.keepOut = undefined;
      scenery.setKeepOut(null);
    }
    const locking = yardLocking();
    const muttomIdx = activeStations.findIndex((st) => st.code === 'MUTT');
    const muttomDone = toYard && (Boolean(currentPick.nonStop) || targetStationIdx > muttomIdx);
    yardGuide.update(
      locking && !inLaunch
        ? {
            way: toYard ? 'in' : 'out',
            s: sim.s,
            muttomDone,
            atMuttom: toYard
              ? sim.doorsOpen || (scoredStationIndices.has(muttomIdx) && !muttomDone)
              : scoredStationIndices.has(muttomIdx),
            off: !trainKey.on,
            waiting: awaitingSignalGreen,
            secured: runFinished,
            interlocking: locking,
          }
        : null
    );
    const onCorridor = challenges.showing === 'corridor';
    const service = { ...(inLaunch && !onRescue ? { riders: !onCorridor, boarding: true } : tripService()), closed: challenges.closed };
    // The platforms ahead announce this train, unless it takes no passengers
    const announced = !inLaunch && service.boarding && !service.closed && !challenges.rules?.runsThrough ? trip : null;
    if (announced !== announcedTrip) {
      announcedTrip = announced;
      const train = announced && playerTrain(announced);
      stations3d.setPlayerTrain(train, trip.north);
      pinkStations3d.setPlayerTrain(train, !pinkUp);
      airWorld?.stations.setPlayerTrain(train, !airUp);
    }
    stations3d.updateLights(worldS, currentWeather, elapsedRenderSec, challenges.alone ? [] : scenery.aiTrains);
    pinkStations3d.updateLights(pinkS, currentWeather, elapsedRenderSec);
    airWorld?.stations.updateLights(airS, currentWeather, elapsedRenderSec);
    // Only the line the train is on has people making for its doors
    const nobody = { ...service, boarding: false };
    const onPink = pinkI >= 0;
    const onAirStop = airI >= 0;
    stations3d.updatePassengers(simDt, elapsedRenderSec, sim.doorProgress, worldS, trip.north, rig.camera.position, onPink || onAirStop ? nobody : service);
    pinkStations3d.updatePassengers(simDt, elapsedRenderSec, sim.doorProgress, pinkS, !pinkUp, rig.camera.position, onPink ? service : nobody);
    airWorld?.stations.updatePassengers(simDt, elapsedRenderSec, sim.doorProgress, airS, !airUp, rig.camera.position, onAirStop ? service : nobody);

    const dwellSecTotal = getDwellSec();
    const boardingPct =
      service.boarding && sim.doorsOpen && scoredStationIndices.has(curTarget.index)
        ? challenges.playing
          ? challenges.rules!.boardingPct?.(rulesContext()) ?? null
          : Math.min(100, (dwellElapsed / Math.max(1, dwellSecTotal - 2)) * 100)
        : null;

    const lever = inLaunch || currentMode === 'ato' ? sim.notch : leverNotch(manualNotch, sim.notch);
    const trainUpdatePayload = {
      s: renderS,
      speedMs: sim.speedMs,
      permittedKmh: latestCbtc.permittedSpeedKmh,
      notch: lever,
      direction: sim.direction,
      doorsOpen: sim.doorsOpen,
      doorClosingAnnouncing,
      doorProgress: sim.doorProgress,
      atpWarning: latestCbtc.overspeedWarning || latestCbtc.interventionActive,
      unprotected: challenges.unprotected,
      atoActive: (currentMode as GameMode) === 'ato',
      cameraMode: (inLaunch && !stageCab) || freeCam ? ('chase' as CameraMode) : cameraMode,
      nextStation: inLaunch ? allStations[0] : curTarget,
      routeStations: trip.routeStations ?? trip.stations,
      stoppingStations: activeStations,
      distToNextM: distToStopM,
      boardHidden,
      stopHidden,
      boardingPct,
      inService: service.riders,
      dwellRemainingSec: Number.isFinite(dwellCountdown) ? dwellCountdown : null,
      weather: currentWeather,
      elapsedSec: elapsedRenderSec,
      playerSec: elapsedPlayerSec,
      runElapsedSec: sim.elapsedSec,
      camera: onRescue && !trip.tow && distToStopM < 62 ? couplerCamera : undefined,
      markKmh: inLaunch ? null : challenges.markKmh(rulesContext()),
      dark: coachLight < 0.5 && trainKey.on,
      switchedOff: !trainKey.on,
      supplyLost,
    };
    if (onRescue) rescueWorld().update({ trip, s: renderS, clear: (id) => (id !== 'RS1' || !awaitingSignalGreen) && challenges.signalClear(id), elapsedSec: elapsedRenderSec });
    else rescueScene?.update(null);
    if (challenges.playing && challenges.rules instanceof FirstTrainRules) {
      firstTrainWorld().update(challenges.rules.items, elapsedRenderSec);
      rig.setDawnSight(challenges.sightM(rulesContext()));
    } else {
      firstTrainScene?.update(null, elapsedRenderSec);
      rig.setDawnSight(inLaunch ? shotSightM : null);
    }
    if (!challenges.playing) intercomVoice.end();
    else if (!isPaused) intercomVoice.update(challenges.voice, challenges.ringing);
    if (challenges.playing && challenges.rules instanceof Coach2Rules) {
      if (!voicesAsked && sound.mixer) {
        voicesAsked = true;
        intercomVoice.load(VOICE_LINES.map((l) => l.id));
      }
      const w = coach2World();
      w.update(challenges.rules, renderS, sim.doorProgress, simDt, rig.camera.position);
      trainUpdatePayload.camera ??= w.camera() ?? undefined;
    } else coach2Scene?.update(null, 0, 0, 0, rig.camera.position);
    if (onCorridor) {
      corridorWorld().update(true, challenges.rules instanceof CorridorRules ? challenges.rules : null, simDt, elapsedRenderSec);
    } else corridorScene?.update(false, null, 0, 0);
    const grey = challenges.playing && challenges.rules instanceof GreyMorningRules ? challenges.rules : null;
    const masked = !!sky && sky.smoke !== undefined;
    pinkStations3d.setMasked(masked);
    trainKit.setMasked(masked);
    if (sky?.smoke) smokeWorld().update({ spline: activeSpline, stations: activeStations, s: renderS, smoke: sky.smoke, sightM: sky.sightM!, share: smokeShare(currentGraphics), torn: grey?.torn(rulesContext()) }, elapsedRenderSec);
    else stationSmoke?.update(null, elapsedRenderSec);
    if (grey?.ahead) slowTrainWorld().update({ spline: activeSpline, tailS: grey.ahead.s, sightM: sky!.sightM! }, rig.camera.position);
    else slowTrain?.update(null, rig.camera.position);
    const rainK = rig.setStorm(sky, simDt, skyAtOnce);
    skyAtOnce = false;
    // The first drops bring on the wipers and the headlights; the world gets wet little by little
    if (!inLaunch && sky && rainK > 0.02 !== isRain(currentWeather)) showWeather(rainK > 0.02 ? 'day-rain' : 'day');
    const wet = sky ? wetnessIn(rainK) : rainOf(currentWeather);
    if (Math.abs(wet - wetShown) > 0.015 || (wet !== wetShown && wet % 1 === 0)) dressWorld(wet);
    // The rain stays outside the tunnel
    const rainHere = rainK * (1 - trainDark);
    train3d.cab.setRain(rainHere);
    if (onRescue && trainUpdatePayload.camera) rescueWorld().couplerView(couplerCamera.from, couplerCamera.look);

    cabControls.noTip = challenges.unprotected || firstDrive.on;
    cabControls.setMode(
      trainUpdatePayload.cameraMode !== 'cab' || inLaunch ? 'off' : isPaused || runFinished ? 'paused' : 'on'
    );
    cabControls.update(frameDt);
    train3d.update(trainUpdatePayload, activeSpline);
    if (closeUpWaiting) {
      trainKit.setCloseUp(closeUpWaiting.kit, closeUpWaiting.at);
      closeUpWaiting = null;
    }
    // After a run the story shows the glass as it was brought
    const tea = inLaunch && !stageTea ? null : challenges.rules instanceof TeaRules ? challenges.rules.glass : stageTea ? FRESH_TEA : null;
    train3d.cab.setTea(tea, Math.min(0.1, simDt));
    if (teaStall) teaStall.update(worldS, elapsedRenderSec);
    updatePowerCut(simDt, worldS);

    const race = challenges.rules instanceof RaceRules ? challenges.rules : null;
    const racing = race && challenges.playing ? race : null;
    if (racing) {
      raceWorld().update(isPaused ? 0 : simDt, {
        feel: racing.feel(rulesContext()), playerS: renderS, speedMs: sim.speedMs, ghost: racing.ghostNow((alpha - 1) * FIXED_DT),
      });
    } else if (inLaunch && challenges.showing === 'race') {
      raceWorld().update(simDt, { feel: STILL, playerS: renderS, speedMs: 0, ghost: { s: renderS, speedMs: 0, flags: 0 } });
    } else {
      raceScene?.update(0, null);
    }
    const lights = racing && racing.t < 1 ? JSON.stringify(startLights(racing.t)) : '';
    if (lights && !isPaused && lights !== lastLights) raceSound.beat(racing!.t >= 0);
    if (!isPaused) lastLights = lights;
    if (racing && !isPaused) {
      const feel = racing.feel(rulesContext());
      raceSound.update({
        speedMs: sim.speedMs, push: feel.push / feel.liftAt, sliding: feel.sliding, lifting: feel.lifting, stopping: racing.wear.check !== null,
        flats: feel.flats, heat: racing.wear.heat, sway: feel.sway, brake: Math.min(1, Math.max(0, -sim.demandMs2)),
        rival: raceWorld().rivalNear(), rivalStrain: raceWorld().rivalStrain(),
      });
    } else raceSound.update(null);

    scenery.setOtherTrains(!challenges.alone);
    if (!farInSmoke()) {
      // No time passes on the way back, but the world is to be made bit by bit, as on a drive, and not all at once
      scenery.update(worldS, goingBack ? 1e-6 : simDt, elapsedRenderSec, trip.north);
      railway?.update(worldS);
      landmarks.update(elapsedRenderSec, rig.camera.position);
      periyar?.update(elapsedRenderSec);
    }
    airPlanes?.update(elapsedRenderSec);
    if (!farInSmoke()) street.update(worldS);

    let cameraTrackS = renderS;
    if (director) {
      director(rig.camera, frameDt);
    } else if (inLaunch && !stageCab) {
      // Gentle scenic orbit over the Aluva station & parked Alstom Metropolis
      const orbitAngle = Math.sin(elapsedRenderSec * 0.16) * 0.35 + 0.55;
      const dist = 54;
      rig.camera.position.set(
        midPose.x + Math.sin(orbitAngle) * dist,
        midPose.y + 18 + Math.sin(elapsedRenderSec * 0.25) * 1.5,
        midPose.z - Math.cos(orbitAngle) * dist * 0.85
      );
      rig.camera.lookAt(midPose.x, midPose.y + 2.5, midPose.z + 6);
    } else if (diwali && diwaliView && diwaliView !== 'cab') {
      diwali.placeCamera(diwaliView, Math.min(0.1, frameDt));
    } else {
      cameraTrackS = rig.updateCamera(
        cameraMode,
        frameDt,
        leadPose,
        midPose,
        sim.speedMs,
        placeInCab,
        Boolean(trip.tow),
        tunnel(),
        cameraMode === 'cab' ? undefined : clearView.follow(activeSpline)
      );
      raceScene?.shakeCamera(rig.camera, cameraMode === 'cab');
    }
    freeCam?.();
    train3d.cab.syncLight(rig.camera, rig.renderer, rig.sunLight);

    depot3d.update({
      camera: rig.camera.position,
      elapsedSec: elapsedRenderSec,
      yardS: onRescue ? (trip.tow ? renderS : rescueTrack.mirror(renderS)) + rescueToYard : toYard && !inLaunch ? renderS : null,
      rescue: onRescue,
      starterRed: onRescue ? !challenges.signalClear('MUTT') : toYard && !inLaunch && (!muttomDone || holdRedSignal),
      interlocking: onRescue
        ? { signals: yardSignals.yard.signals.map((sig) => ({ ...sig, clear: challenges.signalClear(sig.id) })) }
        : yardSignals.yard,
      exit: trip.scope === 'yardOut' && !inLaunch ? { s: renderS, interlocking: yardSignals.yardOut } : null,
    });
    // Behind the album the sky goes on
    diwali?.update(Math.min(0.1, simDt), frameDt * 1000, worldS, diwaliView, !!diwaliView && challenges.playing);
    diwaliBar.setVisible(!!diwaliView && challenges.playing && !isPaused);
    if (diwaliView) {
      diwaliBar.update({
        view: { window: 'Window seat', cab: 'Front', roof: 'Roof level', drone: 'From the air' }[diwaliView],
        auto: currentMode === 'ato', soft: bangsSoft, pictures: pictures.length, place: diwali?.moment?.name ?? '', driving: diwaliView === 'cab',
      });
    }
    rig.updateEnvironment(worldDt, rig.camera.position, elapsedRenderSec);
    if (onAir) {
      const eyeAirC = inLaunch || freeCam ? airC : trip.airC!(cameraTrackS);
      const dark = darknessAt(airLine, eyeAirC);
      rig.setTunnelDarkness(dark);
      airportWorld().setUnderground(dark > 0.5);
    } else {
      rig.setTunnelDarkness(0);
    }
    // Render real live 3D platform CCTV feed into the right cab screen when at a station!
    // A phone driver looks above the desk, and only sees the screens after dragging the view
    // On the way back the station only flies past, and the screen would flicker
    if (!inLaunch && !goingBack && !(PHONE && cabControls.look.pitch > -0.05)) {
      train3d.renderLiveCctv(rig.renderer, rig.scene, trainUpdatePayload, activeSpline);
    }
    if (diwali) diwali.draw();
    else rig.draw();
    goingBack?.trail?.add(frameDt, goingBack.way.pace);
    if (wantsPicture) keepPicture();

    sound.update(
      sim.speedMs,
      {
        effortMs2: (sim.tractiveEffortKn * 1000) / sim.massKg,
        regenMs2: (sim.regenKn * 1000) / sim.massKg,
        brakeBar: sim.brakeCylinderBar,
      },
      // Rain is heard in the game only, not on the first screens or in the stories before a run
      inLaunch ? 0 : rainHere,
      !inLaunch && (latestCbtc.overspeedWarning || latestCbtc.interventionActive),
      !inLaunch && !isPaused && !runFinished && sim.sliding
    );

    // Update HUD at ~20 Hz to keep DOM ultra-light
    if (!inLaunch && nowMs - lastHudUpdate > 50) {
      lastHudUpdate = nowMs;
      challenges.draw(rulesContext());
      if (challenges.ringing && !isPaused && elapsedPlayerSec - buzzedAt > 1.7) {
        buzzedAt = elapsedPlayerSec;
        sound.playIntercomBuzz();
      }
      const startS = activeStations[0].s;
      const endS = activeStations[activeStations.length - 1].s;
      const routeProgress = Math.max(0, Math.min(1, (sim.s - startS) / Math.max(1, endS - startS)));
      const scoreTotal = stationScores.reduce((acc, s) => acc + (autoStops.has(s.stationCode) ? 0 : s.totalPts), 0);
      const lastScoredDelta =
        stationScores.length > 0 ? stationScores[stationScores.length - 1].scheduleDeltaSec : 0;
      const liveDelta =
        sim.elapsedSec > curTarget.schedSec ? sim.elapsedSec - curTarget.schedSec : lastScoredDelta;

      const now: HudUpdateData = {
        switchedOff: !trainKey.on,
        speedKmh: sim.speedMs * 3.6,
        permittedKmh: sim.direction === -1 ? 25 : latestCbtc.permittedSpeedKmh,
        staticLimitKmh: latestCbtc.staticLimitKmh,
        overspeedWarning: latestCbtc.overspeedWarning,
        brakeSoon: latestCbtc.brakeSoon,
        interventionActive: latestCbtc.interventionActive,
        direction: sim.direction,
        nextRestriction: latestCbtc.nextRestriction,
        notch: lever,
        atoEnabled: currentMode === 'ato',
        doorsOpen: sim.doorsOpen,
        canOpenDoors: sim.speedMs <= 0.25 && Math.abs(distToStopM) <= 45,
        trainS: sim.s,
        nextStation: curTarget,
        stations: activeStations,
        distToStopM,
        boardHidden,
        stopHidden,
        routeProgress,
        stationIdx: targetStationIdx,
        totalStations: activeStations.length,
        scoreTotal,
        scheduleDeltaSec: liveDelta,
        runElapsedSec: sim.elapsedSec,
        signalState: holdRedSignal ? 'red' : 'green',
        heldByChance,
        redAheadM: redAheadM(),
        cameraMode,
        facingDesk: cabControls.facingDesk,
        muted: sound.isMuted,
        gameSpeed: speed,
        chosenSpeed,
        speedLock: speedLock(),
        line: trip.pinkC ? 'Pink Line' : trip.airC ? 'Airport Line' : 'Blue Line',
        gradePct: leadPose.grade * 100,
        weather: currentWeather,
        place: challenges.playing ? challenges.rules!.place?.(rulesContext()) : undefined,
        mode: currentMode,
        dwellRemainingSec: Number.isFinite(dwellCountdown) ? dwellCountdown : null,
        hint: challenges.hint(rulesContext()),
        boardingPct,
        stoppedCleanly:
          sim.speedMs < 0.2 && Math.abs(distToStopM) <= 25 && !scoredStationIndices.has(curTarget.index),
        spline: activeSpline,
        // The map data is keyed by distance along the Blue Line
        osmData: trip.pinkC || trip.airC ? null : mapData,
      };
      if (touch) {
        touch.update({
          ...now,
          doorsClosing: doorClosingAnnouncing || (sim.doorsOpen && sim.doorTarget === 0),
          route: routeCardState(),
          challenge: challenges.engaged,
          finished: runFinished,
        });
      } else {
        hud.update(now);
      }
      freeCards?.update(currentMode === 'ato', overlayOpen || runFinished);
      if (firstDrive.on) {
        const view = driveView(now);
        if (view.distM < RETRY_M) clockBefore[view.leg] ??= sim.elapsedSec;
        firstDrive.update(view, overlayOpen);
      }
    }
    void isFinalSt;
  }

  if (import.meta.env.DEV) {
    // Dev-only inspection handle (stripped from production builds)
    (window as unknown as Record<string, unknown>).__km = {
      rig, scenery, train3d, cabControls, stations3d, viaduct, pinkViaduct, pinkStations3d, pinkScenery, pinkLine, airLine, airportWorld, chooseLine, changeTrack, challenges, coach2World, intercomVoice, landmarks, sound, hud, THREE, forwardSpline, allStations,
      get sim() { return sim; }, get gameSpeed() { return gameSpeed(); }, get pace() { return pace; }, changeSpeed,
      get diwali() { return diwali; }, setDiwaliView, takePicture, launchOwn, get pictures() { return pictures; },
      clearView, trips, startTrip, reds, applyWeatherAll, backToLaunch, launch, progress, firstDrive, startFirstDrive,
      get trip() { return { ...trip, targetStationIdx, stationScores, awaitingSignalGreen }; },
      setNotch: (n: Notch) => { currentMode = 'drive'; manualNotch = n; },
      setFreeCam: (fn: (() => void) | null) => { freeCam = fn; },
    };
    // ?unlock=1&challenge=coach2 opens the page at a challenge, also at one that is not finished
    const linked = qp.get('challenge') as ChallengeId | null;
    if (linked) whenReady(() => challenges.openPage(linked));
  }

  // Picked while the last of the world was being made
  if (dressedFor !== currentWeather) applyWeatherAll(currentWeather);
  requestAnimationFrame(frame);
  worldReady = true;
  worldDone();
}
