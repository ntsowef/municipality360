import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { getHttpRequest } from '../identity/request-context.js';

export const POLICY_HANDLERS_KEY = 'm360:policyHandlers';

export type PolicyHandler = (ability: AppAbility) => boolean;

/**
 * Declares required CASL policy check(s) on a GraphQL resolver or REST controller method (ADR-0021).
 * Every non-`@Public()` handler MUST have `@CheckPolicies(...)`; missing decorators fail closed.
 */
export const CheckPolicies = (...handlers: PolicyHandler[]) => SetMetadata(POLICY_HANDLERS_KEY, handlers);

export const CurrentAbility = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AppAbility => {
    const req = getHttpRequest(context);
    if (!req.m360Ability) {
      throw new Error('CurrentAbility requested without PoliciesGuard.');
    }
    return req.m360Ability;
  },
);

export const CorrelationId = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const req = getHttpRequest(context) as { id?: unknown };
  return typeof req.id === 'string' && req.id.length > 0 ? req.id : 'unknown';
});

const SAFE_IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,120}$/;

/** Extracts and validates the optional `Idempotency-Key` request header (docs/REST_API.md §5). */
export const IdempotencyKeyHeader = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const req = getHttpRequest(context);
    const raw = req.headers['idempotency-key'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (!value) return undefined;
    const trimmed = value.trim();
    if (!SAFE_IDEMPOTENCY_KEY.test(trimmed)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Idempotency-Key must be 1–120 safe characters ([A-Za-z0-9._:-]).',
      );
    }
    return trimmed;
  },
);
