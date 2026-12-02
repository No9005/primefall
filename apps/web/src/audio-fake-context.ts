// A fake Web Audio context for the tests of `GameAudio`: it records the sources that were created and started, and the linear ramps of the gains.

export interface FakeSource {
  buffer: unknown;
  startedAt: number | undefined;
  stoppedAt: number | undefined;
  onended?: () => void;
  connect: (node: unknown) => unknown;
  start: (when?: number) => void;
  stop: (when: number) => void;
}

export function fakeContext() {
  const sources: FakeSource[] = [];
  const ramps: [number, number][] = [];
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
    createDynamicsCompressor: () => node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createBufferSource: () => {
      const source: FakeSource = { buffer: undefined, startedAt: undefined, stoppedAt: undefined, connect: (next) => next, start: (when) => void (source.startedAt = when ?? 0), stop: (when) => void (source.stoppedAt = when) };
      sources.push(source);
      return source;
    },
    decodeAudioData: () => Promise.resolve({ duration: 1 }),
  };
  return { context, sources, ramps };
}
