import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { observabilityApi, projectsApi } from '../services/apiClient';
import { GitBranchIcon, UserIcon } from '../components/Icons';
import {
  Button,
  Card,
  ConfirmationModal,
  DataTable,
  EmptyState,
  ErrorBanner,
  FilterDropdown,
  FormModal,
  Input,
  LoadingState,
  StatusBadge,
} from '../components/ui';

const ROLE_TONE = {
  OWNER: 'brand',
  ADMIN: 'info',
  MEMBER: 'success',
  VIEWER: 'neutral',
};

const ROLE_OPTIONS = [
  { value: 'VIEWER', label: 'VIEWER' },
  { value: 'MEMBER', label: 'MEMBER' },
  { value: 'ADMIN', label: 'ADMIN' },
  { value: 'OWNER', label: 'OWNER' },
];

export default function ProjectDetailPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [tab, setTab] = useState('overview');
  const [project, setProject] = useState(null);
  const [summary, setSummary] = useState(null);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', defaultBranch: 'main' });
  const [editBusy, setEditBusy] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [memberForm, setMemberForm] = useState({ userId: '', role: 'MEMBER' });
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberError, setMemberError] = useState('');

  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);

  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [unlinkBusy, setUnlinkBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [projRes, memRes, sumRes] = await Promise.all([
        projectsApi.get(projectId),
        projectsApi.listMembers(projectId),
        observabilityApi.summary(projectId),
      ]);
      const p = projRes?.data?.project || null;
      setProject(p);
      if (p) {
        setEditForm({ name: p.name, defaultBranch: p.defaultBranch || 'main' });
      }
      setMembers(memRes?.data?.members || []);
      setSummary(sumRes?.data?.summary || null);
    } catch (err) {
      setError(err?.message || 'Unable to load project details.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const myRole = project?.myRole;
  const canAdmin = myRole === 'ADMIN' || myRole === 'OWNER';
  const isCanonicalOwner = project && user && project.userId === user.id;

  const flash = (msg) => {
    setActionMsg(msg);
    setTimeout(() => setActionMsg(''), 3500);
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    setEditBusy(true);
    setError('');
    try {
      const res = await projectsApi.update(projectId, {
        name: editForm.name.trim(),
        defaultBranch: editForm.defaultBranch.trim(),
      });
      setProject(res?.data?.project ? { ...res.data.project, myRole } : project);
      setEditOpen(false);
      flash('Project updated.');
    } catch (err) {
      setError(err?.message || 'Failed to update project.');
    } finally {
      setEditBusy(false);
    }
  };

  const handleDelete = async () => {
    setDeleteBusy(true);
    try {
      await projectsApi.remove(projectId);
      navigate('/projects', { replace: true });
    } catch (err) {
      setError(err?.message || 'Failed to delete project.');
      setDeleteOpen(false);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleAddMember = async (e) => {
    e.preventDefault();
    setMemberError('');
    setMemberBusy(true);
    try {
      await projectsApi.addMember(projectId, {
        userId: memberForm.userId.trim(),
        role: memberForm.role,
      });
      setAddMemberOpen(false);
      setMemberForm({ userId: '', role: 'MEMBER' });
      await loadAll();
      flash('Member added.');
    } catch (err) {
      setMemberError(err?.message || 'Failed to add member.');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleRoleChange = async (memberId, nextRole) => {
    setError('');
    try {
      await projectsApi.updateMemberRole(projectId, memberId, nextRole);
      await loadAll();
      flash('Member role updated.');
    } catch (err) {
      setError(err?.message || 'Failed to update member role.');
    }
  };

  const handleRemoveMember = async (memberId) => {
    setError('');
    try {
      await projectsApi.removeMember(projectId, memberId);
      await loadAll();
      flash('Member removed.');
    } catch (err) {
      setError(err?.message || 'Failed to remove member.');
    }
  };

  const handleTransferOwnership = async () => {
    if (!transferTarget) return;
    setTransferBusy(true);
    setError('');
    try {
      await projectsApi.transferOwnership(projectId, transferTarget);
      setTransferOpen(false);
      setTransferTarget('');
      await loadAll();
      flash('Ownership transferred.');
    } catch (err) {
      setError(err?.message || 'Failed to transfer ownership.');
    } finally {
      setTransferBusy(false);
    }
  };

  const handleUnlinkRepo = async () => {
    setUnlinkBusy(true);
    setError('');
    try {
      await projectsApi.unlinkRepository(projectId);
      setUnlinkOpen(false);
      await loadAll();
      flash('Repository unlinked.');
    } catch (err) {
      setError(err?.message || 'Failed to unlink repository.');
    } finally {
      setUnlinkBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl">
        <Card className="p-8">
          <LoadingState label="Loading project..." />
        </Card>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <ErrorBanner message={error || 'Project not found.'} onRetry={loadAll} />
        <Link to="/projects">
          <Button variant="secondary" size="sm">
            ← Back to Projects
          </Button>
        </Link>
      </div>
    );
  }

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'members', label: `Members (${members.length})` },
    { id: 'github', label: 'GitHub Repository' },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to="/projects"
            className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--brand)]"
          >
            ← All Projects
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              {project.name}
            </h1>
            <StatusBadge tone={ROLE_TONE[myRole] || 'neutral'}>
              {myRole}
            </StatusBadge>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {project.repoFullName || 'No repository linked'} · Default branch:{' '}
            <span className="text-[var(--text-primary)]">
              {project.defaultBranch}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canAdmin && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditOpen(true)}
            >
              Edit Project
            </Button>
          )}
          {myRole === 'OWNER' && (
            <Button
              variant="danger"
              size="sm"
              onClick={() => setDeleteOpen(true)}
            >
              Delete Project
            </Button>
          )}
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-[var(--radius-md)] border border-[var(--status-success)]/35 bg-[var(--status-success-soft)] px-4 py-2.5 text-sm text-[var(--status-success)]">
          {actionMsg}
        </div>
      )}
      {error && <ErrorBanner message={error} onRetry={loadAll} />}

      <div className="flex gap-1 border-b border-[var(--border-subtle)]">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              tab === t.id
                ? 'border-[var(--brand)] text-[var(--brand-highlight)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-5">
            <p className="text-xs text-[var(--text-secondary)]">Open Incidents</p>
            <p className="mt-1 text-2xl font-bold text-[var(--text-primary)]">
              {summary?.incidents?.OPEN?.total ?? 0}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Acknowledged: {summary?.incidents?.ACKNOWLEDGED?.total ?? 0}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs text-[var(--text-secondary)]">Environments</p>
            <p className="mt-1 text-2xl font-bold text-[var(--status-success)]">
              {summary?.environments?.HEALTHY ?? 0}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Unhealthy: {summary?.environments?.UNHEALTHY ?? 0} · Unknown:{' '}
              {summary?.environments?.UNKNOWN ?? 0}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs text-[var(--text-secondary)]">
              Deployments (7d)
            </p>
            <p className="mt-1 text-2xl font-bold text-[var(--text-primary)]">
              {summary
                ? Object.values(summary.recentDeployments || {}).reduce(
                    (a, b) => a + b,
                    0
                  )
                : 0}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Success: {summary?.recentDeployments?.SUCCESS ?? 0} · Failed:{' '}
              {summary?.recentDeployments?.FAILURE ?? 0}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs text-[var(--text-secondary)]">
              Executions (7d)
            </p>
            <p className="mt-1 text-2xl font-bold text-[var(--text-primary)]">
              {summary
                ? Object.values(summary.recentExecutions || {}).reduce(
                    (a, b) => a + b,
                    0
                  )
                : 0}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Success: {summary?.recentExecutions?.SUCCESS ?? 0} · Failed:{' '}
              {summary?.recentExecutions?.FAILURE ?? 0}
            </p>
          </Card>
        </div>
      )}

      {tab === 'members' && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Project Members
            </h2>
            <div className="flex gap-2">
              {isCanonicalOwner && members.length > 1 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setTransferOpen(true)}
                >
                  Transfer Ownership
                </Button>
              )}
              {canAdmin && (
                <Button size="sm" onClick={() => setAddMemberOpen(true)}>
                  + Add Member
                </Button>
              )}
            </div>
          </div>

          <DataTable
            rowKey="id"
            rows={members}
            emptyState={
              <EmptyState
                icon={<UserIcon className="h-5 w-5" />}
                title="No members found"
              />
            }
            columns={[
              {
                key: 'user',
                header: 'Member',
                render: (m) => (
                  <div>
                    <p className="font-medium text-[var(--text-primary)]">
                      {m.user?.name || 'Unnamed User'}
                      {m.userId === project.userId && (
                        <span className="ml-2 text-[10px] font-semibold uppercase text-[var(--brand)]">
                          Canonical Owner
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {m.user?.email}
                    </p>
                  </div>
                ),
              },
              {
                key: 'role',
                header: 'Role',
                render: (m) =>
                  canAdmin && m.userId !== project.userId ? (
                    <FilterDropdown
                      label={`Role for ${m.user?.email}`}
                      value={m.role}
                      options={ROLE_OPTIONS}
                      onChange={(val) => handleRoleChange(m.id, val)}
                    />
                  ) : (
                    <StatusBadge tone={ROLE_TONE[m.role] || 'neutral'}>
                      {m.role}
                    </StatusBadge>
                  ),
              },
              {
                key: 'actions',
                header: 'Actions',
                className: 'text-right',
                cellClassName: 'text-right',
                render: (m) =>
                  canAdmin && m.userId !== project.userId ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => handleRemoveMember(m.id)}
                    >
                      Remove
                    </Button>
                  ) : (
                    <span className="text-xs text-[var(--text-muted)]">—</span>
                  ),
              },
            ]}
          />
        </Card>
      )}

      {tab === 'github' && (
        <Card className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-card-elevated)] text-[var(--text-primary)]">
                <GitBranchIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  {project.repoFullName || 'No repository linked'}
                </h2>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  GitHub Repo ID:{' '}
                  <span className="font-mono text-[var(--text-primary)]">
                    {project.githubRepoId || '—'}
                  </span>{' '}
                  · Branch:{' '}
                  <span className="text-[var(--text-primary)]">
                    {project.defaultBranch}
                  </span>
                </p>
                <p className="mt-2 text-xs text-[var(--text-muted)]">
                  Installation-verified repository linking is managed from the
                  GitHub page once GitHub App credentials are configured.
                </p>
              </div>
            </div>
            {canAdmin && project.githubRepoId && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => setUnlinkOpen(true)}
              >
                Unlink Repository
              </Button>
            )}
          </div>
        </Card>
      )}

      <FormModal
        open={editOpen}
        title="Edit Project"
        submitLabel="Save Changes"
        submitting={editBusy}
        onSubmit={handleUpdate}
        onClose={() => setEditOpen(false)}
      >
        <Input
          id="edit-proj-name"
          label="Project name"
          value={editForm.name}
          onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
        <Input
          id="edit-proj-branch"
          label="Default branch"
          value={editForm.defaultBranch}
          onChange={(e) =>
            setEditForm((f) => ({ ...f, defaultBranch: e.target.value }))
          }
          required
        />
      </FormModal>

      <ConfirmationModal
        open={deleteOpen}
        title="Delete Project"
        message={`Permanently delete "${project.name}" and its associated project records? This cannot be undone.`}
        confirmLabel="Delete Project"
        loading={deleteBusy}
        onConfirm={handleDelete}
        onClose={() => setDeleteOpen(false)}
      />

      <FormModal
        open={addMemberOpen}
        title="Add Project Member"
        submitLabel="Add Member"
        submitting={memberBusy}
        onSubmit={handleAddMember}
        onClose={() => {
          setAddMemberOpen(false);
          setMemberError('');
        }}
      >
        {memberError && <ErrorBanner message={memberError} />}
        <Input
          id="add-member-uid"
          label="User ID (UUID)"
          placeholder="e.g. 550e8400-e29b-41d4-a716-446655440000"
          value={memberForm.userId}
          onChange={(e) =>
            setMemberForm((f) => ({ ...f, userId: e.target.value }))
          }
          required
        />
        <div className="space-y-1.5">
          <label
            htmlFor="add-member-role"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Role
          </label>
          <FilterDropdown
            label="Member role"
            value={memberForm.role}
            options={ROLE_OPTIONS}
            onChange={(val) => setMemberForm((f) => ({ ...f, role: val }))}
            className="w-full"
          />
        </div>
      </FormModal>

      <FormModal
        open={transferOpen}
        title="Transfer Ownership"
        submitLabel="Transfer Ownership"
        submitting={transferBusy}
        onSubmit={(e) => {
          e.preventDefault();
          handleTransferOwnership();
        }}
        onClose={() => setTransferOpen(false)}
      >
        <p className="text-sm text-[var(--text-secondary)]">
          Select a project member to become the new canonical owner. Your role
          will be updated to ADMIN.
        </p>
        <FilterDropdown
          label="Select new owner"
          value={transferTarget}
          onChange={setTransferTarget}
          className="w-full"
          options={[
            { value: '', label: 'Select a member...' },
            ...members
              .filter((m) => m.userId !== project.userId)
              .map((m) => ({
                value: m.userId,
                label: `${m.user?.name || m.user?.email} (${m.role})`,
              })),
          ]}
        />
      </FormModal>

      <ConfirmationModal
        open={unlinkOpen}
        title="Unlink GitHub Repository"
        message="Unlink the GitHub repository from this project? Historical pipeline and deployment records are preserved."
        confirmLabel="Unlink"
        loading={unlinkBusy}
        onConfirm={handleUnlinkRepo}
        onClose={() => setUnlinkOpen(false)}
      />
    </div>
  );
}
