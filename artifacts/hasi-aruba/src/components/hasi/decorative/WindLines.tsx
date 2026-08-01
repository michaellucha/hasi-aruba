interface WindLinesProps {
  className?: string;
  opacity?: number;
  color?: string;
}

/**
 * Subtle abstract wind-line background pattern — evokes the constant
 * Aruban trade-winds without literal beach imagery.  Designed to be
 * placed as an absolutely-positioned background element inside a
 * `relative overflow-hidden` container.
 */
export function WindLines({
  className = '',
  opacity = 0.06,
  color = 'var(--hasi-navy)',
}: WindLinesProps) {
  return (
    <svg
      viewBox="0 0 800 400"
      xmlns="http://www.w3.org/2000/svg"
      className={`pointer-events-none select-none ${className}`}
      aria-hidden="true"
      style={{ opacity }}
    >
      {/* Gentle arc lines suggesting wind movement */}
      {[0, 30, 60, 90, 120, 150, 180].map((offset, i) => (
        <path
          key={i}
          d={`M${-60 + offset * 1.1},${80 + i * 35} Q${300 + offset},${40 + i * 28} ${860 + offset * 0.6},${90 + i * 32}`}
          stroke={color}
          strokeWidth={i % 2 === 0 ? 1.5 : 1}
          fill="none"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
