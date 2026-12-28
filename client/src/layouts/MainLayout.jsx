import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import NotificationDropdown from '../components/NotificationDropdown';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useTheme } from '../context/ThemeContext';
import {
  AlertTriangleIcon,
  CloseIcon,
  MenuIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
} from '../components/Icons';
import { UserMenu } from '../components/ui';

function getInitials(user) {
  const source = (user?.name || user?.email || 'U').trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function MainLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, logout } = useAuth();
  const { lastRevokedProjectId, clearRevokedProject } = useSocket();
  const { theme, setTheme } = useTheme();

  return (
    <div className="flex min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)]">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] lg:hidden"
              aria-label="Open navigation menu"
            >
              <MenuIcon className="h-5 w-5" />
            </button>

            <div className="relative hidden w-full max-w-md items-center sm:flex">
              <SearchIcon className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--text-muted)]" />
              <input
                type="search"
                disabled
                placeholder="Search anything... (coming soon)"
                aria-label="Search (available in a later stage)"
                className="w-full cursor-not-allowed rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-input)] py-2 pl-9 pr-14 text-xs text-[var(--text-secondary)] placeholder:text-[var(--text-muted)]"
              />
              <kbd className="pointer-events-none absolute right-2.5 rounded border border-[var(--border-default)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                ⌘K
              </kbd>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <NotificationDropdown />

            <div
              className="inline-flex items-center rounded-full border border-[var(--border-default)] bg-[var(--bg-card)] p-0.5"
              role="group"
              aria-label="Theme switcher"
            >
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                aria-label="Switch to light mode"
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                  theme === 'light'
                    ? 'bg-[var(--brand)] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SunIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                aria-label="Switch to dark mode"
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                  theme === 'dark'
                    ? 'bg-[var(--brand)] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <MoonIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <UserMenu
              user={user}
              initials={getInitials(user)}
              onLogout={logout}
            />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          {lastRevokedProjectId && (
            <div
              role="alert"
              className="mb-4 flex items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-4 py-2.5 text-sm text-[var(--text-primary)]"
            >
              <span className="flex items-center gap-2">
                <AlertTriangleIcon className="h-4 w-4 shrink-0 text-[var(--status-warning)]" />
                <span>
                  Your access to project <code className="font-mono text-xs">{lastRevokedProjectId}</code> was revoked.
                </span>
              </span>
              <button
                type="button"
                onClick={clearRevokedProject}
                aria-label="Dismiss access revoked notice"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default MainLayout;
