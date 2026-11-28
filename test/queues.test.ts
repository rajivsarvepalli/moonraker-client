import { ArrayQueue } from '../src/websocket/queue/arrayQueue';
import { RingQueue } from '../src/websocket/queue/ringQueue';

describe('ArrayQueue', () => {
  it('behaves like a FIFO queue', () => {
    const queue = new ArrayQueue<number>();

    expect(queue.isEmpty()).toBe(true);
    expect(queue.length()).toBe(0);
    expect(queue.peek()).toBeUndefined();
    expect(queue.read()).toBeUndefined();

    queue.add(1);
    queue.add(2);
    queue.add(3);

    expect(queue.length()).toBe(3);
    expect(queue.peek()).toBe(1);
    expect(queue.read()).toBe(1);
    expect(queue.read()).toBe(2);
    expect(queue.peek()).toBe(3);
    expect(queue.length()).toBe(1);
  });

  it('clears and iterates over elements', () => {
    const queue = new ArrayQueue<string>();
    queue.add('a');
    queue.add('b');

    const seen: string[] = [];
    queue.forEach((element) => seen.push(element));
    expect(seen).toEqual(['a', 'b']);

    queue.clear();
    expect(queue.isEmpty()).toBe(true);
    expect(queue.length()).toBe(0);
  });
});

describe('RingQueue', () => {
  it('rejects invalid capacities', () => {
    expect(() => new RingQueue<number>(0)).toThrow();
    expect(() => new RingQueue<number>(-1)).toThrow();
    expect(() => new RingQueue<number>(1.5)).toThrow();
  });

  it('drops the oldest element when full', () => {
    const queue = new RingQueue<number>(2);

    queue.add(1);
    queue.add(2);
    expect(queue.length()).toBe(2);

    queue.add(3);
    expect(queue.length()).toBe(2);
    expect(queue.peek()).toBe(2);
    expect(queue.read()).toBe(2);
    expect(queue.read()).toBe(3);
    expect(queue.isEmpty()).toBe(true);
  });

  it('wraps around correctly over many writes and reads', () => {
    const queue = new RingQueue<number>(3);

    for (let i = 0; i < 10; i++) {
      queue.add(i);
    }

    expect(queue.length()).toBe(3);
    expect(queue.peek()).toBe(7);
    expect(queue.read()).toBe(7);
    expect(queue.read()).toBe(8);
    expect(queue.read()).toBe(9);
    expect(queue.read()).toBeUndefined();
  });

  it('iterates in insertion order', () => {
    const queue = new RingQueue<string>(2);
    queue.add('a');
    queue.add('b');
    queue.add('c');

    const seen: string[] = [];
    queue.forEach((element) => seen.push(element));
    expect(seen).toEqual(['b', 'c']);
  });

  it('clears all elements', () => {
    const queue = new RingQueue<number>(2);
    queue.add(1);
    queue.add(2);
    queue.clear();

    expect(queue.isEmpty()).toBe(true);
    expect(queue.length()).toBe(0);
    expect(queue.peek()).toBeUndefined();
    expect(queue.read()).toBeUndefined();
  });
});
