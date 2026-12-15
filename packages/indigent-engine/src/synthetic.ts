import { computePolicySnapshotHash } from './policy-engine.js';
import { extractIdLastFour, hashIdentityNumber } from './popia.js';
import type {
  AccountAssociationModeCode,
  ApplicationChannelCode,
  DwellingTypeCode,
  EligibilityCriteriaInput,
  HouseholdMemberRelationshipCode,
  IdentityDocumentTypeCode,
  IndigentApplicationStatusCode,
  IndigentDeploymentModeCode,
  IndigentPolicyVersionStatusCode,
  MemberEmploymentStatusCode,
} from './types.js';

export const SA_METRO_CODES = ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'] as const;
export type SaMetroCode = (typeof SA_METRO_CODES)[number];

const METRO_SUBURBS: Record<SaMetroCode, readonly [string, string, string]> = {
  BUF: ['Mdantsane NU2', 'Duncan Village', 'Beacon Bay'],
  CPT: ['Khayelitsha Site B', 'Mitchells Plain', 'Delft South'],
  EKU: ['Tembisa Ext 5', 'Katlehong South', 'Daveyton'],
  ETH: ['Umlazi Section V', 'KwaMashu C', 'Inanda Glebe'],
  JHB: ['Soweto Orlando East', 'Diepsloot Ext 2', 'Alexandra Ext 7'],
  MAN: ['Botshabelo Section H', 'Mangaung Phase 6', 'Thaba Nchu'],
  NMA: ['KwaZakhele', 'Motherwell NU4', 'Walmer Township'],
  TSH: ['Mamelodi East', 'Soshanguve Block L', 'Atteridgeville'],
};

export interface SyntheticIndigentPolicyFixture {
  code: string;
  name: string;
  deploymentMode: IndigentDeploymentModeCode;
  description: string;
  versions: {
    versionNumber: number;
    title: string;
    status: IndigentPolicyVersionStatusCode;
    effectiveFrom: string;
    effectiveTo: string | null;
    incomeThresholdZar: string;
    propertyValueThresholdZar: string | null;
    registrationValidityMonths: number;
    renewalNoticeDays: number;
    appealWindowDays: number;
    allowAccountlessHouseholds: boolean;
    allowAlternativeEvidence: boolean;
    requiredDocumentTypes: string[];
    alternativeEvidenceTypes: string[];
    councilResolutionRef: string | null;
    isDemonstrationPolicy: boolean;
    submittedBy: string | null;
    submittedAt: string | null;
    approvedBy: string | null;
    approvedAt: string | null;
    policySnapshotSha256: string;
    criteria: EligibilityCriteriaInput[];
  }[];
}

export interface SyntheticHouseholdMemberFixture {
  memberRef: string;
  relationshipToHead: HouseholdMemberRelationshipCode;
  fullNameDisplay: string;
  idType: IdentityDocumentTypeCode;
  idNumberHash: string;
  idLastFour: string | null;
  birthYear: number | null;
  isMinor: boolean;
  isPensioner: boolean;
  isDisabled: boolean;
  isPrimaryApplicant: boolean;
  employmentStatus: MemberEmploymentStatusCode;
  declaredMonthlyIncomeZar: string | null;
  receivesSocialGrant: boolean;
}

export interface SyntheticHouseholdFixture {
  householdRef: string;
  primaryAddressDisplay: string;
  suburb: string;
  wardCode: string;
  accountAssociationMode: AccountAssociationModeCode;
  dwellingType: DwellingTypeCode;
  isChildHeaded: boolean;
  isPensionerHeaded: boolean;
  isDisabledHeaded: boolean;
  declaredHouseholdSize: number;
  members: SyntheticHouseholdMemberFixture[];
}

export interface SyntheticIndigentApplicationFixture {
  applicationRef: string;
  householdRef: string;
  policyCode: string;
  policyVersionNumber: number;
  applicantMemberRef: string;
  channel: ApplicationChannelCode;
  assistedByOfficer: string | null;
  hasMunicipalAccount: boolean;
  municipalAccountRef: string | null;
  status: IndigentApplicationStatusCode;
  submittedAt: string | null;
  incompleteReason: string | null;
  additionalInfoRequestedNote: string | null;
  alternativeEvidenceUsed: boolean;
  alternativeEvidenceNote: string | null;
}

export interface SyntheticIndigentSprint7Dataset {
  metroCode: SaMetroCode;
  asOfIso: string;
  isSynthetic: true;
  policies: SyntheticIndigentPolicyFixture[];
  households: SyntheticHouseholdFixture[];
  applications: SyntheticIndigentApplicationFixture[];
}

/**
 * Generates deterministic, zero-real-PII synthetic M360 Indigent Sprint 7 datasets for any of the
 * eight South African metros (`is_synthetic = true`, `isDemonstrationPolicy = true`).
 *
 * Includes:
 * - Versioned council indigent policy (v1 approved + v2 draft amendment) + assurance-overlay policy
 * - 6 diverse households covering formal account holders, informal/accountless residents,
 *   backyard/shared-meter multi-member households, child-headed households, pensioners, and
 *   incomplete income declarations (`null`, never coerced to `0.00`).
 */
export function generateSyntheticIndigentSprint7Dataset(
  rawMetroCode: string,
  asOfIso = '2026-11-15T10:00:00.000Z',
): SyntheticIndigentSprint7Dataset {
  const upper = rawMetroCode.trim().toUpperCase();
  const metroCode: SaMetroCode = (SA_METRO_CODES as readonly string[]).includes(upper)
    ? (upper as SaMetroCode)
    : 'NMA';
  const [suburbA, suburbB, suburbC] = METRO_SUBURBS[metroCode];
  const salt = `m360-synth-${metroCode}-indigent`;

  const baseCriteria: EligibilityCriteriaInput[] = [
    {
      criteriaCode: 'IND-CRIT-INC-01',
      category: 'income',
      name: 'Combined Household Gross Monthly Income Ceiling (Demo)',
      description:
        'Demonstration threshold for combined declared monthly income of adult household occupants (AGENTS.md C9: synthetic demo parameter).',
      ruleDefinitionJson: {
        operator: 'LTE',
        field: 'declaredGrossMonthlyIncomeZar',
        thresholdZar: '4500.00',
      },
      isMandatory: true,
      allowAlternativeEvidence: true,
      displayOrder: 1,
    },
    {
      criteriaCode: 'IND-CRIT-RES-02',
      category: 'residency',
      name: 'Primary Residence Within Municipal Boundary',
      description: 'Household resides within an active ward of the municipality.',
      ruleDefinitionJson: { operator: 'EXISTS', field: 'wardCode' },
      isMandatory: true,
      allowAlternativeEvidence: true,
      displayOrder: 2,
    },
    {
      criteriaCode: 'IND-CRIT-PROP-03',
      category: 'property',
      name: 'Single Primary Residential Dwelling Cap (Demo)',
      description: 'Optional property valuation guideline for formal titled properties.',
      ruleDefinitionJson: { operator: 'LTE', field: 'propertyMarketValuationZar', thresholdZar: '350000.00' },
      isMandatory: false,
      allowAlternativeEvidence: true,
      displayOrder: 3,
    },
    {
      criteriaCode: 'IND-CRIT-VULN-04',
      category: 'vulnerability',
      name: 'Child-Headed, Pensioner & Disabled Household Pathway',
      description: 'Priority assisted verification for child-headed, pensioner, and disabled households.',
      ruleDefinitionJson: {
        operator: 'ANY_TRUE',
        fields: ['isChildHeaded', 'isPensionerHeaded', 'isDisabledHeaded'],
      },
      isMandatory: false,
      allowAlternativeEvidence: true,
      displayOrder: 4,
    },
    {
      criteriaCode: 'IND-CRIT-DOC-05',
      category: 'documentation',
      name: 'Identity & Proof of Residence / Sworn Affidavit',
      description:
        'Standard ID/account proof OR approved sworn affidavit/ward committee confirmation for accountless residents.',
      ruleDefinitionJson: { allowsSwornAffidavit: true, allowsWardCommitteeLetter: true },
      isMandatory: true,
      allowAlternativeEvidence: true,
      displayOrder: 5,
    },
  ];

  const mainPolicyCode = `POL-${metroCode}-IND-2627`;
  const v1SnapshotHash = computePolicySnapshotHash({
    policyCode: mainPolicyCode,
    versionNumber: 1,
    effectiveFrom: '2026-07-01',
    effectiveTo: '2027-07-01',
    incomeThresholdZar: '4500.00',
    propertyValueThresholdZar: '350000.00',
    registrationValidityMonths: 12,
    renewalNoticeDays: 60,
    appealWindowDays: 30,
    allowAccountlessHouseholds: true,
    allowAlternativeEvidence: true,
    requiredDocumentTypes: ['identity_document', 'proof_of_income_or_affidavit', 'proof_of_residence'],
    alternativeEvidenceTypes: ['saps_sworn_affidavit', 'ward_committee_letter', 'social_worker_report'],
    councilResolutionRef: null,
    isDemonstrationPolicy: true,
    criteria: baseCriteria,
  });

  const v2SnapshotHash = computePolicySnapshotHash({
    policyCode: mainPolicyCode,
    versionNumber: 2,
    effectiveFrom: '2027-07-01',
    effectiveTo: '2028-07-01',
    incomeThresholdZar: '4850.00',
    propertyValueThresholdZar: '380000.00',
    registrationValidityMonths: 24,
    renewalNoticeDays: 60,
    appealWindowDays: 30,
    allowAccountlessHouseholds: true,
    allowAlternativeEvidence: true,
    requiredDocumentTypes: ['identity_document', 'proof_of_income_or_affidavit', 'proof_of_residence'],
    alternativeEvidenceTypes: ['saps_sworn_affidavit', 'ward_committee_letter', 'social_worker_report'],
    councilResolutionRef: null,
    isDemonstrationPolicy: true,
    criteria: baseCriteria,
  });

  const overlayPolicyCode = `POL-${metroCode}-IND-OVERLAY`;
  const overlayV1Hash = computePolicySnapshotHash({
    policyCode: overlayPolicyCode,
    versionNumber: 1,
    effectiveFrom: '2026-07-01',
    effectiveTo: null,
    incomeThresholdZar: '4500.00',
    propertyValueThresholdZar: null,
    registrationValidityMonths: 12,
    renewalNoticeDays: 45,
    appealWindowDays: 30,
    allowAccountlessHouseholds: true,
    allowAlternativeEvidence: true,
    requiredDocumentTypes: ['existing_register_extract'],
    alternativeEvidenceTypes: ['municipal_register_attestation'],
    councilResolutionRef: null,
    isDemonstrationPolicy: true,
    criteria: baseCriteria.slice(0, 2),
  });

  const makeMember = (
    suffix: string,
    rel: HouseholdMemberRelationshipCode,
    name: string,
    idType: IdentityDocumentTypeCode,
    synthIdNum: string | null,
    birthYear: number,
    flags: {
      isMinor?: boolean;
      isPensioner?: boolean;
      isDisabled?: boolean;
      isPrimaryApplicant?: boolean;
      employmentStatus: MemberEmploymentStatusCode;
      income: string | null;
      grant?: boolean;
    },
  ): SyntheticHouseholdMemberFixture => ({
    memberRef: `MEM-${metroCode}-${suffix}`,
    relationshipToHead: rel,
    fullNameDisplay: name,
    idType,
    idNumberHash: synthIdNum
      ? hashIdentityNumber(salt, synthIdNum)
      : hashIdentityNumber(salt, `AFFIDAVIT-${metroCode}-${suffix}`),
    idLastFour: synthIdNum ? extractIdLastFour(synthIdNum) : null,
    birthYear,
    isMinor: flags.isMinor ?? false,
    isPensioner: flags.isPensioner ?? false,
    isDisabled: flags.isDisabled ?? false,
    isPrimaryApplicant: flags.isPrimaryApplicant ?? false,
    employmentStatus: flags.employmentStatus,
    declaredMonthlyIncomeZar: flags.income,
    receivesSocialGrant: flags.grant ?? false,
  });

  const households: SyntheticHouseholdFixture[] = [
    {
      householdRef: `HH-${metroCode}-7001`,
      primaryAddressDisplay: `SYNTH Erf 1042, ${suburbA} (Demo)`,
      suburb: suburbA,
      wardCode: 'Ward 14',
      accountAssociationMode: 'direct_municipal_account',
      dwellingType: 'formal_house',
      isChildHeaded: false,
      isPensionerHeaded: true,
      isDisabledHeaded: false,
      declaredHouseholdSize: 3,
      members: [
        makeMember('7001-A', 'head', 'SYNTH Nomvula Dlamini', 'sa_id', '5804120001081', 1958, {
          isPensioner: true,
          isPrimaryApplicant: true,
          employmentStatus: 'pensioner',
          income: '2180.00',
          grant: true,
        }),
        makeMember('7001-B', 'spouse_partner', 'SYNTH Sipho Dlamini', 'sa_id', '5608095002082', 1956, {
          isPensioner: true,
          employmentStatus: 'pensioner',
          income: '2180.00',
          grant: true,
        }),
        makeMember('7001-C', 'child', 'SYNTH Lindiwe Dlamini', 'birth_certificate', '1403150003083', 2014, {
          isMinor: true,
          employmentStatus: 'minor',
          income: null,
          grant: true,
        }),
      ],
    },
    {
      householdRef: `HH-${metroCode}-7002`,
      primaryAddressDisplay: `SYNTH Site 88 Informal Sector, ${suburbB} (Demo)`,
      suburb: suburbB,
      wardCode: 'Ward 14',
      accountAssociationMode: 'informal_no_account',
      dwellingType: 'informal_settlement',
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      declaredHouseholdSize: 2,
      members: [
        makeMember('7002-A', 'head', 'SYNTH Thabo Mokoena', 'sworn_affidavit_no_id', null, 1989, {
          isPrimaryApplicant: true,
          employmentStatus: 'employed_informal',
          income: '1250.00',
          grant: false,
        }),
        makeMember('7002-B', 'child', 'SYNTH Karabo Mokoena', 'birth_certificate', '1907040004084', 2019, {
          isMinor: true,
          employmentStatus: 'minor',
          income: null,
          grant: true,
        }),
      ],
    },
    {
      householdRef: `HH-${metroCode}-7003`,
      primaryAddressDisplay: `SYNTH Backyard Unit 2, Erf 219, ${suburbA} (Demo)`,
      suburb: suburbA,
      wardCode: 'Ward 14',
      accountAssociationMode: 'shared_or_communal_meter',
      dwellingType: 'backyard_dwelling',
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: true,
      declaredHouseholdSize: 4,
      members: [
        makeMember('7003-A', 'head', 'SYNTH Zanele Khumalo', 'sa_id', '8309210005085', 1983, {
          isDisabled: true,
          isPrimaryApplicant: true,
          employmentStatus: 'grant_recipient',
          income: '2180.00',
          grant: true,
        }),
        makeMember('7003-B', 'spouse_partner', 'SYNTH Mandla Khumalo', 'sa_id', '8102145006086', 1981, {
          employmentStatus: 'unemployed',
          income: '0.00',
          grant: false,
        }),
        makeMember('7003-C', 'child', 'SYNTH Ayanda Khumalo', 'birth_certificate', '1206180007087', 2012, {
          isMinor: true,
          employmentStatus: 'minor',
          income: null,
          grant: true,
        }),
        makeMember('7003-D', 'dependent_relative', 'SYNTH Gogo Khumalo', 'sa_id', '5101050008088', 1951, {
          isPensioner: true,
          employmentStatus: 'pensioner',
          income: '2180.00',
          grant: true,
        }),
      ],
    },
    {
      householdRef: `HH-${metroCode}-7004`,
      primaryAddressDisplay: `SYNTH Erf 771, ${suburbC} (Demo)`,
      suburb: suburbC,
      wardCode: 'Ward 2',
      accountAssociationMode: 'direct_municipal_account',
      dwellingType: 'formal_house',
      isChildHeaded: true,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      declaredHouseholdSize: 2,
      members: [
        makeMember('7004-A', 'head', 'SYNTH Bonga Ndlovu', 'sa_id', '0905105009089', 2009, {
          isMinor: true,
          isPrimaryApplicant: true,
          employmentStatus: 'student',
          income: '0.00',
          grant: true,
        }),
        makeMember('7004-B', 'child', 'SYNTH Naledi Ndlovu', 'birth_certificate', '1608220010080', 2016, {
          isMinor: true,
          employmentStatus: 'minor',
          income: null,
          grant: true,
        }),
      ],
    },
    {
      householdRef: `HH-${metroCode}-7005`,
      primaryAddressDisplay: `SYNTH Erf 455, ${suburbC} (Demo)`,
      suburb: suburbC,
      wardCode: 'Ward 2',
      accountAssociationMode: 'direct_municipal_account',
      dwellingType: 'formal_flat',
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      declaredHouseholdSize: 2,
      members: [
        makeMember('7005-A', 'head', 'SYNTH Pieter van Wyk', 'sa_id', '7503115011081', 1975, {
          isPrimaryApplicant: true,
          employmentStatus: 'employed_formal',
          income: '5200.00',
          grant: false,
        }),
        makeMember('7005-B', 'spouse_partner', 'SYNTH Elsa van Wyk', 'sa_id', '7709190012082', 1977, {
          employmentStatus: 'unemployed',
          income: '0.00',
          grant: false,
        }),
      ],
    },
    {
      householdRef: `HH-${metroCode}-7006`,
      primaryAddressDisplay: `SYNTH Tenant Room 4, Erf 318, ${suburbB} (Demo)`,
      suburb: suburbB,
      wardCode: 'Ward 14',
      accountAssociationMode: 'tenant_or_backyard',
      dwellingType: 'backyard_dwelling',
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      declaredHouseholdSize: 2,
      members: [
        makeMember('7006-A', 'head', 'SYNTH Lerato Sithole', 'sa_id', '9108030013083', 1991, {
          isPrimaryApplicant: true,
          employmentStatus: 'unemployed',
          income: '0.00',
          grant: false,
        }),
        makeMember('7006-B', 'other_occupant', 'SYNTH Kagiso Sithole', 'sa_id', '8804255014084', 1988, {
          employmentStatus: 'unknown',
          income: null, // Intentionally undeclared to prove missing != zero!
          grant: false,
        }),
      ],
    },
  ];

  const applications: SyntheticIndigentApplicationFixture[] = [
    {
      applicationRef: `APP-${metroCode}-2026-7001`,
      householdRef: `HH-${metroCode}-7001`,
      policyCode: mainPolicyCode,
      policyVersionNumber: 1,
      applicantMemberRef: `MEM-${metroCode}-7001-A`,
      channel: 'walk_in',
      assistedByOfficer: 'ward-clerk-01',
      hasMunicipalAccount: true,
      municipalAccountRef: `ACC-${metroCode}-0001`,
      status: 'document_verification',
      submittedAt: '2026-11-10T09:15:00.000Z',
      incompleteReason: null,
      additionalInfoRequestedNote: null,
      alternativeEvidenceUsed: false,
      alternativeEvidenceNote: null,
    },
    {
      applicationRef: `APP-${metroCode}-2026-7002`,
      householdRef: `HH-${metroCode}-7002`,
      policyCode: mainPolicyCode,
      policyVersionNumber: 1,
      applicantMemberRef: `MEM-${metroCode}-7002-A`,
      channel: 'assisted_ward_office',
      assistedByOfficer: 'ward-clerk-02',
      hasMunicipalAccount: false,
      municipalAccountRef: null,
      status: 'submitted',
      submittedAt: '2026-11-12T11:30:00.000Z',
      incompleteReason: null,
      additionalInfoRequestedNote: null,
      alternativeEvidenceUsed: true,
      alternativeEvidenceNote: 'SAPS sworn affidavit + ward committee residency confirmation submitted.',
    },
    {
      applicationRef: `APP-${metroCode}-2026-7003`,
      householdRef: `HH-${metroCode}-7003`,
      policyCode: mainPolicyCode,
      policyVersionNumber: 1,
      applicantMemberRef: `MEM-${metroCode}-7003-A`,
      channel: 'mobile_outreach',
      assistedByOfficer: 'outreach-officer-03',
      hasMunicipalAccount: false,
      municipalAccountRef: null,
      status: 'submitted',
      submittedAt: '2026-11-13T08:45:00.000Z',
      incompleteReason: null,
      additionalInfoRequestedNote: null,
      alternativeEvidenceUsed: true,
      alternativeEvidenceNote: 'Backyard shared-meter attestation verified by mobile outreach team.',
    },
    {
      applicationRef: `APP-${metroCode}-2026-7004`,
      householdRef: `HH-${metroCode}-7004`,
      policyCode: mainPolicyCode,
      policyVersionNumber: 1,
      applicantMemberRef: `MEM-${metroCode}-7004-A`,
      channel: 'assisted_ward_office',
      assistedByOfficer: 'social-worker-01',
      hasMunicipalAccount: true,
      municipalAccountRef: `ACC-${metroCode}-0004`,
      status: 'document_verification',
      submittedAt: '2026-11-13T14:20:00.000Z',
      incompleteReason: null,
      additionalInfoRequestedNote: null,
      alternativeEvidenceUsed: true,
      alternativeEvidenceNote: 'Social worker vulnerability letter attached for child-headed household.',
    },
    {
      applicationRef: `APP-${metroCode}-2026-7005`,
      householdRef: `HH-${metroCode}-7005`,
      policyCode: mainPolicyCode,
      policyVersionNumber: 1,
      applicantMemberRef: `MEM-${metroCode}-7005-A`,
      channel: 'online',
      assistedByOfficer: null,
      hasMunicipalAccount: true,
      municipalAccountRef: `ACC-${metroCode}-0005`,
      status: 'draft',
      submittedAt: null,
      incompleteReason: null,
      additionalInfoRequestedNote: null,
      alternativeEvidenceUsed: false,
      alternativeEvidenceNote: null,
    },
    {
      applicationRef: `APP-${metroCode}-2026-7006`,
      householdRef: `HH-${metroCode}-7006`,
      policyCode: mainPolicyCode,
      policyVersionNumber: 1,
      applicantMemberRef: `MEM-${metroCode}-7006-A`,
      channel: 'walk_in',
      assistedByOfficer: 'ward-clerk-01',
      hasMunicipalAccount: false,
      municipalAccountRef: null,
      status: 'additional_info_requested',
      submittedAt: '2026-11-11T10:00:00.000Z',
      incompleteReason: 'MISSING_CO_OCCUPANT_INCOME_DECLARATION',
      additionalInfoRequestedNote:
        'Awaiting income declaration or sworn affidavit for second adult household occupant (not auto-rejected).',
      alternativeEvidenceUsed: false,
      alternativeEvidenceNote: null,
    },
  ];

  return {
    metroCode,
    asOfIso,
    isSynthetic: true,
    policies: [
      {
        code: mainPolicyCode,
        name: `${metroCode} Municipal Indigent & Free Basic Services Policy (Demo)`,
        deploymentMode: 'full_management',
        description:
          'Synthetic demonstration indigent policy supporting both municipal account holders and accountless informal/backyard households (AGENTS.md C7, C9).',
        versions: [
          {
            versionNumber: 1,
            title: 'FY2026/27 Indigent Policy v1 (Demo Active)',
            status: 'approved',
            effectiveFrom: '2026-07-01',
            effectiveTo: '2027-07-01',
            incomeThresholdZar: '4500.00',
            propertyValueThresholdZar: '350000.00',
            registrationValidityMonths: 12,
            renewalNoticeDays: 60,
            appealWindowDays: 30,
            allowAccountlessHouseholds: true,
            allowAlternativeEvidence: true,
            requiredDocumentTypes: [
              'identity_document',
              'proof_of_income_or_affidavit',
              'proof_of_residence',
            ],
            alternativeEvidenceTypes: [
              'saps_sworn_affidavit',
              'ward_committee_letter',
              'social_worker_report',
            ],
            councilResolutionRef: null,
            isDemonstrationPolicy: true,
            submittedBy: 'policy-drafter-01',
            submittedAt: '2026-06-15T08:00:00.000Z',
            approvedBy: 'council-approver-01',
            approvedAt: '2026-06-25T14:00:00.000Z',
            policySnapshotSha256: v1SnapshotHash,
            criteria: baseCriteria,
          },
          {
            versionNumber: 2,
            title: 'FY2027/28 Indigent Policy v2 (Draft Proposed Amendment)',
            status: 'draft',
            effectiveFrom: '2027-07-01',
            effectiveTo: '2028-07-01',
            incomeThresholdZar: '4850.00',
            propertyValueThresholdZar: '380000.00',
            registrationValidityMonths: 24,
            renewalNoticeDays: 60,
            appealWindowDays: 30,
            allowAccountlessHouseholds: true,
            allowAlternativeEvidence: true,
            requiredDocumentTypes: [
              'identity_document',
              'proof_of_income_or_affidavit',
              'proof_of_residence',
            ],
            alternativeEvidenceTypes: [
              'saps_sworn_affidavit',
              'ward_committee_letter',
              'social_worker_report',
            ],
            councilResolutionRef: null,
            isDemonstrationPolicy: true,
            submittedBy: null,
            submittedAt: null,
            approvedBy: null,
            approvedAt: null,
            policySnapshotSha256: v2SnapshotHash,
            criteria: baseCriteria,
          },
        ],
      },
      {
        code: overlayPolicyCode,
        name: `${metroCode} External Indigent Register Assurance Overlay (Demo)`,
        deploymentMode: 'assurance_overlay',
        description:
          'Mode 2 read-only assurance overlay policy for municipalities operating an existing external indigent system via M360 Connect.',
        versions: [
          {
            versionNumber: 1,
            title: 'FY2026/27 Assurance Overlay v1 (Demo)',
            status: 'approved',
            effectiveFrom: '2026-07-01',
            effectiveTo: null,
            incomeThresholdZar: '4500.00',
            propertyValueThresholdZar: null,
            registrationValidityMonths: 12,
            renewalNoticeDays: 45,
            appealWindowDays: 30,
            allowAccountlessHouseholds: true,
            allowAlternativeEvidence: true,
            requiredDocumentTypes: ['existing_register_extract'],
            alternativeEvidenceTypes: ['municipal_register_attestation'],
            councilResolutionRef: null,
            isDemonstrationPolicy: true,
            submittedBy: 'policy-drafter-01',
            submittedAt: '2026-06-15T08:00:00.000Z',
            approvedBy: 'council-approver-01',
            approvedAt: '2026-06-25T14:00:00.000Z',
            policySnapshotSha256: overlayV1Hash,
            criteria: baseCriteria.slice(0, 2),
          },
        ],
      },
    ],
    households,
    applications,
  };
}
