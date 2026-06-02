// ============================================================================
// MirrorBridge — JSON-RPC 2.0 Dispatcher
// ============================================================================
// Routes incoming JSON-RPC requests to the appropriate handler methods.
// All methods are async and non-blocking.
// ============================================================================

use std::sync::Arc;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;
use tracing::{info, warn, error, instrument};

use mirrorbridge_adb::DeviceManager;
use mirrorbridge_media::WebSocketStreamServer;

// ─── JSON-RPC Types ─────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    pub id: u64,
    pub method: String,
    #[serde(default)]
    pub params: serde_json::Value,
}

#[derive(Debug, Serialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: String,
    pub id: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize)]
pub struct JsonRpcError {
    pub code: i32,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
}

impl JsonRpcResponse {
    pub fn success(id: u64, result: serde_json::Value) -> Self {
        Self {
            jsonrpc: "2.0".to_string(),
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn error(id: u64, code: i32, message: String) -> Self {
        Self {
            jsonrpc: "2.0".to_string(),
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message,
                data: None,
            }),
        }
    }
}

// ─── Dispatcher State ───────────────────────────────────────────────────────

struct DispatcherState {
    device_manager: DeviceManager,
    active_server: Option<WebSocketStreamServer>,
    active: bool,
}

// ─── RPC Dispatcher ─────────────────────────────────────────────────────────

#[derive(Clone)]
pub struct RpcDispatcher {
    state: Arc<RwLock<DispatcherState>>,
}

impl RpcDispatcher {
    pub async fn new() -> anyhow::Result<Self> {
        let device_manager = DeviceManager::new().await?;

        Ok(Self {
            state: Arc::new(RwLock::new(DispatcherState {
                device_manager,
                active_server: None,
                active: true,
            })),
        })
    }

    #[instrument(skip(self), fields(method = %request.method, id = request.id))]
    pub async fn dispatch(&self, request: JsonRpcRequest) -> JsonRpcResponse {
        // Validate JSON-RPC version
        if request.jsonrpc != "2.0" {
            return JsonRpcResponse::error(
                request.id,
                -32600,
                "Invalid JSON-RPC version".to_string(),
            );
        }

        // Check if system is active
        {
            let state = self.state.read().await;
            if !state.active && request.method != "system.status" {
                return JsonRpcResponse::error(
                    request.id,
                    -32002,
                    "System is shut down".to_string(),
                );
            }
        }

        // Route to handler
        match request.method.as_str() {
            "device.list" => self.handle_device_list(request.id).await,
            "device.info" => self.handle_device_info(request.id, request.params).await,
            "input.tap" => self.handle_input_tap(request.id, request.params).await,
            "input.swipe" => self.handle_input_swipe(request.id, request.params).await,
            "input.key" => self.handle_input_key(request.id, request.params).await,
            "input.text" => self.handle_input_text(request.id, request.params).await,
            "stream.start" => self.handle_stream_start(request.id, request.params).await,
            "stream.stop" => self.handle_stream_stop(request.id, request.params).await,
            "system.status" => self.handle_system_status(request.id).await,
            "system.shutdown" => self.handle_system_shutdown(request.id).await,
            _ => {
                warn!(method = %request.method, "Unknown method");
                JsonRpcResponse::error(
                    request.id,
                    -32601,
                    format!("Method not found: {}", request.method),
                )
            }
        }
    }

    pub async fn shutdown(&self) {
        let mut state = self.state.write().await;
        state.active = false;
        if let Some(server) = state.active_server.take() {
            server.shutdown().await;
        }
        state.device_manager.shutdown().await;
        info!("RPC dispatcher shut down");
    }

    // ─── Handler Methods ────────────────────────────────────────────────

    async fn handle_device_list(&self, id: u64) -> JsonRpcResponse {
        let device_manager = self.state.read().await.device_manager.clone();
        match device_manager.list_devices().await {
            Ok(devices) => {
                let json = serde_json::to_value(&devices)
                    .unwrap_or_else(|_| serde_json::json!([]));
                JsonRpcResponse::success(id, json)
            }
            Err(e) => JsonRpcResponse::error(id, -32000, format!("Device error: {}", e)),
        }
    }

    async fn handle_device_info(&self, id: u64, params: serde_json::Value) -> JsonRpcResponse {
        let device_id = match params.get("deviceId").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => {
                return JsonRpcResponse::error(
                    id,
                    -32602,
                    "Missing required parameter: deviceId".to_string(),
                )
            }
        };

        let device_manager = self.state.read().await.device_manager.clone();
        match device_manager.get_device_info(&device_id).await {
            Ok(info) => {
                let json = serde_json::to_value(&info)
                    .unwrap_or_else(|_| serde_json::json!(null));
                JsonRpcResponse::success(id, json)
            }
            Err(e) => JsonRpcResponse::error(id, -32000, format!("Device error: {}", e)),
        }
    }

    async fn handle_input_tap(&self, id: u64, params: serde_json::Value) -> JsonRpcResponse {
        let device_id = match params.get("deviceId").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => return JsonRpcResponse::error(id, -32602, "Missing deviceId".to_string()),
        };
        let x = match params.get("x").and_then(|v| v.as_f64()) {
            Some(x) => x as u32,
            None => return JsonRpcResponse::error(id, -32602, "Missing x coordinate".to_string()),
        };
        let y = match params.get("y").and_then(|v| v.as_f64()) {
            Some(y) => y as u32,
            None => return JsonRpcResponse::error(id, -32602, "Missing y coordinate".to_string()),
        };

        let device_manager = self.state.read().await.device_manager.clone();
        match device_manager.input_tap(&device_id, x, y).await {
            Ok(()) => JsonRpcResponse::success(id, serde_json::json!({ "ok": true })),
            Err(e) => JsonRpcResponse::error(id, -32000, format!("Input error: {}", e)),
        }
    }

    async fn handle_input_swipe(&self, id: u64, params: serde_json::Value) -> JsonRpcResponse {
        let device_id = match params.get("deviceId").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => return JsonRpcResponse::error(id, -32602, "Missing deviceId".to_string()),
        };
        let x1 = params.get("x1").and_then(|v| v.as_f64()).unwrap_or(0.0) as u32;
        let y1 = params.get("y1").and_then(|v| v.as_f64()).unwrap_or(0.0) as u32;
        let x2 = params.get("x2").and_then(|v| v.as_f64()).unwrap_or(0.0) as u32;
        let y2 = params.get("y2").and_then(|v| v.as_f64()).unwrap_or(0.0) as u32;
        let duration_ms = params.get("durationMs").and_then(|v| v.as_u64()).unwrap_or(300);

        let device_manager = self.state.read().await.device_manager.clone();
        match device_manager
            .input_swipe(&device_id, x1, y1, x2, y2, duration_ms as u32)
            .await
        {
            Ok(()) => JsonRpcResponse::success(id, serde_json::json!({ "ok": true })),
            Err(e) => JsonRpcResponse::error(id, -32000, format!("Input error: {}", e)),
        }
    }

    async fn handle_input_key(&self, id: u64, params: serde_json::Value) -> JsonRpcResponse {
        let device_id = match params.get("deviceId").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => return JsonRpcResponse::error(id, -32602, "Missing deviceId".to_string()),
        };
        let keycode = match params.get("keycode").and_then(|v| v.as_u64()) {
            Some(k) => k as u32,
            None => return JsonRpcResponse::error(id, -32602, "Missing keycode".to_string()),
        };

        let device_manager = self.state.read().await.device_manager.clone();
        match device_manager.input_key(&device_id, keycode).await {
            Ok(()) => JsonRpcResponse::success(id, serde_json::json!({ "ok": true })),
            Err(e) => JsonRpcResponse::error(id, -32000, format!("Input error: {}", e)),
        }
    }

    async fn handle_input_text(&self, id: u64, params: serde_json::Value) -> JsonRpcResponse {
        let device_id = match params.get("deviceId").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => return JsonRpcResponse::error(id, -32602, "Missing deviceId".to_string()),
        };
        let text = match params.get("text").and_then(|v| v.as_str()) {
            Some(t) => t.to_string(),
            None => return JsonRpcResponse::error(id, -32602, "Missing text".to_string()),
        };

        let device_manager = self.state.read().await.device_manager.clone();
        match device_manager.input_text(&device_id, &text).await {
            Ok(()) => JsonRpcResponse::success(id, serde_json::json!({ "ok": true })),
            Err(e) => JsonRpcResponse::error(id, -32000, format!("Input error: {}", e)),
        }
    }

    async fn handle_stream_start(&self, id: u64, params: serde_json::Value) -> JsonRpcResponse {
        let device_id = match params.get("deviceId").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => return JsonRpcResponse::error(id, -32602, "Missing deviceId".to_string()),
        };

        let (server, url, addr) = {
            let mut state = self.state.write().await;

            // Stop existing server if any
            if let Some(server) = state.active_server.take() {
                server.shutdown().await;
            }

            let server = match WebSocketStreamServer::start().await {
                Ok(s) => s,
                Err(e) => {
                    error!(error = %e, "Failed to start stream server");
                    return JsonRpcResponse::error(id, -32001, format!("Stream server error: {}", e));
                }
            };
            let url = server.url().await;
            let addr = server.addr().await;

            state.active_server = Some(server.clone());
            (server, url, addr)
        };

        // Keep reference
        let capture_server = server.clone();
        let capture_adb = {
            let state = self.state.read().await;
            state.device_manager.clone()
        };
        let capture_device = device_id.clone();

        // Spawn capture loop (PNG fallback)
        tokio::spawn(async move {
            info!(device = %capture_device, "Starting screenshot capture loop (Ironclad mode)");
            let start_time = tokio::time::Instant::now();
            
            loop {
                let client_count = capture_server.client_count().await;
                
                // Only capture if someone is watching
                if client_count > 0 {
                    let capture_fut = capture_adb.run_adb_device_raw(&capture_device, &["shell", "screencap", "-p"]);
                    match tokio::time::timeout(tokio::time::Duration::from_secs(10), capture_fut).await {
                        Ok(Ok(data)) => {
                            if data.len() > 100 {
                                let _ = capture_server.send_frame(data);
                            }
                        }
                        Ok(Err(e)) => {
                            error!(error = %e, "Capture error");
                            break;
                        }
                        Err(_) => {
                            warn!("ADB capture timed out — skipping frame");
                        }
                    }
                }
                
                tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
                
                // IRONCLAD EXIT LOGIC:
                // 1. If we have a client, we NEVER exit.
                // 2. If we have NO client:
                //    - If we are in the first 60 seconds, we STAY ALIVE (waiting for connection).
                //    - If we are past 60 seconds AND the server is inactive, we EXIT.
                if client_count == 0 {
                    let is_active = capture_server.is_active().await;
                    let elapsed = start_time.elapsed().as_secs();
                    
                    if !is_active && elapsed > 60 {
                        info!("Capture loop shutting down after 60s idle period");
                        break;
                    }
                }
            }
        });

        JsonRpcResponse::success(
            id,
            serde_json::json!({
                "type": "websocket",
                "url": url.replace("127.0.0.1", "localhost"),
                "port": addr.port(),
                "status": "streaming"
            }),
        )
    }

    async fn handle_stream_stop(&self, id: u64, params: serde_json::Value) -> JsonRpcResponse {
        let _session_id = match params.get("sessionId").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => return JsonRpcResponse::error(id, -32602, "Missing sessionId".to_string()),
        };

        info!("Stopping stream via RPC");
        let mut state = self.state.write().await;
        if let Some(server) = state.active_server.take() {
            server.shutdown().await;
            JsonRpcResponse::success(id, serde_json::json!({ "ok": true, "stopped": true }))
        } else {
            JsonRpcResponse::success(id, serde_json::json!({ "ok": true, "stopped": false }))
        }
    }

    async fn handle_system_status(&self, id: u64) -> JsonRpcResponse {
        let device_manager = self.state.read().await.device_manager.clone();
        let device_count = device_manager
            .get_device_count()
            .await
            .unwrap_or(0);

        JsonRpcResponse::success(
            id,
            serde_json::json!({
                "bridgeConnected": true,
                "bridgeVersion": env!("CARGO_PKG_VERSION"),
                "activeSessions": 0,
                "connectedDevices": device_count,
                "uptime": 0,
                "memoryUsageMb": 0.0
            }),
        )
    }

    async fn handle_system_shutdown(&self, id: u64) -> JsonRpcResponse {
        info!("System shutdown requested via RPC");
        let mut state = self.state.write().await;
        state.active = false;
        JsonRpcResponse::success(id, serde_json::json!({ "ok": true }))
    }
}
