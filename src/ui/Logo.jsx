// Logo Pulse : P blanc, la barre légèrement détachée de la boucle.
export function LogoMark({ size = 28, color = '#fff' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label="Pulse">
      <rect x="5" y="3" width="3.4" height="18" rx="1.7" fill={color} />
      <path d="M11.4 3.2h2.6a5.4 5.4 0 0 1 0 10.8h-2.6" stroke={color} strokeWidth="3.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}
