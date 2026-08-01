interface DiviDiviProps {
  className?: string;
  color?: string;
  opacity?: number;
}

/**
 * Abstract divi-divi motif — the wind-bent silhouette that is iconic
 * to Aruba.  Kept purely as an abstract geometric form; no literal
 * tree imagery.  Use as a subtle corner or section accent.
 */
export function DiviDivi({
  className = '',
  color = 'var(--hasi-turquoise)',
  opacity = 0.15,
}: DiviDiviProps) {
  return (
    <svg
      viewBox="0 0 200 300"
      xmlns="http://www.w3.org/2000/svg"
      className={`pointer-events-none select-none ${className}`}
      aria-hidden="true"
      style={{ opacity }}
    >
      {/* Trunk — gently curved, wind-swept to the right */}
      <path
        d="M100,280 C95,240 80,200 60,160 C40,120 20,90 30,50"
        stroke={color}
        strokeWidth="8"
        fill="none"
        strokeLinecap="round"
      />
      {/* Branch arcs spreading in the prevailing-wind direction */}
      <path
        d="M30,50 C50,30 90,20 130,25"
        stroke={color}
        strokeWidth="5"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M45,80 C70,60 110,55 148,62"
        stroke={color}
        strokeWidth="4"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M55,110 C80,95 115,92 150,100"
        stroke={color}
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  );
}
