import {
  computeTariffScheduleSha256,
  maskAccountHolderName,
  TariffOverlapError,
  TariffValidationError,
  validateRevenueDatasetBatch,
  validateTariffSchedule,
  type CustomerAccountInput,
  type MeterInput,
  type PropertyReferenceInput,
  type SyntheticRevenueDataset,
  type TariffScheduleInput,
} from '@m360/revenue-engine';

import {
  Prisma,
  type AccountPropertyLink,
  type CustomerAccount,
  type Meter,
  type PropertyReference,
  type Tariff,
  type TariffComponent,
  type TariffVersion,
} from '../generated/tenant-prisma/client.js';
import type {
  AccountHolderType,
  AccountPropertyRelationship,
  CustomerAccountStatus,
  MeterKind,
  MeterStatus,
  PropertyCategory,
  UtilityServiceType,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type CustomerAccountWithRelations = CustomerAccount & {
  propertyLinks: Array<AccountPropertyLink & { propertyReference: PropertyReference }>;
  meters: Array<Meter & { tariff: Tariff | null }>;
};

export type MeterWithRelations = Meter & {
  customerAccount: Pick<CustomerAccount, 'id' | 'accountNumber' | 'accountHolderMasked'> | null;
  propertyReference: Pick<PropertyReference, 'id' | 'propertyKey' | 'erfNumber' | 'suburb'> | null;
  tariff: Pick<Tariff, 'id' | 'code' | 'name'> | null;
};

export type TariffVersionWithComponents = TariffVersion & {
  components: TariffComponent[];
};

export type TariffWithVersions = Tariff & {
  versions: TariffVersionWithComponents[];
};

export interface RevenueOverviewSummary {
  totalAccounts: number;
  activeAccounts: number;
  indigentFlaggedAccounts: number;
  unlinkedAccounts: number;
  totalProperties: number;
  totalMeters: number;
  activeMeters: number;
  unlinkedMeters: number;
  faultyMeters: number;
  totalTariffs: number;
  activeTariffVersions: number;
  hasSyntheticData: boolean;
}

export interface ListAccountsOptions {
  first: number;
  afterAccountNumber?: string | null;
  search?: string | null;
  status?: CustomerAccountStatus | null;
  holderType?: AccountHolderType | null;
  wardCode?: string | null;
}

export interface ListPropertiesOptions {
  first: number;
  afterPropertyKey?: string | null;
  search?: string | null;
  category?: PropertyCategory | null;
  wardCode?: string | null;
}

export interface ListMetersOptions {
  first: number;
  afterMeterNumber?: string | null;
  search?: string | null;
  serviceType?: UtilityServiceType | null;
  meterKind?: MeterKind | null;
  status?: MeterStatus | null;
  unlinkedOnly?: boolean | null;
}

export interface UpsertAccountRepoInput extends CustomerAccountInput {
  geoAreaId?: string | null;
  orgUnitId?: string | null;
  sourceSystemId?: string | null;
  lineageBatchId?: string | null;
}

export interface UpsertPropertyRepoInput extends PropertyReferenceInput {
  geoAreaId?: string | null;
  sourceSystemId?: string | null;
  lineageBatchId?: string | null;
}

export interface UpsertMeterRepoInput extends MeterInput {
  customerAccountId?: string | null;
  propertyReferenceId?: string | null;
  tariffId?: string | null;
  sourceSystemId?: string | null;
  lineageBatchId?: string | null;
}

export interface SyntheticImportSummary {
  accountsImported: number;
  propertiesImported: number;
  linksImported: number;
  metersImported: number;
  tariffsImported: number;
  tariffVersionsImported: number;
  rejectedCount: number;
  rejections: Array<{ entityType: string; sourceRecordRef: string; issues: string[] }>;
}

function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function isPgExclusionViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: string }).code;
  const metaCode = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }).meta
    ?.driverAdapterError?.cause?.originalCode;
  return (
    code === '23P01' ||
    metaCode === '23P01' ||
    error.message.includes('tariff_ver_active_no_overlap') ||
    error.message.includes('exclusion constraint')
  );
}

/**
 * Tenant-scoped repository for Phase 4A Sprint 1 M360 Revenue master data & versioned tariff schedules.
 * Strictly requires `TenantTx` (forced PostgreSQL RLS, ADR-0015 / AGENTS.md C2).
 */
export class RevenueMasterRepository {
  async getOverviewSummary(tx: TenantTx): Promise<RevenueOverviewSummary> {
    const m = tx.tenantId;
    const [
      totalAccounts,
      activeAccounts,
      indigentFlaggedAccounts,
      unlinkedAccounts,
      totalProperties,
      totalMeters,
      activeMeters,
      unlinkedMeters,
      faultyMeters,
      totalTariffs,
      activeTariffVersions,
      synthAccount,
      synthTariff,
    ] = await Promise.all([
      tx.db.customerAccount.count({ where: { municipalityId: m } }),
      tx.db.customerAccount.count({ where: { municipalityId: m, status: 'active' } }),
      tx.db.customerAccount.count({ where: { municipalityId: m, isIndigentFlagged: true } }),
      tx.db.customerAccount.count({ where: { municipalityId: m, propertyLinks: { none: {} } } }),
      tx.db.propertyReference.count({ where: { municipalityId: m } }),
      tx.db.meter.count({ where: { municipalityId: m } }),
      tx.db.meter.count({ where: { municipalityId: m, status: 'active' } }),
      tx.db.meter.count({ where: { municipalityId: m, customerAccountId: null } }),
      tx.db.meter.count({ where: { municipalityId: m, status: 'faulty' } }),
      tx.db.tariff.count({ where: { municipalityId: m } }),
      tx.db.tariffVersion.count({ where: { municipalityId: m, status: { in: ['active', 'approved'] } } }),
      tx.db.customerAccount.findFirst({
        where: { municipalityId: m, isSynthetic: true },
        select: { id: true },
      }),
      tx.db.tariff.findFirst({ where: { municipalityId: m, isSynthetic: true }, select: { id: true } }),
    ]);

    return {
      totalAccounts,
      activeAccounts,
      indigentFlaggedAccounts,
      unlinkedAccounts,
      totalProperties,
      totalMeters,
      activeMeters,
      unlinkedMeters,
      faultyMeters,
      totalTariffs,
      activeTariffVersions,
      hasSyntheticData: Boolean(synthAccount ?? synthTariff),
    };
  }

  async listAccounts(
    tx: TenantTx,
    options: ListAccountsOptions,
  ): Promise<{ items: CustomerAccountWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.CustomerAccountWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.status) andClauses.push({ status: options.status });
    if (options.holderType) andClauses.push({ accountHolderType: options.holderType });
    if (options.wardCode) andClauses.push({ wardCode: options.wardCode });
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { accountNumber: { contains: q, mode: 'insensitive' } },
          { accountHolderMasked: { contains: q, mode: 'insensitive' } },
          { wardCode: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (options.afterAccountNumber) {
      andClauses.push({ accountNumber: { gt: options.afterAccountNumber } });
    }

    const rows = await tx.db.customerAccount.findMany({
      where: { AND: andClauses },
      include: {
        propertyLinks: { include: { propertyReference: true }, orderBy: { effectiveFrom: 'desc' } },
        meters: { include: { tariff: true }, orderBy: { meterNumber: 'asc' } },
      },
      orderBy: { accountNumber: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findAccountById(tx: TenantTx, id: string): Promise<CustomerAccountWithRelations | null> {
    return tx.db.customerAccount.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: {
        propertyLinks: { include: { propertyReference: true }, orderBy: { effectiveFrom: 'desc' } },
        meters: { include: { tariff: true }, orderBy: { meterNumber: 'asc' } },
      },
    });
  }

  async upsertAccount(tx: TenantTx, input: UpsertAccountRepoInput): Promise<CustomerAccount> {
    const accountNumber = input.accountNumber.trim().toUpperCase();
    const masked = maskAccountHolderName(input.accountHolderName);
    return tx.db.customerAccount.upsert({
      where: { municipalityId_accountNumber: { municipalityId: tx.tenantId, accountNumber } },
      create: {
        municipalityId: tx.tenantId,
        accountNumber,
        accountHolderName: input.accountHolderName.trim(),
        accountHolderMasked: masked,
        accountHolderType: input.accountHolderType,
        status: input.status,
        wardCode: input.wardCode ?? null,
        geoAreaId: input.geoAreaId ?? null,
        orgUnitId: input.orgUnitId ?? null,
        creditControlStatus: input.creditControlStatus ?? null,
        isIndigentFlagged: input.isIndigentFlagged,
        effectiveFrom: toUtcDate(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? toUtcDate(input.effectiveTo) : null,
        sourceSystemId: input.sourceSystemId ?? null,
        lineageBatchId: input.lineageBatchId ?? null,
        sourceRecordRef: input.sourceRecordRef ?? null,
        isSynthetic: input.isSynthetic,
      },
      update: {
        accountHolderName: input.accountHolderName.trim(),
        accountHolderMasked: masked,
        accountHolderType: input.accountHolderType,
        status: input.status,
        wardCode: input.wardCode ?? null,
        creditControlStatus: input.creditControlStatus ?? null,
        isIndigentFlagged: input.isIndigentFlagged,
        effectiveFrom: toUtcDate(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? toUtcDate(input.effectiveTo) : null,
        sourceSystemId: input.sourceSystemId ?? null,
        lineageBatchId: input.lineageBatchId ?? null,
        sourceRecordRef: input.sourceRecordRef ?? null,
        isSynthetic: input.isSynthetic,
        version: { increment: 1 },
      },
    });
  }

  async listProperties(
    tx: TenantTx,
    options: ListPropertiesOptions,
  ): Promise<{ items: PropertyReference[]; hasNextPage: boolean }> {
    const andClauses: Prisma.PropertyReferenceWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.category) andClauses.push({ propertyCategory: options.category });
    if (options.wardCode) andClauses.push({ wardCode: options.wardCode });
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { propertyKey: { contains: q, mode: 'insensitive' } },
          { erfNumber: { contains: q, mode: 'insensitive' } },
          { suburb: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (options.afterPropertyKey) {
      andClauses.push({ propertyKey: { gt: options.afterPropertyKey } });
    }

    const rows = await tx.db.propertyReference.findMany({
      where: { AND: andClauses },
      orderBy: { propertyKey: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async upsertProperty(tx: TenantTx, input: UpsertPropertyRepoInput): Promise<PropertyReference> {
    const propertyKey = input.propertyKey.trim().toUpperCase();
    return tx.db.propertyReference.upsert({
      where: { municipalityId_propertyKey: { municipalityId: tx.tenantId, propertyKey } },
      create: {
        municipalityId: tx.tenantId,
        propertyKey,
        erfNumber: input.erfNumber.trim(),
        portionNumber: input.portionNumber ?? null,
        suburb: input.suburb ?? null,
        wardCode: input.wardCode ?? null,
        geoAreaId: input.geoAreaId ?? null,
        propertyCategory: input.propertyCategory,
        marketValuationZar:
          input.marketValuationZar != null ? new Prisma.Decimal(input.marketValuationZar) : null,
        valuationEffectiveDate: input.valuationEffectiveDate ? toUtcDate(input.valuationEffectiveDate) : null,
        extentSqm: input.extentSqm != null ? new Prisma.Decimal(input.extentSqm) : null,
        latitude: input.latitude != null ? new Prisma.Decimal(input.latitude.toFixed(6)) : null,
        longitude: input.longitude != null ? new Prisma.Decimal(input.longitude.toFixed(6)) : null,
        effectiveFrom: toUtcDate(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? toUtcDate(input.effectiveTo) : null,
        sourceSystemId: input.sourceSystemId ?? null,
        lineageBatchId: input.lineageBatchId ?? null,
        sourceRecordRef: input.sourceRecordRef ?? null,
        isSynthetic: input.isSynthetic,
      },
      update: {
        erfNumber: input.erfNumber.trim(),
        portionNumber: input.portionNumber ?? null,
        suburb: input.suburb ?? null,
        wardCode: input.wardCode ?? null,
        propertyCategory: input.propertyCategory,
        marketValuationZar:
          input.marketValuationZar != null ? new Prisma.Decimal(input.marketValuationZar) : null,
        valuationEffectiveDate: input.valuationEffectiveDate ? toUtcDate(input.valuationEffectiveDate) : null,
        extentSqm: input.extentSqm != null ? new Prisma.Decimal(input.extentSqm) : null,
        latitude: input.latitude != null ? new Prisma.Decimal(input.latitude.toFixed(6)) : null,
        longitude: input.longitude != null ? new Prisma.Decimal(input.longitude.toFixed(6)) : null,
        effectiveFrom: toUtcDate(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? toUtcDate(input.effectiveTo) : null,
        sourceSystemId: input.sourceSystemId ?? null,
        lineageBatchId: input.lineageBatchId ?? null,
        sourceRecordRef: input.sourceRecordRef ?? null,
        isSynthetic: input.isSynthetic,
        version: { increment: 1 },
      },
    });
  }

  async upsertAccountPropertyLink(
    tx: TenantTx,
    input: {
      customerAccountId: string;
      propertyReferenceId: string;
      relationshipType: AccountPropertyRelationship;
      effectiveFrom: string;
      effectiveTo?: string | null;
      isPrimary?: boolean;
      isSynthetic?: boolean;
    },
  ): Promise<AccountPropertyLink> {
    const effFrom = toUtcDate(input.effectiveFrom);
    return tx.db.accountPropertyLink.upsert({
      where: {
        municipalityId_customerAccountId_propertyReferenceId_effectiveFrom: {
          municipalityId: tx.tenantId,
          customerAccountId: input.customerAccountId,
          propertyReferenceId: input.propertyReferenceId,
          effectiveFrom: effFrom,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        customerAccountId: input.customerAccountId,
        propertyReferenceId: input.propertyReferenceId,
        relationshipType: input.relationshipType,
        effectiveFrom: effFrom,
        effectiveTo: input.effectiveTo ? toUtcDate(input.effectiveTo) : null,
        isPrimary: input.isPrimary ?? true,
        isSynthetic: input.isSynthetic ?? false,
      },
      update: {
        relationshipType: input.relationshipType,
        effectiveTo: input.effectiveTo ? toUtcDate(input.effectiveTo) : null,
        isPrimary: input.isPrimary ?? true,
        isSynthetic: input.isSynthetic ?? false,
      },
    });
  }

  async listMeters(
    tx: TenantTx,
    options: ListMetersOptions,
  ): Promise<{ items: MeterWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.MeterWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.serviceType) andClauses.push({ serviceType: options.serviceType });
    if (options.meterKind) andClauses.push({ meterKind: options.meterKind });
    if (options.status) andClauses.push({ status: options.status });
    if (options.unlinkedOnly) andClauses.push({ customerAccountId: null });
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { meterNumber: { contains: q, mode: 'insensitive' } },
          { customerAccount: { accountNumber: { contains: q, mode: 'insensitive' } } },
          { propertyReference: { propertyKey: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    if (options.afterMeterNumber) {
      andClauses.push({ meterNumber: { gt: options.afterMeterNumber } });
    }

    const rows = await tx.db.meter.findMany({
      where: { AND: andClauses },
      include: {
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        propertyReference: { select: { id: true, propertyKey: true, erfNumber: true, suburb: true } },
        tariff: { select: { id: true, code: true, name: true } },
      },
      orderBy: { meterNumber: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async upsertMeter(tx: TenantTx, input: UpsertMeterRepoInput): Promise<MeterWithRelations> {
    const meterNumber = input.meterNumber.trim().toUpperCase();

    let customerAccountId = input.customerAccountId ?? null;
    if (!customerAccountId && input.accountNumber) {
      const acc = await tx.db.customerAccount.findUnique({
        where: {
          municipalityId_accountNumber: {
            municipalityId: tx.tenantId,
            accountNumber: input.accountNumber.trim().toUpperCase(),
          },
        },
        select: { id: true },
      });
      customerAccountId = acc?.id ?? null;
    }

    let propertyReferenceId = input.propertyReferenceId ?? null;
    if (!propertyReferenceId && input.propertyKey) {
      const prop = await tx.db.propertyReference.findUnique({
        where: {
          municipalityId_propertyKey: {
            municipalityId: tx.tenantId,
            propertyKey: input.propertyKey.trim().toUpperCase(),
          },
        },
        select: { id: true },
      });
      propertyReferenceId = prop?.id ?? null;
    }

    let tariffId = input.tariffId ?? null;
    if (!tariffId && input.tariffCode) {
      const tariff = await tx.db.tariff.findUnique({
        where: {
          municipalityId_code: {
            municipalityId: tx.tenantId,
            code: input.tariffCode.trim().toUpperCase(),
          },
        },
        select: { id: true },
      });
      tariffId = tariff?.id ?? null;
    }

    return tx.db.meter.upsert({
      where: { municipalityId_meterNumber: { municipalityId: tx.tenantId, meterNumber } },
      create: {
        municipalityId: tx.tenantId,
        meterNumber,
        serviceType: input.serviceType,
        meterKind: input.meterKind,
        status: input.status,
        customerAccountId,
        propertyReferenceId,
        tariffId,
        unitOfMeasure: input.unitOfMeasure,
        multiplier: new Prisma.Decimal(input.multiplier),
        installedAt: input.installedAt ? new Date(input.installedAt) : null,
        decommissionedAt: input.decommissionedAt ? new Date(input.decommissionedAt) : null,
        sourceSystemId: input.sourceSystemId ?? null,
        lineageBatchId: input.lineageBatchId ?? null,
        sourceRecordRef: input.sourceRecordRef ?? null,
        isSynthetic: input.isSynthetic,
      },
      update: {
        serviceType: input.serviceType,
        meterKind: input.meterKind,
        status: input.status,
        customerAccountId,
        propertyReferenceId,
        tariffId,
        unitOfMeasure: input.unitOfMeasure,
        multiplier: new Prisma.Decimal(input.multiplier),
        installedAt: input.installedAt ? new Date(input.installedAt) : null,
        decommissionedAt: input.decommissionedAt ? new Date(input.decommissionedAt) : null,
        sourceSystemId: input.sourceSystemId ?? null,
        lineageBatchId: input.lineageBatchId ?? null,
        sourceRecordRef: input.sourceRecordRef ?? null,
        isSynthetic: input.isSynthetic,
        version: { increment: 1 },
      },
      include: {
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        propertyReference: { select: { id: true, propertyKey: true, erfNumber: true, suburb: true } },
        tariff: { select: { id: true, code: true, name: true } },
      },
    });
  }

  async listTariffs(
    tx: TenantTx,
    options?: { serviceType?: UtilityServiceType | null; activeOnly?: boolean | null },
  ): Promise<TariffWithVersions[]> {
    return tx.db.tariff.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options?.serviceType ? { serviceType: options.serviceType } : {}),
        ...(options?.activeOnly ? { isActive: true } : {}),
      },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: { components: { orderBy: { sortOrder: 'asc' } } },
        },
      },
      orderBy: { code: 'asc' },
    });
  }

  async findTariffById(tx: TenantTx, id: string): Promise<TariffWithVersions | null> {
    return tx.db.tariff.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: { components: { orderBy: { sortOrder: 'asc' } } },
        },
      },
    });
  }

  /**
   * Creates or extends a tariff with a validated, effective-dated TariffVersion and ordered TariffComponents.
   * Translates PostgreSQL `btree_gist` exclusion constraint violations into `TariffOverlapError`.
   */
  async createOrAddTariffVersion(
    tx: TenantTx,
    input: TariffScheduleInput,
    actorSubject: string,
  ): Promise<TariffWithVersions> {
    const check = validateTariffSchedule(input);
    if (!check.valid) {
      throw new TariffValidationError(`Invalid tariff schedule "${input.code}".`, check.issues);
    }

    const code = input.code.trim().toUpperCase();
    const tariff = await tx.db.tariff.upsert({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
      create: {
        municipalityId: tx.tenantId,
        code,
        name: input.name.trim(),
        serviceType: input.serviceType,
        customerCategory: input.customerCategory,
        unitOfMeasure: input.unitOfMeasure.trim(),
        description: input.description ?? null,
        isActive: true,
        isSynthetic: input.isSynthetic,
      },
      update: {
        name: input.name.trim(),
        description: input.description ?? null,
        isSynthetic: input.isSynthetic,
        version: { increment: 1 },
      },
    });

    const scheduleSha256 =
      check.scheduleSha256 ??
      computeTariffScheduleSha256({
        tariffCode: code,
        versionNumber: input.versionNumber,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo ?? null,
        vatRatePct: input.vatRatePct,
        components: input.components,
      });

    const existingVer = await tx.db.tariffVersion.findUnique({
      where: {
        municipalityId_tariffId_versionNumber: {
          municipalityId: tx.tenantId,
          tariffId: tariff.id,
          versionNumber: input.versionNumber,
        },
      },
    });

    if (!existingVer) {
      try {
        await tx.db.tariffVersion.create({
          data: {
            municipalityId: tx.tenantId,
            tariffId: tariff.id,
            versionNumber: input.versionNumber,
            status: input.status,
            effectiveFrom: toUtcDate(input.effectiveFrom),
            effectiveTo: input.effectiveTo ? toUtcDate(input.effectiveTo) : null,
            vatRatePct: new Prisma.Decimal(input.vatRatePct),
            councilResolutionRef: input.councilResolutionRef ?? null,
            scheduleSha256,
            approvedBy: input.status === 'active' || input.status === 'approved' ? actorSubject : null,
            approvedAt: input.status === 'active' || input.status === 'approved' ? new Date() : null,
            isSynthetic: input.isSynthetic,
            createdBy: actorSubject,
            components: {
              create: input.components.map((c) => ({
                sortOrder: c.sortOrder,
                componentKind: c.componentKind,
                label: c.label.trim(),
                tierMinUnits: c.tierMinUnits != null ? new Prisma.Decimal(c.tierMinUnits) : null,
                tierMaxUnits: c.tierMaxUnits != null ? new Prisma.Decimal(c.tierMaxUnits) : null,
                rateZar: new Prisma.Decimal(c.rateZar),
                unitOfMeasure: c.unitOfMeasure.trim(),
                isVatExempt: c.isVatExempt,
                seasonCode: c.seasonCode ?? null,
                isSynthetic: input.isSynthetic,
              })),
            },
          },
        });
      } catch (err) {
        if (isPgExclusionViolation(err)) {
          throw new TariffOverlapError(
            `Tariff "${code}" already has an active or approved version overlapping [${input.effectiveFrom}, ${input.effectiveTo ?? 'open'}).`,
          );
        }
        throw err;
      }
    }

    const reloaded = await this.findTariffById(tx, tariff.id);
    if (!reloaded) {
      throw new Error(`Tariff ${tariff.id} could not be reloaded.`);
    }
    return reloaded;
  }

  /**
   * Idempotently imports a validated synthetic (or staged) revenue dataset into tenant tables.
   * Re-running on identical data creates zero duplicate records.
   */
  async importValidatedDataset(
    tx: TenantTx,
    dataset: SyntheticRevenueDataset,
    options: {
      actorSubject: string;
      billingSourceSystemId?: string | null;
      meteringSourceSystemId?: string | null;
      lineageBatchId: string;
    },
  ): Promise<SyntheticImportSummary> {
    const validation = validateRevenueDatasetBatch(dataset);

    const accountIdByNo = new Map<string, string>();
    for (const acc of dataset.accounts) {
      const saved = await this.upsertAccount(tx, {
        ...acc,
        sourceSystemId: options.billingSourceSystemId ?? null,
        lineageBatchId: options.lineageBatchId,
      });
      accountIdByNo.set(saved.accountNumber, saved.id);
    }

    const propertyIdByKey = new Map<string, string>();
    for (const prop of dataset.properties) {
      const saved = await this.upsertProperty(tx, {
        ...prop,
        sourceSystemId: options.billingSourceSystemId ?? null,
        lineageBatchId: options.lineageBatchId,
      });
      propertyIdByKey.set(saved.propertyKey, saved.id);
    }

    let linksImported = 0;
    for (const link of dataset.links) {
      const customerAccountId = accountIdByNo.get(link.accountNumber.toUpperCase());
      const propertyReferenceId = propertyIdByKey.get(link.propertyKey.toUpperCase());
      if (customerAccountId && propertyReferenceId) {
        await this.upsertAccountPropertyLink(tx, {
          customerAccountId,
          propertyReferenceId,
          relationshipType: link.relationshipType,
          effectiveFrom: link.effectiveFrom,
          effectiveTo: link.effectiveTo,
          isPrimary: link.isPrimary,
          isSynthetic: link.isSynthetic,
        });
        linksImported += 1;
      }
    }

    const tariffCodes = new Set<string>();
    const tariffIdByCode = new Map<string, string>();
    for (const tariff of dataset.tariffs) {
      const saved = await this.createOrAddTariffVersion(tx, tariff, options.actorSubject);
      tariffCodes.add(saved.code);
      tariffIdByCode.set(saved.code, saved.id);
    }

    for (const mtr of dataset.meters) {
      await this.upsertMeter(tx, {
        ...mtr,
        customerAccountId: mtr.accountNumber
          ? (accountIdByNo.get(mtr.accountNumber.toUpperCase()) ?? null)
          : null,
        propertyReferenceId: mtr.propertyKey
          ? (propertyIdByKey.get(mtr.propertyKey.toUpperCase()) ?? null)
          : null,
        tariffId: mtr.tariffCode ? (tariffIdByCode.get(mtr.tariffCode.toUpperCase()) ?? null) : null,
        sourceSystemId: options.meteringSourceSystemId ?? null,
        lineageBatchId: options.lineageBatchId,
      });
    }

    return {
      accountsImported: dataset.accounts.length,
      propertiesImported: dataset.properties.length,
      linksImported,
      metersImported: dataset.meters.length,
      tariffsImported: tariffCodes.size,
      tariffVersionsImported: dataset.tariffs.length,
      rejectedCount: validation.rejectedCount,
      rejections: validation.rejections,
    };
  }
}
