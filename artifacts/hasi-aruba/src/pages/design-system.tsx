/**
 * /design-system — Private living style guide.
 * Not linked in any nav. Access directly at /design-system.
 */
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

import { StatusBadge } from '@/components/hasi/StatusBadge';
import { PageHeader } from '@/components/hasi/PageHeader';
import { HasiCard, HasiCardContent, HasiCardFooter, HasiCardHeader, HasiCardTitle } from '@/components/hasi/HasiCard';
import { EmptyStateHasi } from '@/components/hasi/EmptyStateHasi';
import { StepConnector, type Step } from '@/components/hasi/StepConnector';
import { SkeletonCard, SkeletonText } from '@/components/hasi/SkeletonCard';
import { SectionDivider } from '@/components/hasi/SectionDivider';
import { LoadingSpinner } from '@/components/hasi/LoadingSpinner';
import { WaveDivider } from '@/components/hasi/decorative/WaveDivider';
import { WindLines } from '@/components/hasi/decorative/WindLines';
import { DiviDivi } from '@/components/hasi/decorative/DiviDivi';

import {
  Inbox, Star, AlertCircle, CheckCircle2, Info, Wrench, MapPin,
  FileText, Clock, Zap,
} from 'lucide-react';

/* ─── helpers ──────────────────────────────────────────────────────────── */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-16">
      <h2 className="font-display text-xl font-bold text-foreground mb-6 pb-2 border-b border-border">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <p className="text-xs font-mono text-muted-foreground mb-2">{label}</p>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

/* ─── palette swatch ───────────────────────────────────────────────────── */
const palette = [
  { name: 'Navy',        hex: '#062B4F', var: '--hasi-navy',        light: true  },
  { name: 'Deep Blue',   hex: '#084C74', var: '--hasi-deep-blue',    light: true  },
  { name: 'Turquoise',   hex: '#10A6A6', var: '--hasi-turquoise',    light: true  },
  { name: 'Light Aqua',  hex: '#EAF9F7', var: '--hasi-light-aqua',   light: false },
  { name: 'Warm Yellow', hex: '#FFB51B', var: '--hasi-warm-yellow',  light: false },
  { name: 'Sand',        hex: '#F6F1E8', var: '--hasi-sand',         light: false },
  { name: 'Off-white',   hex: '#FCFBF8', var: '--hasi-off-white',    light: false },
  { name: 'Main Text',   hex: '#102A43', var: '--hasi-main-text',    light: true  },
  { name: 'Muted Text',  hex: '#60758A', var: '--hasi-muted-text',   light: true  },
];

/* ─── demo steps ───────────────────────────────────────────────────────── */
const demoSteps: Step[] = [
  { label: 'Describe Need',     status: 'complete', description: 'What & where' },
  { label: 'Receive Quotes',    status: 'active',   description: 'Providers respond' },
  { label: 'Choose & Schedule', status: 'upcoming', description: 'You decide' },
];

/* ═══════════════════════════════════════════════════════════════════════ */

export default function DesignSystemPage() {
  const { t } = useI18n();

  return (
    <div className="min-h-screen bg-background">
      <PageHead noIndex title="Design System | Hasi Aruba" />
      {/* Hero */}
      <PageHeader
        hero
        title="Hasi Aruba — Design System"
        subtitle="Tokens, typography, components, and patterns. Not linked in public nav."
      />

      <div className="max-w-5xl mx-auto px-6 py-12 space-y-0">

        {/* ── Color Palette ───────────────────────────────────────────── */}
        <Section title="Color Palette">
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-4">
            {palette.map(({ name, hex, var: cssVar, light }) => (
              <div key={hex} className="flex flex-col gap-2">
                <div
                  className="h-16 w-full rounded-xl border border-border shadow-sm"
                  style={{ backgroundColor: hex }}
                />
                <div>
                  <p className="text-xs font-semibold text-foreground">{name}</p>
                  <p className="text-[10px] font-mono text-muted-foreground">{hex}</p>
                  <p className="text-[10px] font-mono text-muted-foreground">{cssVar}</p>
                </div>
              </div>
            ))}
          </div>
        </Section>

        {/* ── Semantic tokens ─────────────────────────────────────────── */}
        <Section title="Semantic Tokens (CSS variables)">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs font-mono">
            {[
              ['--background',      'hsl(var(--background))'],
              ['--foreground',      'hsl(var(--foreground))'],
              ['--primary',         'hsl(var(--primary)) — navy'],
              ['--secondary',       'hsl(var(--secondary)) — turquoise'],
              ['--accent',          'hsl(var(--accent)) — warm yellow'],
              ['--muted',           'hsl(var(--muted))'],
              ['--card',            'hsl(var(--card))'],
              ['--border',          'hsl(var(--border))'],
              ['--ring',            'hsl(var(--ring)) — turquoise'],
              ['--destructive',     'hsl(var(--destructive))'],
            ].map(([tok, desc]) => (
              <div key={tok} className="p-3 rounded-lg bg-muted">
                <p className="text-[var(--hasi-turquoise)] font-bold">{tok}</p>
                <p className="text-muted-foreground mt-0.5">{desc}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* ── Typography ──────────────────────────────────────────────── */}
        <Section title="Typography">
          <div className="space-y-4">
            <div className="font-display text-5xl font-extrabold text-foreground">Display / Outfit 800</div>
            <div className="font-display text-4xl font-bold text-foreground">Heading 1 / Outfit 700</div>
            <div className="font-display text-3xl font-bold text-foreground">Heading 2 / Outfit 700</div>
            <div className="font-display text-2xl font-semibold text-foreground">Heading 3 / Outfit 600</div>
            <div className="font-display text-xl font-semibold text-foreground">Heading 4 / Outfit 600</div>
            <div className="text-base text-foreground">Body text — DM Sans 400. Comfortable reading weight for long-form content and UI copy.</div>
            <div className="text-sm text-muted-foreground">Small / muted body text — used for descriptions and helper text.</div>
            <div className="text-xs font-mono text-muted-foreground">Mono — ui-monospace — code, tokens, labels</div>
          </div>
        </Section>

        {/* ── Buttons ─────────────────────────────────────────────────── */}
        <Section title="Buttons">
          <Row label="variant=default (navy)">
            <Button>Get a Quote</Button>
            <Button disabled>Disabled</Button>
          </Row>
          <Row label="variant=secondary (turquoise)">
            <Button variant="secondary">View Profile</Button>
          </Row>
          <Row label="variant=accent (warm yellow)">
            <Button variant="accent">Request Service</Button>
          </Row>
          <Row label="variant=outline">
            <Button variant="outline">Cancel</Button>
          </Row>
          <Row label="variant=ghost">
            <Button variant="ghost">Ghost</Button>
          </Row>
          <Row label="variant=destructive">
            <Button variant="destructive">Delete</Button>
          </Row>
          <Row label="sizes">
            <Button size="sm">Small</Button>
            <Button size="default">Default</Button>
            <Button size="lg">Large</Button>
          </Row>
        </Section>

        {/* ── Badges ──────────────────────────────────────────────────── */}
        <Section title="Badges — shadcn/ui">
          <Row label="variants">
            <Badge variant="default">Primary</Badge>
            <Badge variant="secondary">Secondary</Badge>
            <Badge variant="destructive">Destructive</Badge>
            <Badge variant="outline">Outline</Badge>
          </Row>
        </Section>

        {/* ── StatusBadge ─────────────────────────────────────────────── */}
        <Section title="StatusBadge — Hasi component">
          <Row label="variants">
            <StatusBadge label={t('ds.badge.turquoise')} variant="turquoise" dot />
            <StatusBadge label={t('ds.badge.yellow')} variant="yellow" dot />
            <StatusBadge label={t('ds.badge.green')} variant="green" dot />
            <StatusBadge label={t('ds.badge.red')} variant="red" dot />
            <StatusBadge label={t('ds.badge.muted')} variant="muted" dot />
            <StatusBadge label={t('ds.badge.navy')} variant="navy" dot />
            <StatusBadge label={t('ds.badge.orange')} variant="orange" dot />
          </Row>
          <Row label="without dot">
            <StatusBadge label="Completed" variant="green" />
            <StatusBadge label="In Progress" variant="turquoise" />
            <StatusBadge label="Cancelled" variant="red" />
          </Row>
        </Section>

        {/* ── Form fields ─────────────────────────────────────────────── */}
        <Section title="Form Fields">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 max-w-2xl">
            <div className="space-y-2">
              <Label htmlFor="demo-input">Text Input</Label>
              <Input id="demo-input" placeholder="e.g. Plumbing repair" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="demo-input-2">With value</Label>
              <Input id="demo-input-2" defaultValue="Noord, Aruba" />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="demo-textarea">Textarea</Label>
              <Textarea id="demo-textarea" placeholder="Describe the work needed…" rows={3} />
            </div>
          </div>
        </Section>

        {/* ── Alerts ──────────────────────────────────────────────────── */}
        <Section title="Alerts">
          <div className="space-y-4 max-w-2xl">
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>Information</AlertTitle>
              <AlertDescription>Your request is being reviewed by our team.</AlertDescription>
            </Alert>
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>Something went wrong. Please try again.</AlertDescription>
            </Alert>
          </div>
        </Section>

        {/* ── HasiCard ────────────────────────────────────────────────── */}
        <Section title="HasiCard — Hasi component">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <HasiCard>
              <HasiCardHeader>
                <HasiCardTitle>Standard Card</HasiCardTitle>
                <p className="text-xs text-muted-foreground">Default variant</p>
              </HasiCardHeader>
              <HasiCardContent>
                <p className="text-sm text-muted-foreground">Island-styled card with rounded corners and navy shadow.</p>
              </HasiCardContent>
              <HasiCardFooter>
                <Button size="sm">Action</Button>
              </HasiCardFooter>
            </HasiCard>

            <HasiCard accent>
              <HasiCardHeader>
                <HasiCardTitle>Accent Card</HasiCardTitle>
                <p className="text-xs text-muted-foreground">accent=true — turquoise left border</p>
              </HasiCardHeader>
              <HasiCardContent>
                <p className="text-sm text-muted-foreground">Used for highlighted or featured content.</p>
              </HasiCardContent>
            </HasiCard>

            <HasiCard sand>
              <HasiCardHeader>
                <HasiCardTitle>Sand Card</HasiCardTitle>
                <p className="text-xs text-muted-foreground">sand=true — warm tint</p>
              </HasiCardHeader>
              <HasiCardContent>
                <p className="text-sm text-muted-foreground">Used for quotes, callouts, or soft-background sections.</p>
              </HasiCardContent>
            </HasiCard>
          </div>
        </Section>

        {/* ── EmptyStateHasi ──────────────────────────────────────────── */}
        <Section title="EmptyStateHasi — Hasi component">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <HasiCard>
              <EmptyStateHasi
                icon={Inbox}
                title={t('ds.empty.noInvites')}
                description={t('ds.empty.noInvitesDesc')}
                action={{ label: t('ds.empty.action'), onClick: () => {} }}
              />
            </HasiCard>
            <HasiCard>
              <EmptyStateHasi
                icon={Star}
                title={t('ds.empty.noReviews')}
                description={t('ds.empty.noReviewsDesc')}
                compact
              />
            </HasiCard>
          </div>
        </Section>

        {/* ── StepConnector ───────────────────────────────────────────── */}
        <Section title="StepConnector — Hasi component">
          <div className="space-y-8">
            <div>
              <p className="text-xs font-mono text-muted-foreground mb-4">orientation=horizontal</p>
              <StepConnector steps={demoSteps} />
            </div>
            <div>
              <p className="text-xs font-mono text-muted-foreground mb-4">orientation=vertical</p>
              <StepConnector steps={demoSteps} orientation="vertical" className="max-w-xs" />
            </div>
          </div>
        </Section>

        {/* ── SkeletonCard ─────────────────────────────────────────────── */}
        <Section title="SkeletonCard — Hasi component">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <SkeletonCard />
            <SkeletonCard avatar lines={2} footer />
            <SkeletonCard lines={4} />
          </div>
          <div className="mt-4 flex items-center gap-3">
            <SkeletonText className="w-32" />
            <SkeletonText className="w-20" />
            <SkeletonText className="w-40" />
          </div>
        </Section>

        {/* ── LoadingSpinner ───────────────────────────────────────────── */}
        <Section title="LoadingSpinner — Hasi component">
          <Row label="sizes">
            <LoadingSpinner size="sm" />
            <LoadingSpinner size="md" />
            <LoadingSpinner size="lg" />
          </Row>
          <Row label="with label">
            <LoadingSpinner size="md" label={t('common.loading')} />
          </Row>
        </Section>

        {/* ── SectionDivider ───────────────────────────────────────────── */}
        <Section title="SectionDivider — Hasi component">
          <div className="space-y-2">
            <p className="text-xs font-mono text-muted-foreground">variant=wave</p>
            <div className="bg-muted rounded-xl overflow-hidden">
              <SectionDivider variant="wave" fill="var(--hasi-off-white)" />
            </div>
            <p className="text-xs font-mono text-muted-foreground mt-4">variant=line</p>
            <SectionDivider variant="line" />
            <p className="text-xs font-mono text-muted-foreground">variant=dots</p>
            <SectionDivider variant="dots" />
          </div>
        </Section>

        {/* ── Decorative SVGs ───────────────────────────────────────────── */}
        <Section title="Decorative SVG assets">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <HasiCard className="relative overflow-hidden min-h-[180px]">
              <div className="absolute inset-0 flex items-center justify-center">
                <WindLines className="w-full h-full absolute inset-0" opacity={0.2} />
              </div>
              <HasiCardHeader>
                <HasiCardTitle>WindLines</HasiCardTitle>
                <p className="text-xs text-muted-foreground">Abstract trade-wind pattern</p>
              </HasiCardHeader>
            </HasiCard>

            <HasiCard className="relative overflow-hidden min-h-[180px]">
              <HasiCardHeader>
                <HasiCardTitle>DiviDivi</HasiCardTitle>
                <p className="text-xs text-muted-foreground">Wind-swept silhouette</p>
              </HasiCardHeader>
              <div className="absolute bottom-0 right-4">
                <DiviDivi className="h-32 w-20" opacity={0.35} />
              </div>
            </HasiCard>

            <HasiCard className="overflow-hidden min-h-[180px] p-0 flex flex-col">
              <div className="flex-1 bg-primary/10 flex items-center justify-center p-6">
                <p className="text-xs font-mono text-muted-foreground">WaveDivider</p>
              </div>
              <WaveDivider fill="white" className="mt-auto" />
            </HasiCard>
          </div>
        </Section>

        {/* ── PageHeader ──────────────────────────────────────────────── */}
        <Section title="PageHeader — Hasi component">
          <div className="space-y-6 max-w-3xl">
            <div className="border border-border rounded-xl overflow-hidden">
              <PageHeader
                title="My Invites"
                subtitle="Service requests you've been invited to quote on."
                actions={<Button size="sm">{t('ds.action.new')}</Button>}
              />
            </div>
            <div className="rounded-xl overflow-hidden">
              <PageHeader
                hero
                title="Find a Service"
                subtitle="Tell us what you need and receive competitive quotes from verified Aruba professionals."
                actions={<Button variant="accent" size="lg">{t('cta.requestService')}</Button>}
              />
            </div>
          </div>
        </Section>

        {/* ── Example cards ─────────────────────────────────────────── */}
        <Section title="Example — Provider quote card">
          <HasiCard className="max-w-md">
            <HasiCardHeader>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <HasiCardTitle>Carlos Plumbing Solutions</HasiCardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">★ 4.9 · 38 jobs</p>
                </div>
                <StatusBadge label="Selected" variant="turquoise" dot />
              </div>
            </HasiCardHeader>
            <HasiCardContent>
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm text-muted-foreground">Total Quote</span>
                <span className="font-display text-2xl font-bold text-foreground">AWG 850</span>
              </div>
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> 2–3 hours</span>
                <span className="flex items-center gap-1"><MapPin className="h-3 w-3" /> Noord</span>
                <span className="flex items-center gap-1"><Zap className="h-3 w-3" /> Within 2 days</span>
              </div>
            </HasiCardContent>
            <HasiCardFooter>
              <Button className="flex-1">Choose this Provider</Button>
              <Button variant="outline" size="icon"><FileText className="h-4 w-4" /></Button>
            </HasiCardFooter>
          </HasiCard>
        </Section>

        {/* ── Example — Request card ─────────────────────────────────── */}
        <Section title="Example — Request summary card">
          <HasiCard accent className="max-w-md">
            <HasiCardHeader>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-muted-foreground font-mono">HA-1042</p>
                  <HasiCardTitle>Kitchen Plumbing Repair</HasiCardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">Submitted Jul 28, 2026</p>
                </div>
                <StatusBadge label="Options Available" variant="yellow" dot />
              </div>
            </HasiCardHeader>
            <HasiCardContent>
              <p className="text-sm text-muted-foreground line-clamp-2">
                The kitchen sink tap is leaking constantly and water pressure has dropped on the cold side…
              </p>
            </HasiCardContent>
            <HasiCardFooter>
              <Button variant="secondary" size="sm">View Quotes</Button>
              <Button variant="ghost" size="sm">Track Status</Button>
            </HasiCardFooter>
          </HasiCard>
        </Section>

      </div>
    </div>
  );
}
