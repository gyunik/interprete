export function FlagIcon({ code, size = 20 }: { code: string; size?: number }) {
  const height = Math.round(size * 0.72);
  const commonProps = {
    width: size,
    height,
    viewBox: '0 0 28 20',
    style: { borderRadius: 3, flexShrink: 0, display: 'block', boxShadow: '0 0 0 1px rgba(255,255,255,0.14)' },
    'aria-hidden': true as const,
  };

  switch (code) {
    case 'es':
      return (
        <svg {...commonProps}>
          <rect width="28" height="20" fill="#AA151B" />
          <rect y="5" width="28" height="10" fill="#F1BF00" />
        </svg>
      );
    case 'en':
      return (
        <svg {...commonProps}>
          <rect width="28" height="20" fill="#012169" />
          <path d="M0 0L28 20M28 0L0 20" stroke="#FFFFFF" strokeWidth="4" />
          <path d="M0 0L28 20M28 0L0 20" stroke="#C8102E" strokeWidth="2" />
          <path d="M14 0V20M0 10H28" stroke="#FFFFFF" strokeWidth="6" />
          <path d="M14 0V20M0 10H28" stroke="#C8102E" strokeWidth="3.5" />
        </svg>
      );
    case 'pt':
      return (
        <svg {...commonProps}>
          <rect width="28" height="20" fill="#009B3A" />
          <polygon points="14,2.5 25,10 14,17.5 3,10" fill="#FEDF00" />
          <circle cx="14" cy="10" r="4.2" fill="#002776" />
        </svg>
      );
    case 'fr':
      return (
        <svg {...commonProps}>
          <rect width="9.33" height="20" fill="#002395" />
          <rect x="9.33" width="9.34" height="20" fill="#FFFFFF" />
          <rect x="18.67" width="9.33" height="20" fill="#ED2939" />
        </svg>
      );
    case 'de':
      return (
        <svg {...commonProps}>
          <rect width="28" height="6.67" fill="#000000" />
          <rect y="6.67" width="28" height="6.67" fill="#DD0000" />
          <rect y="13.34" width="28" height="6.66" fill="#FFCE00" />
        </svg>
      );
    case 'it':
      return (
        <svg {...commonProps}>
          <rect width="9.33" height="20" fill="#009246" />
          <rect x="9.33" width="9.34" height="20" fill="#FFFFFF" />
          <rect x="18.67" width="9.33" height="20" fill="#CE2B37" />
        </svg>
      );
    case 'ja':
      return (
        <svg {...commonProps}>
          <rect width="28" height="20" fill="#FFFFFF" />
          <circle cx="14" cy="10" r="5" fill="#BC002D" />
        </svg>
      );
    case 'zh':
      return (
        <svg {...commonProps}>
          <rect width="28" height="20" fill="#DE2910" />
          <circle cx="6.5" cy="6" r="2.2" fill="#FFDE00" />
          <circle cx="10.8" cy="3.5" r="0.8" fill="#FFDE00" />
          <circle cx="12.2" cy="5.5" r="0.8" fill="#FFDE00" />
          <circle cx="12.2" cy="8" r="0.8" fill="#FFDE00" />
          <circle cx="10.5" cy="9.8" r="0.8" fill="#FFDE00" />
        </svg>
      );
    default:
      return null;
  }
}
