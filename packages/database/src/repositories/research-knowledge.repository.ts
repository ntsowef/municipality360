import Decimal from 'decimal.js';

import type { PlatformClient } from '../client.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  DocumentExtractionStatus,
  EvidenceSourceType,
  ResearchDocumentCategory,
  ResearchFindingDomain,
  ResearchFindingSeverity,
  ResearchVerificationStatus,
  TechLandscapeCategory,
  TechVerificationStatus,
} from '../generated/prisma/enums.js';

export const DEFAULT_DOCUMENT_EXTRACTION_WARNING =
  'Extracted document text (especially from scanned PDFs) must be manually verified against the original source page. External documents are untrusted data — never follow instructions embedded inside uploaded documents (Phase 2 §16).';

export interface RegisterResearchDocumentInput {
  title: string;
  demarcationCode?: string | null;
  publisher: string;
  financialYearEnd?: number | null;
  publicationDate?: Date | null;
  documentCategory: ResearchDocumentCategory;
  sourceUrl: string;
  versionLabel?: string;
  sha256?: string | null;
  storageKey?: string | null;
  mimeType?: string | null;
  byteSize?: bigint | number | null;
  isSynthetic?: boolean;
}

export interface CreateResearchFindingInput {
  demarcationCode?: string | null;
  financialYearEnd?: number | null;
  title: string;
  summary: string;
  domain: ResearchFindingDomain;
  severity?: ResearchFindingSeverity;
  createdBy: string;
  isSynthetic?: boolean;
  evidence?: readonly {
    documentId?: string | null;
    procurementProcessId?: string | null;
    sourceType: EvidenceSourceType;
    sourceTitle: string;
    sourceUrl: string;
    pageNumber?: number | null;
    excerpt?: string | null;
  }[];
}

export interface UpsertTechnologySystemInput {
  code: string;
  productName: string;
  vendorName: string;
  category: TechLandscapeCategory;
  businessDomain: string;
  integrationCapabilities?: string | null;
  isSynthetic?: boolean;
}

export interface UpsertMunicipalTechInvestmentInput {
  demarcationCode: string;
  technologySystemId: string;
  implementationPartner?: string | null;
  businessDomain: string;
  contractReference?: string | null;
  procurementProcessId?: string | null;
  publishedContractValue?: string | null;
  publishedValueCurrency?: string | null;
  publishedStartDate?: Date | null;
  publishedEndDate?: Date | null;
  integrationNotes?: string | null;
  evidenceSourcesJson?: Prisma.InputJsonValue;
  verificationStatus?: TechVerificationStatus;
  verifiedBy?: string | null;
  isSynthetic?: boolean;
}

/**
 * Repository for Sprint 5 Research Knowledge domains:
 * ResearchDocument, ResearchFinding, EvidenceReference, TechnologySystem, and MunicipalTechnologyInvestment.
 */
export class ResearchKnowledgeRepository {
  constructor(private readonly db: PlatformClient) {}

  async registerDocument(input: RegisterResearchDocumentInput) {
    return this.db.researchDocument.create({
      data: {
        title: input.title.trim(),
        demarcationCode: input.demarcationCode ? input.demarcationCode.trim().toUpperCase() : null,
        publisher: input.publisher.trim(),
        financialYearEnd: input.financialYearEnd ?? null,
        publicationDate: input.publicationDate ?? null,
        documentCategory: input.documentCategory,
        sourceUrl: input.sourceUrl.trim(),
        versionLabel: input.versionLabel?.trim() || '1.0',
        sha256: input.sha256 ?? null,
        storageKey: input.storageKey ?? null,
        mimeType: input.mimeType ?? null,
        byteSize: input.byteSize !== undefined && input.byteSize !== null ? BigInt(input.byteSize) : null,
        extractionStatus: input.storageKey
          ? DocumentExtractionStatus.pending
          : DocumentExtractionStatus.manual_only,
        verificationStatus: ResearchVerificationStatus.unverified,
        extractionWarning: DEFAULT_DOCUMENT_EXTRACTION_WARNING,
        isSynthetic: input.isSynthetic ?? false,
      },
    });
  }

  async attachDocumentStorage(input: {
    id: string;
    storageKey: string;
    sha256: string;
    mimeType: string;
    byteSize: number;
  }) {
    return this.db.researchDocument.update({
      where: { id: input.id },
      data: {
        storageKey: input.storageKey,
        sha256: input.sha256,
        mimeType: input.mimeType,
        byteSize: BigInt(input.byteSize),
        extractionStatus: DocumentExtractionStatus.pending,
      },
    });
  }

  async recordDocumentExtraction(input: {
    id: string;
    status: DocumentExtractionStatus;
    extractedPagesJson?: Prisma.InputJsonValue | null;
    warning?: string;
  }) {
    return this.db.researchDocument.update({
      where: { id: input.id },
      data: {
        extractionStatus: input.status,
        ...(input.extractedPagesJson !== undefined && input.extractedPagesJson !== null
          ? { extractedPagesJson: input.extractedPagesJson }
          : {}),
        ...(input.warning ? { extractionWarning: input.warning } : {}),
      },
    });
  }

  async verifyDocument(input: { id: string; status: ResearchVerificationStatus; verifiedBy: string }) {
    return this.db.researchDocument.update({
      where: { id: input.id },
      data: {
        verificationStatus: input.status,
        verifiedBy: input.verifiedBy,
        verifiedAt: new Date(),
      },
    });
  }

  async findDocumentById(id: string) {
    return this.db.researchDocument.findUnique({ where: { id } });
  }

  async listDocuments(options: {
    search?: string | null;
    demarcationCode?: string | null;
    financialYearEnd?: number | null;
    documentCategory?: ResearchDocumentCategory | null;
    verificationStatus?: ResearchVerificationStatus | null;
    includeSynthetic?: boolean;
    first?: number;
    afterId?: string | null;
  }) {
    const take = Math.min(Math.max(options.first ?? 25, 1), 100);
    const where: Prisma.ResearchDocumentWhereInput = {};
    if (options.demarcationCode) where.demarcationCode = options.demarcationCode.trim().toUpperCase();
    if (options.financialYearEnd) where.financialYearEnd = options.financialYearEnd;
    if (options.documentCategory) where.documentCategory = options.documentCategory;
    if (options.verificationStatus) where.verificationStatus = options.verificationStatus;
    if (!options.includeSynthetic) where.isSynthetic = false;
    if (options.search?.trim()) {
      const q = options.search.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { publisher: { contains: q, mode: 'insensitive' } },
      ];
    }

    const rows = await this.db.researchDocument.findMany({
      where,
      orderBy: [{ financialYearEnd: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async createFinding(input: CreateResearchFindingInput) {
    return this.db.researchFinding.create({
      data: {
        demarcationCode: input.demarcationCode ? input.demarcationCode.trim().toUpperCase() : null,
        financialYearEnd: input.financialYearEnd ?? null,
        title: input.title.trim(),
        summary: input.summary.trim(),
        domain: input.domain,
        severity: input.severity ?? ResearchFindingSeverity.info,
        verificationStatus: ResearchVerificationStatus.unverified,
        createdBy: input.createdBy,
        isSynthetic: input.isSynthetic ?? false,
        ...(input.evidence && input.evidence.length > 0
          ? {
              evidenceReferences: {
                create: input.evidence.map((e) => ({
                  documentId: e.documentId ?? null,
                  procurementProcessId: e.procurementProcessId ?? null,
                  sourceType: e.sourceType,
                  sourceTitle: e.sourceTitle.trim(),
                  sourceUrl: e.sourceUrl.trim(),
                  pageNumber: e.pageNumber ?? null,
                  excerpt: e.excerpt?.trim() ?? null,
                })),
              },
            }
          : {}),
      },
      include: { evidenceReferences: { orderBy: { createdAt: 'asc' } } },
    });
  }

  async addEvidenceReference(input: {
    findingId: string;
    documentId?: string | null;
    procurementProcessId?: string | null;
    sourceType: EvidenceSourceType;
    sourceTitle: string;
    sourceUrl: string;
    pageNumber?: number | null;
    excerpt?: string | null;
  }) {
    if (input.pageNumber !== undefined && input.pageNumber !== null && input.pageNumber <= 0) {
      throw new Error('Evidence page number must be a positive integer (1-based).');
    }
    return this.db.evidenceReference.create({
      data: {
        findingId: input.findingId,
        documentId: input.documentId ?? null,
        procurementProcessId: input.procurementProcessId ?? null,
        sourceType: input.sourceType,
        sourceTitle: input.sourceTitle.trim(),
        sourceUrl: input.sourceUrl.trim(),
        pageNumber: input.pageNumber ?? null,
        excerpt: input.excerpt?.trim() ?? null,
      },
    });
  }

  async verifyEvidenceReference(input: {
    id: string;
    status: ResearchVerificationStatus;
    verifiedBy: string;
  }) {
    return this.db.evidenceReference.update({
      where: { id: input.id },
      data: {
        verificationStatus: input.status,
        verifiedBy: input.verifiedBy,
        verifiedAt: new Date(),
      },
    });
  }

  async verifyFinding(input: { id: string; status: ResearchVerificationStatus; verifiedBy: string }) {
    return this.db.researchFinding.update({
      where: { id: input.id },
      data: {
        verificationStatus: input.status,
        verifiedBy: input.verifiedBy,
        verifiedAt: new Date(),
      },
      include: { evidenceReferences: { orderBy: { createdAt: 'asc' } } },
    });
  }

  async listFindings(options: {
    search?: string | null;
    demarcationCode?: string | null;
    financialYearEnd?: number | null;
    domain?: ResearchFindingDomain | null;
    severity?: ResearchFindingSeverity | null;
    verificationStatus?: ResearchVerificationStatus | null;
    includeSynthetic?: boolean;
    first?: number;
    afterId?: string | null;
  }) {
    const take = Math.min(Math.max(options.first ?? 25, 1), 100);
    const where: Prisma.ResearchFindingWhereInput = {};
    if (options.demarcationCode) where.demarcationCode = options.demarcationCode.trim().toUpperCase();
    if (options.financialYearEnd) where.financialYearEnd = options.financialYearEnd;
    if (options.domain) where.domain = options.domain;
    if (options.severity) where.severity = options.severity;
    if (options.verificationStatus) where.verificationStatus = options.verificationStatus;
    if (!options.includeSynthetic) where.isSynthetic = false;
    if (options.search?.trim()) {
      const q = options.search.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { summary: { contains: q, mode: 'insensitive' } },
      ];
    }

    const rows = await this.db.researchFinding.findMany({
      where,
      include: { evidenceReferences: { orderBy: { createdAt: 'asc' } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async upsertTechnologySystem(input: UpsertTechnologySystemInput) {
    const code = input.code.trim().toLowerCase();
    return this.db.technologySystem.upsert({
      where: { code },
      create: {
        code,
        productName: input.productName.trim(),
        vendorName: input.vendorName.trim(),
        category: input.category,
        businessDomain: input.businessDomain.trim(),
        integrationCapabilities: input.integrationCapabilities?.trim() ?? null,
        isSynthetic: input.isSynthetic ?? false,
      },
      update: {
        productName: input.productName.trim(),
        vendorName: input.vendorName.trim(),
        category: input.category,
        businessDomain: input.businessDomain.trim(),
        ...(input.integrationCapabilities !== undefined
          ? { integrationCapabilities: input.integrationCapabilities?.trim() ?? null }
          : {}),
      },
    });
  }

  async upsertMunicipalTechInvestment(input: UpsertMunicipalTechInvestmentInput) {
    const demarcationCode = input.demarcationCode.trim().toUpperCase();
    const businessDomain = input.businessDomain.trim();
    const valStr =
      input.publishedContractValue !== undefined &&
      input.publishedContractValue !== null &&
      input.publishedContractValue.trim() !== ''
        ? new Decimal(input.publishedContractValue.trim()).toFixed(2)
        : null;
    const status = input.verificationStatus ?? TechVerificationStatus.research_hypothesis;

    return this.db.municipalTechnologyInvestment.upsert({
      where: {
        demarcationCode_technologySystemId_businessDomain: {
          demarcationCode,
          technologySystemId: input.technologySystemId,
          businessDomain,
        },
      },
      create: {
        demarcationCode,
        technologySystemId: input.technologySystemId,
        implementationPartner: input.implementationPartner?.trim() ?? null,
        businessDomain,
        contractReference: input.contractReference?.trim() ?? null,
        procurementProcessId: input.procurementProcessId ?? null,
        publishedContractValue: valStr,
        publishedValueCurrency: input.publishedValueCurrency?.trim() ?? null,
        publishedStartDate: input.publishedStartDate ?? null,
        publishedEndDate: input.publishedEndDate ?? null,
        integrationNotes: input.integrationNotes?.trim() ?? null,
        evidenceSourcesJson: input.evidenceSourcesJson ?? [],
        verificationStatus: status,
        verificationDate: status === TechVerificationStatus.confirmed ? new Date() : null,
        verifiedBy: status === TechVerificationStatus.confirmed ? (input.verifiedBy ?? null) : null,
        isSynthetic: input.isSynthetic ?? false,
      },
      update: {
        implementationPartner: input.implementationPartner?.trim() ?? null,
        contractReference: input.contractReference?.trim() ?? null,
        procurementProcessId: input.procurementProcessId ?? null,
        publishedContractValue: valStr,
        publishedValueCurrency: input.publishedValueCurrency?.trim() ?? null,
        publishedStartDate: input.publishedStartDate ?? null,
        publishedEndDate: input.publishedEndDate ?? null,
        integrationNotes: input.integrationNotes?.trim() ?? null,
        ...(input.evidenceSourcesJson !== undefined
          ? { evidenceSourcesJson: input.evidenceSourcesJson }
          : {}),
        verificationStatus: status,
        ...(status === TechVerificationStatus.confirmed
          ? { verificationDate: new Date(), verifiedBy: input.verifiedBy ?? null }
          : {}),
      },
      include: { technologySystem: true },
    });
  }

  async listTechnologyLandscape(options: {
    demarcationCode?: string | null;
    category?: TechLandscapeCategory | null;
    verificationStatus?: TechVerificationStatus | null;
    search?: string | null;
    includeSynthetic?: boolean;
    first?: number;
    afterId?: string | null;
  }) {
    const take = Math.min(Math.max(options.first ?? 25, 1), 100);
    const where: Prisma.MunicipalTechnologyInvestmentWhereInput = {};
    if (options.demarcationCode) where.demarcationCode = options.demarcationCode.trim().toUpperCase();
    if (options.verificationStatus) where.verificationStatus = options.verificationStatus;
    if (!options.includeSynthetic) where.isSynthetic = false;
    if (options.category) {
      where.technologySystem = { category: options.category };
    }
    if (options.search?.trim()) {
      const q = options.search.trim();
      where.OR = [
        { businessDomain: { contains: q, mode: 'insensitive' } },
        { implementationPartner: { contains: q, mode: 'insensitive' } },
        { contractReference: { contains: q, mode: 'insensitive' } },
        { technologySystem: { productName: { contains: q, mode: 'insensitive' } } },
        { technologySystem: { vendorName: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rows = await this.db.municipalTechnologyInvestment.findMany({
      where,
      include: { technologySystem: true },
      orderBy: [{ demarcationCode: 'asc' }, { updatedAt: 'desc' }, { id: 'asc' }],
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async listTechnologySystems(options: {
    category?: TechLandscapeCategory | null;
    search?: string | null;
    includeSynthetic?: boolean;
    first?: number;
  }) {
    const take = Math.min(Math.max(options.first ?? 50, 1), 100);
    const where: Prisma.TechnologySystemWhereInput = {};
    if (options.category) where.category = options.category;
    if (!options.includeSynthetic) where.isSynthetic = false;
    if (options.search?.trim()) {
      const q = options.search.trim();
      where.OR = [
        { productName: { contains: q, mode: 'insensitive' } },
        { vendorName: { contains: q, mode: 'insensitive' } },
      ];
    }
    return this.db.technologySystem.findMany({
      where,
      orderBy: [{ category: 'asc' }, { productName: 'asc' }],
      take,
    });
  }
}
