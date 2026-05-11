// ============================================================================
// MirrorBridge — DevicePanel Component
// ============================================================================

import React from 'react';
import type { DeviceInfo, SessionInfo } from '@mirrorbridge/types';

interface DevicePanelProps {
  devices: DeviceInfo[];
  selectedDevice: DeviceInfo | null;
  activeSession: SessionInfo | null;
  onDeviceSelect: (device: DeviceInfo) => void;
  onStartSession: (device: DeviceInfo) => void;
}

export const DevicePanel: React.FC<DevicePanelProps> = ({
  devices,
  selectedDevice,
  activeSession,
  onDeviceSelect,
  onStartSession,
}) => {
  return (
    <aside className="device-panel">
      <div className="device-panel__header">
        <span>Devices</span>
        <span className="badge badge--info">{devices.length}</span>
      </div>

      <div className="device-panel__list stagger">
        {devices.length === 0 ? (
          <div className="device-card animate-fade-in" style={{ cursor: 'default' }}>
            <div className="device-card__name" style={{ color: 'var(--mb-text-tertiary)' }}>
              No devices found
            </div>
            <div className="device-card__info">
              Connect an Android device via USB or WiFi
            </div>
          </div>
        ) : (
          devices.map((device) => {
            const isSelected = selectedDevice?.id === device.id;
            const isStreaming = activeSession?.deviceId === device.id;

            return (
              <div
                key={device.id}
                className={`device-card animate-slide-in-left ${isSelected ? 'device-card--active' : ''}`}
                onClick={() => onDeviceSelect(device)}
                onDoubleClick={() => onStartSession(device)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onStartSession(device);
                }}
                id={`device-card-${device.id}`}
              >
                <div className="device-card__name">
                  {device.manufacturer} {device.model}
                </div>
                <div className="device-card__info">
                  API {device.apiLevel} • {device.screenWidth}×{device.screenHeight}
                </div>
                <div className="device-card__status">
                  <span
                    className={`status-dot ${
                      isStreaming
                        ? 'status-dot--streaming'
                        : device.state === 'online'
                          ? 'status-dot--online'
                          : 'status-dot--offline'
                    }`}
                  />
                  <span>
                    {isStreaming ? 'Streaming' : device.state === 'online' ? 'Online' : device.state}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
