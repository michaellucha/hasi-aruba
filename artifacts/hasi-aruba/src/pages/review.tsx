import { useState, useEffect } from 'react';
import { useParams } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Star, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

// ── Star rating input ──────────────────────────────────────────────────────────

function StarRating({
  value,
  onChange,
  disabled = false,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const [hovered, setHovered] = useState(0);

  return (
    <div className="flex gap-1">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          disabled={disabled}
          className="focus-visible:outline-none"
          onMouseEnter={() => setHovered(star)}
          onMouseLeave={() => setHovered(0)}
          onClick={() => onChange(star)}
        >
          <Star
            className={cn(
              'h-8 w-8 transition-colors',
              (hovered || value) >= star
                ? 'fill-amber-400 text-amber-400'
                : 'fill-muted text-muted-foreground',
              disabled && 'opacity-50 cursor-not-allowed',
            )}
          />
        </button>
      ))}
    </div>
  );
}

function SmallStarRating({
  value,
  onChange,
  disabled = false,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const [hovered, setHovered] = useState(0);

  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          disabled={disabled}
          className="focus-visible:outline-none"
          onMouseEnter={() => setHovered(star)}
          onMouseLeave={() => setHovered(0)}
          onClick={() => onChange(star)}
        >
          <Star
            className={cn(
              'h-5 w-5 transition-colors',
              (hovered || value) >= star
                ? 'fill-amber-400 text-amber-400'
                : 'fill-muted text-muted-foreground',
              disabled && 'opacity-50 cursor-not-allowed',
            )}
          />
        </button>
      ))}
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

interface ReviewInfo {
  requestNumber: string;
  providerName: string;
  alreadyReviewed: boolean;
}

const STAR_LABELS: Record<number, { en: string; es: string }> = {
  1: { en: 'Poor', es: 'Malo' },
  2: { en: 'Fair', es: 'Regular' },
  3: { en: 'Good', es: 'Bueno' },
  4: { en: 'Very good', es: 'Muy bueno' },
  5: { en: 'Excellent', es: 'Excelente' },
};

export default function ReviewPage() {
  const { lang } = useI18n();
  const { token } = useParams<{ token: string }>();

  const [info, setInfo] = useState<ReviewInfo | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loadingInfo, setLoadingInfo] = useState(true);

  // Form state
  const [overall, setOverall] = useState(0);
  const [quality, setQuality] = useState(0);
  const [communication, setCommunication] = useState(0);
  const [punctuality, setPunctuality] = useState(0);
  const [priceAccuracy, setPriceAccuracy] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [firstName, setFirstName] = useState('');
  const [allowFirstName, setAllowFirstName] = useState(true);
  const [allowWorkPhotos, setAllowWorkPhotos] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    if (!token) {
      setLoadError(lang === 'es' ? 'Enlace inválido.' : 'Invalid link.');
      setLoadingInfo(false);
      return;
    }
    fetch(`/api/requests/review/${token}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          setLoadError(data?.error ?? (lang === 'es' ? 'No encontrado.' : 'Not found.'));
        } else {
          setInfo(data as ReviewInfo);
        }
      })
      .catch(() => setLoadError(lang === 'es' ? 'Error de red.' : 'Network error.'))
      .finally(() => setLoadingInfo(false));
  }, [token, lang]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (overall < 1) {
      setSubmitError(lang === 'es' ? 'Por favor selecciona una calificación general.' : 'Please select an overall rating.');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await fetch(`/api/requests/review/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          overallRating: overall,
          qualityRating: quality || undefined,
          communicationRating: communication || undefined,
          punctualityRating: punctuality || undefined,
          priceAccuracyRating: priceAccuracy || undefined,
          reviewText: reviewText.trim() || undefined,
          reviewerFirstName: firstName.trim() || undefined,
          allowFirstName,
          allowWorkPhotos,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setSubmitted(true);
      } else if (res.status === 409) {
        setInfo((prev) => prev ? { ...prev, alreadyReviewed: true } : prev);
      } else {
        setSubmitError((data as { error?: string }).error ?? (lang === 'es' ? 'Algo salió mal.' : 'Something went wrong.'));
      }
    } catch {
      setSubmitError(lang === 'es' ? 'Error de red.' : 'Network error.');
    } finally {
      setSubmitting(false);
    }
  };

  const t = {
    title: lang === 'es' ? 'Deja tu Reseña | Hasi Aruba' : 'Leave a Review | Hasi Aruba',
    heading: (name: string) =>
      lang === 'es' ? `¿Cómo fue tu experiencia con ${name}?` : `How was your experience with ${name}?`,
    subheading: (num: string) =>
      lang === 'es' ? `Solicitud ${num}` : `Request ${num}`,
    overallLabel: lang === 'es' ? 'Calificación general *' : 'Overall rating *',
    qualityLabel: lang === 'es' ? 'Calidad del trabajo' : 'Quality of work',
    communicationLabel: lang === 'es' ? 'Comunicación' : 'Communication',
    punctualityLabel: lang === 'es' ? 'Puntualidad' : 'Punctuality',
    priceLabel: lang === 'es' ? 'Precio vs. cotización' : 'Price accuracy',
    reviewTextLabel: lang === 'es' ? 'Tu opinión (opcional)' : 'Your feedback (optional)',
    reviewTextPlaceholder: lang === 'es'
      ? 'Cuéntanos más sobre tu experiencia...'
      : 'Tell us more about your experience...',
    firstNameLabel: lang === 'es' ? 'Tu nombre (opcional)' : 'Your first name (optional)',
    allowFirstNameLabel: lang === 'es'
      ? 'Mostrar mi nombre en la reseña pública'
      : 'Show my first name on the public review',
    allowPhotosLabel: lang === 'es'
      ? 'Permitir que se muestren fotos del trabajo en el perfil del proveedor'
      : 'Allow work photos to appear on the provider\'s public profile',
    submit: lang === 'es' ? 'Enviar reseña' : 'Submit review',
    submitting: lang === 'es' ? 'Enviando…' : 'Submitting…',
    thankYou: lang === 'es' ? '¡Gracias por tu reseña!' : 'Thank you for your review!',
    thankYouBody: (name: string) =>
      lang === 'es'
        ? `Tu reseña de ${name} fue enviada con éxito. Esto ayuda a otros clientes a elegir mejor.`
        : `Your review of ${name} was submitted successfully. This helps other customers make better decisions.`,
    alreadyReviewed: lang === 'es' ? 'Ya has enviado una reseña para este trabajo.' : 'You\'ve already submitted a review for this job.',
    optional: lang === 'es' ? 'opcional' : 'optional',
    sectionOptional: lang === 'es' ? 'Calificaciones detalladas (opcional)' : 'Detailed ratings (optional)',
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHead noIndex title={t.title} />
      <Header />
      <main className="flex-1 bg-muted/30 py-12 px-4">
        <div className="mx-auto max-w-xl">
          {loadingInfo ? (
            <div className="flex justify-center py-24">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : loadError ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-8 text-center">
              <AlertCircle className="mx-auto mb-3 h-10 w-10 text-destructive" />
              <p className="font-medium text-destructive">{loadError}</p>
            </div>
          ) : info?.alreadyReviewed ? (
            <div className="rounded-xl border border-border bg-card p-10 text-center">
              <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-green-500" />
              <h1 className="font-display text-xl font-bold text-foreground mb-2">
                {lang === 'es' ? 'Reseña ya enviada' : 'Review already submitted'}
              </h1>
              <p className="text-sm text-muted-foreground">{t.alreadyReviewed}</p>
            </div>
          ) : submitted ? (
            <div className="rounded-xl border border-border bg-card p-10 text-center">
              <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-green-500" />
              <h1 className="font-display text-2xl font-bold text-foreground mb-2">{t.thankYou}</h1>
              <p className="text-sm text-muted-foreground">
                {t.thankYouBody(info?.providerName ?? '')}
              </p>
            </div>
          ) : info ? (
            <div className="rounded-xl border border-border bg-card p-6 md:p-8">
              {/* Header */}
              <div className="mb-6">
                <p className="text-xs text-muted-foreground mb-1 font-medium tracking-wide uppercase">
                  {t.subheading(info.requestNumber)}
                </p>
                <h1 className="font-display text-2xl font-bold text-foreground leading-tight">
                  {t.heading(info.providerName)}
                </h1>
              </div>

              <form onSubmit={handleSubmit} className="space-y-7">
                {/* Overall rating — required */}
                <div className="space-y-2">
                  <label className="text-sm font-semibold text-foreground">{t.overallLabel}</label>
                  <StarRating value={overall} onChange={setOverall} disabled={submitting} />
                  {overall > 0 && (
                    <p className="text-xs text-muted-foreground font-medium">
                      {STAR_LABELS[overall]?.[lang] ?? ''}
                    </p>
                  )}
                </div>

                {/* Divider */}
                <div className="border-t border-border" />

                {/* Detailed optional ratings */}
                <div className="space-y-4">
                  <p className="text-sm font-semibold text-foreground">{t.sectionOptional}</p>
                  {[
                    { label: t.qualityLabel, value: quality, onChange: setQuality },
                    { label: t.communicationLabel, value: communication, onChange: setCommunication },
                    { label: t.punctualityLabel, value: punctuality, onChange: setPunctuality },
                    { label: t.priceLabel, value: priceAccuracy, onChange: setPriceAccuracy },
                  ].map(({ label, value, onChange }) => (
                    <div key={label} className="flex items-center justify-between gap-4">
                      <span className="text-sm text-muted-foreground w-40 shrink-0">{label}</span>
                      <SmallStarRating value={value} onChange={onChange} disabled={submitting} />
                    </div>
                  ))}
                </div>

                {/* Review text */}
                <div className="space-y-2">
                  <label className="text-sm font-semibold text-foreground" htmlFor="reviewText">
                    {t.reviewTextLabel}
                  </label>
                  <Textarea
                    id="reviewText"
                    value={reviewText}
                    onChange={(e) => setReviewText(e.target.value)}
                    placeholder={t.reviewTextPlaceholder}
                    rows={4}
                    maxLength={2000}
                    disabled={submitting}
                    className="resize-none"
                  />
                  <p className="text-xs text-muted-foreground text-right">
                    {reviewText.length}/2000
                  </p>
                </div>

                {/* Name + privacy toggles */}
                <div className="space-y-4 pt-1">
                  <div className="space-y-2">
                    <label className="text-sm font-semibold text-foreground" htmlFor="firstName">
                      {t.firstNameLabel}
                    </label>
                    <input
                      id="firstName"
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder={lang === 'es' ? 'Tu nombre' : 'Your name'}
                      maxLength={50}
                      disabled={submitting}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </div>

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowFirstName}
                      onChange={(e) => setAllowFirstName(e.target.checked)}
                      disabled={submitting}
                      className="mt-0.5 h-4 w-4 rounded accent-primary"
                    />
                    <span className="text-sm text-muted-foreground">{t.allowFirstNameLabel}</span>
                  </label>

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowWorkPhotos}
                      onChange={(e) => setAllowWorkPhotos(e.target.checked)}
                      disabled={submitting}
                      className="mt-0.5 h-4 w-4 rounded accent-primary"
                    />
                    <span className="text-sm text-muted-foreground">{t.allowPhotosLabel}</span>
                  </label>
                </div>

                {submitError && (
                  <p className="text-sm text-destructive">{submitError}</p>
                )}

                <Button
                  type="submit"
                  className="w-full h-11 font-semibold"
                  disabled={submitting || overall < 1}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {t.submitting}
                    </>
                  ) : t.submit}
                </Button>
              </form>
            </div>
          ) : null}
        </div>
      </main>
      <Footer />
    </div>
  );
}
