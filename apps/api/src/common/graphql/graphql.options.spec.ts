import { loadApiConfig } from '../../config/api-config';
import { buildGraphqlOptions } from './graphql.options';

const env = {
  PLATFORM_DATABASE_URL: 'postgresql://m360_app:pw@localhost:5432/m360_platform',
  VALKEY_HOST: 'localhost',
  VALKEY_PASSWORD: 'x',
};

describe('buildGraphqlOptions', () => {
  it('locks the schema down in production', () => {
    const options = buildGraphqlOptions(loadApiConfig({ ...env, NODE_ENV: 'production' }));
    expect(options).toMatchObject({
      introspection: false,
      hideSchemaDetailsFromClientErrors: true,
      includeStacktraceInErrorResponses: false,
      csrfPrevention: true,
      playground: false,
    });
  });

  it('keeps introspection and suggestions for local development', () => {
    const options = buildGraphqlOptions(loadApiConfig({ ...env, NODE_ENV: 'development' }));
    expect(options).toMatchObject({ introspection: true, hideSchemaDetailsFromClientErrors: false });
  });

  it('always installs the depth rule and the complexity plugin', () => {
    const options = buildGraphqlOptions(loadApiConfig(env));
    expect(options.validationRules).toHaveLength(1);
    expect(options.plugins).toHaveLength(3);
  });
});
