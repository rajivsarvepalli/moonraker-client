import { ExponentialBackoff } from '../src/websocket/backoff/exponentialBackoff';

describe('ExponentialBackoff', () => {
  it('returns the base delay on the first retry', () => {
    const backoff = new ExponentialBackoff(1000);

    expect(backoff.current).toBe(1000);
    expect(backoff.next()).toBe(1000);
    expect(backoff.retries).toBe(1);
    expect(backoff.next()).toBe(2000);
    expect(backoff.retries).toBe(2);
    expect(backoff.next()).toBe(4000);
  });

  it('caps the exponent when expMax is supplied', () => {
    const backoff = new ExponentialBackoff(1000, 3);

    expect(backoff.next()).toBe(1000);
    expect(backoff.next()).toBe(2000);
    expect(backoff.next()).toBe(4000);
    expect(backoff.next()).toBe(8000);
    expect(backoff.next()).toBe(8000);
    expect(backoff.retries).toBe(5);
  });

  it('caps the absolute delay with maxDelayMs', () => {
    const backoff = new ExponentialBackoff(100, undefined, 500);

    expect(backoff.next()).toBe(100);
    expect(backoff.next()).toBe(200);
    expect(backoff.next()).toBe(400);
    expect(backoff.next()).toBe(500);
    expect(backoff.next()).toBe(500);
  });

  it('resets the series', () => {
    const backoff = new ExponentialBackoff(100, 2, 1000);

    backoff.next();
    backoff.next();
    expect(backoff.retries).toBe(2);

    backoff.reset();
    expect(backoff.retries).toBe(0);
    expect(backoff.current).toBe(100);
    expect(backoff.next()).toBe(100);
  });

  it('validates constructor arguments', () => {
    expect(() => new ExponentialBackoff(-1)).toThrow();
    expect(() => new ExponentialBackoff(1.5)).toThrow();
    expect(() => new ExponentialBackoff(1, -1)).toThrow();
    expect(() => new ExponentialBackoff(1, 1.5)).toThrow();
    expect(() => new ExponentialBackoff(1, 1, 0)).toThrow();
    expect(() => new ExponentialBackoff(1, 1, 1.5)).toThrow();
  });
});
