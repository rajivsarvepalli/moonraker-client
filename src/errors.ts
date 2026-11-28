import axios from 'axios';

export interface MoonrakerErrorOptions {
  readonly cause?: unknown;
  readonly statusCode?: number;
  readonly code?: string;
  readonly response?: unknown;
}

/**
 * Error thrown by the Moonraker client when `throwOnError` is enabled.
 *
 * Wraps the underlying axios error while exposing the HTTP status, axios error
 * code, response body, and the original error through `cause`.
 */
export class MoonrakerError extends Error {
  readonly statusCode?: number;
  readonly code?: string;
  readonly response?: unknown;
  readonly cause?: unknown;

  constructor(message: string, options?: MoonrakerErrorOptions) {
    super(message);
    this.name = 'MoonrakerError';
    this.statusCode = options?.statusCode;
    this.code = options?.code;
    this.response = options?.response;
    this.cause = options?.cause;

    if (options?.cause !== undefined) {
      Object.defineProperty(this, 'cause', {
        value: options.cause,
        enumerable: false,
        configurable: true,
      });
    }
  }

  /**
   * Normalizes any error thrown by axios (or otherwise) into a MoonrakerError.
   */
  static from(error: unknown): MoonrakerError {
    if (error instanceof MoonrakerError) {
      return error;
    }

    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      const statusText = error.response?.statusText;
      const serverMessage = MoonrakerError.extractServerMessage(error.response?.data);
      const statusSuffix = status === undefined
        ? ''
        : ` (HTTP ${status}${statusText ? ` ${statusText}` : ''})`;
      const detail = serverMessage ?? error.message;

      return new MoonrakerError(`Moonraker request failed${statusSuffix}: ${detail}`, {
        cause: error,
        statusCode: status,
        code: error.code,
        response: error.response,
      });
    }

    if (error instanceof Error) {
      return new MoonrakerError(error.message, { cause: error });
    }

    return new MoonrakerError(String(error));
  }

  private static extractServerMessage(data: unknown): string | undefined {
    if (data === undefined || data === null) {
      return undefined;
    }

    if (typeof data === 'string') {
      return data || undefined;
    }

    if (typeof data === 'object') {
      const record = data as Record<string, unknown>;
      const error = record['error'];

      if (typeof error === 'string') {
        return error || undefined;
      }

      if (error !== undefined && error !== null && typeof error === 'object') {
        const message = (error as Record<string, unknown>)['message'];
        if (typeof message === 'string' && message.length > 0) {
          return message;
        }
      }

      for (const key of ['message', 'detail']) {
        const value = record[key];
        if (typeof value === 'string' && value.length > 0) {
          return value;
        }
      }
    }

    return undefined;
  }
}

/**
 * Error thrown when an argument fails client-side validation.
 *
 * Validation happens before any network request is made.
 */
export class MoonrakerValidationError extends MoonrakerError {
  constructor(message: string) {
    super(message);
    this.name = 'MoonrakerValidationError';
  }
}

/**
 * Error returned by Moonraker's JSON-RPC layer.
 */
export class MoonrakerJsonRpcError extends MoonrakerError {
  readonly jsonRpcCode: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'MoonrakerJsonRpcError';
    this.jsonRpcCode = code;
    this.data = data;
  }
}

/**
 * Error thrown when a websocket JSON-RPC call does not receive a response in time.
 */
export class MoonrakerTimeoutError extends MoonrakerError {
  constructor(message: string) {
    super(message);
    this.name = 'MoonrakerTimeoutError';
  }
}

/**
 * Error thrown when the websocket is closed while a call is pending.
 */
export class MoonrakerConnectionError extends MoonrakerError {
  constructor(message: string) {
    super(message);
    this.name = 'MoonrakerConnectionError';
  }
}
