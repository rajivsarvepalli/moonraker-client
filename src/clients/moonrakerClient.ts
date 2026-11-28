
import { MoonrakerClientConfig } from '../model/config/clientConfig';
import {
  MoonrakerConnectionError,
  MoonrakerError,
  MoonrakerJsonRpcError,
  MoonrakerTimeoutError,
} from '../errors';
import {
  assertValidFilename,
  assertValidGcode,
  assertValidObjectName,
  assertValidObjectQuery,
  assertValidTemperature,
} from './validation';
import { MoonrakerHttpClient } from './httpClient';
import {
  JsonRpcErrorResponse,
  JsonRpcMessage,
  JsonRpcSuccess,
  MoonrakerJsonRpcCallOptions,
} from '../model/jsonRpc';
import { AxiosRequestConfig, CreateAxiosDefaults } from 'axios';
import { PrinterData } from '../model/octoprintPrinterData';
import { MoonrakerFileList, MoonrakerFileMetadata, MoonrakerRootList } from '../model/fileManager';
import { MachineSystemInfoResponse } from '../model/machineSystemInfo';
import { MoonrakerPrinterInfo } from '../model/printerInfo';
import { PrinterObjectsList } from '../model/printerObject';
import {
  EndstopStatus,
  GcodeHelp,
  PrintStatus,
  PrinterObjectAttributes,
  PrinterObjectQuery,
  PrinterObjectQueryResult,
  PrinterObjectStatus,
} from '../model/printerObjectStatus';
import {
  MoonrakerGcodeStore,
  MoonrakerServerConfig,
  MoonrakerServerInfo,
  MoonrakerTemperatureStore,
} from '../model/serverInfo';
import { ExponentialBackoff } from '../websocket/backoff/exponentialBackoff';
import {
  WebsocketEventListener,
  WebsocketEvent,
  WebsocketEventListenerOptions,
} from '../websocket/websocketEvent';
import { WebsocketBuilder } from '../websocket/websocketClientBuilder';
import { Websocket } from '../websocket/websocketClient';
import { MessageEvent } from 'ws';
import { PrinterObjectNotification } from '../model/printerObjectNotification';
import { RingQueue } from '../websocket/queue/ringQueue';


/**
 * Handle returned by `subscribeToPrinterObjectStatusWithListener`.
 */
export interface PrinterObjectSubscription {
  /**
   * The objects that were subscribed to.
   */
  readonly objects: PrinterObjectQuery;

  /**
   * Removes the listener and (when no other listener still needs the objects)
   * requests that Moonraker stops sending updates for them.
   */
  unsubscribe(): void;
}

interface PendingJsonRpcRequest {
  readonly method: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timeout?: ReturnType<typeof globalThis.setTimeout>;
}

interface SubscriptionState {
  readonly objects: PrinterObjectQuery;
  readonly listener: WebsocketEventListener<WebsocketEvent.message>;
}

export class MoonrakerClient {
  config: MoonrakerClientConfig;
  httpClient: MoonrakerHttpClient;
  websocketClient: Websocket;

  private nextJsonRpcId = 1;
  private readonly pendingJsonRpcRequests = new Map<number, PendingJsonRpcRequest>();
  private readonly subscriptions = new Map<number, SubscriptionState>();
  private nextSubscriptionId = 1;

  constructor(configValue: MoonrakerClientConfig, httpClientConfig?: CreateAxiosDefaults) {
    this.config = { ...configValue };
    this.config.moonrakerUrl = this.config.moonrakerUrl.replace(/\/+$/, '');
    this.httpClient = new MoonrakerHttpClient(this.config, httpClientConfig);
    this.websocketClient = new WebsocketBuilder(this.config.moonrakerUrl + '/websocket')
      .withBuffer(new RingQueue(this.config.websocketMessageQueueSize ?? 10000))
      .withBackoff(new ExponentialBackoff(1000, 3))
      .build();

    this.websocketClient.addEventListener(WebsocketEvent.message, this.handleJsonRpcMessage);
    this.websocketClient.addEventListener(WebsocketEvent.close, this.handleWebsocketClose);
    this.websocketClient.addEventListener(WebsocketEvent.reconnect, this.handleWebsocketReconnect);
  }

  /**
   * Whether the websocket connection is currently open.
   */
  get isConnected(): boolean {
    return this.websocketClient.isOpen;
  }

  /**
   * Resolves when the websocket is connected.
   *
   * @param timeoutMs Maximum time to wait, in milliseconds. Defaults to 10,000.
   * @throws MoonrakerTimeoutError if the connection is not established in time.
   */
  waitForConnection(timeoutMs = 10000): Promise<void> {
    if (this.isConnected) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
      const cleanup = () => {
        if (timer !== undefined) {
          globalThis.clearTimeout(timer);
        }
        this.websocketClient.removeEventListener(WebsocketEvent.open, onOpen);
      };
      const onOpen: WebsocketEventListener<WebsocketEvent.open> = () => {
        cleanup();
        resolve();
      };

      if (timeoutMs > 0) {
        timer = globalThis.setTimeout(() => {
          cleanup();
          reject(new MoonrakerTimeoutError(`Websocket did not connect within ${timeoutMs}ms`));
        }, timeoutMs);
      }
      this.websocketClient.addEventListener(WebsocketEvent.open, onOpen);
    });
  }

  /**
   * Sends a JSON-RPC request over the websocket and resolves with its result.
   *
   * Pending calls are rejected with `MoonrakerConnectionError` if the websocket
   * closes and with `MoonrakerTimeoutError` if no response arrives in time.
   *
   * @param method JSON-RPC method (for example `printer.info`).
   * @param params Optional request parameters.
   * @param options Optional call options.
   */
  call<T = unknown>(
    method: string,
    params?: unknown,
    options: MoonrakerJsonRpcCallOptions = {},
  ): Promise<T> {
    const id = this.nextJsonRpcId++;
    const timeoutMs = options.timeoutMs ?? 10000;
    const request = this.constructJsonRpcRequest(method, params, id);

    return new Promise<T>((resolve, reject) => {
      const timeout = timeoutMs <= 0
        ? undefined
        : globalThis.setTimeout(() => {
          this.pendingJsonRpcRequests.delete(id);
          reject(new MoonrakerTimeoutError(
            `JSON-RPC call '${method}' did not receive a response within ${timeoutMs}ms`,
          ));
        }, timeoutMs);

      this.pendingJsonRpcRequests.set(id, {
        method,
        resolve: resolve as (value: unknown) => void,
        reject,
        timeout,
      });

      try {
        this.websocketClient.send(request);
      } catch (error) {
        if (timeout !== undefined) {
          globalThis.clearTimeout(timeout);
        }
        this.pendingJsonRpcRequests.delete(id);
        reject(MoonrakerError.from(error));
      }

      if (this.websocketClient.closedByUser) {
        if (timeout !== undefined) {
          globalThis.clearTimeout(timeout);
        }
        this.pendingJsonRpcRequests.delete(id);
        reject(new MoonrakerConnectionError(
          `Websocket was closed before JSON-RPC call '${method}' completed`,
        ));
      }
    });
  }

  /**
   * Executes a gcode string on the connected printer.
   *
   * @param gcode The gcode to run in a string format.
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerValidationError if the gcode is empty or contains invalid control characters.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async sendGcode(gcode: string): Promise<boolean> {
    assertValidGcode(gcode);

    return this.booleanRequest({
      method: 'post',
      url: '/printer/gcode/script',
      data: {
        script: gcode,
      },
    });
  }

  /**
   * Excludes an object from the current print.
   *
   * @param objectName The name of the object to exclude.
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerValidationError if the object name contains unsafe characters.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async excludeObject(objectName: string): Promise<boolean> {
    assertValidObjectName(objectName);

    return this.booleanRequest({
      method: 'post',
      url: '/printer/gcode/script',
      data: {
        script: `EXCLUDE_OBJECT NAME=${objectName}`,
      },
    });
  }

  /**
   * Queries the current print progress (0 to 1).
   *
   * @returns The progress, or undefined if it is unavailable or the request fails.
   */
  async getPrintProgress(): Promise<number | undefined> {
    const status = await this.getPrinterObjectStatus({ display_status: ['progress'] });
    return this.readObjectAttribute<number>(status, 'display_status', 'progress');
  }

  /**
   * Reads the temperature of a configured temperature sensor.
   *
   * @param sensorName The name of the temperature sensor (without the `temperature_sensor ` prefix).
   * @returns The temperature, or undefined if it is unavailable or the request fails.
   * @throws MoonrakerValidationError if the sensor name contains unsafe characters.
   */
  async getTemperatureForSensor(sensorName: string): Promise<number | undefined> {
    assertValidObjectName(sensorName, 'sensor name');
    const sensor = 'temperature_sensor ' + sensorName;
    const status = await this.getPrinterObjectStatus({ [sensor]: ['temperature'] });

    return this.readObjectAttribute<number>(status, sensor, 'temperature');
  }

  /**
   * Sets the target temperature of the heated bed.
   *
   * @param temperature Target temperature in degrees Celsius.
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerValidationError if the temperature is not a finite number between 0 and 1000.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async setBedTemperature(temperature: number): Promise<boolean> {
    assertValidTemperature(temperature, 'bed');

    return this.booleanRequest({
      method: 'post',
      url: '/printer/gcode/script',
      data: {
        script: `SET_HEATER_TEMPERATURE HEATER=heater_bed TARGET=${temperature}`,
      },
    });
  }

  /**
   * Sets the target temperature of the extruder.
   *
   * @param temperature Target temperature in degrees Celsius.
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerValidationError if the temperature is not a finite number between 0 and 1000.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async setExtruderTemperature(temperature: number): Promise<boolean> {
    assertValidTemperature(temperature, 'extruder');

    return this.booleanRequest({
      method: 'post',
      url: '/printer/gcode/script',
      data: {
        script: `SET_HEATER_TEMPERATURE HEATER=extruder TARGET=${temperature}`,
      },
    });
  }

  /**
   * Starts printing a file from the Moonraker gcode directory.
   *
   * @param filename The filename, relative to Moonraker's gcode root.
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerValidationError if the filename is absolute or contains path traversal.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async printFile(filename: string): Promise<boolean> {
    assertValidFilename(filename);

    return this.booleanRequest({
      method: 'post',
      url: '/printer/print/start',
      params: {
        filename: filename,
      },
    });
  }


  /**
   * Pauses the current print.
   *
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async pausePrint(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/printer/print/pause',
    });
  }

  /**
   * Resumes the current print.
   *
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async resumePrint(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/printer/print/resume',
    });
  }

  /**
   * Cancels the current print.
   *
   * @returns A boolean which represents the success of the operation.
   * @throws MoonrakerError if `throwOnError` is enabled and the request fails.
   */
  async cancelPrint(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/printer/print/cancel',
    });
  }

  /**
   * Queries Moonraker server information.
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/server/#query-server-info
   */
  async getServerInfo(): Promise<MoonrakerServerInfo | undefined> {
    return this.requestResult(
      { method: 'get', url: '/server/info' },
      (data) => this.extractResult<MoonrakerServerInfo>(data),
    );
  }

  /**
   * Queries Moonraker's server configuration.
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/server/#get-server-configuration
   */
  async getServerConfig(): Promise<MoonrakerServerConfig | undefined> {
    return this.requestResult(
      { method: 'get', url: '/server/config' },
      (data) => this.extractResult<MoonrakerServerConfig>(data),
    );
  }

  /**
   * Queries the temperature history store.
   *
   * @param includeMonitors Include sensors configured as temperature monitors.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/server/#get-temperature-store
   */
  async getServerTemperatureStore(includeMonitors = false): Promise<MoonrakerTemperatureStore | undefined> {
    return this.requestResult({
      method: 'get',
      url: '/server/temperature_store',
      params: {
        include_monitors: includeMonitors,
      },
    }, (data) => this.extractResult<MoonrakerTemperatureStore>(data));
  }

  /**
   * Queries Moonraker's cached gcode console output.
   *
   * @param count Number of entries to return. Defaults to the entire store.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/server/#request-cached-gcode-responses
   */
  async getGcodeStore(count?: number): Promise<MoonrakerGcodeStore | undefined> {
    return this.requestResult({
      method: 'get',
      url: '/server/gcode_store',
      params: count === undefined ? undefined : { count },
    }, (data) => this.extractResult<MoonrakerGcodeStore>(data));
  }

  /**
   * Restarts Moonraker and any downstream services.
   *
   * @returns A boolean which represents the success of the operation.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/server/#restart-moonraker
   */
  async restartServer(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/server/restart',
    });
  }

  /**
   * Queries Klippy host information.
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#get-klippy-host-information
   */
  async getPrinterInfo(): Promise<MoonrakerPrinterInfo | undefined> {
    return this.requestResult(
      { method: 'get', url: '/printer/info' },
      (data) => this.extractResult<MoonrakerPrinterInfo>(data),
    );
  }

  /**
   * Lists the printer objects registered by Klipper.
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#list-loaded-printer-objects
   */
  async getPrinterObjectsList(): Promise<PrinterObjectsList | undefined> {
    return this.requestResult(
      { method: 'get', url: '/printer/objects/list' },
      (data) => this.extractResult<PrinterObjectsList>(data),
    );
  }

  /**
   * Queries the status of one or more printer objects.
   *
   * @param objects Object names mapped to the attributes to query. Use `null` for all attributes.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#query-printer-object-status
   */
  async queryPrinterObjects(objects: PrinterObjectQuery): Promise<PrinterObjectQueryResult | undefined> {
    assertValidObjectQuery(objects);
    const normalizedObjects = this.normalizeObjectQuery(objects);

    return this.requestResult({
      method: 'post',
      url: '/printer/objects/query',
      data: {
        objects: normalizedObjects,
      },
    }, (data) => this.extractResult<PrinterObjectQueryResult>(data));
  }

  /**
   * Queries printer object statuses without the event timestamp wrapper.
   *
   * @param objects Object names mapped to the attributes to query. Use `null` for all attributes.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#query-printer-object-status
   */
  async getPrinterObjectStatus(objects: PrinterObjectQuery): Promise<PrinterObjectStatus | undefined> {
    const result = await this.queryPrinterObjects(objects);
    return result?.status;
  }

  /**
   * Convenience snapshot combining `print_stats`, `virtual_sdcard`, and
   * `display_status` into a single typed status object.
   */
  async getPrintStatus(): Promise<PrintStatus | undefined> {
    const status = await this.getPrinterObjectStatus({
      print_stats: null,
      virtual_sdcard: null,
      display_status: null,
    });

    return status as PrintStatus | undefined;
  }

  /**
   * Queries the state of all configured endstops.
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#query-endstops
   */
  async getEndstopStatus(): Promise<EndstopStatus | undefined> {
    return this.requestResult(
      { method: 'get', url: '/printer/query_endstops/status' },
      (data) => this.extractResult<EndstopStatus>(data),
    );
  }

  /**
   * Retrieves the registered gcode command descriptions.
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#get-gcode-help
   */
  async getGcodeHelp(): Promise<GcodeHelp | undefined> {
    return this.requestResult(
      { method: 'get', url: '/printer/gcode/help' },
      (data) => this.extractResult<GcodeHelp>(data),
    );
  }

  /**
   * Immediately halts the printer. Unlike sending `M112` through gcode, this
   * bypasses the command queue.
   *
   * @returns A boolean which represents the success of the operation.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#emergency-stop
   */
  async emergencyStop(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/printer/emergency_stop',
    });
  }

  /**
   * Requests a Klippy host restart.
   *
   * @returns A boolean which represents the success of the operation.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#host-restart
   */
  async restart(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/printer/restart',
    });
  }

  /**
   * Requests a firmware restart (Klippy and MCU).
   *
   * @returns A boolean which represents the success of the operation.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/printer/#firmware-restart
   */
  async firmwareRestart(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/printer/firmware_restart',
    });
  }

  /**
   * Queries the host machine's system information.
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/machine/#get-system-info
   */
  async getMachineSystemInfo(): Promise<MachineSystemInfoResponse | undefined> {
    return this.requestResult(
      { method: 'get', url: '/machine/system_info' },
      (data) => this.extractResult<MachineSystemInfoResponse>(data),
    );
  }

  /**
   * Shuts down the host machine.
   *
   * @returns A boolean which represents the success of the operation.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/machine/#shutdown-machine
   */
  async shutdownMachine(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/machine/shutdown',
    });
  }

  /**
   * Reboots the host machine.
   *
   * @returns A boolean which represents the success of the operation.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/machine/#reboot-machine
   */
  async rebootMachine(): Promise<boolean> {
    return this.booleanRequest({
      method: 'post',
      url: '/machine/reboot',
    });
  }

  /**
   * Lists the registered file roots (e.g. `gcodes`, `config`, `logs`).
   *
   * @see https://moonraker.readthedocs.io/en/latest/external_api/file_manager/#list-registered-roots
   */
  async getFileRoots(): Promise<MoonrakerRootList | undefined> {
    return this.requestResult(
      { method: 'get', url: '/server/files/roots' },
      (data) => this.extractResult<MoonrakerRootList>(data),
    );
  }

  /**
   * Lists files under a Moonraker file root.
   *
   * @param root Registered file root name. Defaults to `gcodes`.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/file_manager/#get-file-lists
   */
  async listFiles(root = 'gcodes'): Promise<MoonrakerFileList | undefined> {
    assertValidObjectName(root, 'file root');

    return this.requestResult({
      method: 'get',
      url: '/server/files/list',
      params: { root },
    }, (data) => this.extractResult<MoonrakerFileList>(data));
  }

  /**
   * Retrieves slicer metadata for a gcode file.
   *
   * @param filename Path relative to the `gcodes` root.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/file_manager/#get-gcode-metadata
   */
  async getFileMetadata(filename: string): Promise<MoonrakerFileMetadata | undefined> {
    assertValidFilename(filename);

    return this.requestResult({
      method: 'get',
      url: '/server/files/metadata',
      params: { filename },
    }, (data) => this.extractResult<MoonrakerFileMetadata>(data));
  }

  /**
   * Deletes a file from a Moonraker file root.
   *
   * @param filename Path relative to the root.
   * @param root Registered file root name. Defaults to `gcodes`.
   * @returns A boolean which represents the success of the operation.
   * @see https://moonraker.readthedocs.io/en/latest/external_api/file_manager/#delete-file
   */
  async deleteFile(filename: string, root = 'gcodes'): Promise<boolean> {
    assertValidFilename(filename);
    assertValidObjectName(root, 'file root');
    const encodedRoot = encodeURIComponent(root);
    const encodedFilename = this.encodeFilePath(filename);

    return this.booleanRequest({
      method: 'delete',
      url: `/server/files/${encodedRoot}/${encodedFilename}`,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async getOctoprintPrinterData(headers?: any): Promise<PrinterData | undefined> {
    return this.httpRequest({
      method: 'get',
      url: '/api/printer',
      headers: headers,
    })
      .then((response) => {
        if (response.data) {
          return response.data as PrinterData;
        }

        return undefined;
      });
  }

  async httpRequest<D>(config: AxiosRequestConfig<D>) {
    return this.httpClient.httpRequest(config);
  }

  private async booleanRequest(config: AxiosRequestConfig): Promise<boolean> {
    try {
      const response = await this.httpRequest(config);
      return response.status === 200;
    } catch (error) {
      if (this.config.throwOnError) {
        throw MoonrakerError.from(error);
      }

      return false;
    }
  }

  private async requestResult<T>(
    config: AxiosRequestConfig,
    extract: (data: unknown) => T | undefined,
  ): Promise<T | undefined> {
    try {
      const response = await this.httpRequest(config);
      return extract(response.data);
    } catch (error) {
      if (this.config.throwOnError) {
        throw MoonrakerError.from(error);
      }

      return undefined;
    }
  }

  private readObjectAttribute<T>(
    status: PrinterObjectStatus | undefined,
    objectName: string,
    attribute: string,
  ): T | undefined {
    return status?.[objectName]?.[attribute] as T | undefined;
  }

  private extractResult<T>(data: unknown): T | undefined {
    return (data as { result?: T } | undefined)?.result;
  }

  private normalizeObjectQuery(objects: PrinterObjectQuery): PrinterObjectQuery {
    const normalized: PrinterObjectQuery = {};
    for (const [objectName, attributes] of Object.entries(objects)) {
      normalized[objectName] = attributes ?? null;
    }

    return normalized;
  }

  private encodeFilePath(filename: string): string {
    return filename
      .split(/[\\/]+/)
      .map((segment) => encodeURIComponent(segment))
      .join('/');
  }

  sendWebsocketMessage(method: string, data: unknown): void {
    return this.websocketClient.send(this.constructJsonRpcRequest(method, data));
  }

  /**
   * Subscribes to printer object updates and invokes `listener` for updates
   * that affect the requested objects.
   *
   * Multiple subscriptions are merged into a single Moonraker subscription, so
   * subscribing to different objects no longer replaces earlier subscriptions.
   *
   * @param objects Object names mapped to the attributes to subscribe to. Use `null` for all attributes.
   * @param listener Callback invoked with the event time and notification data.
   * @returns A handle whose `unsubscribe()` method removes the listener and updates the server subscription.
   */
  subscribeToPrinterObjectStatusWithListener(
    objects: PrinterObjectQuery,
    listener: (data: PrinterObjectNotification) => void,
  ): PrinterObjectSubscription {
    assertValidObjectQuery(objects);
    const normalizedObjects = this.normalizeObjectQuery(objects);
    const subscriptionId = this.nextSubscriptionId++;
    const requestedNames = Object.keys(normalizedObjects);

    const filterListener: WebsocketEventListener<WebsocketEvent.message> = (_socket, event) => {
      let jsonRpcMessage: JsonRpcMessage | undefined;
      try {
        jsonRpcMessage = JSON.parse(event.data.toString()) as JsonRpcMessage;
      } catch {
        return;
      }

      if (!('method' in jsonRpcMessage) || jsonRpcMessage.method !== 'notify_status_update') {
        return;
      }

      const params = jsonRpcMessage.params;
      if (!Array.isArray(params) || params.length === 0) {
        return;
      }

      const notification = params[0];
      if (
        notification === null ||
        notification === undefined ||
        typeof notification !== 'object'
      ) {
        return;
      }

      const updatedObjects = Object.keys(notification as Record<string, unknown>);
      if (!updatedObjects.some((object) => requestedNames.includes(object))) {
        return;
      }

      const filteredNotification: Record<string, unknown> = {};
      for (const object of updatedObjects) {
        if (requestedNames.includes(object)) {
          filteredNotification[object] = (notification as Record<string, unknown>)[object];
        }
      }

      listener({
        eventTime: typeof params[1] === 'number' ? params[1] : 0,
        objectNotification: filteredNotification,
      });
    };

    this.subscriptions.set(subscriptionId, {
      objects: normalizedObjects,
      listener: filterListener,
    });
    this.websocketClient.addEventListener(WebsocketEvent.message, filterListener);
    this.refreshSubscription();

    return {
      objects: normalizedObjects,
      unsubscribe: () => this.removeSubscription(subscriptionId),
    };
  }

  /**
   * Requests status updates for printer objects without registering a local
   * listener. Most callers should prefer
   * `subscribeToPrinterObjectStatusWithListener`, which manages subscriptions
   * and returns an unsubscribe handle.
   *
   * @param objects Object names mapped to the attributes to subscribe to. Use `null` for all attributes.
   */
  subscribeToPrinterObjectStatus(objects: PrinterObjectQuery): void {
    assertValidObjectQuery(objects);
    this.websocketClient.send(this.constructJsonRpcRequest('printer.objects.subscribe', {
      objects: this.normalizeObjectQuery(objects),
    }));
  }

  /**
   * Closes the websocket connection, rejects all pending JSON-RPC calls, and
   * clears local subscriptions. No automatic reconnection will be attempted.
   */
  close(): void {
    for (const pending of this.pendingJsonRpcRequests.values()) {
      if (pending.timeout !== undefined) {
        globalThis.clearTimeout(pending.timeout);
      }
      pending.reject(new MoonrakerConnectionError(
        `Websocket closed before JSON-RPC call '${pending.method}' completed`,
      ));
    }
    this.pendingJsonRpcRequests.clear();

    for (const subscription of this.subscriptions.values()) {
      this.websocketClient.removeEventListener(WebsocketEvent.message, subscription.listener);
    }
    this.subscriptions.clear();

    this.websocketClient.removeEventListener(WebsocketEvent.message, this.handleJsonRpcMessage);
    this.websocketClient.removeEventListener(WebsocketEvent.close, this.handleWebsocketClose);
    this.websocketClient.removeEventListener(WebsocketEvent.reconnect, this.handleWebsocketReconnect);
    this.websocketClient.close();
  }

  addWebsocketMessageListener(listener: WebsocketEventListener<WebsocketEvent.message>, options?: WebsocketEventListenerOptions) {
    this.websocketClient.addEventListener(WebsocketEvent.message, listener, options);
  }

  addWebsocketListener<K extends WebsocketEvent>(type: K,
    listener: WebsocketEventListener<K>,
    options?: WebsocketEventListenerOptions) {

    this.websocketClient.addEventListener(type, listener, options);
  }

  private constructJsonRpcRequest(
    method: string,
    data: unknown,
    id = this.nextJsonRpcId++,
  ): string {
    const message: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
      id,
    };

    if (data !== undefined) {
      message.params = data;
    }

    return JSON.stringify(message, (_key, value) => value === undefined ? null : value);
  }

  private handleJsonRpcMessage = (_socket: Websocket, event: MessageEvent) => {
    let message: JsonRpcMessage | undefined;
    try {
      message = JSON.parse(event.data.toString()) as JsonRpcMessage;
    } catch {
      return;
    }

    const id = (message as { id?: unknown }).id;
    if (typeof id !== 'number') {
      return;
    }

    const pending = this.pendingJsonRpcRequests.get(id);
    if (pending === undefined) {
      return;
    }

    if (pending.timeout !== undefined) {
      globalThis.clearTimeout(pending.timeout);
    }
    this.pendingJsonRpcRequests.delete(id);

    if ('error' in message) {
      const error = (message as JsonRpcErrorResponse).error;
      pending.reject(new MoonrakerJsonRpcError(error.code, error.message, error.data));
      return;
    }

    pending.resolve((message as JsonRpcSuccess).result);
  };

  private handleWebsocketClose = () => {
    for (const pending of this.pendingJsonRpcRequests.values()) {
      if (pending.timeout !== undefined) {
        globalThis.clearTimeout(pending.timeout);
      }
      pending.reject(new MoonrakerConnectionError(
        `Websocket closed before JSON-RPC call '${pending.method}' completed`,
      ));
    }
    this.pendingJsonRpcRequests.clear();
  };

  private handleWebsocketReconnect = () => {
    this.refreshSubscription();
  };

  private refreshSubscription(): void {
    const objects: PrinterObjectQuery = {};

    for (const subscription of this.subscriptions.values()) {
      for (const [objectName, attributes] of Object.entries(subscription.objects)) {
        if (!(objectName in objects)) {
          objects[objectName] = attributes ?? null;
        } else {
          objects[objectName] = this.mergeAttributes(objects[objectName], attributes);
        }
      }
    }

    this.websocketClient.send(this.constructJsonRpcRequest('printer.objects.subscribe', {
      objects,
    }));
  }

  private removeSubscription(subscriptionId: number): void {
    const subscription = this.subscriptions.get(subscriptionId);
    if (subscription === undefined) {
      return;
    }

    this.websocketClient.removeEventListener(WebsocketEvent.message, subscription.listener);
    this.subscriptions.delete(subscriptionId);
    this.refreshSubscription();
  }

  private mergeAttributes(
    left: PrinterObjectAttributes | undefined,
    right: PrinterObjectAttributes | undefined,
  ): PrinterObjectAttributes {
    if (left === null || left === undefined || right === null || right === undefined) {
      return null;
    }

    return Array.from(new Set([...left, ...right]));
  }
}