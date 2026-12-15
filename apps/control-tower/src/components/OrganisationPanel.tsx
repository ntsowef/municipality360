'use client';

import { Building2, Edit3, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerAddOrgUnitMemberDocument,
  ControlTowerCreateOrgUnitDocument,
  ControlTowerOrgUnitMembersDocument,
  ControlTowerOrgUnitsDocument,
  ControlTowerRemoveOrgUnitMemberDocument,
  ControlTowerRetireOrgUnitDocument,
  ControlTowerTenantUsersDocument,
  ControlTowerUpdateOrgUnitDocument,
  type ControlTowerOrgUnitMembersQuery,
  type ControlTowerOrgUnitsQuery,
  type ControlTowerTenantUsersQuery,
  type OrgUnitKind,
  type OrgUnitMembershipRole,
} from '@/lib/queries';

type OrgUnitNode = ControlTowerOrgUnitsQuery['orgUnits']['edges'][number]['node'];
type OrgMemberNode = ControlTowerOrgUnitMembersQuery['orgUnitMembers']['edges'][number]['node'];
type TenantUserNode = ControlTowerTenantUsersQuery['tenantUsers']['edges'][number]['node'];

const ORG_UNIT_KINDS: { value: OrgUnitKind; label: string }[] = [
  { value: 'municipal_entity', label: 'Municipal Entity' },
  { value: 'directorate', label: 'Directorate' },
  { value: 'department', label: 'Department' },
  { value: 'business_unit', label: 'Business Unit' },
  { value: 'team', label: 'Team' },
  { value: 'depot', label: 'Depot' },
];

export interface OrganisationPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  roles: readonly string[];
  fetchImpl?: typeof fetch;
}

export function OrganisationPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  roles,
  fetchImpl,
}: OrganisationPanelProps) {
  const [units, setUnits] = useState<OrgUnitNode[]>([]);
  const [kindFilter, setKindFilter] = useState<OrgUnitKind | 'all'>('all');
  const [includeRetired, setIncludeRetired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<OrgUnitKind>('business_unit');
  const [newParentId, setNewParentId] = useState('');

  const [editingUnit, setEditingUnit] = useState<OrgUnitNode | null>(null);
  const [editName, setEditName] = useState('');
  const [editKind, setEditKind] = useState<OrgUnitKind>('department');
  const [editParentId, setEditParentId] = useState('');

  const [selectedTeamUnit, setSelectedTeamUnit] = useState<OrgUnitNode | null>(null);
  const [members, setMembers] = useState<OrgMemberNode[]>([]);
  const [tenantUsers, setTenantUsers] = useState<TenantUserNode[]>([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedMemberRole, setSelectedMemberRole] = useState<OrgUnitMembershipRole>('member');

  const canManage = roles.includes('tenant_admin');

  const loadUnits = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerOrgUnitsDocument,
        variables: {
          kind: kindFilter === 'all' ? null : kindFilter,
          includeRetired,
          first: 100,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setUnits(data.orgUnits.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load units.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, includeRetired, kindFilter, tenantSlug]);

  useEffect(() => {
    void loadUnits();
  }, [loadUnits]);

  const loadMembers = async (unit: OrgUnitNode) => {
    setSelectedTeamUnit(unit);
    setBusy(`members:${unit.id}`);
    setFeedback(null);
    try {
      const membersData = await graphqlRequest({
        apiUrl,
        document: ControlTowerOrgUnitMembersDocument,
        variables: { orgUnitId: unit.id, first: 50 },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setMembers(membersData.orgUnitMembers.edges.map((e) => e.node));

      if (canManage) {
        const usersData = await graphqlRequest({
          apiUrl,
          document: ControlTowerTenantUsersDocument,
          variables: { isServiceAccount: false, first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        const list = usersData.tenantUsers.edges.map((e) => e.node);
        setTenantUsers(list);
        if (list.length > 0 && !selectedUserId) {
          setSelectedUserId(list[0]?.id ?? '');
        }
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load team members.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCreate = async () => {
    if (!newCode.trim() || !newName.trim()) {
      setFeedback({ kind: 'error', message: 'Code and name are required.' });
      return;
    }
    setBusy('create');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerCreateOrgUnitDocument,
        variables: {
          input: {
            code: newCode.trim(),
            name: newName.trim(),
            kind: newKind,
            parentId: newParentId || null,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNewCode('');
      setNewName('');
      setNewParentId('');
      setShowCreate(false);
      setFeedback({ kind: 'ok', message: 'Organisational unit created.' });
      await loadUnits();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to create unit.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingUnit || !editName.trim()) return;
    setBusy(`edit:${editingUnit.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerUpdateOrgUnitDocument,
        variables: {
          input: {
            id: editingUnit.id,
            expectedVersion: editingUnit.version,
            name: editName.trim(),
            kind: editKind,
            parentId: editParentId || null,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setEditingUnit(null);
      setFeedback({ kind: 'ok', message: 'Organisational unit updated.' });
      await loadUnits();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to update unit.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRetire = async (unit: OrgUnitNode) => {
    setBusy(`retire:${unit.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerRetireOrgUnitDocument,
        variables: { input: { id: unit.id, expectedVersion: unit.version } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Retired ${unit.code}.` });
      await loadUnits();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to retire unit.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleAddMember = async () => {
    if (!selectedTeamUnit || !selectedUserId) return;
    setBusy('add-member');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerAddOrgUnitMemberDocument,
        variables: {
          input: {
            orgUnitId: selectedTeamUnit.id,
            userId: selectedUserId,
            membershipRole: selectedMemberRole,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'Member assigned to unit.' });
      await loadMembers(selectedTeamUnit);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to add member.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!selectedTeamUnit) return;
    setBusy(`rm-member:${userId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerRemoveOrgUnitMemberDocument,
        variables: { input: { orgUnitId: selectedTeamUnit.id, userId } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'Member removed from unit.' });
      await loadMembers(selectedTeamUnit);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to remove member.',
      });
    } finally {
      setBusy(null);
    }
  };

  const unitMap = new Map(units.map((u) => [u.id, u]));

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">
                Organisation, Business Units &amp; Teams
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Manage municipal entities, directorates, departments, business units, teams, depots, and team
              rosters.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span>Kind</span>
              <select
                aria-label="Filter organisational unit kind"
                value={kindFilter}
                onChange={(e) => {
                  setKindFilter(e.target.value as OrgUnitKind | 'all');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="all">All kinds</option>
                {ORG_UNIT_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeRetired}
                onChange={(e) => {
                  setIncludeRetired(e.target.checked);
                }}
                className="rounded border-slate-300"
              />
              Include retired
            </label>
            {canManage ? (
              <button
                type="button"
                onClick={() => {
                  setShowCreate((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Unit
              </button>
            ) : null}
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

        {showCreate ? (
          <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h4 className="text-sm font-semibold text-slate-900">Create Organisational Unit</h4>
            <div className="grid gap-3 md:grid-cols-4">
              <label className="block text-xs text-slate-700">
                Code
                <input
                  type="text"
                  aria-label="Unit code"
                  value={newCode}
                  onChange={(e) => {
                    setNewCode(e.target.value);
                  }}
                  placeholder="e.g. REV-BU"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Name
                <input
                  type="text"
                  aria-label="Unit name"
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value);
                  }}
                  placeholder="Revenue Operations Unit"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Kind
                <select
                  aria-label="Unit kind"
                  value={newKind}
                  onChange={(e) => {
                    setNewKind(e.target.value as OrgUnitKind);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {ORG_UNIT_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-slate-700">
                Parent Unit (optional)
                <select
                  aria-label="Parent organisational unit"
                  value={newParentId}
                  onChange={(e) => {
                    setNewParentId(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">None (top-level)</option>
                  {units
                    .filter((u) => !u.validTo)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code} — {u.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                }}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy === 'create'}
                onClick={() => {
                  void handleCreate();
                }}
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                Save Unit
              </button>
            </div>
          </div>
        ) : null}

        {editingUnit ? (
          <div className="mt-4 space-y-3 rounded-lg border border-sky-200 bg-sky-50/50 p-4">
            <h4 className="text-sm font-semibold text-slate-900">Edit Unit: {editingUnit.code}</h4>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block text-xs text-slate-700">
                Name
                <input
                  type="text"
                  aria-label="Edit unit name"
                  value={editName}
                  onChange={(e) => {
                    setEditName(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Kind
                <select
                  aria-label="Edit unit kind"
                  value={editKind}
                  onChange={(e) => {
                    setEditKind(e.target.value as OrgUnitKind);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {ORG_UNIT_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-slate-700">
                Parent Unit
                <select
                  aria-label="Edit parent unit"
                  value={editParentId}
                  onChange={(e) => {
                    setEditParentId(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">None</option>
                  {units
                    .filter((u) => u.id !== editingUnit.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code} — {u.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingUnit(null);
                }}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy === `edit:${editingUnit.id}`}
                onClick={() => {
                  void handleSaveEdit();
                }}
                className="rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                Update Unit
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3 font-medium">Code</th>
                <th className="pb-2 pr-3 font-medium">Name</th>
                <th className="pb-2 pr-3 font-medium">Kind</th>
                <th className="pb-2 pr-3 font-medium">Parent</th>
                <th className="pb-2 pr-3 font-medium">Status</th>
                <th className="pb-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {units.map((unit) => {
                const parent = unit.parentId ? unitMap.get(unit.parentId) : null;
                return (
                  <tr key={unit.id}>
                    <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-slate-800">
                      {unit.code}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{unit.name}</td>
                    <td className="py-2.5 pr-3 text-xs capitalize text-slate-600">
                      {unit.kind.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-500">{parent?.code ?? '—'}</td>
                    <td className="py-2.5 pr-3 text-xs">
                      {unit.validTo ? (
                        <span className="rounded bg-zinc-200 px-2 py-0.5 text-zinc-700">
                          Retired ({unit.validTo})
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-800">Active</span>
                      )}
                    </td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            void loadMembers(unit);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Users className="h-3.5 w-3.5" aria-hidden="true" />
                          Members
                        </button>
                        {canManage && !unit.validTo ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUnit(unit);
                                setEditName(unit.name);
                                setEditKind(unit.kind);
                                setEditParentId(unit.parentId ?? '');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy === `retire:${unit.id}`}
                              onClick={() => {
                                void handleRetire(unit);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Retire
                            </button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {units.length === 0 && !loading ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                    No organisational units match the selected filter.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {selectedTeamUnit ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                Team &amp; Unit Roster: {selectedTeamUnit.name} ({selectedTeamUnit.code})
              </h4>
              <p className="text-xs text-slate-500">
                Assign tenant users as members or leads within this organisational unit.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedTeamUnit(null);
                setMembers([]);
              }}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>

          {canManage ? (
            <div className="mt-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <label className="min-w-48 flex-1 text-xs text-slate-700">
                User
                <select
                  aria-label="Select user to add to team"
                  value={selectedUserId}
                  onChange={(e) => {
                    setSelectedUserId(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Select a tenant user</option>
                  {tenantUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} ({u.oidcSubject})
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-slate-700">
                Membership Role
                <select
                  aria-label="Select team membership role"
                  value={selectedMemberRole}
                  onChange={(e) => {
                    setSelectedMemberRole(e.target.value as OrgUnitMembershipRole);
                  }}
                  className="mt-1 block rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="member">Member</option>
                  <option value="lead">Lead</option>
                </select>
              </label>
              <button
                type="button"
                disabled={!selectedUserId || busy === 'add-member'}
                onClick={() => {
                  void handleAddMember();
                }}
                className="inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Member
              </button>
            </div>
          ) : null}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                  <th className="pb-2 pr-3 font-medium">User</th>
                  <th className="pb-2 pr-3 font-medium">OIDC Subject</th>
                  <th className="pb-2 pr-3 font-medium">Role</th>
                  <th className="pb-2 pr-3 font-medium">Since</th>
                  {canManage ? <th className="pb-2 font-medium">Actions</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 pr-3 font-medium text-slate-900">{m.displayName}</td>
                    <td className="py-2 pr-3 font-mono text-xs text-slate-600">{m.oidcSubject}</td>
                    <td className="py-2 pr-3 text-xs capitalize">
                      <span
                        className={`rounded px-2 py-0.5 font-medium ${
                          m.membershipRole === 'lead'
                            ? 'bg-indigo-100 text-indigo-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {m.membershipRole}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs text-slate-500">{m.validFrom}</td>
                    {canManage ? (
                      <td className="py-2">
                        <button
                          type="button"
                          disabled={busy === `rm-member:${m.userId}`}
                          onClick={() => {
                            void handleRemoveMember(m.userId);
                          }}
                          className="rounded border border-red-200 px-2 py-0.5 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
                {members.length === 0 ? (
                  <tr>
                    <td colSpan={canManage ? 5 : 4} className="py-5 text-center text-xs text-slate-500">
                      No members assigned to this unit yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
