# MirrorBridge — Architecture

> Real-time Android device streaming + control platform for VS Code-compatible IDEs.

## System Overview

MirrorBridge is a distributed system composed of four primary layers:

```
┌─────────────────────────────────────────────────────────────┐
│                    WebView UI (React)                        │
│  ┌──────────┐  ┌───────────────┐  ┌──────────────────────┐  │
│  │ DevPanel  │  │ StreamViewport│  │ ControlBar           │  │
│  │ (devices) │  │ (WebCodecs +  │  │ (nav/volume/control) │  │
│  │           │  │  WebGPU/GL)   │  │                      │  │
│  └──────────┘  └───────────────┘  └──────────────────────┘  │
└──────────────────────┬──────────────────────────────────────┘
                       │ postMessage (JSON)
┌──────────────────────┴──────────────────────────────────────┐
│                Extension Host (TypeScript)                    │
│  ┌─────────────────┐  ┌────────────────┐  ┌──────────────┐  │
│  │ExecutionGateway  │  │ ControlPlane   │  │ StreamEngine │  │
│  │(validate/limit)  │  │ (sessions)     │  │ (transport)  │  │
│  └─────────────────┘  └────────────────┘  └──────────────┘  │
└──────────────────────┬──────────────────────────────────────┘
                       │ stdio JSON-RPC 2.0
┌──────────────────────┴──────────────────────────────────────┐
│                 Native Bridge (Rust/Tokio)                    │
│  ┌─────────────────┐  ┌────────────────┐  ┌──────────────┐  │
│  │ RPC Dispatcher   │  │ ADB Adapter    │  │MediaPipeline │  │
│  │ (JSON-RPC)       │  │ (discovery)    │  │ (WS/WebRTC)  │  │
│  └─────────────────┘  └────────────────┘  └──────────────┘  │
└──────────────────────┬──────────────────────────────────────┘
                       │ ADB wire protocol
                ┌──────┴──────┐
                │Android Device│
                │  (H.264 HW)  │
                └─────────────┘
```

## Data Flow

### Video Streaming (Primary — WebRTC)
1. Android HW encoder produces H.264 RTP stream
2. Rust media-pipeline acts as WebRTC peer
3. DTLS-encrypted transport to WebView
4. WebCodecs VideoDecoder → VideoFrame
5. WebGPU importExternalTexture → zero-copy render

### Video Streaming (Fallback — WebSocket)
1. ADB/scrcpy adapter produces raw H.264 NAL units
2. Rust bridge forwards via WebSocket (localhost:ephemeral)
3. WebView receives binary frames
4. WebCodecs decode → WebGL texture upload

### Control (Touch/Keyboard)
1. User interacts with canvas in WebView
2. React event handler creates structured DeviceCommand
3. postMessage → Extension Host
4. ExecutionGateway validates (schema + rate limit + control mode)
5. ControlPlane routes to device session
6. JSON-RPC → Rust bridge → ADB input command

## Security Model

See [security.md](./security.md) for full details.

- **ExecutionGateway**: All commands validated, rate-limited, logged
- **CSP**: no eval, no remote scripts, nonce-based
- **WebSocket**: localhost-only binding
- **WebRTC**: mandatory DTLS encryption
- **Rust**: `#![forbid(unsafe_code)]`, strict timeouts
- **Emergency Stop**: keyboard shortcut, UI button, command palette
