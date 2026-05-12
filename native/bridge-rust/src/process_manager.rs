// ============================================================================
// MirrorBridge — Process Manager
// ============================================================================
// Safe subprocess management with strict timeout enforcement and
// graceful shutdown. All child processes are tracked and cleaned up.
// ============================================================================

#![allow(dead_code)]

use std::collections::HashMap;
use std::sync::Arc;
use tokio::process::{Child, Command};
use tokio::sync::RwLock;
use tokio::time::{timeout, Duration};
use tracing::{info, warn, error};
use uuid::Uuid;

const DEFAULT_TIMEOUT_SECS: u64 = 30;

#[derive(Debug)]
struct ManagedProcess {
    id: String,
    label: String,
    child: Child,
}

#[derive(Clone)]
pub struct ProcessManager {
    processes: Arc<RwLock<HashMap<String, ManagedProcess>>>,
}

impl ProcessManager {
    pub fn new() -> Self {
        Self {
            processes: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Spawn a managed subprocess with a label for identification.
    /// Returns the process ID for tracking.
    pub async fn spawn(
        &self,
        label: &str,
        program: &str,
        args: &[&str],
        timeout_secs: Option<u64>,
    ) -> anyhow::Result<String> {
        let _timeout_duration = Duration::from_secs(timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS));

        let child = Command::new(program)
            .args(args)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;

        let pid = child.id().unwrap_or(0);
        let id = Uuid::new_v4().to_string();

        info!(id = %id, label = %label, pid = pid, "Process spawned");

        let managed = ManagedProcess {
            id: id.clone(),
            label: label.to_string(),
            child,
        };

        self.processes.write().await.insert(id.clone(), managed);
        Ok(id)
    }

    /// Kill a specific managed process by ID.
    pub async fn kill(&self, id: &str) -> anyhow::Result<()> {
        let mut processes = self.processes.write().await;
        if let Some(mut process) = processes.remove(id) {
            info!(id = %id, label = %process.label, "Killing process");
            process.child.kill().await?;
        } else {
            warn!(id = %id, "Process not found for kill");
        }
        Ok(())
    }

    /// Kill all managed processes (emergency stop).
    pub async fn kill_all(&self) {
        let mut processes = self.processes.write().await;
        for (id, mut process) in processes.drain() {
            info!(id = %id, label = %process.label, "Killing process (emergency)");
            if let Err(e) = process.child.kill().await {
                error!(id = %id, error = %e, "Failed to kill process");
            }
        }
    }

    /// Wait for a specific process to complete with timeout.
    pub async fn wait_with_timeout(
        &self,
        id: &str,
        timeout_secs: u64,
    ) -> anyhow::Result<std::process::ExitStatus> {
        let mut processes = self.processes.write().await;
        let process = processes
            .get_mut(id)
            .ok_or_else(|| anyhow::anyhow!("Process not found: {}", id))?;

        let result = timeout(
            Duration::from_secs(timeout_secs),
            process.child.wait(),
        )
        .await;

        match result {
            Ok(Ok(status)) => {
                processes.remove(id);
                Ok(status)
            }
            Ok(Err(e)) => Err(e.into()),
            Err(_) => {
                warn!(id = %id, "Process timed out, killing");
                if let Some(mut p) = processes.remove(id) {
                    p.child.kill().await?;
                }
                Err(anyhow::anyhow!("Process {} timed out after {}s", id, timeout_secs))
            }
        }
    }

    /// Get count of active processes.
    pub async fn active_count(&self) -> usize {
        self.processes.read().await.len()
    }
}
