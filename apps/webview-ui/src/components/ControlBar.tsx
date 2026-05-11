// ============================================================================
// MirrorBridge — ControlBar Component
// ============================================================================
// Bottom control bar with session controls, navigation buttons,
// and device interaction tools.
// ============================================================================

import React from 'react';
import type { SessionInfo } from '@mirrorbridge/types';
import type { WebViewMessage } from '@mirrorbridge/device-protocol';

interface ControlBarProps {
  session: SessionInfo | null;
  controlEnabled: boolean;
  onToggleControl: () => void;
  onStopSession: () => void;
  sendMessage: (message: WebViewMessage) => void;
}

export const ControlBar: React.FC<ControlBarProps> = ({
  session,
  controlEnabled,
  onToggleControl,
  onStopSession,
  sendMessage,
}) => {
  const handleNavigation = (action: 'back' | 'home'): void => {
    if (!session) return;
    sendMessage({
      type: 'DEVICE_COMMAND',
      command: {
        type: 'NAVIGATION',
        action,
        deviceId: session.deviceId,
        sessionId: session.sessionId,
      },
    });
  };

  const handleVolume = (direction: 'up' | 'down' | 'mute'): void => {
    if (!session) return;
    sendMessage({
      type: 'DEVICE_COMMAND',
      command: {
        type: 'AUDIO',
        action: 'volume',
        direction,
        deviceId: session.deviceId,
        sessionId: session.sessionId,
      },
    });
  };

  const handleScreenshot = (): void => {
    if (!session) return;
    sendMessage({
      type: 'DEVICE_COMMAND',
      command: {
        type: 'CAPTURE',
        action: 'screenshot',
        deviceId: session.deviceId,
        sessionId: session.sessionId,
      },
    });
  };

  const handleRotate = (): void => {
    if (!session) return;
    sendMessage({
      type: 'DEVICE_COMMAND',
      command: {
        type: 'DISPLAY',
        action: 'rotate',
        orientation: 'landscape', // Toggle would need state tracking
        deviceId: session.deviceId,
        sessionId: session.sessionId,
      },
    });
  };

  return (
    <div className="control-bar">
      {session ? (
        <>
          {/* Navigation Controls */}
          <button
            className="btn btn--ghost btn--icon"
            onClick={() => handleNavigation('back')}
            data-tooltip="Back"
            id="btn-back"
          >
            ◀
          </button>
          <button
            className="btn btn--ghost btn--icon"
            onClick={() => handleNavigation('home')}
            data-tooltip="Home"
            id="btn-home"
          >
            ⬟
          </button>

          {/* Separator */}
          <div style={{ width: 1, height: 20, background: 'var(--mb-border)', margin: '0 4px' }} />

          {/* Control Toggle */}
          <button
            className={`btn ${controlEnabled ? 'btn--primary' : 'btn--ghost'}`}
            onClick={onToggleControl}
            data-tooltip={controlEnabled ? 'Disable Control' : 'Enable Control'}
            id="btn-toggle-control"
          >
            {controlEnabled ? '🎮 Control ON' : '🎮 Control OFF'}
          </button>

          {/* Separator */}
          <div style={{ width: 1, height: 20, background: 'var(--mb-border)', margin: '0 4px' }} />

          {/* Volume Controls */}
          <button
            className="btn btn--ghost btn--icon"
            onClick={() => handleVolume('up')}
            data-tooltip="Volume Up"
            id="btn-vol-up"
          >
            🔊
          </button>
          <button
            className="btn btn--ghost btn--icon"
            onClick={() => handleVolume('down')}
            data-tooltip="Volume Down"
            id="btn-vol-down"
          >
            🔉
          </button>

          {/* Utility Controls */}
          <button
            className="btn btn--ghost btn--icon"
            onClick={handleScreenshot}
            data-tooltip="Screenshot"
            id="btn-screenshot"
          >
            📸
          </button>
          <button
            className="btn btn--ghost btn--icon"
            onClick={handleRotate}
            data-tooltip="Rotate"
            id="btn-rotate"
          >
            🔄
          </button>

          {/* Separator */}
          <div style={{ width: 1, height: 20, background: 'var(--mb-border)', margin: '0 4px' }} />

          {/* Session Info */}
          <span className="badge badge--accent" style={{ fontSize: 'var(--mb-font-size-xs)' }}>
            {session.state}
          </span>

          {/* Stop Session */}
          <button
            className="btn btn--danger btn--sm"
            onClick={onStopSession}
            data-tooltip="Stop Session"
            id="btn-stop-session"
          >
            ■ Stop
          </button>
        </>
      ) : (
        <span style={{ color: 'var(--mb-text-tertiary)', fontSize: 'var(--mb-font-size-sm)' }}>
          Select a device to start streaming
        </span>
      )}
    </div>
  );
};
