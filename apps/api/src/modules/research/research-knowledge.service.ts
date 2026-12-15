import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  ALLOWED_OPPORTUNITY_TRANSITIONS,
  DEFAULT_DOCUMENT_EXTRACTION_WARNING,
  OpportunityRepository,
  ResearchKnowledgeRepository,
  type BusinessOpportunity,
  type EvidenceReference,
  type MunicipalTechnologyInvestment,
  type OpportunityActivityEntry,
  type OpportunityAssessment,
  type OpportunityStage,
  type PlatformClient,
  type Prisma,
  type ResearchDocument,
  type ResearchFinding,
  type TechnologySystem,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import { IngestJob, QueueName, type ResearchExtractDocumentEnvelope } from '@m360/shared-types';
import type { PublicBronzeStorage } from '@m360/storage';
import type { Queue } from 'bullmq';
import { Decimal } from 'decimal.js';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { PLATFORM_DB } from '../../infrastructure/database.module.js';
import { PUBLIC_BRONZE_STORAGE } from '../../infrastructure/storage.module.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AddResearchEvidenceInput,
  BusinessOpportunitiesArgs,
  BusinessOpportunityType,
  CreateBusinessOpportunityInput,
  CreateResearchFindingInput,
  ExtractedDocumentPageType,
  OpportunityActivityEntryType,
  OpportunityAssessmentType,
  RecordOpportunityAssessmentInput,
  RegisterResearchDocumentInput,
  ResearchDocumentType,
  ResearchDocumentsArgs,
  ResearchEvidenceReferenceType,
  ResearchFindingType,
  ResearchFindingsArgs,
  ResearchMunicipalTechInvestmentType,
  ResearchTechLandscapeArgs,
  ResearchTechnologySystemType,
  UpdateBusinessOpportunityInput,
  UpsertMunicipalTechInvestmentInput,
  UpsertTechnologySystemInput,
  VerifyResearchDocumentInput,
  VerifyResearchEvidenceInput,
} from './research-knowledge.types.js';

const MAX_RESEARCH_DOC_BYTES = 8 * 1024 * 1024;
const ANALYTICAL_INDICATOR_NOTICE =
  'Research findings are analytical indicators for human review only (AGENTS.md C4). They do not assert legal wrongdoing, non-compliance determinations, or automated adverse actions.';
const INTERNAL_CONFIDENTIALITY_NOTICE =
  'INTERNAL SPLITZ SMART SOLUTIONS COMMERCIAL ASSESSMENT — STRICTLY RESTRICTED TO AUTHORISED INTERNAL USERS AND NEVER VISIBLE TO CUSTOMER TENANTS (Phase 2 §17 & §20).';

function parseIsoDateOrNull(raw?: string | null): Date | null {
  if (!raw?.trim()) return null;
  const d = new Date(`${raw.trim()}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) {
    throw m360Error(M360ErrorCode.BadUserInput, `Invalid ISO date "${raw}" (expected YYYY-MM-DD).`);
  }
  return d;
}

function parseExtractedPages(json: unknown): ExtractedDocumentPageType[] {
  if (!Array.isArray(json)) return [];
  const out: ExtractedDocumentPageType[] = [];
  for (const item of json) {
    if (typeof item === 'object' && item !== null) {
      const rec = item as Record<string, unknown>;
      const pageNumber = typeof rec['pageNumber'] === 'number' ? rec['pageNumber'] : out.length + 1;
      const text = typeof rec['text'] === 'string' ? rec['text'] : '';
      const needsManualOcrReview = Boolean(rec['needsManualOcrReview']);
      out.push({ pageNumber, text, needsManualOcrReview });
    }
  }
  return out;
}

function toDocumentType(row: ResearchDocument): ResearchDocumentType {
  const pages = parseExtractedPages(row.extractedPagesJson);
  return {
    id: row.id,
    title: row.title,
    demarcationCode: row.demarcationCode,
    publisher: row.publisher,
    financialYearEnd: row.financialYearEnd,
    publicationDate: row.publicationDate,
    documentCategory: row.documentCategory,
    sourceUrl: row.sourceUrl,
    versionLabel: row.versionLabel,
    sha256: row.sha256,
    storageKey: row.storageKey,
    mimeType: row.mimeType,
    byteSize: row.byteSize !== null ? row.byteSize.toString() : null,
    extractionStatus: row.extractionStatus,
    verificationStatus: row.verificationStatus,
    extractedPages: pages,
    extractedPageCount: pages.length,
    extractionWarning: row.extractionWarning || DEFAULT_DOCUMENT_EXTRACTION_WARNING,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    isSynthetic: row.isSynthetic,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toEvidenceType(row: EvidenceReference): ResearchEvidenceReferenceType {
  return {
    id: row.id,
    findingId: row.findingId,
    documentId: row.documentId,
    procurementProcessId: row.procurementProcessId,
    sourceType: row.sourceType,
    sourceTitle: row.sourceTitle,
    sourceUrl: row.sourceUrl,
    pageNumber: row.pageNumber,
    excerpt: row.excerpt,
    verificationStatus: row.verificationStatus,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    createdAt: row.createdAt,
  };
}

function toFindingType(
  row: ResearchFinding & { evidenceReferences: EvidenceReference[] },
): ResearchFindingType {
  return {
    id: row.id,
    demarcationCode: row.demarcationCode,
    financialYearEnd: row.financialYearEnd,
    title: row.title,
    summary: row.summary,
    domain: row.domain,
    severity: row.severity,
    verificationStatus: row.verificationStatus,
    createdBy: row.createdBy,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    isSynthetic: row.isSynthetic,
    evidenceReferences: row.evidenceReferences.map(toEvidenceType),
    analyticalIndicatorNotice: ANALYTICAL_INDICATOR_NOTICE,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toTechSystemType(row: TechnologySystem): ResearchTechnologySystemType {
  return {
    id: row.id,
    code: row.code,
    productName: row.productName,
    vendorName: row.vendorName,
    category: row.category,
    businessDomain: row.businessDomain,
    integrationCapabilities: row.integrationCapabilities,
    isSynthetic: row.isSynthetic,
  };
}

function toTechInvestmentType(
  row: MunicipalTechnologyInvestment & { technologySystem: TechnologySystem },
): ResearchMunicipalTechInvestmentType {
  return {
    id: row.id,
    demarcationCode: row.demarcationCode,
    technologySystem: toTechSystemType(row.technologySystem),
    implementationPartner: row.implementationPartner,
    businessDomain: row.businessDomain,
    contractReference: row.contractReference,
    procurementProcessId: row.procurementProcessId,
    publishedContractValue:
      row.publishedContractValue !== null ? new Decimal(row.publishedContractValue.toString()) : null,
    publishedValueCurrency: row.publishedValueCurrency,
    publishedStartDate: row.publishedStartDate,
    publishedEndDate: row.publishedEndDate,
    integrationNotes: row.integrationNotes,
    evidenceSources: row.evidenceSourcesJson,
    verificationStatus: row.verificationStatus,
    verificationDate: row.verificationDate,
    verifiedBy: row.verifiedBy,
    isSynthetic: row.isSynthetic,
    updatedAt: row.updatedAt,
  };
}

function toAssessmentType(row: OpportunityAssessment): OpportunityAssessmentType {
  return {
    id: row.id,
    opportunityId: row.opportunityId,
    assessedBy: row.assessedBy,
    assessedAt: row.assessedAt,
    commercialScoreNote: row.commercialScoreNote,
    riskSummary: row.riskSummary,
    goNoGoRecommendation: row.goNoGoRecommendation,
    recommendedNextSteps: row.recommendedNextSteps,
  };
}

function parseActivityHistory(json: unknown): OpportunityActivityEntryType[] {
  if (!Array.isArray(json)) return [];
  const out: OpportunityActivityEntryType[] = [];
  for (const raw of json) {
    if (typeof raw === 'object' && raw !== null) {
      const e = raw as Partial<OpportunityActivityEntry>;
      out.push({
        at: typeof e.at === 'string' ? e.at : new Date().toISOString(),
        actor: typeof e.actor === 'string' ? e.actor : 'system',
        action: typeof e.action === 'string' ? e.action : 'opportunity.updated',
        fromStage: e.fromStage ?? null,
        toStage: e.toStage ?? null,
        note: typeof e.note === 'string' ? e.note : null,
      });
    }
  }
  return out;
}

function toOpportunityType(
  row: BusinessOpportunity & { assessments: OpportunityAssessment[] },
): BusinessOpportunityType {
  return {
    id: row.id,
    code: row.code,
    demarcationCode: row.demarcationCode,
    title: row.title,
    operationalProblem: row.operationalProblem,
    supportingEvidence: row.supportingEvidenceJson,
    existingTechSummary: row.existingTechSummary,
    proposedIntervention: row.proposedIntervention,
    targetProductCode: row.targetProductCode,
    potentialSponsor: row.potentialSponsor,
    estimatedEffort: row.estimatedEffort,
    dataAvailability: row.dataAvailability,
    integrationDependencies: row.integrationDependencies,
    commercialFeasibility: row.commercialFeasibility,
    procurementStatus: row.procurementStatus,
    stage: row.stage,
    allowedNextStages: [...ALLOWED_OPPORTUNITY_TRANSITIONS[row.stage]] as OpportunityStage[],
    ownerSubject: row.ownerSubject,
    nextAction: row.nextAction,
    nextActionDueDate: row.nextActionDueDate,
    activityHistory: parseActivityHistory(row.activityHistoryJson),
    assessments: row.assessments.map(toAssessmentType),
    isSynthetic: row.isSynthetic,
    confidentialityNotice: INTERNAL_CONFIDENTIALITY_NOTICE,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Application service for Phase 2 Sprint 5:
 * - Research Document Management (bronze storage + queued safe text extraction + manual verification)
 * - Research Findings & Page-Referenced Evidence Verification (AGENTS.md C4)
 * - Municipal Technology Landscape Register (Confirmed vs Research Hypothesis)
 * - Internal Splitz Smart Solutions Business Opportunity Management (strictly gated on InternalOpportunity)
 */
@Injectable()
export class ResearchKnowledgeService {
  private readonly knowledgeRepo: ResearchKnowledgeRepository;
  private readonly opportunityRepo: OpportunityRepository;

  constructor(
    @Inject(PLATFORM_DB) private readonly platformDb: PlatformClient,
    @Inject(PUBLIC_BRONZE_STORAGE) private readonly bronzeStorage: PublicBronzeStorage,
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
  ) {
    this.knowledgeRepo = new ResearchKnowledgeRepository(platformDb);
    this.opportunityRepo = new OpportunityRepository(platformDb);
  }

  private assertCanViewKnowledge(ability: AppAbility, tenant?: ResolvedTenantContext): void {
    const isPipelineOperator = ability.can('manage', 'PublicPipeline');
    if (!isPipelineOperator && !ability.can('read', 'ResearchData')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view Research documents, findings, or the municipal technology landscape.',
      );
    }
    if (!isPipelineOperator) {
      if (!tenant) {
        throw m360Error(
          M360ErrorCode.Forbidden,
          'Active tenant context is required to query Research knowledge.',
        );
      }
      if (!tenant.licensedModules.includes('research')) {
        throw m360Error(
          M360ErrorCode.Forbidden,
          'Product "research" is not actively licensed for this municipality.',
        );
      }
    }
  }

  private assertPipelineOperator(ability: AppAbility, actionDesc: string): void {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        `Only authorised platform research operators may ${actionDesc}.`,
      );
    }
  }

  private assertInternalOpportunityAccess(ability: AppAbility): void {
    if (!ability.can('manage', 'InternalOpportunity')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Internal Splitz Smart Solutions business opportunities are restricted to authorised internal users (Phase 2 §17 & §20).',
      );
    }
  }

  private async ensureMunicipalityExists(demarcationCode?: string | null): Promise<string | null> {
    if (!demarcationCode?.trim()) return null;
    const code = demarcationCode.trim().toUpperCase();
    const found = await this.platformDb.municipality.findUnique({
      where: { demarcationCode: code },
      select: { demarcationCode: true },
    });
    if (!found) {
      throw m360Error(M360ErrorCode.BadUserInput, `Municipality "${code}" not found in reference registry.`);
    }
    return code;
  }

  // ── 1. Research Documents (Phase 2 §16) ────────────────────────────────────────────────────

  async listDocuments(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    args: ResearchDocumentsArgs,
  ): Promise<Connection<ResearchDocumentType>> {
    this.assertCanViewKnowledge(ability, tenant);
    const afterId = args.after ? decodeCursor(args.after) : null;
    const { items, hasNextPage } = await this.knowledgeRepo.listDocuments({
      search: args.search ?? null,
      demarcationCode: args.demarcationCode ?? null,
      financialYearEnd: args.financialYearEnd ?? null,
      documentCategory: args.documentCategory ?? null,
      verificationStatus: args.verificationStatus ?? null,
      includeSynthetic: args.includeSynthetic,
      first: args.first,
      afterId,
    });
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: toDocumentType(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null } };
  }

  async registerDocument(
    ability: AppAbility,
    input: RegisterResearchDocumentInput,
    correlationId: string,
  ): Promise<ResearchDocumentType> {
    this.assertPipelineOperator(ability, 'register public research documents');
    const demarcationCode = await this.ensureMunicipalityExists(input.demarcationCode);
    const publicationDate = parseIsoDateOrNull(input.publicationDate);

    let storageKey: string | null = null;
    let sha256: string | null = null;
    let byteSize: number | null = null;
    let mimeType: string | null = input.mimeType?.trim() ?? null;

    if (input.contentBase64?.trim()) {
      const payload = Buffer.from(input.contentBase64.trim(), 'base64');
      if (payload.byteLength === 0) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Uploaded document payload is empty.');
      }
      if (payload.byteLength > MAX_RESEARCH_DOC_BYTES) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          `Uploaded document exceeds maximum allowed size (${MAX_RESEARCH_DOC_BYTES} bytes).`,
        );
      }
      const scope = `${demarcationCode ?? 'NATIONAL'}-${input.financialYearEnd ?? 'ALL'}`;
      const rawName = (input.filename?.trim() || `${Date.now()}-document.txt`).replace(
        /[^a-zA-Z0-9._-]/g,
        '_',
      );
      const uniqueName = `${Date.now()}-${rawName}`;
      mimeType = mimeType ?? 'application/octet-stream';
      await this.bronzeStorage.ensureBucket();
      const receipt = await this.bronzeStorage.putResearchDocumentBytes(scope, uniqueName, payload, mimeType);
      storageKey = receipt.key;
      sha256 = receipt.sha256;
      byteSize = receipt.bytes;
    }

    const created = await this.knowledgeRepo.registerDocument({
      title: input.title,
      demarcationCode,
      publisher: input.publisher,
      financialYearEnd: input.financialYearEnd ?? null,
      publicationDate,
      documentCategory: input.documentCategory,
      sourceUrl: input.sourceUrl,
      ...(input.versionLabel !== undefined ? { versionLabel: input.versionLabel } : {}),
      sha256,
      storageKey,
      mimeType,
      byteSize,
      isSynthetic: input.isSynthetic,
    });

    if (storageKey) {
      const jobId = `research-doc-extract-${created.id}`;
      const env: ResearchExtractDocumentEnvelope = {
        idempotencyKey: jobId,
        correlationId,
        tenantId: null,
        requestedAt: new Date().toISOString(),
        payload: { documentId: created.id },
      };
      await this.ingestQueue.add(IngestJob.ResearchExtractDocument, env, {
        jobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: 50,
        removeOnFail: 100,
      });
    }

    return toDocumentType(created);
  }

  async verifyDocument(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: VerifyResearchDocumentInput,
  ): Promise<ResearchDocumentType> {
    this.assertPipelineOperator(ability, 'verify research documents');
    const existing = await this.knowledgeRepo.findDocumentById(input.documentId);
    if (!existing) {
      throw m360Error(M360ErrorCode.NotFound, `Research document "${input.documentId}" not found.`);
    }
    const updated = await this.knowledgeRepo.verifyDocument({
      id: input.documentId,
      status: input.status,
      verifiedBy: principal.subject,
    });
    return toDocumentType(updated);
  }

  // ── 2. Research Findings & Evidence (AGENTS.md C4, Phase 2 §16 & §18) ─────────────────────

  async listFindings(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    args: ResearchFindingsArgs,
  ): Promise<Connection<ResearchFindingType>> {
    this.assertCanViewKnowledge(ability, tenant);
    const afterId = args.after ? decodeCursor(args.after) : null;
    const { items, hasNextPage } = await this.knowledgeRepo.listFindings({
      search: args.search ?? null,
      demarcationCode: args.demarcationCode ?? null,
      financialYearEnd: args.financialYearEnd ?? null,
      domain: args.domain ?? null,
      severity: args.severity ?? null,
      verificationStatus: args.verificationStatus ?? null,
      includeSynthetic: args.includeSynthetic,
      first: args.first,
      afterId,
    });
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: toFindingType(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null } };
  }

  async createFinding(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: CreateResearchFindingInput,
  ): Promise<ResearchFindingType> {
    this.assertPipelineOperator(ability, 'create research findings');
    const demarcationCode = await this.ensureMunicipalityExists(input.demarcationCode);
    try {
      const created = await this.knowledgeRepo.createFinding({
        demarcationCode,
        financialYearEnd: input.financialYearEnd ?? null,
        title: input.title,
        summary: input.summary,
        domain: input.domain,
        severity: input.severity,
        createdBy: principal.subject,
        isSynthetic: input.isSynthetic,
        ...(input.evidence ? { evidence: input.evidence } : {}),
      });
      return toFindingType(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create research finding.';
      if (msg.includes('Foreign key constraint')) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          'Referenced research document or procurement process was not found.',
        );
      }
      throw err;
    }
  }

  async addEvidence(
    ability: AppAbility,
    input: AddResearchEvidenceInput,
  ): Promise<ResearchEvidenceReferenceType> {
    this.assertPipelineOperator(ability, 'attach evidence references to research findings');
    try {
      const created = await this.knowledgeRepo.addEvidenceReference({
        findingId: input.findingId,
        documentId: input.documentId ?? null,
        procurementProcessId: input.procurementProcessId ?? null,
        sourceType: input.sourceType,
        sourceTitle: input.sourceTitle,
        sourceUrl: input.sourceUrl,
        pageNumber: input.pageNumber ?? null,
        excerpt: input.excerpt ?? null,
      });
      return toEvidenceType(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to attach evidence reference.';
      if (msg.includes('Foreign key constraint') || msg.includes('positive integer')) {
        throw m360Error(M360ErrorCode.BadUserInput, msg);
      }
      throw err;
    }
  }

  async verifyEvidence(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: VerifyResearchEvidenceInput,
  ): Promise<ResearchEvidenceReferenceType> {
    this.assertPipelineOperator(ability, 'verify research evidence');
    try {
      const updated = await this.knowledgeRepo.verifyEvidenceReference({
        id: input.evidenceId,
        status: input.status,
        verifiedBy: principal.subject,
      });
      if (input.alsoVerifyFinding) {
        await this.knowledgeRepo.verifyFinding({
          id: updated.findingId,
          status: input.status,
          verifiedBy: principal.subject,
        });
      }
      return toEvidenceType(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Record to update not found') || msg.includes('P2025')) {
        throw m360Error(M360ErrorCode.NotFound, `Evidence reference "${input.evidenceId}" not found.`);
      }
      throw err;
    }
  }

  // ── 3. Municipal Technology Landscape (Phase 2 §15) ────────────────────────────────────────

  async listTechnologyLandscape(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    args: ResearchTechLandscapeArgs,
  ): Promise<Connection<ResearchMunicipalTechInvestmentType>> {
    this.assertCanViewKnowledge(ability, tenant);
    const afterId = args.after ? decodeCursor(args.after) : null;
    const { items, hasNextPage } = await this.knowledgeRepo.listTechnologyLandscape({
      demarcationCode: args.demarcationCode ?? null,
      category: args.category ?? null,
      verificationStatus: args.verificationStatus ?? null,
      search: args.search ?? null,
      includeSynthetic: args.includeSynthetic,
      first: args.first,
      afterId,
    });
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: toTechInvestmentType(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null } };
  }

  async upsertTechnologySystem(
    ability: AppAbility,
    input: UpsertTechnologySystemInput,
  ): Promise<ResearchTechnologySystemType> {
    this.assertPipelineOperator(ability, 'register or update technology systems');
    const row = await this.knowledgeRepo.upsertTechnologySystem({
      code: input.code,
      productName: input.productName,
      vendorName: input.vendorName,
      category: input.category,
      businessDomain: input.businessDomain,
      integrationCapabilities: input.integrationCapabilities ?? null,
      isSynthetic: input.isSynthetic,
    });
    return toTechSystemType(row);
  }

  async upsertMunicipalTechInvestment(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: UpsertMunicipalTechInvestmentInput,
  ): Promise<ResearchMunicipalTechInvestmentType> {
    this.assertPipelineOperator(ability, 'record or update municipal technology investments');
    const demarcationCode = await this.ensureMunicipalityExists(input.demarcationCode);
    if (!demarcationCode) {
      throw m360Error(M360ErrorCode.BadUserInput, 'demarcationCode is required.');
    }
    try {
      const row = await this.knowledgeRepo.upsertMunicipalTechInvestment({
        demarcationCode,
        technologySystemId: input.technologySystemId,
        implementationPartner: input.implementationPartner ?? null,
        businessDomain: input.businessDomain,
        contractReference: input.contractReference ?? null,
        procurementProcessId: input.procurementProcessId ?? null,
        publishedContractValue: input.publishedContractValue ?? null,
        publishedValueCurrency: input.publishedValueCurrency ?? null,
        publishedStartDate: parseIsoDateOrNull(input.publishedStartDate),
        publishedEndDate: parseIsoDateOrNull(input.publishedEndDate),
        integrationNotes: input.integrationNotes ?? null,
        ...(input.evidenceSources !== undefined
          ? { evidenceSourcesJson: input.evidenceSources as Prisma.InputJsonValue }
          : {}),
        verificationStatus: input.verificationStatus,
        verifiedBy: principal.subject,
        isSynthetic: input.isSynthetic,
      });
      return toTechInvestmentType(row);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save municipal technology investment.';
      if (msg.includes('Foreign key constraint')) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          'Referenced technology system or procurement process was not found.',
        );
      }
      throw err;
    }
  }

  // ── 4. Internal Splitz Business Opportunities (Phase 2 §17 & §20) ──────────────────────────

  async listBusinessOpportunities(
    ability: AppAbility,
    args: BusinessOpportunitiesArgs,
  ): Promise<Connection<BusinessOpportunityType>> {
    this.assertInternalOpportunityAccess(ability);
    const afterId = args.after ? decodeCursor(args.after) : null;
    const { items, hasNextPage } = await this.opportunityRepo.listOpportunities({
      demarcationCode: args.demarcationCode ?? null,
      stage: args.stage ?? null,
      targetProductCode: args.targetProductCode ?? null,
      ownerSubject: args.ownerSubject ?? null,
      includeSynthetic: args.includeSynthetic,
      first: args.first,
      afterId,
    });
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: toOpportunityType(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null } };
  }

  async createBusinessOpportunity(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: CreateBusinessOpportunityInput,
  ): Promise<BusinessOpportunityType> {
    this.assertInternalOpportunityAccess(ability);
    const demarcationCode = await this.ensureMunicipalityExists(input.demarcationCode);
    if (!demarcationCode) {
      throw m360Error(M360ErrorCode.BadUserInput, 'demarcationCode is required.');
    }
    const product = await this.platformDb.module.findUnique({
      where: { code: input.targetProductCode.trim().toLowerCase() },
      select: { code: true },
    });
    if (!product) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Target Municipal360 product "${input.targetProductCode}" does not exist in the product catalogue.`,
      );
    }
    try {
      const created = await this.opportunityRepo.createOpportunity({
        code: input.code,
        demarcationCode,
        title: input.title,
        operationalProblem: input.operationalProblem,
        ...(input.supportingEvidence !== undefined
          ? { supportingEvidenceJson: input.supportingEvidence }
          : {}),
        existingTechSummary: input.existingTechSummary ?? null,
        proposedIntervention: input.proposedIntervention,
        targetProductCode: product.code,
        potentialSponsor: input.potentialSponsor ?? null,
        estimatedEffort: input.estimatedEffort,
        dataAvailability: input.dataAvailability,
        integrationDependencies: input.integrationDependencies ?? null,
        commercialFeasibility: input.commercialFeasibility,
        procurementStatus: input.procurementStatus,
        ownerSubject: input.ownerSubject?.trim() || principal.subject,
        nextAction: input.nextAction ?? null,
        nextActionDueDate: parseIsoDateOrNull(input.nextActionDueDate),
        actorSubject: principal.subject,
        isSynthetic: input.isSynthetic,
      });
      return toOpportunityType(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create business opportunity.';
      if (msg.includes('Unique constraint')) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          `Business opportunity code "${input.code.trim().toUpperCase()}" already exists.`,
        );
      }
      throw err;
    }
  }

  async updateBusinessOpportunity(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: UpdateBusinessOpportunityInput,
  ): Promise<BusinessOpportunityType> {
    this.assertInternalOpportunityAccess(ability);
    if (input.targetProductCode) {
      const product = await this.platformDb.module.findUnique({
        where: { code: input.targetProductCode.trim().toLowerCase() },
        select: { code: true },
      });
      if (!product) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          `Target Municipal360 product "${input.targetProductCode}" does not exist in the product catalogue.`,
        );
      }
    }
    try {
      const updated = await this.opportunityRepo.updateOpportunity({
        id: input.opportunityId,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.operationalProblem !== undefined ? { operationalProblem: input.operationalProblem } : {}),
        ...(input.supportingEvidence !== undefined
          ? { supportingEvidenceJson: input.supportingEvidence }
          : {}),
        ...(input.existingTechSummary !== undefined
          ? { existingTechSummary: input.existingTechSummary }
          : {}),
        ...(input.proposedIntervention !== undefined
          ? { proposedIntervention: input.proposedIntervention }
          : {}),
        ...(input.targetProductCode !== undefined ? { targetProductCode: input.targetProductCode } : {}),
        ...(input.potentialSponsor !== undefined ? { potentialSponsor: input.potentialSponsor } : {}),
        ...(input.estimatedEffort !== undefined ? { estimatedEffort: input.estimatedEffort } : {}),
        ...(input.dataAvailability !== undefined ? { dataAvailability: input.dataAvailability } : {}),
        ...(input.integrationDependencies !== undefined
          ? { integrationDependencies: input.integrationDependencies }
          : {}),
        ...(input.commercialFeasibility !== undefined
          ? { commercialFeasibility: input.commercialFeasibility }
          : {}),
        ...(input.procurementStatus !== undefined ? { procurementStatus: input.procurementStatus } : {}),
        ...(input.stage !== undefined ? { stage: input.stage } : {}),
        ...(input.ownerSubject !== undefined ? { ownerSubject: input.ownerSubject } : {}),
        ...(input.nextAction !== undefined ? { nextAction: input.nextAction } : {}),
        ...(input.nextActionDueDate !== undefined
          ? { nextActionDueDate: parseIsoDateOrNull(input.nextActionDueDate) }
          : {}),
        ...(input.activityNote !== undefined ? { activityNote: input.activityNote } : {}),
        actorSubject: principal.subject,
      });
      return toOpportunityType(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update business opportunity.';
      if (msg.includes('not found')) {
        throw m360Error(M360ErrorCode.NotFound, msg);
      }
      if (msg.includes('Invalid opportunity stage transition')) {
        throw m360Error(M360ErrorCode.BadUserInput, msg);
      }
      throw err;
    }
  }

  async recordOpportunityAssessment(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: RecordOpportunityAssessmentInput,
  ): Promise<OpportunityAssessmentType> {
    this.assertInternalOpportunityAccess(ability);
    try {
      const created = await this.opportunityRepo.recordAssessment({
        opportunityId: input.opportunityId,
        assessedBy: principal.subject,
        commercialScoreNote: input.commercialScoreNote,
        riskSummary: input.riskSummary,
        goNoGoRecommendation: input.goNoGoRecommendation,
        recommendedNextSteps: input.recommendedNextSteps,
      });
      return toAssessmentType(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to record opportunity assessment.';
      if (msg.includes('not found')) {
        throw m360Error(M360ErrorCode.NotFound, msg);
      }
      throw err;
    }
  }
}
