# MirrorBridge

> Real-time Android device Mirroring streaming + control platform for VS Code-compatible IDEs.

[![Build](https://github.com/promise019/mirrorbridge-vscode/actions/workflows/build.yml/badge.svg)](https://github.com/promise019/mirrorbridge-vscode/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](https://opensource.org/licenses/MIT)

## Features

- 📱 **Real-time streaming** — H.264 hardware-accelerated video from Android devices
- 🎮 **Device control** — Touch, keyboard, and navigation input with opt-in safety
- 🔒 **Security first** — ExecutionGateway validates, rate-limits, and logs all actions
- 🖥️ **Multi-device** — Stream and control multiple Android devices simultaneously
- 🌐 **Cross-IDE** — Works in VS Code, VSCodium, Cursor, code-server, and more
- ⚡ **GPU accelerated** — WebGPU (primary) + WebGL (fallback) rendering
- 🛡️ **Emergency stop** — Global kill switch (Ctrl+Shift+Alt+K)

## Architecture

```
WebView UI (React)  ←→  Extension Host (TypeScript)  ←→  Rust Bridge (Tokio)  ←→  Android
     │                         │                              │
  WebCodecs              ExecutionGateway               ADB Adapter
  WebGPU/GL              ControlPlane                   MediaPipeline
                         StreamEngine
```

See [docs/architecture.md](docs/architecture.md) for full system design.

## Quick Start

### Prerequisites

- Node.js ≥ 20.0
- npm ≥ 10.0
- Rust stable (with `cargo`)
- Android SDK platform-tools (`adb`)

### Development

```bash
# Install dependencies
npm install

# Build everything
npm run build

# Build native bridge
npm run build:rust

# Launch extension (VS Code)
# Press F5 in the vscode-extension workspace
npm run dev:extension
```

### Project Structure

```
mirrorbridge/
├── apps/
│   ├── vscode-extension/    # VS Code extension host
│   └── webview-ui/          # React UI (WebView)
├── core/
│   ├── device-protocol/     # Message types
│   ├── stream-engine/       # Transport abstraction
│   ├── control-plane/       # Session orchestration
│   └── execution-gateway/   # Safety layer (CRITICAL)
├── native/
│   ├── bridge-rust/         # Tokio runtime + JSON-RPC
│   ├── adb-adapter/         # Device discovery
│   └── media-pipeline/      # Stream ingestion
├── adapters/                # Optional device adapters
├── shared/                  # Cross-package types + schemas
├── infra/                   # CI/CD + packaging
├── assets/                  # Device frame SVGs
└── docs/                    # Architecture + protocol + security
```

## Security

MirrorBridge enforces a strict security model:

- **No raw shell execution** — All commands are structured typed objects
- **ExecutionGateway** — Every action validated, rate-limited, and logged
- **Control opt-in** — Input injection requires explicit session activation
- **Localhost only** — WebSocket transport bound to 127.0.0.1
- **CSP enforced** — No eval, no remote scripts in WebView
- **Rust safety** — `#![forbid(unsafe_code)]` in all native crates

See [docs/security.md](docs/security.md) for the complete security model.

## License

MIT
