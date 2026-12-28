import { useCallback, useEffect, useState } from 'react';
import { incidentsApi, observabilityApi } from '../services/apiClient';
import { useSelectedProject } from '../hooks/useSelectedProject';
import { useSocket } from '../context/SocketContext';
import {
  NoProjectSelected,
  ProjectSelector,
} from '../components/ProjectSelector';
import { AlertTriangleIcon, BoltIcon, ShieldCheckIcon } from '../components/Icons';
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
  Modal,
  Pagination,
  StatusBadge,
} from '../components/ui';

const SEV_TONE = {
  CRITICAL: 'danger',
  HIGH: 'brand',
  MEDIUM: 'warning',
  LOW: 'neutral',
};

const STATUS_TONE = {
  OPEN: 'danger',
  ACKNOWLEDGED: 'warning',
  RESOLVED: 'success',
};

export default function IncidentsPage() {
  const {
    projects,
    projectId,
    setProjectId,
    myRole,
    canMember,
    loading: projLoading,
  } = useSelectedProject();
  const { joinProject, leaveProject, subscribe } = useSocket();

  const [incidents, setIncidents] = useState([]);
  const [summary, setSummary] = useState(null);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    title: '',
    description: '',
    severity: 'MEDIUM',
  });
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState('');

  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [resolveBusy, setResolveBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError('');
    try {
      const [listRes, sumRes] = await Promise.all([
        incidentsApi.list(projectId, {
          page,
          limit: 15,
          status: statusFilter,
          severity: severityFilter,
        }),
        observabilityApi.summary(projectId),
      ]);
      setIncidents(listRes?.data?.incidents || []);
      setPagination(listRes?.data?.pagination || { page: 1, totalPages: 1 });
      setSummary(sumRes?.data?.summary || null);
    } catch (err) {
      setError(err?.message || 'Unable to load incidents.');
    } finally {
      setLoading(false);
    }
  }, [projectId, page, statusFilter, severityFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!projectId) return undefined;
    joinProject(projectId);
    const reload = (evt) => {
      if (evt?.projectId === projectId) loadData();
    };
    const offs = [
      subscribe('incident:created', reload),
      subscribe('incident:updated', reload),
      subscribe('incident:acknowledged', reload),
      subscribe('incident:resolved', reload),
    ];
    return () => {
      offs.forEach((off) => off());
      leaveProject(projectId);
    };
  }, [projectId, joinProject, leaveProject, subscribe, loadData]);

  const flash = (text) => {
    setMsg(text);
    setTimeout(() => setMsg(''), 3500);
  };

  const openDetail = async (incidentId) => {
    setDetailLoading(true);
    try {
      const res = await incidentsApi.get(projectId, incidentId);
      setDetail(res?.data?.incident || null);
    } catch (err) {
      setError(err?.message || 'Unable to load incident timeline.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreateErr('');
    setCreateBusy(true);
    try {
      await incidentsApi.create(projectId, {
        title: createForm.title.trim(),
        description: createForm.description.trim() || undefined,
        severity: createForm.severity,
      });
      setCreateOpen(false);
      setCreateForm({ title: '', description: '', severity: 'MEDIUM' });
      await loadData();
      flash('Incident created.');
    } catch (err) {
      setCreateErr(err?.message || 'Failed to create incident.');
    } finally {
      setCreateBusy(false);
    }
  };

  const handleAck = async (incidentId) => {
    setError('');
    try {
      const res = await incidentsApi.acknowledge(projectId, incidentId);
      if (detail?.id === incidentId) setDetail(res?.data?.incident || detail);
      await loadData();
      flash('Incident acknowledged.');
    } catch (err) {
      setError(err?.message || 'Failed to acknowledge incident.');
    }
  };

  const handleResolve = async (e) => {
    e.preventDefault();
    if (!resolveTarget) return;
    setResolveBusy(true);
    setError('');
    try {
      const res = await incidentsApi.resolve(
        projectId,
        resolveTarget.id,
        resolutionSummary.trim() || undefined
      );
      if (detail?.id === resolveTarget.id) setDetail(res?.data?.incident || detail);
      setResolveTarget(null);
      setResolutionSummary('');
      await loadData();
      flash('Incident resolved.');
    } catch (err) {
      setError(err?.message || 'Failed to resolve incident.');
    } finally {
      setResolveBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Incidents &amp; Observability
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Triage open incidents, review timelines, and track 7-day project health.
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
            <Button onClick={() => setCreateOpen(true)}>+ Report Incident</Button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}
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
        <NoProjectSelected sectionName="Incidents" />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Open Incidents"
              value={summary?.incidents?.OPEN?.total ?? 0}
              subtext={`Critical: ${summary?.incidents?.OPEN?.bySeverity?.CRITICAL ?? 0} · High: ${summary?.incidents?.OPEN?.bySeverity?.HIGH ?? 0}`}
              icon={AlertTriangleIcon}
              tone="danger"
            />
            <MetricCard
              label="Acknowledged"
              value={summary?.incidents?.ACKNOWLEDGED?.total ?? 0}
              subtext="Currently being triaged"
              icon={BoltIcon}
              tone="brand"
            />
            <MetricCard
              label="Healthy Envs"
              value={summary?.environments?.HEALTHY ?? 0}
              subtext={`Unhealthy: ${summary?.environments?.UNHEALTHY ?? 0} · Unknown: ${summary?.environments?.UNKNOWN ?? 0}`}
              icon={ShieldCheckIcon}
              tone="success"
            />
            <MetricCard
              label="Failures (7d)"
              value={
                (summary?.recentDeployments?.FAILURE ?? 0) +
                (summary?.recentExecutions?.FAILURE ?? 0)
              }
              subtext={`Deploys: ${summary?.recentDeployments?.FAILURE ?? 0} · Runs: ${summary?.recentExecutions?.FAILURE ?? 0}`}
              icon={AlertTriangleIcon}
              tone="purple"
            />
          </div>

          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-6">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Incident Overview
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Real 7-day open, acknowledged, and resolved counts
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-6">
                <DonutChart
                  size={104}
                  strokeWidth={11}
                  centerLabel="Active"
                  total={
                    (summary?.incidents?.OPEN?.total ?? 0) +
                    (summary?.incidents?.ACKNOWLEDGED?.total ?? 0)
                  }
                  segments={[
                    {
                      key: 'open',
                      label: 'Open',
                      value: summary?.incidents?.OPEN?.total ?? 0,
                      color: '#EF4444',
                    },
                    {
                      key: 'ack',
                      label: 'Acknowledged',
                      value: summary?.incidents?.ACKNOWLEDGED?.total ?? 0,
                      color: '#F97316',
                    },
                    {
                      key: 'healthy',
                      label: 'Healthy Envs',
                      value: summary?.environments?.HEALTHY ?? 0,
                      color: '#10B981',
                    },
                  ]}
                />
                <div className="space-y-1.5 text-xs">
                  <p className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" />
                    Open: <strong className="text-[var(--text-primary)]">{summary?.incidents?.OPEN?.total ?? 0}</strong>
                  </p>
                  <p className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#F97316]" />
                    Acknowledged: <strong className="text-[var(--text-primary)]">{summary?.incidents?.ACKNOWLEDGED?.total ?? 0}</strong>
                  </p>
                  <p className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#10B981]" />
                    Healthy Envs: <strong className="text-[var(--text-primary)]">{summary?.environments?.HEALTHY ?? 0}</strong>
                  </p>
                </div>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Incidents
              </h2>
              <div className="flex flex-wrap gap-2">
                <FilterDropdown
                  label="Filter by status"
                  value={statusFilter}
                  onChange={(val) => {
                    setStatusFilter(val);
                    setPage(1);
                  }}
                  options={[
                    { value: 'ALL', label: 'All Statuses' },
                    { value: 'OPEN', label: 'Open' },
                    { value: 'ACKNOWLEDGED', label: 'Acknowledged' },
                    { value: 'RESOLVED', label: 'Resolved' },
                  ]}
                />
                <FilterDropdown
                  label="Filter by severity"
                  value={severityFilter}
                  onChange={(val) => {
                    setSeverityFilter(val);
                    setPage(1);
                  }}
                  options={[
                    { value: 'ALL', label: 'All Severities' },
                    { value: 'CRITICAL', label: 'Critical' },
                    { value: 'HIGH', label: 'High' },
                    { value: 'MEDIUM', label: 'Medium' },
                    { value: 'LOW', label: 'Low' },
                  ]}
                />
              </div>
            </div>

            {loading ? (
              <LoadingState label="Loading incidents..." />
            ) : (
              <div className="px-2 pb-4">
                <DataTable
                  rowKey="id"
                  rows={incidents}
                  emptyState={
                    <div className="p-6">
                      <EmptyState
                        icon={<AlertTriangleIcon className="h-5 w-5" />}
                        title="No incidents found"
                        description="Manual and automated incidents (health check, deployment, and pipeline failures) appear here."
                      />
                    </div>
                  }
                  columns={[
                    {
                      key: 'title',
                      header: 'Incident',
                      render: (inc) => (
                        <button
                          type="button"
                          onClick={() => openDetail(inc.id)}
                          className="text-left font-medium text-[var(--text-primary)] hover:text-[var(--brand-highlight)]"
                        >
                          {inc.title}
                          <span className="block text-xs font-normal text-[var(--text-muted)]">
                            {inc.source} · {new Date(inc.createdAt).toLocaleString()}
                          </span>
                        </button>
                      ),
                    },
                    {
                      key: 'severity',
                      header: 'Severity',
                      render: (inc) => (
                        <StatusBadge tone={SEV_TONE[inc.severity] || 'neutral'}>
                          {inc.severity}
                        </StatusBadge>
                      ),
                    },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (inc) => (
                        <StatusBadge tone={STATUS_TONE[inc.status] || 'neutral'} dot>
                          {inc.status}
                        </StatusBadge>
                      ),
                    },
                    {
                      key: 'actions',
                      header: 'Actions',
                      className: 'text-right',
                      cellClassName: 'text-right',
                      render: (inc) => (
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openDetail(inc.id)}
                          >
                            Timeline
                          </Button>
                          {canMember && inc.status === 'OPEN' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleAck(inc.id)}
                            >
                              Acknowledge
                            </Button>
                          )}
                          {canMember && inc.status !== 'RESOLVED' && (
                            <Button
                              size="sm"
                              onClick={() => setResolveTarget(inc)}
                            >
                              Resolve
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
        </>
      )}

      <FormModal
        open={createOpen}
        title="Report Incident"
        submitLabel="Create Incident"
        submitting={createBusy}
        onSubmit={handleCreate}
        onClose={() => {
          setCreateOpen(false);
          setCreateErr('');
        }}
      >
        {createErr && <ErrorBanner message={createErr} />}
        <Input
          id="inc-title"
          label="Title"
          placeholder="e.g. Production API latency spike"
          value={createForm.title}
          onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
          required
        />
        <Input
          id="inc-desc"
          label="Description (optional)"
          placeholder="Observed details and scope"
          value={createForm.description}
          onChange={(e) =>
            setCreateForm((f) => ({ ...f, description: e.target.value }))
          }
        />
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Severity
          </label>
          <FilterDropdown
            label="Severity"
            value={createForm.severity}
            onChange={(val) => setCreateForm((f) => ({ ...f, severity: val }))}
            className="w-full"
            options={[
              { value: 'LOW', label: 'LOW' },
              { value: 'MEDIUM', label: 'MEDIUM' },
              { value: 'HIGH', label: 'HIGH' },
              { value: 'CRITICAL', label: 'CRITICAL' },
            ]}
          />
        </div>
      </FormModal>

      <Modal
        open={Boolean(detail) || detailLoading}
        title={detail?.title || 'Incident Details'}
        onClose={() => setDetail(null)}
      >
        {detailLoading ? (
          <LoadingState label="Loading timeline..." />
        ) : (
          detail && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <StatusBadge tone={SEV_TONE[detail.severity] || 'neutral'}>
                  {detail.severity}
                </StatusBadge>
                <StatusBadge tone={STATUS_TONE[detail.status] || 'neutral'} dot>
                  {detail.status}
                </StatusBadge>
                <StatusBadge tone="neutral">{detail.source}</StatusBadge>
              </div>
              {detail.description && (
                <p className="text-sm text-[var(--text-secondary)]">
                  {detail.description}
                </p>
              )}
              {detail.resolutionSummary && (
                <div className="rounded-[var(--radius-sm)] border border-[var(--status-success)]/30 bg-[var(--status-success-soft)] p-3 text-xs text-[var(--status-success)]">
                  <strong>Resolution:</strong> {detail.resolutionSummary}
                </div>
              )}
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Chronological Timeline
                </h3>
                <ol className="space-y-2 border-l border-[var(--border-default)] pl-4">
                  {(detail.events || []).map((evt) => (
                    <li key={evt.id} className="text-xs">
                      <p className="font-semibold text-[var(--text-primary)]">
                        {evt.type}
                      </p>
                      <p className="text-[var(--text-secondary)]">
                        {evt.message}
                      </p>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        {evt.actor?.name || 'System'} ·{' '}
                        {new Date(evt.createdAt).toLocaleString()}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )
        )}
      </Modal>

      <FormModal
        open={Boolean(resolveTarget)}
        title="Resolve Incident"
        submitLabel="Resolve Incident"
        submitting={resolveBusy}
        onSubmit={handleResolve}
        onClose={() => {
          setResolveTarget(null);
          setResolutionSummary('');
        }}
      >
        <p className="text-xs text-[var(--text-secondary)]">
          RESOLVED is terminal — resolved incidents cannot be reopened.
        </p>
        <Input
          id="inc-resolution"
          label="Resolution summary (optional)"
          placeholder="e.g. Rolled back release and verified 200 responses"
          value={resolutionSummary}
          onChange={(e) => setResolutionSummary(e.target.value)}
        />
      </FormModal>
    </div>
  );
}
