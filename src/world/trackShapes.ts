// SPDX-License-Identifier: GPL-3.0-or-later
//
// Cross-sections of the metro's viaduct and track, shared by the main line and the yard spur so both
// are built from the same parts. Points are [right, up] in metres from the track or deck centre, with
// the rail top close to 0.06.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Profile } from './geoKit';

export const HALF_GAUGE = 1.435 / 2 + 0.036;
export const DECK_TOP = -0.42;
export const DECK_BOTTOM = -0.7;
export const GIRDER_BOTTOM = -2.3;
/** Third rail, from the centre of its track. */
export const THIRD_RAIL_M = 1.2;
export const CLIP_SPACING_M = 0.65;
export const BRACKET_SPACING_M = 3;

/** Edge wall whose track-side face is `inner` metres from the centre; `side` 1 is the right. */
export function parapetAt(inner: number, side: 1 | -1): Profile {
  const p: Profile = [[inner, 1.02], [inner + 0.26, 1.02], [inner + 0.38, -0.85], [inner, -0.85]];
  return side === 1 ? p : p.map(([r, u]) => [-r, u] as [number, number]).reverse();
}

export const iGirder = (r: number): Profile => [
  [r - 0.4, -0.7], [r + 0.4, -0.7], [r + 0.4, -0.84], [r + 0.11, -1.0], [r + 0.11, -1.85],
  [r + 0.31, -2.02], [r + 0.31, -2.3], [r - 0.31, -2.3], [r - 0.31, -2.02], [r - 0.11, -1.85],
  [r - 0.11, -1.0], [r - 0.4, -0.84],
];

export const tube = (r: number, u: number, d = 0.05): Profile => [
  [r - d / 2, u + d / 2], [r + d / 2, u + d / 2], [r + d / 2, u - d / 2], [r - d / 2, u - d / 2],
];

export const plinthAt = (r: number): Profile => [[r - 0.3, -0.12], [r + 0.3, -0.12], [r + 0.34, -0.42], [r - 0.34, -0.42]];

export const railWeb = (r: number): Profile => [
  [r - 0.036, 0.056], [r + 0.036, 0.056], [r + 0.036, 0.022], [r + 0.009, 0.004], [r + 0.009, -0.09],
  [r + 0.075, -0.118], [r - 0.075, -0.118], [r - 0.009, -0.09], [r - 0.009, 0.004], [r - 0.036, 0.022],
];

export const railTop = (r: number): Profile => [[r - 0.034, 0.062], [r + 0.034, 0.062]];

export const thirdCover = (r: number): Profile => [
  [r - 0.09, 0.24], [r + 0.09, 0.24], [r + 0.1, 0.1], [r + 0.075, 0.1], [r + 0.06, 0.2], [r - 0.06, 0.2],
  [r - 0.075, 0.1], [r - 0.1, 0.1],
];

export const contactRail = (r: number): Profile => [[r - 0.035, 0.17], [r + 0.035, 0.17], [r + 0.035, 0.09], [r - 0.035, 0.09]];

/** Covered cable trough standing on the deck. */
export const troughAt = (r: number): Profile => [[r - 0.42, -0.08], [r + 0.42, -0.08], [r + 0.42, -0.42], [r - 0.42, -0.42]];

export const HANDRAIL_UPS = [1.3, 1.58, 1.86];
export const CABLE_UPS = [0.35, 0.5, 0.65];

/** Boxes as one geometry, each [wide, high, deep, x, y, z], without the undersides, which nobody sees. */
function boxes(list: ReadonlyArray<readonly [number, number, number, number, number, number]>): THREE.BufferGeometry {
  const parts = list.map(([w, h, d, x, y, z]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  const merged = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  // A box's fourth face is the one below: six corners out of its thirty-six
  merged.setIndex(Array.from(merged.index!.array).filter((_, i) => Math.floor((i % 36) / 6) !== 3));
  return merged;
}
/** Base plate under a rail with a spring clip on either side of it. */
export const clipGeometry = (): THREE.BufferGeometry =>
  boxes([[0.37, 0.028, 0.2, 0, -0.008, 0], [0.075, 0.055, 0.12, -0.115, 0.03, 0], [0.075, 0.055, 0.12, 0.115, 0.03, 0]]);
/** Stand of the third rail: a foot on the deck, a post, and the arm that holds the cover. */
export const bracketGeometry = (): THREE.BufferGeometry =>
  boxes([[0.22, 0.05, 0.2, 0, -0.375, 0], [0.08, 0.44, 0.08, 0, -0.15, 0], [0.3, 0.09, 0.1, 0, 0.1, 0]]);

export const HAMMERHEAD_W = 8.2;
export const HAMMERHEAD_H = 1.6;

/** Pier head under the girders, its top at 0. */
export function hammerheadGeometry(): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  sh.moveTo(-4.1, 0);
  sh.lineTo(4.1, 0);
  sh.lineTo(4.1, -0.75);
  sh.lineTo(1.25, -1.75);
  sh.lineTo(-1.25, -1.75);
  sh.lineTo(-4.1, -0.75);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 2.1, bevelEnabled: false });
  g.translate(0, 0, -1.05);
  return g;
}

export const columnGeometry = (segments = 20): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(0.95, 0.95, 1, segments, 1, true).translate(0, 0.5, 0);

/** The viaduct's materials that the yard spur also uses. */
export interface TrackMaterials {
  concrete: THREE.MeshStandardMaterial;
  deck: THREE.MeshStandardMaterial;
  /** Top of the deck in full detail. */
  bed: THREE.MeshStandardMaterial;
  /** Loose concrete pieces and painted things, both with colours of their own. */
  slab: THREE.MeshStandardMaterial;
  paint: THREE.MeshStandardMaterial;
  plinth: THREE.MeshStandardMaterial;
  railHead: THREE.MeshStandardMaterial;
  railWeb: THREE.MeshStandardMaterial;
  third: THREE.MeshStandardMaterial;
  galv: THREE.MeshStandardMaterial;
  cable: THREE.MeshStandardMaterial;
  pier: THREE.MeshStandardMaterial;
  lamp: THREE.MeshStandardMaterial;
  clip: THREE.MeshStandardMaterial;
}

/** Main-line piers stand every 25 m from chainage 12, on 3.4 m bases. */
export const PIER_FIRST_M = 12;
export const PIER_SPACING_M = 25;
/**
 * Where a pier of that grid really stands, or null for none. Over the Vyttila flyover the line has one
 * longer span, so that no pier comes down through the flyover's deck. North of Ernakulam Junction one
 * pier stands 12 m early, between two sidings that cross below the line. At Kalamassery and beside
 * Ernakulam Town one stands a few metres early, before the first track of the railway, and at Edappally one
 * before the carriageways of NH 66.
 */
const MOVED_PIERS = new Map([[10937, 10930.5], [22512, 22499], [19312, 19300], [7187, 7181], [16037, 16034]]);
export function pierAt(s: number): number | null {
  return s === 22487 ? null : MOVED_PIERS.get(s) ?? s;
}
export function clearOfPier(s: number): boolean {
  for (const at of MOVED_PIERS.values()) if (Math.abs(s - at) < 2.4) return false;
  const d = (((s - PIER_FIRST_M) % PIER_SPACING_M) + PIER_SPACING_M) % PIER_SPACING_M;
  return Math.min(d, PIER_SPACING_M - d) > 2.4;
}
