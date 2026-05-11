# MirrorBridge — Security Model

## 1. Execution Safety System

All system actions flow through the **ExecutionGateway**. No exceptions.

### Command Validation
- Every command is validated against JSON Schema before execution
- Only structured command objects are accepted (no raw shell strings)
- All fields have type constraints, min/max bounds, and length limits

### Rate Limiting
- Token bucket algorithm: max 60 commands/second per session
- Burst capacity: 10 commands
- Cooldown period: 1000ms after limit hit

### Control Mode
- Input injection is **opt-in per session**
- Auto-timeout: 30 minutes (configurable)
- Must be explicitly enabled before any touch/keyboard commands

### Structured Logging
- All commands logged with structured JSON
- Sensitive data automatically redacted
- Timestamp, source, session ID tracked

## 2. WebView Security

### Content Security Policy (CSP)
```
default-src 'none';
script-src 'nonce-${RANDOM}';
style-src 'nonce-${RANDOM}' ${webview.cspSource};
img-src ${webview.cspSource} data:;
connect-src ws://127.0.0.1:* wss://127.0.0.1:*;
```

### Forbidden Patterns
- ❌ `eval()` — blocked by CSP and ESLint rules
- ❌ `new Function()` — blocked by ESLint
- ❌ Remote script loading — blocked by CSP
- ❌ Direct Node.js access — sandboxed WebView
- ❌ `innerHTML` with user data — React prevents XSS

### Message Security
- All messages validated via type discriminators
- Only structured JSON objects accepted
- Origin validation on all incoming messages

## 3. Network Security

### WebSocket Transport
- Bound to `127.0.0.1` ONLY (hardcoded)
- Ephemeral port allocation (no hardcoded ports)
- Max 4 concurrent clients per server
- Non-localhost connections rejected with error

### WebRTC Transport
- DTLS encryption mandatory
- ICE candidates restricted to local network
- No TURN server (local-only communication)

## 4. Rust Native Bridge Security

### Code Safety
- `#![forbid(unsafe_code)]` in all crates
- All subprocesses managed via ProcessManager
- `kill_on_drop(true)` for all child processes

### Timeout Enforcement
- All ADB operations: 10-second timeout
- All subprocess waits: 30-second timeout
- Timeout kills process and returns error

### Input Sanitization
- Text input filtered to printable ASCII only
- Special characters removed before ADB injection
- Command arguments are never string-interpolated

## 5. Emergency Kill Switch

Accessible from:
- **UI**: Floating emergency stop button (double-click to confirm)
- **Command Palette**: `MirrorBridge: Emergency Stop`
- **Keyboard**: `Ctrl+Shift+Alt+K` (Cmd+Shift+Alt+K on Mac)

Actions:
1. All streaming sessions terminated
2. All input injection stopped
3. All WebSocket/WebRTC connections closed
4. Rust bridge processes killed
5. UI control state frozen
6. All rate limiters cleared
