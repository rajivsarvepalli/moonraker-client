import { KlippyState } from './serverInfo';

/**
 * Response from `GET /printer/info`.
 */
export interface MoonrakerPrinterInfo {
  state: KlippyState;
  state_message: string;
  hostname?: string;
  klipper_path?: string;
  python_path?: string;
  process_id?: number;
  user_id?: number;
  group_id?: number;
  log_file?: string;
  config_file?: string;
  configfile?: string;
  software_version?: string;
  cpu_info?: string;
}
