export interface RetryPolicy {
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
}

export function calculateRetryDelayMs(
  attemptNumber: number,
  policy: RetryPolicy,
  random: () => number = Math.random
): number {
  if (!Number.isInteger(attemptNumber) || attemptNumber < 1) {
    throw new RangeError('Attempt number must be a positive integer.');
  }
  const randomValue = random();
  if (randomValue < 0 || randomValue > 1) {
    throw new RangeError('Random source must return a value between zero and one.');
  }

  const exponent = Math.min(attemptNumber - 1, 52);
  const baseDelay = Math.min(policy.maxDelayMs, policy.initialDelayMs * 2 ** exponent);
  const jitter = 1 - policy.jitterRatio + 2 * policy.jitterRatio * randomValue;
  return Math.min(policy.maxDelayMs, Math.max(0, Math.floor(baseDelay * jitter)));
}

export function getRetryAt(
  attemptNumber: number,
  now: Date,
  policy: RetryPolicy,
  random: () => number = Math.random
): Date | null {
  if (attemptNumber >= policy.maxAttempts) return null;
  return new Date(now.getTime() + calculateRetryDelayMs(attemptNumber, policy, random));
}
