import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  DataClassification,
  IdempotencyRepository,
  OptimisticConcurrencyError,
  OrgUnitRepository,
  Prisma,
  SourceSystemEnvironment,
  SourceSystemRepository,
  SourceSystemStatus,
  type SourceSystem,
} from '@m360/database';
import { asSourceSystemSubject, sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { EntitlementService } from '../tenancy/entitlement.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  RegisterSourceSystemInput,
  SourceSystemsArgs,
  SourceSystemType,
  UpdateSourceSystemInput,
} from './connect.types.js';

/**
 * Municipal360 remains solely authoritative for assurance, exception, rule, workflow, SLA, and audit domains
 * (Phase 3 §7). External source systems may not claim ownership of these domains.
 */
const RESERVED_M360_DOMAINS = new Set([
  'exceptions',
  'reconciliation_results',
  'rules',
  'workflows',
  'sla_clocks',
  'audit_records',
]);

function mapSourceSystem(row: SourceSystem): SourceSystemType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    orgUnitId: row.orgUnitId,
    municipalEntity: row.municipalEntity,
    department: row.department,
    category: row.category,
    vendor: row.vendor,
    systemVersion: row.systemVersion,
    environment: row.environment,
    description: row.description,
    businessOwner: row.businessOwner,
    technicalOwner: row.technicalOwner,
    authoritativeDomains: row.authoritativeDomains,
    integrationMethods: row.integrationMethods,
    dataClassification: row.dataClassification,
    operationalStatus: row.operationalStatus,
    readOnlyMode: row.readOnlyMode,
    authorisationRef: row.authorisationRef,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function validateDomainGovernance(
  authoritativeDomains: readonly string[],
  environment: SourceSystemEnvironment,
  operationalStatus: SourceSystemStatus,
  authorisationRef: string | null | undefined,
  isSynthetic: boolean,
): string[] {
  const normalized = [
    ...new Set(authoritativeDomains.map((d) => d.trim().toLowerCase()).filter((d) => d.length > 0)),
  ];
  if (normalized.length === 0) {
    throw m360Error(
      M360ErrorCode.BadUserInput,
      'Source system must declare at least one authoritative business domain.',
    );
  }
  for (const domain of normalized) {
    if (RESERVED_M360_DOMAINS.has(domain)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Domain "${domain}" is reserved for Municipal360; an external source system cannot be marked authoritative for it.`,
      );
    }
  }

  // AGENTS.md C12: production active municipal integrations require a documented Integration Authorisation Record.
  if (environment === SourceSystemEnvironment.production && operationalStatus === SourceSystemStatus.active) {
    if (!authorisationRef || authorisationRef.trim().length < 3) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Active production source systems require an Integration Authorisation Record reference (AGENTS.md C12).',
      );
    }
    if (isSynthetic) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Synthetic systems must not be registered as active production systems (AGENTS.md C7).',
      );
    }
  }
  return normalized;
}

/**
 * Application service for the M360 Connect Source System Registry (`tenant.source_system`).
 * Enforces M360 Connect entitlements, 3-layer CASL `source_system` scoping, read-only assurance,
 * idempotent registration, optimistic concurrency, and hash-chained auditing.
 */
@Injectable()
export class SourceSystemService {
  private readonly repo = new SourceSystemRepository();
  private readonly orgUnitRepo = new OrgUnitRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(
    private readonly tenancy: TenantContextService,
    private readonly entitlements: EntitlementService,
  ) {}

  async list(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: SourceSystemsArgs,
  ): Promise<Connection<SourceSystemType>> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    const scopeWhere = sourceSystemWhereForAbility(ability, 'read');

    let afterCode: string | null = null;
    if (args.after) {
      const decoded = decodeCursor(args.after);
      if (!decoded) throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      afterCode = decoded;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.list(tx, {
        first: args.first,
        afterCode,
        category: args.category ?? null,
        operationalStatus: args.operationalStatus ?? null,
        environment: args.environment ?? null,
        search: args.search ?? null,
        scopeWhere,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.code),
      node: mapSourceSystem(row),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async findById(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<SourceSystemType | null> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    const scopeWhere = sourceSystemWhereForAbility(ability, 'read');

    const row = await this.tenancy.runInTenant(tenant, (tx) => this.repo.findById(tx, id, scopeWhere));
    if (!row) return null;
    if (!ability.can('read', asSourceSystemSubject({ id: row.id, code: row.code, category: row.category }))) {
      return null;
    }
    return mapSourceSystem(row);
  }

  async register(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RegisterSourceSystemInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<SourceSystemType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    if (!ability.can('create', 'SourceSystem')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to register source systems.');
    }

    const environment = input.environment ?? SourceSystemEnvironment.simulated;
    const operationalStatus = input.operationalStatus ?? SourceSystemStatus.simulated;
    const isSynthetic = tenant.isDemo
      ? true
      : (input.isSynthetic ?? environment === SourceSystemEnvironment.simulated);

    const authoritativeDomains = validateDomainGovernance(
      input.authoritativeDomains,
      environment,
      operationalStatus,
      input.authorisationRef,
      isSynthetic,
    );
    const integrationMethods = [
      ...new Set(input.integrationMethods.map((m) => m.trim().toLowerCase()).filter(Boolean)),
    ];
    if (integrationMethods.length === 0) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Provide at least one integration method.');
    }

    const requestHash = computeRequestHash('registerSourceSystem', input);

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const decision = await this.idempotencyRepo.begin<SourceSystemType>(
            tx,
            idempotencyKey,
            requestHash,
          );
          if (decision.kind === 'replay') {
            return decision.response;
          }
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              decision.reason === 'IN_PROGRESS'
                ? 'A request with this Idempotency-Key is already in progress.'
                : 'Idempotency-Key was already used with a different request payload.',
            );
          }
        }

        if (input.orgUnitId) {
          const unit = await this.orgUnitRepo.findById(tx, input.orgUnitId);
          if (!unit) {
            throw m360Error(
              M360ErrorCode.BadUserInput,
              'Referenced organisational unit does not exist in this tenant.',
            );
          }
        }

        const created = await this.repo.create(tx, {
          code: input.code.trim().toLowerCase(),
          name: input.name.trim(),
          orgUnitId: input.orgUnitId ?? null,
          municipalEntity: input.municipalEntity?.trim() ?? null,
          department: input.department?.trim() ?? null,
          category: input.category,
          vendor: input.vendor.trim(),
          systemVersion: input.systemVersion?.trim() ?? null,
          environment,
          description: input.description?.trim() ?? null,
          businessOwner: input.businessOwner?.trim() ?? null,
          technicalOwner: input.technicalOwner?.trim() ?? null,
          authoritativeDomains,
          integrationMethods,
          dataClassification: input.dataClassification ?? DataClassification.internal,
          operationalStatus,
          authorisationRef: input.authorisationRef?.trim() ?? null,
          isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'source_system.register',
          objectType: 'SourceSystem',
          objectId: created.id,
          diff: {
            code: created.code,
            category: created.category,
            environment: created.environment,
            authoritativeDomains: created.authoritativeDomains,
            readOnlyMode: created.readOnlyMode,
            isSynthetic: created.isSynthetic,
          },
          correlationId,
        });

        const mapped = mapSourceSystem(created);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw m360Error(M360ErrorCode.Conflict, `Source system code "${input.code}" already exists.`);
      }
      throw err;
    }
  }

  async update(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateSourceSystemInput,
    correlationId: string,
  ): Promise<SourceSystemType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    const scopeWhere = sourceSystemWhereForAbility(ability, 'update');

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.repo.findById(tx, input.id, scopeWhere);
        if (!existing) {
          throw m360Error(M360ErrorCode.NotFound, 'Source system not found.');
        }

        const nextEnv = input.environment ?? existing.environment;
        const nextStatus = input.operationalStatus ?? existing.operationalStatus;
        const nextAuthRef =
          input.authorisationRef !== undefined ? input.authorisationRef : existing.authorisationRef;
        const nextDomains = input.authoritativeDomains
          ? validateDomainGovernance(
              input.authoritativeDomains,
              nextEnv,
              nextStatus,
              nextAuthRef,
              existing.isSynthetic,
            )
          : validateDomainGovernance(
              existing.authoritativeDomains,
              nextEnv,
              nextStatus,
              nextAuthRef,
              existing.isSynthetic,
            );

        if (input.orgUnitId) {
          const unit = await this.orgUnitRepo.findById(tx, input.orgUnitId);
          if (!unit) {
            throw m360Error(
              M360ErrorCode.BadUserInput,
              'Referenced organisational unit does not exist in this tenant.',
            );
          }
        }

        const updated = await this.repo.update(tx, {
          id: input.id,
          expectedVersion: input.expectedVersion,
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.orgUnitId !== undefined ? { orgUnitId: input.orgUnitId } : {}),
          ...(input.municipalEntity !== undefined
            ? { municipalEntity: input.municipalEntity?.trim() ?? null }
            : {}),
          ...(input.department !== undefined ? { department: input.department?.trim() ?? null } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.vendor !== undefined ? { vendor: input.vendor.trim() } : {}),
          ...(input.systemVersion !== undefined
            ? { systemVersion: input.systemVersion?.trim() ?? null }
            : {}),
          ...(input.environment !== undefined ? { environment: input.environment } : {}),
          ...(input.description !== undefined ? { description: input.description?.trim() ?? null } : {}),
          ...(input.businessOwner !== undefined
            ? { businessOwner: input.businessOwner?.trim() ?? null }
            : {}),
          ...(input.technicalOwner !== undefined
            ? { technicalOwner: input.technicalOwner?.trim() ?? null }
            : {}),
          authoritativeDomains: nextDomains,
          ...(input.integrationMethods !== undefined
            ? {
                integrationMethods: [
                  ...new Set(input.integrationMethods.map((m) => m.trim().toLowerCase()).filter(Boolean)),
                ],
              }
            : {}),
          ...(input.dataClassification !== undefined ? { dataClassification: input.dataClassification } : {}),
          ...(input.operationalStatus !== undefined ? { operationalStatus: input.operationalStatus } : {}),
          ...(input.authorisationRef !== undefined
            ? { authorisationRef: input.authorisationRef?.trim() ?? null }
            : {}),
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'source_system.update',
          objectType: 'SourceSystem',
          objectId: updated.id,
          diff: {
            expectedVersion: input.expectedVersion,
            newVersion: updated.version,
            operationalStatus: updated.operationalStatus,
            environment: updated.environment,
          },
          correlationId,
        });

        return mapSourceSystem(updated);
      });
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }
}
