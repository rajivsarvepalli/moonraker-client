/**
 * States reported by Klipper (and proxy-reported by Moonraker).
 */
export type KlippyState =
  | 'disconnected'
  | 'startup'
  | 'ready'
  | 'error'
  | 'shutdown';

/**
 * Response from `GET /server/info`.
 */
export interface MoonrakerServerInfo {
  klippy_connected: boolean;
  klippy_state: KlippyState;
  components: string[];
  failed_components: string[];
  registered_directories: string[];
  warnings: string[];
  websocket_count: number;
  moonraker_version: string;
  api_version: [number, number, number];
  api_version_string: string;
}

/**
 * Moonraker's server configuration. The shape is extensible and depends on
 * installed components, so additional keys are preserved.
 */
export interface MoonrakerServerConfig {
  [section: string]: unknown;
}

/**
 * One sensor's temperature history.
 */
export interface SensorHistory {
  temperatures: Array<number | null>;
  targets?: number[];
  speeds?: number[];
  powers?: number[];
}

/**
 * Response from `GET /server/temperature_store`.
 */
export interface MoonrakerTemperatureStore {
  [sensorName: string]: SensorHistory;
}

export type GcodeStoreMessageType = 'command' | 'response';

/**
 * One entry in Moonraker's cached gcode store.
 */
export interface GcodeStoreEntry {
  message: string;
  time: number;
  type: GcodeStoreMessageType;
}

/**
 * Response from `GET /server/gcode_store`.
 */
export interface MoonrakerGcodeStore {
  gcode_store: GcodeStoreEntry[];
}
