// ============================================================================
// MirrorBridge — scrcpy Wrapper Adapter (OPTIONAL)
// ============================================================================
// Legacy compatibility adapter that wraps scrcpy for H.264 streaming.
// This is NOT a core dependency — it exists only as a fallback for
// environments where the native media pipeline is unavailable.
// ============================================================================

// TODO: Implement scrcpy adapter when needed
// This adapter would:
// 1. Spawn scrcpy in headless mode with --no-window
// 2. Capture H.264 stream from scrcpy's output
// 3. Forward to WebSocket server for WebView consumption
// 4. Provide structured input commands via scrcpy's control socket

export const ADAPTER_NAME = 'scrcpy-wrapper';
export const IS_OPTIONAL = true;
