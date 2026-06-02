// ============================================================================
// MirrorBridge — VS Code Extension Entry Point
// ============================================================================
// Manages extension lifecycle, WebView panel creation, command registration,
// and orchestration of all subsystems (Bridge Manager, Session Manager,
// Execution Gateway, Control Plane).
// ============================================================================

import * as vscode from 'vscode';
import { BridgeManager } from './bridge-manager';
import { WebViewBridge } from './webview-bridge';
import { SessionManager } from './session-manager';
import { ExecutionGateway } from '@mirrorbridge/execution-gateway';
import { ControlPlane } from '@mirrorbridge/control-plane';
import { NativeBridgeAdapterFactory } from './native-adapter';

let bridgeManager: BridgeManager | null = null;
let sessionManager: SessionManager | null = null;
let gateway: ExecutionGateway | null = null;
let controlPlane: ControlPlane | null = null;
let webviewBridge: WebViewBridge | null = null;

// Catch global errors to help debugging activation failures
process.on('uncaughtException', (err) => {
  console.error('[MirrorBridge] Uncaught Exception:', err);
  vscode.window.showErrorMessage(`MirrorBridge Fatal Error (Uncaught): ${err.message}`);
});

process.on('unhandledRejection', (reason) => {
  console.error('[MirrorBridge] Unhandled Rejection:', reason);
  vscode.window.showErrorMessage(`MirrorBridge Fatal Error (Rejection): ${String(reason)}`);
});


export function activate(context: vscode.ExtensionContext): void {
  try {
    console.info('[MirrorBridge] Extension activating...');

  // ── Initialize Core Systems ─────────────────────────────────────────

  gateway = new ExecutionGateway({ enableLogging: true });
  controlPlane = new ControlPlane();
  bridgeManager = new BridgeManager(context);
  sessionManager = new SessionManager(gateway, controlPlane);

  // Register Native Adapter Factory
  controlPlane.setAdapterFactory(new NativeBridgeAdapterFactory(bridgeManager));

  // Wire ExecutionGateway to ControlPlane
  gateway.setHandler({
    execute: async (validated) => {
      await controlPlane!.routeCommand(validated);
    },
  });

  // Emergency stop callback
  gateway.onEmergencyStop(() => {
    controlPlane?.emergencyStopAll();
    bridgeManager?.shutdown();
    vscode.window.showWarningMessage('🚨 MirrorBridge: Emergency Stop activated!');
  });

  // ── Register Commands ───────────────────────────────────────────────

  context.subscriptions.push(
    vscode.commands.registerCommand('mirrorbridge.openPanel', () => {
      openDevicePanel(context);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('mirrorbridge.refreshDevices', async () => {
      if (webviewBridge) {
        const devices = await bridgeManager?.listDevices();
        webviewBridge.postMessage({
          type: 'DEVICE_LIST',
          devices: devices ?? [],
        });
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('mirrorbridge.emergencyStop', () => {
      gateway?.emergencyStop();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('mirrorbridge.startSession', async () => {
      const devices = await bridgeManager?.listDevices();
      if (!devices || devices.length === 0) {
        vscode.window.showInformationMessage('MirrorBridge: No devices connected.');
        return;
      }

      const items = devices.map((d) => ({
        label: `${d.manufacturer} ${d.model}`,
        description: d.id,
        detail: `API ${d.apiLevel} | ${d.screenWidth}x${d.screenHeight}`,
        device: d,
      }));

      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select a device to stream',
      });

      if (selected) {
        await sessionManager?.startSession(selected.device);
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('mirrorbridge.stopSession', async () => {
      const sessions = controlPlane?.getAllSessions() ?? [];
      if (sessions.length === 0) {
        vscode.window.showInformationMessage('MirrorBridge: No active sessions.');
        return;
      }

      const items = sessions.map((s) => ({
        label: s.deviceId,
        description: s.sessionId,
        detail: `State: ${s.state} | Control: ${s.controlEnabled ? 'ON' : 'OFF'}`,
        sessionId: s.sessionId,
      }));

      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select a session to stop',
      });

      if (selected) {
        await sessionManager?.stopSession(selected.sessionId);
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('mirrorbridge.toggleControl', async () => {
      // Toggle control on the active session
      const sessions = controlPlane?.getAllSessions() ?? [];
      const streaming = sessions.filter((s) => s.state === 'streaming');

      if (streaming.length === 0) {
        vscode.window.showInformationMessage('MirrorBridge: No streaming sessions.');
        return;
      }

      // If only one session, toggle it directly
      if (streaming.length === 1) {
        const session = streaming[0]!;
        if (session.controlEnabled) {
          gateway?.disableControl(session.sessionId);
          controlPlane?.setControlEnabled(session.sessionId, false);
        } else {
          gateway?.enableControl(session.sessionId);
          controlPlane?.setControlEnabled(session.sessionId, true);
        }
        return;
      }

      // Multiple sessions — let user pick
      const items = streaming.map((s) => ({
        label: s.deviceId,
        description: `Control: ${s.controlEnabled ? 'ON → OFF' : 'OFF → ON'}`,
        sessionId: s.sessionId,
        controlEnabled: s.controlEnabled,
      }));

      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select session to toggle control',
      });

      if (selected) {
        if (selected.controlEnabled) {
          gateway?.disableControl(selected.sessionId);
          controlPlane?.setControlEnabled(selected.sessionId, false);
        } else {
          gateway?.enableControl(selected.sessionId);
          controlPlane?.setControlEnabled(selected.sessionId, true);
        }
      }
    }),
  );

  // ── Start Bridge ────────────────────────────────────────────────────

  bridgeManager.start().catch((err) => {
    console.error('[MirrorBridge] Failed to start bridge:', err);
    vscode.window.showErrorMessage(
      `MirrorBridge: Failed to start native bridge. ${String(err)}`,
    );
  });

  // ── System Status Heartbeat ───────────────────────────────────────
  let isStatusUpdating = false;
  const statusInterval = setInterval(async () => {
    if (webviewBridge && bridgeManager && !isStatusUpdating) {
      isStatusUpdating = true;
      try {
        const status = await bridgeManager.getSystemStatus();
        webviewBridge.postMessage({
          type: 'SYSTEM_STATUS',
          status,
        });
      } catch (err) {
        console.warn('[MirrorBridge] Heartbeat failed:', String(err));
      } finally {
        isStatusUpdating = false;
      }
    }
  }, 5000);

  context.subscriptions.push(new vscode.Disposable(() => clearInterval(statusInterval)));

    console.info('[MirrorBridge] Extension activated');
  } catch (err) {
    console.error('[MirrorBridge] Activation failed:', err);
    vscode.window.showErrorMessage(
      `MirrorBridge: Failed to activate extension. ${err instanceof Error ? err.message : String(err)}`,
    );
    throw err; // Re-throw to let VS Code know it failed
  }
}

export function deactivate(): void {
  console.info('[MirrorBridge] Extension deactivating...');

  gateway?.dispose();
  controlPlane?.dispose();
  bridgeManager?.shutdown();
  webviewBridge?.dispose();

  gateway = null;
  controlPlane = null;
  bridgeManager = null;
  sessionManager = null;
  webviewBridge = null;

  console.info('[MirrorBridge] Extension deactivated');
}

// ─── WebView Panel ────────────────────────────────────────────────────────

function openDevicePanel(context: vscode.ExtensionContext): void {
  if (webviewBridge) {
    webviewBridge.reveal();
    return;
  }

  const panel = vscode.window.createWebviewPanel(
    'mirrorbridge.devicePanel',
    'MirrorBridge',
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        vscode.Uri.joinPath(context.extensionUri, 'webview-dist'),
      ],
    },
  );

  webviewBridge = new WebViewBridge(
    panel,
    context,
    gateway!,
    controlPlane!,
    sessionManager!,
    bridgeManager!,
  );

  panel.onDidDispose(() => {
    webviewBridge?.dispose();
    webviewBridge = null;
  });
}
