// ============================================================================
// MirrorBridge — ADB Adapter
// ============================================================================
// Async device discovery and management via ADB protocol.
// Uses structured commands — NO raw shell string execution.
//
// Future: Replace ADB subprocess calls with droidrun-adb pure protocol.
// Current: Uses ADB CLI as bootstrap with strict timeout + validation.
// ============================================================================

mod device;

pub use device::{DeviceInfo, DeviceManager};
