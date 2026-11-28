
import { MoonrakerClientConfig } from '../model/config/clientConfig';
import { MoonrakerError } from '../errors';
import {
  assertValidFilename,
  assertValidGcode,
  assertValidObjectName,
  assertValidTemperature,
} from './validation';
import { MoonrakerHttpClient } from './httpClient';
import { AxiosRequestConfig, CreateAxiosDefaults } from 'axios';
import { PrinterData } from '../model/octoprintPrinterData';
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
      params: {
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
      params: {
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
    return this.requestResult({
      method: 'post',
      url: '/printer/objects/query',
      params: {
        display_status: 'progress',
      },
    }, (data) => this.readObjectValue<number>(data, 'display_status', 'progress'));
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

    return this.requestResult({
      method: 'post',
      url: '/printer/objects/query',
      params: {
        [sensor] : '',
      },
    }, (data) => this.readObjectValue<number>(data, sensor, 'temperature'));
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
      params: {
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
      params: {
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

  private readObjectValue<T>(
    data: unknown,
    objectName: string,
    attribute: string,
  ): T | undefined {
    const value = data as {
      result?: {
        status?: Record<string, Record<string, unknown>>;
      };
    } | undefined;

    return value?.result?.status?.[objectName]?.[attribute] as T | undefined;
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