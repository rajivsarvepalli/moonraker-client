import { RingQueue } from './ringQueue';

describe('RingQueue', () => {
  it('rejects an invalid capacity', () => {
    expect(() => new RingQueue(0)).toThrow();
    expect(() => new RingQueue(-1)).toThrow();
    expect(() => new RingQueue(1.5)).toThrow();
  });

  it('starts empty', () => {
    const queue = new RingQueue<number>(2);

    expect(queue.isEmpty()).toBe(true);
    expect(queue.length()).toBe(0);
    expect(queue.peek()).toBeUndefined();
    expect(queue.read()).toBeUndefined();
  });

  it('reads in FIFO order', () => {
    const queue = new RingQueue<number>(3);
    queue.add(1);
    queue.add(2);
    queue.add(3);

    expect(queue.length()).toBe(3);
    expect(queue.peek()).toBe(1);
    expect(queue.read()).toBe(1);
    expect(queue.read()).toBe(2);
    expect(queue.read()).toBe(3);
    expect(queue.read()).toBeUndefined();
  });

  it('drops the oldest element when full', () => {
    const queue = new RingQueue<number>(2);
    queue.add(1);
    queue.add(2);
    queue.add(3);

    expect(queue.length()).toBe(2);
    expect(queue.read()).toBe(2);
    expect(queue.read()).toBe(3);
  });

  it('wraps around the ring buffer', () => {
    const queue = new RingQueue<number>(3);
    queue.add(1);
    queue.add(2);
    queue.read();
    queue.add(3);
    queue.add(4);
    queue.add(5);

    const seen: number[] = [];
    queue.forEach((element) => seen.push(element));

    expect(seen).toEqual([3, 4, 5]);
    expect(queue.length()).toBe(3);
  });

  it('iterates over empty and non-empty queues', () => {
    const queue = new RingQueue<number>(2);
    const seen: number[] = [];
    queue.forEach((element) => seen.push(element));
    expect(seen).toEqual([]);

    queue.add(7);
    queue.forEach((element) => seen.push(element));
    expect(seen).toEqual([7]);
  });

  it('clears all elements', () => {
    const queue = new RingQueue<number>(2);
    queue.add(1);
    queue.add(2);
    queue.add(3);

    queue.clear();

    expect(queue.isEmpty()).toBe(true);
    expect(queue.length()).toBe(0);
    expect(queue.peek()).toBeUndefined();
  });
});
