// ============================================================================
// MirrorBridge — Shared Type Definitions
// ============================================================================
// Central type definitions used across Extension Host, WebView, and Core modules.
// These types define the contract between all system layers.
// ============================================================================

// ─── Device Types ───────────────────────────────────────────────────────────

export interface DeviceInfo {
  /** Unique device identifier (ADB serial number) */
  readonly id: string;
  /** Human-readable device model name */
  readonly model: string;
  /** Device manufacturer */
  readonly manufacturer: string;
  /** Android API level */
  readonly apiLevel: number;
  /** Screen width in pixels */
  readonly screenWidth: number;
  /** Screen height in pixels */
  readonly screenHeight: number;
  /** Screen density DPI */
  readonly density: number;
  /** Connection type */
  readonly connectionType: 'usb' | 'wifi';
  /** Current device state */
  readonly state: DeviceState;
}

export type DeviceState = 'online' | 'offline' | 'unauthorized' | 'connecting';

// ─── Session Types ──────────────────────────────────────────────────────────

export interface SessionInfo {
  /** Unique session identifier */
  readonly sessionId: string;
  /** Associated device ID */
  readonly deviceId: string;
  /** Transport being used */
  readonly transport: TransportType;
  /** Session state */
  readonly state: SessionState;
  /** Whether control (input injection) is enabled */
  readonly controlEnabled: boolean;
  /** Timestamp when session was created */
  readonly createdAt: number;
  /** Auto-timeout for control mode in milliseconds */
  readonly controlTimeout: number;
  /** Stream endpoint information */
  readonly endpoint: StreamEndpoint | null;
}

export type TransportType = 'webrtc' | 'websocket';

export type SessionState =
  | 'initializing'
  | 'connecting'
  | 'streaming'
  | 'paused'
  | 'disconnecting'
  | 'disconnected'
  | 'error';

export interface StreamEndpoint {
  readonly type: TransportType;
  /** WebSocket URL or WebRTC signaling info */
  readonly url: string;
  /** Port number for the transport */
  readonly port: number;
}

// ─── System Status ──────────────────────────────────────────────────────────

export interface SystemStatus {
  readonly bridgeConnected: boolean;
  readonly bridgeVersion: string;
  readonly activeSessions: number;
  readonly connectedDevices: number;
  readonly uptime: number;
  readonly memoryUsageMb: number;
}

// ─── Command Types (Structured — NO raw strings) ───────────────────────────

export type DeviceCommand =
  | TapCommand
  | SwipeCommand
  | LongPressCommand
  | KeyCommand
  | TextInputCommand
  | BackCommand
  | HomeCommand
  | ScreenshotCommand
  | RotateCommand
  | VolumeCommand;

export interface TapCommand {
  readonly type: 'DEVICE_INPUT';
  readonly action: 'tap';
  readonly x: number;
  readonly y: number;
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface SwipeCommand {
  readonly type: 'DEVICE_INPUT';
  readonly action: 'swipe';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly durationMs: number;
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface LongPressCommand {
  readonly type: 'DEVICE_INPUT';
  readonly action: 'longPress';
  readonly x: number;
  readonly y: number;
  readonly durationMs: number;
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface KeyCommand {
  readonly type: 'KEYBOARD_INPUT';
  readonly keycode: number;
  readonly modifiers: readonly KeyModifier[];
  readonly deviceId: string;
  readonly sessionId: string;
}

export type KeyModifier = 'shift' | 'ctrl' | 'alt' | 'meta';

export interface TextInputCommand {
  readonly type: 'TEXT_INPUT';
  readonly text: string;
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface BackCommand {
  readonly type: 'NAVIGATION';
  readonly action: 'back';
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface HomeCommand {
  readonly type: 'NAVIGATION';
  readonly action: 'home';
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface ScreenshotCommand {
  readonly type: 'CAPTURE';
  readonly action: 'screenshot';
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface RotateCommand {
  readonly type: 'DISPLAY';
  readonly action: 'rotate';
  readonly orientation: 'portrait' | 'landscape';
  readonly deviceId: string;
  readonly sessionId: string;
}

export interface VolumeCommand {
  readonly type: 'AUDIO';
  readonly action: 'volume';
  readonly direction: 'up' | 'down' | 'mute';
  readonly deviceId: string;
  readonly sessionId: string;
}

// ─── Validated Command Wrapper ──────────────────────────────────────────────

export interface ValidatedCommand<T extends DeviceCommand = DeviceCommand> {
  readonly command: T;
  readonly timestamp: number;
  readonly validatedAt: number;
  readonly source: CommandSource;
}

export type CommandSource = 'webview' | 'command-palette' | 'keyboard-shortcut' | 'api';

// ─── Rate Limiting ──────────────────────────────────────────────────────────

export interface RateLimitConfig {
  /** Maximum commands per second */
  readonly maxPerSecond: number;
  /** Maximum burst size */
  readonly burstSize: number;
  /** Cooldown period in ms after limit hit */
  readonly cooldownMs: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  maxPerSecond: 60,
  burstSize: 10,
  cooldownMs: 1000,
} as const;

// ─── Control Mode ───────────────────────────────────────────────────────────

export interface ControlModeConfig {
  /** Whether control mode is enabled */
  readonly enabled: boolean;
  /** Auto-timeout in milliseconds (default 30 min) */
  readonly timeoutMs: number;
  /** Timestamp when control was enabled */
  readonly enabledAt: number | null;
}

export const DEFAULT_CONTROL_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

// ─── Error Types ────────────────────────────────────────────────────────────

export interface MirrorBridgeError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly deviceId?: string;
  readonly sessionId?: string;
  readonly details?: Record<string, unknown>;
}

export type ErrorCode =
  | 'BRIDGE_NOT_CONNECTED'
  | 'DEVICE_NOT_FOUND'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_ALREADY_EXISTS'
  | 'CONTROL_NOT_ENABLED'
  | 'RATE_LIMITED'
  | 'INVALID_COMMAND'
  | 'SCHEMA_VALIDATION_FAILED'
  | 'TRANSPORT_ERROR'
  | 'ADB_ERROR'
  | 'TIMEOUT'
  | 'EMERGENCY_STOP'
  | 'INTERNAL_ERROR';

// ─── JSON-RPC Types (Extension ↔ Rust Bridge) ──────────────────────────────

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id: number;
  readonly method: string;
  readonly params: Record<string, unknown>;
}

export interface JsonRpcResponse<T = unknown> {
  readonly jsonrpc: '2.0';
  readonly id: number;
  readonly result?: T;
  readonly error?: JsonRpcError;
}

export interface JsonRpcNotification {
  readonly jsonrpc: '2.0';
  readonly method: string;
  readonly params: Record<string, unknown>;
}

export interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

// JSON-RPC Standard Error Codes
export const JSON_RPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  // Custom error codes (application-specific)
  DEVICE_ERROR: -32000,
  SESSION_ERROR: -32001,
  GATEWAY_ERROR: -32002,
  TRANSPORT_ERROR: -32003,
} as const;
