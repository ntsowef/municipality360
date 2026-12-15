import type {
  AssignmentScope,
  OrgUnitMembership,
  Prisma as TenantPrisma,
  RoleAssignment,
  UserProfile,
} from '../generated/tenant-prisma/client.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export interface RoleAssignmentWithScopes extends RoleAssignment {
  scopes: AssignmentScope[];
}

export interface UserProfileWithAssignments extends UserProfile {
  roleAssignments: RoleAssignmentWithScopes[];
  memberships: OrgUnitMembership[];
}

export interface ListUsersOptions {
  first: number;
  afterSubject?: string | null;
  isServiceAccount?: boolean | null;
}

export interface CreateUserProfileData {
  oidcSubject: string;
  displayName: string;
  emailHash?: string | null;
  isServiceAccount?: boolean;
  isSynthetic?: boolean;
}

export interface UpdateUserProfileData {
  id: string;
  expectedVersion: number;
  displayName?: string;
  emailHash?: string | null;
}

/**
 * Tenant-scoped repository for `tenant.user_profile` (human OIDC users and tenant-bound service accounts).
 */
export class UserProfileRepository {
  async list(
    tx: TenantTx,
    options: ListUsersOptions,
  ): Promise<{ items: UserProfileWithAssignments[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.UserProfileWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.isServiceAccount !== undefined && options.isServiceAccount !== null) {
      andClauses.push({ isServiceAccount: options.isServiceAccount });
    }
    if (options.afterSubject) {
      andClauses.push({ oidcSubject: { gt: options.afterSubject } });
    }

    const rows = await tx.db.userProfile.findMany({
      where: { AND: andClauses },
      include: {
        roleAssignments: {
          include: { scopes: true },
          orderBy: { roleCode: 'asc' },
        },
        memberships: {
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { oidcSubject: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findById(tx: TenantTx, id: string): Promise<UserProfileWithAssignments | null> {
    return tx.db.userProfile.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: {
        roleAssignments: {
          include: { scopes: true },
          orderBy: { roleCode: 'asc' },
        },
        memberships: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async create(tx: TenantTx, data: CreateUserProfileData): Promise<UserProfileWithAssignments> {
    return tx.db.userProfile.create({
      data: {
        municipalityId: tx.tenantId,
        oidcSubject: data.oidcSubject,
        displayName: data.displayName,
        emailHash: data.emailHash ?? null,
        isServiceAccount: data.isServiceAccount ?? false,
        isSynthetic: data.isSynthetic ?? false,
      },
      include: {
        roleAssignments: { include: { scopes: true } },
        memberships: true,
      },
    });
  }

  async update(tx: TenantTx, data: UpdateUserProfileData): Promise<UserProfileWithAssignments> {
    const res = await tx.db.userProfile.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: data.id,
        version: data.expectedVersion,
      },
      data: {
        ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
        ...(data.emailHash !== undefined ? { emailHash: data.emailHash } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `User profile ${data.id} was not found or version ${data.expectedVersion} is stale.`,
      );
    }
    const row = await this.findById(tx, data.id);
    if (!row) {
      throw new OptimisticConcurrencyError(`User profile ${data.id} disappeared after update.`);
    }
    return row;
  }
}
