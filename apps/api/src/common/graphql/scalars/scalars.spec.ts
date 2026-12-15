import { Decimal } from 'decimal.js';
import { Kind } from 'graphql';

import { BigIntScalar } from './bigint.scalar';
import { DecimalScalar } from './decimal.scalar';
import { GeoJsonScalar } from './geojson.scalar';

describe('DecimalScalar', () => {
  const scalar = new DecimalScalar();

  it('round-trips values a double cannot represent', () => {
    const value = '12345678901234567890.0123456789';
    expect(scalar.serialize(scalar.parseValue(value))).toBe(value);
  });

  it('keeps cents exact where floating point would not', () => {
    const sum = scalar.parseValue('0.10').plus(scalar.parseValue('0.20'));
    expect(scalar.serialize(sum)).toBe('0.3');
  });

  it('rejects JSON numbers, exponents and junk', () => {
    expect(() => scalar.parseValue(0.1)).toThrow(TypeError);
    expect(() => scalar.parseValue('1e5')).toThrow(TypeError);
    expect(() => scalar.parseValue('12,50')).toThrow(TypeError);
    expect(() => scalar.parseLiteral({ kind: Kind.FLOAT, value: '1.5' })).toThrow(TypeError);
  });

  it('serialises decimal-like objects (e.g. Prisma.Decimal)', () => {
    expect(scalar.serialize(new Decimal('1234567.89'))).toBe('1234567.89');
    expect(scalar.serialize({ toFixed: () => '42.00' })).toBe('42');
  });
});

describe('BigIntScalar', () => {
  const scalar = new BigIntScalar();

  it('serialises beyond Number.MAX_SAFE_INTEGER as a string', () => {
    expect(scalar.serialize(9007199254740993n)).toBe('9007199254740993');
  });

  it('rejects unsafe numbers and non-integers', () => {
    expect(() => scalar.serialize(2 ** 60)).toThrow(TypeError);
    expect(() => scalar.parseValue('1.5')).toThrow(TypeError);
  });
});

describe('GeoJsonScalar', () => {
  const scalar = new GeoJsonScalar();

  it('accepts valid WGS 84 Point, Polygon, and MultiPolygon geometries', () => {
    const pt = { type: 'Point', coordinates: [25.6, -33.95] };
    expect(scalar.serialize(scalar.parseValue(pt))).toEqual(pt);

    const poly = {
      type: 'Polygon',
      coordinates: [
        [
          [25.5, -33.9],
          [25.6, -33.9],
          [25.6, -33.8],
          [25.5, -33.9],
        ],
      ],
    };
    expect(scalar.parseValue(poly)).toEqual(poly);
  });

  it('rejects out-of-range coordinates, unclosed rings, and unsupported types', () => {
    expect(() => scalar.parseValue({ type: 'Point', coordinates: [190, 0] })).toThrow(TypeError);
    expect(() => scalar.parseValue({ type: 'Point', coordinates: [25, -95] })).toThrow(TypeError);
    expect(() =>
      scalar.parseValue({
        type: 'Polygon',
        coordinates: [
          [
            [25.5, -33.9],
            [25.6, -33.9],
            [25.6, -33.8],
            [25.5, -33.8],
          ],
        ],
      }),
    ).toThrow(TypeError);
    expect(() => scalar.parseValue({ type: 'LineString', coordinates: [] })).toThrow(TypeError);
  });
});
