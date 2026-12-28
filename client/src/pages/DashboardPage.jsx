import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  fetchHealth,
  notificationsApi,
  observabilityApi,
  projectsApi,
} from '../services/apiClient';
import { useAuth } from '../context/AuthContext';
import {
  AlertTriangleIcon,
  BellIcon,
  BoltIcon,
  FolderIcon,
  GitBranchIcon,
  RocketIcon,
} from '../components/Icons';
import {
  BrandedHeroPanel,
  Button,
  Card,
  DonutChart,
  EmptyState,
  ErrorBanner,
  LoadingState,
  MetricCard,
  StatusBadge,
  TrendAreaChart,
} from '../components/ui';

const TILE_GRADIENTS = [
  'from-sky-500/30 to-blue-600/20 border-sky-400/30 text-sky-400',
  'from-indigo-500/30 to-purple-600/20 border-indigo-400/30 text-indigo-400',
  'from-orange-500/30 to-amber-600/20 border-orange-400/30 text-orange-400',
  'from-emerald-500/30 to-teal-600/20 border-emerald-400/30 text-emerald-400',
];

function formatRelative(dateStr) {
  if (!dateStr) return '—';
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function DashboardPage() {
  const { user } = useAuth();
  const [healthStatus, setHealthStatus] = useState('loading');
  const [healthData, setHealthData] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [latencyHistory, setLatencyHistory] = useState([]);

  const [projects, setProjects] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState('');
  const [notifications, setNotifications] = useState([]);
  const [agg, setAgg] = useState(null);

  const loadDashboard = useCallback(async () => {
    setHealthStatus('loading');
    setHealthError('');
    setProjectsLoading(true);
    setProjectsError('');

    const started = performance.now();
    fetchHealth()
      .then((res) => {
        const elapsed = Math.max(1, Math.round(performance.now() - started));
        setHealthData(res?.data ?? null);
        setHealthStatus('success');
        setLatencyHistory((prev) => [...prev.slice(-11), elapsed]);
      })
      .catch((err) => {
        setHealthError(err?.message || 'Unable to reach the DevOpsHub API.');
        setHealthStatus('error');
      });

    notificationsApi
      .list({ page: 1, limit: 5 })
      .then((res) => setNotifications(res?.data?.notifications || []))
      .catch(() => setNotifications([]));

    try {
      const projRes = await projectsApi.list();
      const list = projRes?.data?.projects || [];
      setProjects(list);

      if (list.length > 0) {
        const summaries = await Promise.all(
          list
            .slice(0, 10)
            .map((p) =>
              observabilityApi
                .summary(p.id)
                .then((r) => r?.data?.summary)
                .catch(() => null)
            )
        );
        const totals = {
          successfulExecutions: 0,
          failedExecutions: 0,
          totalDeployments: 0,
          successfulDeployments: 0,
          openIncidents: 0,
          acknowledgedIncidents: 0,
          healthyEnvs: 0,
          unhealthyEnvs: 0,
          unknownEnvs: 0,
        };
        for (const s of summaries) {
          if (!s) continue;
          totals.successfulExecutions += s.recentExecutions?.SUCCESS || 0;
          totals.failedExecutions += s.recentExecutions?.FAILURE || 0;
          totals.totalDeployments += Object.values(
            s.recentDeployments || {}
          ).reduce((a, b) => a + b, 0);
          totals.successfulDeployments += s.recentDeployments?.SUCCESS || 0;
          totals.openIncidents += s.incidents?.OPEN?.total || 0;
          totals.acknowledgedIncidents += s.incidents?.ACKNOWLEDGED?.total || 0;
          totals.healthyEnvs += s.environments?.HEALTHY || 0;
          totals.unhealthyEnvs += s.environments?.UNHEALTHY || 0;
          totals.unknownEnvs += s.environments?.UNKNOWN || 0;
        }
        setAgg(totals);
      } else {
        setAgg({
          successfulExecutions: 0,
          failedExecutions: 0,
          totalDeployments: 0,
          successfulDeployments: 0,
          openIncidents: 0,
          acknowledgedIncidents: 0,
          healthyEnvs: 0,
          unhealthyEnvs: 0,
          unknownEnvs: 0,
        });
      }
    } catch (err) {
      setProjectsError(err?.message || 'Unable to load dashboard projects.');
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const firstName = (user?.name || 'Developer').split(' ')[0];
  const linkedCount = projects.filter((p) => Boolean(p.githubRepoId)).length;
  const unlinkedCount = Math.max(0, projects.length - linkedCount);

  const overviewSegments = [
    { key: 'healthy', label: 'Healthy Envs', value: agg?.healthyEnvs ?? 0, color: '#10B981' },
    { key: 'linked', label: 'Linked Projects', value: linkedCount, color: '#3B82F6' },
    { key: 'unlinked', label: 'Unlinked Projects', value: unlinkedCount, color: '#F97316' },
    { key: 'unhealthy', label: 'Unhealthy Envs', value: agg?.unhealthyEnvs ?? 0, color: '#EF4444' },
  ];
  const donutSegments =
    (agg?.healthyEnvs ?? 0) + (agg?.unhealthyEnvs ?? 0) > 0
      ? overviewSegments
      : [
          { key: 'linked', label: 'Linked', value: linkedCount, color: '#10B981' },
          { key: 'unlinked', label: 'Unlinked', value: unlinkedCount, color: '#F97316' },
          { key: 'unknown', label: 'Unknown Envs', value: agg?.unknownEnvs ?? 0, color: '#6B7280' },
        ];

  const latestLatency =
    latencyHistory.length > 0 ? `${latencyHistory[latencyHistory.length - 1]}ms` : '—';

  return (
    <div className="mx-auto max-w-[1440px]">
      <div className="grid gap-6 xl:grid-cols-12">
        {/* Main Dashboard Column */}
        <div className="min-w-0 space-y-5 xl:col-span-9">
          {/* Welcome Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-[28px]">
                Welcome back, {firstName}!
              </h1>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Your DevOps journey continues here.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
                Last 7 days
              </span>
              <Button size="sm" variant="secondary" onClick={loadDashboard}>
                Refresh
              </Button>
            </div>
          </div>

          {projectsError && (
            <ErrorBanner message={projectsError} onRetry={loadDashboard} />
          )}

          {/* 4 KPI Cards with colored sparklines */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Total Projects"
              value={projectsLoading ? '—' : projects.length}
              subtext={`${linkedCount} linked to GitHub`}
              icon={FolderIcon}
              tone="brand"
            />
            <MetricCard
              label="Successful Pipelines"
              value={projectsLoading ? '—' : (agg?.successfulExecutions ?? 0)}
              subtext={`Failed (7d): ${agg?.failedExecutions ?? 0}`}
              icon={BoltIcon}
              tone="success"
            />
            <MetricCard
              label="Deployments"
              value={projectsLoading ? '—' : (agg?.totalDeployments ?? 0)}
              subtext={`Succeeded: ${agg?.successfulDeployments ?? 0}`}
              icon={RocketIcon}
              tone="purple"
            />
            <MetricCard
              label="Open Incidents"
              value={projectsLoading ? '—' : (agg?.openIncidents ?? 0)}
              subtext={`Acknowledged: ${agg?.acknowledgedIncidents ?? 0}`}
              icon={AlertTriangleIcon}
              tone="danger"
            />
          </div>

          {/* Middle Row: Project Overview Donut + Recent Activity */}
          <div className="grid gap-5 lg:grid-cols-12">
            <Card className="p-5 lg:col-span-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Project Overview
                </h2>
                <Link
                  to="/projects"
                  className="text-xs font-medium text-[var(--brand-highlight)] hover:underline"
                >
                  View all →
                </Link>
              </div>
              {projectsLoading ? (
                <LoadingState label="Aggregating overview..." />
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-6 py-1 sm:justify-between">
                  <DonutChart
                    segments={donutSegments}
                    total={projects.length}
                    centerLabel="Total Projects"
                    size={146}
                    strokeWidth={14}
                  />
                  <div className="min-w-[130px] flex-1 space-y-3">
                    {donutSegments.slice(0, 3).map((seg) => (
                      <div
                        key={seg.key}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: seg.color }}
                          />
                          {seg.label}
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {seg.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Card className="p-5 lg:col-span-7">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Recent Activity
                </h2>
                <Link
                  to="/incidents"
                  className="text-xs font-medium text-[var(--brand-highlight)] hover:underline"
                >
                  View all →
                </Link>
              </div>

              {notifications.length === 0 ? (
                <EmptyState
                  icon={<BellIcon className="h-5 w-5" />}
                  title="No recent notifications yet"
                  description="Incident alerts, acknowledgements, and resolutions appear here automatically."
                />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {notifications.slice(0, 4).map((n) => {
                    const isResolved = n.type === 'INCIDENT_RESOLVED';
                    const isAck = n.type === 'INCIDENT_ACKNOWLEDGED';
                    const dotColor = isResolved
                      ? 'bg-[var(--status-success-soft)] text-[var(--status-success)]'
                      : isAck
                        ? 'bg-[var(--brand-soft)] text-[var(--brand)]'
                        : 'bg-[var(--status-danger-soft)] text-[var(--status-danger)]';
                    return (
                      <div
                        key={n.id}
                        className="flex items-center justify-between gap-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${dotColor}`}
                          >
                            <AlertTriangleIcon className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                              {n.title}
                            </p>
                            <p className="truncate text-[11px] text-[var(--text-muted)]">
                              {n.message}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                          {formatRelative(n.createdAt)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          {/* Bottom Row: Your Projects + Backend Health Trend Graph */}
          <div className="grid gap-5 lg:grid-cols-12">
            <Card className="p-5 lg:col-span-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Your Projects
                </h2>
                <Link
                  to="/projects"
                  className="text-xs font-medium text-[var(--brand-highlight)] hover:underline"
                >
                  View all →
                </Link>
              </div>
              {projectsLoading ? (
                <LoadingState label="Loading projects..." />
              ) : projects.length === 0 ? (
                <EmptyState
                  icon={<FolderIcon className="h-5 w-5" />}
                  title="No projects yet"
                  description="Create your first project to start tracking repositories and deployments."
                  action={
                    <Link to="/projects">
                      <Button size="sm">Create Project</Button>
                    </Link>
                  }
                />
              ) : (
                <div className="space-y-2.5">
                  {projects.slice(0, 3).map((p, idx) => (
                    <Link
                      key={p.id}
                      to={`/projects/${p.id}`}
                      className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3.5 py-2.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--brand-border)] hover:bg-[var(--bg-hover)] hover:shadow-[0_0_16px_rgba(249,115,22,0.12)]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border bg-gradient-to-br ${
                            TILE_GRADIENTS[idx % TILE_GRADIENTS.length]
                          }`}
                        >
                          <FolderIcon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {p.name}
                          </p>
                          <p className="flex items-center gap-1 truncate text-[11px] text-[var(--text-muted)]">
                            <GitBranchIcon className="h-3 w-3 shrink-0" />
                            {p.repoFullName || 'No repository linked'}
                          </p>
                        </div>
                      </div>
                      <StatusBadge tone="success">Active</StatusBadge>
                    </Link>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5 lg:col-span-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Backend Health
                </h2>
                {healthStatus === 'loading' && (
                  <StatusBadge tone="neutral" dot>
                    Checking
                  </StatusBadge>
                )}
                {healthStatus === 'success' && (
                  <StatusBadge tone="success" dot>
                    Healthy
                  </StatusBadge>
                )}
                {healthStatus === 'error' && (
                  <StatusBadge tone="danger" dot>
                    Disconnected
                  </StatusBadge>
                )}
              </div>

              {healthStatus === 'error' ? (
                <div className="mt-4">
                  <ErrorBanner
                    message={`${healthError} Ensure the backend server is running.`}
                    onRetry={loadDashboard}
                  />
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  <div className="flex items-baseline justify-between">
                    <div>
                      <p className="flex items-center gap-2 text-lg font-bold text-[var(--status-success)]">
                        <span className="h-2.5 w-2.5 rounded-full bg-[var(--status-success)]" />
                        {healthStatus === 'loading' ? 'Checking...' : 'Healthy'}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        Env: {healthData?.environment || 'development'} · Latency:{' '}
                        {latestLatency}
                      </p>
                    </div>
                  </div>
                  <TrendAreaChart
                    values={latencyHistory}
                    color="#F97316"
                    height={84}
                    label="Backend API health response trend"
                  />
                </div>
              )}
            </Card>
          </div>
        </div>

        {/* Right-Side Branded Illustration Panel (Reference Image 1) */}
        <div className="hidden xl:col-span-3 xl:flex">
          <div className="w-full">
            <BrandedHeroPanel />
          </div>
        </div>
      </div>
    </div>
  );
}

export default DashboardPage;
