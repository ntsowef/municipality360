import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  IndigentConcurrencyError,
  IndigentEntityNotFoundError,
  IndigentFoundationRepository,
  IndigentInvalidStateError,
  IndigentPolicyC9Error,
  IndigentPolicyOverlapError,
  IndigentPolicySodError,
  OutboxRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  type HouseholdMember,
  type HouseholdWithRelations,
  type IndigentApplicationWithRelations,
  type IndigentPolicyVersionWithRelations,
  type IndigentPolicyWithVersions,
} from '@m360/database';
import {
  generateSyntheticIndigentSprint7Dataset,
  maskIdentityDisplay,
  maskPersonalName,
  maskResidentialAddress,
  summariseHouseholdComposition,
} from '@m360/indigent-engine';
import type { AppAbility } from '@m360/permissions';
import { recordIndigentOperation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import type { Connection } from '../../common/graphql/pagination.js';
import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ApproveIndigentPolicyVersionInput,
  CreateIndigentApplicationInput,
  CreateIndigentPolicyInput,
  CreateIndigentPolicyVersionInput,
  ImportSyntheticIndigentBaselineInput,
  IndigentApplicationRecordType,
  IndigentApplicationsArgs,
  IndigentEligibilityCriteriaType,
  IndigentHouseholdMemberType,
  IndigentHouseholdType,
  IndigentHouseholdsArgs,
  IndigentOverviewType,
  IndigentPoliciesArgs,
  IndigentPolicyRecordType,
  IndigentPolicyVersionRecordType,
  IndigentSyntheticImportResultType,
  SubmitIndigentApplicationInput,
  UpsertHouseholdMemberInput,
  UpsertIndigentHouseholdInput,
} from './indigent.types.js';

function stringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is string => typeof item === 'string');
}

function recordObject(val: unknown): Record<string, unknown> {
  if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function mapPolicyVersion(ver: IndigentPolicyVersionWithRelations): IndigentPolicyVersionRecordType {
  const criteria: IndigentEligibilityCriteriaType[] = ver.criteria.map((c) => ({
    id: c.id,
    policyVersionId: c.policyVersionId,
    criteriaCode: c.criteriaCode,
    category: c.category,
    name: c.name,
    description: c.description,
    ruleDefinitionJson: recordObject(c.ruleDefinitionJson),
    isMandatory: c.isMandatory,
    allowAlternativeEvidence: c.allowAlternativeEvidence,
    displayOrder: c.displayOrder,
    isSynthetic: c.isSynthetic,
  }));

  return {
    id: ver.id,
    indigentPolicyId: ver.indigentPolicyId,
    policyCode: ver.policy.code,
    policyName: ver.policy.name,
    deploymentMode: ver.policy.deploymentMode,
    versionNumber: ver.versionNumber,
    title: ver.title,
    status: ver.status,
    effectiveFrom: ver.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: ver.effectiveTo ? ver.effectiveTo.toISOString().slice(0, 10) : null,
    incomeThresholdZar: ver.incomeThresholdZar.toFixed(2),
    propertyValueThresholdZar: ver.propertyValueThresholdZar
      ? ver.propertyValueThresholdZar.toFixed(2)
      : null,
    registrationValidityMonths: ver.registrationValidityMonths,
    renewalNoticeDays: ver.renewalNoticeDays,
    appealWindowDays: ver.appealWindowDays,
    allowAccountlessHouseholds: ver.allowAccountlessHouseholds,
    allowAlternativeEvidence: ver.allowAlternativeEvidence,
    requiredDocumentTypes: stringArray(ver.requiredDocumentTypes),
    alternativeEvidenceTypes: stringArray(ver.alternativeEvidenceTypes),
    councilResolutionRef: ver.councilResolutionRef,
    isDemonstrationPolicy: ver.isDemonstrationPolicy,
    policySnapshotSha256: ver.policySnapshotSha256,
    approvalNotes: ver.approvalNotes,
    createdBy: ver.createdBy,
    submittedBy: ver.submittedBy,
    submittedAt: ver.submittedAt,
    approvedBy: ver.approvedBy,
    approvedAt: ver.approvedAt,
    applicationCount: ver._count.applications,
    rowVersion: ver.rowVersion,
    isSynthetic: ver.isSynthetic,
    criteria,
  };
}

function mapPolicy(p: IndigentPolicyWithVersions): IndigentPolicyRecordType {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    deploymentMode: p.deploymentMode,
    description: p.description,
    isActive: p.isActive,
    isSynthetic: p.isSynthetic,
    version: p.version,
    createdBy: p.createdBy,
    createdAt: p.createdAt,
    versions: p.versions.map((v) =>
      mapPolicyVersion({
        ...v,
        policy: p,
      }),
    ),
  };
}

function mapMember(m: HouseholdMember, unmasked: boolean): IndigentHouseholdMemberType {
  return {
    id: m.id,
    householdId: m.householdId,
    memberRef: m.memberRef,
    relationshipToHead: m.relationshipToHead,
    fullNameDisplay: unmasked ? m.fullNameDisplay : maskPersonalName(m.fullNameDisplay),
    isMasked: !unmasked,
    idType: m.idType,
    idDisplay: maskIdentityDisplay(m.idType, m.idLastFour),
    birthYear: m.birthYear,
    isMinor: m.isMinor,
    isPensioner: m.isPensioner,
    isDisabled: m.isDisabled,
    isPrimaryApplicant: m.isPrimaryApplicant,
    employmentStatus: m.employmentStatus,
    declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
    receivesSocialGrant: m.receivesSocialGrant,
    isSynthetic: m.isSynthetic,
    version: m.version,
  };
}

function mapHousehold(hh: HouseholdWithRelations, unmasked: boolean): IndigentHouseholdType {
  const comp = summariseHouseholdComposition(
    hh.members.map((m) => ({
      isMinor: m.isMinor,
      isPensioner: m.isPensioner,
      isDisabled: m.isDisabled,
      receivesSocialGrant: m.receivesSocialGrant,
      declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
    })),
  );

  return {
    id: hh.id,
    householdRef: hh.householdRef,
    primaryAddressDisplay: unmasked
      ? hh.primaryAddressDisplay
      : maskResidentialAddress(hh.primaryAddressDisplay, hh.wardCode, hh.suburb),
    isMasked: !unmasked,
    suburb: hh.suburb,
    wardCode: hh.wardCode,
    geoAreaId: hh.geoAreaId,
    propertyReferenceId: hh.propertyReferenceId,
    customerAccountId: hh.customerAccountId,
    accountAssociationMode: hh.accountAssociationMode,
    dwellingType: hh.dwellingType,
    isChildHeaded: hh.isChildHeaded,
    isPensionerHeaded: hh.isPensionerHeaded,
    isDisabledHeaded: hh.isDisabledHeaded,
    declaredHouseholdSize: hh.declaredHouseholdSize,
    recordedMemberCount: comp.recordedMemberCount,
    declaredGrossMonthlyIncomeZar: comp.declaredGrossMonthlyIncomeZar,
    hasUndeclaredMemberIncome: comp.hasUndeclaredMemberIncome,
    status: hh.status,
    applicationCount: hh._count.applications,
    isSynthetic: hh.isSynthetic,
    version: hh.version,
    members: hh.members.map((m) => mapMember(m, unmasked)),
  };
}

function mapApplication(
  app: IndigentApplicationWithRelations,
  unmasked: boolean,
): IndigentApplicationRecordType {
  const comp = summariseHouseholdComposition(
    app.household.members.map((m) => ({
      isMinor: m.isMinor,
      isPensioner: m.isPensioner,
      isDisabled: m.isDisabled,
      receivesSocialGrant: m.receivesSocialGrant,
      declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
    })),
  );

  const applicantName = app.applicantMember
    ? unmasked
      ? app.applicantMember.fullNameDisplay
      : maskPersonalName(app.applicantMember.fullNameDisplay)
    : null;

  return {
    id: app.id,
    applicationRef: app.applicationRef,
    householdId: app.householdId,
    householdRef: app.household.householdRef,
    householdWardCode: app.household.wardCode,
    accountAssociationMode: app.household.accountAssociationMode,
    policyVersionId: app.policyVersionId,
    policyCode: app.policyVersion.policy.code,
    policyVersionNumber: app.policyVersion.versionNumber,
    policyVersionTitle: app.policyVersion.title,
    applicantMemberId: app.applicantMemberId,
    applicantNameDisplay: applicantName,
    isMasked: !unmasked,
    channel: app.channel,
    assistedByOfficer: app.assistedByOfficer,
    hasMunicipalAccount: app.hasMunicipalAccount,
    municipalAccountRef: app.municipalAccountRef,
    declaredGrossMonthlyIncomeZar: app.declaredGrossMonthlyIncomeZar
      ? app.declaredGrossMonthlyIncomeZar.toFixed(2)
      : comp.declaredGrossMonthlyIncomeZar,
    hasUndeclaredMemberIncome: comp.hasUndeclaredMemberIncome,
    status: app.status,
    submittedAt: app.submittedAt,
    incompleteReason: app.incompleteReason,
    additionalInfoRequestedNote: app.additionalInfoRequestedNote,
    supportingDocumentIds: stringArray(app.supportingDocumentIds),
    alternativeEvidenceUsed: app.alternativeEvidenceUsed,
    alternativeEvidenceNote: app.alternativeEvidenceNote,
    policySnapshotJson: recordObject(app.policySnapshotJson),
    decisionBy: app.decisionBy,
    decisionAt: app.decisionAt,
    declineReasonCode: app.declineReasonCode,
    decisionNote: app.decisionNote,
    decisionSnapshotSha256: app.decisionSnapshotSha256,
    createdBy: app.createdBy,
    isSynthetic: app.isSynthetic,
    version: app.version,
    createdAt: app.createdAt,
  };
}

@Injectable()
export class IndigentFoundationService {
  private readonly repo = new IndigentFoundationRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly tenancy: TenantContextService,
    private readonly securityEvents: SecurityEventService,
  ) {}

  private async authoriseUnmask(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    resource: string,
    correlationId?: string,
  ): Promise<void> {
    const corrId = correlationId ?? `ind-unmask-${randomUUID()}`;
    if (!ability.can('unmask', 'Household')) {
      await this.securityEvents.recordBestEffort(tenant, {
        severity: SecurityEventSeverity.warning,
        category: SecurityEventCategory.authorisation,
        eventType: 'indigent.pii_unmask_denied',
        actor: principal.subject,
        outcome: SecurityEventOutcome.denied,
        resource,
        correlationId: corrId,
      });
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Viewing unmasked household names or street addresses requires the indigent:unmask permission.',
      );
    }

    await this.tenancy.runInTenant(tenant, async (tx) => {
      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'indigent.pii_unmask',
        objectType: 'Household',
        objectId: resource,
        correlationId: corrId,
        diff: { reason: 'Authorised operational POPIA unmask request' },
      });
    });

    await this.securityEvents.recordBestEffort(tenant, {
      severity: SecurityEventSeverity.info,
      category: SecurityEventCategory.pii_access,
      eventType: 'indigent.pii_unmask',
      actor: principal.subject,
      outcome: SecurityEventOutcome.allowed,
      resource,
      correlationId: corrId,
    });
  }

  async getOverview(tenant: ResolvedTenantContext, ability: AppAbility): Promise<IndigentOverviewType> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading M360 Indigent overview is not permitted.');
    }
    const start = Date.now();
    try {
      const overview = await this.tenancy.runInTenant(tenant, (tx) => this.repo.getOverview(tx));
      recordIndigentOperation({ operation: 'get_overview', outcome: 'ok', durationMs: Date.now() - start });
      return overview;
    } catch (err) {
      recordIndigentOperation({
        operation: 'get_overview',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async listPolicies(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentPoliciesArgs,
  ): Promise<IndigentPolicyRecordType[]> {
    if (!ability.can('read', 'IndigentPolicy')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading indigent policies is not permitted.');
    }
    const start = Date.now();
    try {
      const rows = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listPolicies(tx, {
          deploymentMode: args.deploymentMode ?? null,
          activeOnly: args.activeOnly,
        }),
      );
      recordIndigentOperation({
        operation: 'list_policies',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return rows.map(mapPolicy);
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_policies',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async getPolicyVersion(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<IndigentPolicyVersionRecordType | null> {
    if (!ability.can('read', 'IndigentPolicy')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading indigent policy versions is not permitted.');
    }
    const row = await this.tenancy.runInTenant(tenant, (tx) => this.repo.getPolicyVersionById(tx, id));
    return row ? mapPolicyVersion(row) : null;
  }

  async createPolicy(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndigentPolicyInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentPolicyRecordType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Creating indigent policies requires indigent:manage.');
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records cannot enter a production or non-demo tenant database (AGENTS.md C7).',
      );
    }

    const corrId = correlationId ?? `ind-pol-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      code: input.code,
      name: input.name,
      deploymentMode: input.deploymentMode,
      initialVersionTitle: input.initialVersionTitle,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      incomeThresholdZar: input.incomeThresholdZar,
    };

    try {
      const created = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createIndigentPolicy', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different indigent policy payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const all = await this.repo.listPolicies(tx, {});
              const found = all.find((p) => p.id === id);
              if (found) return mapPolicy(found);
            }
          }
        }

        const saved = await this.repo.createPolicy(tx, {
          code: input.code,
          name: input.name,
          deploymentMode: input.deploymentMode,
          description: input.description ?? null,
          initialVersionTitle: input.initialVersionTitle,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
          incomeThresholdZar: input.incomeThresholdZar,
          propertyValueThresholdZar: input.propertyValueThresholdZar ?? null,
          registrationValidityMonths: input.registrationValidityMonths,
          renewalNoticeDays: input.renewalNoticeDays,
          appealWindowDays: input.appealWindowDays,
          allowAccountlessHouseholds: input.allowAccountlessHouseholds,
          allowAlternativeEvidence: input.allowAlternativeEvidence,
          requiredDocumentTypes: input.requiredDocumentTypes,
          alternativeEvidenceTypes: input.alternativeEvidenceTypes,
          councilResolutionRef: input.councilResolutionRef ?? null,
          isDemonstrationPolicy: input.isDemonstrationPolicy,
          criteria: input.criteria.map((c) => ({
            criteriaCode: c.criteriaCode,
            category: c.category,
            name: c.name,
            description: c.description ?? null,
            ruleDefinitionJson: c.ruleDefinitionJson ?? {},
            isMandatory: c.isMandatory,
            allowAlternativeEvidence: c.allowAlternativeEvidence,
            displayOrder: c.displayOrder,
          })),
          createdBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.policy.create',
          objectType: 'IndigentPolicy',
          objectId: saved.id,
          correlationId: corrId,
          diff: {
            code: saved.code,
            deploymentMode: saved.deploymentMode,
            versionCount: saved.versions.length,
          },
        });

        const mapped = mapPolicy(saved);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: saved.id });
        }
        return mapped;
      });

      recordIndigentOperation({ operation: 'create_policy', outcome: 'ok', durationMs: Date.now() - start });
      return created;
    } catch (err) {
      recordIndigentOperation({
        operation: 'create_policy',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentPolicyC9Error) throw m360Error(M360ErrorCode.BadUserInput, err.message);
      if (err instanceof IndigentPolicyOverlapError) throw m360Error(M360ErrorCode.Conflict, err.message);
      throw err;
    }
  }

  async createPolicyVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndigentPolicyVersionInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentPolicyVersionRecordType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Creating indigent policy versions requires indigent:manage.');
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(M360ErrorCode.Forbidden, 'Synthetic records are blocked in production tenants (C7).');
    }

    const corrId = correlationId ?? `ind-pver-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      indigentPolicyId: input.indigentPolicyId,
      title: input.title,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      incomeThresholdZar: input.incomeThresholdZar,
    };

    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createIndigentPolicyVersion', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different policy version payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const found = await this.repo.getPolicyVersionById(tx, id);
              if (found) return mapPolicyVersion(found);
            }
          }
        }

        const ver = await this.repo.createPolicyVersion(tx, {
          indigentPolicyId: input.indigentPolicyId,
          title: input.title,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
          incomeThresholdZar: input.incomeThresholdZar,
          propertyValueThresholdZar: input.propertyValueThresholdZar ?? null,
          registrationValidityMonths: input.registrationValidityMonths,
          renewalNoticeDays: input.renewalNoticeDays,
          appealWindowDays: input.appealWindowDays,
          allowAccountlessHouseholds: input.allowAccountlessHouseholds,
          allowAlternativeEvidence: input.allowAlternativeEvidence,
          requiredDocumentTypes: input.requiredDocumentTypes,
          alternativeEvidenceTypes: input.alternativeEvidenceTypes,
          councilResolutionRef: input.councilResolutionRef ?? null,
          isDemonstrationPolicy: input.isDemonstrationPolicy,
          criteria: input.criteria.map((c) => ({
            criteriaCode: c.criteriaCode,
            category: c.category,
            name: c.name,
            description: c.description ?? null,
            ruleDefinitionJson: c.ruleDefinitionJson ?? {},
            isMandatory: c.isMandatory,
            allowAlternativeEvidence: c.allowAlternativeEvidence,
            displayOrder: c.displayOrder,
          })),
          createdBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.policy_version.create',
          objectType: 'IndigentPolicyVersion',
          objectId: ver.id,
          correlationId: corrId,
          diff: {
            policyCode: ver.policy.code,
            versionNumber: ver.versionNumber,
            effectiveFrom: ver.effectiveFrom.toISOString().slice(0, 10),
            snapshotSha256: ver.policySnapshotSha256,
          },
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: ver.id });
        }
        return mapPolicyVersion(ver);
      });

      recordIndigentOperation({
        operation: 'create_policy_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'create_policy_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      if (err instanceof IndigentPolicyC9Error) throw m360Error(M360ErrorCode.BadUserInput, err.message);
      if (err instanceof IndigentPolicyOverlapError) throw m360Error(M360ErrorCode.Conflict, err.message);
      throw err;
    }
  }

  async submitPolicyVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    policyVersionId: string,
    correlationId?: string,
  ): Promise<IndigentPolicyVersionRecordType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Submitting indigent policy versions requires indigent:manage.',
      );
    }
    const corrId = correlationId ?? `ind-psub-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const ver = await this.repo.submitPolicyVersion(tx, policyVersionId, principal.subject);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.policy_version.submit',
          objectType: 'IndigentPolicyVersion',
          objectId: ver.id,
          correlationId: corrId,
          diff: { policyCode: ver.policy.code, versionNumber: ver.versionNumber, status: ver.status },
        });
        return mapPolicyVersion(ver);
      });
      recordIndigentOperation({
        operation: 'submit_policy_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return updated;
    } catch (err) {
      recordIndigentOperation({
        operation: 'submit_policy_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      if (err instanceof IndigentInvalidStateError) throw m360Error(M360ErrorCode.BadUserInput, err.message);
      throw err;
    }
  }

  async approvePolicyVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ApproveIndigentPolicyVersionInput,
    correlationId?: string,
  ): Promise<IndigentPolicyVersionRecordType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Approving indigent policy versions requires indigent:approve.',
      );
    }
    const corrId = correlationId ?? `ind-papp-${randomUUID()}`;
    const start = Date.now();
    try {
      const approved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const ver = await this.repo.approvePolicyVersion(tx, {
          policyVersionId: input.policyVersionId,
          expectedRowVersion: input.expectedRowVersion,
          approvedBy: principal.subject,
          councilResolutionRef: input.councilResolutionRef ?? null,
          approvalNotes: input.approvalNotes ?? null,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.policy_version.approve',
          objectType: 'IndigentPolicyVersion',
          objectId: ver.id,
          correlationId: corrId,
          diff: {
            policyCode: ver.policy.code,
            versionNumber: ver.versionNumber,
            submittedBy: ver.submittedBy,
            approvedBy: ver.approvedBy,
            councilResolutionRef: ver.councilResolutionRef,
            snapshotSha256: ver.policySnapshotSha256,
          },
        });
        await this.outboxRepo.publish(tx, {
          topic: 'indigent.policy_approved',
          payload: {
            policyVersionId: ver.id,
            policyCode: ver.policy.code,
            versionNumber: ver.versionNumber,
            snapshotSha256: ver.policySnapshotSha256,
          },
          correlationId: corrId,
        });
        return mapPolicyVersion(ver);
      });
      recordIndigentOperation({
        operation: 'approve_policy_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return approved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'approve_policy_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentPolicySodError) {
        await this.securityEvents.recordBestEffort(tenant, {
          severity: SecurityEventSeverity.warning,
          category: SecurityEventCategory.authorisation,
          eventType: 'indigent.policy.sod_violation',
          actor: principal.subject,
          outcome: SecurityEventOutcome.denied,
          resource: `IndigentPolicyVersion:${input.policyVersionId}`,
          correlationId: corrId,
        });
        throw m360Error(M360ErrorCode.Forbidden, err.message);
      }
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      if (err instanceof IndigentPolicyC9Error || err instanceof IndigentInvalidStateError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof IndigentPolicyOverlapError || err instanceof IndigentConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async listHouseholds(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: IndigentHouseholdsArgs,
    correlationId?: string,
  ): Promise<Connection<IndigentHouseholdType>> {
    if (!ability.can('read', 'Household')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading indigent households is not permitted.');
    }
    if (args.includeUnmasked) {
      await this.authoriseUnmask(tenant, principal, ability, 'Household:list', correlationId);
    }

    const start = Date.now();
    try {
      const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listHouseholds(tx, {
          wardCode: args.wardCode ?? null,
          accountAssociationMode: args.accountAssociationMode ?? null,
          dwellingType: args.dwellingType ?? null,
          search: args.search ?? null,
          first: args.first,
          after: args.after ?? null,
        }),
      );
      const edges = items.map((hh) => ({
        cursor: hh.id,
        node: mapHousehold(hh, args.includeUnmasked),
      }));
      recordIndigentOperation({
        operation: 'list_households',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
      };
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_households',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async getHousehold(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    id: string,
    includeUnmasked: boolean,
    correlationId?: string,
  ): Promise<IndigentHouseholdType | null> {
    if (!ability.can('read', 'Household')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading household details is not permitted.');
    }
    if (includeUnmasked) {
      await this.authoriseUnmask(tenant, principal, ability, `Household:${id}`, correlationId);
    }
    const row = await this.tenancy.runInTenant(tenant, (tx) => this.repo.getHouseholdById(tx, id));
    return row ? mapHousehold(row, includeUnmasked) : null;
  }

  async upsertHousehold(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertIndigentHouseholdInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentHouseholdType> {
    if (!ability.can('create', 'Household')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Registering households is not permitted.');
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(M360ErrorCode.Forbidden, 'Synthetic records are blocked in production tenants (C7).');
    }
    const corrId = correlationId ?? `ind-hh-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      householdRef: input.householdRef,
      wardCode: input.wardCode,
      accountAssociationMode: input.accountAssociationMode,
      dwellingType: input.dwellingType,
      declaredHouseholdSize: input.declaredHouseholdSize,
    };

    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('upsertIndigentHousehold', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different household payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const existing = await this.repo.getHouseholdById(tx, id);
              if (existing) return mapHousehold(existing, false);
            }
          }
        }

        const hh = await this.repo.upsertHousehold(tx, {
          householdRef: input.householdRef,
          primaryAddressDisplay: input.primaryAddressDisplay,
          suburb: input.suburb ?? null,
          wardCode: input.wardCode,
          geoAreaId: input.geoAreaId ?? null,
          propertyReferenceId: input.propertyReferenceId ?? null,
          customerAccountId: input.customerAccountId ?? null,
          accountAssociationMode: input.accountAssociationMode,
          dwellingType: input.dwellingType,
          isChildHeaded: input.isChildHeaded,
          isPensionerHeaded: input.isPensionerHeaded,
          isDisabledHeaded: input.isDisabledHeaded,
          declaredHouseholdSize: input.declaredHouseholdSize,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.household.upsert',
          objectType: 'Household',
          objectId: hh.id,
          correlationId: corrId,
          diff: {
            householdRef: hh.householdRef,
            wardCode: hh.wardCode,
            accountAssociationMode: hh.accountAssociationMode,
            dwellingType: hh.dwellingType,
            declaredHouseholdSize: hh.declaredHouseholdSize,
          },
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: hh.id });
        }
        return mapHousehold(hh, false);
      });

      recordIndigentOperation({
        operation: 'upsert_household',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'upsert_household',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async upsertHouseholdMember(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertHouseholdMemberInput,
    correlationId?: string,
  ): Promise<IndigentHouseholdMemberType> {
    if (!ability.can('create', 'Household')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Registering household members is not permitted.');
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(M360ErrorCode.Forbidden, 'Synthetic records are blocked in production tenants (C7).');
    }
    const corrId = correlationId ?? `ind-mem-${randomUUID()}`;
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const mem = await this.repo.upsertHouseholdMember(tx, {
          householdId: input.householdId,
          memberRef: input.memberRef,
          relationshipToHead: input.relationshipToHead,
          fullNameDisplay: input.fullNameDisplay,
          idType: input.idType,
          rawIdNumber: input.rawIdNumber ?? null,
          birthYear: input.birthYear ?? null,
          isMinor: input.isMinor,
          isPensioner: input.isPensioner,
          isDisabled: input.isDisabled,
          isPrimaryApplicant: input.isPrimaryApplicant,
          employmentStatus: input.employmentStatus,
          declaredMonthlyIncomeZar: input.declaredMonthlyIncomeZar ?? null,
          receivesSocialGrant: input.receivesSocialGrant,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.household_member.upsert',
          objectType: 'HouseholdMember',
          objectId: mem.id,
          correlationId: corrId,
          // Strictly zero plaintext names or SA IDs in audit payloads (AGENTS.md C8)
          diff: {
            householdId: mem.householdId,
            memberRef: mem.memberRef,
            relationshipToHead: mem.relationshipToHead,
            idType: mem.idType,
            employmentStatus: mem.employmentStatus,
            hasDeclaredIncome: mem.declaredMonthlyIncomeZar !== null,
          },
        });

        return mapMember(mem, false);
      });

      recordIndigentOperation({
        operation: 'upsert_household_member',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'upsert_household_member',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async listApplications(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: IndigentApplicationsArgs,
    correlationId?: string,
  ): Promise<Connection<IndigentApplicationRecordType>> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading indigent applications is not permitted.');
    }
    if (args.includeUnmasked) {
      await this.authoriseUnmask(tenant, principal, ability, 'IndigentApplication:list', correlationId);
    }

    const start = Date.now();
    try {
      const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listApplications(tx, {
          status: args.status ?? null,
          channel: args.channel ?? null,
          hasMunicipalAccount: args.hasMunicipalAccount ?? null,
          householdId: args.householdId ?? null,
          search: args.search ?? null,
          first: args.first,
          after: args.after ?? null,
        }),
      );
      const edges = items.map((a) => ({
        cursor: a.id,
        node: mapApplication(a, args.includeUnmasked),
      }));
      recordIndigentOperation({
        operation: 'list_applications',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
      };
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_applications',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async createApplication(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndigentApplicationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentApplicationRecordType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Creating indigent applications is not permitted.');
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(M360ErrorCode.Forbidden, 'Synthetic records are blocked in production tenants (C7).');
    }

    const corrId = correlationId ?? `ind-app-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      applicationRef: input.applicationRef,
      householdId: input.householdId,
      policyVersionId: input.policyVersionId ?? null,
      channel: input.channel,
      hasMunicipalAccount: input.hasMunicipalAccount,
    };

    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createIndigentApplication', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different indigent application payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const list = await this.repo.listApplications(tx, {
                householdId: input.householdId,
                first: 50,
              });
              const found = list.items.find((a) => a.id === id);
              if (found) return mapApplication(found, false);
            }
          }
        }

        const created = await this.repo.createApplication(tx, {
          applicationRef: input.applicationRef,
          householdId: input.householdId,
          policyVersionId: input.policyVersionId ?? null,
          applicantMemberId: input.applicantMemberId ?? null,
          channel: input.channel,
          assistedByOfficer: input.assistedByOfficer ?? null,
          hasMunicipalAccount: input.hasMunicipalAccount,
          municipalAccountRef: input.municipalAccountRef ?? null,
          supportingDocumentIds: input.supportingDocumentIds,
          alternativeEvidenceUsed: input.alternativeEvidenceUsed,
          alternativeEvidenceNote: input.alternativeEvidenceNote ?? null,
          createdBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.application.create',
          objectType: 'IndigentApplication',
          objectId: created.id,
          correlationId: corrId,
          diff: {
            applicationRef: created.applicationRef,
            householdId: created.householdId,
            policyVersionId: created.policyVersionId,
            channel: created.channel,
            hasMunicipalAccount: created.hasMunicipalAccount,
            alternativeEvidenceUsed: created.alternativeEvidenceUsed,
          },
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: created.id });
        }
        return mapApplication(created, false);
      });

      recordIndigentOperation({
        operation: 'create_application',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'create_application',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async submitApplication(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: SubmitIndigentApplicationInput,
    correlationId?: string,
  ): Promise<IndigentApplicationRecordType> {
    if (!ability.can('submit', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Submitting indigent applications is not permitted.');
    }
    const corrId = correlationId ?? `ind-sub-${randomUUID()}`;
    const start = Date.now();
    try {
      const submitted = await this.tenancy.runInTenant(tenant, async (tx) => {
        const updated = await this.repo.submitApplication(tx, {
          applicationId: input.applicationId,
          expectedVersion: input.expectedVersion,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.application.submit',
          objectType: 'IndigentApplication',
          objectId: updated.id,
          correlationId: corrId,
          diff: {
            applicationRef: updated.applicationRef,
            status: updated.status,
            hasMunicipalAccount: updated.hasMunicipalAccount,
            policyVersionId: updated.policyVersionId,
            version: updated.version,
          },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.application_submitted',
          payload: {
            applicationId: updated.id,
            applicationRef: updated.applicationRef,
            householdId: updated.householdId,
            policyVersionId: updated.policyVersionId,
            hasMunicipalAccount: updated.hasMunicipalAccount,
          },
          correlationId: corrId,
        });

        return mapApplication(updated, false);
      });

      recordIndigentOperation({
        operation: 'submit_application',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return submitted;
    } catch (err) {
      recordIndigentOperation({
        operation: 'submit_application',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      if (err instanceof IndigentInvalidStateError) throw m360Error(M360ErrorCode.BadUserInput, err.message);
      if (err instanceof IndigentConcurrencyError) throw m360Error(M360ErrorCode.Conflict, err.message);
      throw err;
    }
  }

  async importSyntheticBaseline(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticIndigentBaselineInput,
    correlationId?: string,
  ): Promise<IndigentSyntheticImportResultType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Importing synthetic indigent baselines requires indigent:manage.',
      );
    }
    if (this.config.environment === 'production' || !tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic data cannot be imported into production or non-demo tenant databases (AGENTS.md C7).',
      );
    }

    const corrId = correlationId ?? `ind-syn-${randomUUID()}`;
    const start = Date.now();
    try {
      const dataset = generateSyntheticIndigentSprint7Dataset(input.metroCode ?? tenant.demarcationCode);
      const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
        const res = await this.repo.importSyntheticIndigentSprint7(tx, dataset, principal.subject);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.synthetic_baseline.import',
          objectType: 'IndigentPolicy',
          objectId: tenant.tenantId,
          correlationId: corrId,
          diff: { ...res },
        });
        return res;
      });
      recordIndigentOperation({
        operation: 'import_synthetic_baseline',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return { ...summary, isSynthetic: true };
    } catch (err) {
      recordIndigentOperation({
        operation: 'import_synthetic_baseline',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }
}
