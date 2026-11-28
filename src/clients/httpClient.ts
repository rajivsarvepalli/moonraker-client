import axios, { AxiosInstance, AxiosRequestConfig, CreateAxiosDefaults, AxiosError, AxiosResponse } from 'axios';
import { MoonrakerClientConfig } from '../model/config/clientConfig';
import axiosRetry from 'axios-retry';

const DEFAULT_RETRIES = 3;
const DEFAULT_RETRY_DELAY = 500;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

const IDEMPOTENT_METHODS = new Set(['get', 'head', 'options', 'put', 'delete', 'patch']);

export class MoonrakerHttpClient {
  config: MoonrakerClientConfig;
  client: AxiosInstance;
  constructor(configValue: MoonrakerClientConfig, axiosConfig?: CreateAxiosDefaults) {
    this.config = configValue;

    // Merge auth/header configuration with developer-provided axios options.
    // Explicit axios options win over values derived from MoonrakerClientConfig
    // for headers, while the base URL and timeout fall back to the client config.
    const { headers: axiosHeaders, ...axiosOptions } = axiosConfig ?? {};
    const headers: Record<string, string> = { ...(this.config.headers ?? {}) };
    if (this.config.apiKey) {
      headers['X-Api-Key'] = this.config.apiKey;
    }

    this.client = axios.create({
      baseURL: this.config.moonrakerUrl,
      timeout: this.config.httpTimeout,
      auth: this.config.basicAuth,
      ...axiosOptions,
      headers: { ...headers, ...axiosHeaders },
    });

    const retries = this.config.httpRetries ?? DEFAULT_RETRIES;
    if (!this.config.disableRetries && retries > 0) {
      axiosRetry(this.client, {
        retries,
        retryDelay: (retryCount, error) => {
          const retryAfter = this.parseRetryAfter(error);
          if (retryAfter !== undefined) {
            return retryAfter;
          }

          const baseDelay = this.config.httpRetryDelay ?? DEFAULT_RETRY_DELAY;
          return baseDelay * Math.pow(2, retryCount - 1);
        },
        retryCondition: (error) => this.shouldRetry(error),
      });
    }
  }

  async httpRequest<D>(config: AxiosRequestConfig<D>): Promise<AxiosResponse> {
    return this.client.request(config);
  }

  private shouldRetry(error: AxiosError): boolean {
    const method = (error.config?.method ?? 'get').toLowerCase();
    const isIdempotent = IDEMPOTENT_METHODS.has(method);

    // Retrying unsafe requests (e.g. POST /printer/gcode/script) can duplicate
    // commands, so it is opt-in.
    if (!isIdempotent && this.config.retryUnsafeRequests !== true) {
      return false;
    }

    const status = error.response?.status;
    if (status === undefined) {
      // Connection-level failure (DNS, TLS, socket timeout, etc.).
      return true;
    }

    if (status === 408 || RETRYABLE_STATUS_CODES.has(status)) {
      return true;
    }

    return status >= 500 && status <= 599;
  }

  private parseRetryAfter(error: AxiosError): number | undefined {
    const retryAfter = error.response?.headers?.['retry-after'];
    if (retryAfter !== undefined && retryAfter !== null) {
      const seconds = Number(retryAfter);
      if (!Number.isNaN(seconds)) {
        return Math.max(0, seconds * 1000);
      }
    }

    return undefined;
  }
}
