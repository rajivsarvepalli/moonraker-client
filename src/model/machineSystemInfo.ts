export interface MachineCpuInfo {
  cpu_count: number;
  bits: string;
  processor: string;
  cpu_desc?: string;
  serial_number?: string;
  hardware_desc?: string;
  model?: string;
  total_memory?: number;
  memory_units?: string;
}

export interface MachineDistributionInfo {
  name: string;
  id: string;
  version: string;
  codename?: string;
  like?: string;
  version_parts?: {
    major?: string;
    minor?: string;
    build_number?: string;
  };
}

export interface MachineServiceState {
  active_state: string;
  sub_state: string;
}

/**
 * Response from `GET /machine/system_info`. The payload is platform dependent
 * and extensible, so unknown keys are preserved.
 */
export interface MachineSystemInfo {
  provider: string;
  cpu_info?: MachineCpuInfo;
  distribution?: MachineDistributionInfo;
  available_services?: string[];
  service_state?: Record<string, MachineServiceState>;
  instance_ids?: Record<string, string>;
  virtualization?: Record<string, string>;
  [key: string]: unknown;
}

export interface MachineSystemInfoResponse {
  system_info: MachineSystemInfo;
}
