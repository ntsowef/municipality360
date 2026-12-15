import { connectionComplexity, decodeCursor, encodeCursor, MAX_PAGE_SIZE, toConnection } from './pagination';

describe('pagination', () => {
  it('round-trips opaque cursors and rejects foreign ones', () => {
    expect(decodeCursor(encodeCursor('NMA'))).toBe('NMA');
    expect(decodeCursor(Buffer.from('NMA').toString('base64url'))).toBeNull();
  });

  it('uses the extra row only to signal another page', () => {
    const page = toConnection(['A', 'B', 'C'], 2, (x) => x);
    expect(page.edges.map((e) => e.node)).toEqual(['A', 'B']);
    expect(page.pageInfo).toEqual({ hasNextPage: true, endCursor: encodeCursor('B') });
  });

  it('reports the last page', () => {
    expect(toConnection(['A'], 2, (x) => x).pageInfo.hasNextPage).toBe(false);
    expect(toConnection([], 2, (x: string) => x).pageInfo).toEqual({ hasNextPage: false, endCursor: null });
  });

  it('prices a connection by page size, capped at the maximum', () => {
    expect(connectionComplexity({ args: { first: 10 }, childComplexity: 5 })).toBe(51);
    expect(connectionComplexity({ args: { first: 10_000 }, childComplexity: 1 })).toBe(1 + MAX_PAGE_SIZE);
  });
});
