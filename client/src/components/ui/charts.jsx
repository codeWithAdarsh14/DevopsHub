import { Link } from 'react-router-dom';

/**
 * Circular donut chart matching the DevOpsHub reference dashboard.
 * Renders real numeric segments; when total is 0, shows a subtle empty ring.
 */
export function DonutChart({
  segments = [],
  total = 0,
  centerLabel = 'Total',
  size = 152,
  strokeWidth = 14,
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const positiveTotal = Math.max(
    0,
    segments.reduce((sum, s) => sum + (Number(s.value) || 0), 0)
  );
  const displayTotal = total !== undefined ? total : positiveTotal;

  let offset = 0;
  const arcs =
    positiveTotal > 0
      ? segments
          .filter((s) => (Number(s.value) || 0) > 0)
          .map((s) => {
            const val = Number(s.value) || 0;
            const dash = (val / positiveTotal) * circumference;
            const arc = {
              key: s.key || s.label,
              color: s.color,
              dash,
              gap: circumference - dash,
              offset,
            };
            offset += dash;
            return arc;
          })
      : [];

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${centerLabel}: ${displayTotal}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border-subtle)"
          strokeWidth={strokeWidth}
        />
        {arcs.map((a) => (
          <circle
            key={a.key}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={a.color}
            strokeWidth={strokeWidth}
            strokeDasharray={`${a.dash} ${a.gap}`}
            strokeDashoffset={-a.offset}
            strokeLinecap="round"
            className="transition-all duration-500"
          />
        ))}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          {displayTotal}
        </span>
        <span className="mt-0.5 text-[11px] font-medium text-[var(--text-muted)]">
          {centerLabel}
        </span>
      </div>
    </div>
  );
}

/**
 * Smooth orange trend-line area graph matching Reference Image 1 ("Backend Health").
 * Expects real numeric samples (e.g., latency ms or status points).
 */
export function TrendAreaChart({
  values = [],
  color = '#F97316',
  height = 96,
  label = 'Trend chart',
}) {
  const safeValues = values.length >= 2 ? values : values.length === 1 ? [values[0], values[0]] : [1, 1];
  const width = 320;
  const padX = 6;
  const padY = 12;
  const minVal = Math.min(...safeValues);
  const maxVal = Math.max(...safeValues);
  const span = maxVal - minVal || 1;

  const points = safeValues.map((v, idx) => {
    const x = padX + (idx / (safeValues.length - 1)) * (width - padX * 2);
    const y =
      maxVal === minVal
        ? height * 0.52
        : padY + (1 - (v - minVal) / span) * (height - padY * 2);
    return { x, y };
  });

  const linePath = points
    .map((pt, i) => {
      if (i === 0) return `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
      const prev = points[i - 1];
      const cx = ((prev.x + pt.x) / 2).toFixed(1);
      return `C ${cx} ${prev.y.toFixed(1)}, ${cx} ${pt.y.toFixed(1)}, ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    })
    .join(' ');

  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`;
  const gradId = `dh-trend-grad-${color.replace('#', '')}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full overflow-visible"
      style={{ height }}
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <line
        x1={0}
        y1={height * 0.35}
        x2={width}
        y2={height * 0.35}
        stroke="var(--border-subtle)"
        strokeWidth="1"
        strokeDasharray="3 4"
      />
      <line
        x1={0}
        y1={height * 0.7}
        x2={width}
        y2={height * 0.7}
        stroke="var(--border-subtle)"
        strokeWidth="1"
        strokeDasharray="3 4"
      />
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.length > 0 && (
        <circle
          cx={points[points.length - 1].x}
          cy={points[points.length - 1].y}
          r="3.5"
          fill={color}
          stroke="var(--bg-card)"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

/**
 * Horizontal segmented bar breakdown for Pipeline / Incident / Deployment stats panels.
 */
export function StatusBarList({ items = [] }) {
  const total = items.reduce((s, item) => s + (Number(item.value) || 0), 0);
  return (
    <div className="space-y-3">
      {items.map((item) => {
        const val = Number(item.value) || 0;
        const pct = total > 0 ? Math.round((val / total) * 100) : 0;
        return (
          <div key={item.label} className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                {item.label}
              </span>
              <span className="font-semibold text-[var(--text-primary)]">
                {val}{' '}
                <span className="font-normal text-[var(--text-muted)]">
                  ({pct}%)
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${pct}%`, backgroundColor: item.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Right-side branded illustration panel matching Reference Image 1.
 */
export function BrandedHeroPanel() {
  return (
    <aside className="dh-hero-panel relative flex flex-col items-center justify-between overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border-subtle)] p-6 text-center">
      <div className="pointer-events-none absolute -top-20 -right-16 h-56 w-56 rounded-full bg-[var(--brand)]/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-[var(--brand)]/15 blur-3xl" />

      <div className="relative z-10 flex flex-1 flex-col items-center justify-center py-6">
        {/* Isometric glowing server stack & cloud SVG */}
        <svg
          viewBox="0 0 220 190"
          className="h-44 w-52 drop-shadow-[0_14px_28px_rgba(249,115,22,0.22)]"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="dh-cloud-glow" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FB923C" />
              <stop offset="100%" stopColor="#EA580C" />
            </linearGradient>
            <linearGradient id="dh-server-top" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#262D3B" />
              <stop offset="100%" stopColor="#161B24" />
            </linearGradient>
            <linearGradient id="dh-server-front" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1E2430" />
              <stop offset="100%" stopColor="#12161D" />
            </linearGradient>
          </defs>

          {/* Subtle orbit rings */}
          <ellipse cx="105" cy="145" rx="76" ry="20" stroke="#F97316" strokeOpacity="0.22" strokeWidth="1" />
          <ellipse cx="105" cy="145" rx="94" ry="26" stroke="#F97316" strokeOpacity="0.1" strokeWidth="1" />

          {/* Glowing cloud */}
          <path
            d="M126 78h46c10.5 0 19-8 19-18 0-9.2-7.1-16.8-16.2-17.8C171.8 29.8 160.8 21 147.8 21c-13.2 0-24.3 9.2-27.2 21.6-8.4 1.3-14.6 8.6-14.6 17.4 0 9.9 8.1 18 20 18Z"
            stroke="url(#dh-cloud-glow)"
            strokeWidth="2.5"
            fill="rgba(249,115,22,0.08)"
          />

          {/* Server stack layer 3 (bottom) */}
          <path d="M52 126l53-22 53 22-53 22-53-22Z" fill="url(#dh-server-top)" stroke="#F97316" strokeOpacity="0.35" strokeWidth="1.2" />
          <path d="M52 126v16l53 22v-16l-53-22Z" fill="url(#dh-server-front)" stroke="#2E3646" strokeWidth="1" />
          <path d="M158 126v16l-53 22v-16l53-22Z" fill="#0F131A" stroke="#2E3646" strokeWidth="1" />
          <line x1="65" y1="140" x2="88" y2="149" stroke="#F97316" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.85" />

          {/* Server stack layer 2 (middle) */}
          <path d="M52 100l53-22 53 22-53 22-53-22Z" fill="url(#dh-server-top)" stroke="#F97316" strokeOpacity="0.45" strokeWidth="1.2" />
          <path d="M52 100v16l53 22v-16l-53-22Z" fill="url(#dh-server-front)" stroke="#2E3646" strokeWidth="1" />
          <path d="M158 100v16l-53 22v-16l53-22Z" fill="#0F131A" stroke="#2E3646" strokeWidth="1" />
          <line x1="65" y1="114" x2="88" y2="123" stroke="#FB923C" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.9" />

          {/* Server stack layer 1 (top) */}
          <path d="M52 74l53-22 53 22-53 22-53-22Z" fill="url(#dh-server-top)" stroke="#F97316" strokeOpacity="0.65" strokeWidth="1.3" />
          <path d="M52 74v16l53 22v-16l-53-22Z" fill="url(#dh-server-front)" stroke="#2E3646" strokeWidth="1" />
          <path d="M158 74v16l-53 22v-16l53-22Z" fill="#0F131A" stroke="#2E3646" strokeWidth="1" />
          <line x1="65" y1="88" x2="88" y2="97" stroke="#F97316" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="96" cy="99" r="2.2" fill="#10B981" />
          <circle cx="96" cy="125" r="2.2" fill="#10B981" />
          <circle cx="96" cy="151" r="2.2" fill="#F97316" />
        </svg>

        <h2 className="mt-4 text-xl font-bold tracking-tight text-[var(--text-primary)]">
          Build. Deploy. Monitor.
        </h2>
        <p className="mt-2 max-w-[210px] text-xs leading-relaxed text-[var(--text-secondary)]">
          A complete DevOps platform for modern development teams.
        </p>

        <Link
          to="/projects"
          className="dh-btn-primary mt-6 inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-4 py-2.5 text-xs font-semibold transition-colors"
        >
          Explore Features <span aria-hidden="true">→</span>
        </Link>
      </div>

      <div className="relative z-10 w-full border-t border-[var(--border-subtle)] pt-4 text-[11px] text-[var(--text-muted)]">
        CI/CD · Observability · Incidents
      </div>
    </aside>
  );
}
