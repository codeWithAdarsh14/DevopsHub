import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from './index';
import { LogoutIcon, SearchIcon } from '../Icons';

const METRIC_TONES = {
  brand: {
    chip: 'border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]',
    line: '#F97316',
  },
  success: {
    chip: 'border-[var(--status-success)]/30 bg-[var(--status-success-soft)] text-[var(--status-success)]',
    line: '#10B981',
  },
  purple: {
    chip: 'border-purple-500/30 bg-purple-500/15 text-purple-400',
    line: '#A855F7',
  },
  danger: {
    chip: 'border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] text-[var(--status-danger)]',
    line: '#EF4444',
  },
  info: {
    chip: 'border-[var(--status-info)]/30 bg-[var(--status-info-soft)] text-[var(--status-info)]',
    line: '#3B82F6',
  },
};

export function MetricCard({
  label,
  value,
  subtext,
  icon: Icon,
  tone = 'brand',
  sparkline = true,
}) {
  const palette = METRIC_TONES[tone] || METRIC_TONES.brand;
  return (
    <section className="dh-card dh-card-metric flex items-center justify-between gap-3 p-5">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          {Icon && (
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] border ${palette.chip}`}
            >
              <Icon className="h-5 w-5" />
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-[var(--text-secondary)]">
              {label}
            </p>
            <p className="mt-0.5 text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              {value}
            </p>
          </div>
        </div>
        {subtext && (
          <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
            {subtext}
          </p>
        )}
      </div>
      {sparkline && (
        <svg
          viewBox="0 0 64 28"
          fill="none"
          className="hidden h-7 w-16 shrink-0 opacity-75 sm:block"
          aria-hidden="true"
        >
          <path
            d="M2 22 L16 17 L26 20 L40 10 L50 13 L62 4"
            stroke={palette.line}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </section>
  );
}

export function DataTable({ columns, rows, rowKey, emptyState }) {
  if (!rows || rows.length === 0) {
    return emptyState || null;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-[var(--border-subtle)] text-xs font-medium text-[var(--text-muted)]">
            {columns.map((col) => (
              <th key={col.key} className={`px-4 py-3 font-medium ${col.className || ''}`}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)]">
          {rows.map((row) => (
            <tr
              key={typeof rowKey === 'function' ? rowKey(row) : row[rowKey]}
              className="dh-table-row"
            >
              {columns.map((col) => (
                <td key={col.key} className={`px-4 py-3.5 text-[var(--text-primary)] ${col.cellClassName || ''}`}>
                  {col.render ? col.render(row) : row[col.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SearchBar({
  value,
  onChange,
  placeholder = 'Search...',
  disabled = false,
  className = '',
}) {
  return (
    <div className={`relative flex items-center ${className}`}>
      <SearchIcon className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--text-muted)]" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        className="w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-input)] py-2 pl-9 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/20 disabled:cursor-not-allowed disabled:opacity-70"
      />
    </div>
  );
}

export function FilterDropdown({
  label,
  value,
  onChange,
  options = [],
  className = '',
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
      className={`rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/20 ${className}`}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

export function ConfirmationModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
  onConfirm,
  onClose,
}) {
  return (
    <Modal open={open} title={title} onClose={onClose}>
      <p className="text-sm text-[var(--text-secondary)]">{message}</p>
      <div className="mt-6 flex justify-end gap-2.5">
        <Button variant="secondary" size="sm" onClick={onClose} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button
          variant={tone === 'danger' ? 'danger' : 'primary'}
          size="sm"
          onClick={onConfirm}
          disabled={loading}
        >
          {loading ? 'Working...' : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function FormModal({
  open,
  title,
  submitLabel = 'Save',
  submitting = false,
  onSubmit,
  onClose,
  children,
}) {
  return (
    <Modal open={open} title={title} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        {children}
        <div className="flex justify-end gap-2.5 pt-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={submitting}>
            {submitting ? 'Saving...' : submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function UserMenu({ user, onLogout, initials }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onClickOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Account menu"
        className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-card-elevated)] text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--brand)]"
      >
        {initials}
      </button>
      {open && (
        <div
          role="menu"
          className="dh-card absolute right-0 z-50 mt-2 w-56 p-2"
        >
          <div className="border-b border-[var(--border-subtle)] px-3 py-2">
            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {user?.name || 'User'}
            </p>
            <p className="truncate text-xs text-[var(--text-muted)]">
              {user?.email || ''}
            </p>
            <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-[var(--brand)]">
              {user?.role === 'SUPER_ADMIN' ? 'Super Admin' : 'User'}
            </p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout?.();
            }}
            className="mt-1 flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--status-danger)] hover:bg-[var(--bg-hover)]"
          >
            <LogoutIcon className="h-4 w-4" />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  );
}
