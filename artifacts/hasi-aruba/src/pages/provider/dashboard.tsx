import React, { useState, useEffect } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { InstallBanner } from '@/components/install-banner';
import { useGetProviderDashboardOverview, useGetMyProviderProfile } from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { AGREEMENT_TEXT, AGREEMENT_VERSION } from '@/lib/agreement';
import {
  Mail,
  TrendingUp,
  Briefcase,
  CheckCircle2,
  Star,
  DollarSign,
  Calendar,
  Inbox,
  ChevronRight,
  AlertCircle,
  Clock,
  User,
} from 'lucide-react';

// ─── Agreement gate modal ─────────────────────────────────────────────────────
// Renders as a fixed overlay; cannot be dismissed — provider must accept before proceeding.

function AgreementModal({
  onAccept,
  lang,
  token,
}: {
  onAccept: () => void;
  lang: 'en' | 'es';
  token: string | null;
}) {
  const [accepting, setAccepting] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const handleAccept = async () => {
    if (!agreed) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const response = await fetch('/api/provider/accept-agreement', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ language: lang }),
      });
      if (response.ok) {
        onAccept();
      } else {
        setAcceptError(lang === 'es'
          ? 'No se pudo registrar la aceptación. Inténtalo de nuevo.'
          : 'Could not record your acceptance. Please try again.');
      }
    } catch {
      setAcceptError(lang === 'es'
        ? 'Error de red. Comprueba tu conexión e inténtalo de nuevo.'
        : 'Network error. Check your connection and try again.');
    } finally {
      setAccepting(false);
    }
  };

  const billingPoints = lang === 'es'
    ? [
        { icon: '💰', label: 'Tarifa de plataforma', value: '10% sobre la mano de obra de cada trabajo completado' },
        { icon: '📅', label: 'Fecha de facturación', value: 'El día 27 de cada mes se emite el estado de cuenta' },
        { icon: '🏦', label: 'Método de pago', value: 'Transferencia bancaria dentro del plazo indicado' },
      ]
    : [
        { icon: '💰', label: 'Platform fee', value: '10% on the labour portion of each completed job' },
        { icon: '📅', label: 'Billing date', value: 'Statement issued on the 27th of each calendar month' },
        { icon: '🏦', label: 'Payment method', value: 'Bank transfer within the period stated on the invoice' },
      ];

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-6 border-b border-border shrink-0">
          <h2 className="font-display text-xl font-bold mb-1">
            {lang === 'es' ? 'Acuerdo de Proveedor Actualizado' : 'Updated Provider Agreement'}
          </h2>
          <p className="text-sm text-muted-foreground">
            {lang === 'es'
              ? 'Hemos actualizado los términos para incluir información clara sobre tarifas y facturación. Debes aceptar antes de continuar.'
              : 'We\'ve updated our terms to include clear fee and billing information. You must accept before continuing.'}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Fee summary banner */}
          <div className="p-5 shrink-0">
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
              <p className="text-xs font-semibold text-amber-800 uppercase tracking-wide mb-3">
                {lang === 'es' ? '📋 Resumen de tarifas y facturación' : '📋 Fee & Billing Summary'}
              </p>
              <div className="space-y-3">
                {billingPoints.map(point => (
                  <div key={point.label} className="flex items-start gap-3">
                    <span className="text-base leading-none mt-0.5 shrink-0">{point.icon}</span>
                    <div>
                      <p className="text-xs font-semibold text-amber-900">{point.label}</p>
                      <p className="text-xs text-amber-800 leading-relaxed">{point.value}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Full agreement text */}
          <div className="px-5 pb-5">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              {lang === 'es' ? 'Acuerdo completo' : 'Full agreement'}
            </p>
            <div className="border rounded-lg bg-muted/30 p-4 max-h-44 overflow-y-auto">
              <pre className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed font-sans">
                {AGREEMENT_TEXT[lang]}
              </pre>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-border shrink-0 space-y-4">
          <label className="flex items-start gap-3 cursor-pointer group rounded-lg p-3 hover:bg-muted/40 transition-colors border border-transparent hover:border-border/60">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0 h-4 w-4 rounded border border-input accent-primary"
              checked={agreed}
              onChange={e => setAgreed(e.target.checked)}
            />
            <span className="text-sm leading-relaxed font-medium">
              {lang === 'es'
                ? `He leído, entiendo y acepto el Acuerdo de Proveedor de Hasi Aruba (v${AGREEMENT_VERSION}), incluyendo las tarifas y condiciones de facturación.`
                : `I have read, understand, and accept the Hasi Aruba Provider Agreement (v${AGREEMENT_VERSION}), including the fee and billing terms.`}
            </span>
          </label>
          {acceptError && (
            <p className="text-xs text-destructive">{acceptError}</p>
          )}
          <Button
            onClick={handleAccept}
            disabled={!agreed || accepting}
            className="w-full h-11 text-sm font-semibold"
          >
            {accepting
              ? (lang === 'es' ? 'Aceptando...' : 'Accepting...')
              : (lang === 'es' ? 'Acepto y continúo' : 'I Agree & Continue')}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Skeleton helpers ─────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <Card className="animate-pulse">
      <CardContent className="p-5">
        <div className="h-3 bg-muted rounded w-1/2 mb-3" />
        <div className="h-7 bg-muted rounded w-3/4" />
      </CardContent>
    </Card>
  );
}

// ─── Stat card ────────────────────────────────────────────────────────────────

function StatCard({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: string | number;
  icon: React.ElementType;
  accent?: string;
}) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between mb-3">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${accent ?? 'bg-muted'}`}>
            <Icon className="h-4 w-4" />
          </div>
        </div>
        <div className="font-display text-2xl font-bold">{value}</div>
      </CardContent>
    </Card>
  );
}

// ─── Profile completion ────────────────────────────────────────────────────────

function ProfileCompletionBar({ profile }: { profile: { displayName?: string; bio?: string | null; whatsapp?: string | null; logoUrl?: string | null } }) {
  const { t } = useI18n();
  const checks = [
    !!profile.displayName,
    !!profile.bio,
    !!profile.whatsapp,
    !!profile.logoUrl,
  ];
  const completed = checks.filter(Boolean).length;
  const pct = Math.round((completed / checks.length) * 100);

  if (pct === 100) return null;

  return (
    <Card className="border-secondary/20 bg-[#EAF9F7]">
      <CardContent className="p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg bg-secondary/20 flex items-center justify-center">
              <User className="h-3.5 w-3.5 text-secondary" />
            </div>
            <p className="text-sm font-semibold text-secondary">{t('dashboard.profileCompletion')}</p>
          </div>
          <span className="text-sm font-bold text-secondary">{pct}%</span>
        </div>
        <div className="h-2 rounded-full bg-secondary/20 overflow-hidden mb-3">
          <div
            className="h-full rounded-full bg-secondary transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-xs text-muted-foreground mb-3">{t('dashboard.profileCompletionHint')}</p>
        <Link href="/provider/profile">
          <Button size="sm" variant="outline" className="border-secondary/30 text-secondary hover:bg-secondary/10 h-8 text-xs">
            {t('dashboard.completeProfile')} <ChevronRight className="h-3 w-3 ml-1" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}

// ─── Important Actions ────────────────────────────────────────────────────────

function ImportantActions({ newInvites }: { newInvites: number }) {
  const { t } = useI18n();
  if (newInvites === 0) return null;

  return (
    <Card className="border-secondary/30 bg-[#EAF9F7]">
      <CardContent className="p-5">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-xl bg-secondary/20 flex items-center justify-center shrink-0 mt-0.5">
            <AlertCircle className="h-4.5 w-4.5 text-secondary" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-sm text-secondary mb-0.5">{t('dashboard.importantActions')}</p>
            <p className="text-sm text-muted-foreground">
              {newInvites === 1
                ? t('dashboard.pendingInvite')
                : t('dashboard.pendingInvites').replace('{count}', String(newInvites))}
            </p>
          </div>
          <Link href="/provider/invites">
            <Button size="sm" className="bg-secondary hover:bg-secondary/90 text-white shrink-0 h-8 text-xs gap-1">
              {t('dashboard.viewInvites')} <ChevronRight className="h-3 w-3" />
            </Button>
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderDashboardPage() {
  const { data: overview, isLoading } = useGetProviderDashboardOverview();
  const { data: profile, isLoading: profileLoading } = useGetMyProviderProfile();
  const { t, lang } = useI18n();
  const { token } = useAuth();
  const [agreementStatus, setAgreementStatus] = useState<{ accepted: boolean; needsUpdate: boolean } | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch('/api/provider/me/agreement-status', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => r.json())
      .then((data: { accepted: boolean; needsUpdate: boolean }) => setAgreementStatus(data))
      .catch(() => setAgreementStatus({ accepted: true, needsUpdate: false })); // fail-open: don't block on network error
  }, [token]);

  const providerName = profile?.displayName ?? '';

  const stats = overview
    ? [
        {
          label: t('dashboard.stat.newInvites'),
          value: overview.newInvites,
          icon: Inbox,
          accent: 'bg-secondary/15 text-secondary',
        },
        {
          label: t('dashboard.stat.requestsReceived'),
          value: overview.requestsReceived,
          icon: Mail,
          accent: 'bg-primary/10 text-primary',
        },
        {
          label: t('dashboard.stat.responseRate'),
          value: `${overview.responseRate.toFixed(0)}%`,
          icon: TrendingUp,
          accent: 'bg-primary/10 text-primary',
        },
        {
          label: t('dashboard.stat.jobsSelected'),
          value: overview.jobsSelected,
          icon: Briefcase,
          accent: 'bg-amber-100 text-amber-700',
        },
        {
          label: t('dashboard.stat.completedJobs'),
          value: overview.completedJobs,
          icon: CheckCircle2,
          accent: 'bg-green-100 text-green-700',
        },
        {
          label: t('dashboard.stat.averageRating'),
          value: overview.averageRating?.toFixed(1) ?? '—',
          icon: Star,
          accent: 'bg-amber-100 text-amber-700',
        },
        {
          label: t('dashboard.stat.pendingBalance'),
          value: `AWG ${overview.pendingBalanceAwg.toFixed(2)}`,
          icon: DollarSign,
          accent: 'bg-red-50 text-red-600',
        },
        {
          label: t('dashboard.stat.nextStatement'),
          value: overview.nextStatementDate ?? '—',
          icon: Calendar,
          accent: 'bg-muted text-muted-foreground',
        },
      ]
    : [];

  return (
    <ProviderLayout>
      <>
        {/* Agreement gate — blocks access until provider accepts the current version */}
        {agreementStatus?.needsUpdate && (
          <AgreementModal
            onAccept={() => setAgreementStatus({ accepted: true, needsUpdate: false })}
            lang={lang as 'en' | 'es'}
            token={token}
          />
        )}
        <div className="space-y-6">
        {/* PWA install prompt */}
        <InstallBanner variant="provider" />
        {/* Welcome banner */}
        <div>
          {(isLoading || profileLoading) ? (
            <div className="animate-pulse">
              <div className="h-8 bg-muted rounded w-64 mb-2" />
              <div className="h-4 bg-muted rounded w-48" />
            </div>
          ) : (
            <>
              <h1 className="font-display text-2xl sm:text-3xl font-bold mb-1">
                {providerName
                  ? t('dashboard.welcomeName').replace('{name}', providerName)
                  : t('dashboard.welcome')}
              </h1>
              <p className="text-muted-foreground text-sm">{t('dashboard.subtitle')}</p>
            </>
          )}
        </div>

        {/* Important actions */}
        {!isLoading && overview && overview.newInvites > 0 && (
          <ImportantActions newInvites={overview.newInvites} />
        )}

        {/* Profile completion */}
        {!profileLoading && profile && (
          <ProfileCompletionBar profile={profile} />
        )}

        {/* Quick stats */}
        <div>
          <h2 className="text-sm font-semibold text-muted-foreground mb-3 uppercase tracking-wide">{t('dashboard.quickStats')}</h2>
          {isLoading ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, i) => <SkeletonCard key={i} />)}
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {stats.map((stat) => (
                <StatCard
                  key={stat.label}
                  label={stat.label}
                  value={stat.value}
                  icon={stat.icon}
                  accent={stat.accent}
                />
              ))}
            </div>
          )}
        </div>

        {/* Quick links */}
        {!isLoading && (
          <div className="grid sm:grid-cols-3 gap-3">
            <Link href="/provider/invites">
              <Card className="cursor-pointer hover:border-secondary/40 hover:shadow-sm transition-all group">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-secondary/10 flex items-center justify-center shrink-0 group-hover:bg-secondary/20 transition-colors">
                    <Mail className="h-4 w-4 text-secondary" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{t('provider.invites')}</p>
                    <p className="text-xs text-muted-foreground">{t('dashboard.link.invites')}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                </CardContent>
              </Card>
            </Link>
            <Link href="/provider/jobs">
              <Card className="cursor-pointer hover:border-secondary/40 hover:shadow-sm transition-all group">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-primary/10 flex items-center justify-center shrink-0 group-hover:bg-primary/15 transition-colors">
                    <Briefcase className="h-4 w-4 text-primary" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{t('provider.jobs')}</p>
                    <p className="text-xs text-muted-foreground">{t('dashboard.link.jobs')}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                </CardContent>
              </Card>
            </Link>
            <Link href="/provider/balance">
              <Card className="cursor-pointer hover:border-secondary/40 hover:shadow-sm transition-all group">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-green-50 flex items-center justify-center shrink-0 group-hover:bg-green-100 transition-colors">
                    <DollarSign className="h-4 w-4 text-green-600" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{t('provider.balance')}</p>
                    <p className="text-xs text-muted-foreground">{t('dashboard.link.balance')}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                </CardContent>
              </Card>
            </Link>
          </div>
        )}
        </div>
      </>
    </ProviderLayout>
  );
}
