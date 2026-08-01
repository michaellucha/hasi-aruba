interface WaveDividerProps {
  className?: string;
  /** flip vertically so the wave curves the other direction */
  flip?: boolean;
  /** fill color — defaults to the page background (off-white) */
  fill?: string;
}

/**
 * Gentle multi-layer wave divider.  Place between page sections.
 * The default fill is var(--hasi-off-white) so it blends with the
 * background; pass a different fill when placing on a coloured section.
 */
export function WaveDivider({
  className = '',
  flip = false,
  fill = 'var(--hasi-off-white)',
}: WaveDividerProps) {
  return (
    <div
      className={`w-full overflow-hidden leading-none ${flip ? 'rotate-180' : ''} ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 1440 80"
        xmlns="http://www.w3.org/2000/svg"
        preserveAspectRatio="none"
        className="w-full h-16 md:h-20"
      >
        {/* back wave — lighter / more transparent */}
        <path
          d="M0,40 C240,70 480,10 720,40 C960,70 1200,10 1440,40 L1440,80 L0,80 Z"
          fill={fill}
          opacity="0.4"
        />
        {/* front wave */}
        <path
          d="M0,55 C200,30 400,75 720,50 C1040,25 1240,70 1440,48 L1440,80 L0,80 Z"
          fill={fill}
        />
      </svg>
    </div>
  );
}
