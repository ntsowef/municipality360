import { formatGraphqlError } from './error-codes';

describe('formatGraphqlError', () => {
  it('hides internal messages in production', () => {
    const out = formatGraphqlError({ message: 'relation "x" does not exist' }, false);
    expect(out).toEqual({ message: 'Internal server error', extensions: { code: 'INTERNAL_SERVER_ERROR' } });
  });

  it('keeps internal messages outside production', () => {
    expect(formatGraphqlError({ message: 'boom' }, true).message).toBe('boom');
  });

  it('prefers the M360 code that survives Apollo validation rewriting', () => {
    const out = formatGraphqlError(
      { message: 'too deep', extensions: { code: 'GRAPHQL_VALIDATION_FAILED', m360Code: 'QUERY_TOO_DEEP' } },
      false,
    );
    expect(out.extensions).toEqual({ code: 'QUERY_TOO_DEEP' });
  });

  it('maps validation failures to BAD_USER_INPUT with field details', () => {
    const out = formatGraphqlError(
      {
        message: 'Bad Request Exception',
        extensions: {
          code: 'BAD_REQUEST',
          originalError: { message: ['first must not be greater than 100'], statusCode: 400 },
        },
      },
      false,
    );
    expect(out).toEqual({
      message: 'Invalid input.',
      extensions: { code: 'BAD_USER_INPUT', validation: ['first must not be greater than 100'] },
    });
  });

  it('never leaks stack traces or unknown extensions', () => {
    const out = formatGraphqlError(
      { message: 'x', extensions: { code: 'NOT_FOUND', stacktrace: ['at secret.ts:1'] } },
      true,
    );
    expect(out.extensions).toEqual({ code: 'NOT_FOUND' });
  });
});

describe('formatGraphqlError status mapping', () => {
  it('maps a Nest HttpException status even when Apollo labels it INTERNAL_SERVER_ERROR', () => {
    const out = formatGraphqlError(
      {
        message: 'ThrottlerException: Too Many Requests',
        extensions: { code: 'INTERNAL_SERVER_ERROR', originalError: { statusCode: 429 } },
      },
      false,
    );
    expect(out.extensions).toEqual({ code: 'RATE_LIMITED' });
  });
});

describe('formatGraphqlError with the Nest 12 HttpException shape', () => {
  it('reads extensions.status (observed shape of a ThrottlerException)', () => {
    const out = formatGraphqlError(
      {
        message: 'ThrottlerException: Too Many Requests',
        extensions: {
          code: 'INTERNAL_SERVER_ERROR',
          status: 429,
          originalError: 'ThrottlerException: Too Many Requests',
        },
      },
      false,
    );
    expect(out).toEqual({
      message: 'ThrottlerException: Too Many Requests',
      extensions: { code: 'RATE_LIMITED' },
    });
  });
});
