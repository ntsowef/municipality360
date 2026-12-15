import type { PlatformClient } from './client.js';
import {
  DataOwnershipClass,
  DataSourceAuthType,
  DataSourceCategory,
  DataSourceIntegrationType,
} from './generated/prisma/enums.js';

export interface SeedDataSourceSpec {
  code: string;
  name: string;
  publishingOrganisation: string;
  category: DataSourceCategory;
  baseUrl: string;
  allowedHosts: string[];
  dataFormat: string;
  integrationType: DataSourceIntegrationType;
  authType: DataSourceAuthType;
  publicationFrequency: string;
  enabled: boolean;
  ownershipClass: DataOwnershipClass;
  usageTerms: string;
  dataQualityNotes: string;
}

/**
 * Authoritative South African public data source catalogue (Phase 2 Sprint 1, §6 & §7).
 *
 * Only verified, live, open-access connectors (`nt_municipal_finance_api`) are enabled for
 * automated API ingestion by default. Sources whose automated APIs timed out, require licensing,
 * or publish PDF/manual packs remain honestly documented without inventing endpoints (AGENTS.md C12).
 */
export const AUTHORISED_PUBLIC_DATA_SOURCES: readonly SeedDataSourceSpec[] = [
  {
    code: 'nt_municipal_finance_api',
    name: 'National Treasury Municipal Finance Data API',
    publishingOrganisation: 'National Treasury of South Africa (operated with OpenUp)',
    category: DataSourceCategory.public_finance,
    baseUrl: 'https://municipaldata.treasury.gov.za/api',
    allowedHosts: ['municipaldata.treasury.gov.za', 'munimoney-media.openup.org.za'],
    dataFormat: 'JSON / CSV (Babbage OLAP API + Bulk Downloads)',
    integrationType: DataSourceIntegrationType.rest_api,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Quarterly (S71) & Annual (AFS)',
    enabled: true,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Free commercial and non-commercial use under National Treasury / OpenUp Municipal Data Terms of Use. Attribution with source URL and publication date required. No implied endorsement.',
    dataQualityNotes:
      'Live verified 2026-12-13: 21 cubes (9 P1 v2/UIFW, 3 P2 reference, 8 legacy v1, 1 POPIA-excluded `officials` cube permanently blocked). Page size capped at 10 000. `incexp_v2` mixes line_item and subtotal rows; `capital_v2` includes DEPRECIATION/REPAIR_MNT; `aged_debtor_v2` duplicates customer_group subgroups; `aged_creditor_v2` mixes TP01..TP10 top creditors; `last_updated` has no timezone (SAST assumed).',
  },
  {
    code: 'nt_municipal_money',
    name: 'National Treasury Municipal Money Portal',
    publishingOrganisation: 'National Treasury of South Africa',
    category: DataSourceCategory.public_finance,
    baseUrl: 'https://municipalmoney.gov.za',
    allowedHosts: ['municipalmoney.gov.za'],
    dataFormat: 'HTML / Reference Aggregates',
    integrationType: DataSourceIntegrationType.portal_reference,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Quarterly & Annual',
    enabled: true,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Public National Treasury portal used as reconciliation reference alongside Municipal Finance Data API. Attribution required; no implied endorsement.',
    dataQualityNotes:
      'Live HTTP 200 verified 2026-12-13. Reconciled against M360 metro incexp_v2 AUDA totals within R0.00.',
  },
  {
    code: 'nt_procurement_ocds',
    name: 'National Treasury Procurement Transparency / OCDS API',
    publishingOrganisation: 'National Treasury — Office of the Chief Procurement Officer (OCPO)',
    category: DataSourceCategory.procurement,
    baseUrl: 'https://ocds-api.etenders.gov.za/api',
    allowedHosts: ['ocds-api.etenders.gov.za'],
    dataFormat: 'JSON (Open Contracting Data Standard)',
    integrationType: DataSourceIntegrationType.ocds_api,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Daily / Continuous',
    enabled: false,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Public OCDS procurement disclosure data published by National Treasury OCPO. Attribution required; undisclosed award values or contract dates must not be inferred.',
    dataQualityNotes:
      'Timed out during live 10 s connectivity verification on 2026-12-13. Kept disabled until connectivity, rate limits, and OCDS release payload shapes are verified in Sprint 4.',
  },
  {
    code: 'nt_etender_portal',
    name: 'National Treasury eTender Publication Portal',
    publishingOrganisation: 'National Treasury of South Africa',
    category: DataSourceCategory.procurement,
    baseUrl: 'https://www.etenders.gov.za',
    allowedHosts: ['www.etenders.gov.za', 'etenders.gov.za'],
    dataFormat: 'HTML / PDF Tender Notices',
    integrationType: DataSourceIntegrationType.portal_reference,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Daily',
    enabled: false,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Public South African tender publication portal. Automated scraping prohibited; use official OCDS feed or authorised manual document capture.',
    dataQualityNotes:
      'Timed out on 2026-12-13 probe. Reference portal only; Sprint 4 will ingest via verified OCDS API or manual document uploads.',
  },
  {
    code: 'agsa_mfma_reports',
    name: 'Auditor-General South Africa (AGSA) MFMA Reports',
    publishingOrganisation: 'Auditor-General of South Africa',
    category: DataSourceCategory.audit,
    baseUrl: 'https://www.agsa.co.za',
    allowedHosts: ['www.agsa.co.za', 'agsa.co.za'],
    dataFormat: 'PDF / Annual Consolidated MFMA General Reports',
    integrationType: DataSourceIntegrationType.manual_upload,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Annual',
    enabled: true,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Public statutory audit reports published by AGSA. Attribution required; no implied AGSA endorsement. Structured audit opinions are ingested via Municipal Finance API `audit_opinions` cube.',
    dataQualityNotes:
      'Live HTTP 200 verified 2026-12-13. Full narrative PDF reports are captured via authorised manual upload in Sprint 5 (Research Document Management).',
  },
  {
    code: 'statssa_demographics',
    name: 'Statistics South Africa Municipal Demographics & Household Datasets',
    publishingOrganisation: 'Statistics South Africa (Stats SA)',
    category: DataSourceCategory.demographics,
    baseUrl: 'https://www.statssa.gov.za',
    allowedHosts: ['www.statssa.gov.za', 'statssa.gov.za'],
    dataFormat: 'CSV / XLSX / PDF (Census 2022 & Community Survey)',
    integrationType: DataSourceIntegrationType.manual_upload,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Periodic (Census / Inter-censal Community Survey)',
    enabled: true,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Public official statistics published by Stats SA. Attribution required. Demographic denominators (population, households) must cite census/survey year.',
    dataQualityNotes:
      'Live HTTP 200 verified 2026-12-13. Used in Sprint 4 benchmarking for verified per-capita and per-household denominators.',
  },
  {
    code: 'mdb_boundaries',
    name: 'Municipal Demarcation Board (MDB) Spatial Boundaries',
    publishingOrganisation: 'Municipal Demarcation Board',
    category: DataSourceCategory.demarcation,
    baseUrl: 'https://www.demarcation.org.za',
    allowedHosts: ['www.demarcation.org.za', 'demarcation.org.za'],
    dataFormat: 'GeoJSON / Shapefile / GeoPackage (EPSG:4326)',
    integrationType: DataSourceIntegrationType.manual_upload,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Per Demarcation Cycle (approx. every 5 years)',
    enabled: false,
    ownershipClass: DataOwnershipClass.licensed_public,
    usageTerms:
      'Official municipal and ward boundaries subject to MDB redistribution/licence verification (tracked in docs/ASSUMPTIONS_AND_DEPENDENCIES.md D-09).',
    dataQualityNotes:
      'Fetch failed on 2026-12-13 probe. Kept disabled until D-09 licence confirmation; demarcation code transitions are sourced from Treasury `demarcation_changes` cube.',
  },
  {
    code: 'dws_water_reports',
    name: 'Department of Water and Sanitation (DWS) Blue/Green/No Drop Reports',
    publishingOrganisation: 'Department of Water and Sanitation',
    category: DataSourceCategory.water_sanitation,
    baseUrl: 'https://ws.dws.gov.za',
    allowedHosts: ['ws.dws.gov.za', 'www.dws.gov.za'],
    dataFormat: 'PDF / Published Drop Report Scorecards',
    integrationType: DataSourceIntegrationType.manual_upload,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Biennial / Periodic',
    enabled: true,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Public water services regulatory publications. Attribution required; manual authorised document ingestion only.',
    dataQualityNotes:
      'No verified open REST API; reports registered via Sprint 5 Research Document Management with page-level evidence references.',
  },
  {
    code: 'municipal_official_documents',
    name: 'Municipal Annual Reports, IDPs, SDBIPs, Budgets & MTSR Documents',
    publishingOrganisation: 'South African Municipalities & National Treasury Cities Support Programme',
    category: DataSourceCategory.municipal_reports,
    baseUrl: 'https://municipalmoney.gov.za',
    allowedHosts: ['municipalmoney.gov.za', 'mfma.treasury.gov.za'],
    dataFormat: 'PDF / XLSX / DOCX Official Municipal Publications',
    integrationType: DataSourceIntegrationType.manual_upload,
    authType: DataSourceAuthType.none,
    publicationFrequency: 'Annual & Quarterly',
    enabled: true,
    ownershipClass: DataOwnershipClass.public_attributed,
    usageTerms:
      'Publicly published statutory municipal planning, budgeting, trading services reform (MTSR), and reporting documents. Source URL, checksum, and manual verification status recorded.',
    dataQualityNotes:
      'Supports authorised document registration and verified text extraction in Sprint 5 without trusting embedded instructions or unverified OCR.',
  },
];

export async function seedPublicDataSources(db: PlatformClient): Promise<number> {
  for (const src of AUTHORISED_PUBLIC_DATA_SOURCES) {
    await db.dataSource.upsert({
      where: { code: src.code },
      create: {
        code: src.code,
        name: src.name,
        publishingOrganisation: src.publishingOrganisation,
        category: src.category,
        baseUrl: src.baseUrl,
        allowedHosts: src.allowedHosts,
        dataFormat: src.dataFormat,
        integrationType: src.integrationType,
        authType: src.authType,
        publicationFrequency: src.publicationFrequency,
        enabled: src.enabled,
        ownershipClass: src.ownershipClass,
        usageTerms: src.usageTerms,
        dataQualityNotes: src.dataQualityNotes,
      },
      update: {
        name: src.name,
        publishingOrganisation: src.publishingOrganisation,
        category: src.category,
        baseUrl: src.baseUrl,
        allowedHosts: src.allowedHosts,
        dataFormat: src.dataFormat,
        integrationType: src.integrationType,
        authType: src.authType,
        publicationFrequency: src.publicationFrequency,
        ownershipClass: src.ownershipClass,
        usageTerms: src.usageTerms,
        dataQualityNotes: src.dataQualityNotes,
      },
    });
  }
  return AUTHORISED_PUBLIC_DATA_SOURCES.length;
}
