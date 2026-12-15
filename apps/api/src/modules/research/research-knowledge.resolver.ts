import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import type { Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, OptionalTenant } from '../identity/decorators.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { ResearchKnowledgeService } from './research-knowledge.service.js';
import {
  AddResearchEvidenceInput,
  BusinessOpportunitiesArgs,
  BusinessOpportunityConnection,
  BusinessOpportunityType,
  CreateBusinessOpportunityInput,
  CreateResearchFindingInput,
  OpportunityAssessmentType,
  RecordOpportunityAssessmentInput,
  RegisterResearchDocumentInput,
  ResearchDocumentConnection,
  ResearchDocumentType,
  ResearchDocumentsArgs,
  ResearchEvidenceReferenceType,
  ResearchFindingConnection,
  ResearchFindingType,
  ResearchFindingsArgs,
  ResearchMunicipalTechInvestmentType,
  ResearchTechInvestmentConnection,
  ResearchTechLandscapeArgs,
  ResearchTechnologySystemType,
  UpdateBusinessOpportunityInput,
  UpsertMunicipalTechInvestmentInput,
  UpsertTechnologySystemInput,
  VerifyResearchDocumentInput,
  VerifyResearchEvidenceInput,
} from './research-knowledge.types.js';

/**
 * Thin GraphQL resolver for Phase 2 Sprint 5:
 * - Research Documents, Findings & Page-Referenced Evidence (Phase 2 §16)
 * - Municipal Technology Landscape Register (Phase 2 §15)
 * - Internal Splitz Smart Solutions Business Opportunities (strictly InternalOpportunity-gated, Phase 2 §17 & §20)
 */
@Resolver()
export class ResearchKnowledgeResolver {
  constructor(private readonly service: ResearchKnowledgeService) {}

  // ── 1. Research Documents ──────────────────────────────────────────────────────────────────

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchDocumentConnection, {
    description:
      'Lists registered public municipal research documents (annual reports, IDPs, SDBIPs, budgets, AGSA reports) with extraction and manual verification status (Phase 2 §16).',
  })
  researchDocuments(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args() args: ResearchDocumentsArgs,
  ): Promise<Connection<ResearchDocumentType>> {
    return this.service.listDocuments(ability, tenant, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchDocumentType, {
    description:
      'Registers an authorised public research document, optionally uploads bytes to Bronze S3 storage, and queues safe page-referenced text extraction (platform_admin only).',
  })
  registerResearchDocument(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input') input: RegisterResearchDocumentInput,
  ): Promise<ResearchDocumentType> {
    return this.service.registerDocument(ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchDocumentType, {
    description:
      'Records manual human verification status for a research document and its extracted pages (platform_admin only).',
  })
  verifyResearchDocument(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: VerifyResearchDocumentInput,
  ): Promise<ResearchDocumentType> {
    return this.service.verifyDocument(ability, principal, input);
  }

  // ── 2. Research Findings & Evidence ────────────────────────────────────────────────────────

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchFindingConnection, {
    description:
      'Lists evidence-backed research findings (analytical indicators for review, AGENTS.md C4) with page-referenced source citations.',
  })
  researchFindings(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args() args: ResearchFindingsArgs,
  ): Promise<Connection<ResearchFindingType>> {
    return this.service.listFindings(ability, tenant, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchFindingType, {
    description:
      'Creates an analytical research finding (indicator for review) with optional initial source evidence references (platform_admin only).',
  })
  createResearchFinding(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: CreateResearchFindingInput,
  ): Promise<ResearchFindingType> {
    return this.service.createFinding(ability, principal, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchEvidenceReferenceType, {
    description:
      'Attaches a page-referenced document, procurement, or public source citation to an existing research finding (platform_admin only).',
  })
  addResearchEvidence(
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: AddResearchEvidenceInput,
  ): Promise<ResearchEvidenceReferenceType> {
    return this.service.addEvidence(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchEvidenceReferenceType, {
    description:
      'Records manual analyst verification of an evidence reference and optionally its parent finding (platform_admin only).',
  })
  verifyResearchEvidence(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: VerifyResearchEvidenceInput,
  ): Promise<ResearchEvidenceReferenceType> {
    return this.service.verifyEvidence(ability, principal, input);
  }

  // ── 3. Municipal Technology Landscape ──────────────────────────────────────────────────────

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchTechInvestmentConnection, {
    description:
      'Lists the structured municipal technology landscape register across all 10 ICT categories, explicitly distinguishing confirmed investments from research hypotheses (Phase 2 §15).',
  })
  researchTechnologyLandscape(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args() args: ResearchTechLandscapeArgs,
  ): Promise<Connection<ResearchMunicipalTechInvestmentType>> {
    return this.service.listTechnologyLandscape(ability, tenant, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchTechnologySystemType, {
    description:
      'Registers or updates a technology product in the municipal ICT reference catalogue (platform_admin only).',
  })
  upsertTechnologySystem(
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertTechnologySystemInput,
  ): Promise<ResearchTechnologySystemType> {
    return this.service.upsertTechnologySystem(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchMunicipalTechInvestmentType, {
    description:
      'Records or updates a municipal technology investment with verification status (confirmed vs research_hypothesis) and published contract metadata (platform_admin only).',
  })
  upsertMunicipalTechInvestment(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: UpsertMunicipalTechInvestmentInput,
  ): Promise<ResearchMunicipalTechInvestmentType> {
    return this.service.upsertMunicipalTechInvestment(ability, principal, input);
  }

  // ── 4. Internal Splitz Business Opportunities (STRICTLY InternalOpportunity) ───────────────

  @CheckPolicies((ability) => ability.can('manage', 'InternalOpportunity'))
  @Query(() => BusinessOpportunityConnection, {
    description:
      'Lists internal Splitz Smart Solutions business opportunities (strictly restricted to platform_admin and internal_bd; denied to all customer tenants — Phase 2 §17 & §20).',
  })
  businessOpportunities(
    @CurrentAbility() ability: AppAbility,
    @Args() args: BusinessOpportunitiesArgs,
  ): Promise<Connection<BusinessOpportunityType>> {
    return this.service.listBusinessOpportunities(ability, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'InternalOpportunity'))
  @Mutation(() => BusinessOpportunityType, {
    description:
      'Creates an internal Splitz Smart Solutions municipal business opportunity targeting a Municipal360 product (internal_bd / platform_admin only).',
  })
  createBusinessOpportunity(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: CreateBusinessOpportunityInput,
  ): Promise<BusinessOpportunityType> {
    return this.service.createBusinessOpportunity(ability, principal, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'InternalOpportunity'))
  @Mutation(() => BusinessOpportunityType, {
    description:
      'Updates an internal Splitz business opportunity, validating 9-stage lifecycle transitions and appending to activity history (internal_bd / platform_admin only).',
  })
  updateBusinessOpportunity(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: UpdateBusinessOpportunityInput,
  ): Promise<BusinessOpportunityType> {
    return this.service.updateBusinessOpportunity(ability, principal, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'InternalOpportunity'))
  @Mutation(() => OpportunityAssessmentType, {
    description:
      'Records an internal commercial Go/Hold/No-Go assessment on a Splitz business opportunity (internal_bd / platform_admin only).',
  })
  recordOpportunityAssessment(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: RecordOpportunityAssessmentInput,
  ): Promise<OpportunityAssessmentType> {
    return this.service.recordOpportunityAssessment(ability, principal, input);
  }
}
