// ============================================================================
// MirrorBridge — App Component
// ============================================================================
// Main application shell providing the device panel layout,
// stream viewport, and control bar.
// ============================================================================

import React, { useState, useCallback } from 'react';
import type { DeviceInfo } from '@mirrorbridge/types';
import { useDeviceBridge } from './hooks/useDeviceBridge';
import { DevicePanel } from './components/DevicePanel';
import { StreamViewport } from './components/StreamViewport';
import { ControlBar } from './components/ControlBar';
import { EmergencyStop } from './components/EmergencyStop';

export const App: React.FC = () => {
  const {
    devices,
    sessions,
    activeSession,
    systemStatus,
    sendMessage,
    selectDevice,
    selectedDevice,
  } = useDeviceBridge();

  const [controlEnabled, setControlEnabled] = useState(false);

  const handleDeviceSelect = useCallback(
    (device: DeviceInfo) => {
      selectDevice(device);
    },
    [selectDevice],
  );

  const handleStartSession = useCallback(
    (device: DeviceInfo) => {
      sendMessage({ type: 'SESSION_START', deviceId: device.id });
    },
    [sendMessage],
  );

  const handleStopSession = useCallback(() => {
    if (activeSession) {
      sendMessage({
        type: 'SESSION_STOP',
        deviceId: activeSession.deviceId,
        sessionId: activeSession.sessionId,
      });
    }
  }, [activeSession, sendMessage]);

  const handleToggleControl = useCallback(() => {
    if (!activeSession) return;

    const newState = !controlEnabled;
    setControlEnabled(newState);

    if (newState) {
      sendMessage({
        type: 'CONTROL_ENABLE',
        deviceId: activeSession.deviceId,
        sessionId: activeSession.sessionId,
      });
    } else {
      sendMessage({
        type: 'CONTROL_DISABLE',
        deviceId: activeSession.deviceId,
        sessionId: activeSession.sessionId,
      });
    }
  }, [activeSession, controlEnabled, sendMessage]);

  const handleEmergencyStop = useCallback(() => {
    sendMessage({ type: 'EMERGENCY_STOP' });
    setControlEnabled(false);
  }, [sendMessage]);

  return (
    <div className="app-container">
      {/* Header */}
      <header className="app-header">
        <div className="app-header__title">
          <div className="app-header__logo">⚡</div>
          <span>MirrorBridge</span>
        </div>
        <div className="app-header__actions">
          {systemStatus?.bridgeConnected ? (
            <span className="badge badge--success">Bridge Connected</span>
          ) : (
            <span className="badge badge--danger">Bridge Offline</span>
          )}
          {sessions.length > 0 && (
            <span className="badge badge--accent">
              {sessions.length} session{sessions.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="app-main">
        {/* Device Panel (Left Sidebar) */}
        <DevicePanel
          devices={devices}
          selectedDevice={selectedDevice}
          activeSession={activeSession}
          onDeviceSelect={handleDeviceSelect}
          onStartSession={handleStartSession}
        />

        {/* Stream Viewport (Center) */}
        <StreamViewport
          session={activeSession}
          controlEnabled={controlEnabled}
          sendMessage={sendMessage}
        />
      </div>

      {/* Control Bar (Bottom) */}
      <ControlBar
        session={activeSession}
        controlEnabled={controlEnabled}
        onToggleControl={handleToggleControl}
        onStopSession={handleStopSession}
        sendMessage={sendMessage}
      />

      {/* Emergency Stop (Fixed Position) */}
      <EmergencyStop onStop={handleEmergencyStop} />
    </div>
  );
};
