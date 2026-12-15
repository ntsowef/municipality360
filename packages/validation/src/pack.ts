import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';

import { canonicalConfigHash } from './canonical.js';
import { CONFIG_DOMAINS, validateConfigBody, type ConfigDomain, type ValidationIssue } from './schemas.js';

export const CONFIG_PROVENANCES = ['national_prescribed', 'municipal_policy', 'm360_suggested'] as const;
export type ConfigProvenanceValue = (typeof CONFIG_PROVENANCES)[number];

const packItemSchema = z.object({
  domain: z.enum(CONFIG_DOMAINS),
  key: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,159}$/),
  description: z.string().max(500).optional(),
  schemaRef: z.string().min(3).max(120),
  provenance: z.enum(CONFIG_PROVENANCES),
  sourceCitation: z.string().min(3).max(500),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effectiveTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  body: z.record(z.string(), z.unknown()),
});

const packEnvelopeSchema = z.object({
  packVersion: z.literal(1),
  packId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,80}$/),
  title: z.string().min(2).max(200),
  generatedAt: z.string().min(10).max(40),
  itemsSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  items: z.array(packItemSchema).min(1).max(200),
});

export interface ConfigPackItem {
  domain: ConfigDomain;
  key: string;
  description?: string;
  schemaRef: string;
  provenance: ConfigProvenanceValue;
  sourceCitation: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  body: Record<string, unknown>;
}

export interface ConfigPack {
  packVersion: 1;
  packId: string;
  title: string;
  generatedAt: string;
  itemsSha256: string;
  items: ConfigPackItem[];
}

export interface ConfigPackParseResult {
  valid: boolean;
  pack?: ConfigPack;
  issues: ValidationIssue[];
}

/**
 * Parses and validates a YAML configuration pack (E5-6, CFG-6).
 * Validates envelope structure, optional SHA-256 manifest digest, effective-date ordering,
 * mandatory provenance/sourceCitation, and every item body against `@m360/validation`.
 */
export function parseConfigPackYaml(yamlContent: string): ConfigPackParseResult {
  let raw: unknown;
  try {
    raw = parseYaml(yamlContent);
  } catch (err) {
    return {
      valid: false,
      issues: [{ path: '$', message: `Invalid YAML: ${err instanceof Error ? err.message : String(err)}` }],
    };
  }

  const parsed = packEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      issues: parsed.error.issues.map((i) => ({
        path: i.path.length > 0 ? i.path.join('.') : '$',
        message: i.message,
      })),
    };
  }

  const issues: ValidationIssue[] = [];
  const data = parsed.data;
  const computedSha = canonicalConfigHash(data.items);
  if (data.itemsSha256 && data.itemsSha256 !== computedSha) {
    issues.push({
      path: 'itemsSha256',
      message: `Pack integrity mismatch: expected ${data.itemsSha256}, computed ${computedSha}.`,
    });
  }

  const validatedItems: ConfigPackItem[] = [];
  data.items.forEach((item, idx) => {
    if (item.effectiveTo && item.effectiveTo <= item.effectiveFrom) {
      issues.push({
        path: `items.${idx}.effectiveTo`,
        message: 'effectiveTo must be strictly after effectiveFrom.',
      });
    }
    const bodyResult = validateConfigBody(item.domain, item.schemaRef, item.body);
    if (!bodyResult.valid) {
      for (const issue of bodyResult.issues) {
        issues.push({
          path: `items.${idx}.body.${issue.path}`,
          message: issue.message,
        });
      }
    } else {
      validatedItems.push({
        domain: item.domain,
        key: item.key,
        description: item.description,
        schemaRef: item.schemaRef,
        provenance: item.provenance,
        sourceCitation: item.sourceCitation,
        effectiveFrom: item.effectiveFrom,
        effectiveTo: item.effectiveTo ?? null,
        body: bodyResult.parsed ?? item.body,
      });
    }
  });

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  return {
    valid: true,
    issues: [],
    pack: {
      packVersion: 1,
      packId: data.packId,
      title: data.title,
      generatedAt: data.generatedAt,
      itemsSha256: computedSha,
      items: validatedItems,
    },
  };
}

/** Serialises a configuration pack to YAML with a computed canonical SHA-256 integrity hash. */
export function serializeConfigPackYaml(input: {
  packId: string;
  title: string;
  generatedAt?: string;
  items: ConfigPackItem[];
}): { yaml: string; itemsSha256: string } {
  const itemsSha256 = canonicalConfigHash(input.items);
  const pack: ConfigPack = {
    packVersion: 1,
    packId: input.packId,
    title: input.title,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    itemsSha256,
    items: input.items,
  };
  return { yaml: stringifyYaml(pack), itemsSha256 };
}
