export function BrandLogo({ className = 'h-8 w-8' }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M18 3L31 10.5V25.5L18 33L5 25.5V10.5L18 3Z"
        fill="url(#dh-cube-grad)"
      />
      <path
        d="M18 3L31 10.5L18 18L5 10.5L18 3Z"
        fill="#FB923C"
        fillOpacity="0.95"
      />
      <path
        d="M18 18L31 10.5V25.5L18 33V18Z"
        fill="#EA580C"
        fillOpacity="0.95"
      />
      <path
        d="M18 12.5L23 15.3V20.7L18 23.5L13 20.7V15.3L18 12.5Z"
        fill="#0B0F14"
        fillOpacity="0.4"
      />
      <defs>
        <linearGradient id="dh-cube-grad" x1="5" y1="3" x2="31" y2="33">
          <stop stopColor="#FB923C" />
          <stop offset="1" stopColor="#EA580C" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const iconProps = (className) => ({
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.75',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  className: className || 'h-4 w-4',
  'aria-hidden': true,
});

export const HomeIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M3 10.5L12 3l9 7.5" />
    <path d="M5 9.5V20h14V9.5" />
  </svg>
);

export const FolderIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
  </svg>
);

export const PipelineIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M4 6h16M4 12h10M4 18h14" />
    <circle cx="19" cy="12" r="2" />
  </svg>
);

export const BoxIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
    <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
  </svg>
);

export const RocketIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M12 3c3.5 2 5 6 5 10l-5 4-5-4c0-4 1.5-8 5-10z" />
    <circle cx="12" cy="10" r="1.5" />
    <path d="M9 18l-2 3m8-3l2 3" />
  </svg>
);

export const AlertTriangleIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M12 3L2 20h20L12 3z" />
    <path d="M12 10v4m0 4h.01" />
  </svg>
);

export const GitBranchIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <circle cx="6" cy="6" r="2" />
    <circle cx="18" cy="8" r="2" />
    <circle cx="6" cy="18" r="2" />
    <path d="M6 8v8M8 6h4a4 4 0 014 4v0" />
  </svg>
);

export const SettingsIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 00.3 1.8l.1.1-2 2-.1-.1a1.6 1.6 0 00-1.8-.3 1.6 1.6 0 00-1 1.5V21h-2.8v-.1a1.6 1.6 0 00-1-1.5 1.6 1.6 0 00-1.8.3l-.1.1-2-2 .1-.1a1.6 1.6 0 00.3-1.8 1.6 1.6 0 00-1.5-1H3v-2.8h.1a1.6 1.6 0 001.5-1 1.6 1.6 0 00-.3-1.8l-.1-.1 2-2 .1.1a1.6 1.6 0 001.8.3 1.6 1.6 0 001-1.5V3h2.8v.1a1.6 1.6 0 001 1.5 1.6 1.6 0 001.8-.3l.1-.1 2 2-.1.1a1.6 1.6 0 00-.3 1.8 1.6 1.6 0 001.5 1H21v2.8h-.1a1.6 1.6 0 00-1.5 1z" />
  </svg>
);

export const SearchIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);

export const BellIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M18 8a6 6 0 00-12 0c0 7-3 7-3 7h18s-3 0-3-7z" />
    <path d="M10 19a2 2 0 004 0" />
  </svg>
);

export const SunIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4l1.4-1.4" />
  </svg>
);

export const MoonIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" />
  </svg>
);

export const MailIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </svg>
);

export const LockIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 018 0v4" />
  </svg>
);

export const UserIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20c1.5-4 5-6 8-6s6.5 2 8 6" />
  </svg>
);

export const EyeIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
);

export const EyeOffIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M3 3l18 18" />
    <path d="M10.6 10.6a2.5 2.5 0 003.5 3.5" />
    <path d="M6.5 6.5C4 8.2 2 12 2 12s3.5 6 10 6c1.9 0 3.6-.5 5-1.3" />
    <path d="M9.9 5.2A9.8 9.8 0 0112 5c6.5 0 10 7 10 7a16.8 16.8 0 01-2.5 3.5" />
  </svg>
);

export const MenuIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);

export const CloseIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const LogoutIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" />
    <path d="M16 17l5-5-5-5M21 12H9" />
  </svg>
);

export const BoltIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
  </svg>
);

export const ShieldCheckIcon = ({ className }) => (
  <svg {...iconProps(className)}>
    <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
    <path d="M9 12l2 2 4-4" />
  </svg>
);

export const CloudServerIllustration = () => (
  <svg
    viewBox="0 0 260 210"
    fill="none"
    className="h-auto w-full max-w-[260px]"
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="dh-glow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#F97316" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#F97316" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="dh-cloud" x1="120" y1="20" x2="210" y2="95">
        <stop stopColor="#FB923C" />
        <stop offset="1" stopColor="#EA580C" />
      </linearGradient>
    </defs>
    <ellipse cx="130" cy="120" rx="110" ry="75" fill="url(#dh-glow)" />
    {/* Glowing cloud outline */}
    <path
      d="M116 86h78a22 22 0 004-43.6A32 32 0 00138 34a24 24 0 00-22 52z"
      stroke="url(#dh-cloud)"
      strokeWidth="2.5"
      fill="#F97316"
      fillOpacity="0.08"
    />
    {/* Isometric server stack */}
    {[118, 92, 66].map((y, idx) => (
      <g key={y} transform={`translate(0, ${idx * 0})`}>
        <path
          d={`M48 ${y}l52-24 52 24-52 24-52-24z`}
          fill="#1C222B"
          stroke={idx === 2 ? '#FB923C' : '#303741'}
          strokeWidth="1.5"
        />
        <path
          d={`M48 ${y}v16l52 24v-16l-52-24z`}
          fill="#151A21"
          stroke="#303741"
          strokeWidth="1.2"
        />
        <path
          d={`M152 ${y}v16l-52 24v-16l52-24z`}
          fill="#0F141A"
          stroke="#303741"
          strokeWidth="1.2"
        />
        <circle cx="66" cy={y + 15} r="2.2" fill="#F97316" />
        <circle cx="75" cy={y + 19} r="2.2" fill="#10B981" />
      </g>
    ))}
    {/* Side mini node */}
    <path
      d="M162 146l24-11 24 11-24 11-24-11z"
      fill="#1C222B"
      stroke="#303741"
      strokeWidth="1.4"
    />
    <path
      d="M162 146v18l24 11v-18l-24-11z"
      fill="#151A21"
      stroke="#303741"
      strokeWidth="1.2"
    />
    <path
      d="M210 146v18l-24 11v-18l24-11z"
      fill="#0F141A"
      stroke="#303741"
      strokeWidth="1.2"
    />
  </svg>
);
