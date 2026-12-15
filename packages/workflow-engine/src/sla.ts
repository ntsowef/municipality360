import { createHash } from 'node:crypto';

import { DateTime } from 'luxon';
import { z } from 'zod';

export const SLA_CATEGORIES = ['integration_processing', 'exception_resolution', 'service_delivery'] as const;
export type SlaCategoryCode = (typeof SLA_CATEGORIES)[number];

export const SLA_CLOCK_MODES = ['calendar_hours', 'business_hours'] as const;
export type SlaClockModeCode = (typeof SLA_CLOCK_MODES)[number];

export const SLA_CLOCK_STATUSES = ['running', 'paused', 'approaching', 'breached', 'met'] as const;
export type SlaClockStatusCode = (typeof SLA_CLOCK_STATUSES)[number];

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const slaCalendarConfigSchema = z
  .object({
    timezone: z.string().min(3).max(60).default('Africa/Johannesburg'),
    /** ISO weekday numbers 1=Monday .. 7=Sunday. Default Mon–Fri. */
    workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7).default([1, 2, 3, 4, 5]),
    businessStartHhmm: z.string().regex(hhmmRegex).default('08:00'),
    businessEndHhmm: z.string().regex(hhmmRegex).default('16:30'),
    useSouthAfricanPublicHolidays: z.boolean().default(true),
    /** Additional or municipality-specific ISO dates (YYYY-MM-DD). */
    customHolidays: z.array(z.string().regex(isoDateRegex)).max(60).default([]),
    pauseOnStates: z.array(z.string().min(1).max(60)).max(20).default(['action_required']),
  })
  .superRefine((val, ctx) => {
    const startMins = parseHhmm(val.businessStartHhmm);
    const endMins = parseHhmm(val.businessEndHhmm);
    if (endMins <= startMins) {
      ctx.addIssue({
        code: 'custom',
        path: ['businessEndHhmm'],
        message: 'businessEndHhmm must be strictly after businessStartHhmm',
      });
    }
  });
export type SlaCalendarConfig = z.infer<typeof slaCalendarConfigSchema>;

export const slaTargetConfigSchema = z
  .object({
    severityOrPriority: z.string().min(1).max(40),
    responseTargetMinutes: z.number().int().min(1).max(525_600),
    resolutionTargetMinutes: z.number().int().min(1).max(525_600),
    warningThresholdPercent: z.number().int().min(10).max(99).default(80),
    syncGracePeriodMinutes: z.number().int().min(0).max(10_080).default(0),
  })
  .superRefine((val, ctx) => {
    if (val.resolutionTargetMinutes < val.responseTargetMinutes) {
      ctx.addIssue({
        code: 'custom',
        path: ['resolutionTargetMinutes'],
        message: 'resolutionTargetMinutes must be >= responseTargetMinutes',
      });
    }
  });
export type SlaTargetConfig = z.infer<typeof slaTargetConfigSchema>;

export const slaPolicyConfigSchema = z.object({
  category: z.enum(SLA_CATEGORIES),
  clockMode: z.enum(SLA_CLOCK_MODES),
  calendar: slaCalendarConfigSchema,
  targets: z.array(slaTargetConfigSchema).min(1).max(20),
  isDemonstrationTarget: z.boolean().default(true),
});
export type SlaPolicyConfig = z.infer<typeof slaPolicyConfigSchema>;

export type SlaPauseInterval = {
  pausedAt: string;
  resumedAt: string | null;
  reason?: string;
};

function parseHhmm(hhmm: string): number {
  const parts = hhmm.split(':');
  const h = Number(parts[0] ?? 0);
  const m = Number(parts[1] ?? 0);
  return h * 60 + m;
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalStringify(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export function computeSlaPolicyConfigHash(config: SlaPolicyConfig): string {
  return createHash('sha256').update(canonicalStringify(config)).digest('hex');
}

/**
 * Anonymous Gregorian algorithm (Meeus/Jones/Butcher) for Easter Sunday.
 * Returns { month: 3 | 4, day: 1..31 }.
 */
function computeEasterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

/**
 * Computes statutory South African national public holidays for a given year under the
 * Public Holidays Act 36 of 1994, including Section 2(1) Monday observance when a fixed
 * holiday falls on a Sunday. Municipalities may override/add dates via `calendar.customHolidays`.
 */
export function getSouthAfricanPublicHolidays(year: number): string[] {
  const holidays = new Set<string>();

  const fixedDates: Array<[number, number]> = [
    [1, 1], // New Year's Day
    [3, 21], // Human Rights Day
    [4, 27], // Freedom Day
    [5, 1], // Workers' Day
    [6, 16], // Youth Day
    [8, 9], // National Women's Day
    [9, 24], // Heritage Day
    [12, 16], // Day of Reconciliation
    [12, 25], // Christmas Day
    [12, 26], // Day of Goodwill
  ];

  for (const [month, day] of fixedDates) {
    const dt = DateTime.fromObject({ year, month, day }, { zone: 'Africa/Johannesburg' });
    const iso = dt.toISODate();
    if (iso) holidays.add(iso);
    // Public Holidays Act s2(1): whenever any public holiday falls on a Sunday, the following Monday is a public holiday.
    if (dt.weekday === 7) {
      const mondayIso = dt.plus({ days: 1 }).toISODate();
      if (mondayIso) holidays.add(mondayIso);
    }
  }

  const easter = computeEasterSunday(year);
  const easterDt = DateTime.fromObject(
    { year, month: easter.month, day: easter.day },
    { zone: 'Africa/Johannesburg' },
  );
  const goodFriday = easterDt.minus({ days: 2 }).toISODate();
  const familyDay = easterDt.plus({ days: 1 }).toISODate();
  if (goodFriday) holidays.add(goodFriday);
  if (familyDay) holidays.add(familyDay);

  return [...holidays].sort();
}

function buildHolidaySet(calendar: SlaCalendarConfig, startYear: number, endYear: number): Set<string> {
  const set = new Set<string>(calendar.customHolidays);
  if (calendar.useSouthAfricanPublicHolidays) {
    for (let y = startYear; y <= endYear; y += 1) {
      for (const h of getSouthAfricanPublicHolidays(y)) {
        set.add(h);
      }
    }
  }
  return set;
}

function isWorkingDay(dt: DateTime, workingDaysSet: Set<number>, holidays: Set<string>): boolean {
  if (!workingDaysSet.has(dt.weekday)) return false;
  const iso = dt.toISODate();
  if (iso && holidays.has(iso)) return false;
  return true;
}

/**
 * Adds `durationMinutes` to `startUtc` under either `calendar_hours` or `business_hours`
 * respecting `Africa/Johannesburg` working windows and South African public holidays.
 */
export function addSlaMinutes(
  startUtc: Date,
  durationMinutes: number,
  clockMode: SlaClockModeCode,
  calendar: SlaCalendarConfig,
): Date {
  if (durationMinutes <= 0) return new Date(startUtc.getTime());
  if (clockMode === 'calendar_hours') {
    return new Date(startUtc.getTime() + durationMinutes * 60_000);
  }

  const zone = calendar.timezone;
  const startMins = parseHhmm(calendar.businessStartHhmm);
  const endMins = parseHhmm(calendar.businessEndHhmm);
  const workingDaysSet = new Set(calendar.workingDays);

  let cursor = DateTime.fromJSDate(startUtc, { zone });
  // Pre-build holidays covering up to +3 years ahead (handles multi-month targets safely).
  const holidays = buildHolidaySet(calendar, cursor.year, cursor.year + 3);

  let remaining = durationMinutes;
  let guardDays = 0;

  while (remaining > 0 && guardDays < 1200) {
    guardDays += 1;
    if (!isWorkingDay(cursor, workingDaysSet, holidays)) {
      cursor = cursor.plus({ days: 1 }).startOf('day').plus({ minutes: startMins });
      continue;
    }

    const dayStart = cursor.startOf('day').plus({ minutes: startMins });
    const dayEnd = cursor.startOf('day').plus({ minutes: endMins });

    if (cursor < dayStart) {
      cursor = dayStart;
    }
    if (cursor >= dayEnd) {
      cursor = cursor.plus({ days: 1 }).startOf('day').plus({ minutes: startMins });
      continue;
    }

    const availMinutes = dayEnd.diff(cursor, 'minutes').minutes;
    if (remaining <= availMinutes) {
      cursor = cursor.plus({ minutes: remaining });
      remaining = 0;
    } else {
      remaining -= availMinutes;
      cursor = cursor.plus({ days: 1 }).startOf('day').plus({ minutes: startMins });
    }
  }

  return cursor.toJSDate();
}

/**
 * Computes raw active minutes between `startUtc` and `endUtc` under the specified clock mode
 * and calendar (before subtracting pause intervals).
 */
export function computeRawSlaMinutesBetween(
  startUtc: Date,
  endUtc: Date,
  clockMode: SlaClockModeCode,
  calendar: SlaCalendarConfig,
): number {
  if (endUtc.getTime() <= startUtc.getTime()) return 0;
  if (clockMode === 'calendar_hours') {
    return (endUtc.getTime() - startUtc.getTime()) / 60_000;
  }

  const zone = calendar.timezone;
  const startMins = parseHhmm(calendar.businessStartHhmm);
  const endMins = parseHhmm(calendar.businessEndHhmm);
  const workingDaysSet = new Set(calendar.workingDays);

  const startDt = DateTime.fromJSDate(startUtc, { zone });
  const endDt = DateTime.fromJSDate(endUtc, { zone });
  const holidays = buildHolidaySet(calendar, startDt.year, endDt.year + 1);

  let cursorDay = startDt.startOf('day');
  const lastDay = endDt.startOf('day');
  let totalMinutes = 0;
  let guardDays = 0;

  while (cursorDay <= lastDay && guardDays < 1500) {
    guardDays += 1;
    if (isWorkingDay(cursorDay, workingDaysSet, holidays)) {
      const winStart = cursorDay.plus({ minutes: startMins });
      const winEnd = cursorDay.plus({ minutes: endMins });
      const effectiveStart = startDt > winStart ? startDt : winStart;
      const effectiveEnd = endDt < winEnd ? endDt : winEnd;
      if (effectiveEnd > effectiveStart) {
        totalMinutes += effectiveEnd.diff(effectiveStart, 'minutes').minutes;
      }
    }
    cursorDay = cursorDay.plus({ days: 1 });
  }

  return Math.round(totalMinutes * 100) / 100;
}

/**
 * Computes effective elapsed SLA minutes between `startedAt` and `now`, subtracting any
 * overlapping pause intervals under the same clock mode & SA public-holiday calendar.
 */
export function computeEffectiveElapsedSlaMinutes(params: {
  startedAt: Date;
  now: Date;
  clockMode: SlaClockModeCode;
  calendar: SlaCalendarConfig;
  pauseIntervals?: readonly SlaPauseInterval[];
}): { elapsedMinutes: number; pausedMinutes: number } {
  const gross = computeRawSlaMinutesBetween(params.startedAt, params.now, params.clockMode, params.calendar);
  let pausedMinutes = 0;

  for (const interval of params.pauseIntervals ?? []) {
    const pStart = new Date(interval.pausedAt);
    const pEnd = interval.resumedAt ? new Date(interval.resumedAt) : params.now;
    const clampedStart = pStart > params.startedAt ? pStart : params.startedAt;
    const clampedEnd = pEnd < params.now ? pEnd : params.now;
    if (clampedEnd > clampedStart) {
      pausedMinutes += computeRawSlaMinutesBetween(
        clampedStart,
        clampedEnd,
        params.clockMode,
        params.calendar,
      );
    }
  }

  const roundedPaused = Math.round(pausedMinutes * 100) / 100;
  const elapsed = Math.max(0, Math.round((gross - roundedPaused) * 100) / 100);
  return { elapsedMinutes: elapsed, pausedMinutes: roundedPaused };
}

export interface EvaluateSlaClockInput {
  startedAt: Date;
  now: Date;
  clockMode: SlaClockModeCode;
  calendar: SlaCalendarConfig;
  target: SlaTargetConfig;
  pauseIntervals?: readonly SlaPauseInterval[];
  isPaused: boolean;
  respondedAt?: Date | null;
  resolvedAt?: Date | null;
  approachingNotifiedAt?: Date | null;
  breachNotifiedAt?: Date | null;
}

export interface EvaluateSlaClockResult {
  status: SlaClockStatusCode;
  elapsedMinutes: number;
  pausedMinutes: number;
  effectiveTargetMinutes: number;
  remainingMinutes: number;
  percentElapsed: number;
  responseDueAt: Date;
  resolutionDueAt: Date;
  withinGracePeriod: boolean;
  responseBreached: boolean;
  resolutionBreached: boolean;
  newlyApproaching: boolean;
  newlyBreached: boolean;
}

/**
 * Evaluates a single SLA clock against its configured target, business-hour / SA holiday calendar,
 * pause intervals, and synchronisation grace period (Phase 3 §19).
 */
export function evaluateSlaClock(input: EvaluateSlaClockInput): EvaluateSlaClockResult {
  const effectiveNow = input.resolvedAt ?? input.now;
  const { elapsedMinutes, pausedMinutes } = computeEffectiveElapsedSlaMinutes({
    startedAt: input.startedAt,
    now: effectiveNow,
    clockMode: input.clockMode,
    calendar: input.calendar,
    ...(input.pauseIntervals ? { pauseIntervals: input.pauseIntervals } : {}),
  });

  const totalTargetWithPause = input.target.resolutionTargetMinutes + Math.round(pausedMinutes);
  const responseTargetWithPause = input.target.responseTargetMinutes + Math.round(pausedMinutes);

  const responseDueAt = addSlaMinutes(
    input.startedAt,
    responseTargetWithPause,
    input.clockMode,
    input.calendar,
  );
  const resolutionDueAt = addSlaMinutes(
    input.startedAt,
    totalTargetWithPause,
    input.clockMode,
    input.calendar,
  );

  const grace = input.target.syncGracePeriodMinutes;
  const effectiveResponseBudget = input.target.responseTargetMinutes + grace;
  const effectiveResolutionBudget = input.target.resolutionTargetMinutes + grace;

  const responseElapsed = input.respondedAt
    ? computeEffectiveElapsedSlaMinutes({
        startedAt: input.startedAt,
        now: input.respondedAt,
        clockMode: input.clockMode,
        calendar: input.calendar,
        ...(input.pauseIntervals ? { pauseIntervals: input.pauseIntervals } : {}),
      }).elapsedMinutes
    : elapsedMinutes;

  const responseBreached = responseElapsed > effectiveResponseBudget;
  const resolutionBreached = elapsedMinutes > effectiveResolutionBudget;
  const withinGracePeriod =
    !resolutionBreached &&
    elapsedMinutes > input.target.resolutionTargetMinutes &&
    elapsedMinutes <= effectiveResolutionBudget;

  const percentElapsed = Math.min(
    999,
    Math.round((elapsedMinutes / Math.max(1, input.target.resolutionTargetMinutes)) * 1000) / 10,
  );
  const remainingMinutes = Math.round((effectiveResolutionBudget - elapsedMinutes) * 100) / 100;

  let status: SlaClockStatusCode;
  if (input.resolvedAt) {
    status = resolutionBreached ? 'breached' : 'met';
  } else if (input.isPaused) {
    status = 'paused';
  } else if (resolutionBreached || responseBreached) {
    status = 'breached';
  } else if (percentElapsed >= input.target.warningThresholdPercent) {
    status = 'approaching';
  } else {
    status = 'running';
  }

  const newlyApproaching =
    !input.resolvedAt && !input.isPaused && status === 'approaching' && !input.approachingNotifiedAt;

  const newlyBreached =
    !input.resolvedAt && !input.isPaused && status === 'breached' && !input.breachNotifiedAt;

  return {
    status,
    elapsedMinutes,
    pausedMinutes,
    effectiveTargetMinutes: input.target.resolutionTargetMinutes,
    remainingMinutes,
    percentElapsed,
    responseDueAt,
    resolutionDueAt,
    withinGracePeriod,
    responseBreached,
    resolutionBreached,
    newlyApproaching,
    newlyBreached,
  };
}

export interface DefaultSlaPolicyTemplate {
  code: string;
  name: string;
  description: string;
  category: SlaCategoryCode;
  config: SlaPolicyConfig;
}

/**
 * Three independent demonstration SLA policies (one per Phase 3 §19 category).
 * Explicitly marked `isDemonstrationTarget: true` — Municipal360 does not invent official municipal standards.
 */
export const DEFAULT_SLA_POLICY_TEMPLATES: readonly DefaultSlaPolicyTemplate[] = [
  {
    code: 'SLA-INT-DEMO-001',
    name: 'Integration Processing & Freshness SLA (Demo Target)',
    description:
      'Demonstration target for connector availability and Bronze-to-Silver ingestion turnaround (24x7 calendar hours with 30-min sync grace period).',
    category: 'integration_processing',
    config: {
      category: 'integration_processing',
      clockMode: 'calendar_hours',
      isDemonstrationTarget: true,
      calendar: {
        timezone: 'Africa/Johannesburg',
        workingDays: [1, 2, 3, 4, 5, 6, 7],
        businessStartHhmm: '00:00',
        businessEndHhmm: '23:59',
        useSouthAfricanPublicHolidays: false,
        customHolidays: [],
        pauseOnStates: ['maintenance_window'],
      },
      targets: [
        {
          severityOrPriority: 'critical',
          responseTargetMinutes: 30,
          resolutionTargetMinutes: 120,
          warningThresholdPercent: 75,
          syncGracePeriodMinutes: 30,
        },
        {
          severityOrPriority: 'high',
          responseTargetMinutes: 60,
          resolutionTargetMinutes: 240,
          warningThresholdPercent: 80,
          syncGracePeriodMinutes: 30,
        },
        {
          severityOrPriority: 'medium',
          responseTargetMinutes: 120,
          resolutionTargetMinutes: 480,
          warningThresholdPercent: 80,
          syncGracePeriodMinutes: 60,
        },
      ],
    },
  },
  {
    code: 'SLA-EXC-DEMO-001',
    name: 'Exception Investigation & Resolution SLA (Demo Target)',
    description:
      'Demonstration target for operational exception acknowledgement and verified resolution using South African business hours (Mon–Fri 08:00–16:30 SAST, excluding SA public holidays, pausing in action_required).',
    category: 'exception_resolution',
    config: {
      category: 'exception_resolution',
      clockMode: 'business_hours',
      isDemonstrationTarget: true,
      calendar: {
        timezone: 'Africa/Johannesburg',
        workingDays: [1, 2, 3, 4, 5],
        businessStartHhmm: '08:00',
        businessEndHhmm: '16:30',
        useSouthAfricanPublicHolidays: true,
        customHolidays: [],
        pauseOnStates: ['action_required'],
      },
      targets: [
        {
          severityOrPriority: 'critical',
          responseTargetMinutes: 120,
          resolutionTargetMinutes: 510,
          warningThresholdPercent: 75,
          syncGracePeriodMinutes: 0,
        },
        {
          severityOrPriority: 'high',
          responseTargetMinutes: 240,
          resolutionTargetMinutes: 1020,
          warningThresholdPercent: 80,
          syncGracePeriodMinutes: 0,
        },
        {
          severityOrPriority: 'medium',
          responseTargetMinutes: 510,
          resolutionTargetMinutes: 2550,
          warningThresholdPercent: 80,
          syncGracePeriodMinutes: 0,
        },
        {
          severityOrPriority: 'low',
          responseTargetMinutes: 1020,
          resolutionTargetMinutes: 5100,
          warningThresholdPercent: 85,
          syncGracePeriodMinutes: 0,
        },
      ],
    },
  },
  {
    code: 'SLA-SRV-DEMO-001',
    name: 'Municipal Service Delivery Indicator SLA (Demo Target)',
    description:
      'Demonstration-only service delivery monitoring target (not an official municipal standard; replace with approved municipal service charter configuration).',
    category: 'service_delivery',
    config: {
      category: 'service_delivery',
      clockMode: 'business_hours',
      isDemonstrationTarget: true,
      calendar: {
        timezone: 'Africa/Johannesburg',
        workingDays: [1, 2, 3, 4, 5],
        businessStartHhmm: '08:00',
        businessEndHhmm: '16:30',
        useSouthAfricanPublicHolidays: true,
        customHolidays: [],
        pauseOnStates: ['awaiting_access', 'external_dependency'],
      },
      targets: [
        {
          severityOrPriority: 'urgent',
          responseTargetMinutes: 240,
          resolutionTargetMinutes: 1020,
          warningThresholdPercent: 80,
          syncGracePeriodMinutes: 60,
        },
        {
          severityOrPriority: 'high',
          responseTargetMinutes: 510,
          resolutionTargetMinutes: 1530,
          warningThresholdPercent: 80,
          syncGracePeriodMinutes: 60,
        },
        {
          severityOrPriority: 'medium',
          responseTargetMinutes: 1020,
          resolutionTargetMinutes: 3570,
          warningThresholdPercent: 80,
          syncGracePeriodMinutes: 120,
        },
        {
          severityOrPriority: 'low',
          responseTargetMinutes: 1530,
          resolutionTargetMinutes: 5100,
          warningThresholdPercent: 85,
          syncGracePeriodMinutes: 120,
        },
      ],
    },
  },
];
