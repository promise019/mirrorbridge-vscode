// ============================================================================
// MirrorBridge — Session Manager
// ============================================================================
// Coordinates session lifecycle between ExecutionGateway, ControlPlane,
// and BridgeManager. Provides a unified API for session operations.
// ============================================================================

import type { DeviceInfo, SessionInfo } from '@mirrorbridge/types';
import type { ExecutionGateway } from '@mirrorbridge/execution-gateway';
import type { ControlPlane } from '@mirrorbridge/control-plane';

export class SessionManager {
  constructor(
    private readonly gateway: ExecutionGateway,
    private readonly controlPlane: ControlPlane,
  ) {}

  async startSession(device: DeviceInfo): Promise<SessionInfo | null> {
    try {
      // Create session via ControlPlane
      const session = await this.controlPlane.createSession(device, 'websocket');

      console.info(
        `[SessionManager] Session created: ${session.sessionId} for device ${device.id}`,
      );

      // ── START STREAMING (Real-time Mirroring) ──────────────────────
      console.info(`[SessionManager] Requesting stream for ${session.sessionId}...`);
      await this.controlPlane.startStreaming(session.sessionId);
      
      // Auto-enable control for convenience
      this.gateway.enableControl(session.sessionId);
      
      return this.controlPlane.getSession(session.sessionId);
    } catch (err) {
      console.error(
        `[SessionManager] Failed to start session for ${device.id}:`,
        err,
      );
      return null;
    }
  }

  async stopSession(sessionId: string): Promise<void> {
    try {
      // Disable control first
      this.gateway.disableControl(sessionId);
      this.gateway.cleanupSession(sessionId);

      // Stop via ControlPlane
      await this.controlPlane.stopSession(sessionId);

      console.info(`[SessionManager] Session stopped: ${sessionId}`);
    } catch (err) {
      console.error(`[SessionManager] Failed to stop session ${sessionId}:`, err);
    }
  }

  async stopAllSessions(): Promise<void> {
    const sessions = this.controlPlane.getAllSessions();
    await Promise.allSettled(
      sessions.map((s) => this.stopSession(s.sessionId)),
    );
  }

  getSession(sessionId: string): SessionInfo | null {
    return this.controlPlane.getSession(sessionId);
  }

  getAllSessions(): SessionInfo[] {
    return this.controlPlane.getAllSessions();
  }

  getSessionsForDevice(deviceId: string): SessionInfo[] {
    return this.controlPlane.getSessionsForDevice(deviceId);
  }
}
