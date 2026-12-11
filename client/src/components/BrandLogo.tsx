export function BrandLogo({
  size = 'md',
  showTagline = false,
}: {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
}) {
  const iconSize = size === 'lg' ? 46 : size === 'sm' ? 28 : 34;
  const fontSize = size === 'lg' ? '1.75rem' : size === 'sm' ? '1.08rem' : '1.28rem';

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <svg
        className="brand-logo-svg"
        width={iconSize}
        height={iconSize}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="interpWaveLeft" x1="4" y1="14" x2="36" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6366f1" />
            <stop offset="55%" stopColor="#3b82f6" />
            <stop offset="100%" stopColor="#06b6d4" />
          </linearGradient>
          <linearGradient id="interpWaveRight" x1="28" y1="12" x2="60" y2="50" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#06b6d4" />
            <stop offset="55%" stopColor="#2563eb" />
            <stop offset="100%" stopColor="#5b21b6" />
          </linearGradient>
        </defs>

        {/* Outer & inner left sound waves */}
        <path className="brand-wave brand-wave-left brand-wave-3" d="M8 25C6.2 29.3 6.2 34.7 8 39" stroke="url(#interpWaveLeft)" strokeWidth="3.2" strokeLinecap="round" />
        <path className="brand-wave brand-wave-left brand-wave-2" d="M13.5 21C10.8 27.6 10.8 36.4 13.5 43" stroke="url(#interpWaveLeft)" strokeWidth="3.4" strokeLinecap="round" />
        <path className="brand-wave brand-wave-left brand-wave-1" d="M19.5 17C15.8 25.8 15.8 38.2 19.5 47" stroke="url(#interpWaveLeft)" strokeWidth="3.6" strokeLinecap="round" />

        {/* Outer & inner right sound waves */}
        <path className="brand-wave brand-wave-right brand-wave-3" d="M56 25C57.8 29.3 57.8 34.7 56 39" stroke="url(#interpWaveRight)" strokeWidth="3.2" strokeLinecap="round" />
        <path className="brand-wave brand-wave-right brand-wave-2" d="M50.5 21C53.2 27.6 53.2 36.4 50.5 43" stroke="url(#interpWaveRight)" strokeWidth="3.4" strokeLinecap="round" />
        <path className="brand-wave brand-wave-right brand-wave-1" d="M44.5 17C48.2 25.8 48.2 38.2 44.5 47" stroke="url(#interpWaveRight)" strokeWidth="3.6" strokeLinecap="round" />

        {/* Central intertwined ribbons */}
        <path
          className="brand-ribbon brand-ribbon-left"
          d="M23 11C33.5 14 39 23.5 39 32C39 40.5 33.5 50 23 53"
          stroke="url(#interpWaveLeft)"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          className="brand-ribbon brand-ribbon-right"
          d="M41 11C30.5 14 25 23.5 25 32C25 40.5 30.5 50 41 53"
          stroke="url(#interpWaveRight)"
          strokeWidth="5"
          strokeLinecap="round"
        />
      </svg>

      <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.08 }}>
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
        {showTagline && (
          <span
            style={{
              fontSize: size === 'lg' ? '0.68rem' : '0.58rem',
              letterSpacing: '0.14em',
              fontWeight: 600,
              color: 'var(--text-muted)',
              marginTop: 2,
            }}
          >
            IA e INTELIGENCIA NATURAL
          </span>
        )}
      </div>
    </div>
  );
}
