import {
  IncomingMessage,
  ServerResponse,
  createServer,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';

export interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
  readonly body: string;
}

type RequestHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
) => void;

export interface TestServer {
  readonly url: string;
  readonly wsUrl: string;
  readonly requests: CapturedRequest[];
  readonly connections: WebSocket[];
  readonly messages: string[];
  readonly connectionHeaders: IncomingMessage['headers'][];
  close(): Promise<void>;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2000,
  message = 'condition was not met in time',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await delay(10);
  }

  throw new Error(message);
}

export interface TestServerOptions {
  autoPong?: boolean;
}

export async function createTestServer(
  handler?: RequestHandler,
  options?: TestServerOptions,
): Promise<TestServer> {
  const requests: CapturedRequest[] = [];
  const connections: WebSocket[] = [];
  const messages: string[] = [];
  const connectionHeaders: IncomingMessage['headers'][] = [];

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      requests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body,
      });

      if (handler === undefined) {
        const defaultBody = JSON.stringify({
          jsonrpc: '2.0',
          result: { ok: true },
          id: 1,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(defaultBody);
        return;
      }

      handler(req, res, body);
    });
  });

  const wss = new WebSocketServer({
    server,
    autoPong: options?.autoPong ?? true,
  });
  wss.on('connection', (socket, request) => {
    connections.push(socket);
    connectionHeaders.push(request.headers);
    socket.on('message', (data) => messages.push(data.toString()));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const port = address.port;

  return {
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/websocket`,
    requests,
    connections,
    messages,
    connectionHeaders,
    async close(): Promise<void> {
      for (const connection of connections) {
        connection.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
