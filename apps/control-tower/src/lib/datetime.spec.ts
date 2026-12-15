import { DISPLAY_TIMEZONE, formatJohannesburg } from './datetime';

describe('formatJohannesburg (Africa/Johannesburg SAST via Luxon)', () => {
  it('converts UTC timestamps to Africa/Johannesburg (UTC+2)', () => {
    expect(DISPLAY_TIMEZONE).toBe('Africa/Johannesburg');
    expect(formatJohannesburg('2026-12-13T10:15:30Z')).toBe('2026-12-13 12:15 SAST');
    expect(formatJohannesburg('2026-12-13T23:05:00Z', true)).toBe('2026-12-14 01:05:00 SAST');
    expect(formatJohannesburg(null)).toBe('—');
  });
});
