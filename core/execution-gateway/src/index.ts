// ============================================================================
// MirrorBridge — Execution Gateway (CRITICAL SAFETY LAYER)
// ============================================================================
// Every system action flows through this gateway. No exceptions.
//
// Responsibilities:
// 1. Schema validation of all incoming commands
// 2. Rate limiting per session
// 3. Control mode enforcement (opt-in per session)
// 4. Structured logging of all actions
// 5. Emergency STOP capability
// ============================================================================

import type {
  DeviceCommand,
  ValidatedCommand,
  CommandSource,
  RateLimitConfig,
  ControlModeConfig,
  MirrorBridgeError,
} from '@mirrorbridge/types';
import { DEFAULT_RATE_LIMIT, DEFAULT_CONTROL_TIMEOUT_MS } from '@mirrorbridge/types';
import { getSchemaValidator } from '@mirrorbridge/schema';
import { RateLimiter } from './rate-limiter.js';
import { Logger, createLogger } from './logger.js';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface GatewayConfig {
  readonly rateLimit: RateLimitConfig;
  readonly defaultControlTimeoutMs: number;
  readonly enableLogging: boolean;
}

export interface CommandHandler {
  execute(command: ValidatedCommand): Promise<void>;
}

type EmergencyStopCallback = () => void;

// ─── Default Config ─────────────────────────────────────────────────────────

const DEFAULT_CONFIG: GatewayConfig = {
  rateLimit: DEFAULT_RATE_LIMIT,
  defaultControlTimeoutMs: DEFAULT_CONTROL_TIMEOUT_MS,
  enableLogging: true,
};

// ─── Execution Gateway ──────────────────────────────────────────────────────

export class ExecutionGateway {
  private readonly config: GatewayConfig;
  private readonly logger: Logger;
  private readonly validator = getSchemaValidator();
  private readonly rateLimiters = new Map<string, RateLimiter>();
  private readonly controlStates = new Map<string, ControlModeConfig>();
  private readonly controlTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly emergencyCallbacks: EmergencyStopCallback[] = [];
  private handler: CommandHandler | null = null;
  private stopped = false;

  constructor(config: Partial<GatewayConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.logger = createLogger('ExecutionGateway');
  }

  // ── Handler Registration ────────────────────────────────────────────────

  setHandler(handler: CommandHandler): void {
    this.handler = handler;
    this.logger.info('Command handler registered');
  }

  onEmergencyStop(callback: EmergencyStopCallback): void {
    this.emergencyCallbacks.push(callback);
  }

  // ── Command Execution Pipeline ──────────────────────────────────────────

  async execute(
    command: unknown,
    source: CommandSource = 'webview',
  ): Promise<void> {
    const timestamp = Date.now();

    // 1. Emergency stop check
    if (this.stopped) {
      throw this.createError(
        'EMERGENCY_STOP',
        'System is in emergency stop state. All commands are blocked.',
      );
    }

    // 2. Schema validation
    const validationResult = this.validator.validateCommand(command);
    if (!validationResult.valid) {
      const errorMsg = this.validator.formatErrors(validationResult.errors);
      this.logger.warn('Schema validation failed', { errors: errorMsg, source });
      throw this.createError('SCHEMA_VALIDATION_FAILED', `Invalid command: ${errorMsg}`);
    }

    const typedCommand = command as DeviceCommand;

    // 3. Control mode check
    if (this.isInputCommand(typedCommand)) {
      const sessionId = this.getSessionId(typedCommand);
      if (!this.isControlEnabled(sessionId)) {
        this.logger.warn('Control mode not enabled', {
          sessionId,
          commandType: typedCommand.type,
        });
        throw this.createError(
          'CONTROL_NOT_ENABLED',
          `Control mode is not enabled for session ${sessionId}. Enable it first.`,
          undefined,
          sessionId,
        );
      }
    }

    // 4. Rate limiting
    const sessionId = this.getSessionId(typedCommand);
    const limiter = this.getOrCreateRateLimiter(sessionId);
    if (!limiter.tryConsume()) {
      this.logger.warn('Rate limited', { sessionId, commandType: typedCommand.type });
      throw this.createError(
        'RATE_LIMITED',
        `Rate limit exceeded for session ${sessionId}. Max ${this.config.rateLimit.maxPerSecond} commands/sec.`,
        undefined,
        sessionId,
      );
    }

    // 5. Build validated command
    const validated: ValidatedCommand = {
      command: typedCommand,
      timestamp,
      validatedAt: Date.now(),
      source,
    };

    // 6. Log the action
    if (this.config.enableLogging) {
      this.logger.info('Command executing', {
        type: typedCommand.type,
        action: 'action' in typedCommand ? typedCommand.action : undefined,
        sessionId,
        source,
        latencyMs: validated.validatedAt - timestamp,
      });
    }

    // 7. Execute via handler
    if (!this.handler) {
      throw this.createError('INTERNAL_ERROR', 'No command handler registered');
    }

    await this.handler.execute(validated);
  }

  // ── Control Mode Management ─────────────────────────────────────────────

  enableControl(sessionId: string, timeoutMs?: number): void {
    const timeout = timeoutMs ?? this.config.defaultControlTimeoutMs;

    this.controlStates.set(sessionId, {
      enabled: true,
      timeoutMs: timeout,
      enabledAt: Date.now(),
    });

    // Set auto-timeout
    this.clearControlTimer(sessionId);
    const timer = setTimeout(() => {
      this.disableControl(sessionId);
      this.logger.info('Control auto-disabled (timeout)', { sessionId, timeoutMs: timeout });
    }, timeout);
    this.controlTimers.set(sessionId, timer);

    this.logger.info('Control enabled', { sessionId, timeoutMs: timeout });
  }

  disableControl(sessionId: string): void {
    this.controlStates.set(sessionId, {
      enabled: false,
      timeoutMs: 0,
      enabledAt: null,
    });
    this.clearControlTimer(sessionId);
    this.logger.info('Control disabled', { sessionId });
  }

  isControlEnabled(sessionId: string): boolean {
    const state = this.controlStates.get(sessionId);
    return state?.enabled ?? false;
  }

  getControlState(sessionId: string): ControlModeConfig {
    return (
      this.controlStates.get(sessionId) ?? {
        enabled: false,
        timeoutMs: 0,
        enabledAt: null,
      }
    );
  }

  // ── Emergency Stop ──────────────────────────────────────────────────────

  emergencyStop(): void {
    this.stopped = true;
    this.logger.error('🚨 EMERGENCY STOP ACTIVATED');

    // Disable all control sessions
    for (const sessionId of this.controlStates.keys()) {
      this.disableControl(sessionId);
    }

    // Clear all rate limiters
    this.rateLimiters.clear();

    // Notify all registered callbacks
    for (const callback of this.emergencyCallbacks) {
      try {
        callback();
      } catch (err) {
        this.logger.error('Emergency callback failed', { error: String(err) });
      }
    }

    this.logger.info('Emergency stop completed — all sessions frozen');
  }

  resetEmergencyStop(): void {
    this.stopped = false;
    this.logger.info('Emergency stop reset — system resumed');
  }

  isStopped(): boolean {
    return this.stopped;
  }

  // ── Session Cleanup ─────────────────────────────────────────────────────

  cleanupSession(sessionId: string): void {
    this.controlStates.delete(sessionId);
    this.clearControlTimer(sessionId);
    this.rateLimiters.delete(sessionId);
    this.logger.info('Session cleaned up', { sessionId });
  }

  // ── Dispose ─────────────────────────────────────────────────────────────

  dispose(): void {
    for (const timer of this.controlTimers.values()) {
      clearTimeout(timer);
    }
    this.controlTimers.clear();
    this.controlStates.clear();
    this.rateLimiters.clear();
    this.emergencyCallbacks.length = 0;
    this.handler = null;
    this.logger.info('ExecutionGateway disposed');
  }

  // ── Private Helpers ─────────────────────────────────────────────────────

  private isInputCommand(cmd: DeviceCommand): boolean {
    return (
      cmd.type === 'DEVICE_INPUT' ||
      cmd.type === 'KEYBOARD_INPUT' ||
      cmd.type === 'TEXT_INPUT'
    );
  }

  private getSessionId(cmd: DeviceCommand): string {
    return cmd.sessionId;
  }

  private getOrCreateRateLimiter(sessionId: string): RateLimiter {
    let limiter = this.rateLimiters.get(sessionId);
    if (!limiter) {
      limiter = new RateLimiter(this.config.rateLimit);
      this.rateLimiters.set(sessionId, limiter);
    }
    return limiter;
  }

  private clearControlTimer(sessionId: string): void {
    const existing = this.controlTimers.get(sessionId);
    if (existing) {
      clearTimeout(existing);
      this.controlTimers.delete(sessionId);
    }
  }

  private createError(
    code: MirrorBridgeError['code'],
    message: string,
    deviceId?: string,
    sessionId?: string,
  ): MirrorBridgeError {
    return { code, message, deviceId, sessionId };
  }
}
