// ============================================================================
// MirrorBridge — Protocol Schema Validation
// ============================================================================
// JSON Schema definitions and validators for all message types.
// Every command passing through ExecutionGateway is validated here.
// ============================================================================

import Ajv, { type ValidateFunction, type ErrorObject } from 'ajv';

// ─── Schema Definitions ─────────────────────────────────────────────────────

const deviceInputSchema = {
  type: 'object',
  required: ['type', 'action', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'DEVICE_INPUT' },
    action: { enum: ['tap', 'swipe', 'longPress'] },
    x: { type: 'number', minimum: 0, maximum: 10000 },
    y: { type: 'number', minimum: 0, maximum: 10000 },
    x1: { type: 'number', minimum: 0, maximum: 10000 },
    y1: { type: 'number', minimum: 0, maximum: 10000 },
    x2: { type: 'number', minimum: 0, maximum: 10000 },
    y2: { type: 'number', minimum: 0, maximum: 10000 },
    durationMs: { type: 'number', minimum: 0, maximum: 30000 },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
  if: {
    properties: { action: { const: 'tap' } },
  },
  then: {
    properties: {
      x: { type: 'number' },
      y: { type: 'number' },
    },
    required: ['x', 'y'],
  },
  else: {
    if: {
      properties: { action: { const: 'swipe' } },
    },
    then: {
      properties: {
        x1: { type: 'number' },
        y1: { type: 'number' },
        x2: { type: 'number' },
        y2: { type: 'number' },
      },
      required: ['x1', 'y1', 'x2', 'y2'],
    },
  },
} as const;

const keyboardInputSchema = {
  type: 'object',
  required: ['type', 'keycode', 'modifiers', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'KEYBOARD_INPUT' },
    keycode: { type: 'number', minimum: 0, maximum: 65535 },
    modifiers: {
      type: 'array',
      items: { enum: ['shift', 'ctrl', 'alt', 'meta'] },
      maxItems: 4,
    },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const textInputSchema = {
  type: 'object',
  required: ['type', 'text', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'TEXT_INPUT' },
    text: { type: 'string', minLength: 1, maxLength: 4096 },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const navigationSchema = {
  type: 'object',
  required: ['type', 'action', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'NAVIGATION' },
    action: { enum: ['back', 'home'] },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const captureSchema = {
  type: 'object',
  required: ['type', 'action', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'CAPTURE' },
    action: { const: 'screenshot' },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const displaySchema = {
  type: 'object',
  required: ['type', 'action', 'orientation', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'DISPLAY' },
    action: { const: 'rotate' },
    orientation: { enum: ['portrait', 'landscape'] },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const audioSchema = {
  type: 'object',
  required: ['type', 'action', 'direction', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'AUDIO' },
    action: { const: 'volume' },
    direction: { enum: ['up', 'down', 'mute'] },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

// ─── Unified Command Schema ─────────────────────────────────────────────────

const commandSchema = {
  oneOf: [
    deviceInputSchema,
    keyboardInputSchema,
    textInputSchema,
    navigationSchema,
    captureSchema,
    displaySchema,
    audioSchema,
  ],
} as const;

// ─── WebView Message Schemas ─────────────────────────────────────────────────

const sessionStartSchema = {
  type: 'object',
  required: ['type', 'deviceId'],
  properties: {
    type: { const: 'SESSION_START' },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const sessionStopSchema = {
  type: 'object',
  required: ['type', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'SESSION_STOP' },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const controlEnableSchema = {
  type: 'object',
  required: ['type', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'CONTROL_ENABLE' },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const controlDisableSchema = {
  type: 'object',
  required: ['type', 'deviceId', 'sessionId'],
  properties: {
    type: { const: 'CONTROL_DISABLE' },
    deviceId: { type: 'string', minLength: 1, maxLength: 256 },
    sessionId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

const emergencyStopSchema = {
  type: 'object',
  required: ['type'],
  properties: {
    type: { const: 'EMERGENCY_STOP' },
  },
  additionalProperties: false,
} as const;

const webViewMessageSchema = {
  oneOf: [
    deviceInputSchema,
    keyboardInputSchema,
    textInputSchema,
    navigationSchema,
    captureSchema,
    displaySchema,
    audioSchema,
    sessionStartSchema,
    sessionStopSchema,
    controlEnableSchema,
    controlDisableSchema,
    emergencyStopSchema,
    {
      type: 'object',
      required: ['type'],
      properties: {
        type: { const: 'REQUEST_DEVICE_LIST' },
      },
      additionalProperties: false,
    },
    {
      type: 'object',
      required: ['type', 'signal', 'deviceId'],
      properties: {
        type: { const: 'WEBRTC_SIGNAL' },
        signal: { type: 'object' },
        deviceId: { type: 'string', minLength: 1, maxLength: 256 },
      },
      additionalProperties: false,
    },
  ],
} as const;

// ─── Validator Class ─────────────────────────────────────────────────────────

export interface ValidationResult {
  valid: boolean;
  errors: ErrorObject[] | null;
}

export class SchemaValidator {
  private readonly ajv: Ajv;
  private readonly commandValidator: ValidateFunction;
  private readonly webViewMessageValidator: ValidateFunction;

  constructor() {
    this.ajv = new Ajv({
      allErrors: true,
      strict: false, // Relax strict mode to avoid activation blockers
      allowUnionTypes: true,
    });

    this.commandValidator = this.ajv.compile(commandSchema);
    this.webViewMessageValidator = this.ajv.compile(webViewMessageSchema);
  }

  validateCommand(data: unknown): ValidationResult {
    const valid = this.commandValidator(data);
    return {
      valid,
      errors: this.commandValidator.errors ?? null,
    };
  }

  validateWebViewMessage(data: unknown): ValidationResult {
    const valid = this.webViewMessageValidator(data);
    return {
      valid,
      errors: this.webViewMessageValidator.errors ?? null,
    };
  }

  formatErrors(errors: ErrorObject[] | null): string {
    if (!errors || errors.length === 0) {
      return 'Unknown validation error';
    }
    return errors
      .map((e) => `${e.instancePath || '/'}: ${e.message}`)
      .join('; ');
  }
}

// ─── Singleton Export ────────────────────────────────────────────────────────

let validatorInstance: SchemaValidator | null = null;

export function getSchemaValidator(): SchemaValidator {
  if (!validatorInstance) {
    validatorInstance = new SchemaValidator();
  }
  return validatorInstance;
}

// Re-export schemas for external use
export const schemas = {
  command: commandSchema,
  deviceInput: deviceInputSchema,
  keyboardInput: keyboardInputSchema,
  textInput: textInputSchema,
  navigation: navigationSchema,
  capture: captureSchema,
  display: displaySchema,
  audio: audioSchema,
  webViewMessage: webViewMessageSchema,
} as const;
