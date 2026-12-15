import type { ApolloDriverConfig } from '@nestjs/apollo';
import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled';
import type { GraphQLSchema } from 'graphql';

import type { ApiConfig } from '../../config/api-config.js';
import { complexityLimitPlugin } from './complexity.plugin.js';
import { depthLimitRule } from './depth-limit.rule.js';
import { formatGraphqlError } from './error-codes.js';
import { graphqlTelemetryPlugin } from './telemetry.plugin.js';

/** Apollo configuration (docs/GRAPHQL_API.md). Code-first: the schema is generated from TypeScript classes. */
export function buildGraphqlOptions(config: ApiConfig): Omit<ApolloDriverConfig, 'driver'> {
  let schema: GraphQLSchema | undefined;
  return {
    path: '/graphql',
    autoSchemaFile: true, // in memory; `pnpm --filter @m360/api schema:print` writes apps/api/schema.gql
    sortSchema: true,
    playground: false,
    introspection: config.graphql.introspection,
    csrfPrevention: true,
    includeStacktraceInErrorResponses: false,
    // Production: no "Did you mean ...?" field suggestions that leak schema details when introspection is off.
    hideSchemaDetailsFromClientErrors: config.nodeEnv === 'production',
    buildSchemaOptions: { dateScalarMode: 'isoDate', numberScalarMode: 'integer' },
    transformSchema: (s: GraphQLSchema) => {
      schema = s;
      return s;
    },
    validationRules: [depthLimitRule(config.graphql.maxDepth)],
    // Cast: @nestjs/apollo types reference Apollo's ESM declarations, this CJS build sees the CJS ones. Same runtime
    // objects, nominally different types (dual-package typing). Remove when Nest and Apollo ship aligned types.
    plugins: [
      ApolloServerPluginLandingPageDisabled(),
      graphqlTelemetryPlugin(),
      complexityLimitPlugin(config.graphql.maxComplexity, () => {
        if (!schema) throw new Error('GraphQL schema not initialised');
        return schema;
      }),
    ] as ApolloDriverConfig['plugins'],
    context: ({ req, res }: { req: unknown; res: unknown }) => ({ req, res }),
    formatError: (formatted) => formatGraphqlError(formatted, config.nodeEnv !== 'production'),
  };
}
