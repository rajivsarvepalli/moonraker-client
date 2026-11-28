export type JsonRpcId = number | string;

export interface JsonRpcRequest<P = unknown> {
  jsonrpc: '2.0';
  method: string;
  params?: P;
  id: JsonRpcId;
}

export interface JsonRpcSuccess<T = unknown> {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: T;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  error: JsonRpcErrorObject;
}

export interface JsonRpcNotification<P = unknown> {
  jsonrpc: '2.0';
  method: string;
  params?: P;
}

export type JsonRpcResponse<T = unknown> = JsonRpcSuccess<T> | JsonRpcErrorResponse;

export type JsonRpcMessage<T = unknown> =
  | JsonRpcResponse<T>
  | JsonRpcNotification;

/**
 * Options for a JSON-RPC call over the Moonraker websocket.
 */
export interface MoonrakerJsonRpcCallOptions {
  /**
   * Maximum time to wait for a response, in milliseconds. Defaults to 10,000.
   * Use `0` to disable the timeout.
   */
  timeoutMs?: number;
}
