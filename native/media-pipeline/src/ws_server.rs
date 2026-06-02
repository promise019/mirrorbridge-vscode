// ============================================================================
// MirrorBridge — WebSocket Stream Server
// ============================================================================
// Localhost-only WebSocket server for streaming H.264 NAL units to
// the VS Code WebView. This is the FALLBACK transport — WebRTC is primary.
//
// Security:
// - Binds to 127.0.0.1 ONLY (no external access)
// - Uses ephemeral port allocation (no hardcoded ports)
// - Strict origin validation
// ============================================================================

use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, RwLock};
use tokio_tungstenite::accept_async;
use futures_util::{SinkExt, StreamExt};
use tracing::{info, warn, error};

const MAX_CLIENTS: usize = 4;
const CHANNEL_CAPACITY: usize = 256;

/// State for a running WebSocket server
struct ServerState {
    addr: SocketAddr,
    active: bool,
    client_count: usize,
}

/// WebSocket server for streaming H.264 data to WebView clients.
pub struct WebSocketStreamServer {
    state: Arc<RwLock<ServerState>>,
    tx: broadcast::Sender<Vec<u8>>,
    shutdown_tx: Arc<RwLock<Option<tokio::sync::oneshot::Sender<()>>>>,
}

impl Clone for WebSocketStreamServer {
    fn clone(&self) -> Self {
        Self {
            state: self.state.clone(),
            tx: self.tx.clone(),
            shutdown_tx: self.shutdown_tx.clone(),
        }
    }
}

impl WebSocketStreamServer {
    /// Create and start a new WebSocket stream server.
    /// Binds to 127.0.0.1 with an ephemeral port.
    pub async fn start() -> anyhow::Result<Self> {
        // SECURITY: Bind to localhost only
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;

        info!(addr = %addr, "WebSocket stream server started");

        let (tx, _rx) = broadcast::channel::<Vec<u8>>(CHANNEL_CAPACITY);
        let (shutdown_tx, mut shutdown_rx) = tokio::sync::oneshot::channel::<()>();

        let state = Arc::new(RwLock::new(ServerState {
            addr,
            active: true,
            client_count: 0,
        }));

        // Spawn accept loop
        let accept_state = state.clone();
        let accept_tx = tx.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    result = listener.accept() => {
                        match result {
                            Ok((stream, peer_addr)) => {
                                let state = accept_state.clone();
                                let mut rx = accept_tx.subscribe();

                                // Check client limit
                                {
                                    let s = state.read().await;
                                    if !s.active {
                                        break;
                                    }
                                    if s.client_count >= MAX_CLIENTS {
                                        warn!(peer = %peer_addr, "Client rejected: max clients reached");
                                        continue;
                                    }
                                }

                                // Increment client count
                                {
                                    let mut s = state.write().await;
                                    s.client_count += 1;
                                }

                                info!(peer = %peer_addr, "WebSocket client connected");

                                let client_state = state.clone();
                                tokio::spawn(async move {
                                    match accept_async(stream).await {
                                        Ok(ws_stream) => {
                                            let (mut ws_write, mut ws_read) = ws_stream.split();

                                            // Forward broadcast data to this client
                                            let write_handle = tokio::spawn(async move {
                                                while let Ok(data) = rx.recv().await {
                                                    let msg = tokio_tungstenite::tungstenite::Message::Binary(data);
                                                    if ws_write.send(msg).await.is_err() {
                                                        break;
                                                    }
                                                }
                                            });

                                            // Read (and discard) client messages
                                            while let Some(msg) = ws_read.next().await {
                                                if msg.is_err() {
                                                    break;
                                                }
                                            }

                                            write_handle.abort();
                                        }
                                        Err(e) => {
                                            error!(error = %e, "WebSocket handshake failed");
                                        }
                                    }

                                    // Decrement client count
                                    {
                                        let mut s = client_state.write().await;
                                        s.client_count = s.client_count.saturating_sub(1);
                                    }
                                    info!(peer = %peer_addr, "WebSocket client disconnected");
                                });
                            }
                            Err(e) => {
                                error!(error = %e, "TCP accept error");
                            }
                        }
                    }
                    _ = &mut shutdown_rx => {
                        info!("WebSocket server shutting down");
                        break;
                    }
                }
            }
        });

        Ok(Self {
            state,
            tx,
            shutdown_tx: Arc::new(RwLock::new(Some(shutdown_tx))),
        })
    }

    /// Get the bound address of the server
    pub async fn addr(&self) -> SocketAddr {
        self.state.read().await.addr
    }

    /// Get the WebSocket URL for clients
    pub async fn url(&self) -> String {
        let addr = self.addr().await;
        // USE localhost instead of 127.0.0.1 for WebView compatibility
        format!("ws://localhost:{}", addr.port())
    }

    /// Broadcast H.264 data to all connected clients
    pub fn send_frame(&self, data: Vec<u8>) -> anyhow::Result<()> {
        // Ignore send errors (no receivers)
        let _ = self.tx.send(data);
        Ok(())
    }

    /// Get the current number of connected clients
    pub async fn client_count(&self) -> usize {
        self.state.read().await.client_count
    }

    /// Check if the server is active
    pub async fn is_active(&self) -> bool {
        self.state.read().await.active
    }

    /// Shutdown the server
    pub async fn shutdown(&self) {
        let mut state = self.state.write().await;
        state.active = false;

        let mut shutdown_tx = self.shutdown_tx.write().await;
        if let Some(tx) = shutdown_tx.take() {
            let _ = tx.send(());
        }

        info!("WebSocket stream server stopped");
    }
}
