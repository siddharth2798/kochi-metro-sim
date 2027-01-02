// SPDX-License-Identifier: GPL-3.0-or-later

export interface LodInfo {
  count: number;
  tris: number;
  pos: number;
  nor: number;
  uv: number;
  mask: number;
  idx: number;
}
export interface PersonInfo {
  name: string;
  walk: boolean;
  sit: boolean;
  floor: number;
  neck: [number, number, number];
  /** The middle of the head, its turn to the left and down in degrees, and its size. */
  head: { at: [number, number, number]; turn: [number, number]; size: number };
  bones: Record<string, [number, number, number][]>;
  lod: LodInfo[];
}

export interface PeopleData {
  people: PersonInfo[];
  /** The corners of all figures, at the places given in `lod`. Everyone reads the same copy, so nobody may write to it. */
  bin: ArrayBuffer;
}

export const PEOPLE_BASE = `${import.meta.env?.BASE_URL ?? '/'}people/`;

export async function getFile(url: string): Promise<Response> {
  const file = await fetch(url);
  if (!file.ok) throw new Error(`${url}: ${file.status}`);
  return file;
}

/** The file is packed by us, as web hosts do not pack binary files on the way. */
export async function unpacked(file: Response): Promise<ArrayBuffer> {
  const raw = await file.arrayBuffer();
  const start = new Uint8Array(raw, 0, 2);
  // A host that knows the ending may have had the browser unpack it already
  if (start[0] !== 0x1f || start[1] !== 0x8b) return raw;
  if (typeof DecompressionStream !== 'undefined') {
    return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  // Safari before 16.4
  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  return gunzipSync(new Uint8Array(raw)).slice().buffer as ArrayBuffer;
}

let data: Promise<PeopleData> | null = null;
/** All figures. The stations of every line share them, so they are fetched once and kept. */
export function peopleData(): Promise<PeopleData> {
  data ??= Promise.all([
    getFile(`${PEOPLE_BASE}people.json`).then((r) => r.json() as Promise<{ people: PersonInfo[] }>),
    getFile(`${PEOPLE_BASE}people.bin.gzip`).then(unpacked),
  ]).then(
    ([{ people }, bin]) => ({ people, bin }),
    (err: unknown) => {
      // The next line to be built tries again
      data = null;
      throw err;
    }
  );
  return data;
}
