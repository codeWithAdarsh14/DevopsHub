import { useCallback, useEffect, useRef, useState } from 'react';
import { notificationsApi } from '../services/apiClient';
import { useSocket } from '../context/SocketContext';
import { BellIcon } from './Icons';
import { Button, ErrorBanner, LoadingState } from './ui';

function formatTime(iso) {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default function NotificationDropdown() {
  const { subscribe, connected } = useSocket();
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef(null);

  const loadUnreadCount = useCallback(async () => {
    try {
      const res = await notificationsApi.unreadCount();
      setUnreadCount(res?.data?.unreadCount ?? 0);
    } catch {
      // Ignore silent badge refresh errors
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await notificationsApi.list({ page: 1, limit: 15 });
      setItems(res?.data?.notifications || []);
    } catch (err) {
      setError(err?.message || 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUnreadCount();
  }, [loadUnreadCount]);

  useEffect(() => {
    if (open) {
      loadNotifications();
      loadUnreadCount();
    }
  }, [open, loadNotifications, loadUnreadCount]);

  useEffect(() => {
    const offCreated = subscribe('notification:created', (notif) => {
      setUnreadCount((c) => c + 1);
      setItems((prev) => [notif, ...prev.filter((i) => i.id !== notif.id)].slice(0, 15));
    });
    const offRead = subscribe('notification:read', (payload) => {
      if (payload?.all) {
        setUnreadCount(0);
        setItems((prev) =>
          prev.map((i) => ({ ...i, readAt: i.readAt || payload.readAt }))
        );
      } else if (payload?.notificationId) {
        setItems((prev) =>
          prev.map((i) =>
            i.id === payload.notificationId
              ? { ...i, readAt: payload.readAt }
              : i
          )
        );
        loadUnreadCount();
      }
    });
    return () => {
      offCreated();
      offRead();
    };
  }, [subscribe, connected, loadUnreadCount]);

  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleMarkRead = async (id) => {
    try {
      const res = await notificationsApi.markRead(id);
      const updated = res?.data?.notification;
      if (updated) {
        setItems((prev) => prev.map((i) => (i.id === id ? updated : i)));
        loadUnreadCount();
      }
    } catch (err) {
      setError(err?.message || 'Unable to mark notification as read.');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      const now = new Date().toISOString();
      setItems((prev) => prev.map((i) => ({ ...i, readAt: i.readAt || now })));
      setUnreadCount(0);
    } catch (err) {
      setError(err?.message || 'Unable to mark all as read.');
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] transition-colors hover:border-[var(--brand)] hover:text-[var(--text-primary)]"
      >
        <BellIcon className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--status-danger)] px-1 text-[10px] font-bold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="dh-card absolute right-0 z-50 mt-2 w-80 overflow-hidden sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Notifications
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                {unreadCount} unread · {connected ? 'Live' : 'Connecting...'}
              </p>
            </div>
            {unreadCount > 0 && (
              <Button size="sm" variant="ghost" onClick={handleMarkAllRead}>
                Mark all read
              </Button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {error && (
              <div className="p-3">
                <ErrorBanner message={error} onRetry={loadNotifications} />
              </div>
            )}
            {loading ? (
              <LoadingState label="Loading notifications..." />
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                No notifications yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {items.map((n) => (
                  <li
                    key={n.id}
                    className={`px-4 py-3 transition-colors ${
                      n.readAt ? 'opacity-70' : 'bg-[var(--brand-soft)]/35'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--text-primary)]">
                          {n.title}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                          {n.message}
                        </p>
                        <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                          {formatTime(n.createdAt)}
                        </p>
                      </div>
                      {!n.readAt && (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(n.id)}
                          className="shrink-0 text-[11px] font-medium text-[var(--brand)] hover:underline"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
