// SPDX-License-Identifier: GPL-3.0-or-later
//
// What makes the train read as metal and lacquer: soft shade where its parts meet, worked out once and kept in
// the corners of the model, and a skyline in its reflections. Neither needs a texture or a second pass.
import * as THREE from 'three';

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

export interface CoachShape {
  /** The end with the nose has no gangway to darken it. */
  cab: boolean;
  /** Middles of the air-conditioning units, and half their length with the ramps. */
  units: readonly number[];
  unitHalf: number;
}

/** How much daylight reaches a place on a coach, 0 to 1. */
export function daylightAt(key: string, x: number, y: number, z: number, shape: CoachShape): number {
  const out = Math.abs(x);
  const gangway = shape.cab ? -z : Math.abs(z);
  const end = 1 - 0.4 * smooth(10.15, 10.7, gangway);
  switch (key) {
    case 'roof': {
      const gap = Math.min(...shape.units.map((u) => Math.max(0, Math.abs(z - u) - shape.unitHalf)));
      return end * mix(0.55, 1, smooth(0, 0.5, gap));
    }
    case 'dark':
      // Running gear: dim towards the middle of the track and up against the floor
      return y > 1 ? 1 : mix(0.34, 0.9, smooth(0.95, 1.3, out)) * mix(1, 0.75, smooth(0.55, 0.88, y));
    case 'mask':
      return mix(0.62, 1, smooth(0.95, 1.5, y)) * (z < 7.6 ? mix(0.8, 1, smooth(7.3, 7.6, z)) : 1);
    case 'steel':
    case 'paint':
      if (y > 3.36) return end * mix(0.58, 1, smooth(3.4, 3.84, y));
      // Poles and rails inside keep their own light
      if (out < 1.3) return 1;
      return end * mix(0.6, 1, smooth(0.85, 1.6, y)) * (1 - 0.22 * smooth(2.8, 3.1, y));
    case 'inside':
      // The lining is dim under the seats and up against the ceiling
      return out < 1.25 ? 1 : mix(0.66, 1, smooth(1.1, 1.75, y)) * mix(1, 0.9, smooth(2.7, 3.1, y));
    default:
      return 1;
  }
}

/** Keeps that shade in the colours of a coach's corners. */
export function shadeCoach(set: Map<string, THREE.BufferGeometry>, shape: CoachShape): Map<string, THREE.BufferGeometry> {
  for (const [key, g] of set) {
    const { position, color } = g.attributes;
    if (!color) continue;
    for (let i = 0; i < position.count; i++) {
      const k = daylightAt(key, position.getX(i), position.getY(i), position.getZ(i), shape);
      if (k < 1) color.setXYZ(i, color.getX(i) * k, color.getY(i) * k, color.getZ(i) * k);
    }
  }
  return set;
}

/**
 * The sky map of the scene is a plain gradient, so smooth things mirror nothing in particular. This cuts a
 * line of trees and roofs into what the train mirrors, with loose cloud above and the pale deck below. It scales
 * the map's own light, so night, rain and tunnels need nothing more. `gain` is the strength of the lacquer.
 */
export function mirrorSkyline<M extends THREE.MeshStandardMaterial>(m: M, gain = 1): M {
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <lights_fragment_maps>',
      /* glsl */ `#include <lights_fragment_maps>
      #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
      {
        vec3 away = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
        float round = atan( away.z, away.x );
        float soft = 0.015 + material.roughness * 0.55;
        float skyline = 0.07 + 0.028 * sin( round * 11.0 ) + 0.018 * sin( round * 29.0 + 1.3 );
        // Glass is the smoothest thing on the train, and mirrors the most
        float clear = 1.0 - smoothstep( 0.05, 0.16, material.roughness );
        float bank = away.y * 9.0 + 0.7 * sin( round * 3.0 ) + 0.35 * sin( round * 7.0 + away.y * 6.0 );
        float cloud = smoothstep( 0.1, 1.0, sin( bank ) * 0.8 + 0.3 * sin( round * 4.0 + bank ) );
        float sky = 1.0 + cloud * ( 0.25 + 0.9 * clear ) * ( 1.0 - material.roughness );
        float land = mix( 0.3, 0.85, smoothstep( 0.0, - 0.45, away.y ) );
        radiance *= mix( land, sky, smoothstep( skyline - soft, skyline + soft, away.y ) ) * ${gain.toFixed(3)} * ( 1.0 + clear );
      }
      #endif`
    );
  };
  m.customProgramCacheKey = () => `skyline-${gain.toFixed(3)}`;
  return m;
}
