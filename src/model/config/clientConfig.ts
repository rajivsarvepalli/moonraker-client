export interface MoonrakerClientConfig {
    /**
     * The full moonraker base url (e.g. http://localhost:7334/).
     */
    moonrakerUrl: string;

    /**
     * Timeout value for http calls in milliseconds. No timeout if omitted.
     */
    httpTimeout?: number;

    /**
     * Disable retries for http calls.
     */
    disableRetries?: boolean;

    /**
     * The maximum number of http retries. Defaults to 3.
     */
    httpRetries?: number;

    /**
     * Base delay (in milliseconds) between http retries. Defaults to 500.
     * The delay doubles with each retry.
     */
    httpRetryDelay?: number;

    /**
     * Whether to retry non-idempotent requests (e.g. POST). Defaults to false
     * so that commands such as gcode scripts are not accidentally duplicated.
     */
    retryUnsafeRequests?: boolean;

    /**
     * An optional Moonraker API key. Sent as the `X-Api-Key` header.
     * See https://moonraker.readthedocs.io/en/latest/configuration/#authorization
     */
    apiKey?: string;

    /**
     * Optional HTTP basic authentication credentials.
     */
    basicAuth?: {
        username: string;
        password: string;
    };

    /**
     * Additional headers to send with every http request.
     */
    headers?: Record<string, string>;

    /**
     * Throw MoonrakerError instances instead of swallowing request failures
     * and returning false/undefined from convenience methods. Defaults to false.
     */
    throwOnError?: boolean;

    /**
     * The maximum queue size of the websocket message queue.
     * Defaults to 10_000.
     */
    websocketMessageQueueSize?: number;
}
