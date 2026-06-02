// ============================================================================
// MirrorBridge — Control Plane
// ============================================================================
// Session management, command routing, and device orchestration.
// Manages the lifecycle of device streaming sessions and routes
// validated commands to the appropriate device adapters.
// ============================================================================

import type {
  DeviceInfo,
  SessionInfo,
  SessionState,
  TransportType,
  ValidatedCommand,
  StreamEndpoint,
} from '@mirrorbridge/types';
import { createLogger, type Logger } from '@mirrorbridge/execution-gateway/src/logger.js';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface DeviceAdapter {
  /** Send a validated command to the device */
  sendCommand(command: ValidatedCommand): Promise<void>;
  /** Start streaming from the device */
  startStream(sessionId: string, transport: TransportType): Promise<StreamEndpoint>;
  /** Stop streaming */
  stopStream(sessionId: string): Promise<void>;
  /** Disconnect from device */
  disconnect(): Promise<void>;
}

export interface DeviceAdapterFactory {
  /** Create an adapter for a specific device */
  createAdapter(device: DeviceInfo): Promise<DeviceAdapter>;
}

export type SessionEventType =
  | 'session:created'
  | 'session:started'
  | 'session:stopped'
  | 'session:error'
  | 'session:controlChanged';

export interface SessionEvent {
  type: SessionEventType;
  session: SessionInfo;
  error?: string;
}

type SessionEventListener = (event: SessionEvent) => void;

// ─── Mutable Session State ──────────────────────────────────────────────────

interface MutableSession {
  sessionId: string;
  deviceId: string;
  transport: TransportType;
  state: SessionState;
  controlEnabled: boolean;
  createdAt: number;
  controlTimeout: number;
  endpoint: StreamEndpoint | null;
  adapter: DeviceAdapter | null;
}

// ─── Control Plane ──────────────────────────────────────────────────────────

export class ControlPlane {
  private readonly logger: Logger;
  private readonly sessions = new Map<string, MutableSession>();
  private readonly deviceSessions = new Map<string, Set<string>>();
  private readonly listeners: SessionEventListener[] = [];
  private adapterFactory: DeviceAdapterFactory | null = null;
  private nextSessionId = 1;

  constructor() {
    this.logger = createLogger('ControlPlane');
  }

  // ── Adapter Factory Registration ──────────────────────────────────────

  setAdapterFactory(factory: DeviceAdapterFactory): void {
    this.adapterFactory = factory;
    this.logger.info('Device adapter factory registered');
  }

  // ── Event System ──────────────────────────────────────────────────────

  addEventListener(listener: SessionEventListener): void {
    this.listeners.push(listener);
  }

  removeEventListener(listener: SessionEventListener): void {
    const idx = this.listeners.indexOf(listener);
    if (idx >= 0) {
      this.listeners.splice(idx, 1);
    }
  }

  private emit(event: SessionEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        this.logger.error('Event listener error', { error: String(err) });
      }
    }
  }

  // ── Session Lifecycle ─────────────────────────────────────────────────

  async createSession(
    device: DeviceInfo,
    transport: TransportType = 'websocket',
  ): Promise<SessionInfo> {
    // Check for existing sessions on this device
    const existing = this.deviceSessions.get(device.id);
    if (existing && existing.size > 0) {
      this.logger.warn('Device already has active sessions', {
        deviceId: device.id,
        count: existing.size,
      });
    }

    const sessionId = `session_${this.nextSessionId++}_${Date.now()}`;

    const session: MutableSession = {
      sessionId,
      deviceId: device.id,
      transport,
      state: 'initializing',
      controlEnabled: false,
      createdAt: Date.now(),
      controlTimeout: 30 * 60 * 1000,
      endpoint: null,
      adapter: null,
    };

    this.sessions.set(sessionId, session);

    // Track device → session mapping
    if (!this.deviceSessions.has(device.id)) {
      this.deviceSessions.set(device.id, new Set());
    }
    this.deviceSessions.get(device.id)?.add(sessionId);

    this.logger.info('Session created', { sessionId, deviceId: device.id, transport });

    // Create adapter
    if (this.adapterFactory) {
      try {
        session.adapter = await this.adapterFactory.createAdapter(device);
        session.state = 'connecting';
      } catch (err) {
        session.state = 'error';
        this.logger.error('Failed to create device adapter', {
          sessionId,
          deviceId: device.id,
          error: String(err),
        });
      }
    }

    const info = this.toSessionInfo(session);
    this.emit({ type: 'session:created', session: info });
    return info;
  }

  async startStreaming(sessionId: string): Promise<StreamEndpoint> {
    const session = this.requireSession(sessionId);

    if (!session.adapter) {
      throw new Error(`No adapter available for session ${sessionId}`);
    }

    try {
      session.state = 'connecting';
      this.emit({ type: 'session:started', session: this.toSessionInfo(session) });

      // Add safety timeout (15s)
      const streamPromise = session.adapter.startStream(sessionId, session.transport);
      const timeoutPromise = new Promise<never>((_, reject) => 
        setTimeout(() => reject(new Error('Streaming start timed out after 15s')), 15000)
      );

      const endpoint = await Promise.race([streamPromise, timeoutPromise]);
      
      session.endpoint = endpoint;
      session.state = 'streaming';

      this.logger.info('Streaming started', {
        sessionId,
        deviceId: session.deviceId,
        transport: session.transport,
      });

      this.emit({ type: 'session:started', session: this.toSessionInfo(session) });
      return endpoint;
    } catch (err) {
      session.state = 'error';
      this.logger.error('Failed to start streaming', {
        sessionId,
        error: String(err),
      });
      this.emit({
        type: 'session:error',
        session: this.toSessionInfo(session),
        error: String(err),
      });
      throw err;
    }
  }

  async stopSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      this.logger.warn('Attempted to stop non-existent session', { sessionId });
      return;
    }

    session.state = 'disconnecting';

    try {
      if (session.adapter) {
        await session.adapter.stopStream(sessionId);
        await session.adapter.disconnect();
      }
    } catch (err) {
      this.logger.error('Error during session cleanup', {
        sessionId,
        error: String(err),
      });
    }

    session.state = 'disconnected';
    session.controlEnabled = false;
    session.endpoint = null;

    // Clean up mappings
    this.deviceSessions.get(session.deviceId)?.delete(sessionId);
    this.sessions.delete(sessionId);

    this.logger.info('Session stopped', { sessionId, deviceId: session.deviceId });
    this.emit({ type: 'session:stopped', session: this.toSessionInfo(session) });
  }

  // ── Command Routing ───────────────────────────────────────────────────

  async routeCommand(validated: ValidatedCommand): Promise<void> {
    const { command } = validated;
    const sessionId = command.sessionId;
    const session = this.requireSession(sessionId);

    if (!session.adapter) {
      throw new Error(`No adapter available for session ${sessionId}`);
    }

    if (session.state !== 'streaming') {
      throw new Error(`Session ${sessionId} is not in streaming state (current: ${session.state})`);
    }

    await session.adapter.sendCommand(validated);
  }

  // ── Control Mode ──────────────────────────────────────────────────────

  setControlEnabled(sessionId: string, enabled: boolean): void {
    const session = this.requireSession(sessionId);
    session.controlEnabled = enabled;

    this.logger.info('Control state changed', { sessionId, enabled });
    this.emit({
      type: 'session:controlChanged',
      session: this.toSessionInfo(session),
    });
  }

  // ── Queries ───────────────────────────────────────────────────────────

  getSession(sessionId: string): SessionInfo | null {
    const session = this.sessions.get(sessionId);
    return session ? this.toSessionInfo(session) : null;
  }

  getSessionsForDevice(deviceId: string): SessionInfo[] {
    const sessionIds = this.deviceSessions.get(deviceId);
    if (!sessionIds) return [];

    return Array.from(sessionIds)
      .map((id) => this.sessions.get(id))
      .filter((s): s is MutableSession => s !== undefined)
      .map((s) => this.toSessionInfo(s));
  }

  getAllSessions(): SessionInfo[] {
    return Array.from(this.sessions.values()).map((s) => this.toSessionInfo(s));
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  // ── Emergency Stop ────────────────────────────────────────────────────

  async emergencyStopAll(): Promise<void> {
    this.logger.error('🚨 Emergency stop — killing all sessions');

    const stopPromises = Array.from(this.sessions.keys()).map((id) =>
      this.stopSession(id).catch((err) =>
        this.logger.error('Failed to stop session during emergency', {
          sessionId: id,
          error: String(err),
        }),
      ),
    );

    await Promise.allSettled(stopPromises);
    this.logger.info('All sessions terminated');
  }

  // ── Dispose ───────────────────────────────────────────────────────────

  async dispose(): Promise<void> {
    await this.emergencyStopAll();
    this.listeners.length = 0;
    this.adapterFactory = null;
    this.logger.info('ControlPlane disposed');
  }

  // ── Private Helpers ───────────────────────────────────────────────────

  private requireSession(sessionId: string): MutableSession {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    return session;
  }

  private toSessionInfo(session: MutableSession): SessionInfo {
    return {
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      transport: session.transport,
      state: session.state,
      controlEnabled: session.controlEnabled,
      createdAt: session.createdAt,
      controlTimeout: session.controlTimeout,
      endpoint: session.endpoint,
    };
  }
}
