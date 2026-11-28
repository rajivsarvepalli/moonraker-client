import type { ClientOptions } from 'ws';
import type { WebsocketHeartbeatOptions } from '../../websocket/websocketOptions';

/**
 * Default timeout for HTTP requests in milliseconds.
 */
export const DEFAULT_HTTP_TIMEOUT_MS = 5000;

/**
 * Connection retry settings for the Moonraker websocket.
 */
export interface WebsocketRetryConfig {
    /**
     * Maximum number of reconnect attempts before giving up.
     * No limit if undefined.
     */
    maxRetries?: number;

    /**
     * Whether to reconnect immediately after the connection is lost,
     * ignoring the backoff for the first retry.
     */
    instantReconnect?: boolean;

    /**
     * Base delay for the exponential backoff, in milliseconds.
     * Defaults to 1000.
     */
    backoffBase?: number;

    /**
     * Maximum exponent for the exponential backoff. This bounds the
     * delay to `backoffBase * 2^backoffExponentMax` unless `maxDelayMs`
     * is also provided. Defaults to 3.
     */
    backoffExponentMax?: number;

    /**
     * Absolute maximum delay between reconnect attempts, in milliseconds.
     */
    maxDelayMs?: number;
}

/**
 * Configuration for a MoonrakerClient.
 */
export interface MoonrakerClientConfig {
    /**
     * The full Moonraker base URL (e.g. http://localhost:7334/).
     */
    moonrakerUrl: string;

    /**
     * Timeout for HTTP calls in milliseconds. Defaults to
     * `DEFAULT_HTTP_TIMEOUT_MS` (5000) when omitted.
     */
    httpTimeout?: number;

    /**
     * Disable HTTP retries.
     */
    disableRetries?: boolean;

    /**
     * Maximum size of the websocket message queue.
     * Defaults to 10,000.
     */
    websocketMessageQueueSize?: number;

    /**
     * Websocket connection retry settings.
     */
    websocketRetry?: WebsocketRetryConfig;

    /**
     * Options passed to the underlying `ws` WebSocket constructor. This
     * supports headers, TLS options, and a handshake timeout.
     *
     * A handshake timeout of 10 seconds is applied by default.
     */
    websocketConnectionOptions?: ClientOptions;

    /**
     * Optional websocket heartbeat. When set, the client sends ping frames
     * at the configured interval and terminates the connection if a pong
     * is not received within the timeout.
     */
    websocketHeartbeat?: WebsocketHeartbeatOptions;

    /**
     * Optional callback invoked when an HTTP request or websocket listener
     * fails. This makes failures observable without changing the existing
     * boolean/undefined return values of the client methods.
     *
     * @param error the thrown error or value
     * @param context a short description of the operation that failed
     */
    onError?: (error: unknown, context: string) => void;
}
