import {
  ArrayQueue,
  ExponentialBackoff,
  MoonrakerClient,
  MoonrakerHttpClient,
  Websocket,
  WebsocketBuilder,
  WebsocketEvent,
  MoonrakerError,
  MoonrakerValidationError,
} from './index';

describe('public exports', () => {
  it('exposes the client and supporting classes', () => {
    expect(MoonrakerClient).toBeDefined();
    expect(MoonrakerHttpClient).toBeDefined();
    expect(Websocket).toBeDefined();
    expect(WebsocketBuilder).toBeDefined();
    expect(WebsocketEvent.open).toBe('open');
    expect(ArrayQueue).toBeDefined();
    expect(ExponentialBackoff).toBeDefined();
    expect(MoonrakerError).toBeDefined();
    expect(MoonrakerValidationError).toBeDefined();
  });
});
