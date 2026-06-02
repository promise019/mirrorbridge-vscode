// ============================================================================
// MirrorBridge — useDeviceBridge Hook
// ============================================================================
// Manages bidirectional communication with the VS Code Extension Host
// via the postMessage API. Handles all message routing and state tracking.
// ============================================================================

import { useState, useEffect, useCallback, useRef } from 'react';
import type { DeviceInfo, SessionInfo, SystemStatus } from '@mirrorbridge/types';
import type {
  WebViewMessage,
  ExtensionMessage,
} from '@mirrorbridge/device-protocol';

// ─── VS Code API ────────────────────────────────────────────────────────────

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let vsCodeApi: VsCodeApi | null = null;

function getVsCodeApi(): VsCodeApi | null {
  if (vsCodeApi) return vsCodeApi;
  try {
    vsCodeApi = acquireVsCodeApi();
    return vsCodeApi;
  } catch {
    // Running outside VS Code (dev mode)
    console.warn('[MirrorBridge] VS Code API not available — running in dev mode');
    return null;
  }
}

// ─── Hook ───────────────────────────────────────────────────────────────────

export interface DeviceBridgeState {
  devices: DeviceInfo[];
  sessions: SessionInfo[];
  activeSession: SessionInfo | null;
  selectedDevice: DeviceInfo | null;
  systemStatus: SystemStatus | null;
  errors: string[];
  sendMessage: (message: WebViewMessage) => void;
  selectDevice: (device: DeviceInfo) => void;
}

export function useDeviceBridge(): DeviceBridgeState {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [activeSession, setActiveSession] = useState<SessionInfo | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<DeviceInfo | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const apiRef = useRef(getVsCodeApi());

  // ── Send Message to Extension ───────────────────────────────────────

  const sendMessage = useCallback((message: WebViewMessage): void => {
    const api = apiRef.current;
    if (api) {
      api.postMessage(message);
    } else {
      console.info('[DeviceBridge] Would send:', message);
    }
  }, []);

  // ── Handle Incoming Messages ────────────────────────────────────────

  useEffect(() => {
    const handleMessage = (event: MessageEvent<ExtensionMessage>): void => {
      const message = event.data;

      switch (message.type) {
        case 'DEVICE_LIST':
          setDevices([...message.devices]);
          break;

        case 'DEVICE_CONNECTED':
          setDevices((prev) => {
            const exists = prev.find((d) => d.id === message.device.id);
            if (exists) {
              return prev.map((d) =>
                d.id === message.device.id ? message.device : d,
              );
            }
            return [...prev, message.device];
          });
          break;

        case 'DEVICE_DISCONNECTED':
          setDevices((prev) => prev.filter((d) => d.id !== message.deviceId));
          break;

        case 'SESSION_CREATED':
          setSessions((prev) => [...prev, message.session]);
          setActiveSession(message.session);
          break;

        case 'SESSION_ENDED':
          setSessions((prev) =>
            prev.filter((s) => s.sessionId !== message.sessionId),
          );
          setActiveSession((prev) =>
            prev?.sessionId === message.sessionId ? null : prev,
          );
          break;

        case 'CONTROL_STATE':
          setSessions((prev) =>
            prev.map((s) =>
              s.sessionId === message.sessionId
                ? { ...s, controlEnabled: message.enabled }
                : s,
            ),
          );
          setActiveSession((prev) =>
            prev?.sessionId === message.sessionId
              ? { ...prev, controlEnabled: message.enabled }
              : prev,
          );
          break;

        case 'SESSION_STATE_CHANGED': {
          const { session, error } = message as any;
          setSessions((prev) => {
            const exists = prev.find((s) => s.sessionId === session.sessionId);
            if (exists) {
              // PREVENT DOWNGRADE: If we are already streaming, don't go back to connecting
              if (exists.state === 'streaming' && session.state === 'connecting') {
                return prev;
              }
              return prev.map((s) => (s.sessionId === session.sessionId ? session : s));
            }
            return [...prev, session];
          });
          setActiveSession((prev) => {
            if (!prev) return session;
            if (prev.sessionId !== session.sessionId) return prev;
            // PREVENT DOWNGRADE: If we are already streaming, don't go back to connecting
            if (prev.state === 'streaming' && session.state === 'connecting') {
              return prev;
            }
            return session;
          });
          if (error) {
            setErrors((prev) => [...prev.slice(-9), error]);
          }
          break;
        }

        case 'SYSTEM_STATUS':
          setSystemStatus(message.status);
          break;

        case 'ERROR':
          setErrors((prev) => [...prev.slice(-9), message.message]);
          console.error('[MirrorBridge Error]', message.code, message.message);
          break;

        default:
          // WebRTC signals, stream data, etc.
          break;
      }
    };

    window.addEventListener('message', handleMessage);

    // Request initial device list
    sendMessage({ type: 'REQUEST_DEVICE_LIST' });

    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [sendMessage]);

  // ── Select Device ───────────────────────────────────────────────────

  const selectDevice = useCallback((device: DeviceInfo): void => {
    setSelectedDevice(device);
  }, []);

  return {
    devices,
    sessions,
    activeSession,
    selectedDevice,
    systemStatus,
    errors,
    sendMessage,
    selectDevice,
  };
}
