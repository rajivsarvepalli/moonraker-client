import * as http from 'http';
import { AddressInfo } from 'net';
import { MoonrakerHttpClient } from './httpClient';

describe('MoonrakerHttpClient', () => {
  let server: http.Server;
  let baseUrl: string;
  let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  let requests: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: string }> = [];

  beforeAll((done) => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        requests.push({
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body,
        });
        handler(req, res);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      done();
    });
  });

  afterAll((done) => {
    server.close(done);
  });

  beforeEach(() => {
    requests = [];
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result: 'ok' }));
    };
  });

  it('returns the response body', async () => {
    const client = new MoonrakerHttpClient({ moonrakerUrl: baseUrl });
    const response = await client.httpRequest<unknown>({ method: 'get', url: '/status' });

    expect(response.status).toBe(200);
    expect(response.data).toEqual({ result: 'ok' });
  });

  it('sends API keys, custom headers, and basic auth', async () => {
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      apiKey: 'secret-key',
      basicAuth: { username: 'user', password: 'pass' },
      headers: { 'X-Custom': 'custom-value' },
    });

    await client.httpRequest({ method: 'get', url: '/auth' });

    expect(requests[0].headers['x-api-key']).toBe('secret-key');
    expect(requests[0].headers['x-custom']).toBe('custom-value');
    expect(requests[0].headers.authorization).toBe(
      `Basic ${Buffer.from('user:pass').toString('base64')}`,
    );
  });

  it('lets explicit axios options override derived options', async () => {
    handler = (_req, res) => {
      setTimeout(() => {
        res.writeHead(200);
        res.end('slow');
      }, 200);
    };
    const client = new MoonrakerHttpClient(
      { moonrakerUrl: baseUrl, httpTimeout: 5000, apiKey: 'from-config', headers: { 'X-Custom': 'a' } },
      { timeout: 50, headers: { 'X-Custom': 'b' } },
    );

    await expect(client.httpRequest({ method: 'get', url: '/slow' })).rejects.toBeTruthy();
    expect(requests[0].headers['x-api-key']).toBe('from-config');
    expect(requests[0].headers['x-custom']).toBe('b');
  });

  it('retries idempotent requests on 5xx responses', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(attempts < 3 ? 500 : 200);
      res.end(attempts < 3 ? 'fail' : 'ok');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 3,
      httpRetryDelay: 1,
    });

    const response = await client.httpRequest({ method: 'get', url: '/flaky' });

    expect(response.status).toBe(200);
    expect(attempts).toBe(3);
  });

  it('retries 408 responses', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(attempts === 1 ? 408 : 200);
      res.end(attempts === 1 ? 'timeout' : 'ok');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 1,
      httpRetryDelay: 1,
    });

    const response = await client.httpRequest({ method: 'get', url: '/slow' });

    expect(response.status).toBe(200);
    expect(attempts).toBe(2);
  });

  it('honours Retry-After headers', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      if (attempts === 1) {
        res.writeHead(429, { 'Retry-After': '0.01' });
        res.end('rate limited');
      } else {
        res.writeHead(200);
        res.end('ok');
      }
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 1,
      httpRetryDelay: 1000,
    });

    const response = await client.httpRequest({ method: 'get', url: '/rate' });

    expect(response.status).toBe(200);
    expect(attempts).toBe(2);
  });

  it('retries 5xx responses for idempotent PUT and DELETE', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(attempts === 1 ? 503 : 200);
      res.end('ok');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 1,
      httpRetryDelay: 1,
    });

    await client.httpRequest({ method: 'delete', url: '/thing' });

    expect(attempts).toBe(2);
  });

  it('does not retry POST by default', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(500);
      res.end('fail');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 3,
      httpRetryDelay: 1,
    });

    await expect(client.httpRequest({ method: 'post', url: '/gcode' })).rejects.toBeTruthy();

    expect(attempts).toBe(1);
  });

  it('retries POST when retryUnsafeRequests is enabled', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(attempts < 3 ? 500 : 200);
      res.end('ok');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 2,
      httpRetryDelay: 1,
      retryUnsafeRequests: true,
    });

    const response = await client.httpRequest({ method: 'post', url: '/gcode' });

    expect(response.status).toBe(200);
    expect(attempts).toBe(3);
  });

  it('retries other 5xx responses', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(attempts === 1 ? 505 : 200);
      res.end('ok');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 1,
      httpRetryDelay: 1,
    });

    await client.httpRequest({ method: 'get', url: '/version' });

    expect(attempts).toBe(2);
  });

  it('does not retry 4xx responses', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(404);
      res.end('not found');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 3,
      httpRetryDelay: 1,
    });

    await expect(client.httpRequest({ method: 'get', url: '/missing' })).rejects.toBeTruthy();

    expect(attempts).toBe(1);
  });

  it('disables retries when requested', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(500);
      res.end('fail');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 3,
      httpRetryDelay: 1,
      disableRetries: true,
    });

    await expect(client.httpRequest({ method: 'get', url: '/fail' })).rejects.toBeTruthy();

    expect(attempts).toBe(1);
  });

  it('evaluates retry conditions for unusual errors', () => {
    const client = new MoonrakerHttpClient({ moonrakerUrl: baseUrl });
    const shouldRetry = (client as unknown as {
      shouldRetry: (error: {
        config?: { method?: string };
        response?: { status?: number };
      }) => boolean;
    }).shouldRetry.bind(client);

    expect(shouldRetry({})).toBe(true);
    expect(shouldRetry({ config: { method: 'post' } })).toBe(false);
    expect(shouldRetry({ config: { method: 'get' }, response: { status: 505 } })).toBe(true);
    expect(shouldRetry({ config: { method: 'get' }, response: { status: 400 } })).toBe(false);
    expect(shouldRetry({ config: { method: 'get' }, response: {} })).toBe(true);
  });

  it('does not retry when httpRetries is zero', async () => {
    let attempts = 0;
    handler = (_req, res) => {
      attempts++;
      res.writeHead(500);
      res.end('fail');
    };
    const client = new MoonrakerHttpClient({
      moonrakerUrl: baseUrl,
      httpRetries: 0,
      httpRetryDelay: 1,
    });

    await expect(client.httpRequest({ method: 'get', url: '/fail' })).rejects.toBeTruthy();

    expect(attempts).toBe(1);
  });
});
