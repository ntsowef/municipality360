import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
  overwrite: true,
  schema: '../../apps/api/schema.gql',
  documents: 'operations/**/*.graphql',
  generates: {
    'src/generated/graphql.ts': {
      plugins: ['typescript-operations', 'typed-document-node'],
      config: {
        strictScalars: true,
        scalars: {
          BigInt: 'string',
          DateTime: 'string',
          Decimal: 'string',
          GeoJSON: 'Record<string, unknown>',
          JSON: 'unknown',
        },
        enumsAsTypes: true,
        skipTypename: true,
      },
    },
  },
};

export default config;
