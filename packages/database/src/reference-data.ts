import { MunicipalCategory } from './generated/prisma/enums.js';

/**
 * The eight metropolitan municipalities as published by the National Treasury Municipal Finance API
 * (`municipalities` cube, cut category "A"), read on 2026-12-12. Public identifiers only.
 * The full catalogue of 257 municipalities is loaded by the Research pipeline in Phase 2.
 */
export const METRO_SOURCE = {
  url: 'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts?cut=municipality.category:"A"',
  retrievedAt: new Date('2026-12-12T00:00:00Z'),
} as const;

export const METROS = [
  {
    demarcationCode: 'BUF',
    name: 'Buffalo City',
    longName: 'Buffalo City, Eastern Cape',
    provinceCode: 'EC',
    provinceName: 'Eastern Cape',
    centroidLat: -33.0153,
    centroidLng: 27.9116,
  },
  {
    demarcationCode: 'CPT',
    name: 'Cape Town',
    longName: 'Cape Town, Western Cape',
    provinceCode: 'WC',
    provinceName: 'Western Cape',
    centroidLat: -33.9249,
    centroidLng: 18.4241,
  },
  {
    demarcationCode: 'EKU',
    name: 'City of Ekurhuleni',
    longName: 'City of Ekurhuleni, Gauteng',
    provinceCode: 'GT',
    provinceName: 'Gauteng',
    centroidLat: -26.2259,
    centroidLng: 28.1708,
  },
  {
    demarcationCode: 'ETH',
    name: 'eThekwini',
    longName: 'eThekwini, Kwazulu-Natal',
    provinceCode: 'KZ',
    provinceName: 'Kwazulu-Natal',
    centroidLat: -29.8587,
    centroidLng: 31.0218,
  },
  {
    demarcationCode: 'JHB',
    name: 'City of Johannesburg',
    longName: 'City of Johannesburg, Gauteng',
    provinceCode: 'GT',
    provinceName: 'Gauteng',
    centroidLat: -26.2041,
    centroidLng: 28.0473,
  },
  {
    demarcationCode: 'MAN',
    name: 'Mangaung',
    longName: 'Mangaung, Free State',
    provinceCode: 'FS',
    provinceName: 'Free State',
    centroidLat: -29.0852,
    centroidLng: 26.1596,
  },
  {
    demarcationCode: 'NMA',
    name: 'Nelson Mandela Bay',
    longName: 'Nelson Mandela Bay, Eastern Cape',
    provinceCode: 'EC',
    provinceName: 'Eastern Cape',
    centroidLat: -33.9608,
    centroidLng: 25.6022,
  },
  {
    demarcationCode: 'TSH',
    name: 'City of Tshwane',
    longName: 'City of Tshwane, Gauteng',
    provinceCode: 'GT',
    provinceName: 'Gauteng',
    centroidLat: -25.7479,
    centroidLng: 28.2293,
  },
].map((m) => ({ ...m, category: MunicipalCategory.A, miifCategory: 'A' }));
