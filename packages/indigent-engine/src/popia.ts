import { createHash } from 'node:crypto';

import type { IdentityDocumentTypeCode } from './types.js';

/**
 * Computes a deterministic tenant-salted SHA-256 hex digest of an identity number.
 * Ensures duplicate detection within a single municipality while preventing plaintext ID storage
 * or cross-municipality correlation (AGENTS.md C8, Phase 4 §17 POPIA minimisation).
 */
export function hashIdentityNumber(tenantSalt: string, rawIdNumber: string): string {
  const normalised = rawIdNumber.replace(/[\s-]+/g, '').toUpperCase();
  return createHash('sha256').update(`${tenantSalt.trim()}:${normalised}`, 'utf8').digest('hex');
}

/** Extracts up to the last 4 visible characters for masked display without exposing the full ID. */
export function extractIdLastFour(rawIdNumber: string): string {
  const clean = rawIdNumber.replace(/[\s-]+/g, '');
  if (clean.length <= 4) return clean;
  return clean.slice(-4);
}

/** Formats a POPIA-safe masked identity document string (e.g. `SA_ID ****0812`). */
export function maskIdentityDisplay(
  idType: IdentityDocumentTypeCode,
  idLastFour: string | null | undefined,
): string {
  const label = idType.toUpperCase();
  if (!idLastFour || idLastFour.trim().length === 0) {
    return `${label} (no number recorded)`;
  }
  return `${label} ****${idLastFour.trim()}`;
}

/**
 * Masks a personal name for default display when the caller lacks `indigent:unmask`
 * or has not explicitly requested an audited unmask (Phase 4 §17).
 */
export function maskPersonalName(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return '***';
  return parts
    .map((p) => {
      if (p.length <= 1) return '*';
      return `${p.slice(0, 1)}${'*'.repeat(Math.min(Math.max(p.length - 1, 2), 4))}`;
    })
    .join(' ');
}

/**
 * Masks street-level residential addresses to ward/suburb granularity by default
 * so general operational dashboards never expose household street locations (Phase 4 §16–17).
 */
export function maskResidentialAddress(
  _address: string,
  wardCode: string | null | undefined,
  suburb?: string | null,
): string {
  const wardLabel = wardCode?.trim() ? wardCode.trim() : 'Unassigned Ward';
  const suburbPart = suburb?.trim() ? ` · ${suburb.trim()}` : '';
  return `[Restricted Address — ${wardLabel}${suburbPart}]`;
}
