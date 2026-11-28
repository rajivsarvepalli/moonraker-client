jest.mock('ws', () => {
  class MockWebSocket {
    static instances: MockWebSocket[] = [];

    readonly OPEN = 1;
    readyState = 0;
    readonly listeners: Map<string, (event: unknown) => void> = new Map();

    constructor(public url?: string, public protocols?: string | string[]) {
      MockWebSocket.instances.push(this);
    }

    addEventListener(type: string, listener: (event: unknown) => void): void {
      this.listeners.set(type, listener);
    }

    removeEventListener(type: string): void {
      this.listeners.delete(type);
    }

    send(): void { /* no-op */ }

    close(): void { /* no-op */ }

    open(): void {
      this.readyState = this.OPEN;
      this.listeners.get('open')?.({});
    }
  }

  return { __esModule: true, default: MockWebSocket };
});

import { ExponentialBackoff } from './backoff/exponentialBackoff';
import { ArrayQueue } from './queue/arrayQueue';
import { WebsocketBuilder } from './websocketClientBuilder';

describe('WebsocketBuilder', () => {
  it('starts with only the url set', () => {
    const builder = new WebsocketBuilder('ws://example.com');

    expect(builder.url).toBe('ws://example.com');
    expect(builder.protocols).toBeUndefined();
    expect(builder.maxRetries).toBeUndefined();
    expect(builder.instantReconnect).toBeUndefined();
    expect(builder.backoff).toBeUndefined();
    expect(builder.buffer).toBeUndefined();
  });

  it('configures protocols, retries, backoff, and buffer immutably', () => {
    const backoff = new ExponentialBackoff(100);
    const buffer = new ArrayQueue<string>();
    const builder = new WebsocketBuilder('ws://example.com');

    expect(builder.withProtocols(['a', 'b'])).toBe(builder);
    expect(builder.withMaxRetries(3)).toBe(builder);
    expect(builder.withInstantReconnect(true)).toBe(builder);
    expect(builder.withBackoff(backoff)).toBe(builder);
    expect(builder.withBuffer(buffer)).toBe(builder);

    expect(builder.protocols).toEqual(['a', 'b']);
    expect(builder.maxRetries).toBe(3);
    expect(builder.instantReconnect).toBe(true);
    expect(builder.backoff).toBe(backoff);
    expect(builder.buffer).toBe(buffer);

    expect(builder.withProtocols(undefined).protocols).toBeUndefined();
    expect(builder.withMaxRetries(undefined).maxRetries).toBeUndefined();
    expect(builder.withInstantReconnect(undefined).instantReconnect).toBeUndefined();
    expect(builder.withBackoff(undefined).backoff).toBeUndefined();
    expect(builder.withBuffer(undefined).buffer).toBeUndefined();
  });

  it('registers listeners for every event type', () => {
    const builder = new WebsocketBuilder('ws://example.com');
    const listener = jest.fn();

    expect(builder.onOpen(listener)).toBe(builder);
    expect(builder.onClose(listener)).toBe(builder);
    expect(builder.onError(listener)).toBe(builder);
    expect(builder.onMessage(listener)).toBe(builder);
    expect(builder.onRetry(listener)).toBe(builder);
    expect(builder.onReconnect(listener)).toBe(builder);

    const websocket = builder.build();

    expect(websocket.url).toBe('ws://example.com');
    expect(websocket.maxRetries).toBeUndefined();
    websocket.close();
  });

  it('builds a websocket with configured options', () => {
    const backoff = new ExponentialBackoff(10);
    const listener = jest.fn();
    const builder = new WebsocketBuilder('ws://example.com')
      .withProtocols('proto')
      .withMaxRetries(2)
      .withInstantReconnect(true)
      .withBackoff(backoff)
      .onOpen(listener);
    const websocket = builder.build();

    expect(websocket.url).toBe('ws://example.com');
    expect(websocket.protocols).toBe('proto');
    expect(websocket.maxRetries).toBe(2);
    expect(websocket.instantReconnect).toBe(true);
    expect(websocket.backoff).toBe(backoff);

    const mockModule = jest.requireMock('ws') as {
      default: { instances: Array<{ open: () => void }> };
    };
    mockModule.default.instances[mockModule.default.instances.length - 1].open();
    expect(listener).toHaveBeenCalled();
    websocket.close();
  });
});
