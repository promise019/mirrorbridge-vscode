// ============================================================================
// MirrorBridge — Stream Engine
// ============================================================================
// Transport abstraction layer providing a unified interface for
// WebRTC (primary) and WebSocket (fallback) streaming transports.
// ============================================================================

import type { TransportType, StreamEndpoint } from '@mirrorbridge/types';

// ─── Transport Events ───────────────────────────────────────────────────────

export type TransportEventType =
  | 'connected'
  | 'disconnected'
  | 'data'
  | 'error'
  | 'stateChange';

export interface TransportEvent {
  type: TransportEventType;
  sessionId: string;
  data?: ArrayBuffer;
  error?: string;
  state?: TransportState;
}

export type TransportState =
  | 'new'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed'
  | 'closed';

type TransportEventListener = (event: TransportEvent) => void;

// ─── Transport Interface ────────────────────────────────────────────────────

export interface StreamTransport {
  readonly type: TransportType;
  readonly state: TransportState;

  /** Connect to the stream endpoint */
  connect(endpoint: StreamEndpoint): Promise<void>;

  /** Disconnect and clean up */
  disconnect(): Promise<void>;

  /** Add event listener */
  addEventListener(listener: TransportEventListener): void;

  /** Remove event listener */
  removeEventListener(listener: TransportEventListener): void;
}

// ─── WebRTC Transport ───────────────────────────────────────────────────────

export interface WebRTCSignalHandler {
  sendSignal(signal: unknown): void;
  onSignal(callback: (signal: unknown) => void): void;
}

export class WebRTCTransport implements StreamTransport {
  readonly type: TransportType = 'webrtc';
  private _state: TransportState = 'new';
  private readonly listeners: TransportEventListener[] = [];
  private peerConnection: RTCPeerConnection | null = null;
  private readonly sessionId: string;

  constructor(
    sessionId: string,
    private readonly signalHandler: WebRTCSignalHandler,
  ) {
    this.sessionId = sessionId;
  }

  get state(): TransportState {
    return this._state;
  }

  async connect(_endpoint: StreamEndpoint): Promise<void> {
    this.setState('connecting');

    const config: RTCConfiguration = {
      iceServers: [], // Local network — no TURN needed
      bundlePolicy: 'max-bundle',
    };

    this.peerConnection = new RTCPeerConnection(config);

    this.peerConnection.onicecandidate = (event): void => {
      if (event.candidate) {
        this.signalHandler.sendSignal({
          type: 'candidate',
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        });
      }
    };

    this.peerConnection.ontrack = (event): void => {
      this.emit({
        type: 'connected',
        sessionId: this.sessionId,
      });
    };

    this.peerConnection.onconnectionstatechange = (): void => {
      const pc = this.peerConnection;
      if (!pc) return;

      switch (pc.connectionState) {
        case 'connected':
          this.setState('connected');
          break;
        case 'disconnected':
          this.setState('disconnected');
          break;
        case 'failed':
          this.setState('failed');
          this.emit({
            type: 'error',
            sessionId: this.sessionId,
            error: 'WebRTC connection failed',
          });
          break;
        case 'closed':
          this.setState('closed');
          break;
      }
    };

    // Handle incoming signals
    this.signalHandler.onSignal(async (signal: unknown) => {
      const sig = signal as Record<string, unknown>;
      try {
        if (sig['type'] === 'offer') {
          await this.peerConnection?.setRemoteDescription(
            new RTCSessionDescription(sig as RTCSessionDescriptionInit),
          );
          const answer = await this.peerConnection?.createAnswer();
          if (answer) {
            await this.peerConnection?.setLocalDescription(answer);
            this.signalHandler.sendSignal({
              type: 'answer',
              sdp: answer.sdp,
            });
          }
        } else if (sig['type'] === 'answer') {
          await this.peerConnection?.setRemoteDescription(
            new RTCSessionDescription(sig as RTCSessionDescriptionInit),
          );
        } else if (sig['type'] === 'candidate') {
          await this.peerConnection?.addIceCandidate(
            new RTCIceCandidate(sig as RTCIceCandidateInit),
          );
        }
      } catch (err) {
        this.emit({
          type: 'error',
          sessionId: this.sessionId,
          error: `WebRTC signaling error: ${String(err)}`,
        });
      }
    });
  }

  async disconnect(): Promise<void> {
    this.peerConnection?.close();
    this.peerConnection = null;
    this.setState('closed');
    this.emit({ type: 'disconnected', sessionId: this.sessionId });
  }

  addEventListener(listener: TransportEventListener): void {
    this.listeners.push(listener);
  }

  removeEventListener(listener: TransportEventListener): void {
    const idx = this.listeners.indexOf(listener);
    if (idx >= 0) this.listeners.splice(idx, 1);
  }

  getPeerConnection(): RTCPeerConnection | null {
    return this.peerConnection;
  }

  private setState(state: TransportState): void {
    this._state = state;
    this.emit({ type: 'stateChange', sessionId: this.sessionId, state });
  }

  private emit(event: TransportEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Swallow listener errors
      }
    }
  }
}

// ─── WebSocket Transport ────────────────────────────────────────────────────

export class WebSocketTransport implements StreamTransport {
  readonly type: TransportType = 'websocket';
  private _state: TransportState = 'new';
  private readonly listeners: TransportEventListener[] = [];
  private socket: WebSocket | null = null;
  private readonly sessionId: string;
  private reconnectAttempts = 0;
  private readonly maxReconnectAttempts = 3;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  get state(): TransportState {
    return this._state;
  }

  async connect(endpoint: StreamEndpoint): Promise<void> {
    this.setState('connecting');

    // Enforce localhost-only connections for security
    const url = new URL(endpoint.url);
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      this.setState('failed');
      this.emit({
        type: 'error',
        sessionId: this.sessionId,
        error: `Security: WebSocket connections only allowed to localhost. Got: ${url.hostname}`,
      });
      return;
    }

    return new Promise<void>((resolve, reject) => {
      try {
        this.socket = new WebSocket(endpoint.url);
        this.socket.binaryType = 'arraybuffer';

        this.socket.onopen = (): void => {
          this.setState('connected');
          this.reconnectAttempts = 0;
          this.emit({ type: 'connected', sessionId: this.sessionId });
          resolve();
        };

        this.socket.onmessage = (event): void => {
          if (event.data instanceof ArrayBuffer) {
            this.emit({
              type: 'data',
              sessionId: this.sessionId,
              data: event.data,
            });
          }
        };

        this.socket.onerror = (): void => {
          this.emit({
            type: 'error',
            sessionId: this.sessionId,
            error: 'WebSocket connection error',
          });
        };

        this.socket.onclose = (): void => {
          this.setState('disconnected');
          this.emit({ type: 'disconnected', sessionId: this.sessionId });
        };
      } catch (err) {
        this.setState('failed');
        reject(err);
      }
    });
  }

  async disconnect(): Promise<void> {
    if (this.socket) {
      this.socket.close(1000, 'Normal closure');
      this.socket = null;
    }
    this.setState('closed');
    this.emit({ type: 'disconnected', sessionId: this.sessionId });
  }

  addEventListener(listener: TransportEventListener): void {
    this.listeners.push(listener);
  }

  removeEventListener(listener: TransportEventListener): void {
    const idx = this.listeners.indexOf(listener);
    if (idx >= 0) this.listeners.splice(idx, 1);
  }

  private setState(state: TransportState): void {
    this._state = state;
    this.emit({ type: 'stateChange', sessionId: this.sessionId, state });
  }

  private emit(event: TransportEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Swallow listener errors
      }
    }
  }
}

// ─── Transport Factory ──────────────────────────────────────────────────────

export function createTransport(
  sessionId: string,
  type: TransportType,
  signalHandler?: WebRTCSignalHandler,
): StreamTransport {
  switch (type) {
    case 'webrtc':
      if (!signalHandler) {
        throw new Error('WebRTC transport requires a signal handler');
      }
      return new WebRTCTransport(sessionId, signalHandler);
    case 'websocket':
      return new WebSocketTransport(sessionId);
    default:
      throw new Error(`Unknown transport type: ${type as string}`);
  }
}
