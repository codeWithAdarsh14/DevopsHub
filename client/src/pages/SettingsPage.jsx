import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useSocket } from '../context/SocketContext';
import {
  authApi,
  githubApi,
  notificationsApi,
  projectsApi,
} from '../services/apiClient';
import {
  BellIcon,
  BoltIcon,
  BoxIcon,
  FolderIcon,
  GitBranchIcon,
  LockIcon,
  MoonIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SunIcon,
  UserIcon,
} from '../components/Icons';
import {
  Button,
  Card,
  ConfirmationModal,
  EmptyState,
  ErrorBanner,
  FilterDropdown,
  Input,
  LoadingState,
  StatusBadge,
} from '../components/ui';

const NAV_SECTIONS = [
  { id: 'profile', label: 'My Profile', icon: UserIcon },
  { id: 'account', label: 'Account', icon: BoxIcon },
  { id: 'appearance', label: 'Appearance', icon: SunIcon },
  { id: 'notifications', label: 'Notifications', icon: BellIcon },
  { id: 'security', label: 'Password & Security', icon: LockIcon },
  { id: 'sessions', label: 'Active Sessions', icon: ShieldCheckIcon },
  { id: 'integrations', label: 'Connected Apps', icon: GitBranchIcon },
  { id: 'developer', label: 'Developer Settings', icon: BoltIcon },
  { id: 'workspace', label: 'Workspace', icon: FolderIcon },
];

const PREFS_KEY = 'devopshub-display-prefs';

function loadDisplayPrefs() {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    dateFormat: 'locale',
  };
}

function getInitials(user) {
  const source = (user?.name || user?.email || 'U').trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function UnavailableBanner({ title, description }) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-panel)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            {description}
          </p>
        </div>
        <StatusBadge tone="neutral">Not Configured</StatusBadge>
      </div>
    </div>
  );
}

function FeedbackBanner({ type = 'success', message }) {
  if (!message) return null;
  const cls =
    type === 'success'
      ? 'border-[var(--status-success)]/35 bg-[var(--status-success-soft)] text-[var(--status-success)]'
      : 'border-[var(--status-danger)]/35 bg-[var(--status-danger-soft)] text-[var(--status-danger)]';
  return (
    <div className={`rounded-[var(--radius-md)] border px-4 py-2.5 text-sm ${cls}`}>
      {message}
    </div>
  );
}

function ProfileSection({ user, updateUser }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(user?.name || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || '');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    setName(user?.name || '');
    setAvatarUrl(user?.avatarUrl || '');
  }, [user]);

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!name.trim()) {
      setError('Full name is required.');
      return;
    }
    setSaving(true);
    try {
      const res = await authApi.updateProfile({
        name: name.trim(),
        avatarUrl: avatarUrl.trim() || null,
      });
      if (res?.data?.user) updateUser(res.data.user);
      setEditing(false);
      setSuccess('Profile updated and saved to PostgreSQL.');
    } catch (err) {
      setError(err?.errors?.body?.join(' ') || err?.message || 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setName(user?.name || '');
    setAvatarUrl(user?.avatarUrl || '');
    setError('');
    setEditing(false);
  };

  return (
    <Card className="min-w-0 max-w-full overflow-hidden p-5 sm:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div className="flex min-w-0 items-center gap-4">
          {user?.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user?.name || 'User avatar'}
              className="h-16 w-16 shrink-0 rounded-full border border-[var(--brand-border)] object-cover"
            />
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] text-lg font-bold text-[var(--brand-highlight)]">
              {getInitials(user)}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-[var(--text-primary)]">
              {user?.name || 'User'}
            </h2>
            <p className="truncate text-sm text-[var(--text-secondary)]">{user?.email}</p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Member since{' '}
              {user?.createdAt
                ? new Date(user.createdAt).toLocaleDateString()
                : '—'}
            </p>
          </div>
        </div>
        {!editing && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            Edit Profile
          </Button>
        )}
      </div>

      {error && <ErrorBanner message={error} />}
      <FeedbackBanner type="success" message={success} />

      {editing ? (
        <form onSubmit={handleSave} className="space-y-4">
          <Input
            id="settings-name"
            label="Full name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            required
          />
          <Input
            id="settings-avatar"
            label="Avatar URL (optional, http/https)"
            placeholder="https://example.com/avatar.png"
            value={avatarUrl}
            onChange={(e) => setAvatarUrl(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              id="settings-email-ro"
              label="Email address (read-only)"
              value={user?.email || ''}
              disabled
            />
            <Input
              id="settings-gh-ro"
              label="GitHub Username (read-only)"
              value={user?.githubUsername ? `@${user.githubUsername}` : 'Not linked'}
              disabled
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button variant="secondary" size="sm" onClick={handleCancel} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              Full Name
            </p>
            <p className="mt-1 break-words text-sm font-medium text-[var(--text-primary)]">
              {user?.name || '—'}
            </p>
          </div>
          <div className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              Email Address
            </p>
            <p className="mt-1 break-all text-sm font-medium text-[var(--text-primary)]">
              {user?.email || '—'}
            </p>
          </div>
          <div className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              GitHub Username
            </p>
            <p className="mt-1 break-words text-sm text-[var(--text-secondary)]">
              {user?.githubUsername ? `@${user.githubUsername}` : 'Not linked via OAuth'}
            </p>
          </div>
          <div className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              Bio / Location
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Not stored in current database schema
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}

function AccountSection({ user }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!user?.id || !navigator.clipboard) return;
    navigator.clipboard.writeText(user.id).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <Card className="p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Account Overview</h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Identity metadata and platform access details backed by PostgreSQL.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                Account ID (UUID)
              </p>
              <p className="mt-1 break-all font-mono text-xs text-[var(--text-primary)]">
                {user?.id || '—'}
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={handleCopy}>
              {copied ? 'Copied' : 'Copy ID'}
            </Button>
          </div>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            Platform Role
          </p>
          <div className="mt-2">
            <StatusBadge tone="brand">{user?.role || 'USER'}</StatusBadge>
          </div>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            Account Status
          </p>
          <div className="mt-2">
            <StatusBadge tone="success" dot>Active</StatusBadge>
          </div>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            Created At
          </p>
          <p className="mt-1 text-sm text-[var(--text-primary)]">
            {user?.createdAt ? new Date(user.createdAt).toLocaleString() : '—'}
          </p>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            Last Updated
          </p>
          <p className="mt-1 text-sm text-[var(--text-primary)]">
            {user?.updatedAt ? new Date(user.updatedAt).toLocaleString() : '—'}
          </p>
        </div>
      </div>

      <UnavailableBanner
        title="Account Deletion & Email Verification"
        description="Self-service account deletion and email verification workflows are not yet implemented in the backend API. Contact your platform administrator for account removal."
      />
    </Card>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const [prefs, setPrefs] = useState(loadDisplayPrefs);
  const [savedMsg, setSavedMsg] = useState('');

  const handleSavePrefs = () => {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      setSavedMsg('Display preferences saved locally in your browser.');
      setTimeout(() => setSavedMsg(''), 3000);
    } catch {
      // ignore
    }
  };

  return (
    <Card className="p-6 space-y-6">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Appearance</h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Customize how DevOpsHub looks in this browser.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div>
          <p className="text-sm font-medium text-[var(--text-primary)]">Theme Mode</p>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Deep black dark mode or crisp light theme.
          </p>
        </div>
        <div
          className="inline-flex items-center rounded-full border border-[var(--border-default)] bg-[var(--bg-card)] p-1"
          role="group"
          aria-label="Theme selection"
        >
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              theme === 'light'
                ? 'bg-[var(--brand)] text-white shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <SunIcon className="h-3.5 w-3.5" />
            Light
          </button>
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              theme === 'dark'
                ? 'bg-[var(--brand)] text-white shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MoonIcon className="h-3.5 w-3.5" />
            Dark
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Display Timezone (local)
          </label>
          <FilterDropdown
            label="Display timezone"
            value={prefs.timezone}
            onChange={(val) => setPrefs((p) => ({ ...p, timezone: val }))}
            className="w-full"
            options={[
              { value: 'UTC', label: 'UTC' },
              { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST)' },
              { value: 'America/New_York', label: 'America/New_York (EST/EDT)' },
              { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PST/PDT)' },
              { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
            ]}
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Date Format (local)
          </label>
          <FilterDropdown
            label="Date format"
            value={prefs.dateFormat}
            onChange={(val) => setPrefs((p) => ({ ...p, dateFormat: val }))}
            className="w-full"
            options={[
              { value: 'locale', label: 'Browser default' },
              { value: 'iso', label: 'ISO (YYYY-MM-DD)' },
              { value: 'relative', label: 'Relative (2m ago)' },
            ]}
          />
        </div>
      </div>

      <FeedbackBanner type="success" message={savedMsg} />

      <div className="flex justify-end">
        <Button size="sm" onClick={handleSavePrefs}>
          Save Preferences
        </Button>
      </div>
    </Card>
  );
}

function NotificationsSection() {
  const [unread, setUnread] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    notificationsApi
      .unreadCount()
      .then((res) => setUnread(res?.data?.unreadCount ?? 0))
      .catch(() => setUnread(0))
      .finally(() => setLoading(false));
  }, []);

  return (
    <Card className="p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Notification Preferences
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          In-app incident alerts are delivered in real time via Socket.IO.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div>
          <p className="text-sm font-medium text-[var(--text-primary)]">
            Unread In-App Notifications
          </p>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Covers incident opened, acknowledged, and resolved events.
          </p>
        </div>
        {loading ? (
          <StatusBadge tone="neutral">Loading...</StatusBadge>
        ) : (
          <StatusBadge tone={unread > 0 ? 'brand' : 'success'}>
            {unread} unread
          </StatusBadge>
        )}
      </div>

      <UnavailableBanner
        title="Granular Per-Event & Email Preferences"
        description="Customizable toggles for pipeline success/failure, deployment alerts, GitHub activity, and email delivery require a backend notification-preferences table and email provider. Only real in-app incident notifications are currently active."
      />
    </Card>
  );
}

function SecuritySection() {
  const [form, setForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (form.newPassword !== form.confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setSaving(true);
    try {
      await authApi.changePassword({
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setSuccess(
        'Password updated successfully. All other active sessions have been revoked.'
      );
    } catch (err) {
      setError(
        err?.errors?.body?.join(' ') ||
          err?.message ||
          'Failed to update password.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-6 space-y-6">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Password &amp; Security
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Update your password. Changing it automatically revokes other active sessions.
        </p>
      </div>

      {error && <ErrorBanner message={error} />}
      <FeedbackBanner type="success" message={success} />

      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          id="sec-current-pw"
          type="password"
          label="Current password"
          value={form.currentPassword}
          onChange={(e) =>
            setForm((f) => ({ ...f, currentPassword: e.target.value }))
          }
          autoComplete="current-password"
          required
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id="sec-new-pw"
            type="password"
            label="New password"
            placeholder="8+ chars, upper, lower, number"
            value={form.newPassword}
            onChange={(e) =>
              setForm((f) => ({ ...f, newPassword: e.target.value }))
            }
            autoComplete="new-password"
            required
          />
          <Input
            id="sec-confirm-pw"
            type="password"
            label="Confirm new password"
            value={form.confirmPassword}
            onChange={(e) =>
              setForm((f) => ({ ...f, confirmPassword: e.target.value }))
            }
            autoComplete="new-password"
            required
          />
        </div>
        <div className="flex justify-end gap-2.5 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
              setError('');
            }}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? 'Updating...' : 'Update Password'}
          </Button>
        </div>
      </form>

      <UnavailableBanner
        title="Two-Factor Authentication (2FA)"
        description="TOTP / hardware-key two-factor authentication is not yet implemented on the backend. Access tokens are stored in memory only, and refresh sessions use HttpOnly SameSite=Lax cookies."
      />
    </Card>
  );
}

function SessionsSection() {
  const { logout } = useAuth();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authApi.listSessions();
      setSessions(res?.data?.sessions || []);
    } catch (err) {
      setError(err?.message || 'Unable to load active sessions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleRevokeOthers = async () => {
    setRevoking(true);
    setError('');
    setMsg('');
    try {
      const res = await authApi.revokeOtherSessions();
      const count = res?.data?.revokedCount ?? 0;
      setConfirmOpen(false);
      setMsg(
        `Signed out of ${count} other active session${count === 1 ? '' : 's'}.`
      );
      await loadSessions();
    } catch (err) {
      setError(err?.message || 'Failed to revoke other sessions.');
    } finally {
      setRevoking(false);
    }
  };

  const otherCount = sessions.filter((s) => !s.isCurrent).length;

  return (
    <Card className="p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Active Sessions
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Active refresh-token sessions stored in PostgreSQL.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={loadSessions}>
            Refresh
          </Button>
          {otherCount > 0 && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => setConfirmOpen(true)}
            >
              Sign Out Others ({otherCount})
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadSessions} />}
      <FeedbackBanner type="success" message={msg} />

      {loading ? (
        <LoadingState label="Loading active sessions..." />
      ) : sessions.length === 0 ? (
        <EmptyState
          title="No active refresh sessions found"
          description="Sessions appear here once you sign in with cookie authentication."
        />
      ) : (
        <div className="space-y-2.5">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[var(--text-primary)]">
                    Session {s.id.slice(0, 8)}…
                  </span>
                  {s.isCurrent && (
                    <StatusBadge tone="success" dot>
                      Current Session
                    </StatusBadge>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Created: {new Date(s.createdAt).toLocaleString()} · Expires:{' '}
                  {new Date(s.expiresAt).toLocaleString()}
                </p>
              </div>
              {s.isCurrent && (
                <Button size="sm" variant="danger" onClick={logout}>
                  Sign Out
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmationModal
        open={confirmOpen}
        title="Sign Out Other Sessions"
        message={`Revoke all ${otherCount} other active refresh session(s)? Your current session will remain signed in.`}
        confirmLabel="Revoke Others"
        loading={revoking}
        onConfirm={handleRevokeOthers}
        onClose={() => setConfirmOpen(false)}
      />
    </Card>
  );
}

function IntegrationsSection() {
  const [installations, setInstallations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [disconnectTarget, setDisconnectTarget] = useState(null);

  const loadInstallations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await githubApi.listInstallations();
      setInstallations(res?.data?.installations || []);
    } catch (err) {
      setError(err?.message || 'Unable to load GitHub installations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInstallations();
  }, [loadInstallations]);

  const handleDisconnect = async () => {
    if (!disconnectTarget) return;
    try {
      await githubApi.disconnectInstallation(disconnectTarget.installationId);
      setDisconnectTarget(null);
      await loadInstallations();
    } catch (err) {
      setError(err?.message || 'Failed to disconnect installation.');
    }
  };

  return (
    <Card className="p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Connected Applications
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Manage GitHub App installations connected to your account.
          </p>
        </div>
        <Link to="/github">
          <Button size="sm">Manage GitHub Integration →</Button>
        </Link>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadInstallations} />}

      {loading ? (
        <LoadingState label="Loading connected apps..." />
      ) : installations.length === 0 ? (
        <EmptyState
          icon={<GitBranchIcon className="h-5 w-5" />}
          title="No GitHub App installations connected"
          description="Open the GitHub Integration page to connect or sync your GitHub App installation."
        />
      ) : (
        <div className="space-y-2.5">
          {installations.map((inst) => (
            <div
              key={inst.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3"
            >
              <div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {inst.accountLogin}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {inst.accountType} · ID {inst.installationId}
                  {inst.repositorySelection
                    ? ` · ${inst.repositorySelection === 'all' ? 'All repos' : 'Selected repos'}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge
                  tone={inst.suspendedAt ? 'warning' : 'success'}
                  dot
                >
                  {inst.suspendedAt ? 'Suspended' : 'Active'}
                </StatusBadge>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => setDisconnectTarget(inst)}
                >
                  Disconnect
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmationModal
        open={Boolean(disconnectTarget)}
        title="Disconnect GitHub Installation"
        message={`Locally disconnect "${disconnectTarget?.accountLogin}" from DevOpsHub? Token cache will be invalidated.`}
        confirmLabel="Disconnect"
        onConfirm={handleDisconnect}
        onClose={() => setDisconnectTarget(null)}
      />
    </Card>
  );
}

function DeveloperSection() {
  const { connected } = useSocket();
  const apiUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

  return (
    <Card className="p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Developer Settings
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          API endpoint configuration and realtime connectivity status.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            REST API Base URL
          </p>
          <p className="mt-1 break-all font-mono text-xs text-[var(--text-primary)]">
            {apiUrl}
          </p>
        </div>
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            Socket.IO Realtime
          </p>
          <div className="mt-2">
            <StatusBadge tone={connected ? 'success' : 'warning'} dot>
              {connected ? 'Connected' : 'Disconnected'}
            </StatusBadge>
          </div>
        </div>
      </div>

      <UnavailableBanner
        title="Personal API Tokens & CLI Config"
        description="Personal access tokens (PATs), token revocation UI, and CLI authentication are not yet supported by the backend API. Do not hardcode credentials in client code."
      />
    </Card>
  );
}

function WorkspaceSection({ user }) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    projectsApi
      .list()
      .then((res) => setProjects(res?.data?.projects || []))
      .catch((err) => setError(err?.message || 'Unable to load workspace memberships.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <Card className="p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Workspace &amp; Memberships
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Platform role: <strong className="text-[var(--brand-highlight)]">{user?.role || 'USER'}</strong>. Project access is strictly enforced via RBAC membership.
        </p>
      </div>

      {error && <ErrorBanner message={error} />}

      {loading ? (
        <LoadingState label="Loading project memberships..." />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={<FolderIcon className="h-5 w-5" />}
          title="No project memberships yet"
          description="Create or join a project to see your workspace access roles here."
        />
      ) : (
        <div className="space-y-2.5">
          {projects.map((p) => (
            <Link
              key={p.id}
              to={`/projects/${p.id}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--brand-border)] hover:bg-[var(--bg-hover)]"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {p.name}
                </p>
                <p className="truncate text-xs text-[var(--text-muted)]">
                  {p.repoFullName || 'No repository linked'}
                </p>
              </div>
              <StatusBadge tone="brand">{p.myRole}</StatusBadge>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function SettingsPage() {
  const { user, updateUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = NAV_SECTIONS.some((s) => s.id === searchParams.get('tab'))
    ? searchParams.get('tab')
    : 'profile';
  const [activeTab, setActiveTab] = useState(initialTab);

  const selectTab = (id) => {
    setActiveTab(id);
    setSearchParams({ tab: id }, { replace: true });
  };

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <SettingsIcon className="h-6 w-6 shrink-0 text-[var(--brand)]" />
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-[28px]">
            Settings
          </h1>
        </div>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Manage your account, security, integrations and preferences.
        </p>
      </div>

      <div className="grid w-full min-w-0 grid-cols-1 gap-6 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)]">
        {/* Left-side Settings Navigation Panel */}
        <nav
          aria-label="Settings navigation"
          className="w-full min-w-0 max-w-full overflow-x-auto pb-1 lg:overflow-visible lg:pb-0"
        >
          <div className="dh-card flex w-max min-w-full gap-1 p-2 lg:w-full lg:flex-col">
            {NAV_SECTIONS.map(({ id, label, icon: Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium whitespace-nowrap lg:w-full ${
                    isActive
                      ? 'dh-nav-active text-[var(--text-primary)]'
                      : 'dh-nav-item text-[var(--text-secondary)]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-[var(--brand)]' : ''
                    }`}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Main Content Panel */}
        <div className="w-full min-w-0 max-w-full">
          {activeTab === 'profile' && (
            <ProfileSection user={user} updateUser={updateUser} />
          )}
          {activeTab === 'account' && <AccountSection user={user} />}
          {activeTab === 'appearance' && <AppearanceSection />}
          {activeTab === 'notifications' && <NotificationsSection />}
          {activeTab === 'security' && <SecuritySection />}
          {activeTab === 'sessions' && <SessionsSection />}
          {activeTab === 'integrations' && <IntegrationsSection />}
          {activeTab === 'developer' && <DeveloperSection />}
          {activeTab === 'workspace' && <WorkspaceSection user={user} />}
        </div>
      </div>
    </div>
  );
}
