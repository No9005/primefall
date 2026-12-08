/** Animation progress is a number from 0 (not started) to 1 (done); `clamp01` keeps a raw ratio in that range. */
export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
