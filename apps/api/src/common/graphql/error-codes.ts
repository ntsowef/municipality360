import { GraphQLError, type GraphQLFormattedError } from 'graphql';

/**
 * Standard error codes returned in `extensions.code` (docs/GRAPHQL_API.md §6). Clients branch on these,
 * never on message text. Stable once published; add new codes, do not rename.
 */
export const M360ErrorCode = {
  BadUserInput: 'BAD_USER_INPUT',
  Unauthenticated: 'UNAUTHENTICATED',
  Forbidden: 'FORBIDDEN',
  NotFound: 'NOT_FOUND',
  Conflict: 'CONFLICT',
  RateLimited: 'RATE_LIMITED',
  QueryTooDeep: 'QUERY_TOO_DEEP',
  QueryTooComplex: 'QUERY_TOO_COMPLEX',
  Internal: 'INTERNAL_SERVER_ERROR',
} as const;
export type M360ErrorCode = (typeof M360ErrorCode)[keyof typeof M360ErrorCode];

const PASS_THROUGH = new Set<string>(Object.values(M360ErrorCode));

/** Maps Apollo/Nest/validation codes onto M360 codes. */
const ALIASES: Record<string, M360ErrorCode> = {
  GRAPHQL_VALIDATION_FAILED: M360ErrorCode.BadUserInput,
  GRAPHQL_PARSE_FAILED: M360ErrorCode.BadUserInput,
  BAD_REQUEST: M360ErrorCode.BadUserInput,
  FORBIDDEN: M360ErrorCode.Forbidden,
  TOO_MANY_REQUESTS: M360ErrorCode.RateLimited,
  ThrottlerException: M360ErrorCode.RateLimited,
};

/** HTTP status for errors raised before execution (Apollo honours extensions.http and strips it from the body). */
const REQUEST_ERROR_STATUS: Partial<Record<M360ErrorCode, number>> = {
  [M360ErrorCode.BadUserInput]: 400,
  [M360ErrorCode.QueryTooDeep]: 400,
  [M360ErrorCode.QueryTooComplex]: 400,
  [M360ErrorCode.RateLimited]: 429,
};

export function m360Error(code: M360ErrorCode, message: string): GraphQLError {
  const status = REQUEST_ERROR_STATUS[code];
  return new GraphQLError(message, { extensions: { code, ...(status ? { http: { status } } : {}) } });
}

const STATUS_CODES: Record<number, M360ErrorCode> = {
  400: M360ErrorCode.BadUserInput,
  401: M360ErrorCode.Unauthenticated,
  403: M360ErrorCode.Forbidden,
  404: M360ErrorCode.NotFound,
  409: M360ErrorCode.Conflict,
  429: M360ErrorCode.RateLimited,
};

/**
 * Normalises every error leaving the API: a known M360 code, no stack traces, and no internal messages in
 * production (they may leak SQL or infrastructure detail).
 */
export function formatGraphqlError(
  formatted: GraphQLFormattedError,
  exposeInternalMessages: boolean,
): GraphQLFormattedError {
  // Our own validation rules set `m360Code`, because Apollo overwrites `code` on validation errors.
  const raw = formatted.extensions?.m360Code ?? formatted.extensions?.code;
  const original = typeof raw === 'string' ? raw : undefined;
  // Nest 12 puts an HttpException status in extensions.status; the validation pipe also nests it in originalError.
  const nestedStatus = formatted.extensions?.originalError as { statusCode?: unknown } | string | undefined;
  const rawStatus =
    formatted.extensions?.status ?? (typeof nestedStatus === 'object' ? nestedStatus.statusCode : undefined);
  const status = typeof rawStatus === 'number' ? rawStatus : undefined;
  // Order matters: an explicit M360 code wins; then known aliases; then the HTTP status of a Nest HttpException
  // (Apollo labels those INTERNAL_SERVER_ERROR, which would hide e.g. a 429 from the rate limiter).
  let code: M360ErrorCode = M360ErrorCode.Internal;
  if (original && original !== M360ErrorCode.Internal && PASS_THROUGH.has(original))
    code = original as M360ErrorCode;
  else if (original && original in ALIASES) code = ALIASES[original] ?? M360ErrorCode.Internal;
  else if (status !== undefined && status in STATUS_CODES)
    code = STATUS_CODES[status] ?? M360ErrorCode.Internal;

  const details = (formatted.extensions?.originalError as { message?: unknown } | undefined)?.message;
  const hasValidationDetails = code === M360ErrorCode.BadUserInput && Array.isArray(details);
  const message =
    code === M360ErrorCode.Internal && !exposeInternalMessages
      ? 'Internal server error'
      : hasValidationDetails
        ? 'Invalid input.'
        : formatted.message;
  return {
    message,
    ...(formatted.locations ? { locations: formatted.locations } : {}),
    ...(formatted.path ? { path: formatted.path } : {}),
    extensions: {
      code,
      // class-validator messages explain which argument was wrong; safe to return for input errors.
      ...(hasValidationDetails ? { validation: details } : {}),
    },
  };
}
