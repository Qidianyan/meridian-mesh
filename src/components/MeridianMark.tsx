export function MeridianMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <rect x="6" y="6" width="52" height="52" stroke="#1E1B18" strokeWidth="3" />
      <path d="M32 6V58M6 32H58" stroke="#1E1B18" strokeWidth="2.2" />
      <path d="M32 6C20 14 20 50 32 58C44 50 44 14 32 6Z" stroke="#1E1B18" strokeWidth="2.6" />
      <rect x="25" y="25" width="14" height="14" fill="#C94A29" />
      <circle cx="50" cy="14" r="4" fill="#D99B26" />
    </svg>
  );
}

export function SlidersIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 4H14M2 8H14M2 12H14" stroke="currentColor" strokeWidth="1.5" />
      <rect x="4" y="2.2" width="3" height="3.6" fill="currentColor" />
      <rect x="9.5" y="6.2" width="3" height="3.6" fill="currentColor" />
      <rect x="5.5" y="10.2" width="3" height="3.6" fill="currentColor" />
    </svg>
  );
}

export function MeshLayersIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="5.5" height="5.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9" y="9" width="5.5" height="5.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 4.25H11.75V9" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function BoundaryShieldIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 1.5L13.5 3.8V8.1C13.5 11.4 11.1 13.7 8 14.7C4.9 13.7 2.5 11.4 2.5 8.1V3.8L8 1.5Z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.5 8.2L7.2 9.9L10.7 6.3" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
