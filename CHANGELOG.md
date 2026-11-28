# Changelog

## 1.1.0

### Fixed

- Published package now exposes all client, model, websocket, queue, and backoff
  modules with correct TypeScript declaration metadata.
- Printer object subscriptions are replayed after every websocket reconnect.
- Single-object `notify_status_update` notifications are delivered; previously
  only notifications with more than one object were considered.
- Malformed websocket messages and listener exceptions are isolated and reported
  through `onError` instead of breaking notification delivery.
- `httpTimeout` is now applied to HTTP requests (defaults to 5000 ms).
- `moonrakerUrl` is no longer mutated on the caller's configuration object.
- Websocket URLs are built with the URL API, preserving base paths and handling
  `http(s)` → `ws(s)` conversion.
- The first exponential-backoff delay now matches the documented value instead
  of being doubled.
- `instantReconnect` now only skips the first delay, and `maxRetries` is
  enforced.
- Buffered messages are flushed after the websocket opens.
- Websocket handshake timeout and reconnect timers are cleaned up on close.

### Added

- `MoonrakerClient.close()` and `MoonrakerClient.dispose()` for lifecycle
  management.
- Unsubscribe callbacks for websocket listeners and printer subscriptions.
- `websocketRetry`, `websocketConnectionOptions`, `websocketHeartbeat`, and
  `onError` configuration options.
- Optional websocket keepalive with ping/pong heartbeat support.
- Undocumented `WebsocketHeartbeatOptions` and `WebsocketRetryConfig` types are
  exported.
- Tests and a coverage gate covering queues, backoff, websocket reconnection,
  heartbeat behavior, subscription replay, HTTP methods, and error handling.

### Changed

- `httpTimeout` is now optional and defaults to `DEFAULT_HTTP_TIMEOUT_MS`.
- Read-only object queries use GET so axios-retry can retry idempotent requests.
- Node.js 22 is required.
- Package validation now uses publint and are-the-types-wrong in CI.
- Release workflow correctly selects the npm dist-tag for pre-releases.
