// A fake Web Audio context for the tests of `GameAudio`: it records the sources that were created and started, and the linear ramps of the gains.
// `stubAudioFiles` serves the real manifests of the music and the map in place of the network.

import { readFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { type MapManifest, MAP_MANIFEST_URL, MUSIC_MANIFEST_URL, type MusicManifest } from "./audio-manifest";

export const MUSIC = JSON.parse(readFileSync(path.resolve(__dirname, "../../public/assets/audio/music/manifest.json"), "utf8")) as MusicManifest;
export const MAP_MANIFEST = JSON.parse(readFileSync(path.resolve(__dirname, "../../public/assets/audio/map/manifest.json"), "utf8")) as MapManifest;

export interface FakeSource {
  buffer: unknown;
  playbackRate: { value: number };
  loop: boolean;
  startedAt: number | undefined;
  stoppedAt: number | undefined;
  onended?: () => void;
  connect: (node: unknown) => unknown;
  start: (when?: number) => void;
  stop: (when?: number) => void;
}

/** A sound file that cannot be decoded is served as a single byte (see `stubAudioFiles`). */
const UNDECODABLE_BYTES = 1;

export function fakeContext() {
  const sources: FakeSource[] = [];
  const ramps: [number, number][] = [];
  /** The filters and shapers the sound went through (an old speaker is made of them). */
  const filters: string[] = [];
  const node = (extra: object = {}) => ({
    connect: (next: unknown) => next,
    gain: { value: 1, setValueAtTime: () => undefined, linearRampToValueAtTime: (value: number, at: number) => void ramps.push([value, at]), setTargetAtTime: () => undefined, cancelScheduledValues: () => undefined },
    ...extra,
  });
  const context = {
    currentTime: 10,
    state: "running",
    destination: {},
    resume: () => Promise.resolve(),
    createGain: () => node(),
    createBiquadFilter: () => {
      filters.push("biquad");
      return node({ type: "", frequency: {}, Q: {}, gain: { value: 0 } });
    },
    createWaveShaper: () => {
      filters.push("waveshaper");
      return node({ curve: null });
    },
    createDynamicsCompressor: () => node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createBufferSource: () => {
      const source: FakeSource = { buffer: undefined, playbackRate: { value: 1 }, loop: false, startedAt: undefined, stoppedAt: undefined, connect: (next) => next, start: (when) => void (source.startedAt = when ?? 0), stop: (when) => void (source.stoppedAt = when ?? 0) };
      sources.push(source);
      return source;
    },
    // Every decoded file is an object of its own, so that the sources can be told apart by their buffer.
    decodeAudioData: (data: ArrayBuffer) => (data.byteLength === UNDECODABLE_BYTES ? Promise.reject(new Error("cannot decode")) : Promise.resolve({ duration: 1 })),
  };
  return { context, sources, ramps, filters };
}

/**
 * Serves the manifests of the music and the map by their URLs, a Hero manifest without sounds and a few bytes for every sound file; a file whose URL
 * contains one of `failing` cannot be decoded. Returns the URLs that were fetched.
 */
export function stubAudioFiles(failing: readonly string[] = []): string[] {
  const requested: string[] = [];
  const manifests: Record<string, unknown> = { [MUSIC_MANIFEST_URL]: MUSIC, [MAP_MANIFEST_URL]: MAP_MANIFEST };
  const manifestAt = (url: string) => manifests[url] ?? { assets: {} };
  vi.stubGlobal("AudioContext", class {});
  vi.stubGlobal("fetch", (url: string) => {
    requested.push(url);
    const bytes = failing.some((name) => url.includes(name)) ? UNDECODABLE_BYTES : 8;
    return Promise.resolve({ json: () => Promise.resolve(manifestAt(url)), arrayBuffer: () => Promise.resolve(new ArrayBuffer(bytes)) });
  });
  return requested;
}

/** The buffers `audio` has decoded, by their key (`music:menu`, `map:loop.bed`). */
export const buffersOf = (audio: object) => (audio as { buffers: Map<string, unknown> }).buffers;

/** The sources that play one of the buffers whose key starts with `prefix`. */
export function sourcesOf(audio: object, sources: readonly FakeSource[], prefix: string): FakeSource[] {
  const buffers = new Set([...buffersOf(audio)].filter(([key]) => key.startsWith(prefix)).map(([, buffer]) => buffer));
  return sources.filter((source) => buffers.has(source.buffer));
}
