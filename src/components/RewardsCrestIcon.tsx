/** Minimal brushed-gold star seal emblem used across TableTapy rewards surfaces. */
export function RewardsCrestIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="10.5" stroke="#FBBF24" strokeOpacity="0.45" strokeWidth="1.25" />
      <circle cx="12" cy="12" r="7.5" fill="#FBBF24" fillOpacity="0.14" />
      <path
        d="M12 6.8L13.55 10.05L17.1 10.52L14.5 13L15.15 16.5L12 14.8L8.85 16.5L9.5 13L6.9 10.52L10.45 10.05L12 6.8Z"
        fill="#FBBF24"
      />
    </svg>
  );
}
