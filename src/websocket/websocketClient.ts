import WebSocket, { CloseEvent, MessageEvent } from 'ws';
import { Backoff } from './backoff/backoff';
import { WebsocketBuffer } from './websocketBuffer';
import {
  ReconnectEventDetail,
  RetryEventDetail,
  WebsocketEvent,
  WebsocketEventListener,
  WebsocketEventListenerOptions,
  WebsocketEventListeners,
  WebsocketEventListenerWithOptions,
  WebsocketEventMap,
} from './websocketEvent';
import { WebsocketOptions } from './websocketOptions';

/**
 * A websocket wrapper that can be configured to reconnect automatically and buffer messages when the websocket is not connected.
 */
export class Websocket {
  private readonly _url: string; // the url to connect to
  private readonly _protocols?: string | string[]; // the protocols to use

  private _closedByUser = false; // whether the websocket was closed by the user
  private _lastConnection?: Date; // timestamp of the last connection
  private _retryCount = 0; // retry attempts since the last successful connection
  private _underlyingWebsocket: WebSocket; // the underlying websocket, e.g. native browser websocket
  private retryTimeout?: ReturnType<typeof globalThis.setTimeout>; // timeout for the next retry, if any
  private heartbeatInterval?: ReturnType<typeof globalThis.setInterval>;
  private heartbeatTimeout?: ReturnType<typeof globalThis.setTimeout>;

  private _options: WebsocketOptions &
    Required<Pick<WebsocketOptions, 'listeners' | 'retry'>>; // options/config for the websocket

  /**
   * Creates a new websocket.
   *
   * @param url to connect to.
   * @param protocols optional protocols to use.
   * @param options optional options to use.
   */
  constructor(
    url: string,
    protocols?: string | string[],
    options?: WebsocketOptions,
  ) {
    this._url = url;
    this._protocols = protocols;

    if (options?.heartbeat !== undefined) {
      if (
        !Number.isInteger(options.heartbeat.intervalMs) ||
        options.heartbeat.intervalMs <= 0
      ) {
        throw new Error('Heartbeat interval must be a positive integer');
      }
      if (
        options.heartbeat.timeoutMs !== undefined &&
        (!Number.isInteger(options.heartbeat.timeoutMs) ||
          options.heartbeat.timeoutMs <= 0)
      ) {
        throw new Error('Heartbeat timeout must be a positive integer');
      }
    }

    // make a copy of the options to prevent the user from changing them
    this._options = {
      buffer: options?.buffer,
      connectionOptions:
        options?.connectionOptions === undefined
          ? undefined
          : { ...options.connectionOptions },
      heartbeat:
        options?.heartbeat === undefined
          ? undefined
          : { ...options.heartbeat },
      retry: {
        maxRetries: options?.retry?.maxRetries,
        instantReconnect: options?.retry?.instantReconnect,
        backoff: options?.retry?.backoff,
      },
      listeners: {
        open: [...(options?.listeners?.open ?? [])],
        close: [...(options?.listeners?.close ?? [])],
        error: [...(options?.listeners?.error ?? [])],
        message: [...(options?.listeners?.message ?? [])],
        retry: [...(options?.listeners?.retry ?? [])],
        reconnect: [...(options?.listeners?.reconnect ?? [])],
      },
    };

    this._underlyingWebsocket = this.tryConnect();
  }

  /**
   * Getter for the url.
   *
   * @return the url.
   */
  get url(): string {
    return this._url;
  }

  /**
   * Getter for the protocols.
   *
   * @return the protocols, or undefined if none were provided.
   */
  get protocols(): string | string[] | undefined {
    return this._protocols;
  }

  /**
   * Getter for the buffer.
   *
   * @return the buffer, or undefined if none was provided.
   */
  get buffer(): WebsocketBuffer | undefined {
    return this._options.buffer;
  }

  /**
   * Getter for the maxRetries.
   *
   * @return the maxRetries, or undefined if none was provided (no limit).
   */
  get maxRetries(): number | undefined {
    return this._options.retry.maxRetries;
  }

  /**
   * Getter for the instantReconnect.
   *
   * @return the instantReconnect, or undefined if none was provided.
   */
  get instantReconnect(): boolean | undefined {
    return this._options.retry.instantReconnect;
  }

  /**
   * Getter for the backoff.
   *
   * @return the backoff, or undefined if none was provided.
   */
  get backoff(): Backoff | undefined {
    return this._options.retry.backoff;
  }

  /**
   * Getter for the heartbeat settings.
   *
   * @return the heartbeat settings, or undefined if heartbeats are disabled.
   */
  get heartbeat() {
    return this._options.heartbeat;
  }

  /**
   * Whether the websocket was closed by the user. A websocket is closed by the user if close() was called.
   *
   * @return true if the websocket was closed by the user, false otherwise.
   */
  get closedByUser(): boolean {
    return this._closedByUser;
  }

  /**
   * Getter for the last 'open' event, e.g. the last time the websocket was connected.
   *
   * @return the last 'open' event, or undefined if the websocket was never connected.
   */
  get lastConnection(): Date | undefined {
    return this._lastConnection;
  }

  /**
   * Getter for the underlying websocket. This can be used to access the browser's native websocket directly.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket
   * @return the underlying websocket.
   */
  get underlyingWebsocket(): WebSocket {
    return this._underlyingWebsocket;
  }

  /**
   * Getter for the readyState of the underlying websocket.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/readyState
   * @return the readyState of the underlying websocket.
   */
  get readyState(): number {
    return this._underlyingWebsocket.readyState;
  }

  /**
   * Getter for the bufferedAmount of the underlying websocket.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/bufferedAmount
   * @return the bufferedAmount of the underlying websocket.
   */
  get bufferedAmount(): number {
    return this._underlyingWebsocket.bufferedAmount;
  }

  /**
   * Getter for the extensions of the underlying websocket.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/extensions
   * @return the extensions of the underlying websocket.
   */
  get extensions(): string {
    return this._underlyingWebsocket.extensions;
  }

  /**
   * Getter for the binaryType of the underlying websocket.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/binaryType
   * @return the binaryType of the underlying websocket.
   */
  get binaryType(): 'nodebuffer' | 'arraybuffer' | 'fragments' {
    return this._underlyingWebsocket.binaryType;
  }

  /**
   * Setter for the binaryType of the underlying websocket.
   *
   * @param value to set, 'blob' or 'arraybuffer'.
   */
  set binaryType(value: 'nodebuffer' | 'arraybuffer' | 'fragments') {
    this._underlyingWebsocket.binaryType = value;
  }

  /**
   * Sends data over the websocket.
   *
   * If the websocket is not connected and a buffer was provided on creation, the data will be added to the buffer.
   * If no buffer was provided or the websocket was closed by the user, the data will be dropped.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/send
   * @param data to send.
   */
  public send(data: string | ArrayBufferLike | ArrayBufferView): void {
    if (this.closedByUser) {
      return;
    } // no-op if closed by user

    if (
      this._underlyingWebsocket.readyState === this._underlyingWebsocket.OPEN
    ) {
      this._underlyingWebsocket.send(data); // websocket is connected, send data
    } else if (this.buffer !== undefined) {
      this.buffer.add(data); // websocket is not connected, add data to buffer
    }
  }

  /**
   * Close the websocket. No connection-retry will be attempted after this.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/close
   * @param code optional close code.
   * @param reason optional close reason.
   */
  public close(code?: number, reason?: string): void {
    this.cancelScheduledConnectionRetry(); // cancel any scheduled retries
    this.stopHeartbeat();
    this._closedByUser = true; // mark websocket as closed by user
    this._underlyingWebsocket.close(code, reason); // close underlying websocket with provided code and reason
  }

  /**
   * Adds an event listener for the given event-type.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener
   * @param type of the event to add the listener for.
   * @param listener to add.
   * @param options to use when adding the listener.
   */
  public addEventListener<K extends WebsocketEvent>(
    type: K,
    listener: WebsocketEventListener<K>,
    options?: WebsocketEventListenerOptions,
  ): void {
    this._options.listeners[type].push({ listener, options }); // add listener to list of listeners
  }

  /**
   * Removes one or more event listener for the given event-type that match the given listener and options.
   *
   * @param type of the event to remove the listener for.
   * @param listener to remove.
   * @param options that were used when the listener was added.
   */
  public removeEventListener<K extends WebsocketEvent>(
    type: K,
    listener: WebsocketEventListener<K>,
    options?: WebsocketEventListenerOptions,
  ): void {
    const isListenerNotToBeRemoved = (
      l: WebsocketEventListenerWithOptions<K>,
    ) => l.listener !== listener || l.options !== options;

    (this._options.listeners[type] as WebsocketEventListenerWithOptions<K>[]) =
      this._options.listeners[type].filter(isListenerNotToBeRemoved); // only keep listeners that are not to be removed
  }

  /**
   * Creates a new websocket and connects it to the given URL with the given
   * protocols and options, then attaches the internal event listeners.
   *
   * @return the created websocket which is also stored in the '_underlyingWebsocket' property.
   */
  private tryConnect(): WebSocket {
    this._underlyingWebsocket = new WebSocket(
      this.url,
      this.protocols,
      this._options.connectionOptions,
    );
    this._underlyingWebsocket.addEventListener(
      WebsocketEvent.open,
      this.handleOpenEvent,
    );
    this._underlyingWebsocket.addEventListener(
      WebsocketEvent.close,
      this.handleCloseEvent,
    );
    this._underlyingWebsocket.addEventListener(
      WebsocketEvent.error,
      this.handleErrorEvent,
    );
    this._underlyingWebsocket.addEventListener(
      WebsocketEvent.message,
      this.handleMessageEvent,
    );
    this._underlyingWebsocket.on('pong', this.handlePongEvent);

    return this._underlyingWebsocket;
  }

  /**
   * Removes all internal event listeners from the underlying websocket,
   * stops heartbeats, and closes it.
   */
  private clearWebsocket() {
    this._underlyingWebsocket.removeEventListener(
      WebsocketEvent.open,
      this.handleOpenEvent,
    );
    this._underlyingWebsocket.removeEventListener(
      WebsocketEvent.close,
      this.handleCloseEvent,
    );
    this._underlyingWebsocket.removeEventListener(
      WebsocketEvent.error,
      this.handleErrorEvent,
    );
    this._underlyingWebsocket.removeEventListener(
      WebsocketEvent.message,
      this.handleMessageEvent,
    );
    this._underlyingWebsocket.off('pong', this.handlePongEvent);
    this.stopHeartbeat();
    this._underlyingWebsocket.close();
  }

  /**
   * Handles the 'open' event of the underlying websocket.
   * @param event to handle.
   */
  private handleOpenEvent = (event: WebSocket.Event) =>
    this.handleEvent(WebsocketEvent.open, event);

  /**
   * Handles the 'error' event of the underlying websocket.
   * @param event to handle.
   */
  private handleErrorEvent = (event: WebSocket.Event) =>
    this.handleEvent(WebsocketEvent.error, event);

  /**
   * Handles the 'close' event of the underlying websocket.
   * @param event to handle.
   */
  private handleCloseEvent = (event: CloseEvent) =>
    this.handleEvent(WebsocketEvent.close, event);

  /**
   * Handles the 'message' event of the underlying websocket.
   * @param event to handle.
   */
  private handleMessageEvent = (event: MessageEvent) =>
    this.handleEvent(WebsocketEvent.message, event);

  /**
   * Handles a pong frame, cancelling the pending heartbeat timeout.
   */
  private handlePongEvent = () => {
    this.clearHeartbeatTimeout();
  };

  /**
   * Dispatch an event to all listeners of the given event-type.
   *
   * Listener exceptions are isolated so that one bad listener cannot break
   * the websocket state machine or prevent other listeners from running.
   *
   * @param type of the event to dispatch.
   * @param event to dispatch.
   */
  private dispatchEvent<K extends WebsocketEvent>(
    type: K,
    event: WebsocketEventMap[K],
  ) {
    const eventListeners: WebsocketEventListeners[K] =
      this._options.listeners[type];
    const newEventListeners: WebsocketEventListeners[K] = [];

    eventListeners.forEach(({ listener, options }) => {
      try {
        listener(this, event); // invoke listener with event
      } catch {
        // A listener must not break the websocket; other listeners still run.
      }

      if (
        options === undefined ||
        options.once === undefined ||
        !options.once
      ) {
        newEventListeners.push({ listener, options }); // only keep listener if it isn't a once-listener
      }
    });

    this._options.listeners[type] = newEventListeners; // replace old listeners with new listeners that don't include once-listeners
  }

  /**
   * Handles the given event by dispatching it to all listeners of the given event-type.
   *
   * @param type of the event to handle.
   * @param event to handle.
   */
  private handleEvent<K extends WebsocketEvent>(
    type: K,
    event: WebsocketEventMap[K],
  ) {
    switch (type) {
      case WebsocketEvent.close:
        this.stopHeartbeat();
        this.dispatchEvent(type, event);
        this.scheduleConnectionRetryIfNeeded(); // schedule a new connection retry if the websocket was closed by the server
        break;

      case WebsocketEvent.open:
        this.cancelScheduledConnectionRetry();
        if (this._lastConnection !== undefined && this.backoff !== undefined) {
          // websocket was reconnected, dispatch reconnect event and reset retry state
          const detail: ReconnectEventDetail = {
            retries: this._retryCount,
            lastConnection: new Date(this._lastConnection),
          };
          this.dispatchEvent(WebsocketEvent.reconnect, detail);
        }

        this._lastConnection = new Date();
        this._retryCount = 0;
        this.backoff?.reset();
        this.startHeartbeat();
        this.dispatchEvent(type, event); // dispatch open event and send buffered data
        this.sendBufferedData();
        break;

      case WebsocketEvent.retry:
        this.dispatchEvent(type, event); // dispatch retry event and try to connect
        this.clearWebsocket(); // clear the old websocket
        this.tryConnect();
        break;

      default:
        this.dispatchEvent(type, event); // dispatch event to all listeners of the given event-type
        break;
    }
  }

  /**
   * Sends buffered data if there is a buffer defined.
   */
  private sendBufferedData() {
    if (this.buffer === undefined) {
      return; // no buffer defined, nothing to send
    }

    for (
      let ele = this.buffer.read();
      ele !== undefined;
      ele = this.buffer.read()
    ) {
      this.send(ele); // send buffered data
    }
  }

  /**
   * Schedules a connection-retry if there is a backoff defined and the websocket was not closed by the user.
   */
  private scheduleConnectionRetryIfNeeded() {
    if (this.closedByUser) {
      return; // user closed the websocket, no retry
    }
    if (this.backoff === undefined) {
      return; // no backoff defined, no retry
    }

    const retries = this._retryCount + 1;
    if (
      this._options.retry.maxRetries !== undefined &&
      retries > this._options.retry.maxRetries
    ) {
      return; // maximum number of retries reached
    }

    this._retryCount = retries;
    const isFirstRetry = retries === 1;
    const isInstantReconnect =
      this._options.retry.instantReconnect === true && isFirstRetry;

    const retryEventDetail: RetryEventDetail = {
      backoff: isInstantReconnect ? 0 : this.backoff.next(),
      retries,
      lastConnection: this._lastConnection,
    };

    // handler dispatches the retry event to all listeners of the retry event-type
    const handleRetryEvent = (detail: RetryEventDetail) => {
      this.retryTimeout = undefined;
      this.handleEvent(WebsocketEvent.retry, detail);
    };

    this.retryTimeout = globalThis.setTimeout(
      () => handleRetryEvent(retryEventDetail),
      retryEventDetail.backoff,
    );
  }

  /**
   * Cancels the scheduled connection-retry, if there is one.
   */
  private cancelScheduledConnectionRetry() {
    if (this.retryTimeout !== undefined) {
      globalThis.clearTimeout(this.retryTimeout);
      this.retryTimeout = undefined;
    }
  }

  /**
   * Starts the heartbeat loop, if heartbeat settings are provided.
   */
  private startHeartbeat() {
    this.stopHeartbeat();

    const heartbeat = this._options.heartbeat;
    if (heartbeat === undefined) {
      return;
    }

    this.heartbeatInterval = globalThis.setInterval(
      () => this.sendHeartbeat(),
      heartbeat.intervalMs,
    );
  }

  /**
   * Sends a ping and starts a timeout waiting for the next pong.
   */
  private sendHeartbeat() {
    const heartbeat = this._options.heartbeat;
    if (
      heartbeat === undefined ||
      this._underlyingWebsocket.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    try {
      this._underlyingWebsocket.ping();
    } catch {
      this.stopHeartbeat();
      this._underlyingWebsocket.terminate();
      return;
    }

    // Only start a new timeout if no pong is currently pending. Sending
    // additional pings must not postpone the deadline indefinitely.
    if (this.heartbeatTimeout !== undefined) {
      return;
    }

    this.heartbeatTimeout = globalThis.setTimeout(() => {
      this.heartbeatTimeout = undefined;
      this.stopHeartbeat();
      this._underlyingWebsocket.terminate();
    }, heartbeat.timeoutMs ?? heartbeat.intervalMs);
  }

  /**
   * Stops the heartbeat loop and clears the pending pong timeout.
   */
  private stopHeartbeat() {
    if (this.heartbeatInterval !== undefined) {
      globalThis.clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = undefined;
    }
    this.clearHeartbeatTimeout();
  }

  /**
   * Clears the pending pong timeout.
   */
  private clearHeartbeatTimeout() {
    if (this.heartbeatTimeout !== undefined) {
      globalThis.clearTimeout(this.heartbeatTimeout);
      this.heartbeatTimeout = undefined;
    }
  }
}
