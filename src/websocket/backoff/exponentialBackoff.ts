import { Backoff } from './backoff';

/**
 * ExponentialBackoff increases the backoff-time exponentially.
 * An optional maximum can be provided as an upper bound to the
 * exponent and thus to the returned backoff.
 *
 * The series can be described as ('i' is the current step/retry):
 *    backoff = base * 2^i                | without bound
 *    backoff = base * 2^min(i, expMax)   | with bound
 *
 * `maxDelayMs` can be used to cap the delay even when no exponent bound
 * is provided.
 *
 * Example:
 *
 * 1) Without bound:
 *   base = 1000, expMax = undefined
 *   backoff = 1000 * 2^0 = 1000 // first retry
 *   backoff = 1000 * 2^1 = 2000 // second retry
 *   backoff = 1000 * 2^2 = 4000 // ...doubles with every retry
 *   backoff = 1000 * 2^3 = 8000
 *   backoff = 1000 * 2^4 = 16000
 *   ... // and so on
 *
 * 2) With bound:
 *  base = 1000, expMax = 3
 *  backoff = 1000 * 2^0 = 1000 // first retry
 *  backoff = 1000 * 2^1 = 2000 // second retry
 *  backoff = 1000 * 2^2 = 4000 // third retry
 *  backoff = 1000 * 2^3 = 8000 // maximum reached, don't increase further
 *  backoff = 1000 * 2^3 = 8000
 *  backoff = 1000 * 2^3 = 8000
 *  ... // and so on
 */
export class ExponentialBackoff implements Backoff {
  private readonly base: number;
  private readonly expMax?: number;
  private readonly maxDelayMs?: number;
  private i: number;
  private _retries = 0;
  private nextDelay: number;

  /**
   * Creates a new ExponentialBackoff.
   * @param base the base of the exponentiation
   * @param expMax the maximum exponent, no bound if undefined
   * @param maxDelayMs optional maximum delay in milliseconds
   */
  constructor(base: number, expMax?: number, maxDelayMs?: number) {
    if (!Number.isInteger(base) || base < 0) {
      throw new Error('Base must be a positive integer or zero');
    }
    if (expMax !== undefined && (!Number.isInteger(expMax) || expMax < 0)) {
      throw new Error('ExpMax must be a undefined, a positive integer or zero');
    }
    if (
      maxDelayMs !== undefined &&
      (!Number.isInteger(maxDelayMs) || maxDelayMs <= 0)
    ) {
      throw new Error('MaxDelayMs must be undefined or a positive integer');
    }

    this.base = base;
    this.expMax = expMax;
    this.maxDelayMs = maxDelayMs;
    this.i = 0;
    this.nextDelay = this.calculateDelay();
  }

  get retries() {
    return this._retries;
  }

  get current(): number {
    return this.nextDelay;
  }

  next(): number {
    const delay = this.nextDelay;

    this._retries++;
    this.i =
      this.expMax === undefined
        ? this.i + 1
        : Math.min(this.i + 1, this.expMax);
    this.nextDelay = this.calculateDelay();

    return delay;
  }

  reset(): void {
    this._retries = 0;
    this.i = 0;
    this.nextDelay = this.calculateDelay();
  }

  private calculateDelay(): number {
    const delay = this.base * Math.pow(2, this.i);
    return this.maxDelayMs === undefined
      ? delay
      : Math.min(delay, this.maxDelayMs);
  }
}
