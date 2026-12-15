import { createHash } from 'node:crypto';

import {
  IctProcurementCategory,
  ProcurementProcessStatus,
  type UpsertOcdsAwardInput,
  type UpsertOcdsContractInput,
  type UpsertOcdsReleaseInput,
  type UpsertOcdsSupplierInput,
  type UpsertOcdsTenderInput,
} from '@m360/database';
import { validateApprovedDataSourceUrl } from '@m360/shared-types';
import { recordExternalApiCall, withSpan } from '@m360/telemetry';

export const OCDS_PROCUREMENT_CLIENT = Symbol('OCDS_PROCUREMENT_CLIENT');

export const DEFAULT_OCDS_COVERAGE_NOTE =
  'Published National Treasury OCPO Open Contracting Data Standard (OCDS) release. Municipal participation on eTenders/OCDS is partial; undisclosed contract values, award statuses, and expiry dates are preserved as NULL and never inferred (Phase 2 §14).';

export interface OcdsClientOptions {
  baseUrl?: string;
  allowedHosts?: readonly string[];
  timeoutMs?: number;
  maxRetries?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
}

export interface OcdsReleasePackageRaw {
  uri?: string;
  version?: string;
  publishedDate?: string;
  isSynthetic?: boolean;
  releases?: OcdsReleaseRaw[];
  links?: { next?: string };
}

export interface OcdsReleaseRaw {
  ocid?: string;
  id?: string;
  date?: string;
  tag?: string[];
  buyer?: { id?: string; name?: string };
  tender?: {
    id?: string;
    title?: string;
    description?: string;
    status?: string;
    procurementMethod?: string;
    mainProcurementCategory?: string;
    value?: { amount?: number | string | null; currency?: string | null };
    tenderPeriod?: { startDate?: string | null; endDate?: string | null };
    enquiryPeriod?: { startDate?: string | null; endDate?: string | null };
    documents?: {
      id?: string;
      title?: string;
      documentType?: string;
      format?: string;
      url?: string;
      datePublished?: string;
    }[];
  };
  awards?: {
    id?: string;
    title?: string;
    status?: string;
    date?: string;
    value?: { amount?: number | string | null; currency?: string | null };
    suppliers?: {
      id?: string;
      name?: string;
      identifier?: { scheme?: string; id?: string };
      address?: { region?: string };
    }[];
  }[];
  contracts?: {
    id?: string;
    awardID?: string;
    title?: string;
    status?: string;
    dateSigned?: string;
    period?: { startDate?: string | null; endDate?: string | null };
    value?: { amount?: number | string | null; currency?: string | null };
    amendments?: {
      id?: string;
      date?: string;
      rationale?: string;
      description?: string;
    }[];
  }[];
}

export interface MunicipalityMatchCandidate {
  demarcationCode: string;
  name: string;
}

const ICT_RULES: readonly { category: IctProcurementCategory; pattern: RegExp }[] = [
  {
    category: IctProcurementCategory.cybersecurity,
    pattern:
      /\b(cybersecurity|cyber security|soc\b|siem|firewall|penetration test|antivirus|endpoint detection|infosec)\b/i,
  },
  {
    category: IctProcurementCategory.erp,
    pattern:
      /\b(erp\b|enterprise resource planning|sap\b|munsoft|solar\b|samras|financial system|mscoa system)\b/i,
  },
  {
    category: IctProcurementCategory.billing,
    pattern:
      /\b(billing system|revenue management system|prepaid vending|meter reading software|indigent register system|credit control software)\b/i,
  },
  {
    category: IctProcurementCategory.gis,
    pattern: /\b(gis\b|geospatial|spatial asset|arcgis|qgis|cadastral mapping|geo-?portal)\b/i,
  },
  {
    category: IctProcurementCategory.field_services,
    pattern: /\b(field service|work order dispatch|mobile workforce|fault dispatch|service delivery app)\b/i,
  },
  {
    category: IctProcurementCategory.crm,
    pattern:
      /\b(crm\b|customer relationship|call centre software|contact centre platform|citizen portal|helpdesk system)\b/i,
  },
  {
    category: IctProcurementCategory.asset_management,
    pattern: /\b(asset management system|imqs|eams\b|maintenance management system|cmms\b)\b/i,
  },
  {
    category: IctProcurementCategory.fleet_management,
    pattern: /\b(fleet management system|vehicle tracking|telematics|fuel management system)\b/i,
  },
  {
    category: IctProcurementCategory.procurement,
    pattern: /\b(e-?procurement|supply chain management system|e-?tender system|vendor portal)\b/i,
  },
  {
    category: IctProcurementCategory.cloud_infrastructure,
    pattern:
      /\b(cloud hosting|data centre|datacenter|virtualisation|backup and disaster recovery|azure|aws\b|server infrastructure)\b/i,
  },
  {
    category: IctProcurementCategory.network_telecoms,
    pattern:
      /\b(wide area network|wan\b|fibre optic|voip|telecommunications|network switch|wi-?fi infrastructure)\b/i,
  },
  {
    category: IctProcurementCategory.general_ict,
    pattern:
      /\b(ict\b|information technology|software licen[cs]|microsoft 365|laptop|desktop computer|digital transformation|it support)\b/i,
  },
];

export function classifyIctProcurement(
  title: string,
  description?: string | null,
): { isIctRelated: boolean; ictCategory: IctProcurementCategory | null } {
  const haystack = `${title} ${description ?? ''}`;
  for (const rule of ICT_RULES) {
    if (rule.pattern.test(haystack)) {
      return { isIctRelated: true, ictCategory: rule.category };
    }
  }
  return { isIctRelated: false, ictCategory: null };
}

export function matchMunicipalityFromBuyer(
  buyerName: string,
  candidates: readonly MunicipalityMatchCandidate[],
): string | null {
  const norm = buyerName.trim().toLowerCase();
  if (!norm) return null;
  for (const c of candidates) {
    const cleanName = c.name.trim().toLowerCase();
    if (cleanName.length >= 4 && norm.includes(cleanName)) {
      return c.demarcationCode;
    }
  }
  return null;
}

function parseIsoDate(raw: string | null | undefined): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseMoneyText(raw: number | string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (s === '' || Number.isNaN(Number(s))) return null;
  return s;
}

function mapProcessStatus(release: OcdsReleaseRaw): ProcurementProcessStatus {
  const tenderStatus = release.tender?.status?.toLowerCase();
  const hasContracts = (release.contracts?.length ?? 0) > 0;
  const hasActiveAward = (release.awards ?? []).some((a) => a.status?.toLowerCase() === 'active');

  if (tenderStatus === 'cancelled') return ProcurementProcessStatus.cancelled;
  if (tenderStatus === 'unsuccessful') return ProcurementProcessStatus.unsuccessful;
  if (tenderStatus === 'complete' || hasContracts) return ProcurementProcessStatus.complete;
  if (hasActiveAward) return ProcurementProcessStatus.awarded;
  if (tenderStatus === 'active') return ProcurementProcessStatus.active;
  if (tenderStatus === 'planned' || tenderStatus === 'planning') return ProcurementProcessStatus.planning;
  return ProcurementProcessStatus.unknown;
}

export function parseOcdsRelease(
  release: OcdsReleaseRaw,
  options: {
    sourceUrl: string;
    dataSourceId?: string | null;
    municipalities: readonly MunicipalityMatchCandidate[];
    isSynthetic?: boolean;
    coverageNote?: string;
  },
): UpsertOcdsReleaseInput | null {
  const ocid = release.ocid?.trim();
  if (!ocid) return null;

  const buyerName = release.buyer?.name?.trim() || 'Unspecified Organ of State';
  const title = release.tender?.title?.trim() || release.awards?.[0]?.title?.trim() || ocid;
  const description = release.tender?.description?.trim() || null;
  const ict = classifyIctProcurement(title, description);
  const demarcationCode = matchMunicipalityFromBuyer(buyerName, options.municipalities);
  const rawReleaseSha256 = createHash('sha256').update(JSON.stringify(release)).digest('hex');

  const tenders: UpsertOcdsTenderInput[] = [];
  if (release.tender) {
    tenders.push({
      externalTenderId: release.tender.id?.trim() || `${ocid}:tender`,
      title: release.tender.title?.trim() || title,
      status: release.tender.status?.trim() || null,
      valueAmount: parseMoneyText(release.tender.value?.amount),
      valueCurrency: release.tender.value?.currency?.trim() || null,
      submissionDeadline: parseIsoDate(release.tender.tenderPeriod?.endDate),
      briefingDate: parseIsoDate(release.tender.enquiryPeriod?.startDate),
      documentsJson: release.tender.documents ?? null,
    });
  }

  const awards: UpsertOcdsAwardInput[] = [];
  const awardSupplierById = new Map<string, UpsertOcdsSupplierInput>();

  for (const a of release.awards ?? []) {
    const extId = a.id?.trim() || `${ocid}:award:${awards.length + 1}`;
    const firstSupplier = a.suppliers?.[0];
    const supplierInput: UpsertOcdsSupplierInput | null = firstSupplier?.name?.trim()
      ? {
          identifierScheme: firstSupplier.identifier?.scheme?.trim() || null,
          identifierId: firstSupplier.identifier?.id?.trim() || firstSupplier.id?.trim() || null,
          legalName: firstSupplier.name.trim(),
          provinceCode: firstSupplier.address?.region?.trim().slice(0, 5) || null,
          sourceUrl: options.sourceUrl,
          isSynthetic: options.isSynthetic ?? false,
        }
      : null;

    if (supplierInput) awardSupplierById.set(extId, supplierInput);
    awards.push({
      externalAwardId: extId,
      supplier: supplierInput,
      title: a.title?.trim() || null,
      status: a.status?.trim() || null,
      awardDate: parseIsoDate(a.date),
      valueAmount: parseMoneyText(a.value?.amount),
      valueCurrency: a.value?.currency?.trim() || null,
    });
  }

  const contracts: UpsertOcdsContractInput[] = [];
  for (const c of release.contracts ?? []) {
    const extId = c.id?.trim() || `${ocid}:contract:${contracts.length + 1}`;
    const awardRef = c.awardID?.trim() || null;
    contracts.push({
      externalContractId: extId,
      externalAwardId: awardRef,
      supplier: awardRef ? (awardSupplierById.get(awardRef) ?? null) : null,
      title: c.title?.trim() || null,
      status: c.status?.trim() || null,
      signedDate: parseIsoDate(c.dateSigned),
      periodStartDate: parseIsoDate(c.period?.startDate),
      periodEndDate: parseIsoDate(c.period?.endDate),
      valueAmount: parseMoneyText(c.value?.amount),
      valueCurrency: c.value?.currency?.trim() || null,
      amendmentsJson: c.amendments ?? null,
    });
  }

  return {
    ocid,
    dataSourceId: options.dataSourceId ?? null,
    demarcationCode,
    buyerName,
    buyerIdentifier: release.buyer?.id?.trim() || null,
    title,
    description,
    status: mapProcessStatus(release),
    procurementMethod: release.tender?.procurementMethod?.trim() || null,
    mainCategory: release.tender?.mainProcurementCategory?.trim() || null,
    isIctRelated: ict.isIctRelated,
    ictCategory: ict.ictCategory,
    publishedDate: parseIsoDate(release.date),
    tenderStartDate: parseIsoDate(release.tender?.tenderPeriod?.startDate),
    tenderEndDate: parseIsoDate(release.tender?.tenderPeriod?.endDate),
    sourceUrl: options.sourceUrl,
    rawReleaseSha256,
    coverageLimitationNote: options.coverageNote ?? DEFAULT_OCDS_COVERAGE_NOTE,
    isSynthetic: options.isSynthetic ?? false,
    tenders,
    awards,
    contracts,
  };
}

/**
 * National Treasury Office of the Chief Procurement Officer (OCPO) OCDS 1.1 API client (Phase 2 Sprint 4).
 * Enforces SSRF destination allowlists, bounded timeouts, exponential backoff, and OTel observability.
 */
export class OcdsProcurementClient {
  private readonly baseUrl: string;
  private readonly allowedHosts: readonly string[];
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OcdsClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'https://ocds-api.etenders.gov.za/api').replace(/\/+$/, '');
    this.allowedHosts = options.allowedHosts ?? ['ocds-api.etenders.gov.za'];
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxRetries = options.maxRetries ?? 3;
    this.userAgent = options.userAgent ?? 'Municipal360-Research/1.0 (+https://municipal360.local)';
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async fetchReleasesPage(params: {
    pageNumber: number;
    pageSize: number;
    dateFrom: string;
    dateTo: string;
  }): Promise<{ url: string; pkg: OcdsReleasePackageRaw }> {
    const qs = new URLSearchParams({
      PageNumber: String(params.pageNumber),
      PageSize: String(Math.min(Math.max(params.pageSize, 1), 100)),
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
    });
    const url = `${this.baseUrl}/OCDSReleases?${qs.toString()}`;
    validateApprovedDataSourceUrl(url, { allowedHosts: this.allowedHosts });

    return withSpan(
      'm360-worker',
      'ocds.fetch_releases_page',
      { 'http.url': url, 'm360.ocds.page': params.pageNumber },
      async () => {
        let lastErr: unknown;
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
          const startedAt = performance.now();
          try {
            const res = await this.fetchImpl(url, {
              headers: {
                Accept: 'application/json',
                'User-Agent': this.userAgent,
              },
              signal: AbortSignal.timeout(this.timeoutMs),
            });
            recordExternalApiCall({
              source: 'nt_procurement_ocds',
              operation: 'ocds_releases',
              httpStatus: res.status,
              outcome: res.ok ? 'ok' : 'error',
              durationMs: performance.now() - startedAt,
            });
            if (res.status === 429 || res.status >= 500) {
              throw new Error(`OCDS API returned transient HTTP ${res.status}`);
            }
            if (!res.ok) {
              throw new Error(`OCDS API returned HTTP ${res.status}`);
            }
            const pkg = (await res.json()) as OcdsReleasePackageRaw;
            return { url, pkg };
          } catch (err) {
            lastErr = err;
            recordExternalApiCall({
              source: 'nt_procurement_ocds',
              operation: 'ocds_releases',
              httpStatus: 0,
              outcome: 'error',
              durationMs: performance.now() - startedAt,
            });
            if (attempt < this.maxRetries) {
              await new Promise((r) => setTimeout(r, Math.min(1_000 * 2 ** (attempt - 1), 8_000)));
            }
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('OCDS API request failed');
      },
    );
  }
}
