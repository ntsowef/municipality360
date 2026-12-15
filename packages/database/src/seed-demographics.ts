import type { PlatformClient } from './client.js';

export interface SeedDemographicSpec {
  demarcationCode: string;
  sourceYear: number;
  population: number;
  households: number | null;
  sourceName: string;
  sourceUrl: string;
  boundaryChangeFlag: boolean;
  comparabilityNote: string | null;
}

/**
 * Verified Stats SA Census 2022 metropolitan population denominators, cross-checked against
 * National Treasury Municipal Finance API (`municipalities` cube `area` field) on 2026-12-13.
 *
 * Household counts remain `null` until primary Stats SA Census 2022 municipal household tables
 * are retrieved and verified (AGENTS.md C9 — never ship conflicting or unverified denominators).
 */
export const VERIFIED_METRO_DEMOGRAPHICS_2022: readonly SeedDemographicSpec[] = [
  {
    demarcationCode: 'BUF',
    sourceYear: 2022,
    population: 975_255,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"BUF"',
    boundaryChangeFlag: false,
    comparabilityNote:
      'Population verified 2026-12-13; household denominator pending primary Stats SA table verification (C9).',
  },
  {
    demarcationCode: 'CPT',
    sourceYear: 2022,
    population: 4_772_846,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"CPT"',
    boundaryChangeFlag: false,
    comparabilityNote:
      'Population verified 2026-12-13; household denominator pending primary Stats SA table verification (C9).',
  },
  {
    demarcationCode: 'EKU',
    sourceYear: 2022,
    population: 4_066_691,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"EKU"',
    boundaryChangeFlag: false,
    comparabilityNote:
      'Population verified 2026-12-13; household denominator pending primary Stats SA table verification (C9).',
  },
  {
    demarcationCode: 'ETH',
    sourceYear: 2022,
    population: 4_239_901,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"ETH"',
    boundaryChangeFlag: false,
    comparabilityNote:
      'Population verified 2026-12-13; household denominator pending primary Stats SA table verification (C9).',
  },
  {
    demarcationCode: 'JHB',
    sourceYear: 2022,
    population: 4_803_262,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"JHB"',
    boundaryChangeFlag: false,
    comparabilityNote:
      'Population verified 2026-12-13; household denominator pending primary Stats SA table verification (C9).',
  },
  {
    demarcationCode: 'MAN',
    sourceYear: 2022,
    population: 811_431,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"MAN"',
    boundaryChangeFlag: true,
    comparabilityNote:
      'Mangaung absorbed former Naledi LM (FS164) in 2016 MDB demarcation; flag retained for long-horizon boundary awareness. Household denominator pending primary Stats SA table verification (C9).',
  },
  {
    demarcationCode: 'NMA',
    sourceYear: 2022,
    population: 1_190_496,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"NMA"',
    boundaryChangeFlag: false,
    comparabilityNote:
      'Population verified 2026-12-13; household denominator pending primary Stats SA table verification (C9).',
  },
  {
    demarcationCode: 'TSH',
    sourceYear: 2022,
    population: 4_040_315,
    households: null,
    sourceName: 'Stats SA Census 2022 via National Treasury Municipal Finance API (municipalities.area)',
    sourceUrl:
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.demarcation_code:"TSH"',
    boundaryChangeFlag: false,
    comparabilityNote:
      'Population verified 2026-12-13; household denominator pending primary Stats SA table verification (C9).',
  },
];

export async function seedMetroDemographics(db: PlatformClient): Promise<number> {
  for (const row of VERIFIED_METRO_DEMOGRAPHICS_2022) {
    await db.demographicMetric.upsert({
      where: {
        demarcationCode_sourceYear: {
          demarcationCode: row.demarcationCode,
          sourceYear: row.sourceYear,
        },
      },
      create: {
        demarcationCode: row.demarcationCode,
        sourceYear: row.sourceYear,
        population: row.population,
        households: row.households,
        sourceName: row.sourceName,
        sourceUrl: row.sourceUrl,
        isOfficialCensus: true,
        boundaryChangeFlag: row.boundaryChangeFlag,
        comparabilityNote: row.comparabilityNote,
      },
      update: {
        population: row.population,
        sourceName: row.sourceName,
        sourceUrl: row.sourceUrl,
        boundaryChangeFlag: row.boundaryChangeFlag,
        comparabilityNote: row.comparabilityNote,
      },
    });
  }
  return VERIFIED_METRO_DEMOGRAPHICS_2022.length;
}
