import { Field, ObjectType } from '@nestjs/graphql';

import { TenantSummaryType } from '../tenancy/tenancy.types.js';

@ObjectType('Principal', {
  description: 'Authenticated caller resolved from the OIDC token and control plane.',
})
export class PrincipalType {
  @Field() subject!: string;
  @Field() displayName!: string;
  @Field(() => String, { nullable: true }) email!: string | null;
  @Field(() => [String]) roles!: string[];
  @Field({ description: 'True when MFA assertion satisfied the active policy.' }) mfaVerified!: boolean;
  @Field(() => TenantSummaryType, {
    nullable: true,
    description: 'Currently selected tenant context (from x-m360-tenant or sole assigned tenant).',
  })
  activeTenant!: TenantSummaryType | null;
  @Field(() => [TenantSummaryType], {
    description: 'Active tenants accessible to this principal (token claim ∩ control plane).',
  })
  allowedTenants!: TenantSummaryType[];
  @Field(() => [String], {
    description: 'Licensed M360 modules for the active tenant (empty if no tenant is selected).',
  })
  licensedModules!: string[];
  @Field(() => [String], {
    description: 'Enabled M360 product feature codes for the active tenant.',
  })
  licensedFeatures!: string[];
  @Field(() => [String], {
    description: 'Effective CASL permission codes granted to the caller for dynamic navigation.',
  })
  permissions!: string[];
}
