import { createServer as createNetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { ExponentialBackoff } from '../src/websocket/backoff/exponentialBackoff';
import { ArrayQueue } from '../src/websocket/queue/arrayQueue';
import { Websocket } from '../src/websocket/websocketClient';
import { WebsocketBuilder } from '../src/websocket/websocketClientBuilder';
import { WebsocketEvent } from '../src/websocket/websocketEvent';
import type {
  ReconnectEventDetail,
  RetryEventDetail,
} from '../src/websocket/websocketEvent';
import { createTestServer, waitFor } from './testServer';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function unusedWsUrl(): Promise<string> {
  const server = createNetServer();
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', resolve),
  );
  const address = server.address() as AddressInfo;
  const port = address.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `ws://127.0.0.1:${port}`;
}

describe('WebsocketBuilder', () => {
  it('exposes the configured options', () => {
    const backoff = new ExponentialBackoff(100);
    const buffer = new ArrayQueue<string>();
    const heartbeat = { intervalMs: 1000, timeoutMs: 2000 };
    const builder = new WebsocketBuilder('ws://example.test')
      .withProtocols(['one'])
      .withMaxRetries(4)
      .withInstantReconnect(true)
      .withBackoff(backoff)
      .withBuffer(buffer)
      .withConnectionOptions({ handshakeTimeout: 1000 })
      .withHeartbeat(heartbeat);

    expect(builder.url).toBe('ws://example.test');
    expect(builder.protocols).toEqual(['one']);
    expect(builder.maxRetries).toBe(4);
    expect(builder.instantReconnect).toBe(true);
    expect(builder.backoff).toBe(backoff);
    expect(builder.buffer).toBe(buffer);
    expect(builder.connectionOptions).toEqual({ handshakeTimeout: 1000 });
    expect(builder.heartbeat).toEqual(heartbeat);
  });

  it('registers built-in event listeners', async () => {
    const server = await createTestServer();
    const openListener = jest.fn();
    const closeListener = jest.fn();
    const errorListener = jest.fn();
    const messageListener = jest.fn();

    try {
      const socket = new WebsocketBuilder(server.wsUrl)
        .onOpen(openListener)
        .onClose(closeListener)
        .onError(errorListener)
        .onMessage(messageListener)
        .build();

      await waitFor(() => openListener.mock.calls.length === 1);
      server.connections[0]!.send('payload');
      await waitFor(() => messageListener.mock.calls.length === 1);

      socket.close();
      await waitFor(() => closeListener.mock.calls.length === 1);
      expect(errorListener).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });
});

describe('Websocket', () => {
  it('passes connection options and exposes connection state', async () => {
    const server = await createTestServer();

    try {
      const socket = new WebsocketBuilder(server.wsUrl)
        .withConnectionOptions({
          headers: { 'x-api-key': 'secret' },
          handshakeTimeout: 1000,
        })
        .build();

      await waitFor(() => socket.readyState === WebSocket.OPEN);
      await waitFor(
        () => server.connectionHeaders[0]?.['x-api-key'] === 'secret',
      );

      expect(server.connectionHeaders[0]['x-api-key']).toBe('secret');
      expect(socket.url).toBe(server.wsUrl);
      expect(socket.protocols).toBeUndefined();
      expect(socket.maxRetries).toBeUndefined();
      expect(socket.instantReconnect).toBeUndefined();
      expect(socket.heartbeat).toBeUndefined();
      expect(socket.lastConnection).toBeInstanceOf(Date);
      expect(socket.underlyingWebsocket).toBeInstanceOf(WebSocket);
      expect(typeof socket.bufferedAmount).toBe('number');
      expect(typeof socket.extensions).toBe('string');
      expect(socket.readyState).toBe(WebSocket.OPEN);

      socket.binaryType = 'arraybuffer';
      expect(socket.binaryType).toBe('arraybuffer');

      socket.close();
    } finally {
      await server.close();
    }
  });

  it('buffers messages while connecting and flushes them on open', async () => {
    const server = await createTestServer();

    try {
      const buffer = new ArrayQueue<string>();
      const socket = new WebsocketBuilder(server.wsUrl)
        .withBuffer(buffer)
        .build();

      socket.send('buffered message');
      expect(buffer.peek()).toBe('buffered message');

      await waitFor(() => server.messages.includes('buffered message'));
      expect(buffer.isEmpty()).toBe(true);

      socket.close();
    } finally {
      await server.close();
    }
  });

  it('isolates listener errors and supports once listeners', async () => {
    const server = await createTestServer();

    try {
      const socket = new WebsocketBuilder(server.wsUrl).build();
      const received: string[] = [];
      let onceCount = 0;
      const removedListener = jest.fn();
      const removedHandler = () => removedListener();

      socket.addEventListener(WebsocketEvent.message, () => {
        throw new Error('listener boom');
      });
      socket.addEventListener(WebsocketEvent.message, (_instance, event) => {
        received.push(event.data.toString());
      });
      socket.addEventListener(
        WebsocketEvent.message,
        () => {
          onceCount += 1;
        },
        { once: true },
      );
      socket.addEventListener(WebsocketEvent.message, removedHandler);

      await waitFor(() => socket.readyState === WebSocket.OPEN);
      const connection = server.connections[0];
      connection.send('one');
      await waitFor(() => received.length === 1);
      expect(onceCount).toBe(1);
      expect(removedListener).toHaveBeenCalledTimes(1);

      socket.removeEventListener(WebsocketEvent.message, removedHandler);
      connection.send('two');
      await waitFor(() => received.length === 2);
      expect(onceCount).toBe(1);
      expect(removedListener).toHaveBeenCalledTimes(1);

      socket.close();
    } finally {
      await server.close();
    }
  });

  it('reconnects and reports reconnect details', async () => {
    const server = await createTestServer();
    const retryDetails: RetryEventDetail[] = [];
    const reconnectDetails: ReconnectEventDetail[] = [];

    try {
      const socket = new WebsocketBuilder(server.wsUrl)
        .withBackoff(new ExponentialBackoff(10, 0))
        .onRetry((_instance, detail) => retryDetails.push(detail))
        .onReconnect((_instance, detail) => reconnectDetails.push(detail))
        .build();

      await waitFor(() => server.connections.length === 1);
      server.connections[0].terminate();

      await waitFor(() => server.connections.length >= 2, 3000);
      await waitFor(() => reconnectDetails.length === 1, 3000);

      expect(retryDetails).toHaveLength(1);
      expect(retryDetails[0].retries).toBe(1);
      expect(retryDetails[0].backoff).toBe(10);
      expect(reconnectDetails[0].retries).toBe(1);
      expect(reconnectDetails[0].lastConnection).toBeInstanceOf(Date);

      socket.close();
    } finally {
      await server.close();
    }
  });

  it('honors maxRetries', async () => {
    const url = await unusedWsUrl();
    const retryDetails: RetryEventDetail[] = [];
    const socket = new WebsocketBuilder(url)
      .withBackoff(new ExponentialBackoff(10, 0))
      .withMaxRetries(2)
      .onRetry((_instance, detail) => retryDetails.push(detail))
      .build();

    await waitFor(() => retryDetails.length === 2, 3000);
    await delay(100);

    expect(retryDetails.map((detail) => detail.retries)).toEqual([1, 2]);
    socket.close();
  });

  it('uses zero delay for the first retry with instantReconnect', async () => {
    const url = await unusedWsUrl();
    const retryDetails: RetryEventDetail[] = [];
    const socket = new WebsocketBuilder(url)
      .withBackoff(new ExponentialBackoff(50, 0))
      .withMaxRetries(1)
      .withInstantReconnect(true)
      .onRetry((_instance, detail) => retryDetails.push(detail))
      .build();

    await waitFor(() => retryDetails.length === 1, 3000);
    expect(retryDetails[0].retries).toBe(1);
    expect(retryDetails[0].backoff).toBe(0);

    await delay(100);
    expect(retryDetails).toHaveLength(1);
    socket.close();
  });

  it('sends heartbeats and terminates when no pong is received', async () => {
    const server = await createTestServer(undefined, { autoPong: false });

    try {
      const socket = new WebsocketBuilder(server.wsUrl)
        .withBackoff(new ExponentialBackoff(10, 0))
        .withMaxRetries(0)
        .withHeartbeat({ intervalMs: 30, timeoutMs: 10 })
        .build();

      await waitFor(() => server.connections.length === 1);
      const connection = server.connections[0];
      let pingCount = 0;
      connection.on('ping', () => {
        pingCount += 1;
      });

      const closed = new Promise<void>((resolve) => {
        socket.addEventListener(WebsocketEvent.close, () => resolve());
      });

      await waitFor(() => pingCount > 0, 1000);
      await closed;

      expect(socket.closedByUser).toBe(false);
      expect(server.connections).toHaveLength(1);
      socket.close();
    } finally {
      await server.close();
    }
  });

  it('does not reconnect after close()', async () => {
    const url = await unusedWsUrl();
    let retryCount = 0;
    const socket = new WebsocketBuilder(url)
      .withBackoff(new ExponentialBackoff(10, 0))
      .onRetry(() => {
        retryCount += 1;
      })
      .build();

    socket.close();
    await delay(100);

    expect(socket.closedByUser).toBe(true);
    expect(retryCount).toBe(0);
  });

  it('validates heartbeat settings', () => {
    expect(
      () =>
        new Websocket('ws://example.test', undefined, {
          heartbeat: { intervalMs: 0 },
        }),
    ).toThrow();
    expect(
      () =>
        new Websocket('ws://example.test', undefined, {
          heartbeat: { intervalMs: 1000, timeoutMs: 0 },
        }),
    ).toThrow();
  });
});
