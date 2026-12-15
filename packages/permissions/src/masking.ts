import type { AppAbility, AppSubjects } from './types.js';

export interface MaskedFieldResult {
  value: string;
  masked: boolean;
}

/**
 * Masks sensitive values (e.g. account references, meter serials) unless the principal holds
 * `unmask` permission on the target subject (ADR-0021, E3-5).
 * Callers MUST write an audit event whenever `masked === false` is returned for a sensitive field.
 */
export function maskSensitiveValue(
  ability: AppAbility,
  targetSubject: AppSubjects,
  rawValue: string,
  visibleTail = 4,
): MaskedFieldResult {
  if (ability.can('unmask', targetSubject)) {
    return { value: rawValue, masked: false };
  }
  const trimmed = rawValue.trim();
  if (trimmed.length <= visibleTail) {
    return { value: '****', masked: true };
  }
  return {
    value: `${'*'.repeat(Math.max(4, trimmed.length - visibleTail))}${trimmed.slice(-visibleTail)}`,
    masked: true,
  };
}
