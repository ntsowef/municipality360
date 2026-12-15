import type { ApolloServerPlugin } from '@apollo/server';
import { recordGraphqlOperation } from '@m360/telemetry';

/**
 * Apollo Server plugin recording per-operation latency histograms and counters into OpenTelemetry
 * (OBS-1, E1-5). Never records GraphQL variables, headers, or user identifiers.
 */
export function graphqlTelemetryPlugin(): ApolloServerPlugin {
  return {
    requestDidStart() {
      const startedAt = performance.now();
      return Promise.resolve({
        willSendResponse(requestContext) {
          const durationMs = Math.max(0, performance.now() - startedAt);
          const operationName =
            requestContext.operationName ?? requestContext.operation?.name?.value ?? 'anonymous';
          const operationType = requestContext.operation?.operation ?? 'unknown';
          const firstError = requestContext.errors?.[0];
          const ext = firstError?.extensions;
          const errorCode =
            typeof ext?.['m360Code'] === 'string'
              ? ext['m360Code']
              : typeof ext?.['code'] === 'string'
                ? ext['code']
                : firstError
                  ? 'ERROR'
                  : undefined;

          recordGraphqlOperation({
            operationName,
            operationType,
            outcome: firstError ? 'error' : 'ok',
            errorCode,
            durationMs,
          });
          return Promise.resolve();
        },
      });
    },
  };
}
