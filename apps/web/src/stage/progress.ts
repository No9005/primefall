/** Animation progress is a number from 0 (not started) to 1 (done); `clamp01` keeps a raw ratio in that range. */
export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A linear keyframe track: `[time, value]` pairs in time order; before the first and after the last it holds the end value. */
export type Track = readonly (readonly [number, number])[];

export function sampleTrack(track: Track, time: number): number {
  const first = track[0]!;
  if (time <= first[0]) return first[1];
  for (let i = 1; i < track.length; i++) {
    const [t1, v1] = track[i]!;
    if (time <= t1) {
      const [t0, v0] = track[i - 1]!;
      return v0 + ((v1 - v0) * (time - t0)) / (t1 - t0);
    }
  }
  return track[track.length - 1]![1];
}

/** Deterministic noise in 0..1 from two integers (no Math.random: the same input always looks the same). */
export function noise(a: number, b: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
