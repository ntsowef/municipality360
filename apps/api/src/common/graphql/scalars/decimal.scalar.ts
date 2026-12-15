import { Scalar, type CustomScalar } from '@nestjs/graphql';
import { Decimal } from 'decimal.js';
import { Kind, type ValueNode } from 'graphql';

const DECIMAL_PATTERN = /^-?\d{1,28}(\.\d{1,10})?$/;

/**
 * Exact decimal (money, volumes). Serialised as a string, e.g. "1234567.89", so no client ever sees a binary
 * float. Inputs must be strings: a JSON number may already have lost precision before it reaches the server.
 */
@Scalar('Decimal', () => Decimal)
export class DecimalScalar implements CustomScalar<string, Decimal> {
  description = 'Exact decimal number encoded as a string, e.g. "1234567.89". Money is in rand (ZAR).';

  parseValue(value: unknown): Decimal {
    return parseDecimal(value);
  }

  serialize(value: unknown): string {
    if (value instanceof Decimal) return value.toFixed();
    if (typeof value === 'string' && DECIMAL_PATTERN.test(value)) return new Decimal(value).toFixed();
    // Prisma.Decimal and other decimal.js-compatible values.
    if (
      value !== null &&
      typeof value === 'object' &&
      'toFixed' in value &&
      typeof value.toFixed === 'function'
    ) {
      return new Decimal((value as { toFixed: () => string }).toFixed()).toFixed();
    }
    throw new TypeError('Decimal cannot represent a non-decimal value');
  }

  parseLiteral(ast: ValueNode): Decimal {
    if (ast.kind === Kind.STRING) return parseDecimal(ast.value);
    throw new TypeError('Decimal literals must be strings, e.g. "12.50"');
  }
}

export function parseDecimal(value: unknown): Decimal {
  if (typeof value !== 'string' || !DECIMAL_PATTERN.test(value)) {
    throw new TypeError('Decimal must be a string with up to 28 integer and 10 fractional digits');
  }
  return new Decimal(value);
}
