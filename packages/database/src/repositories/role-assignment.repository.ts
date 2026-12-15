import type { AssignmentScope, RoleAssignment } from '../generated/tenant-prisma/client.js';
import { ScopeType } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface TenantPrincipalGrants {
  roles: readonly string[];
  /** Permissions resolved from any matching tenant-defined custom roles in `tenant.role`. */
  customPermissions: readonly string[];
  scopes: {
    orgUnits: readonly string[];
    geoAreas: readonly string[];
    modules: readonly string[];
    sourceSystems: readonly string[];
  };
  isServiceAccount: boolean;
}

export interface RoleAssignmentRecord extends RoleAssignment {
  scopes: AssignmentScope[];
}

export interface AssignRoleData {
  userId: string;
  roleCode: string;
  validFrom: Date;
  validTo?: Date | null;
  scopes?: readonly { scopeType: ScopeType; refId: string }[];
}

/**
 * Loads and manages tenant-local role assignments, custom-role permission resolution,
 * and scope restrictions (`org_unit`, `geo_area`, `module`, `source_system`, ADR-0021).
 */
export class RoleAssignmentRepository {
  async loadGrantsForSubject(
    tx: TenantTx,
    oidcSubject: string,
    asOf = new Date(),
  ): Promise<TenantPrincipalGrants> {
    const todayUtc = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate()));

    const profile = await tx.db.userProfile.findUnique({
      where: {
        municipalityId_oidcSubject: {
          municipalityId: tx.tenantId,
          oidcSubject,
        },
      },
      include: {
        roleAssignments: {
          where: {
            validFrom: { lte: todayUtc },
            OR: [{ validTo: null }, { validTo: { gte: todayUtc } }],
          },
          include: {
            scopes: true,
          },
        },
      },
    });

    if (!profile) {
      return {
        roles: [],
        customPermissions: [],
        scopes: { orgUnits: [], geoAreas: [], modules: [], sourceSystems: [] },
        isServiceAccount: false,
      };
    }

    const roles = new Set<string>();
    const orgUnits = new Set<string>();
    const geoAreas = new Set<string>();
    const modules = new Set<string>();
    const sourceSystems = new Set<string>();

    for (const assignment of profile.roleAssignments) {
      roles.add(assignment.roleCode);
      for (const scope of assignment.scopes) {
        switch (scope.scopeType) {
          case ScopeType.org_unit:
            orgUnits.add(scope.refId);
            break;
          case ScopeType.geo_area:
            geoAreas.add(scope.refId);
            break;
          case ScopeType.module:
            modules.add(scope.refId);
            break;
          case ScopeType.source_system:
            sourceSystems.add(scope.refId);
            break;
        }
      }
    }

    const roleCodes = [...roles].sort();
    const customPermissions = new Set<string>();
    if (roleCodes.length > 0) {
      const customRoles = await tx.db.role.findMany({
        where: {
          municipalityId: tx.tenantId,
          code: { in: roleCodes },
        },
        select: { permissions: true },
      });
      for (const cr of customRoles) {
        if (Array.isArray(cr.permissions)) {
          for (const perm of cr.permissions) {
            if (typeof perm === 'string') {
              customPermissions.add(perm);
            }
          }
        }
      }
    }

    return {
      roles: roleCodes,
      customPermissions: [...customPermissions].sort(),
      scopes: {
        orgUnits: [...orgUnits].sort(),
        geoAreas: [...geoAreas].sort(),
        modules: [...modules].sort(),
        sourceSystems: [...sourceSystems].sort(),
      },
      isServiceAccount: profile.isServiceAccount,
    };
  }

  async findById(tx: TenantTx, id: string): Promise<RoleAssignmentRecord | null> {
    return tx.db.roleAssignment.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: { scopes: true },
    });
  }

  async assignRole(tx: TenantTx, data: AssignRoleData): Promise<RoleAssignmentRecord> {
    const created = await tx.db.roleAssignment.create({
      data: {
        municipalityId: tx.tenantId,
        userId: data.userId,
        roleCode: data.roleCode,
        validFrom: data.validFrom,
        validTo: data.validTo ?? null,
        ...(data.scopes && data.scopes.length > 0
          ? {
              scopes: {
                createMany: {
                  data: data.scopes.map((s) => ({
                    scopeType: s.scopeType,
                    refId: s.refId,
                  })),
                  skipDuplicates: true,
                },
              },
            }
          : {}),
      },
      include: { scopes: true },
    });
    return created;
  }

  async revokeRole(tx: TenantTx, assignmentId: string): Promise<RoleAssignmentRecord | null> {
    const existing = await this.findById(tx, assignmentId);
    if (!existing) return null;
    await tx.db.roleAssignment.delete({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
    });
    return existing;
  }

  async replaceScopes(
    tx: TenantTx,
    assignmentId: string,
    scopes: readonly { scopeType: ScopeType; refId: string }[],
  ): Promise<RoleAssignmentRecord | null> {
    const existing = await this.findById(tx, assignmentId);
    if (!existing) return null;

    await tx.db.assignmentScope.deleteMany({
      where: { municipalityId: tx.tenantId, assignmentId: existing.id },
    });
    if (scopes.length > 0) {
      await tx.db.assignmentScope.createMany({
        data: scopes.map((s) => ({
          municipalityId: tx.tenantId,
          assignmentId: existing.id,
          scopeType: s.scopeType,
          refId: s.refId,
        })),
        skipDuplicates: true,
      });
    }
    return this.findById(tx, existing.id);
  }
}
