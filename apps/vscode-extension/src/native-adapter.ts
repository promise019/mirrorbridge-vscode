// ============================================================================
// MirrorBridge — Native Bridge Adapter
// ============================================================================
// Concrete implementation of DeviceAdapter that communicates with the
// Rust native bridge via BridgeManager.
// ============================================================================

import type {
  DeviceAdapter,
  DeviceAdapterFactory,
} from '@mirrorbridge/control-plane';
import type {
  DeviceInfo,
  StreamEndpoint,
  TransportType,
  ValidatedCommand,
} from '@mirrorbridge/types';
import type { BridgeManager } from './bridge-manager';

export class NativeBridgeAdapter implements DeviceAdapter {
  constructor(
    private readonly device: DeviceInfo,
    private readonly bridgeManager: BridgeManager,
  ) {}

  async sendCommand(validated: ValidatedCommand): Promise<void> {
    const { command } = validated;
    const deviceId = this.device.id;

    switch (command.type) {
      case 'DEVICE_INPUT':
        if (command.action === 'tap') {
          await this.bridgeManager.inputTap(deviceId, command.x, command.y);
        } else if (command.action === 'swipe') {
          await this.bridgeManager.inputSwipe(
            deviceId,
            command.x1,
            command.y1,
            command.x2,
            command.y2,
            command.durationMs,
          );
        }
        break;
      case 'NAVIGATION':
        if (command.action === 'back') {
          await this.bridgeManager.inputKey(deviceId, 4); // ADB KEYCODE_BACK
        } else if (command.action === 'home') {
          await this.bridgeManager.inputKey(deviceId, 3); // ADB KEYCODE_HOME
        }
        break;
      case 'CAPTURE':
        if (command.action === 'screenshot') {
          // Manual screenshot - for now we'll just log or trigger a one-off
          console.info('[NativeBridgeAdapter] Manual screenshot requested');
        }
        break;
      case 'DISPLAY':
        if (command.action === 'rotate') {
          console.info('[NativeBridgeAdapter] Rotation change requested');
          // For now we just acknowledge, actual orientation logic 
          // depends on device support for wm user-rotation
        }
        break;
      case 'KEYBOARD_INPUT':
        await this.bridgeManager.inputKey(deviceId, command.keycode);
        break;
      case 'TEXT_INPUT':
        await this.bridgeManager.inputText(deviceId, command.text);
        break;
      default:
        console.warn(`[NativeBridgeAdapter] Unhandled command type: ${command.type}`);
    }
  }

  async startStream(
    _sessionId: string,
    transport: TransportType,
  ): Promise<StreamEndpoint> {
    return this.bridgeManager.startStream(this.device.id, transport);
  }

  async stopStream(_sessionId: string): Promise<void> {
    console.info(`[NativeBridgeAdapter] Stopping stream for session ${_sessionId}`);
    await this.bridgeManager.stopStream(_sessionId);
  }

  async disconnect(): Promise<void> {
    console.info(`[NativeBridgeAdapter] Disconnecting from device ${this.device.id}`);
  }
}

export class NativeBridgeAdapterFactory implements DeviceAdapterFactory {
  constructor(private readonly bridgeManager: BridgeManager) {}

  async createAdapter(device: DeviceInfo): Promise<DeviceAdapter> {
    return new NativeBridgeAdapter(device, this.bridgeManager);
  }
}
