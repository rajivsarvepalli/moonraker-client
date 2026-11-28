import * as moonraker from '../src/index';

describe('public exports', () => {
  it('exposes the core client classes', () => {
    expect(moonraker.MoonrakerClient).toBeDefined();
    expect(moonraker.MoonrakerHttpClient).toBeDefined();
  });

  it('exposes websocket helpers', () => {
    expect(moonraker.Websocket).toBeDefined();
    expect(moonraker.WebsocketBuilder).toBeDefined();
    expect(moonraker.WebsocketEvent).toBeDefined();
    expect(moonraker.ExponentialBackoff).toBeDefined();
    expect(moonraker.ArrayQueue).toBeDefined();
    expect(moonraker.RingQueue).toBeDefined();
  });
});
