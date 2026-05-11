# MirrorBridge — Adapter Stubs

This directory contains device adapter implementations.

## Adapters

### android-native/ (Future)
Direct Android device adapter bypassing ADB for lower latency.
Will use Android's native streaming APIs via USB accessory mode.

### scrcpy-wrapper/ (Optional Legacy)
Compatibility adapter wrapping scrcpy for environments where
the native media pipeline is not available.

> **Note**: scrcpy is NOT a core dependency. It is an optional
> fallback adapter only.
