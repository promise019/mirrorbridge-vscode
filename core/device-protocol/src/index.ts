// ============================================================================
// MirrorBridge — WebView ↔ Extension Protocol Messages
// ============================================================================
// Discriminated union types for all messages flowing between the
// VS Code WebView and the Extension Host via postMessage.
// ============================================================================

import type {
  DeviceInfo,
  SessionInfo,
  SystemStatus,
  DeviceCommand,
} from '@mirrorbridge/types';

// ─── WebRTC Signaling Types ─────────────────────────────────────────────────

export interface RTCOfferSignal {
  readonly type: 'offer';
  readonly sdp: string;
}

export interface RTCAnswerSignal {
  readonly type: 'answer';
  readonly sdp: string;
}

export interface RTCCandidateSignal {
  readonly type: 'candidate';
  readonly candidate: string;
  readonly sdpMid: string | null;
  readonly sdpMLineIndex: number | null;
}

export type RTCSignal = RTCOfferSignal | RTCAnswerSignal | RTCCandidateSignal;

// ─── WebView → Extension Messages ───────────────────────────────────────────

export type WebViewMessage =
  | WebViewDeviceInputMessage
  | WebViewSessionStartMessage
  | WebViewSessionStopMessage
  | WebViewControlEnableMessage
  | WebViewControlDisableMessage
  | WebViewEmergencyStopMessage
  | WebViewRequestDeviceListMessage
  | WebViewWebRTCSignalMessage;

export interface WebViewDeviceInputMessage {
  readonly type: 'DEVICE_COMMAND';
  readonly command: DeviceCommand;
}

export interface WebViewSessionStartMessage {
  readonly type: 'SESSION_START';
  readonly deviceId: string;
}

export interface WebViewSessionStopMessage {
  readonly type: 'SESSION_STOP';
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface WebViewControlEnableMessage {
  readonly type: 'CONTROL_ENABLE';
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface WebViewControlDisableMessage {
  readonly type: 'CONTROL_DISABLE';
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface WebViewEmergencyStopMessage {
  readonly type: 'EMERGENCY_STOP';
}

export interface WebViewRequestDeviceListMessage {
  readonly type: 'REQUEST_DEVICE_LIST';
}

export interface WebViewWebRTCSignalMessage {
  readonly type: 'WEBRTC_SIGNAL';
  readonly signal: RTCSignal;
  readonly deviceId: string;
}

// ─── Extension → WebView Messages ───────────────────────────────────────────

export type ExtensionMessage =
  | ExtensionDeviceListMessage
  | ExtensionSessionCreatedMessage
  | ExtensionSessionEndedMessage
  | ExtensionDeviceConnectedMessage
  | ExtensionDeviceDisconnectedMessage
  | ExtensionControlStateMessage
  | ExtensionErrorMessage
  | ExtensionWebRTCSignalMessage
  | ExtensionSystemStatusMessage
  | ExtensionSystemStatusMessage
  | ExtensionStreamDataMessage
  | ExtensionSessionStateChangedMessage;

export interface ExtensionDeviceListMessage {
  readonly type: 'DEVICE_LIST';
  readonly devices: readonly DeviceInfo[];
}

export interface ExtensionSessionCreatedMessage {
  readonly type: 'SESSION_CREATED';
  readonly session: SessionInfo;
}

export interface ExtensionSessionEndedMessage {
  readonly type: 'SESSION_ENDED';
  readonly sessionId: string;
  readonly reason: string;
}

export interface ExtensionDeviceConnectedMessage {
  readonly type: 'DEVICE_CONNECTED';
  readonly device: DeviceInfo;
}

export interface ExtensionDeviceDisconnectedMessage {
  readonly type: 'DEVICE_DISCONNECTED';
  readonly deviceId: string;
}

export interface ExtensionControlStateMessage {
  readonly type: 'CONTROL_STATE';
  readonly deviceId: string;
  readonly sessionId: string;
  readonly enabled: boolean;
}

export interface ExtensionErrorMessage {
  readonly type: 'ERROR';
  readonly code: string;
  readonly message: string;
  readonly deviceId?: string;
  readonly sessionId?: string;
}

export interface ExtensionWebRTCSignalMessage {
  readonly type: 'WEBRTC_SIGNAL';
  readonly signal: RTCSignal;
  readonly deviceId: string;
}

export interface ExtensionSystemStatusMessage {
  readonly type: 'SYSTEM_STATUS';
  readonly status: SystemStatus;
}

export interface ExtensionStreamDataMessage {
  readonly type: 'STREAM_DATA';
  readonly sessionId: string;
  readonly data: ArrayBuffer;
  readonly timestamp: number;
}

export interface ExtensionSessionStateChangedMessage {
  readonly type: 'SESSION_STATE_CHANGED';
  readonly session: SessionInfo;
  readonly error?: string;
}

// ─── Type Guards ─────────────────────────────────────────────────────────────

export function isWebViewMessage(msg: unknown): msg is WebViewMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    'type' in msg &&
    typeof (msg as Record<string, unknown>)['type'] === 'string'
  );
}

export function isExtensionMessage(msg: unknown): msg is ExtensionMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    'type' in msg &&
    typeof (msg as Record<string, unknown>)['type'] === 'string'
  );
}
