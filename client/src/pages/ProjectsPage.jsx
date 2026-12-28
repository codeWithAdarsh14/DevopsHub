import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { projectsApi } from '../services/apiClient';
import { useAuth } from '../context/AuthContext';
import {
  BoltIcon,
  FolderIcon,
  GitBranchIcon,
  RocketIcon,
  ShieldCheckIcon,
} from '../components/Icons';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  FilterDropdown,
  FormModal,
  Input,
  LoadingState,
  SearchBar,
  StatusBadge,
} from '../components/ui';

const ROLE_TONE = {
  OWNER: 'brand',
  ADMIN: 'info',
  MEMBER: 'success',
  VIEWER: 'neutral',
};

const CARD_IDENTITIES = [
  {
    gradient: 'from-sky-500 via-blue-600 to-indigo-800',
    ring: 'border-sky-400/35',
    Icon: FolderIcon,
  },
  {
    gradient: 'from-indigo-500 via-blue-600 to-violet-800',
    ring: 'border-indigo-400/35',
    Icon: ShieldCheckIcon,
  },
  {
    gradient: 'from-purple-500 via-fuchsia-600 to-indigo-800',
    ring: 'border-purple-400/35',
    Icon: RocketIcon,
  },
  {
    gradient: 'from-cyan-500 via-sky-600 to-blue-800',
    ring: 'border-cyan-400/35',
    Icon: BoltIcon,
  },
];

function getInitials(name, fallback = 'U') {
  const source = (name || fallback).trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatRelative(dateStr) {
  if (!dateStr) return '—';
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export default function ProjectsPage() {
  const { user } = useAuth();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');

  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({
    name: '',
    repoFullName: '',
    githubRepoId: '',
    defaultBranch: 'main',
  });

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await projectsApi.list();
      setProjects(res?.data?.projects || []);
    } catch (err) {
      setError(err?.message || 'Unable to load projects.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (roleFilter !== 'ALL' && p.myRole !== roleFilter) return false;
      if (!q) return true;
      return (
        p.name?.toLowerCase().includes(q) ||
        p.repoFullName?.toLowerCase().includes(q)
      );
    });
  }, [projects, search, roleFilter]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!form.name.trim()) {
      setFormError('Project name is required.');
      return;
    }
    if (!form.repoFullName.trim().includes('/')) {
      setFormError('Repository name must be in "owner/repo" format.');
      return;
    }
    if (!/^\d+$/.test(form.githubRepoId.trim())) {
      setFormError('GitHub Repository ID must be a positive integer.');
      return;
    }

    setSubmitting(true);
    try {
      await projectsApi.create({
        name: form.name.trim(),
        repoFullName: form.repoFullName.trim(),
        githubRepoId: form.githubRepoId.trim(),
        defaultBranch: form.defaultBranch.trim() || 'main',
      });
      setCreateOpen(false);
      setForm({
        name: '',
        repoFullName: '',
        githubRepoId: '',
        defaultBranch: 'main',
      });
      await loadProjects();
    } catch (err) {
      setFormError(
        err?.errors?.body?.join(' ') ||
          err?.message ||
          'Failed to create project.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Header row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-[28px]">
            Projects
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Manage your projects and repositories
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>+ New Project</Button>
      </div>

      {/* Search & role filter bar directly below heading */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchBar
          value={search}
          onChange={setSearch}
          placeholder="Search projects or repositories..."
          className="w-full max-w-sm"
        />
        <FilterDropdown
          label="Filter by role"
          value={roleFilter}
          onChange={setRoleFilter}
          options={[
            { value: 'ALL', label: 'All Roles' },
            { value: 'OWNER', label: 'Owner' },
            { value: 'ADMIN', label: 'Admin' },
            { value: 'MEMBER', label: 'Member' },
            { value: 'VIEWER', label: 'Viewer' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={loadProjects} />}

      {loading ? (
        <Card className="p-8">
          <LoadingState label="Loading projects..." />
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="p-8">
          <EmptyState
            icon={<FolderIcon className="h-5 w-5" />}
            title={
              projects.length === 0
                ? 'No projects yet'
                : 'No projects match your filters'
            }
            description={
              projects.length === 0
                ? 'Create your first DevOpsHub project to link repositories, manage members, and track deployments.'
                : 'Try adjusting your search query or role filter.'
            }
            action={
              projects.length === 0 && (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  + Create Project
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((project, idx) => {
            const identity = CARD_IDENTITIES[idx % CARD_IDENTITIES.length];
            const TileIcon = identity.Icon;
            const isLinked = Boolean(project.githubRepoId);
            const userInitials = getInitials(user?.name || user?.email, 'U');

            return (
              <Link
                key={project.id}
                to={`/projects/${project.id}`}
                className="dh-card dh-card-interactive group flex items-start gap-4 p-4 sm:p-5"
              >
                {/* Colorful gradient square icon tile */}
                <div
                  className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-[var(--radius-md)] border bg-gradient-to-br text-white shadow-inner transition-all duration-200 group-hover:brightness-110 ${identity.gradient} ${identity.ring}`}
                >
                  <TileIcon className="h-7 w-7 drop-shadow-sm" />
                </div>

                {/* Right content column */}
                <div className="min-w-0 flex-1">
                  {/* Top row: project name + status pill */}
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="truncate text-[15px] font-bold text-[var(--text-primary)] transition-colors duration-200 group-hover:text-[var(--brand-highlight)]">
                      {project.name}
                    </h2>
                    <StatusBadge tone={isLinked ? 'success' : 'warning'}>
                      {isLinked ? 'Active' : 'Paused'}
                    </StatusBadge>
                  </div>

                  {/* Repo / description */}
                  <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-[var(--text-secondary)]">
                    <GitBranchIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span className="truncate">
                      {project.repoFullName || 'No repository linked'}
                    </span>
                  </p>

                  {/* Avatar(s), role badge & right chevron */}
                  <div className="mt-3 flex items-center gap-2.5">
                    <div className="flex -space-x-1.5">
                      <span
                        title={user?.name || user?.email || 'Member'}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-[var(--bg-card)] bg-[var(--brand-soft)] text-[10px] font-bold text-[var(--brand-highlight)]"
                      >
                        {userInitials}
                      </span>
                    </div>
                    <StatusBadge tone={ROLE_TONE[project.myRole] || 'neutral'}>
                      {project.myRole}
                    </StatusBadge>
                    <span
                      aria-hidden="true"
                      className="text-sm font-medium text-[var(--text-muted)] transition-all duration-200 group-hover:translate-x-1 group-hover:text-[var(--brand)]"
                    >
                      ›
                    </span>
                  </div>

                  {/* Bottom row: last updated & branch */}
                  <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                    <span>Updated {formatRelative(project.updatedAt)}</span>
                    <span className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {project.defaultBranch || 'main'}
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <FormModal
        open={createOpen}
        title="Create New Project"
        submitLabel="Create Project"
        submitting={submitting}
        onSubmit={handleCreate}
        onClose={() => {
          setCreateOpen(false);
          setFormError('');
        }}
      >
        {formError && <ErrorBanner message={formError} />}
        <Input
          id="proj-name"
          label="Project name"
          placeholder="e.g. UrbanPulse API"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
        <Input
          id="proj-repo"
          label="Repository (owner/repo)"
          placeholder="e.g. acme/urbanpulse-api"
          value={form.repoFullName}
          onChange={(e) =>
            setForm((f) => ({ ...f, repoFullName: e.target.value }))
          }
          required
        />
        <Input
          id="proj-repo-id"
          label="GitHub Repository ID"
          placeholder="Positive integer, e.g. 123456789"
          value={form.githubRepoId}
          onChange={(e) =>
            setForm((f) => ({ ...f, githubRepoId: e.target.value }))
          }
          required
        />
        <Input
          id="proj-branch"
          label="Default branch"
          placeholder="main"
          value={form.defaultBranch}
          onChange={(e) =>
            setForm((f) => ({ ...f, defaultBranch: e.target.value }))
          }
        />
      </FormModal>
    </div>
  );
}
