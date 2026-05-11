# MirrorBridge — Protocol Specification

## 1. WebView ↔ Extension Host Protocol

Transport: VS Code `postMessage` API (JSON)

### Messages from WebView → Extension

| Type | Purpose | Key Fields |
|------|---------|------------|
| `DEVICE_COMMAND` | Send structured device command | `command: DeviceCommand` |
| `SESSION_START` | Request new streaming session | `deviceId` |
| `SESSION_STOP` | Stop existing session | `deviceId, sessionId` |
| `CONTROL_ENABLE` | Enable input injection | `deviceId, sessionId` |
| `CONTROL_DISABLE` | Disable input injection | `deviceId, sessionId` |
| `EMERGENCY_STOP` | Kill all sessions immediately | (none) |
| `REQUEST_DEVICE_LIST` | Request device enumeration | (none) |
| `WEBRTC_SIGNAL` | Forward WebRTC signaling | `signal, deviceId` |

### Messages from Extension → WebView

| Type | Purpose | Key Fields |
|------|---------|------------|
| `DEVICE_LIST` | List of connected devices | `devices: DeviceInfo[]` |
| `SESSION_CREATED` | New session established | `session: SessionInfo` |
| `SESSION_ENDED` | Session terminated | `sessionId, reason` |
| `DEVICE_CONNECTED` | New device detected | `device: DeviceInfo` |
| `DEVICE_DISCONNECTED` | Device removed | `deviceId` |
| `CONTROL_STATE` | Control mode changed | `deviceId, sessionId, enabled` |
| `ERROR` | Error notification | `code, message, deviceId?` |
| `SYSTEM_STATUS` | Bridge health status | `status: SystemStatus` |

## 2. Extension Host ↔ Rust Bridge Protocol

Transport: JSON-RPC 2.0 over stdio (stdin/stdout)

### Methods

| Method | Direction | Params | Result |
|--------|-----------|--------|--------|
| `device.list` | → Bridge | (none) | `DeviceInfo[]` |
| `device.info` | → Bridge | `{deviceId}` | `DeviceInfo` |
| `input.tap` | → Bridge | `{deviceId, x, y}` | `{ok: true}` |
| `input.swipe` | → Bridge | `{deviceId, x1, y1, x2, y2, durationMs}` | `{ok: true}` |
| `input.key` | → Bridge | `{deviceId, keycode}` | `{ok: true}` |
| `input.text` | → Bridge | `{deviceId, text}` | `{ok: true}` |
| `stream.start` | → Bridge | `{deviceId, transport}` | `StreamEndpoint` |
| `stream.stop` | → Bridge | `{sessionId}` | `{ok: true}` |
| `system.status` | → Bridge | (none) | `SystemStatus` |
| `system.shutdown` | → Bridge | (none) | `{ok: true}` |

### Error Codes

| Code | Meaning |
|------|---------|
| -32700 | Parse error |
| -32600 | Invalid request |
| -32601 | Method not found |
| -32602 | Invalid params |
| -32603 | Internal error |
| -32000 | Device error |
| -32001 | Session error |
| -32002 | Gateway error |
| -32003 | Transport error |

## 3. Structured Device Commands

All commands are typed objects — no raw shell strings.

```typescript
type DeviceCommand =
  | { type: 'DEVICE_INPUT'; action: 'tap'; x: number; y: number; ... }
  | { type: 'DEVICE_INPUT'; action: 'swipe'; x1, y1, x2, y2, durationMs; ... }
  | { type: 'KEYBOARD_INPUT'; keycode: number; modifiers: string[]; ... }
  | { type: 'TEXT_INPUT'; text: string; ... }
  | { type: 'NAVIGATION'; action: 'back' | 'home'; ... }
  | { type: 'CAPTURE'; action: 'screenshot'; ... }
  | { type: 'DISPLAY'; action: 'rotate'; orientation: string; ... }
  | { type: 'AUDIO'; action: 'volume'; direction: string; ... }
```

All commands include `deviceId` and `sessionId` for routing.
