// ============================================================================
// MirrorBridge — Native Bridge Entry Point
// ============================================================================
// Async Tokio runtime serving as the native bridge between the VS Code
// Extension Host and Android devices. Communicates via JSON-RPC 2.0 over
// stdio (stdin/stdout).
//
// SAFETY: #![forbid(unsafe_code)] is enforced via Cargo.toml lints
// ============================================================================

mod rpc;
mod process_manager;

use std::io::{self, BufRead, Write};
use tokio::sync::mpsc;
use tracing::{info, error, warn};
use tracing_subscriber::{fmt, EnvFilter};

use crate::rpc::{RpcDispatcher, JsonRpcRequest, JsonRpcResponse};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Initialize structured logging (JSON format to stderr, not stdout)
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .json()
        .with_writer(io::stderr)
        .init();

    info!(
        version = env!("CARGO_PKG_VERSION"),
        "MirrorBridge native bridge starting"
    );

    // Create RPC dispatcher
    let dispatcher = RpcDispatcher::new().await?;

    // Channel for outgoing responses (written to stdout)
    let (tx, mut rx) = mpsc::channel::<String>(256);

    // Spawn stdout writer task
    let writer_handle = tokio::spawn(async move {
        let mut stdout = io::stdout().lock();
        while let Some(line) = rx.recv().await {
            if let Err(e) = writeln!(stdout, "{}", line) {
                error!(error = %e, "Failed to write to stdout");
                break;
            }
            if let Err(e) = stdout.flush() {
                error!(error = %e, "Failed to flush stdout");
                break;
            }
        }
    });

    // Spawn graceful shutdown handler
    let shutdown_tx = tx.clone();
    let shutdown_handle = tokio::spawn(async move {
        tokio::signal::ctrl_c().await.ok();
        warn!("Received shutdown signal");
        // Send shutdown notification
        let notification = serde_json::json!({
            "jsonrpc": "2.0",
            "method": "system.shutdown",
            "params": {}
        });
        let _ = shutdown_tx.send(notification.to_string()).await;
    });

    // Main stdin read loop (blocking read on separate thread)
    let stdin_tx = tx.clone();
    let dispatcher_clone = dispatcher.clone();

    let stdin_handle = tokio::task::spawn_blocking(move || {
        let stdin = io::stdin().lock();
        for line in stdin.lines() {
            match line {
                Ok(line) if line.trim().is_empty() => continue,
                Ok(line) => {
                    let tx = stdin_tx.clone();
                    let dispatcher = dispatcher_clone.clone();

                    // Parse and dispatch in async context
                    tokio::runtime::Handle::current().spawn(async move {
                        let response = match serde_json::from_str::<JsonRpcRequest>(&line) {
                            Ok(request) => dispatcher.dispatch(request).await,
                            Err(e) => JsonRpcResponse::error(
                                0,
                                -32700,
                                format!("Parse error: {}", e),
                            ),
                        };

                        let json = serde_json::to_string(&response)
                            .unwrap_or_else(|e| {
                                format!(
                                    r#"{{"jsonrpc":"2.0","id":0,"error":{{"code":-32603,"message":"Serialization error: {}"}}}}"#,
                                    e
                                )
                            });

                        if let Err(e) = tx.send(json).await {
                            error!(error = %e, "Failed to send response");
                        }
                    });
                }
                Err(e) => {
                    error!(error = %e, "Failed to read from stdin");
                    break;
                }
            }
        }
    });

    // Wait for stdin to close or shutdown signal
    tokio::select! {
        _ = stdin_handle => {
            info!("stdin closed, shutting down");
        }
        _ = shutdown_handle => {
            info!("Shutdown signal received");
        }
    }

    // Cleanup
    drop(tx);
    writer_handle.await.ok();
    dispatcher.shutdown().await;

    info!("MirrorBridge native bridge stopped");
    Ok(())
}
