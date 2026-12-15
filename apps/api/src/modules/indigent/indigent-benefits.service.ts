import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  BenefitAssociationMode,
  computeRequestHash,
  IdempotencyRepository,
  IndigentBenefitsC9Error,
  IndigentBenefitsRepository,
  IndigentBenefitsSodError,
  IndigentConcurrencyError,
  IndigentEntityNotFoundError,
  IndigentInvalidStateError,
  OutboxRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  type BenefitAllocationWithRelations,
  type BenefitPackageWithRelations,
  type BenefitType,
  type DebtReliefApplicationWithRelations,
} from '@m360/database';
import {
  generateSyntheticIndigentSprint10Dataset,
  maskPersonalName,
  type BenefitPackageItem,
} from '@m360/indigent-engine';
import type { AppAbility } from '@m360/permissions';
import { recordIndigentBenefit, recordIndigentOperation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AuthoriseIndigentBenefitAllocationInput,
  ConfirmIndigentDebtReliefAppliedInput,
  CreateIndigentBenefitAllocationInput,
  CreateIndigentDebtReliefApplicationInput,
  DecideIndigentDebtReliefApplicationInput,
  ImportSyntheticIndigentSprint10Input,
  IndigentBenefitAllocationRecordType,
  IndigentBenefitAllocationsArgs,
  IndigentBenefitPackageEntitlementType,
  IndigentBenefitPackageRecordType,
  IndigentBenefitPackagesArgs,
  IndigentBenefitsSummaryType,
  IndigentBenefitTypeRecordType,
  IndigentBenefitTypesArgs,
  IndigentDebtReliefApplicationsArgs,
  IndigentDebtReliefRecordType,
  IndigentSprint10SyntheticImportResultType,
  LinkBenefitAllocationAccountMeterInput,
  UpdateIndigentBenefitAllocationStatusInput,
  UpsertIndigentBenefitPackageInput,
  UpsertIndigentBenefitTypeInput,
} from './indigent-benefits.types.js';

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function asOptionalDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  return null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string');
}

function parsePackageEntitlements(value: unknown): IndigentBenefitPackageEntitlementType[] {
  if (!Array.isArray(value)) return [];
  const items: IndigentBenefitPackageEntitlementType[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const code = typeof rec.benefitTypeCode === 'string' ? rec.benefitTypeCode : '';
    const mode =
      typeof rec.defaultAssociationMode === 'string'
        ? (rec.defaultAssociationMode as BenefitAssociationMode)
        : BenefitAssociationMode.direct_municipal_account;
    if (!code) continue;
    items.push({
      benefitTypeCode: code,
      monthlyQuantityOverride:
        typeof rec.monthlyQuantityOverride === 'string' ? rec.monthlyQuantityOverride : null,
      monthlyValueCapZarOverride:
        typeof rec.monthlyValueCapZarOverride === 'string' ? rec.monthlyValueCapZarOverride : null,
      ratesRebatePctOverride:
        typeof rec.ratesRebatePctOverride === 'string' ? rec.ratesRebatePctOverride : null,
      defaultAssociationMode: mode,
    });
  }
  return items;
}

function mapBenefitType(row: BenefitType): IndigentBenefitTypeRecordType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    category: row.category,
    unitType: row.unitType,
    monthlyQuantityAllowance: row.monthlyQuantityAllowance
      ? row.monthlyQuantityAllowance.toFixed(4)
      : null,
    monthlySubsidyCapZar: row.monthlySubsidyCapZar ? row.monthlySubsidyCapZar.toFixed(2) : null,
    ratesRebatePercentage: row.ratesRebatePercentage ? row.ratesRebatePercentage.toFixed(2) : null,
    supportsAccountlessHouseholds: row.supportsAccountlessHouseholds,
    councilResolutionRef: row.councilResolutionRef,
    isDemonstrationSchedule: row.isDemonstrationSchedule,
    description: row.description,
    isActive: row.isActive,
    isSynthetic: row.isSynthetic,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    version: row.version,
  };
}

function mapBenefitPackage(row: BenefitPackageWithRelations): IndigentBenefitPackageRecordType {
  return {
    id: row.id,
    policyVersionId: row.policyVersionId,
    policyCode: row.policyVersion.policy.code,
    policyVersionNumber: row.policyVersion.versionNumber,
    packageCode: row.packageCode,
    name: row.name,
    eligibilityTier: row.eligibilityTier,
    supportsAccountlessHouseholds: row.supportsAccountlessHouseholds,
    entitlements: parsePackageEntitlements(row.entitlementsJson),
    packageSnapshotSha256: row.packageSnapshotSha256,
    councilResolutionRef: row.councilResolutionRef,
    isDemonstrationPackage: row.isDemonstrationPackage,
    description: row.description,
    isActive: row.isActive,
    isSynthetic: row.isSynthetic,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    version: row.version,
  };
}

function mapBenefitAllocation(
  row: BenefitAllocationWithRelations,
): IndigentBenefitAllocationRecordType {
  return {
    id: row.id,
    allocationRef: row.allocationRef,
    registrationId: row.registrationId,
    registrationRef: row.registration.registrationRef,
    beneficiaryId: row.beneficiaryId,
    beneficiaryRef: row.beneficiary.beneficiaryRef,
    beneficiaryNameMasked: maskPersonalName(row.beneficiary.primaryNameDisplay),
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    wardCode: row.household.wardCode,
    benefitPackageId: row.benefitPackageId,
    packageCode: row.benefitPackage.packageCode,
    benefitTypeId: row.benefitTypeId,
    benefitTypeCode: row.benefitType.code,
    benefitTypeName: row.benefitType.name,
    benefitCategory: row.benefitType.category,
    unitType: row.benefitType.unitType,
    associationMode: row.associationMode,
    customerAccountId: row.customerAccountId,
    municipalAccountRef: row.municipalAccountRef ?? row.customerAccount?.accountNumber ?? null,
    meterId: row.meterId,
    meterNumberRef: row.meterNumberRef ?? row.meter?.meterNumber ?? null,
    communalPointRef: row.communalPointRef,
    effectiveFrom: toIsoDate(row.effectiveFrom),
    effectiveTo: toIsoDate(row.effectiveTo),
    allocatedMonthlyQuantity: row.allocatedMonthlyQuantity
      ? row.allocatedMonthlyQuantity.toFixed(4)
      : null,
    allocatedMonthlyValueZar: row.allocatedMonthlyValueZar
      ? row.allocatedMonthlyValueZar.toFixed(2)
      : null,
    allocationStatus: row.allocationStatus,
    deliveryState: row.deliveryState,
    essentialServicesProtected: row.essentialServicesProtected,
    notes: row.notes,
    statusReason: row.statusReason,
    createdBy: row.createdBy,
    authorisedBy: row.authorisedBy,
    authorisedAt: row.authorisedAt,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapDebtRelief(row: DebtReliefApplicationWithRelations): IndigentDebtReliefRecordType {
  return {
    id: row.id,
    debtReliefRef: row.debtReliefRef,
    registrationId: row.registrationId,
    registrationRef: row.registration.registrationRef,
    beneficiaryId: row.beneficiaryId,
    beneficiaryRef: row.beneficiary.beneficiaryRef,
    beneficiaryNameMasked: maskPersonalName(row.beneficiary.primaryNameDisplay),
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    wardCode: row.household.wardCode,
    policyVersionId: row.policyVersionId,
    policyCode: row.policyVersion.policy.code,
    policyVersionNumber: row.policyVersion.versionNumber,
    customerAccountId: row.customerAccountId,
    municipalAccountRef: row.municipalAccountRef ?? row.customerAccount?.accountNumber ?? null,
    arrearsBalanceAsOfZar: row.arrearsBalanceAsOfZar.toFixed(2),
    requestedWriteOffZar: row.requestedWriteOffZar.toFixed(2),
    approvedWriteOffZar: row.approvedWriteOffZar ? row.approvedWriteOffZar.toFixed(2) : null,
    verifiedAppliedZar: row.verifiedAppliedZar ? row.verifiedAppliedZar.toFixed(2) : null,
    writeOffConditionSummary: row.writeOffConditionSummary,
    requiresExternalErpExecution: row.requiresExternalErpExecution,
    erpJournalRef: row.erpJournalRef,
    councilResolutionRef: row.councilResolutionRef,
    supportingDocumentIds: stringArray(row.supportingDocumentIds),
    status: row.status,
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    decisionSnapshotSha256: row.decisionSnapshotSha256,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    verificationNote: row.verificationNote,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function hydrateBenefitTypeReplay(raw: unknown): IndigentBenefitTypeRecordType {
  const rec = raw as Record<string, unknown>;
  return {
    ...(rec as unknown as IndigentBenefitTypeRecordType),
    createdAt: asOptionalDate(rec.createdAt) ?? new Date(),
  };
}

function hydrateBenefitPackageReplay(raw: unknown): IndigentBenefitPackageRecordType {
  const rec = raw as Record<string, unknown>;
  return {
    ...(rec as unknown as IndigentBenefitPackageRecordType),
    createdAt: asOptionalDate(rec.createdAt) ?? new Date(),
  };
}

function hydrateBenefitAllocationReplay(raw: unknown): IndigentBenefitAllocationRecordType {
  const rec = raw as Record<string, unknown>;
  return {
    ...(rec as unknown as IndigentBenefitAllocationRecordType),
    authorisedAt: asOptionalDate(rec.authorisedAt),
  };
}

function hydrateDebtReliefReplay(raw: unknown): IndigentDebtReliefRecordType {
  const rec = raw as Record<string, unknown>;
  return {
    ...(rec as unknown as IndigentDebtReliefRecordType),
    submittedAt: asOptionalDate(rec.submittedAt) ?? new Date(),
    decidedAt: asOptionalDate(rec.decidedAt),
    verifiedAt: asOptionalDate(rec.verifiedAt),
  };
}

/**
 * Application service for Phase 4C — Sprint 10 M360 Indigent Benefit Packages,
 * Account/Meter Associations (strictly independent of M360 Revenue licence),
 * Benefit Allocations & Approved Debt Relief Applications (C3/C4/C5/C7/C8/C9).
 */
@Injectable()
export class IndigentBenefitsService {
  private readonly repo = new IndigentBenefitsRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(
    private readonly tenancy: TenantContextService,
    private readonly securityEvents: SecurityEventService,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  private assertSyntheticAllowed(tenant: ResolvedTenantContext, isSynthetic?: boolean): void {
    if (isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic demonstration indigent benefit records cannot enter a production tenant database (AGENTS.md C7).',
      );
    }
  }

  private rethrowDomainError(err: unknown): never {
    if (err instanceof IndigentEntityNotFoundError) {
      throw m360Error(M360ErrorCode.NotFound, err.message);
    }
    if (err instanceof IndigentBenefitsSodError) {
      throw m360Error(M360ErrorCode.Forbidden, err.message);
    }
    if (err instanceof IndigentBenefitsC9Error) {
      throw m360Error(M360ErrorCode.BadUserInput, err.message);
    }
    if (err instanceof IndigentConcurrencyError) {
      throw m360Error(M360ErrorCode.Conflict, err.message);
    }
    if (err instanceof IndigentInvalidStateError) {
      throw m360Error(M360ErrorCode.BadUserInput, err.message);
    }
    throw err;
  }

  private async logAuthorisationEvent(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    eventType: string,
    resource: string,
    correlationId: string,
  ): Promise<void> {
    await this.securityEvents.recordBestEffort(tenant, {
      severity: SecurityEventSeverity.warning,
      category: SecurityEventCategory.authorisation,
      eventType,
      actor: principal.subject,
      outcome: SecurityEventOutcome.denied,
      resource,
      correlationId,
    });
  }

  async getBenefitsSummary(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
  ): Promise<IndigentBenefitsSummaryType> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent benefit summaries.');
    }
    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, (tx) => this.repo.getBenefitsSummary(tx));
      recordIndigentOperation({
        operation: 'benefits_summary',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordIndigentOperation({
        operation: 'benefits_summary',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async listBenefitTypes(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentBenefitTypesArgs,
  ): Promise<IndigentBenefitTypeRecordType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent benefit types.');
    }
    const start = Date.now();
    try {
      const rows = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listBenefitTypes(tx, {
          ...(args.category ? { category: args.category } : {}),
          ...(args.isActive !== undefined && args.isActive !== null ? { isActive: args.isActive } : {}),
        }),
      );
      recordIndigentOperation({
        operation: 'list_benefit_types',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return rows.map(mapBenefitType);
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_benefit_types',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async listBenefitPackages(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentBenefitPackagesArgs,
  ): Promise<IndigentBenefitPackageRecordType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent benefit packages.');
    }
    const start = Date.now();
    try {
      const rows = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listBenefitPackages(tx, {
          ...(args.policyVersionId ? { policyVersionId: args.policyVersionId } : {}),
          ...(args.isActive !== undefined && args.isActive !== null ? { isActive: args.isActive } : {}),
        }),
      );
      recordIndigentOperation({
        operation: 'list_benefit_packages',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return rows.map(mapBenefitPackage);
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_benefit_packages',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async listBenefitAllocations(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentBenefitAllocationsArgs,
  ): Promise<Connection<IndigentBenefitAllocationRecordType>> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent benefit allocations.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listBenefitAllocations(tx, {
          first: args.first,
          ...(afterId ? { cursor: Buffer.from(afterId, 'utf8').toString('base64url') } : {}),
          ...(args.registrationId ? { registrationId: args.registrationId } : {}),
          ...(args.beneficiaryId ? { beneficiaryId: args.beneficiaryId } : {}),
          ...(args.benefitTypeId ? { benefitTypeId: args.benefitTypeId } : {}),
          ...(args.allocationStatus ? { allocationStatus: args.allocationStatus } : {}),
          ...(args.deliveryState ? { deliveryState: args.deliveryState } : {}),
          ...(args.associationMode ? { associationMode: args.associationMode } : {}),
        }),
      );
      const edges = result.nodes.map((row) => ({
        cursor: encodeCursor(row.id),
        node: mapBenefitAllocation(row),
      }));
      recordIndigentOperation({
        operation: 'list_benefit_allocations',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: {
          hasNextPage: result.hasNextPage,
          endCursor: edges.at(-1)?.cursor ?? null,
        },
      };
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_benefit_allocations',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async listDebtReliefApplications(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentDebtReliefApplicationsArgs,
  ): Promise<Connection<IndigentDebtReliefRecordType>> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not view indigent debt relief applications.',
      );
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listDebtReliefApplications(tx, {
          first: args.first,
          ...(afterId ? { cursor: Buffer.from(afterId, 'utf8').toString('base64url') } : {}),
          ...(args.registrationId ? { registrationId: args.registrationId } : {}),
          ...(args.beneficiaryId ? { beneficiaryId: args.beneficiaryId } : {}),
          ...(args.status ? { status: args.status } : {}),
        }),
      );
      const edges = result.nodes.map((row) => ({
        cursor: encodeCursor(row.id),
        node: mapDebtRelief(row),
      }));
      recordIndigentOperation({
        operation: 'list_debt_relief',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: {
          hasNextPage: result.hasNextPage,
          endCursor: edges.at(-1)?.cursor ?? null,
        },
      };
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_debt_relief',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async upsertBenefitType(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertIndigentBenefitTypeInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentBenefitTypeRecordType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not manage municipal benefit types.');
    }
    this.assertSyntheticAllowed(tenant, input.isSynthetic);
    const corrId = correlationId ?? `ind-bt-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.upsert_benefit_type', {
            code: input.code,
            name: input.name,
            category: input.category,
            unitType: input.unitType,
            monthlyQuantityAllowance: input.monthlyQuantityAllowance ?? null,
            monthlySubsidyCapZar: input.monthlySubsidyCapZar ?? null,
            ratesRebatePercentage: input.ratesRebatePercentage ?? null,
            isDemonstrationSchedule: input.isDemonstrationSchedule ?? true,
            councilResolutionRef: input.councilResolutionRef ?? null,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateBenefitTypeReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.upsertBenefitType(
          tx,
          {
            code: input.code,
            name: input.name,
            category: input.category,
            unitType: input.unitType,
            monthlyQuantityAllowance: input.monthlyQuantityAllowance ?? null,
            monthlySubsidyCapZar: input.monthlySubsidyCapZar ?? null,
            ratesRebatePercentage: input.ratesRebatePercentage ?? null,
            supportsAccountlessHouseholds: input.supportsAccountlessHouseholds ?? true,
            councilResolutionRef: input.councilResolutionRef ?? null,
            isDemonstrationSchedule: input.isDemonstrationSchedule ?? true,
            description: input.description ?? null,
            isActive: input.isActive ?? true,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        const mapped = mapBenefitType(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.benefit_type.upsert',
          objectType: 'BenefitType',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            code: saved.code,
            category: saved.category,
            isDemonstrationSchedule: saved.isDemonstrationSchedule,
            councilResolutionRef: saved.councilResolutionRef,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.benefit_type.upserted',
          payload: { benefitTypeId: saved.id, code: saved.code, version: saved.version },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentOperation({
        operation: 'upsert_benefit_type',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      if (err instanceof IndigentBenefitsC9Error) {
        await this.logAuthorisationEvent(
          tenant,
          principal,
          'indigent.benefit_type.c9_blocked',
          `BenefitType:${input.code}`,
          corrId,
        );
      }
      recordIndigentOperation({
        operation: 'upsert_benefit_type',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async upsertBenefitPackage(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertIndigentBenefitPackageInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentBenefitPackageRecordType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not manage municipal benefit packages.');
    }
    this.assertSyntheticAllowed(tenant, input.isSynthetic);
    const corrId = correlationId ?? `ind-bp-${randomUUID()}`;
    const start = Date.now();

    const entitlements: BenefitPackageItem[] = input.entitlements.map((e) => ({
      benefitTypeCode: e.benefitTypeCode,
      monthlyQuantityOverride: e.monthlyQuantityOverride ?? null,
      monthlyValueCapZarOverride: e.monthlyValueCapZarOverride ?? null,
      ratesRebatePctOverride: e.ratesRebatePctOverride ?? null,
      defaultAssociationMode: e.defaultAssociationMode,
    }));

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.upsert_benefit_package', {
            policyVersionId: input.policyVersionId,
            packageCode: input.packageCode,
            name: input.name,
            eligibilityTier: input.eligibilityTier,
            entitlements,
            councilResolutionRef: input.councilResolutionRef ?? null,
            isDemonstrationPackage: input.isDemonstrationPackage ?? true,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateBenefitPackageReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.upsertBenefitPackage(
          tx,
          {
            policyVersionId: input.policyVersionId,
            packageCode: input.packageCode,
            name: input.name,
            eligibilityTier: input.eligibilityTier,
            supportsAccountlessHouseholds: input.supportsAccountlessHouseholds ?? true,
            entitlements,
            councilResolutionRef: input.councilResolutionRef ?? null,
            isDemonstrationPackage: input.isDemonstrationPackage ?? true,
            description: input.description ?? null,
            isActive: input.isActive ?? true,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        const mapped = mapBenefitPackage(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.benefit_package.upsert',
          objectType: 'BenefitPackage',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            packageCode: saved.packageCode,
            policyVersionId: saved.policyVersionId,
            packageSnapshotSha256: saved.packageSnapshotSha256,
            isDemonstrationPackage: saved.isDemonstrationPackage,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.benefit_package.upserted',
          payload: {
            benefitPackageId: saved.id,
            packageCode: saved.packageCode,
            packageSnapshotSha256: saved.packageSnapshotSha256,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentOperation({
        operation: 'upsert_benefit_package',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      if (err instanceof IndigentBenefitsC9Error) {
        await this.logAuthorisationEvent(
          tenant,
          principal,
          'indigent.benefit_package.c9_blocked',
          `BenefitPackage:${input.packageCode}`,
          corrId,
        );
      }
      recordIndigentOperation({
        operation: 'upsert_benefit_package',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async createBenefitAllocation(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndigentBenefitAllocationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not create indigent benefit allocations.',
      );
    }
    this.assertSyntheticAllowed(tenant, input.isSynthetic);
    const corrId = correlationId ?? `ind-alloc-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.create_benefit_allocation', {
            registrationId: input.registrationId,
            benefitPackageId: input.benefitPackageId,
            benefitTypeId: input.benefitTypeId,
            allocationRef: input.allocationRef,
            associationMode: input.associationMode,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateBenefitAllocationReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.createBenefitAllocation(
          tx,
          {
            registrationId: input.registrationId,
            benefitPackageId: input.benefitPackageId,
            benefitTypeId: input.benefitTypeId,
            allocationRef: input.allocationRef,
            associationMode: input.associationMode,
            customerAccountId: input.customerAccountId ?? null,
            municipalAccountRef: input.municipalAccountRef ?? null,
            meterId: input.meterId ?? null,
            meterNumberRef: input.meterNumberRef ?? null,
            communalPointRef: input.communalPointRef ?? null,
            allocatedMonthlyQuantity: input.allocatedMonthlyQuantity ?? null,
            allocatedMonthlyValueZar: input.allocatedMonthlyValueZar ?? null,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo,
            ...(input.deliveryState ? { deliveryState: input.deliveryState } : {}),
            notes: input.notes ?? null,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        const mapped = mapBenefitAllocation(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.benefit_allocation.create',
          objectType: 'BenefitAllocation',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            allocationRef: saved.allocationRef,
            associationMode: saved.associationMode,
            allocationStatus: saved.allocationStatus,
            deliveryState: saved.deliveryState,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.benefit_allocation.created',
          payload: {
            allocationId: saved.id,
            allocationRef: saved.allocationRef,
            associationMode: saved.associationMode,
            deliveryState: saved.deliveryState,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentBenefit({ event: 'allocation_created', outcome: 'ok' });
      recordIndigentOperation({
        operation: 'create_benefit_allocation',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      recordIndigentBenefit({ event: 'allocation_created', outcome: 'error' });
      recordIndigentOperation({
        operation: 'create_benefit_allocation',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async authoriseBenefitAllocation(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: AuthoriseIndigentBenefitAllocationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not authorise indigent benefit allocations.',
      );
    }
    const corrId = correlationId ?? `ind-alloc-auth-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.authorise_benefit_allocation', {
            allocationId: input.allocationId,
            deliveryState: input.deliveryState ?? null,
            notes: input.notes ?? null,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateBenefitAllocationReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.authoriseBenefitAllocation(tx, {
          allocationId: input.allocationId,
          authorisedBy: principal.subject,
          ...(input.deliveryState ? { deliveryState: input.deliveryState } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
        });
        const mapped = mapBenefitAllocation(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.benefit_allocation.authorise',
          objectType: 'BenefitAllocation',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            allocationRef: saved.allocationRef,
            allocationStatus: saved.allocationStatus,
            deliveryState: saved.deliveryState,
            version: saved.version,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.benefit_allocation.authorised',
          payload: {
            allocationId: saved.id,
            allocationRef: saved.allocationRef,
            deliveryState: saved.deliveryState,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentBenefit({ event: 'allocation_authorised', outcome: 'ok' });
      recordIndigentOperation({
        operation: 'authorise_benefit_allocation',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      if (err instanceof IndigentBenefitsSodError) {
        recordIndigentBenefit({ event: 'allocation_authorised', outcome: 'sod_blocked' });
        await this.logAuthorisationEvent(
          tenant,
          principal,
          'indigent.benefit_allocation.sod_blocked',
          `BenefitAllocation:${input.allocationId}`,
          corrId,
        );
      } else {
        recordIndigentBenefit({ event: 'allocation_authorised', outcome: 'error' });
      }
      recordIndigentOperation({
        operation: 'authorise_benefit_allocation',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async updateBenefitAllocationStatus(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateIndigentBenefitAllocationStatusInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not update indigent benefit allocation status.',
      );
    }
    const corrId = correlationId ?? `ind-alloc-stat-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.update_benefit_allocation_status', {
            allocationId: input.allocationId,
            targetStatus: input.targetStatus ?? null,
            deliveryState: input.deliveryState ?? null,
            reason: input.reason,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateBenefitAllocationReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.updateBenefitAllocationStatus(tx, {
          allocationId: input.allocationId,
          ...(input.targetStatus ? { targetStatus: input.targetStatus } : {}),
          ...(input.deliveryState ? { deliveryState: input.deliveryState } : {}),
          reason: input.reason,
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
        });
        const mapped = mapBenefitAllocation(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.benefit_allocation.status_update',
          objectType: 'BenefitAllocation',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            allocationRef: saved.allocationRef,
            allocationStatus: saved.allocationStatus,
            deliveryState: saved.deliveryState,
            essentialServicesProtected: saved.essentialServicesProtected,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.benefit_allocation.status_updated',
          payload: {
            allocationId: saved.id,
            allocationStatus: saved.allocationStatus,
            deliveryState: saved.deliveryState,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentBenefit({ event: 'allocation_status', outcome: 'ok' });
      recordIndigentOperation({
        operation: 'update_benefit_allocation_status',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      recordIndigentBenefit({ event: 'allocation_status', outcome: 'error' });
      recordIndigentOperation({
        operation: 'update_benefit_allocation_status',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async linkBenefitAllocationAccountMeter(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: LinkBenefitAllocationAccountMeterInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not link accounts or meters to indigent benefit allocations.',
      );
    }
    const corrId = correlationId ?? `ind-alloc-link-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.link_benefit_allocation_account_meter', {
            allocationId: input.allocationId,
            associationMode: input.associationMode ?? null,
            customerAccountId: input.customerAccountId ?? null,
            municipalAccountRef: input.municipalAccountRef ?? null,
            meterId: input.meterId ?? null,
            meterNumberRef: input.meterNumberRef ?? null,
            communalPointRef: input.communalPointRef ?? null,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateBenefitAllocationReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.linkBenefitAllocationAccountMeter(tx, {
          allocationId: input.allocationId,
          ...(input.associationMode ? { associationMode: input.associationMode } : {}),
          ...(input.customerAccountId !== undefined ? { customerAccountId: input.customerAccountId } : {}),
          ...(input.municipalAccountRef !== undefined
            ? { municipalAccountRef: input.municipalAccountRef }
            : {}),
          ...(input.meterId !== undefined ? { meterId: input.meterId } : {}),
          ...(input.meterNumberRef !== undefined ? { meterNumberRef: input.meterNumberRef } : {}),
          ...(input.communalPointRef !== undefined ? { communalPointRef: input.communalPointRef } : {}),
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
        });
        const mapped = mapBenefitAllocation(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.benefit_allocation.link_account_meter',
          objectType: 'BenefitAllocation',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            allocationRef: saved.allocationRef,
            associationMode: saved.associationMode,
            hasCustomerAccountLink: saved.customerAccountId !== null,
            hasMeterLink: saved.meterId !== null,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.benefit_allocation.linked',
          payload: {
            allocationId: saved.id,
            associationMode: saved.associationMode,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentOperation({
        operation: 'link_benefit_allocation_account_meter',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      recordIndigentOperation({
        operation: 'link_benefit_allocation_account_meter',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async createDebtReliefApplication(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndigentDebtReliefApplicationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentDebtReliefRecordType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not submit indigent debt relief applications.',
      );
    }
    this.assertSyntheticAllowed(tenant, input.isSynthetic);
    const corrId = correlationId ?? `ind-dr-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.create_debt_relief', {
            registrationId: input.registrationId,
            debtReliefRef: input.debtReliefRef,
            arrearsBalanceAsOfZar: input.arrearsBalanceAsOfZar,
            requestedWriteOffZar: input.requestedWriteOffZar,
            writeOffConditionSummary: input.writeOffConditionSummary,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateDebtReliefReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.createDebtReliefApplication(
          tx,
          {
            registrationId: input.registrationId,
            debtReliefRef: input.debtReliefRef,
            customerAccountId: input.customerAccountId ?? null,
            municipalAccountRef: input.municipalAccountRef ?? null,
            arrearsBalanceAsOfZar: input.arrearsBalanceAsOfZar,
            requestedWriteOffZar: input.requestedWriteOffZar,
            writeOffConditionSummary: input.writeOffConditionSummary,
            councilResolutionRef: input.councilResolutionRef ?? null,
            supportingDocumentIds: input.supportingDocumentIds ?? [],
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        const mapped = mapDebtRelief(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.debt_relief.create',
          objectType: 'DebtReliefApplication',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            debtReliefRef: saved.debtReliefRef,
            status: saved.status,
            requiresExternalErpExecution: saved.requiresExternalErpExecution,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.debt_relief.submitted',
          payload: {
            debtReliefApplicationId: saved.id,
            debtReliefRef: saved.debtReliefRef,
            status: saved.status,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentOperation({
        operation: 'create_debt_relief',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      recordIndigentOperation({
        operation: 'create_debt_relief',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async decideDebtReliefApplication(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: DecideIndigentDebtReliefApplicationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentDebtReliefRecordType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not approve or decline indigent debt relief applications.',
      );
    }
    const corrId = correlationId ?? `ind-dr-dec-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.decide_debt_relief', {
            debtReliefApplicationId: input.debtReliefApplicationId,
            outcome: input.outcome,
            approvedWriteOffZar: input.approvedWriteOffZar ?? null,
            decisionNote: input.decisionNote,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateDebtReliefReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.decideDebtReliefApplication(tx, {
          debtReliefApplicationId: input.debtReliefApplicationId,
          outcome: input.outcome,
          approvedWriteOffZar: input.approvedWriteOffZar ?? null,
          decisionNote: input.decisionNote,
          decidedBy: principal.subject,
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
        });
        const mapped = mapDebtRelief(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.debt_relief.decide',
          objectType: 'DebtReliefApplication',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            debtReliefRef: saved.debtReliefRef,
            status: saved.status,
            decisionSnapshotSha256: saved.decisionSnapshotSha256,
            requiresExternalErpExecution: saved.requiresExternalErpExecution,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.debt_relief.decided',
          payload: {
            debtReliefApplicationId: saved.id,
            status: saved.status,
            decisionSnapshotSha256: saved.decisionSnapshotSha256,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentBenefit({ event: 'debt_relief_decision', outcome: input.outcome });
      recordIndigentOperation({
        operation: 'decide_debt_relief',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      if (err instanceof IndigentBenefitsSodError) {
        recordIndigentBenefit({ event: 'debt_relief_decision', outcome: 'sod_blocked' });
        await this.logAuthorisationEvent(
          tenant,
          principal,
          'indigent.debt_relief.sod_blocked',
          `DebtReliefApplication:${input.debtReliefApplicationId}`,
          corrId,
        );
      } else {
        recordIndigentBenefit({ event: 'debt_relief_decision', outcome: 'error' });
      }
      recordIndigentOperation({
        operation: 'decide_debt_relief',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async confirmDebtReliefApplied(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ConfirmIndigentDebtReliefAppliedInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentDebtReliefRecordType> {
    if (!ability.can('verify', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not verify external ERP application of indigent debt relief.',
      );
    }
    const corrId = correlationId ?? `ind-dr-ver-${randomUUID()}`;
    const start = Date.now();

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.confirm_debt_relief_applied', {
            debtReliefApplicationId: input.debtReliefApplicationId,
            verifiedAppliedZar: input.verifiedAppliedZar,
            erpJournalRef: input.erpJournalRef,
            verificationNote: input.verificationNote,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') return hydrateDebtReliefReplay(decision.response);
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const saved = await this.repo.confirmDebtReliefApplied(tx, {
          debtReliefApplicationId: input.debtReliefApplicationId,
          verifiedAppliedZar: input.verifiedAppliedZar,
          erpJournalRef: input.erpJournalRef,
          verificationNote: input.verificationNote,
          verifiedBy: principal.subject,
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
        });
        const mapped = mapDebtRelief(saved);

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.debt_relief.verify_applied',
          objectType: 'DebtReliefApplication',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            debtReliefRef: saved.debtReliefRef,
            status: saved.status,
            erpJournalRef: saved.erpJournalRef,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.debt_relief.verified_applied',
          payload: {
            debtReliefApplicationId: saved.id,
            erpJournalRef: saved.erpJournalRef,
          },
          correlationId: corrId,
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordIndigentBenefit({ event: 'debt_relief_verified', outcome: 'ok' });
      recordIndigentOperation({
        operation: 'confirm_debt_relief_applied',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      if (err instanceof IndigentBenefitsSodError) {
        recordIndigentBenefit({ event: 'debt_relief_verified', outcome: 'sod_blocked' });
        await this.logAuthorisationEvent(
          tenant,
          principal,
          'indigent.debt_relief.verify_sod_blocked',
          `DebtReliefApplication:${input.debtReliefApplicationId}`,
          corrId,
        );
      } else {
        recordIndigentBenefit({ event: 'debt_relief_verified', outcome: 'error' });
      }
      recordIndigentOperation({
        operation: 'confirm_debt_relief_applied',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async importSyntheticSprint10(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticIndigentSprint10Input,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentSprint10SyntheticImportResultType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Caller may not import synthetic indigent Sprint 10 datasets.',
      );
    }
    this.assertSyntheticAllowed(tenant, true);
    const corrId = correlationId ?? `ind-s10-import-${randomUUID()}`;
    const start = Date.now();

    let dataset;
    try {
      dataset = generateSyntheticIndigentSprint10Dataset(input.metroCode);
    } catch (err) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        err instanceof Error ? err.message : 'Invalid SA metro code.',
      );
    }

    try {
      const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('indigent.import_synthetic_sprint10', {
            metroCode: dataset.metroCode,
          });
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'replay') {
            return decision.response as IndigentSprint10SyntheticImportResultType;
          }
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key reused with different payload.');
          }
        }

        const imported = await this.repo.importSyntheticIndigentSprint10(
          tx,
          dataset,
          principal.subject,
        );
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.sprint10.import_synthetic',
          objectType: 'BenefitPackage',
          objectId: tenant.tenantId,
          correlationId: corrId,
          diff: {
            metroCode: imported.metroCode,
            benefitTypesImported: imported.benefitTypesImported,
            benefitPackagesImported: imported.benefitPackagesImported,
            allocationsImported: imported.allocationsImported,
            debtReliefImported: imported.debtReliefImported,
          },
        });
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, imported);
        }
        return imported;
      });

      recordIndigentOperation({
        operation: 'import_synthetic_sprint10',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return summary;
    } catch (err) {
      recordIndigentOperation({
        operation: 'import_synthetic_sprint10',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }
}
