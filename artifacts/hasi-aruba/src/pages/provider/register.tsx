import React, { useState, useEffect, useRef } from 'react';
import { useLocation, Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/contexts/i18n-context';
import { LanguageChoice } from '@/components/language-choice';
import { useAuth } from '@/contexts/auth-context';
import { CheckCircle2, ChevronLeft, ChevronRight, Eye, EyeOff } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { AGREEMENT_VERSION, AGREEMENT_TEXT } from '@/lib/agreement';
import { categoryDescription } from '@/lib/service-categories';
import {
  hasAcCategory,
  questionsFor,
  type ApplicationAnswers,
  type ApplicationQuestion,
} from '@/lib/provider-application';

const TOTAL_STEPS = 4;

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

interface Category { id: string; name: string; nameEs: string; slug: string; }
interface Area { id: string; name: string; nameEs: string; }

interface FormData {
  displayName: string;
  companyName: string;
  legalFirstName: string;
  legalLastName: string;
  isCompany: boolean;
  legalName: string;
  email: string;
  password: string;
  confirmPassword: string;
  whatsapp: string;
  preferredLanguage: 'en' | 'es';
  bio: string;
  categoriesServed: string[];
  areasServed: string[];
  minimumCallout: string;
  quotesFromPhotos: boolean;
  inspectionRequired: boolean;
  answers: ApplicationAnswers;
  notes: string;
  acceptTerms: boolean;
}

/** Visual step indicator shown at the top of the form */
function StepIndicator({
  step,
  stepTitles,
  stepDescs,
}: {
  step: number;
  stepTitles: string[];
  stepDescs: string[];
}) {
  return (
    <div className="mb-8">
      {/* Step dots + connectors */}
      <div className="flex items-center justify-center">
        {stepTitles.map((_, i) => i + 1).map((s) => (
          <React.Fragment key={s}>
            <div className="flex flex-col items-center gap-1.5">
              <div
                className={`h-10 w-10 rounded-full flex items-center justify-center text-sm font-bold border-2 transition-all duration-300 ${
                  step === s
                    ? 'bg-primary text-primary-foreground border-primary shadow-md scale-110'
                    : step > s
                    ? 'bg-secondary text-white border-secondary'
                    : 'border-border text-muted-foreground bg-background'
                }`}
              >
                {step > s ? <CheckCircle2 className="h-5 w-5" /> : s}
              </div>
              <span
                className={`hidden sm:block text-xs font-semibold text-center leading-tight max-w-[80px] ${
                  step === s ? 'text-primary' : 'text-muted-foreground'
                }`}
              >
                {stepTitles[s - 1]}
              </span>
            </div>
            {s < stepTitles.length && (
              <div
                className={`flex-1 h-0.5 mx-2 sm:mx-3 max-w-24 transition-colors duration-300 ${
                  step > s ? 'bg-secondary' : 'bg-border'
                }`}
              />
            )}
          </React.Fragment>
        ))}
      </div>

      {/* Active step description */}
      <p className="text-center text-sm text-muted-foreground mt-4 sm:hidden">
        {stepTitles[step - 1]}
      </p>
      <p className="text-center text-sm text-muted-foreground mt-2">
        {stepDescs[step - 1]}
      </p>
    </div>
  );
}

/** One screening question shown on its own, answered by tapping (no typing on a phone). */
function QuestionCard({
  question,
  value,
  lang,
  invalid,
  position,
  total,
  headingRef,
  onChange,
}: {
  question: ApplicationQuestion;
  value: string | string[] | undefined;
  lang: 'en' | 'es';
  invalid: boolean;
  position: number;
  total: number;
  headingRef: React.RefObject<HTMLLegendElement | null>;
  onChange: (next: string | string[]) => void;
}) {
  const selected = Array.isArray(value) ? value : value ? [value] : [];
  const isDays = question.id === 'days';
  const multi = question.type === 'multi';

  const toggle = (code: string) => {
    if (!multi) { onChange(code); return; }
    onChange(selected.includes(code) ? selected.filter(c => c !== code) : [...selected, code]);
  };

  return (
    <div>
      <div className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
          {lang === 'es' ? `Pregunta ${position} de ${total}` : `Question ${position} of ${total}`}
        </p>
        <div
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={position}
          aria-label={lang === 'es' ? 'Progreso de las preguntas' : 'Question progress'}
          className="h-1.5 w-full rounded-full bg-muted overflow-hidden"
        >
          <div
            className="h-full rounded-full bg-secondary transition-[width] duration-200 motion-reduce:transition-none"
            style={{ width: `${(position / total) * 100}%` }}
          />
        </div>
      </div>

      <fieldset id={`q-${question.id}`} className="min-h-[19rem]">
        <legend
          ref={headingRef}
          tabIndex={-1}
          className={`font-display text-2xl font-bold leading-tight text-balance outline-none ${invalid ? 'text-destructive' : ''}`}
        >
          {question.label[lang]}
        </legend>
        <p className="text-sm text-muted-foreground mt-2 mb-5">
          {question.hint ? question.hint[lang] + ' ' : ''}
          {multi && !isDays ? (lang === 'es' ? 'Puedes elegir más de una.' : 'You can pick more than one.') : ''}
        </p>
        <div className={isDays ? 'grid grid-cols-4 gap-2' : 'grid gap-2.5'}>
          {question.options.map(opt => {
            const on = selected.includes(opt.code);
            return (
              <button
                key={opt.code}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(opt.code)}
                className={`min-h-14 rounded-xl border-2 text-base font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                  isDays ? 'px-2 text-center' : 'px-5 flex items-center justify-between gap-3 text-left'
                } ${
                  on
                    ? 'border-primary bg-primary text-primary-foreground'
                    : invalid
                    ? 'border-destructive/40 hover:border-primary/40'
                    : 'border-border hover:border-primary/40 hover:bg-muted/40'
                }`}
              >
                {opt.label[lang]}
                {!isDays && on && <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}

export default function ProviderRegisterPage() {
  const { t, lang } = useI18n();
  const { login, token } = useAuth();
  const [, setLocation] = useLocation();

  // Detect Google mode (coming from Google OAuth callback)
  const googleMode = new URLSearchParams(window.location.search).get('mode') === 'google';

  const { data: authConfig } = useQuery({
    queryKey: ['auth-config'],
    queryFn: () => fetch('/api/auth/config').then((r) => r.json()) as Promise<{ googleEnabled: boolean }>,
    staleTime: Infinity,
    enabled: !googleMode,
  });
  const googleEnabled = authConfig?.googleEnabled ?? false;

  const [step, setStep] = useState(1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [missingQuestion, setMissingQuestion] = useState<string | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const questionHeadingRef = useRef<HTMLLegendElement | null>(null);

  const [form, setForm] = useState<FormData>({
    displayName: '',
    companyName: '',
    legalFirstName: '',
    legalLastName: '',
    isCompany: false,
    legalName: '',
    email: '',
    password: '',
    confirmPassword: '',
    whatsapp: '',
    preferredLanguage: lang,
    bio: '',
    categoriesServed: [],
    areasServed: [],
    minimumCallout: '',
    quotesFromPhotos: false,
    inspectionRequired: false,
    answers: {},
    notes: '',
    acceptTerms: false,
  });

  useEffect(() => {
    fetch('/api/categories').then(r => r.json()).then(setCategories).catch(() => {});
    fetch('/api/areas').then(r => r.json()).then(setAreas).catch(() => {});
  }, []);

  const set = (field: keyof FormData, value: FormData[keyof FormData]) =>
    setForm(prev => ({ ...prev, [field]: value }));

  const toggleCategory = (id: string) =>
    set('categoriesServed', form.categoriesServed.includes(id)
      ? form.categoriesServed.filter(c => c !== id)
      : [...form.categoriesServed, id]);

  const toggleArea = (id: string) =>
    set('areasServed', form.areasServed.includes(id)
      ? form.areasServed.filter(a => a !== id)
      : [...form.areasServed, id]);

  // Air-conditioning questions only appear for applicants who picked an AC service
  const screeningQuestions = questionsFor(hasAcCategory(categories, form.categoriesServed));
  // Questions are shown one at a time
  const currentIndex = Math.min(questionIndex, screeningQuestions.length - 1);
  const currentQuestion = screeningQuestions[currentIndex];
  const onLastQuestion = currentIndex === screeningQuestions.length - 1;

  const setAnswer = (id: string, value: string | string[]) => {
    setForm(prev => ({ ...prev, answers: { ...prev.answers, [id]: value } }));
    if (missingQuestion === id) setMissingQuestion(null);
    setError(null);
    // A single-choice answer moves straight on; the last question waits for Continue
    if (typeof value === 'string' && !onLastQuestion) {
      const from = currentIndex;
      window.setTimeout(() => setQuestionIndex(i => (i === from ? from + 1 : i)), 220);
    }
  };

  // Move keyboard and screen-reader focus to each new question
  useEffect(() => {
    if (step === 3) questionHeadingRef.current?.focus({ preventScroll: true });
  }, [step, currentIndex]);

  /** Only the answers to questions this applicant was actually asked. */
  const collectAnswers = (): ApplicationAnswers => {
    const out: ApplicationAnswers = {};
    for (const q of screeningQuestions) {
      const v = form.answers[q.id];
      if (v !== undefined && v.length > 0) out[q.id] = v;
    }
    if (form.notes.trim()) out.notes = form.notes.trim();
    return out;
  };

  // Applicants are asked for their own name only; it doubles as the name shown on their profile.
  const fullName = [form.legalFirstName.trim(), form.legalLastName.trim()].filter(Boolean).join(' ');

  const validateStep = (): string | null => {
    if (step === 1) {
      if (!form.legalFirstName.trim()) return lang === 'es' ? 'Escribe tu nombre' : 'Please enter your first name';
      if (!form.legalLastName.trim()) return lang === 'es' ? 'Escribe tu apellido' : 'Please enter your last name';
      if (!googleMode) {
        if (!form.email.trim()) return t('register.error.required');
        if (form.password.length < 8) return t('register.error.passwordShort');
      }
      if (!form.whatsapp.trim()) return t('register.error.required');
    }
    if (step === 2) {
      if (form.categoriesServed.length === 0) return t('register.error.selectCategories');
      if (form.areasServed.length === 0) return t('register.error.selectAreas');
    }
    if (step === 3) {
      const v = form.answers[currentQuestion.id];
      if (currentQuestion.required && (v === undefined || v.length === 0)) {
        setMissingQuestion(currentQuestion.id);
        return lang === 'es' ? 'Elige una respuesta para continuar.' : 'Pick an answer to continue.';
      }
      setMissingQuestion(null);
    }
    if (step === 4) {
      if (!form.acceptTerms) return t('register.error.acceptTerms');
    }
    return null;
  };

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateStep();
    if (err) { setError(err); return; }
    setError(null);
    if (step === 3 && !onLastQuestion) {
      setQuestionIndex(currentIndex + 1);
      return;
    }
    setStep(s => Math.min(s + 1, TOTAL_STEPS));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateStep();
    if (err) { setError(err); return; }
    setLoading(true);
    setError(null);
    try {
      let response: Response;
      if (googleMode) {
        // Google-registered provider completing their application
        response = await fetch('/api/providers/complete-application', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            companyName: fullName || undefined,
            legalFirstName: form.legalFirstName.trim() || undefined,
            legalLastName: form.legalLastName.trim() || undefined,
            whatsapp: form.whatsapp.trim(),
            preferredLanguage: form.preferredLanguage,
            bio: form.bio.trim() || undefined,
            isCompany: form.isCompany,
            categoriesServed: form.categoriesServed,
            areasServed: form.areasServed,
            minimumCallout: form.minimumCallout ? parseFloat(form.minimumCallout) : undefined,
            quotesFromPhotos: form.quotesFromPhotos,
            inspectionRequired: form.inspectionRequired,
            agreementVersion: AGREEMENT_VERSION,
            applicationAnswers: collectAnswers(),
          }),
        });
      } else {
        response = await fetch('/api/providers/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyName: fullName,
            legalFirstName: form.legalFirstName.trim(),
            legalLastName: form.legalLastName.trim(),
            displayName: fullName, // backward compat
            isCompany: form.isCompany,
            email: form.email.trim().toLowerCase(),
            password: form.password,
            whatsapp: form.whatsapp.trim(),
            preferredLanguage: form.preferredLanguage,
            bio: form.bio.trim() || undefined,
            categoriesServed: form.categoriesServed,
            areasServed: form.areasServed,
            minimumCallout: form.minimumCallout ? parseFloat(form.minimumCallout) : undefined,
            quotesFromPhotos: form.quotesFromPhotos,
            inspectionRequired: form.inspectionRequired,
            agreementVersion: AGREEMENT_VERSION,
            agreementLanguage: form.preferredLanguage,
            applicationAnswers: collectAnswers(),
          }),
        });
      }
      const data = await response.json();
      if (response.status === 409) { setError(t('register.error.emailTaken')); return; }
      if (!response.ok) { setError(data.error || t('register.error.generic')); return; }
      if (!googleMode) login(data.token, 'provider');
      setSuccess(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setError(t('register.error.generic'));
    } finally {
      setLoading(false);
    }
  };

  // ─── Success screen ────────────────────────────────────────────────────────
  if (success) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center py-16 px-4">
          <div className="w-full max-w-md text-center">
            {/* Icon */}
            <div className="flex justify-center mb-6">
              <div className="h-20 w-20 rounded-full bg-secondary/10 flex items-center justify-center">
                <CheckCircle2 className="h-10 w-10 text-secondary" />
              </div>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold mb-3">
              {t('register.success.title')}
            </h1>
            <p className="text-muted-foreground mb-2 text-sm leading-relaxed">
              {t('register.success.text')}
            </p>
            <p className="text-xs text-muted-foreground mb-8">
              {t('register.success.note')}
            </p>
            <Button onClick={() => setLocation('/provider/dashboard')} className="w-full h-11">
              {t('register.success.login')}
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const stepTitles = [
    lang === 'es' ? 'Sobre ti' : 'About you',
    lang === 'es' ? 'Tu trabajo' : 'Your work',
    lang === 'es' ? 'Cómo trabajas' : 'How you work',
    t('register.step3.title'),
  ];

  const stepDescs = [
    lang === 'es' ? 'Solo tu nombre, tu WhatsApp y una contraseña.' : 'Just your name, your WhatsApp and a password.',
    lang === 'es' ? 'Elige en qué eres bueno y dónde puedes trabajar.' : 'Pick what you are good at and where you can work.',
    lang === 'es'
      ? 'Unos toques rápidos para mostrarte los trabajos que te convienen. Toma un minuto.'
      : 'A few quick taps so you see the jobs that suit you. It takes about a minute.',
    t('register.step3.desc'),
  ];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Provider Registration | Hasi Aruba" />
      <Header />
      <main className="flex-1 py-8 px-4">
        <div className="max-w-2xl mx-auto">

          {/* Page title */}
          <div className="text-center mb-8">
            {/* Language first, so the whole application reads in the applicant's language */}
            <LanguageChoice className="mb-5" onChoose={l => set('preferredLanguage', l)} />
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-2">
              {t('register.title')}
            </h1>
            <p className="text-muted-foreground">
              {lang === 'es' ? 'Toma unos 5 minutos. No necesitas CV. Se requiere persoonsnummer.' : 'Takes about 5 minutes. No CV needed. Persoonsnummer required.'}
            </p>
          </div>

          {/* Step indicator */}
          <StepIndicator step={step} stepTitles={stepTitles} stepDescs={stepDescs} />

          {/* Google sign-in option (standard mode, step 1 only) */}
          {!googleMode && step === 1 && googleEnabled && (
            <Card className="mb-5 border-border/60">
              <CardContent className="p-4">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full gap-3 h-11 font-medium"
                  onClick={() => { window.location.href = '/api/auth/google?intent=login'; }}
                >
                  <GoogleIcon />
                  {t('google.continueWith')}
                </Button>
                <div className="relative mt-4">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-card px-3 text-muted-foreground tracking-wider">
                      {t('google.orEmail')}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Google mode: "Signed in with Google" banner */}
          {googleMode && step === 1 && (
            <div className="mb-5 bg-secondary/5 border border-secondary/20 rounded-lg px-4 py-3 flex items-center gap-3">
              <GoogleIcon />
              <div>
                <p className="text-sm font-medium text-secondary">
                  {t('google.signedIn')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('google.signedIn.hint')}
                </p>
              </div>
            </div>
          )}

          {/* Form card */}
          <form onSubmit={step === TOTAL_STEPS ? handleSubmit : handleNext}>
            <Card className="border-border/60 shadow-sm">
              <CardHeader className={step === 3 ? 'sr-only' : 'pb-4'}>
                <CardTitle className="text-xl">{stepTitles[step - 1]}</CardTitle>
              </CardHeader>
              <CardContent className={step === 3 ? 'space-y-5 pt-6' : 'space-y-5'}>

                {/* ── STEP 1: About you — name, WhatsApp and a login, nothing else ── */}
                {step === 1 && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label htmlFor="legalFirstName" className="text-sm font-medium">
                          {lang === 'es' ? 'Nombre *' : 'First name *'}
                        </Label>
                        <Input
                          id="legalFirstName"
                          value={form.legalFirstName}
                          onChange={e => set('legalFirstName', e.target.value)}
                          autoComplete="given-name"
                          className="h-12"
                          required
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="legalLastName" className="text-sm font-medium">
                          {lang === 'es' ? 'Apellido *' : 'Last name *'}
                        </Label>
                        <Input
                          id="legalLastName"
                          value={form.legalLastName}
                          onChange={e => set('legalLastName', e.target.value)}
                          autoComplete="family-name"
                          className="h-12"
                          required
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="whatsapp" className="text-sm font-medium">
                        {t('register.field.whatsapp')} *
                      </Label>
                      <Input
                        id="whatsapp"
                        type="tel"
                        inputMode="tel"
                        value={form.whatsapp}
                        onChange={e => set('whatsapp', e.target.value)}
                        placeholder="+297 5XX XXXX"
                        autoComplete="tel"
                        className="h-12"
                        required
                      />
                      <p className="text-xs text-muted-foreground">
                        {lang === 'es'
                          ? 'Aquí te avisamos de los trabajos.'
                          : 'This is where we tell you about jobs.'}
                      </p>
                    </div>

                    {/* Standard mode: a login so they can see their jobs later */}
                    {!googleMode && (
                      <>
                        <div className="space-y-2">
                          <Label htmlFor="email" className="text-sm font-medium">
                            {t('register.field.email')} *
                          </Label>
                          <Input
                            id="email"
                            type="email"
                            inputMode="email"
                            value={form.email}
                            onChange={e => set('email', e.target.value)}
                            placeholder="you@example.com"
                            autoComplete="email"
                            className="h-12"
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="password" className="text-sm font-medium">
                            {lang === 'es' ? 'Elige una contraseña *' : 'Choose a password *'}
                          </Label>
                          <div className="relative">
                            <Input
                              id="password"
                              type={showPassword ? 'text' : 'password'}
                              value={form.password}
                              onChange={e => set('password', e.target.value)}
                              autoComplete="new-password"
                              className="h-12 pr-12"
                              required
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword(!showPassword)}
                              className="absolute right-0 top-0 h-12 w-12 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
                              aria-label={showPassword
                                ? (lang === 'es' ? 'Ocultar contraseña' : 'Hide password')
                                : (lang === 'es' ? 'Mostrar contraseña' : 'Show password')}
                            >
                              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {lang === 'es'
                              ? 'Mínimo 8 caracteres. Con esto entras a ver tus trabajos.'
                              : 'At least 8 characters. You use it to sign in and see your jobs.'}
                          </p>
                        </div>
                      </>
                    )}
                  </>
                )}

                {/* ── STEP 2: Services & Work Details ─────────────────────── */}
                {step === 2 && (
                  <>
                    <div className="space-y-2">
                      <Label className="text-sm font-medium">
                        {lang === 'es' ? '¿En qué trabajos eres bueno? *' : 'What work are you good at? *'}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {lang === 'es'
                          ? 'Elige todo en lo que eres bueno. Solo recibes trabajos de lo que marques.'
                          : 'Pick everything you are good at. You only get jobs in what you choose.'}
                      </p>
                      {/* Nine categories with what each covers: all visible, no inner scroll. */}
                      <div className="border rounded-md p-3 grid grid-cols-1 sm:grid-cols-2 gap-1">
                        {categories.map(cat => (
                          <label
                            key={cat.id}
                            className="flex items-start gap-2.5 cursor-pointer hover:bg-muted/50 rounded px-2 py-2 transition-colors"
                          >
                            <Checkbox
                              className="mt-0.5"
                              checked={form.categoriesServed.includes(cat.id)}
                              onCheckedChange={() => toggleCategory(cat.id)}
                            />
                            <span className="text-sm leading-tight">
                              {lang === 'es' ? cat.nameEs : cat.name}
                              {categoryDescription(cat.id, lang) && (
                                <span className="block text-xs text-muted-foreground mt-0.5">{categoryDescription(cat.id, lang)}</span>
                              )}
                            </span>
                          </label>
                        ))}
                      </div>
                      {form.categoriesServed.length > 0 && (
                        <p className="text-xs text-secondary font-semibold">
                          ✓ {form.categoriesServed.length}{' '}
                          {lang === 'es' ? 'seleccionados' : 'selected'}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label className="text-sm font-medium">
                        {lang === 'es' ? '¿Dónde puedes trabajar? *' : 'Where can you work? *'}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {lang === 'es'
                          ? 'Marca todas las zonas a las que puedes llegar.'
                          : 'Tick every area you can get to.'}
                      </p>
                      <div className="border rounded-md p-3 max-h-52 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1">
                        {areas.map(area => (
                          <label
                            key={area.id}
                            className="flex items-center gap-2.5 cursor-pointer hover:bg-muted/50 rounded px-2 py-2 transition-colors"
                          >
                            <Checkbox
                              checked={form.areasServed.includes(area.id)}
                              onCheckedChange={() => toggleArea(area.id)}
                            />
                            <span className="text-sm">
                              {lang === 'es' ? area.nameEs : area.name}
                            </span>
                          </label>
                        ))}
                      </div>
                      {form.areasServed.length > 0 && (
                        <p className="text-xs text-secondary font-semibold">
                          ✓ {form.areasServed.length}{' '}
                          {lang === 'es' ? 'seleccionadas' : 'selected'}
                        </p>
                      )}
                    </div>

                  </>
                )}

                {/* ── STEP 3: How you work (screening questions) ──────────── */}
                {step === 3 && currentQuestion && (
                  <QuestionCard
                    key={currentQuestion.id}
                    question={currentQuestion}
                    value={form.answers[currentQuestion.id]}
                    lang={lang}
                    invalid={missingQuestion === currentQuestion.id}
                    position={currentIndex + 1}
                    total={screeningQuestions.length}
                    headingRef={questionHeadingRef}
                    onChange={v => setAnswer(currentQuestion.id, v)}
                  />
                )}

                {/* ── STEP 4: Review & Submit ──────────────────────────────── */}
                {step === TOTAL_STEPS && (
                  <>
                    {/* Summary card */}
                    <div className="bg-muted/40 border border-border/60 rounded-lg p-4 space-y-2.5">
                      <h3 className="font-semibold text-sm mb-3">
                        {lang === 'es' ? 'Resumen de tu solicitud' : 'Application Summary'}
                      </h3>
                      <dl className="space-y-2 text-sm">
                        {!googleMode && (
                          <>
                            <div className="flex gap-2 flex-wrap">
                              <dt className="text-muted-foreground min-w-32 shrink-0">
                                {lang === 'es' ? 'Nombre:' : 'Name:'}
                              </dt>
                              <dd className="font-medium">{fullName || '—'}</dd>
                            </div>
                            <div className="flex gap-2 flex-wrap">
                              <dt className="text-muted-foreground min-w-32 shrink-0">
                                {t('register.field.email')}:
                              </dt>
                              <dd>{form.email || '—'}</dd>
                            </div>
                          </>
                        )}
                        <div className="flex gap-2 flex-wrap">
                          <dt className="text-muted-foreground min-w-32 shrink-0">
                            {t('register.field.whatsapp')}:
                          </dt>
                          <dd>{form.whatsapp || '—'}</dd>
                        </div>
                        <div className="flex gap-2 flex-wrap">
                          <dt className="text-muted-foreground min-w-32 shrink-0">
                            {lang === 'es' ? 'Servicios:' : 'Services:'}
                          </dt>
                          <dd>
                            {form.categoriesServed.length}{' '}
                            {lang === 'es' ? 'seleccionados' : 'selected'}
                          </dd>
                        </div>
                        <div className="flex gap-2 flex-wrap">
                          <dt className="text-muted-foreground min-w-32 shrink-0">
                            {lang === 'es' ? 'Áreas:' : 'Areas:'}
                          </dt>
                          <dd>
                            {form.areasServed.length}{' '}
                            {lang === 'es' ? 'seleccionadas' : 'selected'}
                          </dd>
                        </div>
                        <div className="flex gap-2 flex-wrap">
                          <dt className="text-muted-foreground min-w-32 shrink-0">
                            {lang === 'es' ? 'Disponibilidad:' : 'Availability:'}
                          </dt>
                          <dd>
                            {(() => {
                              const n = Array.isArray(form.answers.days) ? form.answers.days.length : 0;
                              if (lang === 'es') return `${n} ${n === 1 ? 'día' : 'días'} por semana`;
                              return `${n} ${n === 1 ? 'day' : 'days'} a week`;
                            })()}
                          </dd>
                        </div>
                        {form.minimumCallout && (
                          <div className="flex gap-2 flex-wrap">
                            <dt className="text-muted-foreground min-w-32 shrink-0">
                              {lang === 'es' ? 'Visita mínima:' : 'Min. callout:'}
                            </dt>
                            <dd>AWG {form.minimumCallout}</dd>
                          </div>
                        )}
                      </dl>
                    </div>

                    {/* Photos note */}
                    <div className="bg-secondary/5 border border-secondary/20 rounded-lg p-4 flex items-start gap-3">
                      <span className="text-lg leading-none">📸</span>
                      <div>
                        <p className="text-sm font-medium mb-0.5">
                          {lang === 'es' ? 'Fotos de trabajo' : 'Work Photos'}
                        </p>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {t('register.photos.note')}
                        </p>
                      </div>
                    </div>

                    {/* Platform-use agreement — full text shown inline, must be accepted before submit */}
                    <div className="space-y-3">
                      <div>
                        <p className="text-sm font-semibold mb-1">
                          {lang === 'es' ? 'Acuerdo de Proveedor *' : 'Provider Agreement *'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {lang === 'es'
                            ? 'Lee el acuerdo completo antes de aceptar.'
                            : 'Please read the full agreement before accepting.'}
                        </p>
                      </div>

                      {/* Fee & Billing summary banner */}
                      <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
                        <p className="text-xs font-semibold text-amber-800 uppercase tracking-wide mb-3">
                          {lang === 'es' ? '📋 Tarifas y facturación' : '📋 Fee & Billing'}
                        </p>
                        <div className="space-y-2.5">
                          {(lang === 'es'
                            ? [
                                { icon: '💰', label: 'Tarifa de plataforma', value: '10% sobre la mano de obra de cada trabajo completado' },
                                { icon: '📅', label: 'Fecha de facturación', value: 'Estado de cuenta emitido el día 27 de cada mes' },
                                { icon: '🏦', label: 'Método de pago', value: 'Transferencia bancaria dentro del plazo indicado' },
                              ]
                            : [
                                { icon: '💰', label: 'Platform fee', value: '10% on the labour portion of each completed job' },
                                { icon: '📅', label: 'Billing date', value: 'Statement issued on the 27th of each calendar month' },
                                { icon: '🏦', label: 'Payment method', value: 'Bank transfer within the period stated on the invoice' },
                              ]
                          ).map(point => (
                            <div key={point.label} className="flex items-start gap-2.5">
                              <span className="text-sm leading-none mt-0.5 shrink-0">{point.icon}</span>
                              <div>
                                <span className="text-xs font-semibold text-amber-900">{point.label}: </span>
                                <span className="text-xs text-amber-800">{point.value}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="border rounded-md bg-muted/30 p-4 max-h-48 overflow-y-auto">
                        <pre className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed font-sans">
                          {AGREEMENT_TEXT[lang === 'es' ? 'es' : 'en']}
                        </pre>
                      </div>
                      <label className="flex items-start gap-3 cursor-pointer group rounded-md p-3 hover:bg-muted/30 transition-colors border border-transparent hover:border-border/50">
                        <Checkbox
                          className="mt-0.5 shrink-0"
                          checked={form.acceptTerms}
                          onCheckedChange={v => set('acceptTerms', !!v)}
                        />
                        <span className="text-sm leading-relaxed font-medium">
                          {lang === 'es'
                            ? 'He leído, entiendo y acepto el Acuerdo de Proveedor de Hasi Aruba (v' + AGREEMENT_VERSION + '), incluyendo las tarifas y condiciones de facturación. *'
                            : 'I have read, understand, and accept the Hasi Aruba Provider Agreement (v' + AGREEMENT_VERSION + '), including the fee and billing terms. *'}
                        </span>
                      </label>
                    </div>
                  </>
                )}

                {/* Error display */}
                {error && (
                  <div role="alert" className="bg-destructive/10 text-destructive text-sm rounded-md px-4 py-3 border border-destructive/20">
                    {error}
                  </div>
                )}

                {/* Step navigation */}
                <div className={`flex gap-3 pt-2 ${step > 1 ? 'justify-between' : 'justify-end'}`}>
                  {step > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setError(null);
                        setMissingQuestion(null);
                        if (step === 3 && currentIndex > 0) {
                          setQuestionIndex(currentIndex - 1);
                          return;
                        }
                        setStep(s => s - 1);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="gap-2"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      {t('register.back')}
                    </Button>
                  )}
                  {step < TOTAL_STEPS ? (
                    <Button type="submit" className="gap-2 h-11 px-6">
                      {t('register.next')}
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      disabled={loading}
                      className="gap-2 min-w-36 h-11"
                    >
                      {loading
                        ? (lang === 'es' ? 'Enviando...' : 'Submitting...')
                        : t('register.submit')}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </form>

          <p className="text-center text-sm text-muted-foreground mt-6">
            {lang === 'es' ? '¿Ya tienes una cuenta?' : 'Already have an account?'}{' '}
            <Link href="/provider/login" className="text-primary hover:underline font-medium">
              {lang === 'es' ? 'Iniciar sesión' : 'Sign in'}
            </Link>
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
