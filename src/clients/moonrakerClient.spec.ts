import { AxiosResponse } from 'axios';
import {
  MoonrakerConnectionError,
  MoonrakerError,
  MoonrakerTimeoutError,
  MoonrakerValidationError,
} from '../errors';
import { MoonrakerClientConfig } from '../model/config/clientConfig';
import { Websocket } from '../websocket/websocketClient';
import { WebsocketBuilder } from '../websocket/websocketClientBuilder';
import { WebsocketEvent } from '../websocket/websocketEvent';
import { MoonrakerClient } from './moonrakerClient';

type ListenerEntry = {
  listener: (socket: FakeWebsocket, event: unknown) => unknown;
  options?: { once?: boolean };
};

class FakeWebsocket {
  readonly OPEN = 1;
  readonly CONNECTING = 0;
  readonly CLOSED = 3;

  readonly listeners: Record<string, ListenerEntry[]> = {};
  readonly sent: string[] = [];
  closedByUser = false;
  isOpen = false;
  readyState = this.CONNECTING;

  send(data: string): void {
    this.sent.push(data);
  }

  addEventListener(
    type: string,
    listener: (socket: FakeWebsocket, event: unknown) => unknown,
    options?: { once?: boolean },
  ): void {
    (this.listeners[type] ??= []).push({ listener, options });
  }

  removeEventListener(
    type: string,
    listener: (socket: FakeWebsocket, event: unknown) => unknown,
  ): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter(
      (entry) => entry.listener !== listener,
    );
  }

  listenerCount(type: string): number {
    return this.listeners[type]?.length ?? 0;
  }

  close(): void {
    this.closedByUser = true;
    this.isOpen = false;
    this.readyState = this.CLOSED;
  }

  open(): void {
    this.isOpen = true;
    this.readyState = this.OPEN;
    this.emit(WebsocketEvent.open, {});
  }

  emit(type: string, event: unknown): void {
    const entries = [...(this.listeners[type] ?? [])];
    for (const entry of entries) {
      entry.listener(this, event);
    }
    this.listeners[type] = (this.listeners[type] ?? []).filter(
      (entry) => !entry.options?.once,
    );
  }
}

const response = (data: unknown, status = 200): AxiosResponse =>
  ({ status, data, headers: {}, config: {}, statusText: '' }) as unknown as AxiosResponse;

function httpError(status: number, message: string): Error {
  return Object.assign(new Error(`HTTP ${status}`), {
    isAxiosError: true,
    response: {
      status,
      statusText: 'Error',
      data: { error: { message } },
    },
  });
}

describe('MoonrakerClient', () => {
  let client: MoonrakerClient;
  let fake: FakeWebsocket;
  let httpMock: jest.Mock;

  const createClient = (config: Partial<MoonrakerClientConfig> = {}): MoonrakerClient => {
    const created = new MoonrakerClient({
      moonrakerUrl: 'http://printer.local',
      websocketMessageQueueSize: 10,
      disableRetries: true,
      httpTimeout: 1000,
      ...config,
    });
    httpMock = jest.fn();
    (created.httpClient as unknown as { httpRequest: jest.Mock }).httpRequest = httpMock;

    return created;
  };

  const mockResult = (data: unknown, status = 200): void => {
    httpMock.mockResolvedValueOnce(response({ result: data }, status));
  };

  const lastSentJsonRpc = (): Record<string, unknown> =>
    JSON.parse(fake.sent[fake.sent.length - 1]) as Record<string, unknown>;

  beforeEach(() => {
    fake = new FakeWebsocket();
    jest
      .spyOn(WebsocketBuilder.prototype, 'build')
      .mockImplementation(() => fake as unknown as Websocket);
    client = createClient();
  });

  afterEach(() => {
    client.close();
    jest.restoreAllMocks();
  });

  describe('configuration', () => {
    it('trims trailing slashes without mutating the caller config', () => {
      const config = { moonrakerUrl: 'http://printer.local///', websocketMessageQueueSize: 10 };

      client = createClient(config);

      expect(client.config.moonrakerUrl).toBe('http://printer.local');
      expect(config.moonrakerUrl).toBe('http://printer.local///');
    });

    it('uses the default websocket queue size when omitted', () => {
      client = createClient({ websocketMessageQueueSize: undefined });
      fake.isOpen = true;

      expect(client.isConnected).toBe(true);
    });
  });

  describe('HTTP convenience methods', () => {
    it('sends gcode as a JSON body', async () => {
      mockResult('ok');

      await expect(client.sendGcode('G28')).resolves.toBe(true);
      expect(httpMock).toHaveBeenCalledWith({
        method: 'post',
        url: '/printer/gcode/script',
        data: { script: 'G28' },
      });
    });

    it('validates gcode before sending', async () => {
      await expect(client.sendGcode('')).rejects.toBeInstanceOf(MoonrakerValidationError);
      expect(httpMock).not.toHaveBeenCalled();
    });

    it('excludes objects safely', async () => {
      mockResult('ok');

      await expect(client.excludeObject('Object_1')).resolves.toBe(true);
      expect(httpMock).toHaveBeenCalledWith({
        method: 'post',
        url: '/printer/gcode/script',
        data: { script: 'EXCLUDE_OBJECT NAME=Object_1' },
      });
    });

    it('rejects unsafe object names without sending a request', async () => {
      await expect(client.excludeObject('x; M112')).rejects.toBeInstanceOf(MoonrakerValidationError);
      expect(httpMock).not.toHaveBeenCalled();
    });

    it('prints files and validates filenames', async () => {
      mockResult('ok');
      await expect(client.printFile('dir/a.gcode')).resolves.toBe(true);
      expect(httpMock).toHaveBeenCalledWith({
        method: 'post',
        url: '/printer/print/start',
        params: { filename: 'dir/a.gcode' },
      });

      httpMock.mockClear();
      await expect(client.printFile('../a.gcode')).rejects.toBeInstanceOf(MoonrakerValidationError);
      expect(httpMock).not.toHaveBeenCalled();
    });

    it.each([
      ['pausePrint', (c: MoonrakerClient) => c.pausePrint(), '/printer/print/pause'],
      ['resumePrint', (c: MoonrakerClient) => c.resumePrint(), '/printer/print/resume'],
      ['cancelPrint', (c: MoonrakerClient) => c.cancelPrint(), '/printer/print/cancel'],
      ['emergencyStop', (c: MoonrakerClient) => c.emergencyStop(), '/printer/emergency_stop'],
      ['restart', (c: MoonrakerClient) => c.restart(), '/printer/restart'],
      ['firmwareRestart', (c: MoonrakerClient) => c.firmwareRestart(), '/printer/firmware_restart'],
      ['restartServer', (c: MoonrakerClient) => c.restartServer(), '/server/restart'],
      ['shutdownMachine', (c: MoonrakerClient) => c.shutdownMachine(), '/machine/shutdown'],
      ['rebootMachine', (c: MoonrakerClient) => c.rebootMachine(), '/machine/reboot'],
    ])('sends %s to the right endpoint', async (_name, method, url) => {
      mockResult('ok');

      await expect(method(client)).resolves.toBe(true);
      expect(httpMock).toHaveBeenCalledWith({ method: 'post', url });
    });

    it('sets heater temperatures and validates them', async () => {
      mockResult('ok');
      await expect(client.setBedTemperature(60)).resolves.toBe(true);
      expect(httpMock).toHaveBeenCalledWith({
        method: 'post',
        url: '/printer/gcode/script',
        data: { script: 'SET_HEATER_TEMPERATURE HEATER=heater_bed TARGET=60' },
      });

      mockResult('ok');
      await expect(client.setExtruderTemperature(210.5)).resolves.toBe(true);
      expect(httpMock).toHaveBeenLastCalledWith({
        method: 'post',
        url: '/printer/gcode/script',
        data: { script: 'SET_HEATER_TEMPERATURE HEATER=extruder TARGET=210.5' },
      });

      await expect(client.setBedTemperature(Number.NaN)).rejects.toBeInstanceOf(
        MoonrakerValidationError,
      );
    });

    it('reads print progress', async () => {
      mockResult({ eventtime: 1, status: { display_status: { progress: 0.42 } } });
      await expect(client.getPrintProgress()).resolves.toBe(0.42);

      mockResult({ eventtime: 1, status: {} });
      await expect(client.getPrintProgress()).resolves.toBeUndefined();
    });

    it('reads sensor temperatures', async () => {
      mockResult({
        eventtime: 1,
        status: { 'temperature_sensor chamber': { temperature: 24.5 } },
      });
      await expect(client.getTemperatureForSensor('chamber')).resolves.toBe(24.5);

      mockResult({ eventtime: 1, status: {} });
      await expect(client.getTemperatureForSensor('missing')).resolves.toBeUndefined();
    });

    it('validates sensor names', async () => {
      await expect(client.getTemperatureForSensor('x; M112')).rejects.toBeInstanceOf(
        MoonrakerValidationError,
      );
    });

    it('returns false when a request fails by default', async () => {
      httpMock.mockRejectedValueOnce(httpError(500, 'printer error'));

      await expect(client.pausePrint()).resolves.toBe(false);
    });

    it('throws MoonrakerError when throwOnError is enabled', async () => {
      client = createClient({ throwOnError: true });
      httpMock.mockRejectedValueOnce(httpError(500, 'printer error'));

      await expect(client.pausePrint()).rejects.toMatchObject({
        name: 'MoonrakerError',
        statusCode: 500,
        message: expect.stringContaining('printer error'),
      });
    });

    it('returns undefined when an optional result request fails by default', async () => {
      httpMock.mockRejectedValueOnce(httpError(500, 'printer error'));

      await expect(client.getPrintProgress()).resolves.toBeUndefined();
    });

    it('throws from optional result requests when throwOnError is enabled', async () => {
      client = createClient({ throwOnError: true });
      httpMock.mockRejectedValueOnce(httpError(500, 'printer error'));

      await expect(client.getPrintProgress()).rejects.toBeInstanceOf(MoonrakerError);
    });

    it('reads OctoPrint printer data when present', async () => {
      httpMock.mockResolvedValueOnce(
        response({ state: { text: 'ready', flags: {} }, temperature: {} }),
      );
      await expect(client.getOctoprintPrinterData()).resolves.toMatchObject({
        state: { text: 'ready' },
      });

      httpMock.mockResolvedValueOnce(response(undefined));
      await expect(client.getOctoprintPrinterData()).resolves.toBeUndefined();
    });

    it('delegates raw HTTP requests', async () => {
      mockResult({ anything: true });

      const result = await client.httpRequest({ method: 'get', url: '/custom' });

      expect(result.data).toEqual({ result: { anything: true } });
    });
  });

  describe('expanded API', () => {
    it('queries server information', async () => {
      mockResult({ klippy_state: 'ready' });

      await expect(client.getServerInfo()).resolves.toEqual({ klippy_state: 'ready' });
      expect(httpMock).toHaveBeenCalledWith({ method: 'get', url: '/server/info' });
    });

    it('queries server configuration, temperature store, and gcode store', async () => {
      mockResult({ server: {} });
      await expect(client.getServerConfig()).resolves.toEqual({ server: {} });

      mockResult({ extruder: { temperatures: [20] } });
      await expect(client.getServerTemperatureStore()).resolves.toEqual({
        extruder: { temperatures: [20] },
      });
      expect(httpMock).toHaveBeenLastCalledWith({
        method: 'get',
        url: '/server/temperature_store',
        params: { include_monitors: false },
      });

      mockResult({ extruder: { temperatures: [20] } });
      await expect(client.getServerTemperatureStore(true)).resolves.toEqual({
        extruder: { temperatures: [20] },
      });
      expect(httpMock).toHaveBeenLastCalledWith({
        method: 'get',
        url: '/server/temperature_store',
        params: { include_monitors: true },
      });

      mockResult({ gcode_store: [] });
      await expect(client.getGcodeStore(10)).resolves.toEqual({ gcode_store: [] });
      expect(httpMock).toHaveBeenLastCalledWith({
        method: 'get',
        url: '/server/gcode_store',
        params: { count: 10 },
      });

      mockResult({ gcode_store: [] });
      await expect(client.getGcodeStore()).resolves.toEqual({ gcode_store: [] });
      expect(httpMock).toHaveBeenLastCalledWith({
        method: 'get',
        url: '/server/gcode_store',
        params: undefined,
      });
    });

    it('queries printer info, objects, endstops, and gcode help', async () => {
      mockResult({ state: 'ready', state_message: 'ready' });
      await expect(client.getPrinterInfo()).resolves.toEqual({
        state: 'ready',
        state_message: 'ready',
      });

      mockResult({ objects: ['extruder'] });
      await expect(client.getPrinterObjectsList()).resolves.toEqual({ objects: ['extruder'] });

      mockResult({ x: 'open', y: 'TRIGGERED' });
      await expect(client.getEndstopStatus()).resolves.toEqual({ x: 'open', y: 'TRIGGERED' });

      mockResult({ G28: 'Home' });
      await expect(client.getGcodeHelp()).resolves.toEqual({ G28: 'Home' });
    });

    it('queries printer objects with normalized attributes', async () => {
      mockResult({ eventtime: 5, status: { extruder: { temperature: 200 } } });

      const result = await client.queryPrinterObjects({
        extruder: ['temperature'],
        heater_bed: undefined,
      });

      expect(result).toEqual({ eventtime: 5, status: { extruder: { temperature: 200 } } });
      expect(httpMock).toHaveBeenCalledWith({
        method: 'post',
        url: '/printer/objects/query',
        data: {
          objects: {
            extruder: ['temperature'],
            heater_bed: null,
          },
        },
      });
    });

    it('validates printer object queries', async () => {
      await expect(client.queryPrinterObjects({ '': null })).rejects.toBeInstanceOf(
        MoonrakerValidationError,
      );
      expect(httpMock).not.toHaveBeenCalled();
    });

    it('returns object status and aggregated print status', async () => {
      mockResult({ eventtime: 5, status: { print_stats: { state: 'printing' } } });
      await expect(client.getPrinterObjectStatus({ print_stats: null })).resolves.toEqual({
        print_stats: { state: 'printing' },
      });

      mockResult({
        eventtime: 5,
        status: {
          print_stats: { state: 'printing', filename: 'a.gcode' },
          virtual_sdcard: { progress: 0.5, file_position: 10, is_active: true },
          display_status: { progress: 0.5, message: 'printing' },
        },
      });
      const status = await client.getPrintStatus();
      expect(status?.print_stats?.filename).toBe('a.gcode');
      expect(status?.virtual_sdcard?.progress).toBe(0.5);
    });

    it('queries machine system info', async () => {
      mockResult({ system_info: { provider: 'systemd' } });

      await expect(client.getMachineSystemInfo()).resolves.toEqual({
        system_info: { provider: 'systemd' },
      });
    });

    it('lists roots and files and retrieves metadata', async () => {
      mockResult([{ name: 'gcodes', path: '/tmp', permissions: 'rw' }]);
      await expect(client.getFileRoots()).resolves.toEqual([
        { name: 'gcodes', path: '/tmp', permissions: 'rw' },
      ]);

      mockResult([{ path: 'a.gcode', modified: 1, size: 2, permissions: 'rw' }]);
      await expect(client.listFiles()).resolves.toEqual([
        { path: 'a.gcode', modified: 1, size: 2, permissions: 'rw' },
      ]);
      expect(httpMock).toHaveBeenLastCalledWith({
        method: 'get',
        url: '/server/files/list',
        params: { root: 'gcodes' },
      });

      mockResult({ filename: 'a.gcode', slicer: 'PrusaSlicer' });
      await expect(client.getFileMetadata('dir/a.gcode')).resolves.toMatchObject({
        slicer: 'PrusaSlicer',
      });
      expect(httpMock).toHaveBeenLastCalledWith({
        method: 'get',
        url: '/server/files/metadata',
        params: { filename: 'dir/a.gcode' },
      });
    });

    it('validates file roots and filenames', async () => {
      await expect(client.listFiles('../')).rejects.toBeInstanceOf(MoonrakerValidationError);
      await expect(client.getFileMetadata('/tmp/a.gcode')).rejects.toBeInstanceOf(
        MoonrakerValidationError,
      );
      expect(httpMock).not.toHaveBeenCalled();
    });

    it('deletes files with encoded path segments', async () => {
      mockResult('ok');

      await expect(client.deleteFile('dir/a b.gcode', 'gcodes')).resolves.toBe(true);

      expect(httpMock).toHaveBeenCalledWith({
        method: 'delete',
        url: '/server/files/gcodes/dir/a%20b.gcode',
      });
    });

    it('validates delete inputs', async () => {
      await expect(client.deleteFile('../a.gcode')).rejects.toBeInstanceOf(
        MoonrakerValidationError,
      );
      expect(httpMock).not.toHaveBeenCalled();
    });
  });

  describe('websocket JSON-RPC calls', () => {
    it('reports connection state', () => {
      expect(client.isConnected).toBe(false);
      fake.isOpen = true;
      expect(client.isConnected).toBe(true);
    });

    it('resolves pending calls by id', async () => {
      const promise = client.call<{ state: string }>('printer.info');
      const request = lastSentJsonRpc();

      expect(request.method).toBe('printer.info');
      expect(request.jsonrpc).toBe('2.0');
      expect(typeof request.id).toBe('number');

      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { state: 'ready' } })),
      });

      await expect(promise).resolves.toEqual({ state: 'ready' });
    });

    it('passes params and rejects JSON-RPC errors', async () => {
      const promise = client.call('printer.test', { value: 1 });
      const request = lastSentJsonRpc();
      expect(request.params).toEqual({ value: 1 });

      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(
          JSON.stringify({
            jsonrpc: '2.0',
            id: request.id,
            error: { code: -32601, message: 'not found', data: 'extra' },
          }),
        ),
      });

      await expect(promise).rejects.toMatchObject({
        name: 'MoonrakerJsonRpcError',
        jsonRpcCode: -32601,
        message: 'not found',
        data: 'extra',
      });
    });

    it('ignores malformed and unrelated responses', async () => {
      fake.emit(WebsocketEvent.message, { data: Buffer.from('not json') });
      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: 'notification' })),
      });
      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 'string-id', result: 1 })),
      });
      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 999999, result: 'ignored' })),
      });

      const promise = client.call('printer.info');
      const request = lastSentJsonRpc();
      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: 'ok' })),
      });

      await expect(promise).resolves.toBe('ok');
    });

    it('rejects calls that time out', async () => {
      await expect(
        client.call('printer.hang', undefined, { timeoutMs: 5 }),
      ).rejects.toBeInstanceOf(MoonrakerTimeoutError);
    });

    it('supports disabling the call timeout', async () => {
      const promise = client.call('printer.info', undefined, { timeoutMs: 0 });
      const request = lastSentJsonRpc();

      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: 'ok' })),
      });

      await expect(promise).resolves.toBe('ok');
    });

    it('rejects pending calls when closed', async () => {
      const promise = client.call('printer.hang', undefined, { timeoutMs: 10000 });

      client.close();

      await expect(promise).rejects.toBeInstanceOf(MoonrakerConnectionError);
      await expect(client.call('printer.info')).rejects.toBeInstanceOf(MoonrakerConnectionError);
    });

    it('rejects pending calls when the server closes the socket', async () => {
      const promise = client.call('printer.hang', undefined, { timeoutMs: 10000 });

      fake.emit(WebsocketEvent.close, {});

      await expect(promise).rejects.toBeInstanceOf(MoonrakerConnectionError);
    });

    it('sends fire-and-forget websocket messages', () => {
      client.sendWebsocketMessage('printer.info', undefined);
      expect(lastSentJsonRpc()).toMatchObject({ jsonrpc: '2.0', method: 'printer.info' });
      expect(lastSentJsonRpc()).not.toHaveProperty('params');

      client.sendWebsocketMessage('printer.objects.subscribe', { objects: {} });
      expect(lastSentJsonRpc()).toMatchObject({
        method: 'printer.objects.subscribe',
        params: { objects: {} },
      });

      client.sendWebsocketMessage('test.undefined', { value: undefined });
      expect(lastSentJsonRpc()).toMatchObject({
        method: 'test.undefined',
        params: { value: null },
      });
    });

    it('registers arbitrary websocket listeners', () => {
      const messageListener = jest.fn();
      const closeListener = jest.fn();
      client.addWebsocketMessageListener(messageListener);
      client.addWebsocketListener(WebsocketEvent.close, closeListener);

      fake.emit(WebsocketEvent.message, { data: 'hello' });
      fake.emit(WebsocketEvent.close, {});

      expect(messageListener).toHaveBeenCalled();
      expect(closeListener).toHaveBeenCalled();
    });

    it('resolves waitForConnection immediately when already connected', async () => {
      fake.isOpen = true;

      await expect(client.waitForConnection(0)).resolves.toBeUndefined();
      await expect(client.waitForConnection()).resolves.toBeUndefined();
    });

    it('supports waitForConnection without a timeout', async () => {
      const promise = client.waitForConnection(0);
      fake.open();

      await expect(promise).resolves.toBeUndefined();
    });

    it('rejects calls when sending throws', async () => {
      const sendError = new Error('send failed');
      jest.spyOn(fake, 'send').mockImplementation(() => {
        throw sendError;
      });

      await expect(client.call('printer.info')).rejects.toBeInstanceOf(MoonrakerError);
      expect(client.isConnected).toBe(false);
    });

    it('resolves waitForConnection when the socket opens', async () => {
      const promise = client.waitForConnection(1000);
      fake.open();

      await expect(promise).resolves.toBeUndefined();
    });

    it('rejects waitForConnection on timeout', async () => {
      await expect(client.waitForConnection(5)).rejects.toBeInstanceOf(MoonrakerTimeoutError);
    });
  });

  describe('subscriptions', () => {
    const notify = (
      notification: Record<string, unknown>,
      eventTime: number,
    ): void => {
      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(
          JSON.stringify({
            jsonrpc: '2.0',
            method: 'notify_status_update',
            params: [notification, eventTime],
          }),
        ),
      });
    };

    it('sends subscriptions and filters notifications', () => {
      const listener = jest.fn();
      const subscription = client.subscribeToPrinterObjectStatusWithListener(
        { print_stats: ['state'] },
        listener,
      );

      expect(lastSentJsonRpc()).toMatchObject({
        method: 'printer.objects.subscribe',
        params: { objects: { print_stats: ['state'] } },
      });

      notify({ print_stats: { state: 'printing' }, extruder: { temperature: 200 } }, 42);
      expect(listener).toHaveBeenCalledWith({
        eventTime: 42,
        objectNotification: { print_stats: { state: 'printing' } },
      });

      notify({ print_stats: { state: 'paused' } }, 'no-time' as unknown as number);
      expect(listener).toHaveBeenLastCalledWith({
        eventTime: 0,
        objectNotification: { print_stats: { state: 'paused' } },
      });

      notify({ extruder: { temperature: 210 } }, 43);
      expect(listener).toHaveBeenCalledTimes(2);

      expect(subscription.objects).toEqual({ print_stats: ['state'] });
    });

    it('ignores malformed notifications', () => {
      const listener = jest.fn();
      client.subscribeToPrinterObjectStatusWithListener({ print_stats: ['state'] }, listener);

      fake.emit(WebsocketEvent.message, { data: Buffer.from('not json') });

      expect(listener).not.toHaveBeenCalled();
    });

    it('ignores notifications that are not status updates or are empty', () => {
      const listener = jest.fn();
      client.subscribeToPrinterObjectStatusWithListener({ print_stats: ['state'] }, listener);

      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: 'other', params: [{}] })),
      });
      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: 'notify_status_update' })),
      });
      fake.emit(WebsocketEvent.message, {
        data: Buffer.from(
          JSON.stringify({ jsonrpc: '2.0', method: 'notify_status_update', params: [null, 1] }),
        ),
      });

      expect(listener).not.toHaveBeenCalled();
    });

    it('merges subscriptions and honours null attributes', () => {
      const first = client.subscribeToPrinterObjectStatusWithListener(
        { print_stats: ['state'] },
        jest.fn(),
      );
      client.subscribeToPrinterObjectStatusWithListener(
        { print_stats: ['filename'], extruder: null },
        jest.fn(),
      );

      expect(lastSentJsonRpc()).toMatchObject({
        params: { objects: { print_stats: ['state', 'filename'], extruder: null } },
      });

      client.subscribeToPrinterObjectStatusWithListener({ print_stats: null }, jest.fn());
      expect(lastSentJsonRpc()).toMatchObject({ params: { objects: { print_stats: null } } });

      first.unsubscribe();
      expect(lastSentJsonRpc()).toMatchObject({ params: { objects: { print_stats: null } } });
    });

    it('removes subscriptions and recomputes the server request', () => {
      const first = client.subscribeToPrinterObjectStatusWithListener(
        { extruder: ['temperature'] },
        jest.fn(),
      );
      const second = client.subscribeToPrinterObjectStatusWithListener(
        { print_stats: null },
        jest.fn(),
      );

      first.unsubscribe();
      expect(lastSentJsonRpc()).toMatchObject({ params: { objects: { print_stats: null } } });

      second.unsubscribe();
      expect(lastSentJsonRpc()).toMatchObject({ params: { objects: {} } });

      first.unsubscribe();
      expect(lastSentJsonRpc()).toMatchObject({ params: { objects: {} } });
    });

    it('supports fire-and-forget subscriptions', () => {
      client.subscribeToPrinterObjectStatus({ extruder: undefined });

      expect(lastSentJsonRpc()).toMatchObject({
        method: 'printer.objects.subscribe',
        params: { objects: { extruder: null } },
      });
    });

    it('validates subscription objects', () => {
      expect(() => client.subscribeToPrinterObjectStatusWithListener({ '': null }, jest.fn())).toThrow(
        MoonrakerValidationError,
      );
      expect(() => client.subscribeToPrinterObjectStatus({ '': null })).toThrow(
        MoonrakerValidationError,
      );
    });

    it('resends subscriptions after a reconnect', () => {
      client.subscribeToPrinterObjectStatusWithListener({ print_stats: null }, jest.fn());
      const before = fake.sent.length;

      fake.emit(WebsocketEvent.reconnect, { retries: 1, lastConnection: new Date() });

      expect(fake.sent.length).toBe(before + 1);
      expect(lastSentJsonRpc()).toMatchObject({ method: 'printer.objects.subscribe' });
    });

    it('clears listeners on close', () => {
      client.subscribeToPrinterObjectStatusWithListener({ print_stats: null }, jest.fn());
      expect(fake.listenerCount(WebsocketEvent.message)).toBeGreaterThan(0);

      client.close();

      expect(fake.closedByUser).toBe(true);
      expect(fake.listenerCount(WebsocketEvent.message)).toBe(0);
    });
  });
});
