/**
 * A Backoff produces a series of numbers that are used to determine
 * the delay between connection-retries. Values are expected to be in milliseconds.
 */
export interface Backoff {
    /**
     * The number of retries. Starts at 0, increases by 1 for each call to next(). Resets to 0 when reset() is called.
     */
    readonly retries: number;

    /**
     * The delay that will be returned by the next call to next().
     */
    readonly current: number;

    /**
     * Returns the current number in the series, then advances to the next
     * number.
     * @return the current number in the series
     */
    next(): number;

    /**
     * Resets the series to its initial state.
     */
    reset(): void;
  }