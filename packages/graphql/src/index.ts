import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { print } from 'graphql';

export * from './generated/graphql.js';
export type { TypedDocumentNode };

/** Prints a typed GraphQL DocumentNode to a query string for HTTP POST transport. */
export function printDocument<TResult, TVariables>(doc: TypedDocumentNode<TResult, TVariables>): string {
  return print(doc);
}
