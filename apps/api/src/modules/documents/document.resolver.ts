import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { DocumentService } from './document.service.js';
import {
  DeleteDocumentInput,
  DocumentConnection,
  DocumentListArgs,
  DocumentRecordType,
} from './document.types.js';

@RequireTenant()
@Resolver(() => DocumentRecordType)
export class DocumentResolver {
  constructor(private readonly service: DocumentService) {}

  @CheckPolicies((ability) => ability.can('read', 'Document'))
  @Query(() => DocumentConnection, {
    description: 'Tenant-scoped documents and attachments backed by per-tenant S3 object storage.',
    complexity: connectionComplexity,
  })
  documents(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: DocumentListArgs,
  ): Promise<Connection<DocumentRecordType>> {
    return this.service.list(tenant, ability, {
      category: args.category,
      entityType: args.entityType,
      entityId: args.entityId,
      includeDeleted: args.includeDeleted,
      first: args.first,
      after: args.after,
    });
  }

  @CheckPolicies((ability) => ability.can('read', 'Document'))
  @Query(() => DocumentRecordType, {
    nullable: true,
    description: 'Document metadata by ID within the active municipality.',
  })
  document(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<DocumentRecordType | null> {
    return this.service.findById(tenant, ability, id);
  }

  @CheckPolicies((ability) => ability.can('delete', 'Document'))
  @Mutation(() => DocumentRecordType, {
    description:
      'Performs a controlled soft-delete of a tenant document while preserving audit traceability.',
  })
  deleteDocument(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => DeleteDocumentInput }) input: DeleteDocumentInput,
  ): Promise<DocumentRecordType> {
    return this.service.softDelete(tenant, principal, ability, input, correlationId);
  }
}
