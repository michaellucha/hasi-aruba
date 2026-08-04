import { useState, useEffect } from 'react';
import { useParams } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { CheckCircle, XCircle, AlertTriangle } from 'lucide-react';

type Lang = 'en' | 'es';

const T: Record<Lang, {
  loading: string;
  notFound: string; notFoundHint: string;
  alreadyConfirmed: string;
  alreadyConfirmedHint: (num: string) => string;
  request: string;
  step1Title: string;
  step1Hint: (name: string) => string;
  yes: string; notYet: string; reportIssue: string;
  step2Title: string; step2Hint: string;
  amountLabel: string; amountPlaceholder: string;
  statedPrice: (price: string) => string;
  issueLabel: string; issuePlaceholder: string;
  submitIssue: string; submitConfirm: string;
  confirmedTitle: string;
  confirmedHint: (name: string) => string;
  reviewPrompt: string; reviewBtn: string;
  notCompletedTitle: string; notCompletedHint: string;
  issueTitle: string; issueHint: string;
  submitError: string; back: string;
}> = {
  en: {
    loading: 'Loading…',
    notFound: 'This link is invalid or has expired.',
    notFoundHint: 'Please check your email for the correct link.',
    alreadyConfirmed: 'Already confirmed',
    alreadyConfirmedHint: (num) => `Request ${num} has already been confirmed. Thank you!`,
    request: 'Request',
    step1Title: 'Was the work completed?',
    step1Hint: (name) => `${name} has marked your job as completed. Please let us know how it went.`,
    yes: 'Yes, the work was completed',
    notYet: 'Not yet',
    reportIssue: 'Report an issue',
    step2Title: 'Final amount paid',
    step2Hint: 'How much did you pay in total? (AWG)',
    amountLabel: 'Amount paid (AWG)',
    amountPlaceholder: 'e.g. 250.00',
    statedPrice: (p) => `The provider stated AWG ${p} as the price.`,
    issueLabel: 'Describe the issue',
    issuePlaceholder: 'Please describe what happened…',
    submitIssue: 'Submit issue report',
    submitConfirm: 'Submit',
    confirmedTitle: 'Thank you for confirming!',
    confirmedHint: (name) => `Your job with ${name} has been marked complete.`,
    reviewPrompt: 'Share your experience:',
    reviewBtn: 'Leave a Review',
    notCompletedTitle: 'Thank you for letting us know.',
    notCompletedHint: 'Our team has been notified. We\'ll follow up if needed.',
    issueTitle: 'Issue reported',
    issueHint: 'Our team has been notified and will follow up with you shortly.',
    submitError: 'Something went wrong. Please try again.',
    back: 'Back',
  },
  es: {
    loading: 'Cargando…',
    notFound: 'Este enlace no es válido o ha expirado.',
    notFoundHint: 'Por favor revisa tu correo para encontrar el enlace correcto.',
    alreadyConfirmed: 'Ya confirmado',
    alreadyConfirmedHint: (num) => `La solicitud ${num} ya ha sido confirmada. ¡Gracias!`,
    request: 'Solicitud',
    step1Title: '¿Se completó el trabajo?',
    step1Hint: (name) => `${name} ha marcado tu trabajo como completado. Por favor indícanos cómo resultó.`,
    yes: 'Sí, el trabajo fue completado',
    notYet: 'Todavía no',
    reportIssue: 'Reportar un problema',
    step2Title: 'Monto final pagado',
    step2Hint: '¿Cuánto pagaste en total? (AWG)',
    amountLabel: 'Monto pagado (AWG)',
    amountPlaceholder: 'ej. 250.00',
    statedPrice: (p) => `El proveedor indicó AWG ${p} como el precio.`,
    issueLabel: 'Describe el problema',
    issuePlaceholder: 'Por favor describe lo que ocurrió…',
    submitIssue: 'Enviar reporte',
    submitConfirm: 'Enviar',
    confirmedTitle: '¡Gracias por confirmar!',
    confirmedHint: (name) => `Tu trabajo con ${name} ha sido marcado como completado.`,
    reviewPrompt: 'Comparte tu experiencia:',
    reviewBtn: 'Dejar una Reseña',
    notCompletedTitle: 'Gracias por avisarnos.',
    notCompletedHint: 'Nuestro equipo ha sido notificado. Daremos seguimiento si es necesario.',
    issueTitle: 'Problema reportado',
    issueHint: 'Nuestro equipo ha sido notificado y se comunicará contigo pronto.',
    submitError: 'Algo salió mal. Por favor intenta de nuevo.',
    back: 'Volver',
  },
};

interface ConfirmInfo {
  requestNumber: string;
  providerName: string;
  finalPrice: number | null;
  jobStatus: string;
  lang: Lang;
}

type Step = 'question' | 'issue' | 'amount';
type DoneOutcome = 'confirmed' | 'not_completed' | 'issue';

export default function ConfirmPage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<ConfirmInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [step, setStep] = useState<Step>('question');
  const [issueText, setIssueText] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState<DoneOutcome | null>(null);
  const [reviewToken, setReviewToken] = useState<string | null>(null);

  const lang: Lang = info?.lang ?? 'en';
  const tx = T[lang];

  useEffect(() => {
    if (!token) return;
    fetch(`/api/requests/confirm/${token}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then((data: ConfirmInfo) => { setInfo(data); setLoading(false); })
      .catch(() => { setFetchError(true); setLoading(false); });
  }, [token]);

  const submit = async (body: object, outcome: DoneOutcome) => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/requests/confirm/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.reviewToken) setReviewToken(data.reviewToken);
        setDone(outcome);
      } else {
        setSubmitError(tx.submitError);
      }
    } catch {
      setSubmitError(tx.submitError);
    } finally {
      setSubmitting(false);
    }
  };

  // ── Loading ──────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Confirm Job | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground text-sm">{T.en.loading}</p>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Not found ────────────────────────────────────────────────────────────────
  if (fetchError || !info) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Confirm Job | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center">
              <p className="font-semibold text-lg mb-2">{T.en.notFound}</p>
              <p className="text-sm text-muted-foreground">{T.en.notFoundHint}</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Already confirmed ────────────────────────────────────────────────────────
  if (info.jobStatus === 'completed') {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Confirm Job | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center space-y-3">
              <CheckCircle className="h-12 w-12 text-green-500 mx-auto" />
              <p className="font-semibold text-lg">{tx.alreadyConfirmed}</p>
              <p className="text-sm text-muted-foreground">{tx.alreadyConfirmedHint(info.requestNumber)}</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Done screen ──────────────────────────────────────────────────────────────
  if (done) {
    const isConfirmed = done === 'confirmed';
    const isNotCompleted = done === 'not_completed';
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Confirm Job | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center space-y-4">
              {isConfirmed
                ? <CheckCircle className="h-12 w-12 text-green-500 mx-auto" />
                : <AlertTriangle className="h-12 w-12 text-yellow-500 mx-auto" />}
              <div>
                <p className="font-semibold text-lg mb-1">
                  {isConfirmed
                    ? tx.confirmedTitle
                    : isNotCompleted ? tx.notCompletedTitle
                    : tx.issueTitle}
                </p>
                <p className="text-sm text-muted-foreground">
                  {isConfirmed
                    ? tx.confirmedHint(info.providerName)
                    : isNotCompleted ? tx.notCompletedHint
                    : tx.issueHint}
                </p>
              </div>
              {isConfirmed && reviewToken && (
                <div className="pt-2">
                  <p className="text-sm text-muted-foreground mb-3">{tx.reviewPrompt}</p>
                  <a
                    href={`/review/${reviewToken}`}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-primary text-primary-foreground rounded-lg font-medium text-sm hover:bg-primary/90 transition-colors"
                  >
                    {tx.reviewBtn}
                  </a>
                </div>
              )}
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Step 2: Amount ───────────────────────────────────────────────────────────
  if (step === 'amount') {
    const amountVal = parseFloat(amountStr);
    const validAmount = !isNaN(amountVal) && isFinite(amountVal) && amountVal >= 0;
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Confirm Job | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <Card className="max-w-lg w-full">
            <CardContent className="p-8 space-y-6">
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">
                  {tx.request} {info.requestNumber}
                </p>
                <h1 className="font-display text-2xl font-bold mb-1">{tx.step2Title}</h1>
                <p className="text-muted-foreground text-sm">{tx.step2Hint}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-amount">{tx.amountLabel}</Label>
                {info.finalPrice != null && (
                  <p className="text-xs text-muted-foreground">{tx.statedPrice(info.finalPrice.toString())}</p>
                )}
                <Input
                  id="confirm-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={amountStr}
                  onChange={e => setAmountStr(e.target.value)}
                  placeholder={tx.amountPlaceholder}
                  className="text-lg"
                  autoFocus
                />
              </div>
              {submitError && <p className="text-sm text-destructive">{submitError}</p>}
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  onClick={() => { setStep('question'); setSubmitError(null); }}
                  disabled={submitting}
                  className="flex-1"
                >
                  {tx.back}
                </Button>
                <Button
                  onClick={() => submit({ outcome: 'confirmed', finalAmountPaid: amountVal }, 'confirmed')}
                  disabled={submitting || !validAmount}
                  className="flex-1"
                >
                  {submitting ? '…' : tx.submitConfirm}
                </Button>
              </div>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Issue description ────────────────────────────────────────────────────────
  if (step === 'issue') {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Confirm Job | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <Card className="max-w-lg w-full">
            <CardContent className="p-8 space-y-6">
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">
                  {tx.request} {info.requestNumber}
                </p>
                <h1 className="font-display text-2xl font-bold mb-1">{tx.step1Title}</h1>
              </div>
              <div className="space-y-2">
                <Label htmlFor="issue-desc">{tx.issueLabel}</Label>
                <Textarea
                  id="issue-desc"
                  value={issueText}
                  onChange={e => setIssueText(e.target.value)}
                  placeholder={tx.issuePlaceholder}
                  className="min-h-[120px]"
                  autoFocus
                />
              </div>
              {submitError && <p className="text-sm text-destructive">{submitError}</p>}
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  onClick={() => { setStep('question'); setSubmitError(null); }}
                  disabled={submitting}
                  className="flex-1"
                >
                  {tx.back}
                </Button>
                <Button
                  onClick={() => submit({ outcome: 'issue', issueDescription: issueText.trim() }, 'issue')}
                  disabled={submitting || !issueText.trim()}
                  className="flex-1"
                >
                  {submitting ? '…' : tx.submitIssue}
                </Button>
              </div>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Step 1: Main question ────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Confirm Job | Hasi Aruba" />
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <Card className="max-w-lg w-full">
          <CardContent className="p-8 space-y-6">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">
                {tx.request} {info.requestNumber}
              </p>
              <h1 className="font-display text-2xl font-bold mb-1">{tx.step1Title}</h1>
              <p className="text-muted-foreground text-sm">{tx.step1Hint(info.providerName)}</p>
            </div>
            {submitError && <p className="text-sm text-destructive">{submitError}</p>}
            <div className="flex flex-col gap-3">
              <Button
                onClick={() => setStep('amount')}
                disabled={submitting}
                size="lg"
                className="w-full justify-start gap-3"
              >
                <CheckCircle className="h-5 w-5 shrink-0" />
                {tx.yes}
              </Button>
              <Button
                variant="outline"
                onClick={() => submit({ outcome: 'not_completed' }, 'not_completed')}
                disabled={submitting}
                size="lg"
                className="w-full justify-start gap-3"
              >
                <XCircle className="h-5 w-5 shrink-0" />
                {submitting ? '…' : tx.notYet}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setStep('issue')}
                disabled={submitting}
                size="lg"
                className="w-full justify-start gap-3 text-destructive hover:text-destructive"
              >
                <AlertTriangle className="h-5 w-5 shrink-0" />
                {tx.reportIssue}
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
