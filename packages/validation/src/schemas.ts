import { z } from 'zod';

export const CONFIG_DOMAINS = [
  'profile',
  'organisation',
  'geography',
  'modules',
  'source_systems',
  'roles_scopes',
  'retention',
  'calendars',
  'sla_policies',
  'tariffs',
  'rules',
  'workflows',
] as const;

export type ConfigDomain = (typeof CONFIG_DOMAINS)[number];

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ConfigValidationResult {
  valid: boolean;
  schemaRef: string;
  domain: string;
  issues: ValidationIssue[];
  parsed?: Record<string, unknown>;
}

export interface ConfigSchemaDescriptor {
  schemaRef: string;
  domain: ConfigDomain;
  version: number;
  title: string;
  description: string;
  jsonSchema: Record<string, unknown>;
}

interface RegisteredSchema {
  schemaRef: string;
  domain: ConfigDomain;
  version: number;
  title: string;
  description: string;
  schema: z.ZodType;
  semanticValidate?: (value: Record<string, unknown>) => ValidationIssue[];
}

const ISO_DURATION_RE = /^P(?!$)(\d+D)?(T(\d+H)?(\d+M)?(\d+S)?)?$/;
const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const profileSchema = z.object({
  displayName: z.string().min(2).max(200),
  demarcationCode: z
    .string()
    .regex(/^[A-Z]{2,4}[0-9]{0,3}$/)
    .optional(),
  financialYearStartMonth: z.number().int().min(1).max(12),
  timezone: z.string().min(2).max(80),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('ZAR'),
  languages: z.array(z.string().min(2).max(20)).min(1).max(11),
  logoUrl: z.url().optional(),
});

const organisationSchema = z.object({
  defaultHierarchyDepth: z.number().int().min(1).max(6),
  allowedKinds: z.array(z.enum(['municipal_entity', 'department', 'directorate', 'depot'])).min(1),
  requireParentForDepots: z.boolean().default(true),
});

const geographySchema = z.object({
  defaultSrid: z.literal(4326),
  metricEpsg: z.number().int().min(2046).max(2055).optional(),
  boundarySource: z.string().min(2).max(200),
  refreshIntervalDays: z.number().int().min(1).max(3650),
});

const modulesSchema = z.object({
  enabledModules: z.array(z.string().min(2).max(64)),
  featureFlags: z.record(z.string().min(1).max(80), z.boolean()).default({}),
});

const sourceSystemsSchema = z.object({
  systems: z.array(
    z.object({
      code: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
      name: z.string().min(2).max(200),
      category: z.enum(['erp', 'billing', 'crm', 'fsm', 'gis', 'metering', 'vending', 'telematics', 'other']),
      vendor: z.string().min(1).max(120),
      environment: z.enum(['simulated', 'staging', 'production']),
      // AGENTS.md C3: initial deployments are strictly read-only towards municipal systems.
      readOnly: z.literal(true),
    }),
  ),
});

const rolesScopesSchema = z.object({
  enforceMfa: z.literal(true),
  sessionIdleTimeoutMinutes: z.number().int().min(5).max(480),
  sessionAbsoluteTimeoutMinutes: z.number().int().min(30).max(1440),
  segregationOfDuties: z.array(
    z.object({
      actionA: z.string().min(2).max(120),
      actionB: z.string().min(2).max(120),
      reason: z.string().min(3).max(300),
    }),
  ),
});

const retentionSchema = z.object({
  auditDays: z.number().int().min(365).max(36500),
  bronzeDays: z.number().int().min(30).max(36500),
  silverDays: z.number().int().min(30).max(36500),
  evidenceDays: z.number().int().min(365).max(36500),
  archiveAction: z.enum(['archive_parquet', 'retain']),
});

const calendarsSchema = z.object({
  timezone: z.string().min(2).max(80),
  workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  workdayStart: z.string().regex(HH_MM_RE),
  workdayEnd: z.string().regex(HH_MM_RE),
  publicHolidays: z.array(
    z.object({
      date: z.string().regex(ISO_DATE_RE),
      name: z.string().min(2).max(120),
    }),
  ),
});

const slaPoliciesSchema = z.object({
  calendarRef: z.string().min(2).max(160),
  clockStart: z.string().min(2).max(80),
  pauseStates: z.array(z.string().min(1).max(80)),
  targets: z
    .array(
      z.object({
        category: z.string().min(2).max(120),
        priority: z.string().min(1).max(32),
        acknowledge: z.string().min(2).max(32),
        resolve: z.string().min(2).max(32),
      }),
    )
    .min(1),
  staleAfter: z.string().min(2).max(32).optional(),
});

const tariffsSchema = z.object({
  service: z.enum(['water', 'electricity', 'sanitation', 'refuse', 'property_rates']),
  customerCategory: z.string().min(2).max(80),
  unit: z.enum(['kl', 'kWh', 'kg', 'unit', 'month']),
  vatInclusive: z.boolean(),
  councilResolutionRef: z.string().min(2).max(200),
  blocks: z
    .array(
      z.object({
        from: z.number().min(0),
        to: z.number().positive().nullable(),
        // Null rate allowed for unpopulated published tariff templates (MUNICIPAL_CONFIGURATION §4.3).
        rate: z.number().min(0).nullable(),
      }),
    )
    .min(1),
  fixedCharges: z
    .array(
      z.object({
        code: z.string().min(1).max(64),
        amount: z.number().min(0).nullable(),
      }),
    )
    .default([]),
});

const rulesSchema = z.object({
  template: z.string().regex(/^[a-z][a-z0-9_]{1,80}$/),
  templateVersion: z.number().int().min(1),
  params: z.record(z.string(), z.unknown()),
  policyReference: z.string().min(2).max(300).optional(),
});

const workflowsSchema = z.object({
  states: z.array(z.string().min(1).max(64)).min(2),
  transitions: z
    .array(
      z.object({
        from: z.string().min(1).max(64),
        to: z.string().min(1).max(64),
        roles: z.array(z.string().min(1).max(64)).min(1),
        require: z.array(z.string().min(1).max(64)).optional(),
      }),
    )
    .min(1),
  segregationOfDuties: z
    .array(
      z.object({
        notSameUser: z.array(z.string().min(3).max(120)).min(2),
      }),
    )
    .default([]),
  confirmedRecoverableAmountEditableIn: z.array(z.string().min(1).max(64)).default([]),
});

const REGISTRY: readonly RegisteredSchema[] = [
  {
    schemaRef: 'm360.config.profile.v1',
    domain: 'profile',
    version: 1,
    title: 'Municipality Profile (v1)',
    description:
      'Municipality display identity, financial year start month, IANA timezone, currency, and languages.',
    schema: profileSchema,
    semanticValidate: (v) => {
      const tz = typeof v['timezone'] === 'string' ? v['timezone'] : '';
      return isValidIanaTimezone(tz) ? [] : [{ path: 'timezone', message: `Unknown IANA timezone "${tz}".` }];
    },
  },
  {
    schemaRef: 'm360.config.organisation.v1',
    domain: 'organisation',
    version: 1,
    title: 'Organisation Hierarchy Rules (v1)',
    description: 'Permitted organisational unit kinds and hierarchy constraints.',
    schema: organisationSchema,
  },
  {
    schemaRef: 'm360.config.geography.v1',
    domain: 'geography',
    version: 1,
    title: 'Geography Reference Settings (v1)',
    description: 'Spatial reference systems (WGS 84 + Hartebeesthoek94 Lo zone) and boundary refresh rules.',
    schema: geographySchema,
  },
  {
    schemaRef: 'm360.config.modules.v1',
    domain: 'modules',
    version: 1,
    title: 'Module Feature Flags (v1)',
    description: 'Tenant-level enabled modules (within licence) and feature flags.',
    schema: modulesSchema,
  },
  {
    schemaRef: 'm360.config.source_systems.v1',
    domain: 'source_systems',
    version: 1,
    title: 'Source Systems Inventory (v1)',
    description: 'Read-only inventory of municipal source systems (AGENTS.md C3).',
    schema: sourceSystemsSchema,
  },
  {
    schemaRef: 'm360.config.roles_scopes.v1',
    domain: 'roles_scopes',
    version: 1,
    title: 'Roles, Session Limits & Segregation of Duties (v1)',
    description: 'Tenant session timeouts, mandatory MFA, and segregation-of-duties constraints.',
    schema: rolesScopesSchema,
    semanticValidate: (v) => {
      const idle = Number(v['sessionIdleTimeoutMinutes']);
      const abs = Number(v['sessionAbsoluteTimeoutMinutes']);
      return idle <= abs
        ? []
        : [
            {
              path: 'sessionIdleTimeoutMinutes',
              message: 'Idle timeout must not exceed absolute session timeout.',
            },
          ];
    },
  },
  {
    schemaRef: 'm360.config.retention.v1',
    domain: 'retention',
    version: 1,
    title: 'Data Retention Policy (v1)',
    description: 'Retention periods in days per dataset class and archival action.',
    schema: retentionSchema,
  },
  {
    schemaRef: 'm360.config.calendars.v1',
    domain: 'calendars',
    version: 1,
    title: 'Working Calendar & Public Holidays (v1)',
    description: 'Business hours, working weekdays, and public holidays for SLA calculations.',
    schema: calendarsSchema,
    semanticValidate: (v) => {
      const issues: ValidationIssue[] = [];
      const tz = typeof v['timezone'] === 'string' ? v['timezone'] : '';
      if (!isValidIanaTimezone(tz)) {
        issues.push({ path: 'timezone', message: `Unknown IANA timezone "${tz}".` });
      }
      const start = typeof v['workdayStart'] === 'string' ? v['workdayStart'] : '';
      const end = typeof v['workdayEnd'] === 'string' ? v['workdayEnd'] : '';
      if (start >= end) {
        issues.push({ path: 'workdayEnd', message: 'workdayEnd must be strictly later than workdayStart.' });
      }
      return issues;
    },
  },
  {
    schemaRef: 'm360.config.sla_policies.v1',
    domain: 'sla_policies',
    version: 1,
    title: 'Service SLA Policy (v1)',
    description: 'Response and resolution targets with ISO-8601 durations and pause states.',
    schema: slaPoliciesSchema,
    semanticValidate: (v) => {
      const issues: ValidationIssue[] = [];
      const targets = Array.isArray(v['targets'])
        ? (v['targets'] as Array<{ acknowledge: string; resolve: string }>)
        : [];
      targets.forEach((t, idx) => {
        if (!ISO_DURATION_RE.test(t.acknowledge)) {
          issues.push({
            path: `targets.${idx}.acknowledge`,
            message: `Invalid ISO-8601 duration "${t.acknowledge}".`,
          });
        }
        if (!ISO_DURATION_RE.test(t.resolve)) {
          issues.push({
            path: `targets.${idx}.resolve`,
            message: `Invalid ISO-8601 duration "${t.resolve}".`,
          });
        }
      });
      const stale = v['staleAfter'];
      if (typeof stale === 'string' && !ISO_DURATION_RE.test(stale)) {
        issues.push({ path: 'staleAfter', message: `Invalid ISO-8601 duration "${stale}".` });
      }
      return issues;
    },
  },
  {
    schemaRef: 'm360.config.tariffs.v1',
    domain: 'tariffs',
    version: 1,
    title: 'Tariff Schedule (v1)',
    description: 'Block-stepped service tariff schedule with council resolution reference.',
    schema: tariffsSchema,
    semanticValidate: (v) => {
      const issues: ValidationIssue[] = [];
      const blocks = Array.isArray(v['blocks'])
        ? (v['blocks'] as Array<{ from: number; to: number | null; rate: number | null }>)
        : [];
      for (let i = 0; i < blocks.length; i += 1) {
        const cur = blocks[i];
        if (!cur) continue;
        if (cur.to !== null && cur.to <= cur.from) {
          issues.push({ path: `blocks.${i}.to`, message: 'Block upper bound must exceed lower bound.' });
        }
        if (i < blocks.length - 1) {
          const next = blocks[i + 1];
          if (cur.to === null) {
            issues.push({
              path: `blocks.${i}.to`,
              message: 'Only the final tariff block may be unbounded (to: null).',
            });
          } else if (next && cur.to !== next.from) {
            issues.push({
              path: `blocks.${i + 1}.from`,
              message: `Tariff blocks must be contiguous: expected from=${cur.to}, got ${next.from}.`,
            });
          }
        }
      }
      return issues;
    },
  },
  {
    schemaRef: 'm360.config.rules.v1',
    domain: 'rules',
    version: 1,
    title: 'Detection Rule Instance (v1)',
    description: 'Declarative rule instance bound to a generic TypeScript rule template (ADR-0020).',
    schema: rulesSchema,
  },
  {
    schemaRef: 'm360.config.workflows.v1',
    domain: 'workflows',
    version: 1,
    title: 'Workflow Definition (v1)',
    description: 'Declarative exception workflow states, transitions, and segregation of duties.',
    schema: workflowsSchema,
    semanticValidate: (v) => {
      const issues: ValidationIssue[] = [];
      const stateSet = new Set(Array.isArray(v['states']) ? (v['states'] as string[]) : []);
      const transitions = Array.isArray(v['transitions'])
        ? (v['transitions'] as Array<{ from: string; to: string }>)
        : [];
      transitions.forEach((tr, idx) => {
        if (!stateSet.has(tr.from)) {
          issues.push({ path: `transitions.${idx}.from`, message: `Unknown state "${tr.from}".` });
        }
        if (!stateSet.has(tr.to)) {
          issues.push({ path: `transitions.${idx}.to`, message: `Unknown state "${tr.to}".` });
        }
      });
      const editable = Array.isArray(v['confirmedRecoverableAmountEditableIn'])
        ? (v['confirmedRecoverableAmountEditableIn'] as string[])
        : [];
      editable.forEach((st, idx) => {
        if (!stateSet.has(st)) {
          issues.push({
            path: `confirmedRecoverableAmountEditableIn.${idx}`,
            message: `Unknown state "${st}".`,
          });
        }
      });
      return issues;
    },
  },
];

const REGISTRY_BY_REF = new Map<string, RegisteredSchema>(REGISTRY.map((entry) => [entry.schemaRef, entry]));

/** Lists all registered configuration schemas with their generated Draft 2020-12 JSON Schemas. */
export function listConfigSchemas(domain?: string): ConfigSchemaDescriptor[] {
  return REGISTRY.filter((entry) => !domain || entry.domain === domain).map((entry) => ({
    schemaRef: entry.schemaRef,
    domain: entry.domain,
    version: entry.version,
    title: entry.title,
    description: entry.description,
    jsonSchema: z.toJSONSchema(entry.schema),
  }));
}

/** Returns the generated JSON Schema for a specific `schemaRef`, or null if unregistered. */
export function getConfigJsonSchema(schemaRef: string): Record<string, unknown> | null {
  const entry = REGISTRY_BY_REF.get(schemaRef);
  if (!entry) return null;
  return z.toJSONSchema(entry.schema);
}

/**
 * Validates a configuration body against the registered Zod schema (structural) and domain semantic
 * validator (CFG-1, MUNICIPAL_CONFIGURATION §5). Fails closed on unknown schemas or domain mismatches.
 */
export function validateConfigBody(domain: string, schemaRef: string, body: unknown): ConfigValidationResult {
  const entry = REGISTRY_BY_REF.get(schemaRef);
  if (!entry) {
    return {
      valid: false,
      schemaRef,
      domain,
      issues: [{ path: 'schemaRef', message: `Unknown configuration schema "${schemaRef}".` }],
    };
  }
  if (entry.domain !== domain) {
    return {
      valid: false,
      schemaRef,
      domain,
      issues: [
        {
          path: 'domain',
          message: `Schema "${schemaRef}" belongs to domain "${entry.domain}", not "${domain}".`,
        },
      ],
    };
  }

  const parsed = entry.schema.safeParse(body);
  if (!parsed.success) {
    return {
      valid: false,
      schemaRef,
      domain,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.join('.') : '$',
        message: issue.message,
      })),
    };
  }

  const record = parsed.data as Record<string, unknown>;
  const semanticIssues = entry.semanticValidate ? entry.semanticValidate(record) : [];
  if (semanticIssues.length > 0) {
    return {
      valid: false,
      schemaRef,
      domain,
      issues: semanticIssues,
    };
  }

  return {
    valid: true,
    schemaRef,
    domain,
    issues: [],
    parsed: record,
  };
}
