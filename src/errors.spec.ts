import {
  MoonrakerConnectionError,
  MoonrakerError,
  MoonrakerJsonRpcError,
  MoonrakerTimeoutError,
  MoonrakerValidationError,
} from './errors';

function axiosError(
  data: unknown,
  status = 500,
  statusText: string | undefined = 'Internal Server Error',
  code?: string,
) {
  return Object.assign(new Error('Axios failed'), {
    isAxiosError: true,
    code,
    response: {
      status,
      statusText,
      data,
    },
  });
}

describe('MoonrakerError', () => {
  it('retains existing MoonrakerError instances', () => {
    const original = new MoonrakerError('original');

    expect(MoonrakerError.from(original)).toBe(original);
  });

  it('wraps axios errors with status, code, response, and server message', () => {
    const cause = axiosError({ error: { code: 500, message: 'heater failed' } }, 503, 'Service Unavailable', 'EAI_AGAIN');
    const error = MoonrakerError.from(cause);

    expect(error).toBeInstanceOf(MoonrakerError);
    expect(error.statusCode).toBe(503);
    expect(error.code).toBe('EAI_AGAIN');
    expect(error.response).toBe(cause.response);
    expect(error.message).toContain('HTTP 503 Service Unavailable');
    expect(error.message).toContain('heater failed');
    expect(error.cause).toBe(cause);
  });

  it('handles string response bodies', () => {
    expect(MoonrakerError.from(axiosError('plain failure')).message).toContain('plain failure');
  });

  it('handles string error fields', () => {
    expect(MoonrakerError.from(axiosError({ error: 'string failure' })).message).toContain(
      'string failure',
    );
  });

  it('handles message and detail fields', () => {
    expect(MoonrakerError.from(axiosError({ message: 'a message' })).message).toContain('a message');
    expect(MoonrakerError.from(axiosError({ detail: 'some detail' })).message).toContain('some detail');
  });

  it('falls back to the axios message when the response has no message', () => {
    expect(MoonrakerError.from(axiosError({})).message).toContain('Axios failed');
  });

  it('handles an empty status text and an empty string body', () => {
    const cause = axiosError('', 500, '');
    const error = MoonrakerError.from(cause);

    expect(error.message).toContain('HTTP 500');
    expect(error.message).not.toContain('HTTP 500 ');
    expect(error.message).toContain('Axios failed');
  });

  it('handles a status without a status text', () => {
    const cause = Object.assign(new Error('no status text'), {
      isAxiosError: true,
      response: { status: 400, data: { message: 'bad request' } },
    });

    expect(MoonrakerError.from(cause).message).toBe(
      'Moonraker request failed (HTTP 400): bad request',
    );
  });

  it('handles empty error strings and non-object payloads', () => {
    expect(MoonrakerError.from(axiosError({ error: '' })).message).toContain('Axios failed');
    expect(MoonrakerError.from(axiosError(42)).message).toContain('Axios failed');
  });

  it('handles a missing response', () => {
    const cause = Object.assign(new Error('network down'), { isAxiosError: true });
    const error = MoonrakerError.from(cause);

    expect(error.statusCode).toBeUndefined();
    expect(error.message).toContain('network down');
  });

  it('wraps ordinary Error and non-Error values', () => {
    const cause = new Error('ordinary');
    const wrapped = MoonrakerError.from(cause);
    expect(wrapped.message).toBe('ordinary');
    expect(wrapped.cause).toBe(cause);

    const stringValue = MoonrakerError.from('something odd');
    expect(stringValue.message).toBe('something odd');
  });

  it('sets validation and connection error names', () => {
    expect(new MoonrakerValidationError('bad').name).toBe('MoonrakerValidationError');
    expect(new MoonrakerConnectionError('closed').name).toBe('MoonrakerConnectionError');
    expect(new MoonrakerTimeoutError('late').name).toBe('MoonrakerTimeoutError');
  });

  it('exposes JSON-RPC code and data', () => {
    const error = new MoonrakerJsonRpcError(-32601, 'method not found', { method: 'x' });

    expect(error).toBeInstanceOf(MoonrakerError);
    expect(error.name).toBe('MoonrakerJsonRpcError');
    expect(error.jsonRpcCode).toBe(-32601);
    expect(error.data).toEqual({ method: 'x' });
  });
});
