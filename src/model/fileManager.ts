/**
 * A file returned by `GET /server/files/list`.
 */
export interface MoonrakerFileInfo {
  path: string;
  modified: number;
  size: number;
  permissions: string;
}

/**
 * Response from `GET /server/files/list`.
 */
export type MoonrakerFileList = MoonrakerFileInfo[];

/**
 * A registered root returned by `GET /server/files/roots`.
 */
export interface MoonrakerRootInfo {
  name: string;
  path: string;
  permissions: string;
}

/**
 * Response from `GET /server/files/roots`.
 */
export type MoonrakerRootList = MoonrakerRootInfo[];

export interface MoonrakerThumbnailInfo {
  width: number;
  height: number;
  size: number;
  relative_path: string;
}

/**
 * Response from `GET /server/files/metadata`. The payload is slicer dependent,
 * so unknown keys are preserved.
 */
export interface MoonrakerFileMetadata {
  filename?: string;
  size?: number;
  modified?: number;
  uuid?: string;
  slicer?: string;
  slicer_version?: string;
  gcode_start_byte?: number;
  gcode_end_byte?: number;
  object_height?: number;
  estimated_time?: number;
  nozzle_diameter?: number;
  layer_height?: number;
  first_layer_height?: number;
  first_layer_extr_temp?: number;
  first_layer_bed_temp?: number;
  chamber_temp?: number;
  filament_name?: string;
  filament_type?: string;
  filament_total?: number;
  filament_weight_total?: number;
  print_start_time?: number;
  job_id?: string | null;
  thumbnails?: MoonrakerThumbnailInfo[];
  [key: string]: unknown;
}
