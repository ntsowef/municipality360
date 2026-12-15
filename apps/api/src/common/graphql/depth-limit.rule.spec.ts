import { buildSchema, parse, validate } from 'graphql';

import { depthLimitRule } from './depth-limit.rule';

const schema = buildSchema(`
  type Node { id: ID!, child: Node }
  type Query { node: Node }
`);

const depthErrors = (query: string, max: number) =>
  validate(schema, parse(query), [depthLimitRule(max)]).map((e) => e.extensions.code);

describe('depthLimitRule', () => {
  it('allows queries at the limit', () => {
    expect(depthErrors('{ node { child { id } } }', 3)).toEqual([]);
  });

  it('rejects queries beyond the limit with QUERY_TOO_DEEP', () => {
    expect(depthErrors('{ node { child { child { id } } } }', 3)).toEqual(['QUERY_TOO_DEEP']);
  });

  it('counts depth through named and inline fragments', () => {
    const query = `
      { node { ...A } }
      fragment A on Node { child { ... on Node { child { id } } } }`;
    expect(depthErrors(query, 3)).toEqual(['QUERY_TOO_DEEP']);
  });

  it('terminates on fragment cycles', () => {
    const query = `{ node { ...A } } fragment A on Node { child { ...A } }`;
    expect(() => validate(schema, parse(query), [depthLimitRule(5)])).not.toThrow();
  });
});
