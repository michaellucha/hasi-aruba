import React, { useState, useEffect } from 'react';
import { useLocation, Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { CheckCircle2, ChevronLeft, ChevronRight, Eye, EyeOff } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { AGREEMENT_VERSION, AGREEMENT_TEXT } from '@/lib/agreement';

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
        {[1, 2, 3].map((s) => (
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
            {s < 3 && (
              <div
                className={`flex-1 h-0.5 mx-3 max-w-24 transition-colors duration-300 ${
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

  const validateStep = (): string | null => {
    if (step === 1) {
      if (!form.companyName.trim()) return lang === 'es' ? 'El nombre de empresa es obligatorio' : 'Company or business name is required';
      if (!form.legalFirstName.trim()) return lang === 'es' ? 'El nombre legal es obligatorio' : 'Legal first name is required';
      if (!form.legalLastName.trim()) return lang === 'es' ? 'El apellido legal es obligatorio' : 'Legal last name is required';
      if (!googleMode) {
        if (!form.email.trim()) return t('register.error.required');
        if (form.password.length < 8) return t('register.error.passwordShort');
        if (form.password !== form.confirmPassword) return t('register.error.passwordMismatch');
      }
      if (!form.whatsapp.trim()) return t('register.error.required');
    }
    if (step === 2) {
      if (form.categoriesServed.length === 0) return t('register.error.selectCategories');
      if (form.areasServed.length === 0) return t('register.error.selectAreas');
    }
    if (step === 3) {
      if (!form.acceptTerms) return t('register.error.acceptTerms');
    }
    return null;
  };

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateStep();
    if (err) { setError(err); return; }
    setError(null);
    setStep(s => Math.min(s + 1, 3));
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
            companyName: form.companyName.trim() || undefined,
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
          }),
        });
      } else {
        response = await fetch('/api/providers/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyName: form.companyName.trim(),
            legalFirstName: form.legalFirstName.trim(),
            legalLastName: form.legalLastName.trim(),
            displayName: form.companyName.trim(), // backward compat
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
    t('register.step1.title'),
    t('register.step2.title'),
    t('register.step3.title'),
  ];

  const stepDescs = [
    t('register.step1.desc'),
    t('register.step2.desc'),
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
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-2">
              {t('register.title')}
            </h1>
            <p className="text-muted-foreground">{t('register.subtitle')}</p>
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
          <form onSubmit={step === 3 ? handleSubmit : handleNext}>
            <Card className="border-border/60 shadow-sm">
              <CardHeader className="pb-4">
                <CardTitle className="text-xl">{stepTitles[step - 1]}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">

                {/* ── STEP 1: Account & Contact ───────────────────────────── */}
                {step === 1 && (
                  <>
                    {/* Identity fields — shown for all registration modes */}
                    <div className="space-y-2">
                      <Label htmlFor="companyName" className="text-sm font-medium">
                        {lang === 'es' ? 'Nombre de empresa o negocio *' : 'Company or business name *'}
                      </Label>
                      <Input
                        id="companyName"
                        value={form.companyName}
                        onChange={e => set('companyName', e.target.value)}
                        placeholder={lang === 'es' ? 'Ej. Electricidad Aruba S.A.' : 'e.g. Aruba Electric Co.'}
                        autoComplete="organization"
                        className="h-11"
                        required
                      />
                      <p className="text-xs text-muted-foreground">
                        {lang === 'es'
                          ? 'Nombre visible para los clientes.'
                          : 'This is the name customers will see.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label htmlFor="legalFirstName" className="text-sm font-medium">
                          {lang === 'es' ? 'Nombre legal *' : 'Legal first name *'}
                        </Label>
                        <Input
                          id="legalFirstName"
                          value={form.legalFirstName}
                          onChange={e => set('legalFirstName', e.target.value)}
                          placeholder={lang === 'es' ? 'Ej. Juan' : 'e.g. John'}
                          autoComplete="given-name"
                          className="h-11"
                          required
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="legalLastName" className="text-sm font-medium">
                          {lang === 'es' ? 'Apellido legal *' : 'Legal last name *'}
                        </Label>
                        <Input
                          id="legalLastName"
                          value={form.legalLastName}
                          onChange={e => set('legalLastName', e.target.value)}
                          placeholder={lang === 'es' ? 'Ej. Pérez' : 'e.g. Smith'}
                          autoComplete="family-name"
                          className="h-11"
                          required
                        />
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground -mt-1">
                      {lang === 'es'
                        ? 'Nombre legal completo de la persona de contacto — se usa en facturas y reportes.'
                        : 'Legal name of the contact person — used on invoices and reports.'}
                    </p>

                    {/* Standard mode: email and password */}
                    {!googleMode && (
                      <>
                        <div className="space-y-2">
                          <Label htmlFor="email" className="text-sm font-medium">
                            {t('register.field.email')} *
                          </Label>
                          <Input
                            id="email"
                            type="email"
                            value={form.email}
                            onChange={e => set('email', e.target.value)}
                            placeholder="you@example.com"
                            autoComplete="email"
                            className="h-11"
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="password" className="text-sm font-medium">
                            {t('register.field.password')} *
                          </Label>
                          <div className="relative">
                            <Input
                              id="password"
                              type={showPassword ? 'text' : 'password'}
                              value={form.password}
                              onChange={e => set('password', e.target.value)}
                              placeholder={lang === 'es' ? 'Mín. 8 caracteres' : 'Min. 8 characters'}
                              autoComplete="new-password"
                              className="h-11 pr-10"
                              required
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword(!showPassword)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                              tabIndex={-1}
                              aria-label={showPassword ? 'Hide password' : 'Show password'}
                            >
                              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="confirmPassword" className="text-sm font-medium">
                            {t('register.field.confirmPassword')} *
                          </Label>
                          <Input
                            id="confirmPassword"
                            type="password"
                            value={form.confirmPassword}
                            onChange={e => set('confirmPassword', e.target.value)}
                            placeholder={lang === 'es' ? 'Repite tu contraseña' : 'Repeat your password'}
                            autoComplete="new-password"
                            className="h-11"
                            required
                          />
                        </div>
                      </>
                    )}

                    <div className="space-y-2">
                      <Label htmlFor="whatsapp" className="text-sm font-medium">
                        {t('register.field.whatsapp')} *
                      </Label>
                      <Input
                        id="whatsapp"
                        type="tel"
                        value={form.whatsapp}
                        onChange={e => set('whatsapp', e.target.value)}
                        placeholder="+297 5XX XXXX"
                        autoComplete="tel"
                        className="h-11"
                        required
                      />
                      <p className="text-xs text-muted-foreground">
                        {lang === 'es'
                          ? 'Clientes y el equipo Hasi te contactarán aquí.'
                          : 'Customers and the Hasi team will reach you here.'}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-sm font-medium">
                        {t('register.field.preferredLanguage')}
                      </Label>
                      <div className="flex gap-3">
                        {(['en', 'es'] as const).map(l => (
                          <button
                            key={l}
                            type="button"
                            onClick={() => set('preferredLanguage', l)}
                            className={`flex-1 py-3 px-4 rounded-md border-2 text-sm font-medium transition-all ${
                              form.preferredLanguage === l
                                ? 'border-primary bg-primary/5 text-primary'
                                : 'border-border hover:border-primary/40'
                            }`}
                          >
                            {l === 'en' ? '🇬🇧 English' : '🇪🇸 Español'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {/* ── STEP 2: Services & Work Details ─────────────────────── */}
                {step === 2 && (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="bio" className="text-sm font-medium">
                        {t('register.field.bio')}
                      </Label>
                      <Textarea
                        id="bio"
                        value={form.bio}
                        onChange={e => set('bio', e.target.value.slice(0, 400))}
                        placeholder={lang === 'es'
                          ? 'Ej. Electricista certificado con 10 años de experiencia en instalaciones residenciales y comerciales...'
                          : 'e.g. Certified electrician with 10 years of experience in residential and commercial installations...'}
                        className="resize-none"
                        rows={3}
                      />
                      <p className="text-xs text-muted-foreground text-right">
                        {form.bio.length}/400
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-sm font-medium">
                        {t('register.field.categories')} *
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {lang === 'es'
                          ? 'Selecciona todos los servicios que ofreces.'
                          : 'Select all services you offer.'}
                      </p>
                      <div className="border rounded-md p-3 max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1">
                        {categories.map(cat => (
                          <label
                            key={cat.id}
                            className="flex items-center gap-2.5 cursor-pointer hover:bg-muted/50 rounded px-2 py-2 transition-colors"
                          >
                            <Checkbox
                              checked={form.categoriesServed.includes(cat.id)}
                              onCheckedChange={() => toggleCategory(cat.id)}
                            />
                            <span className="text-sm leading-tight">
                              {lang === 'es' ? cat.nameEs : cat.name}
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
                        {t('register.field.areas')} *
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {lang === 'es'
                          ? 'Selecciona las áreas donde prestas tus servicios.'
                          : 'Select the areas where you provide your services.'}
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

                    <div className="space-y-2">
                      <Label htmlFor="minimumCallout" className="text-sm font-medium">
                        {t('register.field.minimumCallout')}
                      </Label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm font-medium">
                          AWG
                        </span>
                        <Input
                          id="minimumCallout"
                          type="number"
                          min="0"
                          step="5"
                          value={form.minimumCallout}
                          onChange={e => set('minimumCallout', e.target.value)}
                          placeholder="50"
                          className="pl-14 h-11"
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t('register.field.minimumCallout.hint')}
                      </p>
                    </div>

                    <div className="space-y-0 border rounded-md bg-muted/20 divide-y divide-border/60">
                      <div className="flex items-center justify-between gap-4 px-4 py-4">
                        <div className="space-y-0.5">
                          <p className="text-sm font-medium">
                            {t('register.field.quotesFromPhotos')}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {lang === 'es'
                              ? 'Puedes dar una cotización aproximada sin visitar el lugar'
                              : 'You can give an estimate without visiting the site'}
                          </p>
                        </div>
                        <Switch
                          checked={form.quotesFromPhotos}
                          onCheckedChange={v => set('quotesFromPhotos', v)}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-4 px-4 py-4">
                        <div className="space-y-0.5">
                          <p className="text-sm font-medium">
                            {t('register.field.inspectionRequired')}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {lang === 'es'
                              ? 'Necesitas ver el trabajo antes de dar un precio definitivo'
                              : 'You need to see the job before giving a final price'}
                          </p>
                        </div>
                        <Switch
                          checked={form.inspectionRequired}
                          onCheckedChange={v => set('inspectionRequired', v)}
                        />
                      </div>
                    </div>
                  </>
                )}

                {/* ── STEP 3: Review & Submit ──────────────────────────────── */}
                {step === 3 && (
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
                                {lang === 'es' ? 'Empresa:' : 'Company:'}
                              </dt>
                              <dd className="font-medium">{form.companyName || '—'}</dd>
                            </div>
                            <div className="flex gap-2 flex-wrap">
                              <dt className="text-muted-foreground min-w-32 shrink-0">
                                {lang === 'es' ? 'Persona de contacto:' : 'Contact person:'}
                              </dt>
                              <dd className="font-medium">
                                {[form.legalFirstName, form.legalLastName].filter(Boolean).join(' ') || '—'}
                              </dd>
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
                  <div className="bg-destructive/10 text-destructive text-sm rounded-md px-4 py-3 border border-destructive/20">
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
                        setStep(s => s - 1);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="gap-2"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      {t('register.back')}
                    </Button>
                  )}
                  {step < 3 ? (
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
