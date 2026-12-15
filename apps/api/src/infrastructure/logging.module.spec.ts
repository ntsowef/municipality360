import { resolveCorrelationId } from './logging.module';

describe('resolveCorrelationId', () => {
  it('reuses a well-formed incoming id', () => {
    expect(resolveCorrelationId('req-2026-12-12-abc')).toBe('req-2026-12-12-abc');
  });

  it('replaces missing, short or unsafe ids', () => {
    for (const bad of [
      undefined,
      'short',
      'bad id with spaces',
      '<script>alert(1)</script>',
      'x'.repeat(101),
    ]) {
      expect(resolveCorrelationId(bad)).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});
