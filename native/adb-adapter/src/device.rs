// ============================================================================
// MirrorBridge — Device Manager
// ============================================================================
// Manages Android device discovery, info extraction, and input commands.
// All ADB interactions use structured subprocess calls with strict timeouts.
// ============================================================================

use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio::process::Command;
use tokio::time::timeout;
use tracing::{info, instrument};

const ADB_TIMEOUT_SECS: u64 = 15;
const ADB_PROP_TIMEOUT_SECS: u64 = 3;

// ─── Device Info ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceInfo {
    pub id: String,
    pub model: String,
    pub manufacturer: String,
    pub api_level: u32,
    pub screen_width: u32,
    pub screen_height: u32,
    pub density: u32,
    pub connection_type: String,
    pub state: String,
}

// ─── Device Manager ─────────────────────────────────────────────────────────

#[derive(Clone)]
pub struct DeviceManager {
    adb_path: String,
}

impl DeviceManager {
    pub async fn new() -> anyhow::Result<Self> {
        let adb_path = Self::find_adb().await?;
        info!(adb_path = %adb_path, "ADB adapter initialized");
        Ok(Self { adb_path })
    }

    /// List all connected devices
    #[instrument(skip(self))]
    pub async fn list_devices(&self) -> anyhow::Result<Vec<DeviceInfo>> {
        let output = self.run_adb(&["devices", "-l"]).await?;
        let mut tasks = Vec::new();

        for line in output.lines().skip(1) {
            let line = line.trim();
            if line.is_empty() || line.starts_with('*') {
                continue;
            }

            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 2 {
                continue;
            }

            let serial = parts[0].to_string();
            let state = parts[1].to_string();

            if state != "device" {
                continue;
            }

            // Extract model from the line as fallback
            let fallback_model = parts
                .iter()
                .find(|p| p.starts_with("model:"))
                .map(|p| p.strip_prefix("model:").unwrap_or("Unknown"))
                .unwrap_or("Unknown")
                .to_string();

            let self_clone = self.clone();
            tasks.push(tokio::spawn(async move {
                self_clone.get_device_info(&serial).await.unwrap_or(DeviceInfo {
                    id: serial.clone(),
                    model: fallback_model,
                    manufacturer: "Unknown".to_string(),
                    api_level: 0,
                    screen_width: 0,
                    screen_height: 0,
                    density: 0,
                    connection_type: if serial.contains(':') {
                        "wifi".to_string()
                    } else {
                        "usb".to_string()
                    },
                    state: "online".to_string(),
                })
            }));
        }

        let mut devices = Vec::new();
        for task in tasks {
            if let Ok(info) = task.await {
                devices.push(info);
            }
        }

        info!(count = devices.len(), "Devices listed");
        Ok(devices)
    }

    /// Fast count of connected devices
    pub async fn get_device_count(&self) -> anyhow::Result<usize> {
        let output = self.run_adb(&["devices"]).await?;
        let count = output
            .lines()
            .skip(1)
            .filter(|l| {
                let l = l.trim();
                !l.is_empty() && !l.starts_with('*') && l.contains("device")
            })
            .count();
        Ok(count)
    }

    /// Get detailed device info
    #[instrument(skip(self))]
    pub async fn get_device_info(&self, device_id: &str) -> anyhow::Result<DeviceInfo> {
        let model = self
            .get_prop(device_id, "ro.product.model")
            .await
            .unwrap_or_else(|_| "Unknown".to_string());
        let manufacturer = self
            .get_prop(device_id, "ro.product.manufacturer")
            .await
            .unwrap_or_else(|_| "Unknown".to_string());
        let api_str = self
            .get_prop(device_id, "ro.build.version.sdk")
            .await
            .unwrap_or_else(|_| "0".to_string());
        let api_level = api_str.trim().parse::<u32>().unwrap_or(0);

        // Get screen size
        let (width, height) = self.get_screen_size(device_id).await.unwrap_or((1080, 1920));
        let density = self.get_density(device_id).await.unwrap_or(420);

        let connection_type = if device_id.contains(':') {
            "wifi".to_string()
        } else {
            "usb".to_string()
        };

        Ok(DeviceInfo {
            id: device_id.to_string(),
            model,
            manufacturer,
            api_level,
            screen_width: width,
            screen_height: height,
            density,
            connection_type,
            state: "online".to_string(),
        })
    }

    /// Send a tap input to the device
    #[instrument(skip(self))]
    pub async fn input_tap(&self, device_id: &str, x: u32, y: u32) -> anyhow::Result<()> {
        self.run_adb_device(device_id, &["shell", "input", "tap", &x.to_string(), &y.to_string()])
            .await?;
        Ok(())
    }

    /// Send a swipe input to the device
    #[instrument(skip(self))]
    pub async fn input_swipe(
        &self,
        device_id: &str,
        x1: u32,
        y1: u32,
        x2: u32,
        y2: u32,
        duration_ms: u32,
    ) -> anyhow::Result<()> {
        self.run_adb_device(
            device_id,
            &[
                "shell",
                "input",
                "swipe",
                &x1.to_string(),
                &y1.to_string(),
                &x2.to_string(),
                &y2.to_string(),
                &duration_ms.to_string(),
            ],
        )
        .await?;
        Ok(())
    }

    /// Send a keyevent to the device
    #[instrument(skip(self))]
    pub async fn input_key(&self, device_id: &str, keycode: u32) -> anyhow::Result<()> {
        self.run_adb_device(
            device_id,
            &["shell", "input", "keyevent", &keycode.to_string()],
        )
        .await?;
        Ok(())
    }

    /// Send text input to the device
    #[instrument(skip(self))]
    pub async fn input_text(&self, device_id: &str, text: &str) -> anyhow::Result<()> {
        // Sanitize text: only allow printable ASCII to prevent injection
        let sanitized: String = text
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == ' ' || *c == '.' || *c == '-' || *c == '_')
            .collect();

        if sanitized.is_empty() {
            return Err(anyhow::anyhow!("Text contains no valid characters"));
        }

        // Replace spaces with %s for ADB input
        let adb_text = sanitized.replace(' ', "%s");
        self.run_adb_device(device_id, &["shell", "input", "text", &adb_text])
            .await?;
        Ok(())
    }

    /// Shutdown the device manager
    pub async fn shutdown(&self) {
        info!("DeviceManager shutting down");
    }

    // ─── Private Helpers ────────────────────────────────────────────────

    async fn find_adb() -> anyhow::Result<String> {
        // Try common locations
        for path in &["adb", "/usr/bin/adb", "/usr/local/bin/adb"] {
            if let Ok(output) = Command::new(path).arg("version").output().await {
                if output.status.success() {
                    return Ok(path.to_string());
                }
            }
        }

        // Try ANDROID_HOME
        if let Ok(android_home) = std::env::var("ANDROID_HOME") {
            let path = format!("{}/platform-tools/adb", android_home);
            if let Ok(output) = Command::new(&path).arg("version").output().await {
                if output.status.success() {
                    return Ok(path);
                }
            }
        }

        Err(anyhow::anyhow!(
            "ADB not found. Please install Android SDK platform-tools."
        ))
    }

    async fn get_prop(&self, device_id: &str, prop: &str) -> anyhow::Result<String> {
        let output = self
            .run_adb_device_with_timeout(device_id, &["shell", "getprop", prop], ADB_PROP_TIMEOUT_SECS)
            .await?;
        Ok(output.trim().to_string())
    }

    async fn get_screen_size(&self, device_id: &str) -> anyhow::Result<(u32, u32)> {
        let output = self
            .run_adb_device(device_id, &["shell", "wm", "size"])
            .await?;
        // Parse "Physical size: 1080x1920"
        let size_str = output
            .split(':')
            .nth(1)
            .ok_or_else(|| anyhow::anyhow!("Failed to parse screen size"))?
            .trim();
        let parts: Vec<&str> = size_str.split('x').collect();
        if parts.len() != 2 {
            return Err(anyhow::anyhow!("Invalid screen size format"));
        }
        let w = parts[0].trim().parse::<u32>()?;
        let h = parts[1].trim().parse::<u32>()?;
        Ok((w, h))
    }

    async fn get_density(&self, device_id: &str) -> anyhow::Result<u32> {
        let output = self
            .run_adb_device(device_id, &["shell", "wm", "density"])
            .await?;
        // Parse "Physical density: 420"
        let density_str = output
            .split(':')
            .nth(1)
            .ok_or_else(|| anyhow::anyhow!("Failed to parse density"))?
            .trim();
        let density = density_str.parse::<u32>()?;
        Ok(density)
    }

    async fn run_adb(&self, args: &[&str]) -> anyhow::Result<String> {
        let data = self.run_adb_raw(args).await?;
        Ok(String::from_utf8_lossy(&data).to_string())
    }

    pub async fn run_adb_raw(&self, args: &[&str]) -> anyhow::Result<Vec<u8>> {
        self.run_adb_raw_with_timeout(args, ADB_TIMEOUT_SECS).await
    }

    pub async fn run_adb_raw_with_timeout(&self, args: &[&str], timeout_secs: u64) -> anyhow::Result<Vec<u8>> {
        let result = timeout(Duration::from_secs(timeout_secs), async {
            let output = Command::new(&self.adb_path)
                .args(args)
                .output()
                .await?;

            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(anyhow::anyhow!("ADB command failed: {}", stderr));
            }

            Ok(output.stdout)
        })
        .await;

        match result {
            Ok(r) => r,
            Err(_) => Err(anyhow::anyhow!(
                "ADB command timed out after {}s",
                timeout_secs
            )),
        }
    }

    pub async fn run_adb_device_raw(&self, device_id: &str, args: &[&str]) -> anyhow::Result<Vec<u8>> {
        self.run_adb_device_raw_with_timeout(device_id, args, ADB_TIMEOUT_SECS).await
    }

    pub async fn run_adb_device_raw_with_timeout(&self, device_id: &str, args: &[&str], timeout_secs: u64) -> anyhow::Result<Vec<u8>> {
        let mut full_args = vec!["-s", device_id];
        full_args.extend_from_slice(args);
        self.run_adb_raw_with_timeout(&full_args, timeout_secs).await
    }

    pub async fn run_adb_device(&self, device_id: &str, args: &[&str]) -> anyhow::Result<String> {
        self.run_adb_device_with_timeout(device_id, args, ADB_TIMEOUT_SECS).await
    }

    pub async fn run_adb_device_with_timeout(&self, device_id: &str, args: &[&str], timeout_secs: u64) -> anyhow::Result<String> {
        let data = self.run_adb_device_raw_with_timeout(device_id, args, timeout_secs).await?;
        Ok(String::from_utf8_lossy(&data).to_string())
    }
}
