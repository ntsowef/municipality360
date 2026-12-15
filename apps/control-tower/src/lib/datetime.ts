import { DateTime } from 'luxon';

export const DISPLAY_TIMEZONE = 'Africa/Johannesburg';

/**
 * Formats an ISO-8601 UTC timestamp (or Date) into South African Standard Time (`Africa/Johannesburg`, UTC+2)
 * per AGENTS.md §4 (store UTC timestamptz, display in Africa/Johannesburg via Luxon).
 */
export function formatJohannesburg(value: string | Date | null | undefined, includeSeconds = false): string {
  if (!value) return '—';
  const dt =
    value instanceof Date
      ? DateTime.fromJSDate(value, { zone: 'utc' })
      : DateTime.fromISO(value, { zone: 'utc' });
  if (!dt.isValid) return String(value);
  const sast = dt.setZone(DISPLAY_TIMEZONE);
  return sast.toFormat(includeSeconds ? "yyyy-LL-dd HH:mm:ss 'SAST'" : "yyyy-LL-dd HH:mm 'SAST'");
}
