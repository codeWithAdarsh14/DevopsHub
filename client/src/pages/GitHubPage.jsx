import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { githubApi, projectsApi } from '../services/apiClient';
import { GitBranchIcon, FolderIcon, ShieldCheckIcon, BoltIcon } from '../components/Icons';
import {
  Button,
  Card,
  ConfirmationModal,
  DataTable,
  EmptyState,
  ErrorBanner,
  FilterDropdown,
  FormModal,
  LoadingState,
  MetricCard,
  StatusBadge,
} from '../components/ui';

const ADMIN_ROLES = new Set(['OWNER', 'ADMIN']);

export default function GitHubPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [installations, setInstallations] = useState([]);
  const [projects, setProjects] = useState([]);
  const [selectedInstId, setSelectedInstId] = useState('');
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [reposLoading, setReposLoading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState(null);

  // Project-selection modal state
  const [linkModalRepo, setLinkModalRepo] = useState(null);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [modalProjectsLoading, setModalProjectsLoading] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState('');

  // Unlink confirmation modal state
  const [unlinkTarget, setUnlinkTarget] = useState(null);
  const [unlinking, setUnlinking] = useState(false);

  const [error, setError] = useState('');
  const [configRequired, setConfigRequired] = useState(false);
  const [msg, setMsg] = useState('');
  const callbackHandledRef = useRef(false);

  const linkedProjectByRepoId = useMemo(() => {
    const map = new Map();
    for (const p of projects) {
      if (p.githubRepoId !== null && p.githubRepoId !== undefined) {
        map.set(String(p.githubRepoId), p);
      }
    }
    return map;
  }, [projects]);

  const linkableProjects = useMemo(
    () => projects.filter((p) => ADMIN_ROLES.has(p.myRole)),
    [projects]
  );

  const loadBase = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [instRes, projRes] = await Promise.all([
        githubApi.listInstallations(),
        projectsApi.list(),
      ]);
      const instList = instRes?.data?.installations || [];
      const projList = projRes?.data?.projects || [];
      setInstallations(instList);
      setProjects(projList);
      setSelectedInstId((prev) => {
        if (instList.length === 0) return '';
        if (prev && instList.some((i) => i.installationId === prev)) return prev;
        return instList[0].installationId;
      });
      if (instList.length === 0) {
        setRepos([]);
      }
    } catch (err) {
      setError(err?.message || 'Unable to load GitHub installations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const instId = searchParams.get('installation_id');
    const setupAction = searchParams.get('setup_action');
    const state = searchParams.get('state');
    if (instId && state) {
      if (callbackHandledRef.current) return;
      callbackHandledRef.current = true;
      setMsg('');
      setError('');
      githubApi
        .completeCallback({
          installation_id: instId,
          setup_action: setupAction || 'install',
          state,
        })
        .then(() => {
          setMsg('GitHub App installation connected.');
          setSearchParams({}, { replace: true });
          loadBase();
        })
        .catch((err) => {
          setError(err?.message || 'GitHub installation callback failed.');
          setSearchParams({}, { replace: true });
          loadBase();
        });
    } else {
      loadBase();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadRepos = useCallback(async () => {
    if (!selectedInstId) {
      setRepos([]);
      return;
    }
    setReposLoading(true);
    setError('');
    try {
      const res = await githubApi.listRepositories(selectedInstId, {
        page: 1,
        per_page: 50,
      });
      setRepos(res?.data?.repositories || []);
    } catch (err) {
      if (
        err?.status === 503 ||
        err?.status === 500 ||
        /GITHUB_APP|GITHUB_WEBHOOK/i.test(err?.message || '')
      ) {
        setConfigRequired(true);
      }
      setError(err?.message || 'Unable to fetch repositories from GitHub.');
    } finally {
      setReposLoading(false);
    }
  }, [selectedInstId]);

  useEffect(() => {
    if (selectedInstId) loadRepos();
  }, [selectedInstId, loadRepos]);

  const handleInstall = async () => {
    setInstalling(true);
    setError('');
    setMsg('');
    try {
      const res = await githubApi.getInstallUrl();
      const url = res?.data?.url;
      if (url && url.startsWith('https://github.com/apps/')) {
        window.location.assign(url);
      } else {
        setConfigRequired(true);
        setError('Server returned an invalid or missing GitHub App installation URL.');
      }
    } catch (err) {
      if (
        /GITHUB_APP|GITHUB_WEBHOOK/i.test(err?.message || '') ||
        err?.status === 503 ||
        err?.status === 500
      ) {
        setConfigRequired(true);
      }
      setError(err?.message || 'GitHub App integration is not configured.');
    } finally {
      setInstalling(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError('');
    setMsg('');
    try {
      const res = await githubApi.syncInstallations();
      const syncedCount = res?.data?.syncedCount ?? 0;
      const skippedCount = res?.data?.skippedCount ?? 0;
      const instList = res?.data?.installations || [];
      setInstallations(instList);
      if (instList.length === 0) {
        setSelectedInstId('');
        setRepos([]);
      } else if (!selectedInstId || !instList.some((i) => i.installationId === selectedInstId)) {
        setSelectedInstId(instList[0].installationId);
      }
      if (syncedCount > 0) {
        setMsg(
          `Synced ${syncedCount} GitHub App installation${syncedCount === 1 ? '' : 's'}${
            skippedCount > 0 ? ` (${skippedCount} skipped)` : ''
          }.`
        );
      } else if (skippedCount > 0) {
        setMsg('No eligible installations were imported (existing installations belong to another account or cannot be claimed).');
      } else {
        setMsg('No GitHub App installations found on GitHub for this app.');
      }
    } catch (err) {
      if (
        /GITHUB_APP|GITHUB_WEBHOOK/i.test(err?.message || '') ||
        err?.status === 503 ||
        err?.status === 500
      ) {
        setConfigRequired(true);
      }
      setError(err?.message || 'Failed to sync GitHub App installations.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    if (!disconnectTarget) return;
    setError('');
    setMsg('');
    const removedId = disconnectTarget.installationId;
    try {
      await githubApi.disconnectInstallation(removedId);
      setDisconnectTarget(null);
      if (selectedInstId === removedId) {
        setSelectedInstId('');
        setRepos([]);
      }
      setMsg('Installation disconnected locally.');
      await loadBase();
    } catch (err) {
      setError(err?.message || 'Failed to disconnect installation.');
    }
  };

  const openLinkModal = async (repo) => {
    setLinkError('');
    setError('');
    setMsg('');
    setLinkModalRepo(repo);
    setSelectedProjectId('');
    setModalProjectsLoading(true);
    try {
      const projRes = await projectsApi.list();
      const projList = projRes?.data?.projects || [];
      setProjects(projList);
      const eligible = projList.filter((p) => ADMIN_ROLES.has(p.myRole));
      if (eligible.length > 0) {
        const unlinkedFirst = eligible.find(
          (p) => p.githubRepoId === null || p.githubRepoId === undefined
        );
        setSelectedProjectId((unlinkedFirst || eligible[0]).id);
      }
    } catch (err) {
      setLinkError(err?.message || 'Unable to load your projects.');
    } finally {
      setModalProjectsLoading(false);
    }
  };

  const closeLinkModal = () => {
    if (linking) return;
    setLinkModalRepo(null);
    setSelectedProjectId('');
    setLinkError('');
  };

  const handleConfirmLinkRepo = async (e) => {
    e.preventDefault();
    if (!linkModalRepo) return;
    if (!selectedProjectId) {
      setLinkError('Please select a project to link this repository to.');
      return;
    }

    const existingOwner = linkedProjectByRepoId.get(String(linkModalRepo.id));
    if (existingOwner && existingOwner.id === selectedProjectId) {
      setLinkError(
        `This repository is already linked to "${existingOwner.name}".`
      );
      return;
    }

    setLinking(true);
    setLinkError('');
    try {
      await githubApi.linkProjectRepository(selectedProjectId, {
        installationId: String(selectedInstId),
        repositoryId: String(linkModalRepo.id),
      });
      const targetProj = projects.find((p) => p.id === selectedProjectId);
      const linkedName = linkModalRepo.full_name;
      setLinkModalRepo(null);
      setSelectedProjectId('');
      setMsg(
        `Linked ${linkedName} to ${targetProj ? `"${targetProj.name}"` : 'the selected project'}.`
      );
      await loadBase();
    } catch (err) {
      setLinkError(err?.message || 'Failed to link repository.');
    } finally {
      setLinking(false);
    }
  };

  const handleConfirmUnlinkRepo = async () => {
    if (!unlinkTarget) return;
    setUnlinking(true);
    setError('');
    setMsg('');
    try {
      await githubApi.unlinkProjectRepository(unlinkTarget.project.id);
      setMsg(
        `Unlinked ${unlinkTarget.repo.full_name} from "${unlinkTarget.project.name}".`
      );
      setUnlinkTarget(null);
      await loadBase();
    } catch (err) {
      setError(err?.message || 'Failed to unlink repository.');
    } finally {
      setUnlinking(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            GitHub Integration
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Manage GitHub App installations and link repositories to projects.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="secondary"
            onClick={handleSync}
            disabled={syncing || installing}
          >
            {syncing ? 'Syncing...' : 'Sync Installations'}
          </Button>
          <Button onClick={handleInstall} disabled={installing || syncing}>
            {installing ? 'Preparing...' : 'Connect GitHub App'}
          </Button>
        </div>
      </div>

      {configRequired && (
        <div className="rounded-[var(--radius-md)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] px-4 py-3 text-sm text-[var(--status-warning)]">
          <strong>Configuration required:</strong> Set{' '}
          <code className="font-mono text-xs">GITHUB_APP_ID</code>,{' '}
          <code className="font-mono text-xs">GITHUB_APP_SLUG</code>,{' '}
          <code className="font-mono text-xs">GITHUB_APP_PRIVATE_KEY</code>, and{' '}
          <code className="font-mono text-xs">GITHUB_WEBHOOK_SECRET</code> in{' '}
          <code className="font-mono text-xs">server/.env</code> and restart the
          backend server.
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={loadBase} />}
      {msg && (
        <div className="rounded-[var(--radius-md)] border border-[var(--status-success)]/35 bg-[var(--status-success-soft)] px-4 py-2.5 text-sm text-[var(--status-success)]">
          {msg}
        </div>
      )}

      {loading ? (
        <Card className="p-8">
          <LoadingState label="Loading GitHub installations..." />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Installations"
              value={installations.length}
              subtext="Connected GitHub Apps"
              icon={GitBranchIcon}
              tone="brand"
            />
            <MetricCard
              label="Active"
              value={installations.filter((i) => !i.suspendedAt).length}
              subtext="Ready for discovery"
              icon={ShieldCheckIcon}
              tone="success"
            />
            <MetricCard
              label="Repositories"
              value={repos.length}
              subtext="Selected installation"
              icon={BoltIcon}
              tone="info"
            />
            <MetricCard
              label="Linked Projects"
              value={linkedProjectByRepoId.size}
              subtext="Associated repos"
              icon={FolderIcon}
              tone="purple"
            />
          </div>

          <Card className="overflow-hidden">
            <div className="border-b border-[var(--border-subtle)] px-5 py-4">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Your Installations
              </h2>
            </div>
            <DataTable
              rowKey="id"
              rows={installations}
              emptyState={
                <div className="p-6">
                  <EmptyState
                    icon={<GitBranchIcon className="h-5 w-5" />}
                    title="No GitHub App installations connected"
                    description="Click Connect GitHub App for a new installation, or click Sync Installations if you already installed the app on GitHub."
                  />
                </div>
              }
              columns={[
                {
                  key: 'account',
                  header: 'Account',
                  render: (inst) => (
                    <button
                      type="button"
                      onClick={() => setSelectedInstId(inst.installationId)}
                      className={`text-left font-medium ${
                        inst.installationId === selectedInstId
                          ? 'text-[var(--brand-highlight)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {inst.accountLogin}
                      <span className="block text-xs font-normal text-[var(--text-muted)]">
                        {inst.accountType} · ID {inst.installationId}
                        {inst.repositorySelection
                          ? ` · ${inst.repositorySelection === 'all' ? 'All repos' : 'Selected repos'}`
                          : ''}
                      </span>
                    </button>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (inst) => (
                    <StatusBadge
                      tone={inst.suspendedAt ? 'warning' : 'success'}
                      dot
                    >
                      {inst.suspendedAt ? 'Suspended' : 'Active'}
                    </StatusBadge>
                  ),
                },
                {
                  key: 'actions',
                  header: 'Actions',
                  className: 'text-right',
                  cellClassName: 'text-right',
                  render: (inst) => (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setDisconnectTarget(inst)}
                    >
                      Disconnect
                    </Button>
                  ),
                },
              ]}
            />
          </Card>

          {selectedInstId && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Repositories (Installation {selectedInstId})
                </h2>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={loadRepos}
                  disabled={reposLoading}
                >
                  {reposLoading ? 'Refreshing...' : 'Refresh Repositories'}
                </Button>
              </div>
              {reposLoading ? (
                <LoadingState label="Fetching repositories..." />
              ) : (
                <DataTable
                  rowKey="id"
                  rows={repos}
                  emptyState={
                    <div className="p-6">
                      <EmptyState title="No repositories returned" />
                    </div>
                  }
                  columns={[
                    {
                      key: 'name',
                      header: 'Repository',
                      render: (r) => (
                        <div>
                          <p className="font-medium text-[var(--text-primary)]">
                            {r.full_name}
                          </p>
                          <p className="text-xs text-[var(--text-muted)]">
                            Branch: {r.default_branch} ·{' '}
                            {r.private ? 'Private' : 'Public'}
                          </p>
                        </div>
                      ),
                    },
                    {
                      key: 'linkedProject',
                      header: 'Linked Project',
                      render: (r) => {
                        const linked = linkedProjectByRepoId.get(String(r.id));
                        if (!linked) {
                          return (
                            <span className="text-xs text-[var(--text-muted)]">
                              Not linked
                            </span>
                          );
                        }
                        return (
                          <Link
                            to={`/projects/${linked.id}`}
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand-highlight)] hover:underline"
                          >
                            <StatusBadge tone="success" dot>
                              {linked.name}
                            </StatusBadge>
                          </Link>
                        );
                      },
                    },
                    {
                      key: 'actions',
                      header: 'Actions',
                      className: 'text-right',
                      cellClassName: 'text-right',
                      render: (r) => {
                        const linked = linkedProjectByRepoId.get(String(r.id));
                        if (linked) {
                          const canUnlink = ADMIN_ROLES.has(linked.myRole);
                          return (
                            <div className="inline-flex items-center gap-2">
                              <Link to={`/projects/${linked.id}`}>
                                <Button size="sm" variant="secondary">
                                  View Project
                                </Button>
                              </Link>
                              {canUnlink && (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() =>
                                    setUnlinkTarget({ repo: r, project: linked })
                                  }
                                >
                                  Unlink
                                </Button>
                              )}
                            </div>
                          );
                        }
                        return (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openLinkModal(r)}
                          >
                            Link to Project
                          </Button>
                        );
                      },
                    },
                  ]}
                />
              )}
            </Card>
          )}
        </>
      )}

      <FormModal
        open={Boolean(linkModalRepo)}
        title="Link Repository to Project"
        submitLabel="Confirm Link"
        submitting={linking}
        onSubmit={handleConfirmLinkRepo}
        onClose={closeLinkModal}
      >
        {linkModalRepo && (
          <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-2.5 text-sm">
            <p className="font-medium text-[var(--text-primary)]">
              {linkModalRepo.full_name}
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Branch: {linkModalRepo.default_branch} ·{' '}
              {linkModalRepo.private ? 'Private' : 'Public'} · ID{' '}
              {linkModalRepo.id}
            </p>
          </div>
        )}

        {linkError && <ErrorBanner message={linkError} />}

        {modalProjectsLoading ? (
          <LoadingState label="Loading your projects..." />
        ) : projects.length === 0 ? (
          <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4 text-sm text-[var(--text-secondary)]">
            <p>You don&apos;t have any projects yet.</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Create a project first, then return here to link this repository.
            </p>
            <Link
              to="/projects"
              className="mt-3 inline-flex items-center text-xs font-semibold text-[var(--brand-highlight)] hover:underline"
            >
              Go to Projects →
            </Link>
          </div>
        ) : linkableProjects.length === 0 ? (
          <div className="rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] p-3.5 text-sm text-[var(--status-warning)]">
            Linking a repository requires <strong>OWNER</strong> or{' '}
            <strong>ADMIN</strong> access on the target project. You do not have
            admin access to any existing projects.
          </div>
        ) : (
          <div className="space-y-1.5">
            <label
              htmlFor="github-link-project-select"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Select Project
            </label>
            <FilterDropdown
              label="Select project to link repository"
              value={selectedProjectId}
              onChange={setSelectedProjectId}
              options={linkableProjects.map((p) => ({
                value: p.id,
                label: p.repoFullName
                  ? `${p.name} (currently linked: ${p.repoFullName})`
                  : `${p.name} (${p.myRole})`,
              }))}
            />
            {(() => {
              const chosen = linkableProjects.find(
                (p) => p.id === selectedProjectId
              );
              if (chosen?.repoFullName) {
                return (
                  <p className="text-xs text-[var(--status-warning)]">
                    Linking will replace the current repository (
                    {chosen.repoFullName}) on &ldquo;{chosen.name}&rdquo;.
                  </p>
                );
              }
              return null;
            })()}
          </div>
        )}
      </FormModal>

      <ConfirmationModal
        open={Boolean(unlinkTarget)}
        title="Unlink Repository"
        message={`Unlink "${unlinkTarget?.repo?.full_name}" from project "${unlinkTarget?.project?.name}"? The project and GitHub installation will be preserved.`}
        confirmLabel="Unlink"
        loading={unlinking}
        onConfirm={handleConfirmUnlinkRepo}
        onClose={() => {
          if (!unlinking) setUnlinkTarget(null);
        }}
      />

      <ConfirmationModal
        open={Boolean(disconnectTarget)}
        title="Disconnect GitHub Installation"
        message={`Locally disconnect "${disconnectTarget?.accountLogin}" from DevOpsHub? Token cache will be invalidated.`}
        confirmLabel="Disconnect"
        onConfirm={handleDisconnect}
        onClose={() => setDisconnectTarget(null)}
      />
    </div>
  );
}
