// A token bucket per connection: a burst is allowed, the long-run rate is capped. Pure: time comes in as `now`.

export interface RateBucket {
  tokens: number;
  updatedAt: number;
}

/** @internal Exported for its test. */
export const RATE_BURST = 20;
const RATE_PER_SECOND = 5;

export const newBucket = (now: number): RateBucket => ({ tokens: RATE_BURST, updatedAt: now });

/** Takes one message from the bucket; `allowed` is false when the connection sends too fast. */
export function takeMessage(bucket: RateBucket, now: number): { bucket: RateBucket; allowed: boolean } {
  const refilled = Math.min(RATE_BURST, bucket.tokens + (Math.max(0, now - bucket.updatedAt) / 1000) * RATE_PER_SECOND);
  if (refilled < 1) return { bucket: { tokens: refilled, updatedAt: now }, allowed: false };
  return { bucket: { tokens: refilled - 1, updatedAt: now }, allowed: true };
}
