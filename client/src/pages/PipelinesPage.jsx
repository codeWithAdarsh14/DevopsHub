import { useCallback, useEffect, useMemo, useState } from 'react';
import { pipelinesApi } from '../services/apiClient';
import { useSelectedProject } from '../hooks/useSelectedProject';
import { useSocket } from '../context/SocketContext';
import {
  NoProjectSelected,
  ProjectSelector,
} from '../components/ProjectSelector';
import { PipelineIcon } from '../components/Icons';
import {
  Button,
  Card,
  ConfirmationModal,
  DataTable,
  DonutChart,
  EmptyState,
  ErrorBanner,
  FilterDropdown,
  FormModal,
  Input,
  LoadingState,
  Pagination,
  StatusBadge,
  StatusBarList,
} from '../components/ui';

const EXEC_TONE = {
  SUCCESS: 'success',
  FAILURE: 'danger',
  CANCELLED: 'neutral',
  IN_PROGRESS: 'info',
  QUEUED: 'warning',
};

function formatDuration(ms) {
  if (ms === null || ms === undefined) return '—';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}

export default function PipelinesPage() {
  const {
    projects,
    projectId,
    setProjectId,
    myRole,
    canAdmin,
    loading: projLoading,
    error: projError,
  } = useSelectedProject();
  const { joinProject, leaveProject, subscribe } = useSocket();

  const [pipelines, setPipelines] = useState([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
  const [executions, setExecutions] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [execLoading, setExecLoading] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    workflowPath: '',
    githubWorkflowId: '',
    branch: '',
  });
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState('');

  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', branch: '', isActive: true });
  const [editBusy, setEditBusy] = useState(false);

  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);

  const loadPipelines = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError('');
    try {
      const res = await pipelinesApi.list(projectId);
      const list = res?.data?.pipelines || [];
      setPipelines(list);
      setSelectedPipelineId((prev) =>
        list.some((p) => p.id === prev) ? prev : list[0]?.id || ''
      );
    } catch (err) {
      setError(err?.message || 'Unable to load pipelines.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const loadExecutions = useCallback(async () => {
    if (!projectId || !selectedPipelineId) {
      setExecutions([]);
      return;
    }
    setExecLoading(true);
    try {
      const res = await pipelinesApi.listExecutions(
        projectId,
        selectedPipelineId,
        { page, limit: 15, status: statusFilter }
      );
      setExecutions(res?.data?.executions || []);
      setPagination(res?.data?.pagination || { page: 1, totalPages: 1 });
    } catch (err) {
      setError(err?.message || 'Unable to load executions.');
    } finally {
      setExecLoading(false);
    }
  }, [projectId, selectedPipelineId, page, statusFilter]);

  useEffect(() => {
    loadPipelines();
  }, [loadPipelines]);

  useEffect(() => {
    loadExecutions();
  }, [loadExecutions]);

  useEffect(() => {
    if (!projectId) return undefined;
    joinProject(projectId);
    const offExec = subscribe('pipeline:execution-updated', (evt) => {
      if (evt?.projectId === projectId && evt?.pipelineId === selectedPipelineId) {
        loadExecutions();
      }
    });
    return () => {
      offExec();
      leaveProject(projectId);
    };
  }, [projectId, selectedPipelineId, joinProject, leaveProject, subscribe, loadExecutions]);

  const execStats = useMemo(() => {
    const counts = {
      SUCCESS: 0,
      IN_PROGRESS: 0,
      FAILURE: 0,
      QUEUED: 0,
      CANCELLED: 0,
    };
    for (const e of executions) {
      if (counts[e.status] !== undefined) counts[e.status] += 1;
    }
    const avgMs = (() => {
      const valid = executions
        .map((e) => e.durationMs)
        .filter((d) => typeof d === 'number' && d > 0);
      if (valid.length === 0) return null;
      return Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
    })();
    return { counts, avgMs, total: executions.length };
  }, [executions]);

  const flash = (text) => {
    setMsg(text);
    setTimeout(() => setMsg(''), 3500);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreateErr('');
    if (!createForm.name.trim()) {
      setCreateErr('Pipeline name is required.');
      return;
    }
    if (!createForm.workflowPath.trim() && !createForm.githubWorkflowId.trim()) {
      setCreateErr('Provide either a workflow path or GitHub Workflow ID.');
      return;
    }
    setCreateBusy(true);
    try {
      const payload = { name: createForm.name.trim() };
      if (createForm.workflowPath.trim()) {
        payload.workflowPath = createForm.workflowPath.trim();
      } else {
        payload.githubWorkflowId = createForm.githubWorkflowId.trim();
      }
      if (createForm.branch.trim()) payload.branch = createForm.branch.trim();
      await pipelinesApi.create(projectId, payload);
      setCreateOpen(false);
      setCreateForm({ name: '', workflowPath: '', githubWorkflowId: '', branch: '' });
      await loadPipelines();
      flash('Pipeline created and verified against GitHub.');
    } catch (err) {
      setCreateErr(err?.message || 'Failed to create pipeline.');
    } finally {
      setCreateBusy(false);
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditBusy(true);
    setError('');
    try {
      await pipelinesApi.update(projectId, editTarget.id, {
        name: editForm.name.trim(),
        branch: editForm.branch.trim() || null,
        isActive: editForm.isActive,
      });
      setEditTarget(null);
      await loadPipelines();
      flash('Pipeline updated.');
    } catch (err) {
      setError(err?.message || 'Failed to update pipeline.');
    } finally {
      setEditBusy(false);
    }
  };

  const handleDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivateBusy(true);
    try {
      await pipelinesApi.deactivate(projectId, deactivateTarget.id);
      setDeactivateTarget(null);
      await loadPipelines();
      flash('Pipeline deactivated (execution history preserved).');
    } catch (err) {
      setError(err?.message || 'Failed to deactivate pipeline.');
    } finally {
      setDeactivateBusy(false);
    }
  };

  const statSegments = [
    { key: 'SUCCESS', label: 'Success', value: execStats.counts.SUCCESS, color: '#10B981' },
    { key: 'IN_PROGRESS', label: 'Running', value: execStats.counts.IN_PROGRESS, color: '#3B82F6' },
    { key: 'FAILURE', label: 'Failed', value: execStats.counts.FAILURE, color: '#EF4444' },
    { key: 'QUEUED', label: 'Queued', value: execStats.counts.QUEUED, color: '#F59E0B' },
    { key: 'CANCELLED', label: 'Cancelled', value: execStats.counts.CANCELLED, color: '#6B7280' },
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-[28px]">
            Pipelines
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Monitor your CI/CD pipelines and GitHub Actions execution history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <ProjectSelector
            projects={projects}
            projectId={projectId}
            onChange={(id) => {
              setProjectId(id);
              setPage(1);
            }}
            myRole={myRole}
          />
          <FilterDropdown
            label="Filter executions by status"
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All Statuses' },
              { value: 'QUEUED', label: 'Queued' },
              { value: 'IN_PROGRESS', label: 'In Progress' },
              { value: 'SUCCESS', label: 'Success' },
              { value: 'FAILURE', label: 'Failure' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
          />
          {projectId && canAdmin && (
            <Button onClick={() => setCreateOpen(true)}>+ New Pipeline</Button>
          )}
        </div>
      </div>

      {projError && <ErrorBanner message={projError} />}
      {error && <ErrorBanner message={error} onRetry={loadPipelines} />}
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
        <NoProjectSelected sectionName="Pipelines" />
      ) : (
        <div className="grid gap-6 xl:grid-cols-12">
          {/* Left: Pipeline & Execution Tables (Reference Image 3) */}
          <div className="min-w-0 space-y-5 xl:col-span-8">
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Configured Pipelines
                </h2>
                <Button size="sm" variant="secondary" onClick={loadPipelines}>
                  Refresh
                </Button>
              </div>
              {loading ? (
                <LoadingState label="Loading pipelines..." />
              ) : (
                <DataTable
                  rowKey="id"
                  rows={pipelines}
                  emptyState={
                    <div className="p-6">
                      <EmptyState
                        icon={<PipelineIcon className="h-5 w-5" />}
                        title="No pipelines registered"
                        description="Register a verified GitHub Actions workflow to track its runs here. Requires a linked repository and active GitHub App installation."
                      />
                    </div>
                  }
                  columns={[
                    {
                      key: 'name',
                      header: 'Pipeline',
                      render: (p) => (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPipelineId(p.id);
                            setPage(1);
                          }}
                          className={`text-left font-medium transition-colors ${
                            p.id === selectedPipelineId
                              ? 'text-[var(--brand-highlight)]'
                              : 'text-[var(--text-primary)] hover:text-[var(--brand)]'
                          }`}
                        >
                          {p.name}
                          <span className="block text-xs font-normal text-[var(--text-muted)]">
                            {p.workflowPath || `Workflow #${p.githubWorkflowId}`}
                          </span>
                        </button>
                      ),
                    },
                    {
                      key: 'branch',
                      header: 'Branch',
                      render: (p) => (
                        <span className="text-xs text-[var(--text-secondary)]">
                          {p.branch || 'Any'}
                        </span>
                      ),
                    },
                    {
                      key: 'status',
                      header: 'State',
                      render: (p) => (
                        <StatusBadge tone={p.isActive ? 'success' : 'neutral'} dot>
                          {p.isActive ? 'Active' : 'Inactive'}
                        </StatusBadge>
                      ),
                    },
                    {
                      key: 'actions',
                      header: 'Actions',
                      className: 'text-right',
                      cellClassName: 'text-right',
                      render: (p) =>
                        canAdmin ? (
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setEditTarget(p);
                                setEditForm({
                                  name: p.name,
                                  branch: p.branch || '',
                                  isActive: p.isActive,
                                });
                              }}
                            >
                              Edit
                            </Button>
                            {p.isActive && (
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => setDeactivateTarget(p)}
                              >
                                Deactivate
                              </Button>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)]">—</span>
                        ),
                    },
                  ]}
                />
              )}
            </Card>

            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                    Execution History
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    {pipelines.find((p) => p.id === selectedPipelineId)?.name ||
                      'Select a pipeline above'}
                  </p>
                </div>
              </div>

              {execLoading ? (
                <LoadingState label="Loading executions..." />
              ) : (
                <div className="px-2 pb-4">
                  <DataTable
                    rowKey="id"
                    rows={executions}
                    emptyState={
                      <div className="p-6">
                        <EmptyState
                          title="No executions found"
                          description="Workflow runs appear here automatically via GitHub Actions webhooks."
                        />
                      </div>
                    }
                    columns={[
                      {
                        key: 'run',
                        header: 'Run',
                        render: (e) => (
                          <div>
                            <span className="font-medium text-[var(--text-primary)]">
                              #{e.runNumber ?? '—'}
                            </span>
                            <span className="ml-2 text-xs text-[var(--text-muted)]">
                              attempt {e.runAttempt}
                            </span>
                          </div>
                        ),
                      },
                      {
                        key: 'branch',
                        header: 'Branch / Commit',
                        render: (e) => (
                          <div className="text-xs">
                            <p className="text-[var(--text-primary)]">
                              {e.branch || '—'}
                            </p>
                            <p className="font-mono text-[var(--text-muted)]">
                              {e.commitSha ? e.commitSha.slice(0, 7) : '—'}
                            </p>
                          </div>
                        ),
                      },
                      {
                        key: 'status',
                        header: 'Status',
                        render: (e) => (
                          <StatusBadge tone={EXEC_TONE[e.status] || 'neutral'}>
                            {e.status}
                          </StatusBadge>
                        ),
                      },
                      {
                        key: 'duration',
                        header: 'Duration',
                        render: (e) => (
                          <span className="text-xs text-[var(--text-secondary)]">
                            {formatDuration(e.durationMs)}
                          </span>
                        ),
                      },
                      {
                        key: 'startedAt',
                        header: 'Started At',
                        render: (e) => (
                          <span className="text-xs text-[var(--text-muted)]">
                            {e.startedAt
                              ? new Date(e.startedAt).toLocaleString()
                              : '—'}
                          </span>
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
          </div>

          {/* Right: Pipeline Statistics & Visualizations Panel (Reference Image 3) */}
          <div className="space-y-5 xl:col-span-4">
            <Card className="p-5">
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Execution Statistics
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Real counts for the currently loaded page
              </p>

              <div className="my-5 flex justify-center">
                <DonutChart
                  segments={statSegments}
                  total={execStats.total}
                  centerLabel="Runs Shown"
                  size={156}
                  strokeWidth={14}
                />
              </div>

              <StatusBarList items={statSegments.slice(0, 4)} />
            </Card>

            <Card className="p-5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Pipeline Summary
              </h3>
              <div className="mt-4 grid grid-cols-2 gap-3 text-center">
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <p className="text-[11px] text-[var(--text-muted)]">Active Pipelines</p>
                  <p className="mt-1 text-xl font-bold text-[var(--text-primary)]">
                    {pipelines.filter((p) => p.isActive).length}
                  </p>
                </div>
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <p className="text-[11px] text-[var(--text-muted)]">Avg Duration</p>
                  <p className="mt-1 text-xl font-bold text-[var(--brand-highlight)]">
                    {formatDuration(execStats.avgMs)}
                  </p>
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

      <FormModal
        open={createOpen}
        title="Register Pipeline"
        submitLabel="Create Pipeline"
        submitting={createBusy}
        onSubmit={handleCreate}
        onClose={() => {
          setCreateOpen(false);
          setCreateErr('');
        }}
      >
        {createErr && <ErrorBanner message={createErr} />}
        <p className="text-xs text-[var(--text-muted)]">
          Workflows are verified directly against GitHub. Requires the project
          repository to be linked via an active GitHub App installation.
        </p>
        <Input
          id="pipe-name"
          label="Pipeline name"
          placeholder="e.g. CI Build"
          value={createForm.name}
          onChange={(e) => setCreateForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
        <Input
          id="pipe-path"
          label="Workflow path"
          placeholder=".github/workflows/ci.yml"
          value={createForm.workflowPath}
          onChange={(e) =>
            setCreateForm((f) => ({ ...f, workflowPath: e.target.value }))
          }
        />
        <Input
          id="pipe-id"
          label="Or GitHub Workflow ID"
          placeholder="Optional numeric ID"
          value={createForm.githubWorkflowId}
          onChange={(e) =>
            setCreateForm((f) => ({ ...f, githubWorkflowId: e.target.value }))
          }
        />
        <Input
          id="pipe-branch"
          label="Branch filter (optional)"
          placeholder="main"
          value={createForm.branch}
          onChange={(e) =>
            setCreateForm((f) => ({ ...f, branch: e.target.value }))
          }
        />
      </FormModal>

      <FormModal
        open={Boolean(editTarget)}
        title="Edit Pipeline"
        submitLabel="Save Changes"
        submitting={editBusy}
        onSubmit={handleUpdate}
        onClose={() => setEditTarget(null)}
      >
        <Input
          id="edit-pipe-name"
          label="Pipeline name"
          value={editForm.name}
          onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
        <Input
          id="edit-pipe-branch"
          label="Branch filter (optional)"
          value={editForm.branch}
          onChange={(e) =>
            setEditForm((f) => ({ ...f, branch: e.target.value }))
          }
        />
        <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={editForm.isActive}
            onChange={(e) =>
              setEditForm((f) => ({ ...f, isActive: e.target.checked }))
            }
          />
          Pipeline active
        </label>
      </FormModal>

      <ConfirmationModal
        open={Boolean(deactivateTarget)}
        title="Deactivate Pipeline"
        message={`Deactivate "${deactivateTarget?.name}"? Execution history is preserved safely.`}
        confirmLabel="Deactivate"
        loading={deactivateBusy}
        onConfirm={handleDeactivate}
        onClose={() => setDeactivateTarget(null)}
      />
    </div>
  );
}
