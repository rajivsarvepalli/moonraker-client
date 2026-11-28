import { ExponentialBackoff } from './exponentialBackoff';

describe('ExponentialBackoff', () => {
  it('rejects an invalid base', () => {
    expect(() => new ExponentialBackoff(-1)).toThrow();
    expect(() => new ExponentialBackoff(1.5)).toThrow();
  });

  it('rejects an invalid expMax', () => {
    expect(() => new ExponentialBackoff(10, -1)).toThrow();
    expect(() => new ExponentialBackoff(10, 2.5)).toThrow();
  });

  it('produces an unbounded exponential sequence', () => {
    const backoff = new ExponentialBackoff(1000);

    expect(backoff.current).toBe(1000);
    expect(backoff.retries).toBe(0);
    expect(backoff.next()).toBe(2000);
    expect(backoff.next()).toBe(4000);
    expect(backoff.next()).toBe(8000);
    expect(backoff.current).toBe(8000);
    expect(backoff.retries).toBe(3);
  });

  it('respects expMax', () => {
    const backoff = new ExponentialBackoff(100, 2);

    expect(backoff.next()).toBe(200);
    expect(backoff.next()).toBe(400);
    expect(backoff.next()).toBe(400);
    expect(backoff.next()).toBe(400);
    expect(backoff.retries).toBe(4);
  });

  it('allows a base of zero', () => {
    const backoff = new ExponentialBackoff(0);

    expect(backoff.next()).toBe(0);
  });

  it('resets state', () => {
    const backoff = new ExponentialBackoff(100, 2);
    backoff.next();
    backoff.next();

    backoff.reset();

    expect(backoff.current).toBe(100);
    expect(backoff.retries).toBe(0);
    expect(backoff.next()).toBe(200);
  });
});
