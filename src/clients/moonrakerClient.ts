
import { MoonrakerClientConfig } from '../model/config/clientConfig';
import { MoonrakerError } from '../errors';
import {
  assertValidFilename,
  assertValidGcode,
  assertValidObjectName,
  assertValidObjectQuery,
  assertValidTemperature,
} from './validation';
import { MoonrakerHttpClient } from './httpClient';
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
import { WebsocketEventListener, WebsocketEvent, WebsocketEventListenerOptions } from '../websocket/websocketEvent';
import { WebsocketBuilder } from '../websocket/websocketClientBuilder';
import { Websocket } from '../websocket/websocketClient';
import { MessageEvent } from 'ws';
import { PrinterObjectNotification } from '../model/printerObjectNotification';
import { RingQueue } from '../websocket/queue/ringQueue';


export class MoonrakerClient {
  config: MoonrakerClientConfig;
  httpClient: MoonrakerHttpClient;
  websocketClient: Websocket;

  constructor(configValue: MoonrakerClientConfig, httpClientConfig?: CreateAxiosDefaults) {
    this.config = { ...configValue };
    this.config.moonrakerUrl = this.config.moonrakerUrl.replace(/\/+$/, '');
    this.httpClient = new MoonrakerHttpClient(this.config, httpClientConfig);
    this.websocketClient = new WebsocketBuilder(this.config.moonrakerUrl + '/websocket')
      .withBuffer(new RingQueue(this.config.websocketMessageQueueSize ?? 10000))
      .withBackoff(new ExponentialBackoff(1000, 3))
      .build();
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

  subscribeToPrinterObjectStatusWithListener(
    objects: Record<string, string[] | undefined>,
    listener: (data: PrinterObjectNotification) => void): void {

    this.subscribeToPrinterObjectStatus(objects);

    const filterListener = (_socket, event: MessageEvent) => {
      const jsonRpcMessage = JSON.parse(event.data.toString());

      if (jsonRpcMessage?.method === 'notify_status_update') {
        const updatedPrinterObject = jsonRpcMessage?.params ?? [];
        const requestedPrinterObjects = Object.keys(objects) ?? [];
        let objectsNotified: string[] = [];

        if (updatedPrinterObject.length > 1) {
          objectsNotified = Object.keys(updatedPrinterObject[0]);
        }

        if(objectsNotified.some(object => requestedPrinterObjects.includes(object))) {
          listener({
            eventTime: updatedPrinterObject[1],
            objectNotification: updatedPrinterObject[0],
          });
        }
      }
    };

    this.websocketClient.addEventListener(WebsocketEvent.message, filterListener);
  }

  subscribeToPrinterObjectStatus(objects: Record<string, string[] | undefined>): void {
    const subscribeRequest = this.constructJsonRpcRequest('printer.objects.subscribe', {
      'objects': objects,
    });
    this.websocketClient.send(subscribeRequest);
  }

  addWebsocketMessageListener(listener: WebsocketEventListener<WebsocketEvent.message>, options?: WebsocketEventListenerOptions) {
    this.websocketClient.addEventListener(WebsocketEvent.message, listener, options);
  }

  addWebsocketListener<K extends WebsocketEvent>(type: K,
    listener: WebsocketEventListener<K>,
    options?: WebsocketEventListenerOptions) {

    this.websocketClient.addEventListener(type, listener, options);
  }

  private constructJsonRpcRequest(method: string, data: unknown): string {
    return JSON.stringify({
      'jsonrpc': '2.0',
      'method': method,
      'params': data,
      'id': Math.floor(Math.random() * 100000),
    }, (k, v) => v === undefined ? null : v);
  }
}