import { useCallback, useEffect, useState } from 'react';
import { applicationsApi, deploymentsApi } from '../services/apiClient';
import { useSelectedProject } from '../hooks/useSelectedProject';
import {
  NoProjectSelected,
  ProjectSelector,
} from '../components/ProjectSelector';
import { RocketIcon, BoltIcon, AlertTriangleIcon, ShieldCheckIcon } from '../components/Icons';
import {
  Button,
  Card,
  DataTable,
  DonutChart,
  EmptyState,
  ErrorBanner,
  FilterDropdown,
  FormModal,
  Input,
  LoadingState,
  MetricCard,
  Pagination,
  StatusBadge,
  StatusBarList,
} from '../components/ui';

const DEP_TONE = {
  PENDING: 'warning',
  IN_PROGRESS: 'info',
  SUCCESS: 'success',
  FAILURE: 'danger',
  ROLLED_BACK: 'neutral',
};

export default function DeploymentsPage() {
  const {
    projects,
    projectId,
    setProjectId,
    myRole,
    canMember,
    canAdmin,
    loading: projLoading,
  } = useSelectedProject();

  const [deployments, setDeployments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [apps, setApps] = useState([]);
  const [envs, setEnvs] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    applicationId: '',
    environmentId: '',
    environment: '',
    version: '',
    commitSha: '',
  });
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState('');

  const [rollbackTarget, setRollbackTarget] = useState(null);
  const [rollbackReason, setRollbackReason] = useState('');
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const [rollbackErr, setRollbackErr] = useState('');

  const loadDeployments = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError('');
    try {
      const res = await deploymentsApi.list(projectId, {
        page,
        limit: 15,
        status: statusFilter,
      });
      setDeployments(res?.data?.deployments || []);
      setPagination(res?.data?.pagination || { page: 1, totalPages: 1 });
    } catch (err) {
      setError(err?.message || 'Unable to load deployments.');
    } finally {
      setLoading(false);
    }
  }, [projectId, page, statusFilter]);

  useEffect(() => {
    loadDeployments();
  }, [loadDeployments]);

  useEffect(() => {
    if (!projectId || !createOpen) return;
    applicationsApi
      .list(projectId)
      .then((res) => setApps(res?.data?.applications || []))
      .catch(() => setApps([]));
  }, [projectId, createOpen]);

  useEffect(() => {
    if (!projectId || !createForm.applicationId) {
      setEnvs([]);
      return;
    }
    applicationsApi
      .listEnvironments(projectId, createForm.applicationId)
      .then((res) => setEnvs(res?.data?.environments || []))
      .catch(() => setEnvs([]));
  }, [projectId, createForm.applicationId]);

  const flash = (text) => {
    setMsg(text);
    setTimeout(() => setMsg(''), 3500);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreateErr('');
    setCreateBusy(true);
    try {
      const body = {};
      if (createForm.applicationId) body.applicationId = createForm.applicationId;
      if (createForm.environmentId) body.environmentId = createForm.environmentId;
      else if (createForm.environment.trim())
        body.environment = createForm.environment.trim();
      if (createForm.version.trim()) body.version = createForm.version.trim();
      if (createForm.commitSha.trim())
        body.commitSha = createForm.commitSha.trim();
      await deploymentsApi.create(projectId, body);
      setCreateOpen(false);
      setCreateForm({
        applicationId: '',
        environmentId: '',
        environment: '',
        version: '',
        commitSha: '',
      });
      await loadDeployments();
      flash('Deployment recorded (PENDING).');
    } catch (err) {
      setCreateErr(err?.message || 'Failed to create deployment.');
    } finally {
      setCreateBusy(false);
    }
  };

  const handleTransition = async (deploymentId, nextStatus) => {
    setError('');
    try {
      await deploymentsApi.updateStatus(projectId, deploymentId, nextStatus);
      await loadDeployments();
      flash(`Deployment marked ${nextStatus}.`);
    } catch (err) {
      setError(err?.message || 'Failed to update deployment status.');
    }
  };

  const handleRollback = async (e) => {
    e.preventDefault();
    if (!rollbackTarget) return;
    setRollbackErr('');
    setRollbackBusy(true);
    try {
      await deploymentsApi.rollback(
        projectId,
        rollbackTarget.id,
        rollbackReason.trim()
      );
      setRollbackTarget(null);
      setRollbackReason('');
      await loadDeployments();
      flash('Rollback request created (PENDING).');
    } catch (err) {
      setRollbackErr(err?.message || 'Failed to create rollback request.');
    } finally {
      setRollbackBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Deployments
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Track external deployments, status transitions, and rollback requests.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ProjectSelector
            projects={projects}
            projectId={projectId}
            onChange={(id) => {
              setProjectId(id);
              setPage(1);
            }}
            myRole={myRole}
          />
          {projectId && canMember && (
            <Button onClick={() => setCreateOpen(true)}>+ Record Deployment</Button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadDeployments} />}
      {msg && (
        <div className="rounded-[var(--radius-md)] border border-[var(--status-success)]/35 bg-[var(--status-success-soft)] px-4 py-2.5 text-sm text-[var(--status-success)]">
          {msg}
        </div>
      )}

      {projLoading ? (
        <Card className="p-8">
          <LoadingState label="Loading projects..." />
        </Card>
      ) : !projectId ? (
        <NoProjectSelected sectionName="Deployments" />
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Deployments"
              value={deployments.length}
              subtext="Current page"
              icon={RocketIcon}
              tone="purple"
            />
            <MetricCard
              label="Succeeded"
              value={deployments.filter((d) => d.status === 'SUCCESS').length}
              subtext="Completed cleanly"
              icon={ShieldCheckIcon}
              tone="success"
            />
            <MetricCard
              label="In Progress / Pending"
              value={
                deployments.filter(
                  (d) => d.status === 'IN_PROGRESS' || d.status === 'PENDING'
                ).length
              }
              subtext="Active rollouts"
              icon={BoltIcon}
              tone="info"
            />
            <MetricCard
              label="Failed"
              value={deployments.filter((d) => d.status === 'FAILURE').length}
              subtext="Triggers auto-incidents"
              icon={AlertTriangleIcon}
              tone="danger"
            />
          </div>

          <div className="grid gap-6 xl:grid-cols-12">
            <Card className="overflow-hidden xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Deployment History
            </h2>
            <FilterDropdown
              label="Filter deployments by status"
              value={statusFilter}
              onChange={(val) => {
                setStatusFilter(val);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Statuses' },
                { value: 'PENDING', label: 'Pending' },
                { value: 'IN_PROGRESS', label: 'In Progress' },
                { value: 'SUCCESS', label: 'Success' },
                { value: 'FAILURE', label: 'Failure' },
                { value: 'ROLLED_BACK', label: 'Rolled Back' },
              ]}
            />
          </div>

          {loading ? (
            <LoadingState label="Loading deployments..." />
          ) : (
            <div className="px-2 pb-4">
              <DataTable
                rowKey="id"
                rows={deployments}
                emptyState={
                  <div className="p-6">
                    <EmptyState
                      icon={<RocketIcon className="h-5 w-5" />}
                      title="No deployments recorded"
                      description="Record external deployment events and track their lifecycle here."
                    />
                  </div>
                }
                columns={[
                  {
                    key: 'env',
                    header: 'Environment',
                    render: (d) => (
                      <div>
                        <p className="font-medium text-[var(--text-primary)]">
                          {d.environment}
                          {d.rollbackOfId && (
                            <span className="ml-2 text-[10px] font-semibold uppercase text-[var(--brand)]">
                              Rollback
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-[var(--text-muted)]">
                          {d.application?.name || 'Legacy / Unlinked'}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'version',
                    header: 'Version / Commit',
                    render: (d) => (
                      <div className="text-xs">
                        <p className="text-[var(--text-primary)]">
                          {d.version || '—'}
                        </p>
                        <p className="font-mono text-[var(--text-muted)]">
                          {d.commitSha ? d.commitSha.slice(0, 7) : '—'}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (d) => (
                      <StatusBadge tone={DEP_TONE[d.status] || 'neutral'} dot>
                        {d.status}
                      </StatusBadge>
                    ),
                  },
                  {
                    key: 'created',
                    header: 'Created',
                    render: (d) => (
                      <span className="text-xs text-[var(--text-muted)]">
                        {new Date(d.createdAt).toLocaleString()}
                      </span>
                    ),
                  },
                  {
                    key: 'actions',
                    header: 'Actions',
                    className: 'text-right',
                    cellClassName: 'text-right',
                    render: (d) => (
                      <div className="flex justify-end gap-2">
                        {canMember && d.status === 'PENDING' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleTransition(d.id, 'IN_PROGRESS')}
                          >
                            Start
                          </Button>
                        )}
                        {canMember && d.status === 'IN_PROGRESS' && (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleTransition(d.id, 'SUCCESS')}
                            >
                              Mark Success
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => handleTransition(d.id, 'FAILURE')}
                            >
                              Mark Failed
                            </Button>
                          </>
                        )}
                        {canAdmin && d.status === 'SUCCESS' && !d.rollbackOfId && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setRollbackTarget(d)}
                          >
                            Rollback
                          </Button>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
              <div className="px-3">
                <Pagination
                  page={pagination.page}
                  totalPages={pagination.totalPages}
                  onPageChange={setPage}
                />
              </div>
            </div>
          )}
            </Card>

            <Card className="p-5 xl:col-span-4">
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Status Breakdown
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Real counts for the currently loaded page
              </p>
              {(() => {
                const items = [
                  {
                    key: 'SUCCESS',
                    label: 'Success',
                    value: deployments.filter((d) => d.status === 'SUCCESS').length,
                    color: '#10B981',
                  },
                  {
                    key: 'IN_PROGRESS',
                    label: 'In Progress',
                    value: deployments.filter((d) => d.status === 'IN_PROGRESS').length,
                    color: '#3B82F6',
                  },
                  {
                    key: 'PENDING',
                    label: 'Pending',
                    value: deployments.filter((d) => d.status === 'PENDING').length,
                    color: '#F59E0B',
                  },
                  {
                    key: 'FAILURE',
                    label: 'Failed',
                    value: deployments.filter((d) => d.status === 'FAILURE').length,
                    color: '#EF4444',
                  },
                  {
                    key: 'ROLLED_BACK',
                    label: 'Rolled Back',
                    value: deployments.filter((d) => d.status === 'ROLLED_BACK').length,
                    color: '#6B7280',
                  },
                ];
                return (
                  <>
                    <div className="my-5 flex justify-center">
                      <DonutChart
                        segments={items}
                        total={deployments.length}
                        centerLabel="Shown"
                        size={148}
                        strokeWidth={14}
                      />
                    </div>
                    <StatusBarList items={items.slice(0, 4)} />
                  </>
                );
              })()}
            </Card>
          </div>
        </div>
      )}

      <FormModal
        open={createOpen}
        title="Record Deployment"
        submitLabel="Create Deployment"
        submitting={createBusy}
        onSubmit={handleCreate}
        onClose={() => {
          setCreateOpen(false);
          setCreateErr('');
        }}
      >
        {createErr && <ErrorBanner message={createErr} />}
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Application (optional)
          </label>
          <FilterDropdown
            label="Application"
            value={createForm.applicationId}
            onChange={(val) =>
              setCreateForm((f) => ({
                ...f,
                applicationId: val,
                environmentId: '',
              }))
            }
            className="w-full"
            options={[
              { value: '', label: 'None (legacy environment name)' },
              ...apps.map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
        </div>
        {createForm.applicationId ? (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Environment
            </label>
            <FilterDropdown
              label="Environment"
              value={createForm.environmentId}
              onChange={(val) =>
                setCreateForm((f) => ({ ...f, environmentId: val }))
              }
              className="w-full"
              options={[
                { value: '', label: 'Select environment...' },
                ...envs
                  .filter((e) => e.isActive)
                  .map((e) => ({ value: e.id, label: `${e.name} (${e.type})` })),
              ]}
            />
          </div>
        ) : (
          <Input
            id="dep-env-name"
            label="Environment name"
            placeholder="production"
            value={createForm.environment}
            onChange={(e) =>
              setCreateForm((f) => ({ ...f, environment: e.target.value }))
            }
            required
          />
        )}
        <Input
          id="dep-version"
          label="Version (optional)"
          placeholder="v1.4.2"
          value={createForm.version}
          onChange={(e) =>
            setCreateForm((f) => ({ ...f, version: e.target.value }))
          }
        />
        <Input
          id="dep-sha"
          label="Commit SHA (optional)"
          placeholder="abc1234"
          value={createForm.commitSha}
          onChange={(e) =>
            setCreateForm((f) => ({ ...f, commitSha: e.target.value }))
          }
        />
      </FormModal>

      <FormModal
        open={Boolean(rollbackTarget)}
        title="Request Rollback"
        submitLabel="Create Rollback Request"
        submitting={rollbackBusy}
        onSubmit={handleRollback}
        onClose={() => {
          setRollbackTarget(null);
          setRollbackReason('');
          setRollbackErr('');
        }}
      >
        {rollbackErr && <ErrorBanner message={rollbackErr} />}
        <p className="text-xs text-[var(--text-secondary)]">
          Creates a PENDING rollback tracking record linked to this deployment.
          The original deployment remains SUCCESS until the rollback record
          transitions to SUCCESS. No external rollback script is executed.
        </p>
        <Input
          id="rb-reason"
          label="Rollback reason"
          placeholder="e.g. Elevated 503 error rate after release"
          value={rollbackReason}
          onChange={(e) => setRollbackReason(e.target.value)}
          required
        />
      </FormModal>
    </div>
  );
}
