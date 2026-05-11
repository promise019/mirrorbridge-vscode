#!/bin/bash
# ============================================================================
# MirrorBridge — Release Packaging Script
# ============================================================================
# Builds and packages the extension with bundled native binaries
# for all supported platforms.
# ============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
EXT_DIR="$ROOT_DIR/apps/vscode-extension"
NATIVE_DIR="$ROOT_DIR/native"
BIN_DIR="$EXT_DIR/binaries"

echo "╔══════════════════════════════════════╗"
echo "║  MirrorBridge Release Build          ║"
echo "╚══════════════════════════════════════╝"

# ── Step 1: Build TypeScript ───────────────────────────────────────────
echo ""
echo "▸ Building TypeScript packages..."
cd "$ROOT_DIR"
pnpm install --frozen-lockfile
pnpm build

# ── Step 2: Build Rust (current platform) ──────────────────────────────
echo ""
echo "▸ Building Rust native bridge..."
cd "$NATIVE_DIR"
cargo build --release

# ── Step 3: Copy binary ───────────────────────────────────────────────
echo ""
echo "▸ Copying native binary..."

PLATFORM="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"

case "$PLATFORM" in
  linux)   TARGET_DIR="$BIN_DIR/linux-$ARCH" ;;
  darwin)  TARGET_DIR="$BIN_DIR/darwin-$ARCH" ;;
  *)       echo "Unsupported platform: $PLATFORM"; exit 1 ;;
esac

mkdir -p "$TARGET_DIR"
cp "$NATIVE_DIR/target/release/mirrorbridge-bridge" "$TARGET_DIR/"
chmod +x "$TARGET_DIR/mirrorbridge-bridge"
echo "  → Copied to $TARGET_DIR/"

# ── Step 4: Package VSIX ──────────────────────────────────────────────
echo ""
echo "▸ Packaging VSIX..."
cd "$EXT_DIR"
npx @vscode/vsce package --no-dependencies

echo ""
echo "✅ Release build complete!"
echo "  VSIX: $(ls "$EXT_DIR"/*.vsix 2>/dev/null || echo 'not found')"
