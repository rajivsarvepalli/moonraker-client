import { IncomingMessage, ServerResponse } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { MoonrakerClient } from '../src/clients/moonrakerClient';
import { DEFAULT_HTTP_TIMEOUT_MS } from '../src/model/config/clientConfig';
import { WebsocketEvent } from '../src/websocket/websocketEvent';
import type { PrinterObjectNotification } from '../src/model/printerObjectNotification';
import { createTestServer, waitFor } from './testServer';

function jsonResponse(
  res: ServerResponse,
  body: unknown,
  status = 200,
): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function parseJsonRpc(message: string): Record<string, unknown> {
  return JSON.parse(message) as Record<string, unknown>;
}

function isSubscribeMessage(message: string): boolean {
  return message.includes('printer.objects.subscribe');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function unusedHttpUrl(): Promise<string> {
  const server = createNetServer();
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', resolve),
  );
  const address = server.address() as AddressInfo;
  const port = address.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

describe('MoonrakerClient configuration', () => {
  it('copies and normalizes the config and websocket URL', async () => {
    const server = await createTestServer();
    const originalUrl = `${server.url}/moonraker/?foo=bar#frag`;
    const config = {
      moonrakerUrl: originalUrl,
      httpTimeout: 1234,
    };

    const client = new MoonrakerClient(config);
    const port = new URL(server.url).port;

    try {
      expect(config.moonrakerUrl).toBe(originalUrl);
      expect(client.config.moonrakerUrl).toBe(`${server.url}/moonraker`);
      expect(client.httpClient.client.defaults.timeout).toBe(1234);
      expect(client.websocketClient.url).toBe(
        `ws://127.0.0.1:${port}/moonraker/websocket`,
      );
    } finally {
      client.close();
      await server.close();
    }
  });

  it('uses the default HTTP timeout when httpTimeout is omitted', async () => {
    const server = await createTestServer();
    const client = new MoonrakerClient({ moonrakerUrl: server.url });

    try {
      expect(client.httpClient.client.defaults.timeout).toBe(
        DEFAULT_HTTP_TIMEOUT_MS,
      );
    } finally {
      client.close();
      await server.close();
    }
  });

  it('rejects invalid URLs and unsupported protocols', () => {
    expect(
      () => new MoonrakerClient({ moonrakerUrl: 'not a url' }),
    ).toThrow();
    expect(
      () => new MoonrakerClient({ moonrakerUrl: 'ftp://example.test' }),
    ).toThrow();
  });
});

describe('MoonrakerClient HTTP API', () => {
  it('uses GET for print progress and object queries', async () => {
    let errorContext: string | undefined;
    const server = await createTestServer(
      (req: IncomingMessage, res: ServerResponse) => {
        const requestUrl = new URL(
          req.url ?? '/',
          'http://127.0.0.1',
        );

        if (
          req.method === 'GET' &&
          requestUrl.pathname === '/printer/objects/query'
        ) {
          jsonResponse(res, {
            result: {
              status: {
                display_status: { progress: 0.42 },
                'temperature_sensor chamber': { temperature: 31.5 },
              },
            },
          });
          return;
        }

        jsonResponse(res, { error: 'not found' }, 404);
      },
    );

    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
      onError: (_error, context) => {
        errorContext = context;
      },
    });

    try {
      expect(await client.getPrintProgress()).toBe(0.42);
      expect(await client.getTemperatureForSensor('chamber')).toBe(31.5);
      expect(errorContext).toBeUndefined();

      const progressRequest = server.requests[0];
      const progressUrl = new URL(progressRequest.url, server.url);
      expect(progressRequest.method).toBe('GET');
      expect(progressUrl.pathname).toBe('/printer/objects/query');
      expect(progressUrl.searchParams.get('display_status')).toBe('progress');

      const sensorRequest = server.requests[1];
      const sensorUrl = new URL(sensorRequest.url, server.url);
      expect(sensorRequest.method).toBe('GET');
      expect(
        sensorUrl.searchParams.get('temperature_sensor chamber'),
      ).toBe('');
    } finally {
      client.close();
      await server.close();
    }
  });

  it('posts gcode and print commands and returns their status', async () => {
    const server = await createTestServer(
      (_req: IncomingMessage, res: ServerResponse) => {
        jsonResponse(res, { result: 'ok' });
      },
    );

    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
    });

    try {
      expect(await client.sendGcode('G28')).toBe(true);
      expect(await client.excludeObject('part.1')).toBe(true);
      expect(await client.setBedTemperature(60)).toBe(true);
      expect(await client.setExtruderTemperature(210)).toBe(true);
      expect(await client.printFile('test.gcode')).toBe(true);
      expect(await client.pausePrint()).toBe(true);
      expect(await client.resumePrint()).toBe(true);
      expect(await client.cancelPrint()).toBe(true);

      expect(server.requests).toHaveLength(8);
      expect(server.requests.every((request) => request.method === 'POST')).toBe(
        true,
      );
      expect(server.requests[0].url).toContain('script=G28');
      expect(server.requests[1].url).toContain('EXCLUDE_OBJECT');
      expect(server.requests[2].url).toContain('heater_bed');
      expect(server.requests[3].url).toContain('extruder');
      expect(server.requests[4].url).toContain('filename=test.gcode');
      expect(server.requests[5].url).toContain('/printer/print/pause');
      expect(server.requests[6].url).toContain('/printer/print/resume');
      expect(server.requests[7].url).toContain('/printer/print/cancel');
    } finally {
      client.close();
      await server.close();
    }
  });

  it('reports HTTP errors and returns false or undefined', async () => {
    const contexts: string[] = [];
    const server = await createTestServer(
      (_req: IncomingMessage, res: ServerResponse) => {
        jsonResponse(res, { error: 'boom' }, 500);
      },
    );

    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
      onError: (_error, context) => contexts.push(context),
    });

    try {
      expect(await client.sendGcode('G28')).toBe(false);
      expect(await client.getPrintProgress()).toBeUndefined();
      expect(await client.getOctoprintPrinterData()).toBeUndefined();
      expect(contexts).toEqual([
        'sendGcode',
        'getPrintProgress',
        'getOctoprintPrinterData',
      ]);
    } finally {
      client.close();
      await server.close();
    }
  });

  it('applies httpTimeout and does not let onError throw out', async () => {
    // The handler deliberately never responds; the request should time out.
    const server = await createTestServer(
      (_req: IncomingMessage, _res: ServerResponse) => undefined,
    );
    const contexts: string[] = [];

    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      httpTimeout: 25,
      disableRetries: true,
      onError: (_error, context) => {
        contexts.push(context);
        throw new Error('error handler should not escape');
      },
    });

    try {
      expect(await client.getPrintProgress()).toBeUndefined();
      expect(contexts).toEqual(['getPrintProgress']);
    } finally {
      client.close();
      await server.close();
    }
  }, 2000);

  it('fetches OctoPrint-compatible printer data with headers', async () => {
    const server = await createTestServer(
      (req: IncomingMessage, res: ServerResponse) => {
        expect(req.method).toBe('GET');
        expect(req.headers['x-token']).toBe('secret');
        expect(req.url).toBe('/api/printer');
        jsonResponse(res, {
          temperature: { bed: { actual: 60, offset: 0, target: 65 } },
          state: {
            text: 'Printing',
            flags: {
              operational: true,
              paused: false,
              printing: true,
              cancelling: false,
              pausing: false,
              error: false,
              ready: false,
              closedOrError: false,
            },
          },
        });
      },
    );

    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
    });

    try {
      const data = await client.getOctoprintPrinterData({
        'X-Token': 'secret',
      });
      expect(data?.temperature.bed.actual).toBe(60);
      expect(data?.state.text).toBe('Printing');
      expect(server.requests).toHaveLength(1);
    } finally {
      client.close();
      await server.close();
    }
  });
});

describe('MoonrakerClient websocket subscriptions', () => {
  it('delivers single-object notifications and replays subscriptions on reconnect', async () => {
    const server = await createTestServer();
    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
      websocketRetry: {
        backoffBase: 10,
        backoffExponentMax: 0,
      },
    });
    const updates: PrinterObjectNotification[] = [];
    const unsubscribe = client.subscribeToPrinterObjectStatusWithListener(
      { display_status: ['progress'] },
      (update) => updates.push(update),
    );

    try {
      await waitFor(() => server.messages.some(isSubscribeMessage));
      const firstSubscribe = parseJsonRpc(
        server.messages.find(isSubscribeMessage)!,
      );
      expect(firstSubscribe.method).toBe('printer.objects.subscribe');
      expect(firstSubscribe.params).toEqual({
        objects: { display_status: ['progress'] },
      });

      const firstConnection = server.connections[0]!;
      firstConnection.send(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'notify_status_update',
          params: [{ display_status: { progress: 0.5 } }, 123],
        }),
      );
      await waitFor(() => updates.length === 1);
      expect(updates[0]).toEqual({
        eventTime: 123,
        objectNotification: { display_status: { progress: 0.5 } },
      });

      const initialSubscribeCount = server.messages.filter(
        isSubscribeMessage,
      ).length;
      firstConnection.terminate();

      await waitFor(() => server.connections.length >= 2, 3000);
      await waitFor(
        () =>
          server.messages.filter(isSubscribeMessage).length >
          initialSubscribeCount,
        3000,
      );

      const replayedSubscribe = parseJsonRpc(
        server.messages.filter(isSubscribeMessage).at(-1)!,
      );
      expect(replayedSubscribe.params).toEqual({
        objects: { display_status: ['progress'] },
      });

      const lastConnection = server.connections.at(-1)!;
      lastConnection.send(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'notify_status_update',
          params: [{ display_status: { progress: 0.75 } }, 124],
        }),
      );
      await waitFor(() => updates.length === 2);
      expect(updates[1].eventTime).toBe(124);

      unsubscribe();
      lastConnection.send(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'notify_status_update',
          params: [{ display_status: { progress: 1 } }, 125],
        }),
      );
      await delay(100);
      expect(updates).toHaveLength(2);
    } finally {
      unsubscribe();
      client.close();
      await server.close();
    }
  });

  it('subscribes immediately when the websocket is already open', async () => {
    const server = await createTestServer();
    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
    });

    try {
      await waitFor(
        () => client.websocketClient.readyState === WebSocket.OPEN,
      );
      client.subscribeToPrinterObjectStatus({
        time: ['year'],
        toolhead: ['position'],
      });

      await waitFor(() => server.messages.some(isSubscribeMessage));
      const subscribe = parseJsonRpc(
        server.messages.filter(isSubscribeMessage).at(-1)!,
      );
      expect(subscribe.params).toEqual({
        objects: { time: ['year'], toolhead: ['position'] },
      });
    } finally {
      client.close();
      await server.close();
    }
  });

  it('reports malformed JSON and ignores unrelated messages', async () => {
    const server = await createTestServer();
    const contexts: string[] = [];
    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
      onError: (_error, context) => contexts.push(context),
    });
    const updates: PrinterObjectNotification[] = [];
    const unsubscribe = client.subscribeToPrinterObjectStatusWithListener(
      { toolhead: ['position'] },
      (update) => updates.push(update),
    );

    try {
      await waitFor(() => server.connections.length === 1);
      const connection = server.connections[0]!;
      connection.send('not json');
      connection.send(JSON.stringify({ method: 'other.method', params: [] }));
      connection.send(
        JSON.stringify({
          method: 'notify_status_update',
          params: [{ toolhead: { position: [1, 2, 3] } }, 234],
        }),
      );

      await waitFor(() => contexts.includes('websocket message parse'));
      await waitFor(() => updates.length === 1);
      expect(updates[0].eventTime).toBe(234);
    } finally {
      unsubscribe();
      client.close();
      await server.close();
    }
  });

  it('isolates subscriber listener errors and reports them', async () => {
    const server = await createTestServer();
    const contexts: string[] = [];
    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
      onError: (_error, context) => contexts.push(context),
    });
    const received: PrinterObjectNotification[] = [];
    const unsubscribeThrowing = client.subscribeToPrinterObjectStatusWithListener(
      { toolhead: ['position'] },
      () => {
        throw new Error('subscriber boom');
      },
    );
    const unsubscribeReceiving =
      client.subscribeToPrinterObjectStatusWithListener(
        { toolhead: ['position'] },
        (update) => received.push(update),
      );

    try {
      await waitFor(() => server.connections.length === 1);
      server.connections[0]!.send(
        JSON.stringify({
          method: 'notify_status_update',
          params: [{ toolhead: { position: [4, 5, 6] } }, 345],
        }),
      );

      await waitFor(() => received.length === 1);
      expect(contexts).toContain('subscription listener');
    } finally {
      unsubscribeThrowing();
      unsubscribeReceiving();
      client.close();
      await server.close();
    }
  });

  it('supports raw websocket listeners and removes them', async () => {
    const server = await createTestServer();
    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
    });
    const rawMessages: string[] = [];
    let openCount = 0;

    try {
      await waitFor(
        () => client.websocketClient.readyState === WebSocket.OPEN,
      );
      const removeRaw = client.addWebsocketMessageListener(
        (_instance, event) => rawMessages.push(event.data.toString()),
      );
      const removeOpen = client.addWebsocketListener(
        WebsocketEvent.open,
        () => {
          openCount += 1;
        },
      );

      server.connections[0]!.send('raw-one');
      await waitFor(() => rawMessages.includes('raw-one'));

      removeRaw();
      server.connections[0]!.send('raw-two');
      await delay(50);
      expect(rawMessages).toEqual(['raw-one']);

      removeOpen();
      expect(openCount).toBe(0);
    } finally {
      client.close();
      await server.close();
    }
  });

  it('sends JSON-RPC messages with increasing ids and omits undefined values', async () => {
    const server = await createTestServer();
    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
    });

    try {
      await waitFor(
        () => client.websocketClient.readyState === WebSocket.OPEN,
      );
      client.sendWebsocketMessage('example.one', { omitted: undefined });
      client.sendWebsocketMessage('example.two', { value: 2 });

      await waitFor(
        () =>
          server.messages.filter((message) =>
            message.includes('example.'),
          ).length === 2,
      );

      const messages = server.messages
        .filter((message) => message.includes('example.'))
        .map(parseJsonRpc);
      expect(messages[0].id).toBe(1);
      expect(messages[1].id).toBe(2);
      expect(messages[0].params).toEqual({});
      expect(messages[1].params).toEqual({ value: 2 });
    } finally {
      client.close();
      await server.close();
    }
  });
});

describe('MoonrakerClient lifecycle', () => {
  it('reports websocket connection errors through onError', async () => {
    const url = await unusedHttpUrl();
    const contexts: string[] = [];
    const client = new MoonrakerClient({
      moonrakerUrl: url,
      websocketRetry: { maxRetries: 0 },
      onError: (_error, context) => contexts.push(context),
    });

    try {
      await waitFor(() => contexts.includes('websocket'), 3000);
    } finally {
      client.close();
    }
  });

  it('closes the websocket and is idempotent', async () => {
    const server = await createTestServer();
    const client = new MoonrakerClient({
      moonrakerUrl: server.url,
      disableRetries: true,
    });
    const closeListener = jest.fn();
    client.addWebsocketListener(WebsocketEvent.close, closeListener);

    await waitFor(
      () => client.websocketClient.readyState === WebSocket.OPEN,
    );

    try {
      client.close();
      client.dispose();

      expect(client.isClosed).toBe(true);
      expect(client.websocketClient.closedByUser).toBe(true);
      await waitFor(() => closeListener.mock.calls.length === 1);
    } finally {
      await server.close();
    }
  });
});
