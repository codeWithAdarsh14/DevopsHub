import { useCallback, useEffect, useState } from 'react';
import { applicationsApi } from '../services/apiClient';
import { useSelectedProject } from '../hooks/useSelectedProject';
import {
  NoProjectSelected,
  ProjectSelector,
} from '../components/ProjectSelector';
import { BoxIcon, BoltIcon, AlertTriangleIcon, ShieldCheckIcon } from '../components/Icons';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorBanner,
  FilterDropdown,
  FormModal,
  Input,
  LoadingState,
  MetricCard,
  StatusBadge,
} from '../components/ui';

const HEALTH_TONE = {
  HEALTHY: 'success',
  UNHEALTHY: 'danger',
  UNKNOWN: 'neutral',
};

export default function ApplicationsPage() {
  const {
    projects,
    projectId,
    setProjectId,
    myRole,
    canMember,
    canAdmin,
    loading: projLoading,
  } = useSelectedProject();

  const [apps, setApps] = useState([]);
  const [selectedAppId, setSelectedAppId] = useState('');
  const [envs, setEnvs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [envLoading, setEnvLoading] = useState(false);
  const [checkingId, setCheckingId] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [appModalOpen, setAppModalOpen] = useState(false);
  const [appForm, setAppForm] = useState({ name: '', slug: '', description: '' });
  const [appBusy, setAppBusy] = useState(false);
  const [appErr, setAppErr] = useState('');

  const [editApp, setEditApp] = useState(null);
  const [editAppForm, setEditAppForm] = useState({
    name: '',
    description: '',
    isActive: true,
  });

  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envForm, setEnvForm] = useState({
    name: '',
    type: 'PRODUCTION',
    url: '',
    healthCheckUrl: '',
  });
  const [envBusy, setEnvBusy] = useState(false);
  const [envErr, setEnvErr] = useState('');

  const loadApps = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError('');
    try {
      const res = await applicationsApi.list(projectId);
      const list = res?.data?.applications || [];
      setApps(list);
      setSelectedAppId((prev) =>
        list.some((a) => a.id === prev) ? prev : list[0]?.id || ''
      );
    } catch (err) {
      setError(err?.message || 'Unable to load applications.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const loadEnvs = useCallback(async () => {
    if (!projectId || !selectedAppId) {
      setEnvs([]);
      return;
    }
    setEnvLoading(true);
    try {
      const res = await applicationsApi.listEnvironments(projectId, selectedAppId);
      setEnvs(res?.data?.environments || []);
    } catch (err) {
      setError(err?.message || 'Unable to load environments.');
    } finally {
      setEnvLoading(false);
    }
  }, [projectId, selectedAppId]);

  useEffect(() => {
    loadApps();
  }, [loadApps]);

  useEffect(() => {
    loadEnvs();
  }, [loadEnvs]);

  const flash = (text) => {
    setMsg(text);
    setTimeout(() => setMsg(''), 3500);
  };

  const handleCreateApp = async (e) => {
    e.preventDefault();
    setAppErr('');
    setAppBusy(true);
    try {
      await applicationsApi.create(projectId, {
        name: appForm.name.trim(),
        slug: appForm.slug.trim().toLowerCase(),
        description: appForm.description.trim() || undefined,
      });
      setAppModalOpen(false);
      setAppForm({ name: '', slug: '', description: '' });
      await loadApps();
      flash('Application created.');
    } catch (err) {
      setAppErr(err?.message || 'Failed to create application.');
    } finally {
      setAppBusy(false);
    }
  };

  const handleUpdateApp = async (e) => {
    e.preventDefault();
    if (!editApp) return;
    setAppBusy(true);
    setError('');
    try {
      await applicationsApi.update(projectId, editApp.id, {
        name: editAppForm.name.trim(),
        description: editAppForm.description.trim() || null,
        isActive: editAppForm.isActive,
      });
      setEditApp(null);
      await loadApps();
      flash('Application updated.');
    } catch (err) {
      setError(err?.message || 'Failed to update application.');
    } finally {
      setAppBusy(false);
    }
  };

  const handleCreateEnv = async (e) => {
    e.preventDefault();
    setEnvErr('');
    setEnvBusy(true);
    try {
      await applicationsApi.createEnvironment(projectId, selectedAppId, {
        name: envForm.name.trim(),
        type: envForm.type,
        url: envForm.url.trim() || undefined,
        healthCheckUrl: envForm.healthCheckUrl.trim() || undefined,
      });
      setEnvModalOpen(false);
      setEnvForm({ name: '', type: 'PRODUCTION', url: '', healthCheckUrl: '' });
      await loadEnvs();
      flash('Environment created.');
    } catch (err) {
      setEnvErr(err?.message || 'Failed to create environment.');
    } finally {
      setEnvBusy(false);
    }
  };

  const handleHealthCheck = async (envId) => {
    setCheckingId(envId);
    setError('');
    try {
      const res = await applicationsApi.runHealthCheck(
        projectId,
        selectedAppId,
        envId
      );
      const h = res?.data?.health;
      flash(
        `Health check finished: ${h?.status || 'UNKNOWN'}${
          h?.statusCode ? ` (HTTP ${h.statusCode})` : ''
        }`
      );
      await loadEnvs();
    } catch (err) {
      setError(err?.message || 'Health check failed.');
    } finally {
      setCheckingId('');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Applications
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Manage applications, environments, and SSRF-safe health checks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ProjectSelector
            projects={projects}
            projectId={projectId}
            onChange={setProjectId}
            myRole={myRole}
          />
          {projectId && canAdmin && (
            <Button onClick={() => setAppModalOpen(true)}>
              + New Application
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadApps} />}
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
        <NoProjectSelected sectionName="Applications" />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Applications"
              value={apps.length}
              subtext={`${apps.filter((a) => a.isActive).length} active`}
              icon={BoxIcon}
              tone="brand"
            />
            <MetricCard
              label="Environments"
              value={envs.length}
              subtext="Selected application"
              icon={BoltIcon}
              tone="info"
            />
            <MetricCard
              label="Healthy"
              value={envs.filter((e) => e.lastHealthStatus === 'HEALTHY').length}
              subtext="Last probe 2xx"
              icon={ShieldCheckIcon}
              tone="success"
            />
            <MetricCard
              label="Unhealthy"
              value={envs.filter((e) => e.lastHealthStatus === 'UNHEALTHY').length}
              subtext="Needs attention"
              icon={AlertTriangleIcon}
              tone="danger"
            />
          </div>

          <Card className="overflow-hidden">
            <div className="border-b border-[var(--border-subtle)] px-5 py-4">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Registered Applications
              </h2>
            </div>
            {loading ? (
              <LoadingState label="Loading applications..." />
            ) : (
              <DataTable
                rowKey="id"
                rows={apps}
                emptyState={
                  <div className="p-6">
                    <EmptyState
                      icon={<BoxIcon className="h-5 w-5" />}
                      title="No applications yet"
                      description="Register an application to configure environments and health checks."
                    />
                  </div>
                }
                columns={[
                  {
                    key: 'name',
                    header: 'Application',
                    render: (a) => (
                      <button
                        type="button"
                        onClick={() => setSelectedAppId(a.id)}
                        className={`text-left font-medium ${
                          a.id === selectedAppId
                            ? 'text-[var(--brand-highlight)]'
                            : 'text-[var(--text-primary)] hover:text-[var(--brand)]'
                        }`}
                      >
                        {a.name}
                        <span className="block font-mono text-xs font-normal text-[var(--text-muted)]">
                          {a.slug}
                        </span>
                      </button>
                    ),
                  },
                  {
                    key: 'description',
                    header: 'Description',
                    render: (a) => (
                      <span className="text-xs text-[var(--text-secondary)]">
                        {a.description || '—'}
                      </span>
                    ),
                  },
                  {
                    key: 'state',
                    header: 'State',
                    render: (a) => (
                      <StatusBadge tone={a.isActive ? 'success' : 'neutral'} dot>
                        {a.isActive ? 'Active' : 'Inactive'}
                      </StatusBadge>
                    ),
                  },
                  {
                    key: 'actions',
                    header: 'Actions',
                    className: 'text-right',
                    cellClassName: 'text-right',
                    render: (a) =>
                      canAdmin ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditApp(a);
                            setEditAppForm({
                              name: a.name,
                              description: a.description || '',
                              isActive: a.isActive,
                            });
                          }}
                        >
                          Edit
                        </Button>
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
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Environments &amp; Health Checks
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  {apps.find((a) => a.id === selectedAppId)?.name ||
                    'Select an application above'}
                </p>
              </div>
              {selectedAppId && canAdmin && (
                <Button size="sm" onClick={() => setEnvModalOpen(true)}>
                  + Add Environment
                </Button>
              )}
            </div>
            {envLoading ? (
              <LoadingState label="Loading environments..." />
            ) : (
              <DataTable
                rowKey="id"
                rows={envs}
                emptyState={
                  <div className="p-6">
                    <EmptyState
                      title="No environments configured"
                      description="Add DEVELOPMENT, STAGING, or PRODUCTION environments to monitor external URLs."
                    />
                  </div>
                }
                columns={[
                  {
                    key: 'name',
                    header: 'Environment',
                    render: (env) => (
                      <div>
                        <p className="font-medium text-[var(--text-primary)]">
                          {env.name}
                        </p>
                        <p className="text-xs text-[var(--text-muted)]">
                          {env.type}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'url',
                    header: 'Target URL',
                    render: (env) => (
                      <span className="text-xs text-[var(--text-secondary)]">
                        {env.healthCheckUrl || env.url || 'Not configured'}
                      </span>
                    ),
                  },
                  {
                    key: 'health',
                    header: 'Health',
                    render: (env) => (
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          tone={HEALTH_TONE[env.lastHealthStatus] || 'neutral'}
                          dot
                        >
                          {env.lastHealthStatus}
                        </StatusBadge>
                        {env.lastHealthStatusCode && (
                          <span className="text-xs text-[var(--text-muted)]">
                            HTTP {env.lastHealthStatusCode}
                          </span>
                        )}
                      </div>
                    ),
                  },
                  {
                    key: 'actions',
                    header: 'Actions',
                    className: 'text-right',
                    cellClassName: 'text-right',
                    render: (env) =>
                      canMember && env.isActive ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={checkingId === env.id || (!env.url && !env.healthCheckUrl)}
                          onClick={() => handleHealthCheck(env.id)}
                        >
                          {checkingId === env.id ? 'Checking...' : 'Check Health'}
                        </Button>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">—</span>
                      ),
                  },
                ]}
              />
            )}
          </Card>
        </>
      )}

      <FormModal
        open={appModalOpen}
        title="Create Application"
        submitLabel="Create Application"
        submitting={appBusy}
        onSubmit={handleCreateApp}
        onClose={() => {
          setAppModalOpen(false);
          setAppErr('');
        }}
      >
        {appErr && <ErrorBanner message={appErr} />}
        <Input
          id="app-name"
          label="Application name"
          placeholder="e.g. Web Frontend"
          value={appForm.name}
          onChange={(e) => setAppForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
        <Input
          id="app-slug"
          label="Slug (lowercase, hyphens)"
          placeholder="web-frontend"
          value={appForm.slug}
          onChange={(e) => setAppForm((f) => ({ ...f, slug: e.target.value }))}
          required
        />
        <Input
          id="app-desc"
          label="Description (optional)"
          placeholder="Customer-facing React app"
          value={appForm.description}
          onChange={(e) =>
            setAppForm((f) => ({ ...f, description: e.target.value }))
          }
        />
      </FormModal>

      <FormModal
        open={Boolean(editApp)}
        title="Edit Application"
        submitLabel="Save Changes"
        submitting={appBusy}
        onSubmit={handleUpdateApp}
        onClose={() => setEditApp(null)}
      >
        <Input
          id="edit-app-name"
          label="Application name"
          value={editAppForm.name}
          onChange={(e) =>
            setEditAppForm((f) => ({ ...f, name: e.target.value }))
          }
          required
        />
        <Input
          id="edit-app-desc"
          label="Description"
          value={editAppForm.description}
          onChange={(e) =>
            setEditAppForm((f) => ({ ...f, description: e.target.value }))
          }
        />
        <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={editAppForm.isActive}
            onChange={(e) =>
              setEditAppForm((f) => ({ ...f, isActive: e.target.checked }))
            }
          />
          Application active
        </label>
      </FormModal>

      <FormModal
        open={envModalOpen}
        title="Add Environment"
        submitLabel="Create Environment"
        submitting={envBusy}
        onSubmit={handleCreateEnv}
        onClose={() => {
          setEnvModalOpen(false);
          setEnvErr('');
        }}
      >
        {envErr && <ErrorBanner message={envErr} />}
        <Input
          id="env-name"
          label="Environment name"
          placeholder="production"
          value={envForm.name}
          onChange={(e) => setEnvForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Environment type
          </label>
          <FilterDropdown
            label="Environment type"
            value={envForm.type}
            onChange={(val) => setEnvForm((f) => ({ ...f, type: val }))}
            className="w-full"
            options={[
              { value: 'DEVELOPMENT', label: 'DEVELOPMENT' },
              { value: 'STAGING', label: 'STAGING' },
              { value: 'PRODUCTION', label: 'PRODUCTION' },
            ]}
          />
        </div>
        <Input
          id="env-url"
          label="Public URL (optional, http/https only)"
          placeholder="https://example.com"
          value={envForm.url}
          onChange={(e) => setEnvForm((f) => ({ ...f, url: e.target.value }))}
        />
        <Input
          id="env-health-url"
          label="Health check URL (optional, http/https only)"
          placeholder="https://example.com/health"
          value={envForm.healthCheckUrl}
          onChange={(e) =>
            setEnvForm((f) => ({ ...f, healthCheckUrl: e.target.value }))
          }
        />
      </FormModal>
    </div>
  );
}
