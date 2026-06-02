// ============================================================================
// MirrorBridge — Bridge Manager
// ============================================================================
// Manages the Rust native bridge process lifecycle: spawn, communicate,
// health monitoring, and auto-restart on crash.
// ============================================================================

import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import * as readline from 'readline';
import * as fs from 'fs';
import type {
  DeviceInfo,
  JsonRpcRequest,
  JsonRpcResponse,
  SystemStatus,
  StreamEndpoint,
} from '@mirrorbridge/types';

const RESTART_DELAY_MS = 2000;
const HEALTH_CHECK_INTERVAL_MS = 30000;
const MAX_RESTART_ATTEMPTS = 5;

interface PendingRequest {
  resolve: (value: JsonRpcResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class BridgeManager {
  private process: ChildProcess | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private restartAttempts = 0;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private isShuttingDown = false;
  private readonly context: vscode.ExtensionContext;

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────

  async start(): Promise<void> {
    if (this.process) {
      return; // Already running
    }

    const bridgePath = this.findBridgeBinary();
    console.info(`[BridgeManager] Starting bridge: ${bridgePath}`);

    this.process = spawn(bridgePath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        RUST_LOG: 'info',
      },
    });

    // Read stdout line by line (JSON-RPC responses)
    if (this.process.stdout) {
      const rl = readline.createInterface({
        input: this.process.stdout,
        crlfDelay: Infinity,
      });

      rl.on('line', (line: string) => {
        this.handleResponse(line);
      });
    }

    // Log stderr (structured logs from Rust)
    if (this.process.stderr) {
      const rl = readline.createInterface({
        input: this.process.stderr,
        crlfDelay: Infinity,
      });

      rl.on('line', (line: string) => {
        console.debug(`[Bridge] ${line}`);
      });
    }

    // Handle process exit
    this.process.on('exit', (code, signal) => {
      console.warn(
        `[BridgeManager] Bridge process exited: code=${code} signal=${signal}`,
      );
      this.process = null;
      this.rejectAllPending('Bridge process exited');

      if (!this.isShuttingDown && this.restartAttempts < MAX_RESTART_ATTEMPTS) {
        this.restartAttempts++;
        console.info(
          `[BridgeManager] Restarting (attempt ${this.restartAttempts}/${MAX_RESTART_ATTEMPTS})...`,
        );
        setTimeout(() => {
          this.start().catch(console.error);
        }, RESTART_DELAY_MS);
      }
    });

    this.process.on('error', (err) => {
      console.error('[BridgeManager] Bridge process error:', err);
    });

    // Start health checks
    this.startHealthChecks();
    this.restartAttempts = 0;
  }

  shutdown(): void {
    this.isShuttingDown = true;

    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }

    if (this.process) {
      // Send shutdown command
      this.sendRequest('system.shutdown', {}).catch(() => { });

      // Force kill after timeout
      const pid = this.process.pid;
      setTimeout(() => {
        if (this.process && this.process.pid === pid) {
          this.process.kill('SIGKILL');
        }
      }, 3000);

      this.process.kill('SIGTERM');
      this.process = null;
    }

    this.rejectAllPending('Bridge shutting down');
  }

  // ── RPC Interface ─────────────────────────────────────────────────────

  async listDevices(): Promise<DeviceInfo[]> {
    const response = await this.sendRequest('device.list', {});
    if (response.error) {
      throw new Error(response.error.message);
    }
    return (response.result as DeviceInfo[]) ?? [];
  }

  async getDeviceInfo(deviceId: string): Promise<DeviceInfo> {
    const response = await this.sendRequest('device.info', { deviceId });
    if (response.error) {
      throw new Error(response.error.message);
    }
    return response.result as DeviceInfo;
  }

  async inputTap(
    deviceId: string,
    x: number,
    y: number,
  ): Promise<void> {
    const response = await this.sendRequest('input.tap', { deviceId, x, y });
    if (response.error) {
      throw new Error(response.error.message);
    }
  }
  async startStream(
    deviceId: string,
    transport: 'websocket' | 'webrtc' = 'websocket',
  ): Promise<StreamEndpoint> {
    const response = await this.sendRequest('stream.start', {
      deviceId,
      transport,
    });
    if (response.error) {
      throw new Error(response.error.message);
    }
    return response.result as StreamEndpoint;
  }

  async stopStream(sessionId: string): Promise<void> {
    const response = await this.sendRequest('stream.stop', { sessionId });
    if (response.error) {
      throw new Error(response.error.message);
    }
  }

  async inputSwipe(
    deviceId: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
  ): Promise<void> {
    const response = await this.sendRequest('input.swipe', {
      deviceId,
      x1,
      y1,
      x2,
      y2,
      durationMs,
    });
    if (response.error) {
      throw new Error(response.error.message);
    }
  }

  async inputKey(deviceId: string, keycode: number): Promise<void> {
    const response = await this.sendRequest('input.key', { deviceId, keycode });
    if (response.error) {
      throw new Error(response.error.message);
    }
  }

  async inputText(deviceId: string, text: string): Promise<void> {
    const response = await this.sendRequest('input.text', { deviceId, text });
    if (response.error) {
      throw new Error(response.error.message);
    }
  }

  async getSystemStatus(): Promise<SystemStatus> {
    const response = await this.sendRequest('system.status', {});
    if (response.error) {
      throw new Error(response.error.message);
    }
    return response.result as SystemStatus;
  }

  // ── Private ───────────────────────────────────────────────────────────

  private async sendRequest(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number = 30000,
  ): Promise<JsonRpcResponse> {
    if (!this.process?.stdin) {
      throw new Error('Bridge process not running');
    }

    const id = this.nextId++;
    const request: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      params,
    };

    return new Promise<JsonRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout: ${method} (${timeoutMs}ms)`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });

      const json = JSON.stringify(request) + '\n';
      this.process?.stdin?.write(json);
    });
  }

  private handleResponse(line: string): void {
    try {
      const response = JSON.parse(line) as JsonRpcResponse;
      const pending = this.pending.get(response.id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(response.id);
        pending.resolve(response);
      }
    } catch {
      // Not a JSON-RPC response — could be a notification
      console.debug('[BridgeManager] Non-RPC output:', line);
    }
  }

  private rejectAllPending(reason: string): void {
    for (const [_id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private findBridgeBinary(): string {
    // Look for the bridge binary relative to the extension
    const extensionPath = this.context.extensionPath;
    const platform = process.platform;
    const arch = process.arch;

    const binaryName =
      platform === 'win32' ? 'mirrorbridge-bridge.exe' : 'mirrorbridge-bridge';

    // Check bundled binary first
    const bundledPath = path.join(
      extensionPath,
      'binaries',
      `${platform}-${arch}`,
      binaryName,
    );

    // Fall back to workspace build
    const devPath = path.join(
      extensionPath,
      '..',
      '..',
      'native',
      'target',
      'release',
      binaryName,
    );

    const debugPath = path.join(
      extensionPath,
      '..',
      '..',
      'native',
      'target',
      'debug',
      binaryName,
    );

    const workspacePath = path.join(
      extensionPath,
      '..',
      '..',
      'native',
      'bridge-rust',
      'target',
      'release',
      binaryName,
    );

    // Try paths in order
    for (const p of [bundledPath, devPath, debugPath, workspacePath]) {
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch {
        continue;
      }
    }

    // Fall back to PATH
    return binaryName;
  }

  private startHealthChecks(): void {
    this.healthTimer = setInterval(async () => {
      try {
        await this.getSystemStatus();
      } catch (err) {
        console.warn(
          '[BridgeManager] Health check failed:',
          String(err),
        );
      }
    }, HEALTH_CHECK_INTERVAL_MS);
  }
}