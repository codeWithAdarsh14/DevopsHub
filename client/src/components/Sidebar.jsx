import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  AlertTriangleIcon,
  BoxIcon,
  BrandLogo,
  CloseIcon,
  FolderIcon,
  GitBranchIcon,
  HomeIcon,
  LogoutIcon,
  PipelineIcon,
  RocketIcon,
  SettingsIcon,
} from './Icons';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: HomeIcon, end: true },
  { to: '/projects', label: 'Projects', icon: FolderIcon },
  { to: '/pipelines', label: 'Pipelines', icon: PipelineIcon },
  { to: '/applications', label: 'Applications', icon: BoxIcon },
  { to: '/deployments', label: 'Deployments', icon: RocketIcon },
  { to: '/incidents', label: 'Incidents', icon: AlertTriangleIcon },
  { to: '/github', label: 'GitHub', icon: GitBranchIcon },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

function getInitials(user) {
  const source = (user?.name || user?.email || 'U').trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function Sidebar({ mobileOpen = false, onClose }) {
  const { user, logout } = useAuth();

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)] transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex items-center gap-2.5">
            <BrandLogo className="h-8 w-8 shrink-0" />
            <span className="text-base font-bold tracking-tight text-[var(--text-primary)]">
              DevOpsHub
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] lg:hidden"
            aria-label="Close navigation menu"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end, badge }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onClose}
              className={({ isActive }) =>
                `flex items-center justify-between gap-2.5 rounded-[var(--radius-sm)] px-3 py-2.5 text-sm font-medium ${
                  isActive
                    ? 'dh-nav-active text-[var(--text-primary)]'
                    : 'dh-nav-item text-[var(--text-secondary)]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className="flex items-center gap-3">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[var(--brand)]' : ''
                      }`}
                    />
                    <span>{label}</span>
                  </span>
                  {badge && !isActive && (
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                      {badge}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-[var(--border-subtle)] p-3">
          <div className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] text-xs font-semibold text-[var(--brand-highlight)]">
              {getInitials(user)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {user?.name || 'User'}
              </p>
              <p className="truncate text-[11px] text-[var(--text-muted)]">
                {user?.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Member'}
              </p>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-danger)]"
            >
              <LogoutIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

export default Sidebar;
