// Flat config shared by every workspace package. Type-aware rules use each package's tsconfig.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/src/generated/**',
      '**/node_modules/**',
      '**/.next/**',
      'apps/control-tower/next-env.d.ts',
      'tools/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // NestJS uses classes with decorators and empty constructors for DI.
      '@typescript-eslint/no-extraneous-class': 'off',
      // Nest declares option types (e.g. NestApplicationContextOptions) as classes, so every options literal trips it.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Raw SQL must go through Prisma's tagged template ($queryRaw) so values are parameterised (AGENTS.md).
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.property.name=/^\\$(queryRawUnsafe|executeRawUnsafe)$/]',
          message:
            'Unsafe raw SQL is forbidden. Use $queryRaw / $executeRaw tagged templates (parameterised).',
        },
      ],
    },
  },
  // Tenant isolation guard (AGENTS.md C2, E2-3): application code must never import raw TenantClient directly.
  {
    files: ['apps/**/*.ts', 'apps/**/*.tsx'],
    ignores: [
      'apps/api/src/modules/tenancy/**',
      'apps/worker/src/services/worker-database.service.ts',
      '**/*.spec.ts',
      '**/*.test.ts',
      '**/test/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@m360/database',
              importNames: ['createTenantClient', 'TenantClient', 'TenantClientRegistry'],
              message:
                'Do not use TenantClient directly (AGENTS.md C2). Use TenantContextService / withTenant with TenantTx.',
            },
          ],
          patterns: [
            {
              group: ['**/generated/tenant-prisma*'],
              message: 'Do not import generated tenant Prisma client directly.',
            },
          ],
        },
      ],
    },
  },
  // Presentation layer boundary (E1-11, ARCHITECTURE §5.1): resolvers/controllers must call application services,
  // never database repositories or Prisma clients directly (health probe is the single infrastructure exception).
  {
    files: ['apps/api/src/**/*.resolver.ts', 'apps/api/src/**/*.controller.ts'],
    ignores: ['apps/api/src/modules/health/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@m360/database',
              importNames: [
                'createPlatformClient',
                'createTenantClient',
                'PlatformClient',
                'TenantClient',
                'TenantClientRegistry',
                'AuditRepository',
                'BusinessRulesRepository',
                'CanonicalDataRepository',
                'ConfigRepository',
                'ConnectorRepository',
                'DataMappingRepository',
                'DataQualityRepository',
                'DocumentRepository',
                'ExceptionRepository',
                'ExportJobRepository',
                'GeoAreaRepository',
                'GovernanceCalculationRepository',
                'GovernanceEvidenceRepository',
                'GovernanceSdbipRepository',
                'GovernanceStrategyRepository',
                'IdempotencyRepository',
                'InboxRepository',
                'IndigentAssessmentRepository',
                'IndigentBenefitsRepository',
                'IndigentFoundationRepository',
                'IndigentLifecycleRepository',
                'IntegrationHealthRepository',
                'JobExecutionRepository',
                'MfaCopyLoader',
                'MfaPipelineRepository',
                'MunicipalitySpatialRepository',
                'NotificationRepository',
                'OrgUnitMembershipRepository',
                'OrgUnitRepository',
                'OutboxRepository',
                'ReconciliationRepository',
                'ResearchQueryRepository',
                'RevenueAssuranceRepository',
                'RevenueMasterRepository',
                'RevenueTransactionRepository',
                'RoleAssignmentRepository',
                'RoleRepository',
                'SchemaRegistryRepository',
                'SecurityEventRepository',
                'ServiceAssuranceRepository',
                'ServiceControlTowerRepository',
                'ServiceDeliveryRepository',
                'SlaEscalationRepository',
                'SourceSystemRepository',
                'SyncExecutionRepository',
                'TenantAdminRepository',
                'UserProfileRepository',
                'WorkflowRepository',
              ],
              message:
                'Presentation layer must not import database clients or repositories directly (ARCHITECTURE §5.1). Delegate to an application service.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/control-tower/**/*.ts', 'apps/control-tower/**/*.tsx'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    files: ['**/*.spec.ts', '**/*.spec.tsx', '**/*.test.ts', '**/*.test.tsx', '**/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      // Tests read untyped JSON response bodies.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
    },
  },
);
