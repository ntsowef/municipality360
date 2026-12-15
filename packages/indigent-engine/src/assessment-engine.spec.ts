import {
  assessHouseholdEligibility,
  evaluateSocioeconomicProfile,
  generateSyntheticIndigentSprint8Dataset,
  runSimulatedExternalVerification,
  validateEligibilityReviewSod,
} from './index.js';

describe('@m360/indigent-engine — Sprint 8 Assessment, Verification & Field Verification', () => {
  const baseCriteria = [
    {
      criteriaCode: 'INC-COMBINED',
      category: 'income',
      name: 'Combined Gross Monthly Household Income Threshold',
      isMandatory: true,
      allowAlternativeEvidence: true,
    },
    {
      criteriaCode: 'PROP-VAL',
      category: 'property',
      name: 'Municipal Property Valuation Cap',
      isMandatory: false,
      allowAlternativeEvidence: true,
    },
    {
      criteriaCode: 'RES-WARD',
      category: 'residency',
      name: 'Proof of Municipal Residency',
      isMandatory: true,
      allowAlternativeEvidence: true,
    },
    {
      criteriaCode: 'DOC-ID',
      category: 'documentation',
      name: 'Identity or Sworn Affidavit Evidence',
      isMandatory: true,
      allowAlternativeEvidence: true,
    },
    {
      criteriaCode: 'VULN-FLAG',
      category: 'vulnerability',
      name: 'Priority Vulnerability Assessment',
      isMandatory: false,
      allowAlternativeEvidence: true,
    },
    {
      criteriaCode: 'COMP-HH',
      category: 'household_composition',
      name: 'Household Composition',
      isMandatory: true,
      allowAlternativeEvidence: false,
    },
  ];

  it('evaluates socioeconomic profile with exact Decimal.js, NULL != 0, and zero-denominator null dependency ratio', () => {
    const pensionerProfile = evaluateSocioeconomicProfile({
      declaredHouseholdSize: 2,
      dwellingType: 'formal_house',
      accountAssociationMode: 'direct_municipal_account',
      isChildHeaded: false,
      isPensionerHeaded: true,
      isDisabledHeaded: false,
      members: [
        {
          isMinor: false,
          isPensioner: true,
          isDisabled: false,
          receivesSocialGrant: true,
          declaredMonthlyIncomeZar: '1100.55',
        },
        {
          isMinor: false,
          isPensioner: true,
          isDisabled: false,
          receivesSocialGrant: true,
          declaredMonthlyIncomeZar: '1099.45',
        },
      ],
    });
    expect(pensionerProfile.totalDeclaredMonthlyIncomeZar).toBe('2200.00');
    expect(pensionerProfile.workingAgeAdultCount).toBe(0);
    expect(pensionerProfile.dependencyRatio).toBeNull(); // never divides by zero!
    expect(pensionerProfile.vulnerabilityBand).toBe('priority_vulnerable');

    const incompleteProfile = evaluateSocioeconomicProfile({
      declaredHouseholdSize: 3,
      dwellingType: 'informal_settlement',
      accountAssociationMode: 'informal_no_account',
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      members: [
        {
          isMinor: false,
          isPensioner: false,
          isDisabled: false,
          receivesSocialGrant: false,
          declaredMonthlyIncomeZar: '1500.00',
        },
        {
          isMinor: true,
          isPensioner: false,
          isDisabled: false,
          receivesSocialGrant: true,
          declaredMonthlyIncomeZar: '0.00',
        },
      ],
      incomeDeclarations: [
        { sourceType: 'informal_trade', declaredMonthlyAmountZar: '1500.00' },
        { sourceType: 'undeclared', declaredMonthlyAmountZar: null },
      ],
    });
    expect(incompleteProfile.undeclaredMemberCount).toBe(1);
    expect(incompleteProfile.dependencyRatio).toBe('1.0000');
    expect(incompleteProfile.vulnerabilityBand).toBe('incomplete_profile');
    expect(incompleteProfile.dwellingAssessment.isAccountless).toBe(true);
  });

  it('enforces Scenario #16: unavailable external verification NEVER triggers automatic rejection', () => {
    const verRes = runSimulatedExternalVerification({
      providerType: 'identity_simulated',
      subjectRefMasked: 'S**** D****',
      idLastFour: null,
      idType: 'sworn_affidavit_no_id',
      declaredMonthlyIncomeZar: '1200.00',
      propertyMarketValuationZar: null,
      receivesSocialGrant: true,
      simulateUnavailable: true,
    });
    expect(verRes.providerAvailable).toBe(false);
    expect(verRes.outcome).toBe('provider_unavailable');
    expect(verRes.autoRejectionProhibited).toBe(true);

    const assessment = assessHouseholdEligibility({
      applicationRef: 'APP-NMA-2026-7002',
      policyCode: 'POL-NMA-IND-2627',
      policyVersionNumber: 1,
      policySnapshotSha256: 'a'.repeat(64),
      policyIncomeThresholdZar: '4500.00',
      policyPropertyValueThresholdZar: '450000.00',
      allowAccountlessHouseholds: true,
      allowAlternativeEvidence: true,
      hasMunicipalAccount: false,
      alternativeEvidenceUsed: true,
      supportingDocumentCount: 1,
      propertyMarketValuationZar: null,
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      recordedMemberCount: 2,
      memberIncomesZar: ['1200.00', '0.00'],
      incomeDeclarations: [
        {
          sourceType: 'informal_trade',
          declaredMonthlyAmountZar: '1200.00',
          documentVerificationStatus: 'alternative_accepted',
        },
      ],
      criteria: baseCriteria,
      verificationResults: [
        {
          providerType: verRes.providerType,
          outcome: verRes.outcome,
          providerAvailable: verRes.providerAvailable,
        },
      ],
      fieldVerifications: [
        { status: 'completed_confirmed', residencyConfirmed: true, dwellingConfirmed: true },
      ],
    });

    expect(assessment.hasUnavailableExternalVerification).toBe(true);
    expect(assessment.recommendedOutcome).toBe('manual_review_required');
    expect(assessment.requiresAuthorisedReview).toBe(true);
    expect(assessment.indicatorOnly).toBe(true);
    expect(assessment.assessmentSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('distinguishes meets_criteria_for_review, exceeds_threshold_review, and insufficient_information (NULL != 0)', () => {
    // 1. Meets criteria
    const ok = assessHouseholdEligibility({
      applicationRef: 'APP-NMA-2026-7001',
      policyCode: 'POL-NMA-IND-2627',
      policyVersionNumber: 1,
      policySnapshotSha256: 'a'.repeat(64),
      policyIncomeThresholdZar: '4500.00',
      policyPropertyValueThresholdZar: '450000.00',
      allowAccountlessHouseholds: true,
      allowAlternativeEvidence: true,
      hasMunicipalAccount: true,
      alternativeEvidenceUsed: false,
      supportingDocumentCount: 2,
      propertyMarketValuationZar: '320000.00',
      isChildHeaded: false,
      isPensionerHeaded: true,
      isDisabledHeaded: false,
      recordedMemberCount: 2,
      memberIncomesZar: ['2180.00', '1620.00'],
      incomeDeclarations: [
        {
          sourceType: 'old_age_pension',
          declaredMonthlyAmountZar: '2180.00',
          documentVerificationStatus: 'verified',
        },
        {
          sourceType: 'old_age_pension',
          declaredMonthlyAmountZar: '1620.00',
          documentVerificationStatus: 'verified',
        },
      ],
      criteria: baseCriteria,
      verificationResults: [
        { providerType: 'identity_simulated', outcome: 'verified_match', providerAvailable: true },
      ],
      fieldVerifications: [],
    });
    expect(ok.totalAssessedMonthlyIncomeZar).toBe('3800.00');
    expect(ok.recommendedOutcome).toBe('meets_criteria_for_review');
    expect(ok.requiresAuthorisedReview).toBe(true);

    // 2. Exceeds threshold (still indicatorOnly + requiresAuthorisedReview, never auto-declined!)
    const over = assessHouseholdEligibility({
      applicationRef: 'APP-NMA-2026-7005',
      policyCode: 'POL-NMA-IND-2627',
      policyVersionNumber: 1,
      policySnapshotSha256: 'a'.repeat(64),
      policyIncomeThresholdZar: '4500.00',
      policyPropertyValueThresholdZar: '450000.00',
      allowAccountlessHouseholds: true,
      allowAlternativeEvidence: true,
      hasMunicipalAccount: true,
      alternativeEvidenceUsed: false,
      supportingDocumentCount: 1,
      propertyMarketValuationZar: '620000.00',
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      recordedMemberCount: 1,
      memberIncomesZar: ['8500.00'],
      incomeDeclarations: [
        {
          sourceType: 'salary_wage',
          declaredMonthlyAmountZar: '8500.00',
          documentVerificationStatus: 'verified',
        },
      ],
      criteria: baseCriteria,
      verificationResults: [],
      fieldVerifications: [],
    });
    expect(over.recommendedOutcome).toBe('exceeds_threshold_review');
    expect(over.requiresAuthorisedReview).toBe(true);
    expect(over.indicatorOnly).toBe(true);

    // 3. Missing member income (NULL != 0 -> insufficient_information)
    const missing = assessHouseholdEligibility({
      applicationRef: 'APP-NMA-2026-7006',
      policyCode: 'POL-NMA-IND-2627',
      policyVersionNumber: 1,
      policySnapshotSha256: 'a'.repeat(64),
      policyIncomeThresholdZar: '4500.00',
      policyPropertyValueThresholdZar: null,
      allowAccountlessHouseholds: true,
      allowAlternativeEvidence: true,
      hasMunicipalAccount: false,
      alternativeEvidenceUsed: false,
      supportingDocumentCount: 0,
      propertyMarketValuationZar: null,
      isChildHeaded: false,
      isPensionerHeaded: false,
      isDisabledHeaded: false,
      recordedMemberCount: 2,
      memberIncomesZar: ['1500.00', null],
      incomeDeclarations: [],
      criteria: baseCriteria,
      verificationResults: [],
      fieldVerifications: [],
    });
    expect(missing.hasMissingIncomeData).toBe(true);
    expect(missing.recommendedOutcome).toBe('insufficient_information');
  });

  it('enforces Segregation of Duties on eligibility review and exercises all simulated verification paths', () => {
    expect(validateEligibilityReviewSod('analyst-1', 'ANALYST-1').ok).toBe(false);
    expect(validateEligibilityReviewSod('analyst-1', 'verifier-2').ok).toBe(true);

    const disc = runSimulatedExternalVerification({
      providerType: 'income_tax_simulated',
      subjectRefMasked: 'T**** M****',
      idLastFour: '1234',
      idType: 'sa_id',
      declaredMonthlyIncomeZar: '1000.00',
      propertyMarketValuationZar: null,
      receivesSocialGrant: false,
      simulateDiscrepancy: true,
    });
    expect(disc.outcome).toBe('discrepancy_flagged');
    expect(disc.autoRejectionProhibited).toBe(true);

    const affidavit = runSimulatedExternalVerification({
      providerType: 'identity_simulated',
      subjectRefMasked: 'S**** D****',
      idLastFour: null,
      idType: 'sworn_affidavit_no_id',
      declaredMonthlyIncomeZar: '0.00',
      propertyMarketValuationZar: null,
      receivesSocialGrant: false,
    });
    expect(affidavit.outcome).toBe('manual_review_required');

    const noGrant = runSimulatedExternalVerification({
      providerType: 'social_grant_simulated',
      subjectRefMasked: 'N**** K****',
      idLastFour: '5511',
      idType: 'sa_id',
      declaredMonthlyIncomeZar: '0.00',
      propertyMarketValuationZar: null,
      receivesSocialGrant: false,
    });
    expect(noGrant.outcome).toBe('no_record_found');

    const matched = runSimulatedExternalVerification({
      providerType: 'identity_simulated',
      subjectRefMasked: 'M**** Z****',
      idLastFour: '0812',
      idType: 'sa_id',
      declaredMonthlyIncomeZar: '2180.00',
      propertyMarketValuationZar: '300000.00',
      receivesSocialGrant: true,
    });
    expect(matched.outcome).toBe('verified_match');
  });

  it('generates deterministic Sprint 8 datasets across all 8 South African metros', () => {
    for (const metro of ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH']) {
      const ds = generateSyntheticIndigentSprint8Dataset(metro);
      expect(ds.metroCode).toBe(metro);
      expect(ds.incomeDeclarations).toHaveLength(8);
      expect(ds.incomeDeclarations.some((d) => d.declaredMonthlyAmountZar === null)).toBe(true);
      expect(ds.verificationRequests.some((v) => v.simulateUnavailable === true)).toBe(true);
      expect(ds.fieldVerifications).toHaveLength(3);
    }
  });
});
