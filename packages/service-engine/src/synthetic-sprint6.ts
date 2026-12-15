import { createHash } from 'node:crypto';

import type {
  CitizenFeedbackChannelCode,
  CompletionEvidenceTypeCode,
  EvidenceReviewStatusCode,
  ResolutionVerificationStatusCode,
} from './control-tower.js';
import type { ServiceMetroCode } from './synthetic-service.js';

export interface SyntheticServiceResolutionFixture {
  resolutionRef: string;
  serviceRequestExternalRef: string;
  workOrderExternalRef: string | null;
  reportedResolutionAt: string;
  reportedBy: string;
  reportedSummary: string;
  contractorRef: string | null;
  contractorName: string | null;
  verificationStatus: ResolutionVerificationStatusCode;
  verifiedBy: string | null;
  verifiedAt: string | null;
  verificationNote: string | null;
  evidence: Array<{
    evidenceType: CompletionEvidenceTypeCode;
    title: string;
    description: string;
    externalReference: string;
    evidenceSha256: string;
    capturedAt: string;
    capturedBy: string;
    reviewStatus: EvidenceReviewStatusCode;
    reviewedBy: string | null;
    reviewedAt: string | null;
    reviewNote: string | null;
  }>;
  isSynthetic: true;
}

export interface SyntheticCitizenFeedbackFixture {
  feedbackRef: string;
  serviceRequestExternalRef: string;
  resolutionRef: string | null;
  channel: CitizenFeedbackChannelCode;
  rating: number;
  resolutionConfirmedByCitizen: boolean | null;
  commentRedacted: string;
  ward: string;
  submittedAt: string;
  isSynthetic: true;
}

export interface SyntheticServiceSprint6Dataset {
  metroCode: ServiceMetroCode;
  periodCode: string;
  asOfIso: string;
  isSynthetic: true;
  resolutions: SyntheticServiceResolutionFixture[];
  feedback: SyntheticCitizenFeedbackFixture[];
}

function shiftIso(baseIso: string, deltaHours: number): string {
  return new Date(Date.parse(baseIso) + deltaHours * 3_600_000).toISOString();
}

function sha256Of(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

/**
 * Generates deterministic, zero-PII Sprint 6 synthetic fixtures paired with Sprint 4 SRs (`4001..4012`)
 * and Sprint 5 WOs (`5001..5014`) across all eight South African metropolitan municipalities (AGENTS.md C7, C8):
 * - 5 ServiceResolutions exercising verified (with SoD + accepted evidence), pending with missing evidence,
 *   pending ready for independent verification, rejected insufficient evidence, and reopened after verification.
 * - 6 CompletionEvidence records with deterministic SHA-256 digests.
 * - 6 Zero-PII CitizenFeedback records across USSD, web portal, call centre, mobile app, SMS survey & walk-in.
 */
export function generateSyntheticServiceSprint6Dataset(
  metroCode: ServiceMetroCode,
  asOfIso = '2026-11-15T10:00:00.000Z',
): SyntheticServiceSprint6Dataset {
  const srRef = (n: number): string => `SR-${metroCode}-2026-${n}`;
  const woRef = (n: number): string => `WO-${metroCode}-2026-${n}`;
  const resRef = (n: number): string => `RES-${metroCode}-2026-${n}`;
  const fbRef = (n: number): string => `FB-${metroCode}-2026-${n}`;

  const resolutions: SyntheticServiceResolutionFixture[] = [
    // 1. Independently verified resolution (SoD compliant: crew-waste-01 != verifier-qa-01) with 2 accepted evidence items
    {
      resolutionRef: resRef(6001),
      serviceRequestExternalRef: srRef(4002),
      workOrderExternalRef: woRef(5002),
      reportedResolutionAt: shiftIso(asOfIso, -12),
      reportedBy: 'crew-waste-01',
      reportedSummary: 'Missed kerbside refuse round cleared by relief sweep truck and confirmed clean.',
      contractorRef: 'CTR-WASTE-01',
      contractorName: 'CleanSweep Municipal Contractors (Synthetic)',
      verificationStatus: 'verified',
      verifiedBy: 'verifier-qa-01',
      verifiedAt: shiftIso(asOfIso, -9),
      verificationNote: 'After-photo and depot supervisor sign-off verified independently.',
      evidence: [
        {
          evidenceType: 'photo_after',
          title: 'Cleared Kerbside Street Verification Photo',
          description: 'Post-collection street image confirming zero residual bags.',
          externalReference: `EVD-${metroCode}-6001-A`,
          evidenceSha256: sha256Of(`${metroCode}:EVD-6001-A`),
          capturedAt: shiftIso(asOfIso, -12),
          capturedBy: 'crew-waste-01',
          reviewStatus: 'accepted',
          reviewedBy: 'verifier-qa-01',
          reviewedAt: shiftIso(asOfIso, -9),
          reviewNote: 'Timestamp and location consistent with service request.',
        },
        {
          evidenceType: 'supervisor_signoff',
          title: 'Depot Supervisor Route Sign-Off Sheet',
          description: 'Signed relief-sweep manifest confirming street completion.',
          externalReference: `EVD-${metroCode}-6001-B`,
          evidenceSha256: sha256Of(`${metroCode}:EVD-6001-B`),
          capturedAt: shiftIso(asOfIso, -11),
          capturedBy: 'depot-sup-01',
          reviewStatus: 'accepted',
          reviewedBy: 'verifier-qa-01',
          reviewedAt: shiftIso(asOfIso, -9),
          reviewNote: 'Supervisor reference matches route log.',
        },
      ],
      isSynthetic: true,
    },
    // 2. Pending verification with ZERO completion evidence (exercises missing-evidence verification block!)
    {
      resolutionRef: resRef(6002),
      serviceRequestExternalRef: srRef(4011),
      workOrderExternalRef: woRef(5011),
      reportedResolutionAt: shiftIso(asOfIso, -228),
      reportedBy: 'contractor-sewer-02',
      reportedSummary:
        'Sewer outfall blockage reported cleared by jetting contractor without attached evidence.',
      contractorRef: 'CTR-SEWER-02',
      contractorName: 'MetroPipe Civil Services (Synthetic)',
      verificationStatus: 'pending_verification',
      verifiedBy: null,
      verifiedAt: null,
      verificationNote: null,
      evidence: [],
      isSynthetic: true,
    },
    // 3. Reopened after verification (contractor quality & repeat failure signal!)
    {
      resolutionRef: resRef(6003),
      serviceRequestExternalRef: srRef(4010),
      workOrderExternalRef: woRef(5010),
      reportedResolutionAt: shiftIso(asOfIso, -10),
      reportedBy: 'contractor-sewer-02',
      reportedSummary: 'Manhole surcharge reported cleared; overflow recurred within 6 hours.',
      contractorRef: 'CTR-SEWER-02',
      contractorName: 'MetroPipe Civil Services (Synthetic)',
      verificationStatus: 'reopened_after_verification',
      verifiedBy: 'verifier-qa-02',
      verifiedAt: shiftIso(asOfIso, -8),
      verificationNote: 'Reopened following ward inspection confirming active manhole surcharge.',
      evidence: [
        {
          evidenceType: 'photo_before',
          title: 'Initial Manhole Surcharge Inspection Photo',
          description: 'Site photograph captured prior to jetting attempt.',
          externalReference: `EVD-${metroCode}-6003-A`,
          evidenceSha256: sha256Of(`${metroCode}:EVD-6003-A`),
          capturedAt: shiftIso(asOfIso, -14),
          capturedBy: 'contractor-sewer-02',
          reviewStatus: 'accepted',
          reviewedBy: 'verifier-qa-02',
          reviewedAt: shiftIso(asOfIso, -8),
          reviewNote: 'Before-photo logged; follow-up jetting required.',
        },
      ],
      isSynthetic: true,
    },
    // 4. Pending verification WITH accepted evidence (ready for live independent SoD verification!)
    {
      resolutionRef: resRef(6004),
      serviceRequestExternalRef: srRef(4003),
      workOrderExternalRef: woRef(5003),
      reportedResolutionAt: shiftIso(asOfIso, -4),
      reportedBy: 'crew-storm-03',
      reportedSummary: 'Stormwater catchpit cleared of silt and debris; flow restored.',
      contractorRef: 'CTR-STORM-03',
      contractorName: 'DrainFlow Maintenance Partners (Synthetic)',
      verificationStatus: 'pending_verification',
      verifiedBy: null,
      verifiedAt: null,
      verificationNote: null,
      evidence: [
        {
          evidenceType: 'geo_checkin',
          title: 'Catchpit Clearance Geo-Stamped Check-In & Flow Check',
          description: 'Field crew geo-tagged check-in with clear catchpit grate confirmation.',
          externalReference: `EVD-${metroCode}-6004-A`,
          evidenceSha256: sha256Of(`${metroCode}:EVD-6004-A`),
          capturedAt: shiftIso(asOfIso, -4),
          capturedBy: 'crew-storm-03',
          reviewStatus: 'accepted',
          reviewedBy: 'verifier-qa-01',
          reviewedAt: shiftIso(asOfIso, -3),
          reviewNote: 'Accepted geo-stamped clearance evidence ready for final sign-off.',
        },
        {
          evidenceType: 'contractor_job_card',
          title: 'Jet-Vac Clearance Job Card #JC-6004',
          description: 'Signed contractor work card recording 1.5 tonnes silt removed.',
          externalReference: `EVD-${metroCode}-6004-B`,
          evidenceSha256: sha256Of(`${metroCode}:EVD-6004-B`),
          capturedAt: shiftIso(asOfIso, -4),
          capturedBy: 'crew-storm-03',
          reviewStatus: 'pending',
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
        },
      ],
      isSynthetic: true,
    },
    // 5. Rejected due to insufficient / blurry evidence
    {
      resolutionRef: resRef(6005),
      serviceRequestExternalRef: srRef(4004),
      workOrderExternalRef: woRef(5004),
      reportedResolutionAt: shiftIso(asOfIso, -5),
      reportedBy: 'contractor-grid-04',
      reportedSummary: 'Streetlight luminaire reported replaced; attached night photo unreadable.',
      contractorRef: 'CTR-GRID-04',
      contractorName: 'GridWorks Electrical Services (Synthetic)',
      verificationStatus: 'rejected_insufficient_evidence',
      verifiedBy: 'verifier-qa-01',
      verifiedAt: shiftIso(asOfIso, -2),
      verificationNote: 'Rejected: pole number and illumination state not visible in submitted photo.',
      evidence: [
        {
          evidenceType: 'photo_after',
          title: 'Unreadable Night-Time Luminaire Photo',
          description: 'Out-of-focus photograph lacking pole identifier.',
          externalReference: `EVD-${metroCode}-6005-A`,
          evidenceSha256: sha256Of(`${metroCode}:EVD-6005-A`),
          capturedAt: shiftIso(asOfIso, -5),
          capturedBy: 'contractor-grid-04',
          reviewStatus: 'rejected',
          reviewedBy: 'verifier-qa-01',
          reviewedAt: shiftIso(asOfIso, -2),
          reviewNote: 'Pole tag unreadable; re-submission required.',
        },
      ],
      isSynthetic: true,
    },
  ];

  // Zero-PII post-service citizen feedback across all 6 channels
  const feedback: SyntheticCitizenFeedbackFixture[] = [
    {
      feedbackRef: fbRef(7001),
      serviceRequestExternalRef: srRef(4002),
      resolutionRef: resRef(6001),
      channel: 'ussd',
      rating: 5,
      resolutionConfirmedByCitizen: true,
      commentRedacted: 'Refuse bags collected cleanly the next morning.',
      ward: 'Ward 1',
      submittedAt: shiftIso(asOfIso, -8),
      isSynthetic: true,
    },
    {
      feedbackRef: fbRef(7002),
      serviceRequestExternalRef: srRef(4010),
      resolutionRef: resRef(6003),
      channel: 'call_centre',
      rating: 1,
      resolutionConfirmedByCitizen: false,
      commentRedacted: 'Manhole began overflowing again shortly after ticket closure.',
      ward: 'Ward 2',
      submittedAt: shiftIso(asOfIso, -4),
      isSynthetic: true,
    },
    {
      feedbackRef: fbRef(7003),
      serviceRequestExternalRef: srRef(4011),
      resolutionRef: resRef(6002),
      channel: 'web_portal',
      rating: 2,
      resolutionConfirmedByCitizen: false,
      commentRedacted: 'Blockage recurred at the same outfall pipe ten days later.',
      ward: 'Ward 1',
      submittedAt: shiftIso(asOfIso, -5),
      isSynthetic: true,
    },
    {
      feedbackRef: fbRef(7004),
      serviceRequestExternalRef: srRef(4003),
      resolutionRef: resRef(6004),
      channel: 'mobile_app',
      rating: 4,
      resolutionConfirmedByCitizen: true,
      commentRedacted: 'Stormwater drain cleared promptly before rainfall.',
      ward: 'Ward 2',
      submittedAt: shiftIso(asOfIso, -2),
      isSynthetic: true,
    },
    {
      feedbackRef: fbRef(7005),
      serviceRequestExternalRef: srRef(4004),
      resolutionRef: resRef(6005),
      channel: 'sms_survey',
      rating: 2,
      resolutionConfirmedByCitizen: false,
      commentRedacted: 'Streetlight remained unlit after reported repair.',
      ward: 'Ward 2',
      submittedAt: shiftIso(asOfIso, -1),
      isSynthetic: true,
    },
    {
      feedbackRef: fbRef(7006),
      serviceRequestExternalRef: srRef(4001),
      resolutionRef: null,
      channel: 'walk_in',
      rating: 3,
      resolutionConfirmedByCitizen: null,
      commentRedacted: 'Crew arrived on site to inspect valve leak; awaiting parts.',
      ward: 'Ward 1',
      submittedAt: shiftIso(asOfIso, -1),
      isSynthetic: true,
    },
  ];

  return {
    metroCode,
    periodCode: asOfIso.slice(0, 7),
    asOfIso,
    isSynthetic: true,
    resolutions,
    feedback,
  };
}
