import { Link } from 'wouter';

interface LogoProps {
  variant?: 'full' | 'icon' | 'white';
  size?: 'sm' | 'md' | 'lg';
  href?: string;
}

export function Logo({ variant = 'full', size = 'md', href = '/' }: LogoProps) {
  const iconSizes = { sm: 'h-7 w-7', md: 'h-9 w-9', lg: 'h-12 w-12' };
  const textSizes = { sm: 'text-lg', md: 'text-xl', lg: 'text-2xl' };
  const isWhite = variant === 'white';

  const icon = (
    <div
      className={`flex-shrink-0 ${iconSizes[size]} flex items-center justify-center rounded-xl`}
      style={{ background: isWhite ? 'rgba(255,255,255,0.2)' : undefined, backgroundColor: isWhite ? undefined : '#10A6A6' }}
    >
      {/* House + service icon */}
      <svg
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-[60%] h-[60%]"
      >
        {/* Roof */}
        <path d="M4 15L16 4L28 15" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {/* House body */}
        <path d="M7 14V26H25V14" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {/* Door */}
        <rect x="12" y="19" width="8" height="7" rx="1" stroke="white" strokeWidth="2" />
        {/* Checkmark accent */}
        <path d="M13 23l2 2 4-4" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );

  if (variant === 'icon') {
    return (
      <Link href={href} className="inline-flex">
        {icon}
      </Link>
    );
  }

  const textColor = isWhite ? 'text-white' : 'text-[#062B4F]';
  const accentColor = isWhite ? 'text-[#10A6A6]' : 'text-[#10A6A6]';

  return (
    <Link href={href} className="inline-flex items-center gap-2.5">
      {icon}
      <span className={`font-display font-bold tracking-tight ${textSizes[size]}`}>
        <span className={textColor}>Hasi</span>
        <span className={accentColor}> Aruba</span>
      </span>
    </Link>
  );
}
