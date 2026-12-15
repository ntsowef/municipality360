import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';

import type { PlatformClient } from '../client.js';
import { Prisma } from '../generated/prisma/client.js';
import { IctProcurementCategory, ProcurementProcessStatus } from '../generated/prisma/enums.js';

export interface UpsertOcdsTenderInput {
  externalTenderId: string;
  title: string;
  status?: string | null;
  valueAmount?: string | null;
  valueCurrency?: string | null;
  submissionDeadline?: Date | null;
  briefingDate?: Date | null;
  documentsJson?: Prisma.InputJsonValue | null;
}

export interface UpsertOcdsSupplierInput {
  identifierScheme?: string | null;
  identifierId?: string | null;
  legalName: string;
  provinceCode?: string | null;
  sourceUrl?: string | null;
  isSynthetic?: boolean;
}

export interface UpsertOcdsAwardInput {
  externalAwardId: string;
  supplier?: UpsertOcdsSupplierInput | null;
  title?: string | null;
  status?: string | null;
  awardDate?: Date | null;
  valueAmount?: string | null;
  valueCurrency?: string | null;
}

export interface UpsertOcdsContractInput {
  externalContractId: string;
  externalAwardId?: string | null;
  supplier?: UpsertOcdsSupplierInput | null;
  title?: string | null;
  status?: string | null;
  signedDate?: Date | null;
  periodStartDate?: Date | null;
  periodEndDate?: Date | null;
  valueAmount?: string | null;
  valueCurrency?: string | null;
  amendmentsJson?: Prisma.InputJsonValue | null;
}

export interface UpsertOcdsReleaseInput {
  ocid: string;
  dataSourceId?: string | null;
  demarcationCode?: string | null;
  buyerName: string;
  buyerIdentifier?: string | null;
  title: string;
  description?: string | null;
  status: ProcurementProcessStatus;
  procurementMethod?: string | null;
  mainCategory?: string | null;
  isIctRelated: boolean;
  ictCategory?: IctProcurementCategory | null;
  publishedDate?: Date | null;
  tenderStartDate?: Date | null;
  tenderEndDate?: Date | null;
  sourceUrl: string;
  rawReleaseSha256: string;
  coverageLimitationNote: string;
  isSynthetic?: boolean;
  tenders: readonly UpsertOcdsTenderInput[];
  awards: readonly UpsertOcdsAwardInput[];
  contracts: readonly UpsertOcdsContractInput[];
}

export interface SupplierSummaryRow {
  id: string;
  identifierScheme: string | null;
  identifierId: string | null;
  legalName: string;
  provinceCode: string | null;
  isSynthetic: boolean;
  awardCount: number;
  contractCount: number;
  disclosedAwardTotal: string | null;
  disclosedContractTotal: string | null;
  municipalitiesServed: string[];
  firstSeenAt: Date;
  lastSeenAt: Date;
}

export function normalizeSupplierName(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/\b(PTY|LTD|LIMITED|PROPRIETARY|CC|INC|SOC)\b\.?/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

export function computeSupplierFingerprint(input: {
  identifierScheme?: string | null;
  identifierId?: string | null;
  legalName: string;
}): string {
  const scheme = input.identifierScheme?.trim().toUpperCase() ?? '';
  const id = input.identifierId?.trim().toUpperCase() ?? '';
  const key = scheme && id ? `ID:${scheme}:${id}` : `NAME:${normalizeSupplierName(input.legalName)}`;
  return createHash('sha256').update(key).digest('hex');
}

function parseExactMoney(val: string | null | undefined): string | null {
  if (val === null || val === undefined || val.trim() === '') return null;
  const d = new Decimal(val.trim());
  if (!d.isFinite()) return null;
  return d.toFixed(2);
}

/**
 * Repository for Open Contracting Data Standard (OCDS) municipal procurement intelligence &
 * supplier intelligence (Phase 2 Sprint 4).
 *
 * Strictly preserves `NULL` for undisclosed tender/award/contract values and expiry dates (Phase 2 §14).
 */
export class ProcurementRepository {
  constructor(private readonly db: PlatformClient) {}

  async upsertOcdsRelease(input: UpsertOcdsReleaseInput): Promise<{
    processId: string;
    tendersUpserted: number;
    awardsUpserted: number;
    contractsUpserted: number;
    suppliersUpserted: number;
  }> {
    return this.db.$transaction(async (tx) => {
      const proc = await tx.procurementProcess.upsert({
        where: { ocid: input.ocid },
        create: {
          ocid: input.ocid,
          dataSourceId: input.dataSourceId ?? null,
          demarcationCode: input.demarcationCode ? input.demarcationCode.toUpperCase() : null,
          buyerName: input.buyerName,
          buyerIdentifier: input.buyerIdentifier ?? null,
          title: input.title,
          description: input.description ?? null,
          status: input.status,
          procurementMethod: input.procurementMethod ?? null,
          mainCategory: input.mainCategory ?? null,
          isIctRelated: input.isIctRelated,
          ictCategory: input.ictCategory ?? null,
          publishedDate: input.publishedDate ?? null,
          tenderStartDate: input.tenderStartDate ?? null,
          tenderEndDate: input.tenderEndDate ?? null,
          sourceUrl: input.sourceUrl,
          rawReleaseSha256: input.rawReleaseSha256,
          coverageLimitationNote: input.coverageLimitationNote,
          isSynthetic: input.isSynthetic ?? false,
        },
        update: {
          dataSourceId: input.dataSourceId ?? null,
          demarcationCode: input.demarcationCode ? input.demarcationCode.toUpperCase() : null,
          buyerName: input.buyerName,
          buyerIdentifier: input.buyerIdentifier ?? null,
          title: input.title,
          description: input.description ?? null,
          status: input.status,
          procurementMethod: input.procurementMethod ?? null,
          mainCategory: input.mainCategory ?? null,
          isIctRelated: input.isIctRelated,
          ictCategory: input.ictCategory ?? null,
          publishedDate: input.publishedDate ?? null,
          tenderStartDate: input.tenderStartDate ?? null,
          tenderEndDate: input.tenderEndDate ?? null,
          sourceUrl: input.sourceUrl,
          rawReleaseSha256: input.rawReleaseSha256,
          coverageLimitationNote: input.coverageLimitationNote,
          isSynthetic: input.isSynthetic ?? false,
          retrievedAt: new Date(),
        },
      });

      const supplierCache = new Map<string, string>();
      let suppliersUpserted = 0;

      const ensureSupplier = async (
        s: UpsertOcdsSupplierInput | null | undefined,
      ): Promise<string | null> => {
        if (!s || !s.legalName.trim()) return null;
        const fp = computeSupplierFingerprint(s);
        const cached = supplierCache.get(fp);
        if (cached) return cached;
        const row = await tx.supplier.upsert({
          where: { identifierFingerprint: fp },
          create: {
            identifierFingerprint: fp,
            identifierScheme: s.identifierScheme ?? null,
            identifierId: s.identifierId ?? null,
            legalName: s.legalName.trim(),
            normalizedName: normalizeSupplierName(s.legalName),
            provinceCode: s.provinceCode ?? null,
            isSynthetic: s.isSynthetic ?? input.isSynthetic ?? false,
            sourceUrl: s.sourceUrl ?? input.sourceUrl,
          },
          update: {
            legalName: s.legalName.trim(),
            ...(s.provinceCode ? { provinceCode: s.provinceCode } : {}),
            lastSeenAt: new Date(),
          },
        });
        supplierCache.set(fp, row.id);
        suppliersUpserted += 1;
        return row.id;
      };

      for (const t of input.tenders) {
        await tx.tender.upsert({
          where: {
            processId_externalTenderId: { processId: proc.id, externalTenderId: t.externalTenderId },
          },
          create: {
            processId: proc.id,
            externalTenderId: t.externalTenderId,
            title: t.title,
            status: t.status ?? null,
            valueAmount: parseExactMoney(t.valueAmount),
            valueCurrency: t.valueCurrency ?? null,
            submissionDeadline: t.submissionDeadline ?? null,
            briefingDate: t.briefingDate ?? null,
            ...(t.documentsJson !== undefined && t.documentsJson !== null
              ? { documentsJson: t.documentsJson }
              : {}),
          },
          update: {
            title: t.title,
            status: t.status ?? null,
            valueAmount: parseExactMoney(t.valueAmount),
            valueCurrency: t.valueCurrency ?? null,
            submissionDeadline: t.submissionDeadline ?? null,
            briefingDate: t.briefingDate ?? null,
            ...(t.documentsJson !== undefined && t.documentsJson !== null
              ? { documentsJson: t.documentsJson }
              : {}),
          },
        });
      }

      const awardIdByExternal = new Map<string, string>();
      for (const a of input.awards) {
        const supplierId = await ensureSupplier(a.supplier);
        const awardRow = await tx.award.upsert({
          where: {
            processId_externalAwardId: { processId: proc.id, externalAwardId: a.externalAwardId },
          },
          create: {
            processId: proc.id,
            externalAwardId: a.externalAwardId,
            supplierId,
            supplierName: a.supplier?.legalName.trim() ?? null,
            title: a.title ?? null,
            status: a.status ?? null,
            awardDate: a.awardDate ?? null,
            valueAmount: parseExactMoney(a.valueAmount),
            valueCurrency: a.valueCurrency ?? null,
          },
          update: {
            supplierId,
            supplierName: a.supplier?.legalName.trim() ?? null,
            title: a.title ?? null,
            status: a.status ?? null,
            awardDate: a.awardDate ?? null,
            valueAmount: parseExactMoney(a.valueAmount),
            valueCurrency: a.valueCurrency ?? null,
          },
        });
        awardIdByExternal.set(a.externalAwardId, awardRow.id);
      }

      for (const c of input.contracts) {
        const supplierId = await ensureSupplier(c.supplier);
        const awardId = c.externalAwardId ? (awardIdByExternal.get(c.externalAwardId) ?? null) : null;
        await tx.contract.upsert({
          where: {
            processId_externalContractId: {
              processId: proc.id,
              externalContractId: c.externalContractId,
            },
          },
          create: {
            processId: proc.id,
            awardId,
            supplierId,
            externalContractId: c.externalContractId,
            title: c.title ?? null,
            status: c.status ?? null,
            signedDate: c.signedDate ?? null,
            periodStartDate: c.periodStartDate ?? null,
            periodEndDate: c.periodEndDate ?? null,
            valueAmount: parseExactMoney(c.valueAmount),
            valueCurrency: c.valueCurrency ?? null,
            ...(c.amendmentsJson !== undefined && c.amendmentsJson !== null
              ? { amendmentsJson: c.amendmentsJson }
              : {}),
          },
          update: {
            awardId,
            supplierId,
            title: c.title ?? null,
            status: c.status ?? null,
            signedDate: c.signedDate ?? null,
            periodStartDate: c.periodStartDate ?? null,
            periodEndDate: c.periodEndDate ?? null,
            valueAmount: parseExactMoney(c.valueAmount),
            valueCurrency: c.valueCurrency ?? null,
            ...(c.amendmentsJson !== undefined && c.amendmentsJson !== null
              ? { amendmentsJson: c.amendmentsJson }
              : {}),
          },
        });
      }

      return {
        processId: proc.id,
        tendersUpserted: input.tenders.length,
        awardsUpserted: input.awards.length,
        contractsUpserted: input.contracts.length,
        suppliersUpserted,
      };
    });
  }

  async listProcurementProcesses(options: {
    search?: string | null;
    demarcationCode?: string | null;
    status?: ProcurementProcessStatus | null;
    isIctRelated?: boolean | null;
    ictCategory?: IctProcurementCategory | null;
    closingWithinDays?: number | null;
    includeSynthetic?: boolean;
    first?: number;
    afterId?: string | null;
  }) {
    const take = Math.min(Math.max(options.first ?? 25, 1), 100);
    const where: Prisma.ProcurementProcessWhereInput = {};
    if (options.demarcationCode) where.demarcationCode = options.demarcationCode.trim().toUpperCase();
    if (options.status) where.status = options.status;
    if (options.isIctRelated !== undefined && options.isIctRelated !== null) {
      where.isIctRelated = options.isIctRelated;
    }
    if (options.ictCategory) where.ictCategory = options.ictCategory;
    if (!options.includeSynthetic) where.isSynthetic = false;
    if (options.closingWithinDays && options.closingWithinDays > 0) {
      const now = new Date();
      const until = new Date(now.getTime() + options.closingWithinDays * 24 * 60 * 60 * 1000);
      where.tenderEndDate = { gte: now, lte: until };
    }
    if (options.search?.trim()) {
      const q = options.search.trim();
      where.OR = [
        { ocid: { contains: q, mode: 'insensitive' } },
        { title: { contains: q, mode: 'insensitive' } },
        { buyerName: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }

    const rows = await this.db.procurementProcess.findMany({
      where,
      include: {
        tenders: { orderBy: { externalTenderId: 'asc' } },
        awards: { orderBy: { externalAwardId: 'asc' } },
        contracts: { orderBy: { externalContractId: 'asc' } },
      },
      orderBy: [{ publishedDate: 'desc' }, { id: 'asc' }],
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
      take: take + 1,
    });

    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async getProcurementProcessByOcid(ocid: string) {
    return this.db.procurementProcess.findUnique({
      where: { ocid: ocid.trim() },
      include: {
        tenders: { orderBy: { externalTenderId: 'asc' } },
        awards: {
          include: { supplier: true },
          orderBy: { externalAwardId: 'asc' },
        },
        contracts: {
          include: { supplier: true },
          orderBy: { externalContractId: 'asc' },
        },
      },
    });
  }

  async listSuppliers(options: {
    search?: string | null;
    demarcationCode?: string | null;
    isIctOnly?: boolean | null;
    includeSynthetic?: boolean;
    first?: number;
    afterId?: string | null;
  }): Promise<{ items: SupplierSummaryRow[]; hasNextPage: boolean }> {
    const take = Math.min(Math.max(options.first ?? 25, 1), 100);
    const where: Prisma.SupplierWhereInput = {};
    if (!options.includeSynthetic) where.isSynthetic = false;
    if (options.search?.trim()) {
      const q = options.search.trim();
      where.OR = [
        { legalName: { contains: q, mode: 'insensitive' } },
        { identifierId: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (options.demarcationCode || options.isIctOnly) {
      where.awards = {
        some: {
          process: {
            ...(options.demarcationCode
              ? { demarcationCode: options.demarcationCode.trim().toUpperCase() }
              : {}),
            ...(options.isIctOnly ? { isIctRelated: true } : {}),
          },
        },
      };
    }

    const rows = await this.db.supplier.findMany({
      where,
      include: {
        awards: {
          include: { process: { select: { demarcationCode: true } } },
        },
        contracts: {
          include: { process: { select: { demarcationCode: true } } },
        },
      },
      orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
      take: take + 1,
    });

    const hasNextPage = rows.length > take;
    const slice = hasNextPage ? rows.slice(0, take) : rows;

    const sumNullable = (vals: (Prisma.Decimal | null)[]): string | null => {
      const present = vals.filter((v): v is Prisma.Decimal => v !== null);
      if (present.length === 0) return null;
      return present.reduce((acc, v) => acc.plus(new Decimal(v.toString())), new Decimal(0)).toFixed(2);
    };

    const items: SupplierSummaryRow[] = slice.map((s) => {
      const muniSet = new Set<string>();
      for (const a of s.awards) {
        if (a.process.demarcationCode) muniSet.add(a.process.demarcationCode);
      }
      for (const c of s.contracts) {
        if (c.process.demarcationCode) muniSet.add(c.process.demarcationCode);
      }
      return {
        id: s.id,
        identifierScheme: s.identifierScheme,
        identifierId: s.identifierId,
        legalName: s.legalName,
        provinceCode: s.provinceCode,
        isSynthetic: s.isSynthetic,
        awardCount: s.awards.length,
        contractCount: s.contracts.length,
        disclosedAwardTotal: sumNullable(s.awards.map((a) => a.valueAmount)),
        disclosedContractTotal: sumNullable(s.contracts.map((c) => c.valueAmount)),
        municipalitiesServed: [...muniSet].sort(),
        firstSeenAt: s.firstSeenAt,
        lastSeenAt: s.lastSeenAt,
      };
    });

    return { items, hasNextPage };
  }

  async getSupplierProfile(id: string) {
    return this.db.supplier.findUnique({
      where: { id },
      include: {
        awards: {
          include: { process: true },
          orderBy: { awardDate: 'desc' },
        },
        contracts: {
          include: { process: true },
          orderBy: { signedDate: 'desc' },
        },
      },
    });
  }
}
