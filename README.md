# moonraker-client

A TypeScript client for [Moonraker](https://moonraker.readthedocs.io/), the web API for
[Klipper](https://www.klipper3d.org/), with an automatically reconnecting websocket
and printer-object subscriptions.

## Installation

```bash
npm install moonraker-client
```

Requires Node.js 22 or newer.

## Quick start

```ts
import { MoonrakerClient } from 'moonraker-client';

const client = new MoonrakerClient({
  moonrakerUrl: 'http://192.168.1.50:7125',
  httpTimeout: 5000,
});

// HTTP helpers
const progress = await client.getPrintProgress();
const chamberTemperature = await client.getTemperatureForSensor('chamber');
await client.sendGcode('G28');
```

## Websocket subscriptions

Subscriptions are tracked and automatically replayed after a websocket reconnect.
This is important because Moonraker stores object subscriptions per websocket
connection; without replay they stop producing updates after a dropped connection.

```ts
const unsubscribe = client.subscribeToPrinterObjectStatusWithListener(
  {
    display_status: ['progress'],
    toolhead: ['position'],
    heater_bed: ['temperature'],
  },
  ({ eventTime, objectNotification }) => {
    console.log(eventTime, objectNotification);
  },
);

// Later:
unsubscribe();
```

Use `subscribeToPrinterObjectStatus()` if you only need the subscription and plan
to attach raw websocket listeners yourself.

Listeners are isolated: if one listener throws, other listeners still receive the
notification.

## Configuration

```ts
import { MoonrakerClient } from 'moonraker-client';

const client = new MoonrakerClient({
  moonrakerUrl: 'https://printer.example.test/moonraker',

  // Defaults to 5000 ms.
  httpTimeout: 10_000,

  // Disable HTTP retries entirely.
  disableRetries: false,

  // Websocket reconnect settings.
  websocketRetry: {
    maxRetries: 10, // omit for unlimited retries
    instantReconnect: true, // first retry skips the backoff delay
    backoffBase: 1000,
    backoffExponentMax: 5,
    maxDelayMs: 30_000,
  },

  // Passed to the ws WebSocket constructor: headers, TLS, proxy, etc.
  websocketConnectionOptions: {
    handshakeTimeout: 10_000,
    headers: {
      Authorization: `Bearer ${process.env.PRINTER_TOKEN}`,
    },
  },

  // Optional heartbeat. Ping frames are sent at the configured interval;
  // the connection is terminated if no pong arrives within timeoutMs.
  websocketHeartbeat: {
    intervalMs: 30_000,
    timeoutMs: 10_000,
  },

  // Allows HTTP and websocket errors to be observed without changing the
  // boolean/undefined return values of the client methods.
  onError: (error, context) => {
    console.error(`Moonraker operation failed: ${context}`, error);
  },
});
```

The lower-level builder is also exported:

```ts
import {
  WebsocketBuilder,
  WebsocketEvent,
  ExponentialBackoff,
  ArrayQueue,
} from 'moonraker-client';

const websocket = new WebsocketBuilder('ws://192.168.1.50:7125/websocket')
  .withBuffer(new ArrayQueue<string>())
  .withBackoff(new ExponentialBackoff(1000, 5, 30_000))
  .withMaxRetries(10)
  .withHeartbeat({ intervalMs: 30_000, timeoutMs: 10_000 })
  .onOpen(() => console.log('connected'))
  .onReconnect((_socket, detail) => console.log('reconnected', detail))
  .build();

websocket.addEventListener(WebsocketEvent.message, (_socket, event) => {
  console.log(event.data.toString());
});
```

## HTTP API

| Method | Moonraker endpoint |
| --- | --- |
| `sendGcode(gcode)` | `POST /printer/gcode/script` |
| `excludeObject(objectName)` | `POST /printer/gcode/script` |
| `getPrintProgress()` | `GET /printer/objects/query` |
| `getTemperatureForSensor(name)` | `GET /printer/objects/query` |
| `setBedTemperature(°C)` | `POST /printer/gcode/script` |
| `setExtruderTemperature(°C)` | `POST /printer/gcode/script` |
| `printFile(filename)` | `POST /printer/print/start` |
| `pausePrint()` / `resumePrint()` / `cancelPrint()` | `POST /printer/print/*` |
| `getOctoprintPrinterData(headers?)` | `GET /api/printer` |

Methods return `false` or `undefined` when a request fails. Configure `onError`
to observe the underlying error.

## Lifecycle

The client owns a persistent websocket. Close it when you are done to stop
reconnect timers and remove internal listeners:

```ts
client.close(); // or client.dispose()
```

## Development

```bash
npm ci
npm run lint
npm run build
npm test
npm run test:coverage
```

## License

Apache-2.0
