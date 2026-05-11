// ============================================================================
// MirrorBridge — Media Pipeline
// ============================================================================
// Stream ingestion layer providing WebSocket transport for H.264 streams.
// WebRTC transport will be added as the primary path.
//
// Security: WebSocket server binds to 127.0.0.1 ONLY.
// ============================================================================

pub mod ws_server;

pub use ws_server::WebSocketStreamServer;
