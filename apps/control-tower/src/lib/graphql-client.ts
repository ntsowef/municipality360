import { printDocument, type TypedDocumentNode } from '@m360/graphql';

export interface GraphqlErrorItem {
  message: string;
  extensions?: { code?: string };
}

export class GraphqlClientError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'GraphqlClientError';
  }
}

export interface GraphqlRequestOptions<TResult, TVariables> {
  apiUrl: string;
  document: TypedDocumentNode<TResult, TVariables>;
  variables?: TVariables;
  accessToken?: string;
  tenantSlug?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Typed GraphQL client powered by `@m360/graphql` generated `TypedDocumentNode`s.
 * Sends bearer auth and `x-m360-tenant` headers (never passes tenant in query variables).
 */
export async function graphqlRequest<TResult, TVariables = Record<string, never>>(
  options: GraphqlRequestOptions<TResult, TVariables>,
): Promise<TResult> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (options.accessToken) {
    headers['authorization'] = `Bearer ${options.accessToken}`;
  }
  if (options.tenantSlug) {
    headers['x-m360-tenant'] = options.tenantSlug;
  }
  if (options.idempotencyKey) {
    headers['idempotency-key'] = options.idempotencyKey;
  }

  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(options.apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query: printDocument(options.document),
      ...(options.variables ? { variables: options.variables } : {}),
    }),
  });

  const payload = (await response.json()) as {
    data?: TResult;
    errors?: GraphqlErrorItem[];
  };

  if (payload.errors && payload.errors.length > 0) {
    const first = payload.errors[0];
    throw new GraphqlClientError(
      first?.message ?? 'GraphQL request failed.',
      first?.extensions?.code ?? 'INTERNAL_SERVER_ERROR',
    );
  }
  if (!response.ok || payload.data === undefined) {
    throw new GraphqlClientError(
      `GraphQL request failed (HTTP ${response.status}).`,
      'INTERNAL_SERVER_ERROR',
    );
  }
  return payload.data;
}
