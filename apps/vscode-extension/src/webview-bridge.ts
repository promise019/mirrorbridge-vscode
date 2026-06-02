// ============================================================================
// MirrorBridge — WebView Bridge
// ============================================================================
// Manages bidirectional message passing between the VS Code WebView
// and the Extension Host. Enforces CSP, validates messages, and routes
// to appropriate handlers.
// ============================================================================

import * as vscode from 'vscode';
import * as crypto from 'crypto';
import type { WebViewMessage, ExtensionMessage } from '@mirrorbridge/device-protocol';
import { isWebViewMessage } from '@mirrorbridge/device-protocol';
import type { ExecutionGateway } from '@mirrorbridge/execution-gateway';
import type { ControlPlane } from '@mirrorbridge/control-plane';
import type { SessionManager } from './session-manager';
import type { BridgeManager } from './bridge-manager';

export class WebViewBridge {
  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly gateway: ExecutionGateway;
  private readonly controlPlane: ControlPlane;
  private readonly sessionManager: SessionManager;
  private readonly bridgeManager: BridgeManager;

  constructor(
    panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    gateway: ExecutionGateway,
    controlPlane: ControlPlane,
    sessionManager: SessionManager,
    bridgeManager: BridgeManager,
  ) {
    this.panel = panel;
    this.gateway = gateway;
    this.controlPlane = controlPlane;
    this.sessionManager = sessionManager;
    this.bridgeManager = bridgeManager;

    // Set WebView HTML with CSP
    this.panel.webview.html = this.getWebViewContent(context);

    // Listen for messages from WebView
    this.disposables.push(
      this.panel.webview.onDidReceiveMessage(
        (message: unknown) => this.handleMessage(message),
      ),
    );

    // Listen for session events from ControlPlane
    this.controlPlane.addEventListener((event) => {
      this.postMessage({
        type: 'SESSION_STATE_CHANGED',
        session: event.session,
        error: event.error,
      });
    });
  }

  // ── Post Message to WebView ───────────────────────────────────────────

  postMessage(message: ExtensionMessage): void {
    this.panel.webview.postMessage(message);
  }

  reveal(): void {
    this.panel.reveal(vscode.ViewColumn.Beside);
  }

  // ── Handle Incoming Messages ──────────────────────────────────────────

  private async handleMessage(raw: unknown): Promise<void> {
    if (!isWebViewMessage(raw)) {
      console.warn('[WebViewBridge] Invalid message received:', raw);
      return;
    }

    const message = raw as WebViewMessage;

    try {
      switch (message.type) {
        case 'DEVICE_COMMAND':
          await this.gateway.execute(message.command, 'webview');
          break;

        case 'SESSION_START':
          await this.handleSessionStart(message.deviceId);
          break;

        case 'SESSION_STOP':
          await this.sessionManager.stopSession(message.sessionId);
          this.postMessage({
            type: 'SESSION_ENDED',
            sessionId: message.sessionId,
            reason: 'User requested stop',
          });
          break;

        case 'CONTROL_ENABLE':
          this.gateway.enableControl(message.sessionId);
          this.postMessage({
            type: 'CONTROL_STATE',
            deviceId: message.deviceId,
            sessionId: message.sessionId,
            enabled: true,
          });
          break;

        case 'CONTROL_DISABLE':
          this.gateway.disableControl(message.sessionId);
          this.postMessage({
            type: 'CONTROL_STATE',
            deviceId: message.deviceId,
            sessionId: message.sessionId,
            enabled: false,
          });
          break;

        case 'EMERGENCY_STOP':
          this.gateway.emergencyStop();
          break;

        case 'REQUEST_DEVICE_LIST':
          await this.handleDeviceListRequest();
          break;

        case 'WEBRTC_SIGNAL':
          // Forward WebRTC signaling to bridge
          // TODO: Implement WebRTC signal forwarding
          break;

        default:
          console.warn(
            '[WebViewBridge] Unhandled message type:',
            (message as Record<string, unknown>)['type'],
          );
      }
    } catch (err) {
      console.error('[WebViewBridge] Error handling message:', err);
      this.postMessage({
        type: 'ERROR',
        code: 'INTERNAL_ERROR',
        message: String(err),
      });
    }
  }

  private async handleSessionStart(deviceId: string): Promise<void> {
    try {
      const device = await this.bridgeManager.getDeviceInfo(deviceId);
      const session = await this.sessionManager.startSession(device);

      if (session) {
        this.postMessage({
          type: 'SESSION_CREATED',
          session,
        });
      }
    } catch (err) {
      this.postMessage({
        type: 'ERROR',
        code: 'SESSION_ERROR',
        message: `Failed to start session: ${String(err)}`,
        deviceId,
      });
    }
  }

  private async handleDeviceListRequest(): Promise<void> {
    try {
      const devices = await this.bridgeManager.listDevices();
      this.postMessage({
        type: 'DEVICE_LIST',
        devices,
      });
    } catch (err) {
      this.postMessage({
        type: 'ERROR',
        code: 'BRIDGE_NOT_CONNECTED',
        message: `Failed to list devices: ${String(err)}`,
      });
    }
  }

  // ── WebView HTML Generation ───────────────────────────────────────────

  private getWebViewContent(context: vscode.ExtensionContext): string {
    const webview = this.panel.webview;
    const nonce = crypto.randomBytes(16).toString('hex');

    // Get URI for the bundled WebView app
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(context.extensionUri, 'webview-dist', 'index.js'),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(context.extensionUri, 'webview-dist', 'index.css'),
    );

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="
      default-src 'none';
      script-src 'nonce-${nonce}' ${webview.cspSource};
      style-src 'nonce-${nonce}' 'unsafe-inline' ${webview.cspSource};
      img-src ${webview.cspSource} data: blob:;
      font-src ${webview.cspSource};
      connect-src * ws: wss:;
    ">
    <title>MirrorBridge</title>
    <link rel="stylesheet" nonce="${nonce}" href="${styleUri}">
</head>
<body>
    <div id="root"></div>
    <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  // ── Dispose ───────────────────────────────────────────────────────────

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }
}
