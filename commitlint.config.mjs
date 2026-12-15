// Conventional Commits (https://www.conventionalcommits.org). Checked in CI on pull requests.
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      1,
      'always',
      [
        'api',
        'worker',
        'database',
        'graphql',
        'auth',
        'tenancy',
        'config',
        'research',
        'connect',
        'infra',
        'ci',
        'docs',
        'deps',
        'repo',
      ],
    ],
  },
};
