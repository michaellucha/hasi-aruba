import { CheckCircle2, Shield, Award, FileCheck, Phone, Mail } from 'lucide-react';
import { VerificationBadges as BadgesType } from '@workspace/api-client-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface VerificationBadgesProps {
  badges?: BadgesType;
  size?: 'sm' | 'md';
}

export function VerificationBadges({ badges, size = 'md' }: VerificationBadgesProps) {
  if (!badges) return null;

  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const badgeClass = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm';

  const items = [
    {
      key: 'hasiPreferred',
      show: badges.hasiPreferred,
      icon: Award,
      label: 'Hasi Preferred',
      tooltip: 'Top-rated provider with excellent track record',
      className: 'bg-accent/10 text-accent-foreground border-accent/20',
    },
    {
      key: 'identityVerified',
      show: badges.identityVerified,
      icon: Shield,
      label: 'ID Verified',
      tooltip: 'Identity verified',
      className: 'bg-secondary/10 text-secondary-foreground border-secondary/20',
    },
    {
      key: 'businessRegVerified',
      show: badges.businessRegVerified,
      icon: FileCheck,
      label: 'Registered',
      tooltip: 'Business registration verified',
      className: 'bg-primary/10 text-primary-foreground border-primary/20',
    },
    {
      key: 'certificationVerified',
      show: badges.certificationVerified,
      icon: CheckCircle2,
      label: 'Certified',
      tooltip: 'Professional certification verified',
      className: 'bg-chart-5/10 text-foreground border-chart-5/20',
    },
    {
      key: 'phoneVerified',
      show: badges.phoneVerified,
      icon: Phone,
      label: 'Phone',
      tooltip: 'Phone number verified',
      className: 'bg-muted text-muted-foreground border-border',
    },
    {
      key: 'emailVerified',
      show: badges.emailVerified,
      icon: Mail,
      label: 'Email',
      tooltip: 'Email address verified',
      className: 'bg-muted text-muted-foreground border-border',
    },
  ];

  const visibleBadges = items.filter((item) => item.show);

  if (visibleBadges.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {visibleBadges.map((item) => {
        const Icon = item.icon;
        return (
          <Tooltip key={item.key}>
            <TooltipTrigger asChild>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border font-medium ${badgeClass} ${item.className}`}
              >
                <Icon className={iconSize} />
                <span>{item.label}</span>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              <p>{item.tooltip}</p>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
