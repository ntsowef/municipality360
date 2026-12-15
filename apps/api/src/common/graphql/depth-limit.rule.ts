import {
  GraphQLError,
  Kind,
  type ASTVisitor,
  type FragmentDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
} from 'graphql';

import { M360ErrorCode } from './error-codes.js';

/**
 * Rejects operations nested deeper than `maxDepth` (fields, counting through fragments).
 * Introspection meta-fields count like any other field, so deep introspection attacks are bounded too.
 */
export function depthLimitRule(maxDepth: number) {
  return (context: ValidationContext): ASTVisitor => {
    const fragments = new Map<string, FragmentDefinitionNode>();
    for (const def of context.getDocument().definitions) {
      if (def.kind === Kind.FRAGMENT_DEFINITION) fragments.set(def.name.value, def);
    }

    const depthOf = (set: SelectionSetNode | undefined, depth: number, seen: Set<string>): number => {
      if (!set) return depth;
      let max = depth;
      for (const sel of set.selections) {
        if (sel.kind === Kind.FIELD) {
          max = Math.max(max, depthOf(sel.selectionSet, depth + 1, seen));
        } else if (sel.kind === Kind.INLINE_FRAGMENT) {
          max = Math.max(max, depthOf(sel.selectionSet, depth, seen));
        } else {
          const name = sel.name.value;
          const fragment = fragments.get(name);
          if (fragment && !seen.has(name)) {
            max = Math.max(max, depthOf(fragment.selectionSet, depth, new Set([...seen, name])));
          }
        }
        if (max > maxDepth) return max; // stop early
      }
      return max;
    };

    return {
      OperationDefinition(node) {
        const depth = depthOf(node.selectionSet, 0, new Set());
        if (depth > maxDepth) {
          context.reportError(
            new GraphQLError(`Query depth ${depth} exceeds the maximum of ${maxDepth}.`, {
              nodes: [node],
              // Apollo rewrites `code` on validation errors to GRAPHQL_VALIDATION_FAILED; `m360Code` survives.
              extensions: { code: M360ErrorCode.QueryTooDeep, m360Code: M360ErrorCode.QueryTooDeep },
            }),
          );
        }
      },
    };
  };
}
