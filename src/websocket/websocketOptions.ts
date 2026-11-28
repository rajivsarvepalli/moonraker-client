import type { ClientOptions } from 'ws';
import { WebsocketBuffer } from './websocketBuffer';
import { WebsocketConnectionRetryOptions } from './websocketRetryOptions';
import { WebsocketEventListeners } from './websocketEvent';

/**
 * Heartbeat settings for a websocket. A ping frame is sent at `intervalMs`
 * and the connection is terminated if no pong is received within
 * `timeoutMs` (defaults to `intervalMs`).
 */
export interface WebsocketHeartbeatOptions {
  /** Interval between ping frames, in milliseconds. */
  readonly intervalMs: number;

  /** Time to wait for a pong before terminating, in milliseconds. */
  readonly timeoutMs?: number;
}

/**
 * Options that can be passed to the Websocket constructor.
 */
export interface WebsocketOptions {
  /**
   * The Buffer to use.
   */
  readonly buffer?: WebsocketBuffer;

  /**
   * The options for the connection-retry-strategy.
   */
  readonly retry?: WebsocketConnectionRetryOptions;

  /**
   * The initial listeners to add to the websocket.
   */
  readonly listeners?: WebsocketEventListeners;

  /**
   * Options passed to the underlying `ws` WebSocket constructor.
   */
  readonly connectionOptions?: ClientOptions;

  /**
   * Optional heartbeat settings. Heartbeats are disabled when omitted.
   */
  readonly heartbeat?: WebsocketHeartbeatOptions;
}
