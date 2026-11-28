# moonraker-client

[![Build, Lint, and Test](https://github.com/rajivsarvepalli/moonraker-client/actions/workflows/build.yml/badge.svg)](https://github.com/rajivsarvepalli/moonraker-client/actions/workflows/build.yml)

A TypeScript client for [Moonraker](https://moonraker.readthedocs.io/), the web
API server for [Klipper](https://www.klipper3d.org/) 3D printers.

The client provides:

- A typed HTTP client for the Moonraker REST API, with timeouts, safe retries,
  API-key/basic-auth support, and custom headers.
- A reconnecting WebSocket client with message buffering.
- JSON-RPC request/response support over the WebSocket.
- Typed printer-object subscriptions with proper listener cleanup.
- Validated input handling and typed errors.
- Strong TypeScript declarations for printer, server, machine, file, and
  WebSocket models.

## Installation

```bash
npm install moonraker-client
```

The package requires Node.js 18.17+ or 20.9+.

## Quick start

```ts
import { MoonrakerClient } from 'moonraker-client';

const client = new MoonrakerClient({
  moonrakerUrl: 'http://printer.local:7125',
  httpTimeout: 10_000,
});

// Run gcode
await client.sendGcode('G28');

// Set temperatures
await client.setBedTemperature(60);
await client.setExtruderTemperature(210);

// Start, pause, resume, and cancel prints
await client.printFile('benchmark.gcode');
await client.pausePrint();
await client.resumePrint();
await client.cancelPrint();

// Query status
const status = await client.getPrintStatus();
console.log(status?.print_stats?.state, status?.virtual_sdcard?.progress);

client.close();
```

## Configuration

```ts
interface MoonrakerClientConfig {
  /** Full Moonraker base URL, e.g. http://printer.local:7125 */
  moonrakerUrl: string;

  /** HTTP timeout in milliseconds. Omit for no timeout. */
  httpTimeout?: number;

  /** Disable all HTTP retries. Default: false. */
  disableRetries?: boolean;

  /** Maximum HTTP retries. Default: 3. */
  httpRetries?: number;

  /** Base retry delay in milliseconds (doubles each retry). Default: 500. */
  httpRetryDelay?: number;

  /**
   * Retry non-idempotent requests (e.g. POST). Default: false.
   * Leave this off unless you understand that retrying a gcode request can
   * execute it more than once.
   */
  retryUnsafeRequests?: boolean;

  /** Moonraker API key, sent as `X-Api-Key`. */
  apiKey?: string;

  /** HTTP basic-auth credentials. */
  basicAuth?: { username: string; password: string };

  /** Extra headers sent with every HTTP request. */
  headers?: Record<string, string>;

  /**
   * Throw MoonrakerError instead of returning false/undefined when an HTTP
   * convenience method fails. Default: false.
   */
  throwOnError?: boolean;

  /** WebSocket message-queue capacity. Default: 10_000. */
  websocketMessageQueueSize?: number;
}
```

### Retry behaviour

HTTP retries are opt-in for non-idempotent requests. By default only idempotent
methods (`GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`, `PATCH`) are retried on
connection failures, `408`, `429`, and `5xx` responses. `Retry-After` headers
are honoured. This avoids accidentally sending a gcode command more than once.

## HTTP API

All methods are asynchronous. Unless `throwOnError` is enabled, boolean methods
return `false` and query methods return `undefined` when a request fails. Input
validation happens before any request and throws `MoonrakerValidationError`.

### Printer

| Method | Description |
| --- | --- |
| `sendGcode(gcode)` | Runs one or more gcode commands (newline separated). |
| `excludeObject(objectName)` | Excludes an object during a print. |
| `setBedTemperature(celsius)` | Sets the bed target temperature. |
| `setExtruderTemperature(celsius)` | Sets the extruder target temperature. |
| `printFile(filename)` | Starts a print from Moonraker's gcodes root. |
| `pausePrint()` / `resumePrint()` / `cancelPrint()` | Print job control. |
| `getPrintProgress()` | Print progress from `display_status` (0–1). |
| `getTemperatureForSensor(name)` | Current temperature of `temperature_sensor <name>`. |
| `getPrinterInfo()` | Klippy host information. |
| `getPrinterObjectsList()` | Printer objects registered by Klipper. |
| `queryPrinterObjects(objects)` | Typed object query, including event time. |
| `getPrinterObjectStatus(objects)` | Object query without the event-time wrapper. |
| `getPrintStatus()` | Combined `print_stats` + `virtual_sdcard` + `display_status` snapshot. |
| `getEndstopStatus()` | Endstop states. |
| `getGcodeHelp()` | Registered gcode command descriptions. |
| `emergencyStop()` | Immediate halt, bypassing the gcode queue. |
| `restart()` / `firmwareRestart()` | Klippy and firmware restarts. |
| `getOctoprintPrinterData(headers?)` | OctoPrint-compatible `/api/printer` response. |

```ts
const status = await client.queryPrinterObjects({
  extruder: ['temperature', 'target'],
  heater_bed: null, // null requests every attribute
});

console.log(status?.eventtime);
console.log(status?.status.extruder?.temperature);
```

### Server

| Method | Description |
| --- | --- |
| `getServerInfo()` | Moonraker version, components, and Klippy state. |
| `getServerConfig()` | Moonraker server configuration. |
| `getServerTemperatureStore(includeMonitors?)` | Temperature history. |
| `getGcodeStore(count?)` | Cached gcode console output. |
| `restartServer()` | Restart Moonraker and downstream services. |

### Machine

| Method | Description |
| --- | --- |
| `getMachineSystemInfo()` | Host CPU, distribution, services, and network info. |
| `shutdownMachine()` / `rebootMachine()` | Host power control. |

### File manager

| Method | Description |
| --- | --- |
| `getFileRoots()` | Registered roots (`gcodes`, `config`, `logs`, …). |
| `listFiles(root?)` | Files under a root. Defaults to `gcodes`. |
| `getFileMetadata(filename)` | Slicer metadata for a gcode file. |
| `deleteFile(filename, root?)` | Deletes a file, encoding each path segment. |

## WebSocket

The WebSocket connection is created automatically and reconnects with
exponential backoff. Messages sent while disconnected are buffered.

### Wait for the connection

```ts
await client.waitForConnection(5_000); // optional timeout in ms

if (client.isConnected) {
  console.log('Connected');
}
```

### JSON-RPC call/response

```ts
import { MoonrakerPrinterInfo } from 'moonraker-client';

const info = await client.call<MoonrakerPrinterInfo>('printer.info', undefined, {
  timeoutMs: 5_000,
});

const objects = await client.call('printer.objects.list');
```

Failed JSON-RPC responses reject with `MoonrakerJsonRpcError` (which exposes
`jsonRpcCode` and `data`); timeouts reject with `MoonrakerTimeoutError`; and
closures reject pending calls with `MoonrakerConnectionError`.

### Printer-object subscriptions

```ts
const subscription = client.subscribeToPrinterObjectStatusWithListener(
  {
    print_stats: ['state', 'filename'],
    virtual_sdcard: ['progress'],
  },
  ({ eventTime, objectNotification }) => {
    console.log(eventTime, objectNotification);
  },
);

// Later:
subscription.unsubscribe();
client.close();
```

Subscriptions are merged, so different listeners can request different objects
without replacing each other. Unsubscribing removes the listener and recomputes
the server subscription. Subscriptions are automatically re-established after a
reconnect.

The lower-level `subscribeToPrinterObjectStatus(objects)` and
`addWebsocketMessageListener(listener)` methods remain available for advanced
use cases.

### Raw websocket events

```ts
import { WebsocketEvent } from 'moonraker-client';

client.addWebsocketMessageListener((_socket, event) => {
  console.log(event.data.toString());
});

client.addWebsocketListener(WebsocketEvent.close, () => {
  console.log('Socket closed');
});
```

### Shutdown

```ts
client.close();
```

`close()` rejects pending JSON-RPC calls, removes listeners, clears
subscriptions, and stops automatic reconnection.

## Validation and errors

```ts
import {
  MoonrakerError,
  MoonrakerJsonRpcError,
  MoonrakerTimeoutError,
  MoonrakerConnectionError,
  MoonrakerValidationError,
} from 'moonraker-client';
```

- **`MoonrakerValidationError`** — thrown for empty/invalid gcode, unsafe object
  names (which protects against gcode injection), path traversal, and invalid
  temperatures.
- **`MoonrakerError`** — thrown when `throwOnError: true`; exposes
  `statusCode`, `code`, `response`, and the original error as `cause`.
- **`MoonrakerJsonRpcError`** — JSON-RPC errors over the WebSocket.
- **`MoonrakerTimeoutError`** / **`MoonrakerConnectionError`** — WebSocket call
  timeouts and closures.

To enable exception-based HTTP error handling:

```ts
const client = new MoonrakerClient({
  moonrakerUrl: 'http://printer.local:7125',
  throwOnError: true,
});

try {
  await client.printFile('missing.gcode');
} catch (error) {
  if (error instanceof MoonrakerError) {
    console.error(error.statusCode, error.message);
  }
}
```

## Development

```bash
npm ci
npm run lint          # ESLint, zero warnings
npm run build         # compile to dist/
npm test              # Jest unit tests
npm run test:coverage # Jest with 100% coverage gates
```

The test suite covers every source module and enforces 100% statement, branch,
function, and line coverage.

## License

Apache-2.0. See [LICENSE](./LICENSE).
