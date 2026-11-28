/**
 * Attributes to request for a printer object. `null` requests all attributes.
 */
export type PrinterObjectAttributes = string[] | null;

/**
 * A query for printer objects. Keys are printer object names; values are the
 * attributes to fetch (or `null` for all attributes). The value may be
 * undefined, which is normalized to `null` before sending.
 */
export type PrinterObjectQuery = Record<string, PrinterObjectAttributes | undefined>;

/**
 * Status returned for the requested printer objects.
 */
export type PrinterObjectStatus = Record<string, Record<string, unknown>>;

/**
 * Response from `POST /printer/objects/query`.
 */
export interface PrinterObjectQueryResult {
  eventtime: number;
  status: PrinterObjectStatus;
}

/**
 * Response from `GET /printer/query_endstops/status`.
 */
export type EndstopState = 'open' | 'TRIGGERED';
export type EndstopStatus = Record<string, EndstopState>;

/**
 * Response from `GET /printer/gcode/help`.
 */
export type GcodeHelp = Record<string, string>;

export type PrintState = 'standby' | 'printing' | 'paused' | 'complete' | 'cancelled' | 'error';

/**
 * The Klipper `print_stats` object.
 */
export interface PrintStats {
  state: PrintState;
  filename: string;
  total_bytes: number;
  print_duration: number;
  total_duration: number;
  filament_total?: number;
  filament_used?: number;
  state_message?: string;
  info?: Record<string, unknown>;
}

/**
 * The Klipper `virtual_sdcard` object.
 */
export interface VirtualSdcardStatus {
  progress: number;
  file_position: number;
  is_active: boolean;
  file_path?: string;
  file_size?: number;
}

/**
 * The Klipper `display_status` object.
 */
export interface DisplayStatus {
  progress: number;
  message: string;
}

/**
 * Aggregated status for a print, assembled from several printer objects.
 */
export interface PrintStatus {
  print_stats?: PrintStats;
  virtual_sdcard?: VirtualSdcardStatus;
  display_status?: DisplayStatus;
  [objectName: string]: unknown;
}
