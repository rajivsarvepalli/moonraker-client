jest.mock('ws', () => {
  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    static instances: MockWebSocket[] = [];

    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;

    readyState = 0;
    bufferedAmount = 0;
    extensions = '';
    binaryType: 'nodebuffer' | 'arraybuffer' | 'fragments' = 'nodebuffer';
    readonly sent: unknown[] = [];
    readonly listeners: Map<string, (event: unknown) => void> = new Map();
    closed = false;
    closeCode?: number;
    closeReason?: string;

    constructor(public url?: string, public protocols?: string | string[]) {
      MockWebSocket.instances.push(this);
    }

    addEventListener(type: string, listener: (event: unknown) => void): void {
      this.listeners.set(type, listener);
    }

    removeEventListener(type: string): void {
      this.listeners.delete(type);
    }

    send(data: unknown): void {
      this.sent.push(data);
    }

    close(code?: number, reason?: string): void {
      this.closed = true;
      this.closeCode = code;
      this.closeReason = reason;
      this.readyState = this.CLOSED;
      this.emit('close', { code, reason });
    }

    open(): void {
      this.readyState = this.OPEN;
      this.emit('open', {});
    }

    emit(type: string, event: unknown): void {
      this.listeners.get(type)?.(event);
    }
  }

  return { __esModule: true, default: MockWebSocket };
});

import WebSocket from 'ws';
import { Backoff } from './backoff/backoff';
import { ArrayQueue } from './queue/arrayQueue';
import { Websocket } from './websocketClient';
import { WebsocketEvent } from './websocketEvent';

const MockWebSocket = WebSocket as unknown as {
  instances: Array<{
    url?: string;
    protocols?: string | string[];
    readyState: number;
    bufferedAmount: number;
    extensions: string;
    binaryType: string;
    sent: unknown[];
    closed: boolean;
    closeCode?: number;
    closeReason?: string;
    open: () => void;
    close: (code?: number, reason?: string) => void;
    emit: (type: string, event: unknown) => void;
    listeners: Map<string, unknown>;
  }>;
};

class ImmediateBackoff implements Backoff {
  retries = 0;
  current = 1;

  next(): number {
    this.retries++;
    return this.current;
  }

  reset(): void {
    this.retries = 0;
  }
}

const lastInstance = () => MockWebSocket.instances[MockWebSocket.instances.length - 1];

describe('Websocket', () => {
  beforeEach(() => {
    MockWebSocket.instances.length = 0;
    jest.useRealTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('exposes url, protocols, and defaults', () => {
    const websocket = new Websocket('ws://example.com', ['proto']);

    expect(websocket.url).toBe('ws://example.com');
    expect(websocket.protocols).toEqual(['proto']);
    expect(websocket.buffer).toBeUndefined();
    expect(websocket.maxRetries).toBeUndefined();
    expect(websocket.instantReconnect).toBeUndefined();
    expect(websocket.backoff).toBeUndefined();
    expect(websocket.closedByUser).toBe(false);
    expect(websocket.lastConnection).toBeUndefined();
    expect(websocket.readyState).toBe(0);
    expect(websocket.bufferedAmount).toBe(0);
    expect(websocket.extensions).toBe('');
    expect(websocket.binaryType).toBe('nodebuffer');
    expect(websocket.underlyingWebsocket).toBe(lastInstance());

    websocket.close();
  });

  it('delivers open events and tracks the last connection', () => {
    const websocket = new Websocket('ws://example.com');
    const listener = jest.fn();
    websocket.addEventListener(WebsocketEvent.open, listener);

    lastInstance().open();

    expect(listener).toHaveBeenCalled();
    expect(websocket.lastConnection).toBeInstanceOf(Date);
    expect(websocket.readyState).toBe(1);
    expect(websocket.isOpen).toBe(true);

    websocket.close();
  });

  it('sends directly when open', () => {
    const websocket = new Websocket('ws://example.com');
    lastInstance().open();

    websocket.send('hello');

    expect(lastInstance().sent).toEqual(['hello']);
    websocket.close();
  });

  it('buffers while connecting and flushes on open', () => {
    const buffer = new ArrayQueue<string>();
    const websocket = new Websocket('ws://example.com', undefined, { buffer });

    websocket.send('one');
    websocket.send('two');
    expect(lastInstance().sent).toEqual([]);

    lastInstance().open();

    expect(lastInstance().sent).toEqual(['one', 'two']);
    expect(buffer.isEmpty()).toBe(true);
    websocket.close();
  });

  it('drops messages when closed by the user', () => {
    const buffer = new ArrayQueue<string>();
    const websocket = new Websocket('ws://example.com', undefined, { buffer });

    websocket.close();
    websocket.send('ignored');

    expect(lastInstance().sent).toEqual([]);
    expect(buffer.isEmpty()).toBe(true);
  });

  it('drops messages when no buffer is configured and the socket is closed', () => {
    const websocket = new Websocket('ws://example.com');

    websocket.send('ignored');
    expect(lastInstance().sent).toEqual([]);

    websocket.close();
  });

  it('adds and removes listeners', () => {
    const websocket = new Websocket('ws://example.com');
    const first = jest.fn();
    const second = jest.fn();

    websocket.addEventListener(WebsocketEvent.message, first);
    websocket.addEventListener(WebsocketEvent.message, second);
    websocket.removeEventListener(WebsocketEvent.message, first);

    lastInstance().emit('message', { data: 'body' });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(websocket, { data: 'body' });
    websocket.close();
  });

  it('supports once listeners', () => {
    const websocket = new Websocket('ws://example.com');
    const listener = jest.fn();

    websocket.addEventListener(WebsocketEvent.message, listener, { once: true });
    lastInstance().emit('message', { data: 'first' });
    lastInstance().emit('message', { data: 'second' });

    expect(listener).toHaveBeenCalledTimes(1);
    websocket.close();
  });

  it('dispatches error events', () => {
    const websocket = new Websocket('ws://example.com');
    const listener = jest.fn();

    websocket.addEventListener(WebsocketEvent.error, listener);
    lastInstance().emit('error', { message: 'boom' });

    expect(listener).toHaveBeenCalledWith(websocket, { message: 'boom' });
    websocket.close();
  });

  it('does not retry when no backoff is configured', () => {
    const websocket = new Websocket('ws://example.com');

    lastInstance().close();

    expect(MockWebSocket.instances).toHaveLength(1);
    websocket.close();
  });

  it('does not retry after a user close', () => {
    jest.useFakeTimers();
    const websocket = new Websocket('ws://example.com');
    lastInstance().open();

    websocket.close();
    jest.advanceTimersByTime(10000);

    expect(MockWebSocket.instances).toHaveLength(1);
    expect(websocket.closedByUser).toBe(true);
  });

  it('retries with backoff and disconnects and reconnect events', () => {
    jest.useFakeTimers();
    const websocket = new Websocket('ws://example.com', undefined, {
      retry: { backoff: new ImmediateBackoff(), maxRetries: 1 },
    });
    const reconnectListener = jest.fn();
    websocket.addEventListener(WebsocketEvent.reconnect, reconnectListener);
    lastInstance().open();

    lastInstance().close();
    expect(MockWebSocket.instances).toHaveLength(1);
    jest.advanceTimersByTime(1);

    expect(MockWebSocket.instances).toHaveLength(2);
    lastInstance().open();

    expect(reconnectListener).toHaveBeenCalled();
    expect(websocket.backoff?.retries).toBe(0);
    websocket.close();
  });

  it('stops retrying once maxRetries is reached', () => {
    jest.useFakeTimers();
    const backoff = new ImmediateBackoff();
    const websocket = new Websocket('ws://example.com', undefined, {
      retry: { backoff, maxRetries: 1 },
    });

    lastInstance().open();
    lastInstance().close();
    jest.advanceTimersByTime(1);

    expect(MockWebSocket.instances).toHaveLength(2);
    lastInstance().close();
    jest.advanceTimersByTime(1);

    expect(MockWebSocket.instances).toHaveLength(2);
    websocket.close();
  });

  it('reconnects immediately when instantReconnect is enabled', () => {
    jest.useFakeTimers();
    const backoff = new ImmediateBackoff();
    const websocket = new Websocket('ws://example.com', undefined, {
      retry: { backoff, instantReconnect: true, maxRetries: 1 },
    });

    lastInstance().close();
    jest.advanceTimersByTime(0);

    expect(MockWebSocket.instances).toHaveLength(2);
    websocket.close();
  });

  it('clears a scheduled retry when closed', () => {
    jest.useFakeTimers();
    const websocket = new Websocket('ws://example.com', undefined, {
      retry: { backoff: new ImmediateBackoff() },
    });

    lastInstance().close();
    websocket.close();
    jest.advanceTimersByTime(10);

    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('exposes and updates websocket properties', () => {
    const websocket = new Websocket('ws://example.com');
    const underlying = lastInstance();

    underlying.bufferedAmount = 12;
    underlying.extensions = 'ext';
    underlying.binaryType = 'arraybuffer';

    expect(websocket.bufferedAmount).toBe(12);
    expect(websocket.extensions).toBe('ext');
    expect(websocket.binaryType).toBe('arraybuffer');

    websocket.binaryType = 'fragments';
    expect(underlying.binaryType).toBe('fragments');

    websocket.close(1000, 'done');
    expect(underlying.closeCode).toBe(1000);
    expect(underlying.closeReason).toBe('done');
  });
});
