import { Scalar, type CustomScalar } from '@nestjs/graphql';
import { Kind, type ValueNode } from 'graphql';

const INT_PATTERN = /^-?\d{1,19}$/;

/** 64-bit integer (row counts, high-volume fact ids), serialised as a string because JSON numbers are doubles. */
@Scalar('BigInt', () => BigInt)
export class BigIntScalar implements CustomScalar<string, bigint> {
  description = '64-bit integer encoded as a string, e.g. "9007199254740993".';

  parseValue(value: unknown): bigint {
    return parseBigInt(value);
  }

  serialize(value: unknown): string {
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
    if (typeof value === 'string' && INT_PATTERN.test(value)) return BigInt(value).toString();
    throw new TypeError('BigInt cannot represent a non-integer value');
  }

  parseLiteral(ast: ValueNode): bigint {
    if (ast.kind === Kind.STRING || ast.kind === Kind.INT) return parseBigInt(ast.value);
    throw new TypeError('BigInt literals must be integers or integer strings');
  }
}

function parseBigInt(value: unknown): bigint {
  if (typeof value === 'string' && INT_PATTERN.test(value)) return BigInt(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  throw new TypeError('BigInt must be an integer string');
}
