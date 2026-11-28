import { ArrayQueue } from './arrayQueue';

describe('ArrayQueue', () => {
  it('starts empty', () => {
    const queue = new ArrayQueue<number>();

    expect(queue.isEmpty()).toBe(true);
    expect(queue.length()).toBe(0);
    expect(queue.peek()).toBeUndefined();
    expect(queue.read()).toBeUndefined();
  });

  it('reads in FIFO order', () => {
    const queue = new ArrayQueue<string>();
    queue.add('first');
    queue.add('second');

    expect(queue.length()).toBe(2);
    expect(queue.peek()).toBe('first');
    expect(queue.read()).toBe('first');
    expect(queue.peek()).toBe('second');
    expect(queue.read()).toBe('second');
    expect(queue.isEmpty()).toBe(true);
  });

  it('iterates over elements in order', () => {
    const queue = new ArrayQueue<number>();
    queue.add(1);
    queue.add(2);
    queue.add(3);
    const seen: number[] = [];

    queue.forEach((element) => seen.push(element));

    expect(seen).toEqual([1, 2, 3]);
  });

  it('clears all elements', () => {
    const queue = new ArrayQueue<number>();
    queue.add(1);
    queue.add(2);

    queue.clear();

    expect(queue.isEmpty()).toBe(true);
    expect(queue.length()).toBe(0);
    expect(queue.read()).toBeUndefined();
  });
});
