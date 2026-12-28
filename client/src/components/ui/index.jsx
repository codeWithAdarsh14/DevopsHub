import { useEffect } from 'react';

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  disabled = false,
  children,
  ...props
}) {
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2.5 text-sm',
    lg: 'px-5 py-3 text-sm',
  };

  const variants = {
    primary: 'dh-btn-primary font-semibold',
    secondary:
      'border border-[var(--border-default)] bg-[var(--bg-card-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium',
    ghost:
      'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] font-medium',
    danger:
      'border border-[var(--status-danger)]/40 bg-[var(--status-danger-soft)] text-[var(--status-danger)] hover:opacity-90 font-medium',
  };

  return (
    <button
      type={type}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-sm)] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-main)] disabled:cursor-not-allowed disabled:opacity-55 ${sizes[size]} ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Input({
  label,
  id,
  error,
  leftIcon,
  rightSlot,
  className = '',
  ...props
}) {
  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-medium text-[var(--text-secondary)]"
        >
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        {leftIcon && (
          <span className="pointer-events-none absolute left-3 text-[var(--text-muted)]">
            {leftIcon}
          </span>
        )}
        <input
          id={id}
          className={`w-full rounded-[var(--radius-sm)] border bg-[var(--bg-input)] py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/25 ${
            leftIcon ? 'pl-10' : 'pl-3.5'
          } ${rightSlot ? 'pr-10' : 'pr-3.5'} ${
            error ? 'border-[var(--status-danger)]' : 'border-[var(--border-default)]'
          } ${className}`}
          {...props}
        />
        {rightSlot && (
          <span className="absolute right-2.5 flex items-center">
            {rightSlot}
          </span>
        )}
      </div>
      {error && (
        <p className="text-xs text-[var(--status-danger)]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Card({ className = '', children }) {
  return <section className={`dh-card ${className}`}>{children}</section>;
}

const BADGE_TONES = {
  neutral: 'border-[var(--border-default)] bg-[var(--bg-hover)] text-[var(--text-secondary)]',
  brand: 'border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-highlight)]',
  success:
    'border-[var(--status-success)]/35 bg-[var(--status-success-soft)] text-[var(--status-success)]',
  warning:
    'border-[var(--status-warning)]/35 bg-[var(--status-warning-soft)] text-[var(--status-warning)]',
  danger:
    'border-[var(--status-danger)]/35 bg-[var(--status-danger-soft)] text-[var(--status-danger)]',
  info:
    'border-[var(--status-info)]/35 bg-[var(--status-info-soft)] text-[var(--status-info)]',
};

export function StatusBadge({ tone = 'neutral', dot = false, children }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        BADGE_TONES[tone] || BADGE_TONES.neutral
      }`}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function LoadingState({ label = 'Loading...' }) {
  return (
    <div className="flex items-center justify-center gap-3 py-10 text-sm text-[var(--text-secondary)]">
      <span
        className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--brand)]"
        aria-hidden="true"
      />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--status-danger)]/35 bg-[var(--status-danger-soft)] px-4 py-3 text-sm text-[var(--status-danger)]"
    >
      <span>{message}</span>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--border-default)] bg-[var(--bg-secondary)]/50 px-6 py-8 text-center">
      {icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-card-elevated)] text-[var(--text-muted)]">
          {icon}
        </div>
      )}
      <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-xs text-[var(--text-secondary)]">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Pagination({ page, totalPages, onPageChange }) {
  if (!totalPages || totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 pt-4 text-xs text-[var(--text-secondary)]">
      <span>
        Page <strong className="text-[var(--text-primary)]">{page}</strong> of{' '}
        <strong className="text-[var(--text-primary)]">{totalPages}</strong>
      </span>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

export function Modal({ open, title, onClose, children }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="dh-card w-full max-w-lg p-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {title}
          </h2>
          <Button
            size="sm"
            variant="ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            ✕
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export {
  MetricCard,
  DataTable,
  SearchBar,
  FilterDropdown,
  ConfirmationModal,
  FormModal,
  UserMenu,
} from './components';

export {
  DonutChart,
  TrendAreaChart,
  StatusBarList,
  BrandedHeroPanel,
} from './charts';
