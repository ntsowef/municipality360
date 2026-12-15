'use client';

import { Eye, KeyRound, Plus, Shield, Trash2, UserPlus, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerAssignUserRoleDocument,
  ControlTowerCreateRoleDocument,
  ControlTowerCreateTenantUserDocument,
  ControlTowerDeleteRoleDocument,
  ControlTowerGeoAreasDocument,
  ControlTowerOrgUnitsDocument,
  ControlTowerPermissionsDocument,
  ControlTowerRevokeUserRoleDocument,
  ControlTowerRolesDocument,
  ControlTowerTenantUsersDocument,
  ControlTowerUnmaskUserIdentifierDocument,
  type ControlTowerGeoAreasQuery,
  type ControlTowerOrgUnitsQuery,
  type ControlTowerPermissionsQuery,
  type ControlTowerRolesQuery,
  type ControlTowerTenantUsersQuery,
  type ScopeType,
} from '@/lib/queries';

type TenantUserNode = ControlTowerTenantUsersQuery['tenantUsers']['edges'][number]['node'];
type RoleNode = ControlTowerRolesQuery['roles']['edges'][number]['node'];
type PermissionNode = ControlTowerPermissionsQuery['permissions']['edges'][number]['node'];
type OrgUnitNode = ControlTowerOrgUnitsQuery['orgUnits']['edges'][number]['node'];
type GeoAreaNode = ControlTowerGeoAreasQuery['geoAreas']['edges'][number]['node'];

export interface AccessControlPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  roles: readonly string[];
  fetchImpl?: typeof fetch;
}

export function AccessControlPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  roles,
  fetchImpl,
}: AccessControlPanelProps) {
  const [subTab, setSubTab] = useState<'users' | 'roles'>('users');
  const [accountFilter, setAccountFilter] = useState<'all' | 'human' | 'service'>('all');
  const [users, setUsers] = useState<TenantUserNode[]>([]);
  const [roleList, setRoleList] = useState<RoleNode[]>([]);
  const [permissions, setPermissions] = useState<PermissionNode[]>([]);
  const [orgUnits, setOrgUnits] = useState<OrgUnitNode[]>([]);
  const [geoAreas, setGeoAreas] = useState<GeoAreaNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [showCreateUser, setShowCreateUser] = useState(false);
  const [oidcSubject, setOidcSubject] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [emailHash, setEmailHash] = useState('');
  const [isServiceAccount, setIsServiceAccount] = useState(false);

  const [assignTargetUser, setAssignTargetUser] = useState<TenantUserNode | null>(null);
  const [assignRoleCode, setAssignRoleCode] = useState('analyst');
  const [assignScopeType, setAssignScopeType] = useState<ScopeType | 'none'>('none');
  const [assignScopeRefId, setAssignScopeRefId] = useState('');

  const [unmaskTarget, setUnmaskTarget] = useState<TenantUserNode | null>(null);
  const [unmaskReason, setUnmaskReason] = useState('');
  const [unmaskedResult, setUnmaskedResult] = useState<{
    userId: string;
    emailHash: string | null;
    auditEventId: string;
  } | null>(null);

  const [showCreateRole, setShowCreateRole] = useState(false);
  const [newRoleCode, setNewRoleCode] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<string[]>(['org_unit:read']);

  const canManage = roles.includes('tenant_admin');
  const canReadUsers = roles.includes('tenant_admin') || roles.includes('auditor');

  const loadData = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const [rolesData, permsData, unitsData, geoData] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ControlTowerRolesDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ControlTowerPermissionsDocument,
          variables: { first: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ControlTowerOrgUnitsDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ControlTowerGeoAreasDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);
      setRoleList(rolesData.roles.edges.map((e) => e.node));
      setPermissions(permsData.permissions.edges.map((e) => e.node));
      setOrgUnits(unitsData.orgUnits.edges.map((e) => e.node));
      setGeoAreas(geoData.geoAreas.edges.map((e) => e.node));

      if (canReadUsers) {
        const usersData = await graphqlRequest({
          apiUrl,
          document: ControlTowerTenantUsersDocument,
          variables: {
            isServiceAccount: accountFilter === 'all' ? null : accountFilter === 'service',
            first: 50,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setUsers(usersData.tenantUsers.edges.map((e) => e.node));
      } else {
        setUsers([]);
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to load access control data.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, accountFilter, apiUrl, canReadUsers, fetchImpl, tenantSlug]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateUser = async () => {
    if (!oidcSubject.trim() || !displayName.trim()) {
      setFeedback({ kind: 'error', message: 'OIDC subject and display name are required.' });
      return;
    }
    setBusy('create-user');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerCreateTenantUserDocument,
        variables: {
          input: {
            oidcSubject: oidcSubject.trim(),
            displayName: displayName.trim(),
            emailHash: emailHash.trim() || null,
            isServiceAccount,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setOidcSubject('');
      setDisplayName('');
      setEmailHash('');
      setIsServiceAccount(false);
      setShowCreateUser(false);
      setFeedback({ kind: 'ok', message: 'Tenant user membership created.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to create user.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleAssignRole = async () => {
    if (!assignTargetUser) return;
    setBusy('assign-role');
    setFeedback(null);
    try {
      const scopes =
        assignScopeType !== 'none' && assignScopeRefId
          ? [{ scopeType: assignScopeType, refId: assignScopeRefId }]
          : [];
      await graphqlRequest({
        apiUrl,
        document: ControlTowerAssignUserRoleDocument,
        variables: {
          input: {
            userId: assignTargetUser.id,
            roleCode: assignRoleCode,
            scopes,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setAssignTargetUser(null);
      setAssignScopeType('none');
      setAssignScopeRefId('');
      setFeedback({ kind: 'ok', message: `Assigned role ${assignRoleCode}.` });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Role assignment failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeRole = async (assignmentId: string) => {
    setBusy(`revoke:${assignmentId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerRevokeUserRoleDocument,
        variables: { assignmentId },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'Role assignment revoked.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Revoke failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleUnmask = async () => {
    if (!unmaskTarget || unmaskReason.trim().length < 5) {
      setFeedback({ kind: 'error', message: 'Provide an audit justification of at least 5 characters.' });
      return;
    }
    setBusy('unmask');
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ControlTowerUnmaskUserIdentifierDocument,
        variables: { input: { userId: unmaskTarget.id, reason: unmaskReason.trim() } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setUnmaskedResult(res.unmaskUserIdentifier);
      setUnmaskReason('');
      setFeedback({
        kind: 'ok',
        message: `Identifier unmasked and logged to audit event ${res.unmaskUserIdentifier.auditEventId}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Unmask failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateRole = async () => {
    if (!newRoleCode.trim() || !newRoleName.trim() || newRolePerms.length === 0) {
      setFeedback({ kind: 'error', message: 'Role code, name, and at least one permission are required.' });
      return;
    }
    setBusy('create-role');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerCreateRoleDocument,
        variables: {
          input: {
            code: newRoleCode.trim().toLowerCase(),
            name: newRoleName.trim(),
            description: newRoleDesc.trim() || null,
            permissions: newRolePerms,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNewRoleCode('');
      setNewRoleName('');
      setNewRoleDesc('');
      setNewRolePerms(['org_unit:read']);
      setShowCreateRole(false);
      setFeedback({ kind: 'ok', message: 'Custom tenant role created.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Role creation failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteRole = async (id: string, code: string) => {
    setBusy(`del-role:${id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerDeleteRoleDocument,
        variables: { id },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Deleted custom role ${code}.` });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Delete role failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const categories = Array.from(new Set(permissions.map((p) => p.category)));

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">
                Users, Service Accounts, Roles &amp; Permissions
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Tenant membership management, custom role composition from the allow-listed permission
              catalogue, CASL scopes, and audited field unmasking (IAM-3..6).
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setSubTab('users');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                subTab === 'users'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Users &amp; Memberships
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('roles');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                subTab === 'roles'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              Roles &amp; Permissions
            </button>
          </div>
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-4 rounded-md border px-3 py-2 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {subTab === 'users' ? (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 text-slate-600">
                  Account type
                  <select
                    aria-label="Filter account type"
                    value={accountFilter}
                    onChange={(e) => {
                      setAccountFilter(e.target.value as 'all' | 'human' | 'service');
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value="all">All accounts</option>
                    <option value="human">Human users</option>
                    <option value="service">Service accounts</option>
                  </select>
                </label>
              </div>
              {canManage ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateUser((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add User / Service Account
                </button>
              ) : null}
            </div>

            {showCreateUser ? (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <h4 className="text-sm font-semibold text-slate-900">
                  Register Tenant User or Service Account
                </h4>
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="block text-xs text-slate-700">
                    OIDC Subject
                    <input
                      type="text"
                      aria-label="OIDC subject"
                      value={oidcSubject}
                      onChange={(e) => {
                        setOidcSubject(e.target.value);
                      }}
                      placeholder="e.g. demo-a-reviewer"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                    />
                  </label>
                  <label className="block text-xs text-slate-700">
                    Display Name
                    <input
                      type="text"
                      aria-label="User display name"
                      value={displayName}
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                      }}
                      placeholder="Synthetic Revenue Reviewer"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                  </label>
                  <label className="block text-xs text-slate-700">
                    Keyed Email Hash (optional, 64-hex)
                    <input
                      type="text"
                      aria-label="Keyed email SHA-256 hash"
                      value={emailHash}
                      onChange={(e) => {
                        setEmailHash(e.target.value);
                      }}
                      placeholder="SHA-256 hex digest (no raw PII)"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={isServiceAccount}
                      onChange={(e) => {
                        setIsServiceAccount(e.target.checked);
                      }}
                    />
                    Client-credentials Service Account (E3-6)
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCreateUser(false);
                      }}
                      className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy === 'create-user'}
                      onClick={() => {
                        void handleCreateUser();
                      }}
                      className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                    >
                      Save User
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {!canReadUsers ? (
              <p className="rounded border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                User directory requires `tenant_admin` or `auditor` privileges.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                      <th className="pb-2 pr-3 font-medium">User / Account</th>
                      <th className="pb-2 pr-3 font-medium">Type</th>
                      <th className="pb-2 pr-3 font-medium">Identifier Hash (Masked)</th>
                      <th className="pb-2 pr-3 font-medium">Role Assignments &amp; Scopes</th>
                      {canManage ? <th className="pb-2 font-medium">Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{u.displayName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{u.oidcSubject}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-xs">
                          {u.isServiceAccount ? (
                            <span className="rounded bg-purple-100 px-2 py-0.5 font-medium text-purple-900">
                              Service Account
                            </span>
                          ) : (
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">Human</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">
                          {unmaskedResult?.userId === u.id
                            ? (unmaskedResult.emailHash ?? '—')
                            : (u.emailHashMasked ?? '—')}
                        </td>
                        <td className="py-2.5 pr-3 text-xs">
                          <div className="flex flex-wrap gap-1.5">
                            {u.roleAssignments.map((ra) => (
                              <span
                                key={ra.id}
                                className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-900"
                              >
                                {ra.roleCode}
                                {ra.scopes.length > 0 ? ` (${ra.scopes.length} scope)` : ''}
                                {canManage ? (
                                  <button
                                    type="button"
                                    aria-label={`Revoke ${ra.roleCode} from ${u.displayName}`}
                                    onClick={() => {
                                      void handleRevokeRole(ra.id);
                                    }}
                                    className="ml-0.5 text-red-700 hover:text-red-900"
                                  >
                                    ×
                                  </button>
                                ) : null}
                              </span>
                            ))}
                            {u.roleAssignments.length === 0 ? (
                              <span className="text-slate-400">No DB assignments</span>
                            ) : null}
                          </div>
                        </td>
                        {canManage ? (
                          <td className="py-2.5">
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setAssignTargetUser(u);
                                }}
                                className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Assign Role
                              </button>
                              {u.emailHashMasked ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUnmaskTarget(u);
                                    setUnmaskReason('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                                >
                                  <Eye className="h-3 w-3" aria-hidden="true" />
                                  Unmask
                                </button>
                              ) : null}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                    {users.length === 0 && !loading ? (
                      <tr>
                        <td colSpan={canManage ? 5 : 4} className="py-6 text-center text-xs text-slate-500">
                          No tenant users registered yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            )}

            {assignTargetUser ? (
              <div className="space-y-3 rounded-lg border border-sky-200 bg-sky-50/50 p-4">
                <h4 className="text-sm font-semibold text-slate-900">
                  Assign Role to {assignTargetUser.displayName}
                </h4>
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="block text-xs text-slate-700">
                    Role
                    <select
                      aria-label="Role to assign"
                      value={assignRoleCode}
                      onChange={(e) => {
                        setAssignRoleCode(e.target.value);
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      {roleList.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.name} ({r.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs text-slate-700">
                    Optional Scope Type
                    <select
                      aria-label="Assignment scope type"
                      value={assignScopeType}
                      onChange={(e) => {
                        setAssignScopeType(e.target.value as ScopeType | 'none');
                        setAssignScopeRefId('');
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      <option value="none">Whole municipality (unscoped)</option>
                      <option value="org_unit">Organisational Unit</option>
                      <option value="geo_area">Geographic Area</option>
                    </select>
                  </label>
                  {assignScopeType !== 'none' ? (
                    <label className="block text-xs text-slate-700">
                      Scope Target
                      <select
                        aria-label="Assignment scope target"
                        value={assignScopeRefId}
                        onChange={(e) => {
                          setAssignScopeRefId(e.target.value);
                        }}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="">Select target</option>
                        {assignScopeType === 'org_unit'
                          ? orgUnits.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.code} — {u.name}
                              </option>
                            ))
                          : geoAreas.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.code} — {g.name}
                              </option>
                            ))}
                      </select>
                    </label>
                  ) : null}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAssignTargetUser(null);
                    }}
                    className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy === 'assign-role'}
                    onClick={() => {
                      void handleAssignRole();
                    }}
                    className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                  >
                    Grant Role
                  </button>
                </div>
              </div>
            ) : null}

            {unmaskTarget ? (
              <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
                <h4 className="text-sm font-semibold text-amber-950">
                  Audited Identifier Unmask — {unmaskTarget.displayName} (IAM-5)
                </h4>
                <p className="text-xs text-amber-900">
                  Every unmask writes an immutable `pii.unmask` entry to the tenant&apos;s hash-chained audit
                  log.
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    aria-label="Unmask justification reason"
                    value={unmaskReason}
                    onChange={(e) => {
                      setUnmaskReason(e.target.value);
                    }}
                    placeholder="Enter justification (min 5 characters)"
                    className="min-w-64 flex-1 rounded border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setUnmaskTarget(null);
                    }}
                    className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy === 'unmask'}
                    onClick={() => {
                      void handleUnmask();
                    }}
                    className="rounded bg-amber-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-600"
                  >
                    Confirm Audited Unmask
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mt-5 space-y-6">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900">Built-In &amp; Custom Municipal Roles</h4>
              {canManage ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateRole((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Create Custom Role
                </button>
              ) : null}
            </div>

            {showCreateRole ? (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <h5 className="text-sm font-semibold text-slate-900">Custom Tenant Role Builder</h5>
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="block text-xs text-slate-700">
                    Role Code
                    <input
                      type="text"
                      aria-label="Custom role code"
                      value={newRoleCode}
                      onChange={(e) => {
                        setNewRoleCode(e.target.value);
                      }}
                      placeholder="e.g. ward_inspector"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                    />
                  </label>
                  <label className="block text-xs text-slate-700">
                    Role Name
                    <input
                      type="text"
                      aria-label="Custom role name"
                      value={newRoleName}
                      onChange={(e) => {
                        setNewRoleName(e.target.value);
                      }}
                      placeholder="Ward Inspector"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                  </label>
                  <label className="block text-xs text-slate-700">
                    Description
                    <input
                      type="text"
                      aria-label="Custom role description"
                      value={newRoleDesc}
                      onChange={(e) => {
                        setNewRoleDesc(e.target.value);
                      }}
                      placeholder="Optional description"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                  </label>
                </div>
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-700">
                    Select Allow-Listed Tenant Permissions:
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    {categories.map((cat) => (
                      <div key={cat} className="rounded border border-slate-200 bg-white p-3">
                        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          {cat}
                        </div>
                        <div className="space-y-1">
                          {permissions
                            .filter((p) => p.category === cat)
                            .map((p) => (
                              <label key={p.code} className="flex items-start gap-2 text-xs text-slate-700">
                                <input
                                  type="checkbox"
                                  checked={newRolePerms.includes(p.code)}
                                  onChange={(e) => {
                                    setNewRolePerms((prev) =>
                                      e.target.checked ? [...prev, p.code] : prev.filter((c) => c !== p.code),
                                    );
                                  }}
                                  className="mt-0.5"
                                />
                                <span>
                                  <span className="font-mono font-medium">{p.code}</span>
                                  {p.sensitive ? (
                                    <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-900">
                                      Sensitive
                                    </span>
                                  ) : null}
                                  <span className="block text-[11px] text-slate-500">{p.description}</span>
                                </span>
                              </label>
                            ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateRole(false);
                    }}
                    className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy === 'create-role'}
                    onClick={() => {
                      void handleCreateRole();
                    }}
                    className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                  >
                    Save Custom Role
                  </button>
                </div>
              </div>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Code</th>
                    <th className="pb-2 pr-3 font-medium">Name</th>
                    <th className="pb-2 pr-3 font-medium">Origin</th>
                    <th className="pb-2 pr-3 font-medium">Permissions</th>
                    {canManage ? <th className="pb-2 font-medium">Actions</th> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {roleList.map((r) => (
                    <tr key={r.code}>
                      <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-slate-800">{r.code}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{r.name}</div>
                        {r.description ? (
                          <div className="text-[11px] text-slate-500">{r.description}</div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 text-xs">
                        {r.isSystem ? (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">Built-in</span>
                        ) : (
                          <span className="rounded bg-emerald-100 px-2 py-0.5 font-medium text-emerald-900">
                            Custom
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                        {r.permissions.join(', ')}
                      </td>
                      {canManage ? (
                        <td className="py-2.5">
                          {!r.isSystem && r.id ? (
                            <button
                              type="button"
                              disabled={busy === `del-role:${r.id}`}
                              onClick={() => {
                                if (r.id) void handleDeleteRole(r.id, r.code);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              Delete
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Immutable</span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h4 className="mb-2 text-sm font-semibold text-slate-900">
                Platform Permission Catalogue ({permissions.length} tenant permissions)
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500">
                      <th className="pb-2 pr-3 font-medium">Permission Code</th>
                      <th className="pb-2 pr-3 font-medium">Category</th>
                      <th className="pb-2 pr-3 font-medium">CASL Rule</th>
                      <th className="pb-2 font-medium">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {permissions.map((p) => (
                      <tr key={p.code}>
                        <td className="py-2 pr-3 font-mono font-medium text-slate-800">
                          {p.code}
                          {p.sensitive ? (
                            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-900">
                              Audited
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 capitalize text-slate-600">{p.category}</td>
                        <td className="py-2 pr-3 font-mono text-slate-600">
                          {p.action} · {p.subject}
                        </td>
                        <td className="py-2 text-slate-600">{p.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
