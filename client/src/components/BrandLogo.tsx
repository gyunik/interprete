export function BrandLogo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const iconSize = size === 'lg' ? 34 : size === 'sm' ? 22 : 26;
  const fontSize = size === 'lg' ? '1.55rem' : size === 'sm' ? '1.05rem' : '1.22rem';

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="interpGrad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6366f1" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
        </defs>
        <rect width="36" height="36" rx="10" fill="url(#interpGrad)" />
        <rect x="9" y="14" width="3" height="8" rx="1.5" fill="white" />
        <rect x="14.5" y="9" width="3" height="18" rx="1.5" fill="white" />
        <rect x="20" y="12" width="3" height="12" rx="1.5" fill="white" />
        <rect x="25.5" y="15.5" width="3" height="5" rx="1.5" fill="white" opacity="0.85" />
      </svg>
      <span
        style={{
          fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif",
          fontWeight: 800,
          fontSize,
          letterSpacing: '-0.03em',
          color: 'var(--text)',
        }}
      >
        Interprete
      </span>
    </div>
  );
}
