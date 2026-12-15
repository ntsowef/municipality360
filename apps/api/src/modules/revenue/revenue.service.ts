import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  RevenueMasterRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  type CustomerAccountWithRelations,
  type MeterWithRelations,
  type PropertyReference,
  type TariffWithVersions,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import {
  calculateTariffCharge,
  customerAccountInputSchema,
  generateSyntheticRevenueDataset,
  meterInputSchema,
  propertyReferenceInputSchema,
  resolveEffectiveTariffVersion,
  REVENUE_METRO_CODES,
  TariffOverlapError,
  TariffValidationError,
  type RevenueMetroCode,
  type TariffVersionDescriptor,
} from '@m360/revenue-engine';
import { recordRevenueOperation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  CalculateRevenueTariffQuoteInput,
  CreateRevenueTariffInput,
  ImportSyntheticRevenueBaselineInput,
  RevenueCustomerAccountsArgs,
  RevenueCustomerAccountType,
  RevenueMetersArgs,
  RevenueMeterType,
  RevenueOverviewType,
  RevenuePropertiesArgs,
  RevenuePropertyReferenceType,
  RevenueSyntheticImportResultType,
  RevenueTariffQuoteType,
  RevenueTariffsArgs,
  RevenueTariffType,
  UpsertRevenueCustomerAccountInput,
  UpsertRevenueMeterInput,
  UpsertRevenuePropertyInput,
} from './revenue.types.js';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function mapAccount(row: CustomerAccountWithRelations, unmask: boolean): RevenueCustomerAccountType {
  return {
    id: row.id,
    accountNumber: row.accountNumber,
    accountHolderDisplay: unmask ? row.accountHolderName : row.accountHolderMasked,
    isHolderMasked: !unmask,
    accountHolderType: row.accountHolderType,
    status: row.status,
    wardCode: row.wardCode,
    creditControlStatus: row.creditControlStatus,
    isIndigentFlagged: row.isIndigentFlagged,
    effectiveFrom: isoDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? isoDate(row.effectiveTo) : null,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
    version: row.version,
    propertyLinks: row.propertyLinks.map((l) => ({
      id: l.id,
      propertyReferenceId: l.propertyReferenceId,
      propertyKey: l.propertyReference.propertyKey,
      erfNumber: l.propertyReference.erfNumber,
      suburb: l.propertyReference.suburb,
      relationshipType: l.relationshipType,
      effectiveFrom: isoDate(l.effectiveFrom),
      effectiveTo: l.effectiveTo ? isoDate(l.effectiveTo) : null,
      isPrimary: l.isPrimary,
    })),
    meters: row.meters.map((m) => ({
      id: m.id,
      meterNumber: m.meterNumber,
      serviceType: m.serviceType,
      meterKind: m.meterKind,
      status: m.status,
      unitOfMeasure: m.unitOfMeasure,
      tariffCode: m.tariff?.code ?? null,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapProperty(row: PropertyReference): RevenuePropertyReferenceType {
  return {
    id: row.id,
    propertyKey: row.propertyKey,
    erfNumber: row.erfNumber,
    portionNumber: row.portionNumber,
    suburb: row.suburb,
    wardCode: row.wardCode,
    propertyCategory: row.propertyCategory,
    marketValuationZar: row.marketValuationZar ? row.marketValuationZar.toFixed(2) : null,
    valuationEffectiveDate: row.valuationEffectiveDate ? isoDate(row.valuationEffectiveDate) : null,
    extentSqm: row.extentSqm ? row.extentSqm.toFixed(2) : null,
    latitude: row.latitude !== null ? Number(row.latitude.toString()) : null,
    longitude: row.longitude !== null ? Number(row.longitude.toString()) : null,
    effectiveFrom: isoDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? isoDate(row.effectiveTo) : null,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapMeter(row: MeterWithRelations): RevenueMeterType {
  return {
    id: row.id,
    meterNumber: row.meterNumber,
    serviceType: row.serviceType,
    meterKind: row.meterKind,
    status: row.status,
    unitOfMeasure: row.unitOfMeasure,
    multiplier: row.multiplier.toFixed(4),
    customerAccountId: row.customerAccountId,
    accountNumber: row.customerAccount?.accountNumber ?? null,
    accountHolderMasked: row.customerAccount?.accountHolderMasked ?? null,
    propertyReferenceId: row.propertyReferenceId,
    propertyKey: row.propertyReference?.propertyKey ?? null,
    propertySuburb: row.propertyReference?.suburb ?? null,
    tariffId: row.tariffId,
    tariffCode: row.tariff?.code ?? null,
    tariffName: row.tariff?.name ?? null,
    installedAt: row.installedAt,
    decommissionedAt: row.decommissionedAt,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapTariff(row: TariffWithVersions): RevenueTariffType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    serviceType: row.serviceType,
    customerCategory: row.customerCategory,
    unitOfMeasure: row.unitOfMeasure,
    description: row.description,
    isActive: row.isActive,
    isSynthetic: row.isSynthetic,
    version: row.version,
    versions: row.versions.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      status: v.status,
      effectiveFrom: isoDate(v.effectiveFrom),
      effectiveTo: v.effectiveTo ? isoDate(v.effectiveTo) : null,
      vatRatePct: v.vatRatePct.toFixed(2),
      councilResolutionRef: v.councilResolutionRef,
      scheduleSha256: v.scheduleSha256,
      approvedBy: v.approvedBy,
      approvedAt: v.approvedAt,
      isSynthetic: v.isSynthetic,
      components: v.components.map((c) => ({
        id: c.id,
        sortOrder: c.sortOrder,
        componentKind: c.componentKind,
        label: c.label,
        tierMinUnits: c.tierMinUnits ? c.tierMinUnits.toFixed(4) : null,
        tierMaxUnits: c.tierMaxUnits ? c.tierMaxUnits.toFixed(4) : null,
        rateZar: c.rateZar.toFixed(6),
        unitOfMeasure: c.unitOfMeasure,
        isVatExempt: c.isVatExempt,
        seasonCode: c.seasonCode,
      })),
    })),
  };
}

/**
 * Application service for Phase 4A Sprint 1 M360 Revenue master data, historical tariff calculations,
 * POPIA masking/audit, and synthetic baseline ingestion (AGENTS.md C1–C8, ADR-0015, ADR-0021, ADR-0024).
 */
@Injectable()
export class RevenueService {
  private readonly repo = new RevenueMasterRepository();
  private readonly audit = new AuditRepository();
  private readonly idempotency = new IdempotencyRepository();

  constructor(
    private readonly tenancy: TenantContextService,
    private readonly securityEvents: SecurityEventService,
  ) {}

  async getOverview(tenant: ResolvedTenantContext, ability: AppAbility): Promise<RevenueOverviewType> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Revenue overview.');
    }
    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, (tx) => this.repo.getOverviewSummary(tx));
      recordRevenueOperation({ operation: 'overview', outcome: 'ok', durationMs: Date.now() - start });
      return result;
    } catch (err) {
      recordRevenueOperation({ operation: 'overview', outcome: 'error', durationMs: Date.now() - start });
      throw err;
    }
  }

  async listCustomerAccounts(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: RevenueCustomerAccountsArgs,
    correlationId?: string,
  ): Promise<Connection<RevenueCustomerAccountType>> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read customer accounts.');
    }

    const wantUnmasked = args.includeUnmasked;
    if (wantUnmasked && !ability.can('unmask', 'CustomerAccount')) {
      await this.securityEvents.recordBestEffort(tenant, {
        severity: SecurityEventSeverity.warning,
        category: SecurityEventCategory.pii_access,
        eventType: 'revenue.account_unmask_denied',
        actor: principal.subject,
        outcome: SecurityEventOutcome.denied,
        resource: 'CustomerAccount',
        correlationId: correlationId ?? 'revenue-unmask-denied',
      });
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Unmasking customer account holder names requires the revenue:unmask permission.',
      );
    }

    const afterAccountNumber = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterAccountNumber) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, async (tx) => {
      const page = await this.repo.listAccounts(tx, {
        first: args.first,
        afterAccountNumber,
        search: args.search ?? null,
        status: args.status ?? null,
        holderType: args.holderType ?? null,
        wardCode: args.wardCode ?? null,
      });
      if (wantUnmasked) {
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'revenue.customer_accounts.unmasked_view',
          objectType: 'CustomerAccount',
          objectId: tx.tenantId,
          correlationId: correlationId ?? 'revenue-unmask-list',
          diff: { recordCount: page.items.length },
        });
      }
      return page;
    });

    if (wantUnmasked) {
      await this.securityEvents.recordBestEffort(tenant, {
        severity: SecurityEventSeverity.info,
        category: SecurityEventCategory.pii_access,
        eventType: 'revenue.account_unmask_granted',
        actor: principal.subject,
        outcome: SecurityEventOutcome.allowed,
        resource: 'CustomerAccount',
        correlationId: correlationId ?? 'revenue-unmask-list',
        details: { recordCount: items.length },
      });
    }

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.accountNumber),
      node: mapAccount(row, wantUnmasked),
    }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null } };
  }

  async findCustomerAccountById(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    id: string,
    includeUnmasked: boolean,
    correlationId?: string,
  ): Promise<RevenueCustomerAccountType | null> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read customer accounts.');
    }
    if (includeUnmasked && !ability.can('unmask', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Unmasking requires the revenue:unmask permission.');
    }
    const row = await this.tenancy.runInTenant(tenant, async (tx) => {
      const found = await this.repo.findAccountById(tx, id);
      if (found && includeUnmasked) {
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'revenue.customer_account.unmasked_view',
          objectType: 'CustomerAccount',
          objectId: found.id,
          correlationId: correlationId ?? 'revenue-unmask-item',
        });
      }
      return found;
    });
    return row ? mapAccount(row, includeUnmasked) : null;
  }

  async upsertCustomerAccount(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertRevenueCustomerAccountInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<RevenueCustomerAccountType> {
    if (!ability.can('manage', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage customer accounts.');
    }
    const parsed = customerAccountInputSchema.safeParse(input);
    if (!parsed.success) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      );
    }

    const start = Date.now();
    const requestHash = computeRequestHash('upsertRevenueCustomerAccount', parsed.data);
    const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey) {
        const decision = await this.idempotency.begin<{ id: string }>(tx, idempotencyKey, requestHash);
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key was already used with a different payload.',
          );
        }
        if (decision.kind === 'replay') {
          const existing = await this.repo.findAccountById(tx, decision.response.id);
          if (existing) return existing;
        }
      }

      const upserted = await this.repo.upsertAccount(tx, parsed.data);
      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'revenue.customer_account.upsert',
        objectType: 'CustomerAccount',
        objectId: upserted.id,
        correlationId: correlationId ?? 'revenue-upsert-account',
        diff: {
          accountNumber: upserted.accountNumber,
          accountHolderMasked: upserted.accountHolderMasked,
          status: upserted.status,
          isSynthetic: upserted.isSynthetic,
        },
      });
      if (idempotencyKey) {
        await this.idempotency.complete(tx, idempotencyKey, { id: upserted.id });
      }
      const reloaded = await this.repo.findAccountById(tx, upserted.id);
      if (!reloaded) throw new Error('Account could not be reloaded.');
      return reloaded;
    });

    recordRevenueOperation({ operation: 'upsert_account', outcome: 'ok', durationMs: Date.now() - start });
    return mapAccount(saved, false);
  }

  async listProperties(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenuePropertiesArgs,
  ): Promise<Connection<RevenuePropertyReferenceType>> {
    if (!ability.can('read', 'PropertyReference')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read property references.');
    }
    const afterPropertyKey = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterPropertyKey) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listProperties(tx, {
        first: args.first,
        afterPropertyKey,
        search: args.search ?? null,
        category: args.category ?? null,
        wardCode: args.wardCode ?? null,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.propertyKey),
      node: mapProperty(row),
    }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null } };
  }

  async upsertProperty(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertRevenuePropertyInput,
    correlationId?: string,
  ): Promise<RevenuePropertyReferenceType> {
    if (!ability.can('manage', 'PropertyReference')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage property references.');
    }
    const parsed = propertyReferenceInputSchema.safeParse(input);
    if (!parsed.success) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      );
    }

    const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
      const row = await this.repo.upsertProperty(tx, parsed.data);
      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'revenue.property_reference.upsert',
        objectType: 'PropertyReference',
        objectId: row.id,
        correlationId: correlationId ?? 'revenue-upsert-property',
        diff: {
          propertyKey: row.propertyKey,
          propertyCategory: row.propertyCategory,
          isSynthetic: row.isSynthetic,
        },
      });
      return row;
    });
    return mapProperty(saved);
  }

  async listMeters(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueMetersArgs,
  ): Promise<Connection<RevenueMeterType>> {
    if (!ability.can('read', 'Meter')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read utility meters.');
    }
    const afterMeterNumber = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterMeterNumber) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listMeters(tx, {
        first: args.first,
        afterMeterNumber,
        search: args.search ?? null,
        serviceType: args.serviceType ?? null,
        meterKind: args.meterKind ?? null,
        status: args.status ?? null,
        unlinkedOnly: args.unlinkedOnly ?? null,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.meterNumber),
      node: mapMeter(row),
    }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null } };
  }

  async upsertMeter(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertRevenueMeterInput,
    correlationId?: string,
  ): Promise<RevenueMeterType> {
    if (!ability.can('manage', 'Meter')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage utility meters.');
    }
    const parsed = meterInputSchema.safeParse({
      meterNumber: input.meterNumber,
      serviceType: input.serviceType,
      meterKind: input.meterKind,
      status: input.status,
      accountNumber: input.accountNumber ?? null,
      propertyKey: input.propertyKey ?? null,
      tariffCode: input.tariffCode ?? null,
      unitOfMeasure: input.unitOfMeasure,
      multiplier: input.multiplier ?? '1.0000',
      sourceRecordRef: input.sourceRecordRef ?? null,
      isSynthetic: input.isSynthetic,
    });
    if (!parsed.success) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      );
    }

    const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
      const row = await this.repo.upsertMeter(tx, parsed.data);
      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'revenue.meter.upsert',
        objectType: 'Meter',
        objectId: row.id,
        correlationId: correlationId ?? 'revenue-upsert-meter',
        diff: { meterNumber: row.meterNumber, serviceType: row.serviceType, status: row.status },
      });
      return row;
    });
    return mapMeter(saved);
  }

  async listTariffs(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueTariffsArgs,
  ): Promise<RevenueTariffType[]> {
    if (!ability.can('read', 'Tariff')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view tariff schedules.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listTariffs(tx, {
        serviceType: args.serviceType ?? null,
        activeOnly: args.activeOnly,
      }),
    );
    return rows.map(mapTariff);
  }

  async createTariff(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateRevenueTariffInput,
    correlationId?: string,
  ): Promise<RevenueTariffType> {
    if (!ability.can('create', 'Tariff')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create tariff schedules.');
    }
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const tariff = await this.repo.createOrAddTariffVersion(
          tx,
          {
            code: input.code,
            name: input.name,
            serviceType: input.serviceType,
            customerCategory: input.customerCategory,
            unitOfMeasure: input.unitOfMeasure,
            description: input.description ?? null,
            versionNumber: input.versionNumber,
            status: input.status,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
            vatRatePct: input.vatRatePct ?? '15.00',
            councilResolutionRef: input.councilResolutionRef ?? null,
            components: input.components.map((c) => ({
              sortOrder: c.sortOrder,
              componentKind: c.componentKind,
              label: c.label,
              tierMinUnits: c.tierMinUnits ?? null,
              tierMaxUnits: c.tierMaxUnits ?? null,
              rateZar: c.rateZar,
              unitOfMeasure: c.unitOfMeasure,
              isVatExempt: c.isVatExempt,
              seasonCode: c.seasonCode ?? null,
            })),
            isSynthetic: input.isSynthetic,
          },
          principal.subject,
        );
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'revenue.tariff.version_created',
          objectType: 'Tariff',
          objectId: tariff.id,
          correlationId: correlationId ?? 'revenue-create-tariff',
          diff: {
            code: tariff.code,
            versionNumber: input.versionNumber,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
          },
        });
        return tariff;
      });
      recordRevenueOperation({ operation: 'create_tariff', outcome: 'ok', durationMs: Date.now() - start });
      return mapTariff(saved);
    } catch (err) {
      recordRevenueOperation({
        operation: 'create_tariff',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof TariffValidationError) {
        throw m360Error(M360ErrorCode.BadUserInput, `${err.message} ${err.issues.join('; ')}`);
      }
      if (err instanceof TariffOverlapError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async calculateTariffQuote(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    input: CalculateRevenueTariffQuoteInput,
  ): Promise<RevenueTariffQuoteType> {
    if (!ability.can('read', 'Tariff')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to calculate tariff quotes.');
    }
    const start = Date.now();
    try {
      const tariff = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.findTariffById(tx, input.tariffId),
      );
      if (!tariff) {
        throw m360Error(M360ErrorCode.NotFound, 'Tariff schedule not found for this municipality.');
      }

      const descriptors: TariffVersionDescriptor[] = tariff.versions.map((v) => ({
        id: v.id,
        tariffCode: tariff.code,
        tariffName: tariff.name,
        serviceType: tariff.serviceType,
        unitOfMeasure: tariff.unitOfMeasure,
        versionNumber: v.versionNumber,
        status: v.status,
        effectiveFrom: isoDate(v.effectiveFrom),
        effectiveTo: v.effectiveTo ? isoDate(v.effectiveTo) : null,
        vatRatePct: v.vatRatePct.toFixed(2),
        councilResolutionRef: v.councilResolutionRef,
        scheduleSha256: v.scheduleSha256,
        components: v.components.map((c) => ({
          sortOrder: c.sortOrder,
          componentKind: c.componentKind,
          label: c.label,
          tierMinUnits: c.tierMinUnits ? c.tierMinUnits.toFixed(4) : null,
          tierMaxUnits: c.tierMaxUnits ? c.tierMaxUnits.toFixed(4) : null,
          rateZar: c.rateZar.toFixed(6),
          unitOfMeasure: c.unitOfMeasure,
          isVatExempt: c.isVatExempt,
          seasonCode: c.seasonCode,
        })),
      }));

      const activeVersion = resolveEffectiveTariffVersion(descriptors, input.asOfDate);
      if (!activeVersion) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `No active/approved version of tariff "${tariff.code}" is effective on ${input.asOfDate}.`,
        );
      }

      const quote = calculateTariffCharge({
        version: activeVersion,
        asOfDate: input.asOfDate,
        consumptionUnits: input.consumptionUnits,
        maxDemandUnits: input.maxDemandUnits ?? null,
        billingPeriods: input.billingPeriods,
        seasonCode: input.seasonCode ?? null,
      });
      recordRevenueOperation({ operation: 'calculate_quote', outcome: 'ok', durationMs: Date.now() - start });
      return quote;
    } catch (err) {
      recordRevenueOperation({
        operation: 'calculate_quote',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof TariffValidationError) {
        throw m360Error(M360ErrorCode.BadUserInput, `${err.message} ${err.issues.join('; ')}`);
      }
      if (err instanceof TariffOverlapError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async importSyntheticBaseline(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticRevenueBaselineInput,
    correlationId?: string,
  ): Promise<RevenueSyntheticImportResultType> {
    if (!ability.can('manage', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to import synthetic revenue data.');
    }
    if (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic data import is strictly prohibited in production or non-demo tenants (AGENTS.md C7).',
      );
    }

    const metroCode: RevenueMetroCode = (REVENUE_METRO_CODES as readonly string[]).includes(
      tenant.demarcationCode,
    )
      ? (tenant.demarcationCode as RevenueMetroCode)
      : 'NMA';

    const start = Date.now();
    const dataset = generateSyntheticRevenueDataset(metroCode, {
      accountCount: input.accountCount,
      includeInvalidSamples: input.includeInvalidSamples,
    });
    const lineageBatchId = `synth-rev-s1-${metroCode.toLowerCase()}-${Date.now()}`;

    const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
      const billingSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-billing' } },
        select: { id: true },
      });
      const meteringSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-metering' } },
        select: { id: true },
      });

      const res = await this.repo.importValidatedDataset(tx, dataset, {
        actorSubject: principal.subject,
        billingSourceSystemId: billingSys?.id ?? null,
        meteringSourceSystemId: meteringSys?.id ?? null,
        lineageBatchId,
      });

      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'revenue.synthetic_baseline.import',
        objectType: 'CustomerAccount',
        objectId: tx.tenantId,
        correlationId: correlationId ?? 'revenue-import-synthetic',
        diff: {
          metroCode,
          lineageBatchId,
          accountsImported: res.accountsImported,
          propertiesImported: res.propertiesImported,
          metersImported: res.metersImported,
          tariffsImported: res.tariffsImported,
          rejectedCount: res.rejectedCount,
          isSynthetic: true,
        },
      });
      return res;
    });

    recordRevenueOperation({ operation: 'import_synthetic', outcome: 'ok', durationMs: Date.now() - start });
    return {
      metroCode,
      lineageBatchId,
      ...summary,
      isSynthetic: true,
    };
  }
}
