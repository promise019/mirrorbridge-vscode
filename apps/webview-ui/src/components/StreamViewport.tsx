// ============================================================================
// MirrorBridge — StreamViewport Component
// ============================================================================
// Renders the device stream via WebCodecs + WebGPU/WebGL.
// Captures touch/click events and forwards them as structured commands.
// ============================================================================

import React, { useRef, useCallback, useEffect, useState } from 'react';
import type { SessionInfo } from '@mirrorbridge/types';
import type { WebViewMessage } from '@mirrorbridge/device-protocol';

interface StreamViewportProps {
  session: SessionInfo | null;
  controlEnabled: boolean;
  sendMessage: (message: WebViewMessage) => void;
}

export const StreamViewport: React.FC<StreamViewportProps> = ({
  session,
  controlEnabled,
  sendMessage,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 360, height: 640 });

  // ── Touch/Click Handler ─────────────────────────────────────────────

  const handleCanvasClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>) => {
      if (!session || !controlEnabled) return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;

      const x = Math.round((event.clientX - rect.left) * scaleX);
      const y = Math.round((event.clientY - rect.top) * scaleY);

      sendMessage({
        type: 'DEVICE_COMMAND',
        command: {
          type: 'DEVICE_INPUT',
          action: 'tap',
          x,
          y,
          deviceId: session.deviceId,
          sessionId: session.sessionId,
        },
      });
    },
    [session, controlEnabled, sendMessage],
  );

  // ── Render placeholder when no session ────────────────────────────

  if (!session) {
    return (
      <div className="stream-viewport">
        <div className="stream-viewport__empty animate-fade-in">
          <div className="stream-viewport__empty-icon">📱</div>
          <div className="stream-viewport__empty-title">No Active Stream</div>
          <div className="stream-viewport__empty-subtitle">
            Select a device from the panel and double-click to start streaming.
            Connect devices via USB or ADB over WiFi.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stream-viewport">
      <canvas
        ref={canvasRef}
        className="stream-viewport__canvas"
        width={canvasSize.width}
        height={canvasSize.height}
        onClick={handleCanvasClick}
        style={{
          cursor: controlEnabled ? 'crosshair' : 'default',
          border: controlEnabled ? '2px solid var(--mb-accent-primary)' : '2px solid transparent',
        }}
        id="stream-canvas"
      />
    </div>
  );
};
