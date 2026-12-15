import { loadApiConfig } from './api-config';

const valid = {
  PLATFORM_DATABASE_URL: 'postgresql://m360_app:pw@localhost:5432/m360_platform',
  VALKEY_HOST: 'localhost',
  VALKEY_PASSWORD: 'secret-value',
};

describe('loadApiConfig', () => {
  it('applies safe defaults', () => {
    const config = loadApiConfig(valid);
    expect(config.graphql).toEqual({ maxDepth: 8, maxComplexity: 2_000, introspection: true });
    expect(config.corsOrigins).toEqual([]);
  });

  it('disables introspection in production', () => {
    expect(loadApiConfig({ ...valid, NODE_ENV: 'production' }).graphql.introspection).toBe(false);
  });

  it('names invalid variables without echoing their values', () => {
    const attempt = () =>
      loadApiConfig({ ...valid, PLATFORM_DATABASE_URL: 'mysql://user:hunter2@db/x', VALKEY_PASSWORD: '' });
    expect(attempt).toThrow(/PLATFORM_DATABASE_URL, VALKEY_PASSWORD/);
    expect(attempt).not.toThrow(/hunter2/);
  });
});
