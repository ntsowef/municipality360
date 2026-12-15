export type ConnectorErrorCode =
  | 'SSRF_BLOCKED'
  | 'DNS_REBINDING_BLOCKED'
  | 'AUTH_FAILED'
  | 'CONFIG_INVALID'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'CIRCUIT_OPEN'
  | 'SCHEMA_INVALID'
  | 'PAYLOAD_TOO_LARGE'
  | 'PARSE_ERROR'
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'WEBHOOK_TIMESTAMP_EXPIRED'
  | 'UNSUPPORTED_CONNECTOR'
  | 'UNKNOWN_ERROR';

export class ConnectorError extends Error {
  readonly code: ConnectorErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ConnectorErrorCode,
    message: string,
    options: {
      retryable: boolean;
      httpStatus?: number;
      details?: Record<string, unknown>;
      cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ConnectorError';
    this.code = code;
    this.retryable = options.retryable;
    if (options.httpStatus !== undefined) this.httpStatus = options.httpStatus;
    if (options.details !== undefined) this.details = options.details;
  }
}

export function classifyHttpStatus(status: number): { code: ConnectorErrorCode; retryable: boolean } {
  if (status === 401 || status === 403) {
    return { code: 'AUTH_FAILED', retryable: false };
  }
  if (status === 408) {
    return { code: 'TIMEOUT', retryable: true };
  }
  if (status === 429) {
    return { code: 'RATE_LIMITED', retryable: true };
  }
  if (status >= 500) {
    return { code: 'UPSTREAM_UNAVAILABLE', retryable: true };
  }
  return { code: 'CONFIG_INVALID', retryable: false };
}

export function classifyConnectorError(error: unknown): {
  code: ConnectorErrorCode;
  retryable: boolean;
  message: string;
  httpStatus?: number;
} {
  if (error instanceof ConnectorError) {
    return {
      code: error.code,
      retryable: error.retryable,
      message: error.message,
      ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
    };
  }
  if (error instanceof Error) {
    if (error.name === 'SsrfValidationError') {
      return { code: 'SSRF_BLOCKED', retryable: false, message: error.message };
    }
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      return { code: 'TIMEOUT', retryable: true, message: error.message };
    }
    return { code: 'UNKNOWN_ERROR', retryable: true, message: error.message };
  }
  return { code: 'UNKNOWN_ERROR', retryable: false, message: String(error) };
}
