import type { ApolloServerPlugin, GraphQLRequestListener } from '@apollo/server';
import type { GraphQLSchema } from 'graphql';
import { fieldExtensionsEstimator, getComplexity, simpleEstimator } from 'graphql-query-complexity';

import { m360Error, M360ErrorCode } from './error-codes.js';

/**
 * Rejects operations whose estimated cost exceeds the limit, before any resolver runs.
 * List fields declare their cost as `childComplexity × first` (see pagination.ts), so a client cannot ask for
 * 100 × 100 × 100 nodes in one request.
 */
export function complexityLimitPlugin(
  maxComplexity: number,
  getSchema: () => GraphQLSchema,
): ApolloServerPlugin {
  return {
    requestDidStart(): Promise<GraphQLRequestListener<object>> {
      return Promise.resolve({
        didResolveOperation({ request, document }): Promise<void> {
          const complexity = getComplexity({
            schema: getSchema(),
            operationName: request.operationName ?? undefined,
            query: document,
            variables: request.variables ?? {},
            estimators: [fieldExtensionsEstimator(), simpleEstimator({ defaultComplexity: 1 })],
          });
          if (complexity > maxComplexity) {
            throw m360Error(
              M360ErrorCode.QueryTooComplex,
              `Query complexity ${complexity} exceeds the maximum of ${maxComplexity}.`,
            );
          }
          return Promise.resolve();
        },
      });
    },
  };
}
