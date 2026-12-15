import type { OrgUnitMembership, UserProfile } from '../generated/tenant-prisma/client.js';
import type { OrgUnitMembershipRole } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface OrgUnitMembershipWithUser extends OrgUnitMembership {
  user: UserProfile;
}

export interface AddOrgUnitMemberData {
  orgUnitId: string;
  userId: string;
  membershipRole: OrgUnitMembershipRole;
  validFrom: Date;
  validTo?: Date | null;
}

/**
 * Tenant-scoped repository for `tenant.org_unit_membership` (team & business-unit memberships).
 * Enforces composite tenant FKs and forced RLS via `TenantTx`.
 */
export class OrgUnitMembershipRepository {
  async listMembers(
    tx: TenantTx,
    orgUnitId: string,
    first: number,
    afterId?: string | null,
  ): Promise<{ items: OrgUnitMembershipWithUser[]; hasNextPage: boolean }> {
    const rows = await tx.db.orgUnitMembership.findMany({
      where: {
        municipalityId: tx.tenantId,
        orgUnitId,
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      include: { user: true },
      orderBy: { id: 'asc' },
      take: first + 1,
    });
    const hasNextPage = rows.length > first;
    return { items: hasNextPage ? rows.slice(0, first) : rows, hasNextPage };
  }

  async addMember(tx: TenantTx, data: AddOrgUnitMemberData): Promise<OrgUnitMembershipWithUser> {
    return tx.db.orgUnitMembership.upsert({
      where: {
        municipalityId_orgUnitId_userId: {
          municipalityId: tx.tenantId,
          orgUnitId: data.orgUnitId,
          userId: data.userId,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        orgUnitId: data.orgUnitId,
        userId: data.userId,
        membershipRole: data.membershipRole,
        validFrom: data.validFrom,
        validTo: data.validTo ?? null,
      },
      update: {
        membershipRole: data.membershipRole,
        validFrom: data.validFrom,
        validTo: data.validTo ?? null,
      },
      include: { user: true },
    });
  }

  async removeMember(tx: TenantTx, orgUnitId: string, userId: string): Promise<boolean> {
    const res = await tx.db.orgUnitMembership.deleteMany({
      where: {
        municipalityId: tx.tenantId,
        orgUnitId,
        userId,
      },
    });
    return res.count > 0;
  }
}
