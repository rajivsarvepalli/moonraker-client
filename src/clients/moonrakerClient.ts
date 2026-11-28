import WebSocket, { MessageEvent } from 'ws';
import { AxiosRequestConfig, CreateAxiosDefaults } from 'axios';
import { MoonrakerClientConfig } from '../model/config/clientConfig';
import { MoonrakerHttpClient } from './httpClient';
import { PrinterData } from '../model/octoprintPrinterData';
import { ExponentialBackoff } from '../websocket/backoff/exponentialBackoff';
import {
  WebsocketEventListener,
  WebsocketEvent,
  WebsocketEventListenerOptions,
} from '../websocket/websocketEvent';
import { WebsocketBuilder } from '../websocket/websocketClientBuilder';
import { Websocket } from '../websocket/websocketClient';
import { PrinterObjectNotification } from '../model/printerObjectNotification';
import { RingQueue } from '../websocket/queue/ringQueue';

const DEFAULT_WEBSOCKET_QUEUE_SIZE = 10000;
const DEFAULT_WEBSOCKET_HANDSHAKE_TIMEOUT_MS = 10000;

interface PrinterObjectSubscription {
  readonly objects: Set<string>;
  readonly listener: (data: PrinterObjectNotification) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeMoonrakerUrl(moonrakerUrl: string): string {
  let url: URL;

  try {
    url = new URL(moonrakerUrl);
  } catch (error) {
    throw new Error(`Invalid Moonraker URL '${moonrakerUrl}': ${String(error)}`);
  }

  if (url.protocol === 'ws:') {
    url.protocol = 'http:';
  } else if (url.protocol === 'wss:') {
    url.protocol = 'https:';
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(
      `Moonraker URL must use http(s), ws(s); received '${url.protocol}'`,
    );
  }

  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  url.search = '';
  url.hash = '';

  return url.toString().replace(/\/$/, '');
}

function websocketUrlFromHttpUrl(moonrakerUrl: string): string {
  const url = new URL(moonrakerUrl);
  const basePath = url.pathname.replace(/\/+$/, '');

  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${basePath}/websocket`;
  url.search = '';
  url.hash = '';

  return url.toString();
}

export class MoonrakerClient {
  readonly config: MoonrakerClientConfig;
  readonly httpClient: MoonrakerHttpClient;
  readonly websocketClient: Websocket;

  private readonly subscriptions = new Map<
    string,
    string[] | undefined
  >();

  private readonly subscribers = new Set<PrinterObjectSubscription>();
  private readonly resubscribeOnOpen: WebsocketEventListener<
    WebsocketEvent.open
  > = () => this.sendSubscriptions();

  private readonly handleWebsocketMessage: WebsocketEventListener<
    WebsocketEvent.message
  >;

  private readonly handleWebsocketError: WebsocketEventListener<
    WebsocketEvent.error
  > = (_socket, event) => this.reportError('websocket', event);

  private requestId = 0;
  private closed = false;

  constructor(configValue: MoonrakerClientConfig, httpClientConfig?: CreateAxiosDefaults) {
    this.config = {
      ...configValue,
      moonrakerUrl: normalizeMoonrakerUrl(configValue.moonrakerUrl),
    };

    this.httpClient = new MoonrakerHttpClient(this.config, httpClientConfig);
    this.handleWebsocketMessage = this.parseWebsocketMessage.bind(this);

    const retryConfig = this.config.websocketRetry ?? {};
    this.websocketClient = new WebsocketBuilder(
      websocketUrlFromHttpUrl(this.config.moonrakerUrl),
    )
      .withBuffer(
        new RingQueue(
          this.config.websocketMessageQueueSize ?? DEFAULT_WEBSOCKET_QUEUE_SIZE,
        ),
      )
      .withBackoff(
        new ExponentialBackoff(
          retryConfig.backoffBase ?? 1000,
          retryConfig.backoffExponentMax ?? 3,
          retryConfig.maxDelayMs,
        ),
      )
      .withMaxRetries(retryConfig.maxRetries)
      .withInstantReconnect(retryConfig.instantReconnect)
      .withConnectionOptions({
        handshakeTimeout: DEFAULT_WEBSOCKET_HANDSHAKE_TIMEOUT_MS,
        ...this.config.websocketConnectionOptions,
      })
      .withHeartbeat(this.config.websocketHeartbeat)
      .build();

    this.websocketClient.addEventListener(
      WebsocketEvent.open,
      this.resubscribeOnOpen,
    );
    this.websocketClient.addEventListener(
      WebsocketEvent.message,
      this.handleWebsocketMessage,
    );
    this.websocketClient.addEventListener(
      WebsocketEvent.error,
      this.handleWebsocketError,
    );
  }

  /**
   * Whether close() has been called.
   */
  get isClosed(): boolean {
    return this.closed;
  }

  /**
   * Executes a gcode string on the connected printer.
   *
   * @param gcode The gcode to run in a string format.
   * @returns A boolean which represents the success of the operation.
   */
  async sendGcode(gcode: string): Promise<boolean> {
    return this.runGcode(gcode, 'sendGcode');
  }

  /**
   * Excludes an object from the current print.
   *
   * @param objectName The name of the object to exclude.
   */
  async excludeObject(objectName: string): Promise<boolean> {
    return this.runGcode(
      `EXCLUDE_OBJECT NAME=${objectName}`,
      'excludeObject',
    );
  }

  /**
   * Retrieves the current print progress as a ratio between 0 and 1.
   */
  async getPrintProgress(): Promise<number | undefined> {
    try {
      const response = await this.httpRequest({
        method: 'get',
        url: '/printer/objects/query',
        params: {
          display_status: 'progress',
        },
      });
      const progress =
        response?.data?.result?.status?.display_status?.progress;

      return progress === undefined ? undefined : Number(progress);
    } catch (error) {
      this.reportError('getPrintProgress', error);
      return undefined;
    }
  }

  /**
   * Retrieves the temperature of a temperature sensor.
   *
   * @param sensorName The name of the sensor without the `temperature_sensor `
   * prefix.
   */
  async getTemperatureForSensor(
    sensorName: string,
  ): Promise<number | undefined> {
    const sensor = `temperature_sensor ${sensorName}`;
    try {
      const response = await this.httpRequest({
        method: 'get',
        url: '/printer/objects/query',
        params: {
          [sensor]: '',
        },
      });
      const temperature =
        response?.data?.result?.status?.[sensor]?.temperature;

      return temperature === undefined ? undefined : Number(temperature);
    } catch (error) {
      this.reportError('getTemperatureForSensor', error);
      return undefined;
    }
  }

  /**
   * Sets the bed target temperature.
   *
   * @param temperature target temperature in degrees Celsius
   */
  async setBedTemperature(temperature: number): Promise<boolean> {
    return this.runGcode(
      `SET_HEATER_TEMPERATURE HEATER=heater_bed TARGET=${temperature}`,
      'setBedTemperature',
    );
  }

  /**
   * Sets the extruder target temperature.
   *
   * @param temperature target temperature in degrees Celsius
   */
  async setExtruderTemperature(temperature: number): Promise<boolean> {
    return this.runGcode(
      `SET_HEATER_TEMPERATURE HEATER=extruder TARGET=${temperature}`,
      'setExtruderTemperature',
    );
  }

  /**
   * Starts printing the given file.
   *
   * @param filename The name of the file as listed by Moonraker.
   */
  async printFile(filename: string): Promise<boolean> {
    return this.runHttpStatusRequest(
      {
        method: 'post',
        url: '/printer/print/start',
        params: { filename },
      },
      'printFile',
    );
  }

  /**
   * Pauses the current print.
   */
  async pausePrint(): Promise<boolean> {
    return this.runHttpStatusRequest(
      { method: 'post', url: '/printer/print/pause' },
      'pausePrint',
    );
  }

  /**
   * Resumes the current print.
   */
  async resumePrint(): Promise<boolean> {
    return this.runHttpStatusRequest(
      { method: 'post', url: '/printer/print/resume' },
      'resumePrint',
    );
  }

  /**
   * Cancels the current print.
   */
  async cancelPrint(): Promise<boolean> {
    return this.runHttpStatusRequest(
      { method: 'post', url: '/printer/print/cancel' },
      'cancelPrint',
    );
  }

  /**
   * Retrieves printer state in the OctoPrint-compatible `/api/printer` format.
   *
   * @param headers Optional headers for the request.
   */
  async getOctoprintPrinterData(
    headers?: AxiosRequestConfig['headers'],
  ): Promise<PrinterData | undefined> {
    try {
      const response = await this.httpRequest({
        method: 'get',
        url: '/api/printer',
        headers,
      });
      return response.data === undefined
        ? undefined
        : (response.data as PrinterData);
    } catch (error) {
      this.reportError('getOctoprintPrinterData', error);
      return undefined;
    }
  }

  async httpRequest<D>(config: AxiosRequestConfig<D>) {
    return this.httpClient.httpRequest(config);
  }

  /**
   * Sends a raw JSON-RPC message over the websocket.
   *
   * @param method JSON-RPC method name
   * @param data parameters for the request
   */
  sendWebsocketMessage(method: string, data: unknown): void {
    this.websocketClient.send(this.constructJsonRpcRequest(method, data));
  }

  /**
   * Subscribes to printer objects and registers a listener for status updates.
   *
   * The subscription is automatically re-established after a websocket
   * reconnect.
   *
   * @param objects object names mapped to the fields to subscribe to, or
   * undefined to subscribe to all fields.
   * @param listener called whenever one of the subscribed objects changes
   * @returns a function that removes the listener
   */
  subscribeToPrinterObjectStatusWithListener(
    objects: Record<string, string[] | undefined>,
    listener: (data: PrinterObjectNotification) => void,
  ): () => void {
    const subscriber: PrinterObjectSubscription = {
      objects: new Set(Object.keys(objects)),
      listener,
    };
    this.subscribers.add(subscriber);
    this.mergeSubscriptions(objects);
    this.sendSubscriptionsIfConnected();

    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  /**
   * Subscribes to printer object status updates without a listener.
   *
   * @param objects object names mapped to the fields to subscribe to, or
   * undefined to subscribe to all fields.
   */
  subscribeToPrinterObjectStatus(
    objects: Record<string, string[] | undefined>,
  ): void {
    this.mergeSubscriptions(objects);
    this.sendSubscriptionsIfConnected();
  }

  /**
   * Adds a listener for raw websocket messages.
   *
   * @returns a function that removes the listener
   */
  addWebsocketMessageListener(
    listener: WebsocketEventListener<WebsocketEvent.message>,
    options?: WebsocketEventListenerOptions,
  ): () => void {
    this.websocketClient.addEventListener(
      WebsocketEvent.message,
      listener,
      options,
    );
    return () => {
      this.websocketClient.removeEventListener(
        WebsocketEvent.message,
        listener,
        options,
      );
    };
  }

  /**
   * Adds a listener for a websocket event.
   *
   * @returns a function that removes the listener
   */
  addWebsocketListener<K extends WebsocketEvent>(
    type: K,
    listener: WebsocketEventListener<K>,
    options?: WebsocketEventListenerOptions,
  ): () => void {
    this.websocketClient.addEventListener(type, listener, options);
    return () => {
      this.websocketClient.removeEventListener(type, listener, options);
    };
  }

  /**
   * Closes the websocket, cancels reconnects, and removes the client's
   * internal listeners. No more notifications will be delivered.
   *
   * @param code optional websocket close code
   * @param reason optional websocket close reason
   */
  close(code?: number, reason?: string): void {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.subscribers.clear();
    this.subscriptions.clear();
    this.websocketClient.removeEventListener(
      WebsocketEvent.open,
      this.resubscribeOnOpen,
    );
    this.websocketClient.removeEventListener(
      WebsocketEvent.message,
      this.handleWebsocketMessage,
    );
    this.websocketClient.removeEventListener(
      WebsocketEvent.error,
      this.handleWebsocketError,
    );
    this.websocketClient.close(code, reason);
  }

  /**
   * Alias for close(), useful for integration with frameworks that call
   * dispose() on resources.
   */
  dispose(): void {
    this.close();
  }

  private async runGcode(gcode: string, operation: string): Promise<boolean> {
    return this.runHttpStatusRequest(
      {
        method: 'post',
        url: '/printer/gcode/script',
        params: { script: gcode },
      },
      operation,
    );
  }

  private async runHttpStatusRequest(
    config: AxiosRequestConfig,
    operation: string,
  ): Promise<boolean> {
    try {
      const response = await this.httpRequest(config);
      return response?.status === 200;
    } catch (error) {
      this.reportError(operation, error);
      return false;
    }
  }

  private parseWebsocketMessage(
    _socket: Websocket,
    event: MessageEvent,
  ): void {
    let message: unknown;

    try {
      message = JSON.parse(event.data.toString());
    } catch (error) {
      this.reportError('websocket message parse', error);
      return;
    }

    if (!isRecord(message) || message.method !== 'notify_status_update') {
      return;
    }

    const params = message.params;
    if (!Array.isArray(params) || params.length < 2) {
      return;
    }

    const status = params[0];
    const eventTime = params[1];

    if (!isRecord(status) || typeof eventTime !== 'number') {
      return;
    }

    const notifiedObjects = Object.keys(status);
    if (notifiedObjects.length === 0) {
      return;
    }

    const notification: PrinterObjectNotification = {
      eventTime,
      objectNotification: status,
    };

    // Copy the subscriber set so listeners may safely unsubscribe themselves.
    for (const subscriber of Array.from(this.subscribers)) {
      if (!notifiedObjects.some((name) => subscriber.objects.has(name))) {
        continue;
      }

      try {
        subscriber.listener(notification);
      } catch (error) {
        this.reportError('subscription listener', error);
      }
    }
  }

  private mergeSubscriptions(
    objects: Record<string, string[] | undefined>,
  ): void {
    for (const [name, fields] of Object.entries(objects)) {
      if (!this.subscriptions.has(name)) {
        this.subscriptions.set(name, fields);
        continue;
      }

      const existingFields = this.subscriptions.get(name);
      if (existingFields === undefined || fields === undefined) {
        this.subscriptions.set(name, undefined);
        continue;
      }

      this.subscriptions.set(
        name,
        Array.from(new Set([...existingFields, ...fields])),
      );
    }
  }

  private sendSubscriptionsIfConnected(): void {
    if (
      !this.closed &&
      this.subscriptions.size > 0 &&
      this.websocketClient.readyState === WebSocket.OPEN
    ) {
      this.sendSubscriptions();
    }
  }

  private sendSubscriptions(): void {
    if (this.closed || this.subscriptions.size === 0) {
      return;
    }

    const objects: Record<string, string[] | undefined> = {};
    for (const [name, fields] of this.subscriptions) {
      objects[name] = fields;
    }

    this.websocketClient.send(
      this.constructJsonRpcRequest('printer.objects.subscribe', { objects }),
    );
  }

  private constructJsonRpcRequest(method: string, params: unknown): string {
    this.requestId += 1;

    return JSON.stringify({
      jsonrpc: '2.0',
      method,
      params,
      id: this.requestId,
    });
  }

  private reportError(context: string, error: unknown): void {
    try {
      this.config.onError?.(error, context);
    } catch {
      // Error handlers must not break the client.
    }
  }
}
