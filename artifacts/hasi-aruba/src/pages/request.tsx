import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories, useListAreas, useSubmitRequest, useGetRequestStatus, getGetRequestStatusQueryKey } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowRight, ArrowLeft, CheckCircle2, MessageCircle, ImagePlus, X, Loader2, AlertCircle, BadgeCheck, Clock } from 'lucide-react';
import { InstallBanner } from '@/components/install-banner';
import { useHistoryState } from 'wouter/use-browser-location';
import { Link, useLocation, useSearch } from 'wouter';
import { categoryDescription, currentCategoryFor } from '@/lib/service-categories';
import { saveRequest } from '@/hooks/useRequestHistory';

// ── Schema ─────────────────────────────────────────────────────────────────
const requestSchema = z.object({
  preferredLanguage: z.string().default('en'),
  // title is auto-generated before submit — not shown to the user
  fullName: z.string().min(1, 'First name is required'),
  whatsapp: z.string().min(8, 'WhatsApp number is required'),
  email: z.string().email('Please enter a valid email address'),
  categoryId: z.string().min(1, 'Please select a service'),
  subcategoryId: z.string().optional(),
  areaId: z.string().min(1, 'Please select an area'),
  plumbingIssue: z.string().optional(),
  plumbingLocation: z.string().optional(),
  description: z.string().min(10, 'Please describe what you need (at least 10 characters)'),
  preferredDate: z.string().optional(),
  budgetAwg: z.string().optional(),
  uploadTokenIds: z.array(z.string()).optional(),
  agreeToTerms: z.boolean().refine((val) => val === true, 'You must agree to the terms'),
  // On-call optional fields
  contactPerson: z.string().optional(),
  contactNumberOncall: z.string().optional(),
  accessInstructionsOncall: z.string().optional(),
  mapLinkOncall: z.string().optional(),
  preferredHourlyRateAwg: z.string().optional(),
  maxAuthorizedAmountAwg: z.string().optional(),
  // AC-specific fields (shown when categoryId === 'cat-003')
  numAcUnits: z.string().optional(),
  acDetails: z.string().optional(),
  // Inspection preference — customer must explicitly choose; no default so providers see a real answer
  inspectionAccepted: z.boolean({ required_error: 'Please choose an inspection preference' }),
}).superRefine((data, ctx) => {
  if (data.categoryId === 'cat-003') {
    const n = Number(data.numAcUnits ?? '');
    if (!data.numAcUnits || !Number.isInteger(n) || n < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Number of AC units is required and must be a whole number of at least 1',
        path: ['numAcUnits'],
      });
    }
  }
  if (data.categoryId === 'cat-001') {
    if (!data.plumbingIssue) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Please select the plumbing issue',
        path: ['plumbingIssue'],
      });
    }
    if (!data.plumbingLocation) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Please select where the problem is',
        path: ['plumbingLocation'],
      });
    }
  }
});

type RequestFormData = z.infer<typeof requestSchema>;

// ── PhotoUpload ─────────────────────────────────────────────────────────────
interface UploadedPhoto {
  id: string;
  previewUrl: string;
  objectPath: string;
  uploadTokenId: string;
  uploading: boolean;
  error?: string;
  mimeType?: string; // used to detect video blob URLs for preview
}

const PLUMBING_ISSUES = [
  'Clogged Drain',
  'Drain Cleaning',
  'Toilet Problem',
  'Faucet / Sink',
  'Water Leak',
  'Shower',
  'Pipe Problem',
  'Water Heater',
  'Water Pressure',
  'Other',
];

const PLUMBING_LOCATIONS = [
  'Kitchen',
  'Bathroom',
  'Shower',
  'Laundry area',
  'Outdoor area',
  'Water heater area',
  'Other',
];

function normalizeServiceValue(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function PhotoUpload({
  photos,
  onChange,
}: {
  photos: UploadedPhoto[];
  onChange: (photos: UploadedPhoto[]) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  const uploadFile = async (file: File): Promise<{ objectPath: string; uploadTokenId: string }> => {
    const metaRes = await fetch('/api/storage/uploads/request-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type }),
    });
    if (!metaRes.ok) throw new Error('Failed to get upload URL');
    const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as {
      uploadURL: string; objectPath: string; uploadTokenId: string;
    };
    const uploadRes = await fetch(uploadURL, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    if (!uploadRes.ok) throw new Error('Upload failed');
    return { objectPath, uploadTokenId };
  };

  const handleFiles = async (files: FileList) => {
    const remaining = 10 - photos.length;
    const toProcess = Array.from(files).slice(0, remaining);
    if (toProcess.length === 0) return;

    const newPhotos: UploadedPhoto[] = toProcess.map((file) => ({
      id: Math.random().toString(36).slice(2),
      previewUrl: URL.createObjectURL(file),
      objectPath: '',
      uploadTokenId: '',
      uploading: true,
      mimeType: file.type,
    }));

    const updated = [...photos, ...newPhotos];
    onChange(updated);

    for (let i = 0; i < toProcess.length; i++) {
      const file = toProcess[i];
      const photo = newPhotos[i];
      try {
        const { objectPath, uploadTokenId } = await uploadFile(file);
        const next = updated.map((p) =>
          p.id === photo.id ? { ...p, uploading: false, objectPath, uploadTokenId } : p
        );
        onChange(next);
        updated.splice(0, updated.length, ...next);
      } catch {
        const next = updated.map((p) =>
          p.id === photo.id ? { ...p, uploading: false, error: 'Upload failed' } : p
        );
        onChange(next);
        updated.splice(0, updated.length, ...next);
      }
    }
  };

  const remove = (id: string) => {
    onChange(photos.filter((p) => p.id !== id));
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
        {photos.map((photo) => (
          <div key={photo.id} className="relative aspect-square rounded-xl overflow-hidden bg-muted border-2">
            {photo.mimeType?.startsWith('video/') ? (
              <video src={photo.previewUrl} className="w-full h-full object-cover" muted playsInline />
            ) : (
              <img src={photo.previewUrl} alt="" className="w-full h-full object-cover" />
            )}
            {photo.uploading && (
              <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                <Loader2 className="h-5 w-5 text-white animate-spin" />
              </div>
            )}
            {photo.error && (
              <div className="absolute inset-0 bg-destructive/80 flex items-center justify-center">
                <AlertCircle className="h-5 w-5 text-white" />
              </div>
            )}
            {!photo.uploading && (
              <button
                type="button"
                onClick={() => remove(photo.id)}
                className="absolute top-1.5 right-1.5 w-6 h-6 bg-black/70 rounded-full flex items-center justify-center hover:bg-black active:scale-95"
              >
                <X className="h-3.5 w-3.5 text-white" />
              </button>
            )}
          </div>
        ))}

        {photos.length < 10 && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="aspect-square rounded-xl border-2 border-dashed border-muted-foreground/30 hover:border-primary/50 hover:bg-muted/50 active:scale-95 flex flex-col items-center justify-center gap-1.5 transition-all touch-manipulation"
          >
            <ImagePlus className="h-6 w-6 text-muted-foreground" />
            <span className="text-xs font-medium text-muted-foreground">{t('request.photos.add')}</span>
          </button>
        )}
      </div>

      {/* accept="image/*" without capture lets mobile users choose camera or gallery; video types added for video uploads */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/mp4,video/quicktime,video/webm,video/x-m4v"
        multiple
        className="hidden"
        onChange={(e) => e.target.files && handleFiles(e.target.files)}
      />

      <p className="text-xs text-muted-foreground">{t('request.photos.hint')}</p>
    </div>
  );
}

// ── Main page ───────────────────────────────────────────────────────────────
export default function RequestPage() {
  const { t, lang } = useI18n();
  const search = useSearch();
  // Keep job details out of the URL and analytics query strings.
  const entry = useHistoryState<{ homeDescription?: unknown } | null>();
  useEffect(() => { window.scrollTo(0, 0); }, []);
  const [, navigate] = useLocation();
  const searchParams = new URLSearchParams(search);
  const preferredProviderId = searchParams.get('provider') ?? undefined;
  const preferredProviderName = searchParams.get('providerName') ?? undefined;
  const requestedCategory = searchParams.get('category') ?? undefined;
  const requestedIssue = searchParams.get('issue') ?? undefined;
  const [isUrgent, setIsUrgent] = useState(searchParams.get('priority') === 'urgent');

  const [step, setStep] = useState(1);
  const [timingType, setTimingType] = useState<'standard' | 'on_call'>('standard');
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [submittedRequest, setSubmittedRequest] = useState<{
    requestNumber: string;
    statusToken: string;
  } | null>(null);

  const { data: categories } = useListCategories();
  const { data: areas } = useListAreas();
  const submitRequest = useSubmitRequest();

  const form = useForm<RequestFormData>({
    resolver: zodResolver(requestSchema),
    defaultValues: {
      preferredLanguage: lang,
      categoryId: categories?.find((item) => item.id === requestedCategory)?.id ?? '',
      subcategoryId: '',
      areaId: '',
      description: typeof entry?.homeDescription === 'string' ? entry.homeDescription.slice(0, 250) : '',
      plumbingIssue: '',
      plumbingLocation: '',
      agreeToTerms: false,
      // inspectionAccepted intentionally has no default — customer must choose explicitly
    },
  });

  const selectedCategoryId = form.watch('categoryId');
  const selectedAreaId = form.watch('areaId');
  const description = form.watch('description');
  const inspectionAccepted = form.watch('inspectionAccepted');
  const plumbingIssue = form.watch('plumbingIssue');
  const plumbingLocation = form.watch('plumbingLocation');
  const numAcUnits = form.watch('numAcUnits');
  const selectedCategory = categories?.find((c) => c.id === selectedCategoryId);

  // Step 1 fields that must be valid before advancing
  const AC_CATEGORY_ID = 'cat-003';
  const PLUMBING_CATEGORY_ID = 'cat-001';
  const isAcCategory = selectedCategoryId === AC_CATEGORY_ID;
  const isPlumbingCategory = selectedCategoryId === PLUMBING_CATEGORY_ID || selectedCategory?.slug === 'plumbing';
  const canContinue = Boolean(
    selectedCategoryId &&
    selectedAreaId &&
    description?.trim().length >= 10 &&
    typeof inspectionAccepted === 'boolean' &&
    (!isAcCategory || (Number.isInteger(Number(numAcUnits)) && Number(numAcUnits) >= 1)) &&
    (!isPlumbingCategory || (plumbingIssue && plumbingLocation))
  );

  useEffect(() => {
    if (!categories || !requestedCategory) return;

    const category = categories.find((item) =>
      item.id === requestedCategory || item.slug === requestedCategory || normalizeServiceValue(item.name) === normalizeServiceValue(requestedCategory)
    );

    if (!category) {
      // An old category link (merged on 17 Nov 2026) or a plain word: go to the category that has it now.
      const current = currentCategoryFor(requestedCategory);
      if (current && current !== requestedCategory && categories.some((item) => item.id === current)) {
        const params = new URLSearchParams(search);
        params.set('category', current);
        navigate(`/request?${params.toString()}`, { replace: true });
      }
      return;
    }

    form.setValue('categoryId', category.id, { shouldValidate: true });

    if (requestedIssue && PLUMBING_ISSUES.includes(requestedIssue)) {
      form.setValue('plumbingIssue', requestedIssue, { shouldValidate: true });
      const matchingSubcategory = category.subcategories?.find((item) =>
        normalizeServiceValue(item.name) === normalizeServiceValue(requestedIssue)
      );
      form.setValue('subcategoryId', matchingSubcategory?.id);
    }
  }, [categories, form, requestedCategory, requestedIssue, search, navigate]);

  const step1Fields: Array<keyof RequestFormData> = [
    'categoryId', 'areaId', 'description', 'inspectionAccepted',
    ...(isAcCategory ? ['numAcUnits' as const] : []),
    ...(isPlumbingCategory ? ['plumbingIssue' as const, 'plumbingLocation' as const] : []),
  ];

  const handleNext = async () => {
    const valid = await form.trigger(step1Fields);
    if (valid) setStep(2);
  };

  const onSubmit = async (data: RequestFormData) => {
    // Auto-generate a title the backend requires (min 5 chars)
    const categoryLabel =
      (lang === 'es' ? selectedCategory?.nameEs : selectedCategory?.name) ?? 'Service';
    const contextLines = isPlumbingCategory
      ? [
        `Plumbing issue: ${data.plumbingIssue}`,
        `Problem location: ${data.plumbingLocation}`,
      ]
      : [];
    const descriptionWithContext = contextLines.length > 0
      ? `${contextLines.join('\n')}\n\n${data.description}`
      : data.description;
    const autoTitle = `${categoryLabel}${data.plumbingIssue ? ` – ${data.plumbingIssue}` : ''} – ${data.description.slice(0, 50)}`.slice(0, 120);

    const uploadTokenIds = photos
      .filter((p) => !p.uploading && !p.error && p.uploadTokenId)
      .map((p) => p.uploadTokenId);

    submitRequest.mutate(
      {
        data: {
          ...data,
          description: descriptionWithContext,
          title: autoTitle,
          subcategoryId: data.subcategoryId || undefined,
          address: undefined,
          isFlexibleDate: false,
          isUrgent: isUrgent || timingType === 'on_call',
          hasAccess: false,
          inspectionAccepted: data.inspectionAccepted,
          budgetAwg: data.budgetAwg ? Number(data.budgetAwg) : undefined,
          uploadTokenIds,
          // Pass through preferred provider if customer arrived via a provider's share link
          ...(preferredProviderId ? { preferredProviderId } : {}),
          // AC-specific fields
          ...(isAcCategory ? {
            numAcUnits: data.numAcUnits ? Number(data.numAcUnits) : undefined,
            acDetails: data.acDetails || undefined,
          } : {}),
          // On-call fields
          timingType,
          ...(timingType === 'on_call' ? {
            contactPerson: data.contactPerson || undefined,
            contactNumberOncall: data.contactNumberOncall || undefined,
            accessInstructionsOncall: data.accessInstructionsOncall || undefined,
            mapLinkOncall: data.mapLinkOncall || undefined,
            preferredHourlyRateAwg: data.preferredHourlyRateAwg ? Number(data.preferredHourlyRateAwg) : undefined,
            maxAuthorizedAmountAwg: data.maxAuthorizedAmountAwg ? Number(data.maxAuthorizedAmountAwg) : undefined,
          } : {}),
        } as Parameters<typeof submitRequest.mutate>[0]['data'],
      },
      {
        onSuccess: (response) => {
          setSubmittedRequest({
            requestNumber: response.requestNumber,
            statusToken: response.statusToken,
          });
          saveRequest({
            requestNumber: response.requestNumber,
            statusToken: response.statusToken,
            submittedAt: new Date().toISOString(),
          });
        },
      }
    );
  };

  // The WhatsApp button uses the status API's link: the real Hasi number with the request's
  // link code. The API leaves it out while WhatsApp is not connected, and then no button shows.
  const submittedToken = submittedRequest?.statusToken ?? '';
  const { data: submittedStatus } = useGetRequestStatus(submittedToken, {
    query: { queryKey: getGetRequestStatusQueryKey(submittedToken), enabled: !!submittedToken },
  });
  const whatsappLink = submittedStatus?.whatsappLink || null;

  // ── Success screen ─────────────────────────────────────────────────────
  if (submittedRequest) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Request Submitted | Hasi Aruba" />
        <Header />
        <main className="flex-1 py-12 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-lg">
            <div className="text-center">
              {/* Animated success ring */}
              <div className="relative inline-flex items-center justify-center mb-6">
                <div className="absolute h-24 w-24 rounded-full bg-secondary/10 animate-ping opacity-30" />
                <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-secondary/15">
                  <CheckCircle2 className="h-10 w-10 text-secondary" />
                </div>
              </div>

              <h1 className="font-display text-3xl font-bold mb-3">{t('request.success.title')}</h1>
              <p className="text-muted-foreground mb-6 leading-relaxed">{t('request.success.text')}</p>

              {/* Request number chip */}
              <div className="inline-flex flex-col items-center gap-1 px-6 py-4 bg-muted rounded-2xl mb-8">
                <span className="text-xs text-muted-foreground">{t('request.success.number')}</span>
                <span className="font-mono text-2xl font-bold tracking-wide">{submittedRequest.requestNumber}</span>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Link href={`/status/${submittedRequest.statusToken}`}>
                  <Button size="lg" className="w-full sm:w-auto gap-2">
                    {t('request.success.trackStatus')}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                {whatsappLink && (
                  <a href={whatsappLink} target="_blank" rel="noopener noreferrer">
                    <Button variant="outline" size="lg" className="w-full sm:w-auto gap-2">
                      <MessageCircle className="h-4 w-4" />
                      {t('request.success.whatsapp')}
                    </Button>
                  </a>
                )}
              </div>

              <p className="mt-6 text-xs text-muted-foreground">
                <Link href="/find-request" className="underline hover:text-foreground">
                  {t('lostLink')}
                </Link>
              </p>

              {/* PWA install prompt — shown after a successful submission */}
              <div className="mt-8 text-left">
                <InstallBanner variant="customer" />
              </div>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Form ───────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead
        noIndex
        title="Submit a Maintenance Request | Hasi Aruba"
        description="Describe your maintenance job and receive responses from local professionals in Aruba."
      />
      <Header />
      <main className="flex-1 py-8 sm:py-14">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-xl">

          {/* Preferred provider banner — shown when arriving from a provider's share link */}
          {preferredProviderId && preferredProviderName && (
            <div className="mb-5 flex items-center gap-3 px-4 py-3 rounded-xl bg-secondary/10 border border-secondary/20">
              <div className="flex-shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-secondary/20">
                <svg className="h-4 w-4 text-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              </div>
              <p className="text-sm font-medium text-secondary">
                {t('request.preferredProvider.banner').replace('{name}', preferredProviderName)}
              </p>
            </div>
          )}

          {/* Page heading */}
          <div className="mb-5">
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-3">
              {t('request.title')}
            </h1>
            {/* Trust badges row */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-secondary/10 text-secondary text-sm font-medium">
                <BadgeCheck className="h-4 w-4 shrink-0" />
                {t('request.free')}
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-muted text-muted-foreground text-sm">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                {t('request.takesMinutes')}
              </div>
            </div>
          </div>

          {/* Step indicator */}
          <div className="mb-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground">
                {step === 1 ? t('request.step1.label') : t('request.step2.label')}
              </span>
              <Link
                href="/my-requests"
                className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 whitespace-nowrap"
              >
                {t('myRequests.trackLink')}
              </Link>
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className={`h-2 flex-1 rounded-full transition-all duration-300 ${
                    n <= step ? 'bg-primary' : 'bg-muted'
                  }`}
                />
              ))}
            </div>
          </div>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)}>

              {/* ── STEP 1: Service details ── */}
              {step === 1 && (
                <Card>
                  <CardHeader className="pb-4">
                    <CardTitle>{t('request.step1')}</CardTitle>
                    <CardDescription>{t('request.step1.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">

                    {/* Category */}
                    <FormField
                      control={form.control}
                      name="categoryId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.category')}</FormLabel>
                          {/* The native select can emit an empty value while its options mount.
                              Only an actual selection should replace a service from a link. */}
                          <Select onValueChange={(id) => { if (id) field.onChange(id); }} value={field.value}>
                            <FormControl>
                              <SelectTrigger className="h-12 text-base">
                                <SelectValue placeholder={t('request.category.placeholder')} />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {categories?.map((cat) => (
                                <SelectItem key={cat.id} value={cat.id}>
                                  {lang === 'es' ? cat.nameEs : cat.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormDescription className="text-xs" data-testid="text-category-help">
                            {categoryDescription(field.value, lang) ?? t('request.category.hint')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Plumbing-specific context */}
                    {isPlumbingCategory && (
                      <div className="space-y-4 rounded-xl border border-secondary/20 bg-secondary/5 p-4" data-testid="section-plumbing-request-details">
                        <div>
                          <p className="text-sm font-semibold text-secondary">Plumbing request details</p>
                          <p className="mt-1 text-xs text-muted-foreground">This context is included with your request so local professionals can understand the job faster.</p>
                        </div>
                        <FormField
                          control={form.control}
                          name="plumbingIssue"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>What plumbing problem do you have?</FormLabel>
                              <Select
                                onValueChange={(value) => {
                                  field.onChange(value);
                                  const matchingSubcategory = selectedCategory?.subcategories?.find((item) =>
                                    normalizeServiceValue(item.name) === normalizeServiceValue(value)
                                  );
                                  form.setValue('subcategoryId', matchingSubcategory?.id);
                                }}
                                value={field.value}
                              >
                                <FormControl>
                                  <SelectTrigger className="h-12 text-base" data-testid="select-plumbing-issue">
                                    <SelectValue placeholder="Select the closest issue" />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {PLUMBING_ISSUES.map((issue) => (
                                    <SelectItem key={issue} value={issue}>{issue}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="plumbingLocation"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Where is the problem?</FormLabel>
                              <Select onValueChange={field.onChange} value={field.value}>
                                <FormControl>
                                  <SelectTrigger className="h-12 text-base" data-testid="select-plumbing-location">
                                    <SelectValue placeholder="Select the location" />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {PLUMBING_LOCATIONS.map((location) => (
                                    <SelectItem key={location} value={location}>{location}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <button
                          type="button"
                          onClick={() => setIsUrgent((current) => !current)}
                          className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                            isUrgent ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-background hover:border-primary/40'
                          }`}
                          data-testid="button-toggle-urgent-request"
                        >
                          <AlertCircle className={`mt-0.5 h-4 w-4 shrink-0 ${isUrgent ? 'text-destructive' : 'text-muted-foreground'}`} />
                          <span>
                            <span className="block text-sm font-semibold">Mark this as an urgent plumbing request</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">Available professionals can identify it as a priority. Response times are not guaranteed.</span>
                          </span>
                        </button>
                      </div>
                    )}

                    {/* AC-specific fields */}
                    {isAcCategory && (
                      <div className="space-y-4 rounded-xl border border-blue-200 bg-blue-50/50 p-4">
                        <p className="text-sm font-semibold text-blue-800">
                          {lang === 'es' ? '❄️ Detalles del aire acondicionado' : '❄️ Air conditioning details'}
                        </p>
                        <div className="space-y-3">
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium">
                              {t('request.ac.numUnits')} <span className="text-destructive">*</span>
                            </label>
                            <input
                              type="number"
                              min="1"
                              value={form.watch('numAcUnits') ?? ''}
                              onChange={e => form.setValue('numAcUnits', e.target.value, { shouldValidate: true })}
                              placeholder="1"
                              className="flex h-10 w-full max-w-[120px] rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                            />
                            {form.formState.errors.numAcUnits && (
                              <p className="text-xs text-destructive">{form.formState.errors.numAcUnits.message}</p>
                            )}
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium">
                              {t('request.ac.brand')} <span className="text-muted-foreground text-xs">({lang === 'es' ? 'opcional' : 'optional'})</span>
                            </label>
                            <input
                              type="text"
                              value={form.watch('acDetails') ?? ''}
                              onChange={e => form.setValue('acDetails', e.target.value)}
                              placeholder={lang === 'es' ? 'Ej. LG, Midea, Carrier' : 'e.g. LG, Midea, Carrier'}
                              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Area */}
                    <FormField
                      control={form.control}
                      name="areaId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.area')}</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger className="h-12 text-base">
                                <SelectValue placeholder={t('request.area.placeholder')} />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {areas?.map((area) => (
                                <SelectItem key={area.id} value={area.id}>
                                  {lang === 'es' ? area.nameEs : area.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Description */}
                    <FormField
                      control={form.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.description')}</FormLabel>
                          <FormControl>
                            <Textarea
                              {...field}
                              rows={4}
                              placeholder={t('request.description.placeholder')}
                              className="resize-none text-base"
                            />
                          </FormControl>
                          <FormDescription className="text-xs">
                            {t('request.description.helper')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* ── Inspection preference ── */}
                    <div className="space-y-2">
                      <p className="text-sm font-medium">{t('request.inspection')}</p>
                      <p className="text-xs text-muted-foreground">{t('request.inspection.hint')}</p>
                      <div className="grid grid-cols-2 gap-2">
                        {([true, false] as const).map((val) => {
                          const current = form.watch('inspectionAccepted');
                          const selected = current === val;
                          return (
                            <button
                              key={String(val)}
                              type="button"
                              onClick={() => form.setValue('inspectionAccepted', val, { shouldValidate: true })}
                              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-all ${
                                selected
                                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                  : 'border-border hover:border-primary/40'
                              }`}
                            >
                              <span className="text-sm font-semibold">
                                {val
                                  ? '✓ ' + t('request.inspection.yes')
                                  : '✗ ' + t('request.inspection.no')}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {form.formState.errors.inspectionAccepted && (
                        <p className="text-xs text-destructive">{form.formState.errors.inspectionAccepted.message}</p>
                      )}
                    </div>

                    {/* ── Timing type ── */}
                    <div className="space-y-2">
                      <p className="text-sm font-medium">
                        {lang === 'es' ? 'Tipo de servicio' : 'Service type'}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {(['standard', 'on_call'] as const).map((type) => (
                          <button
                            key={type}
                            type="button"
                            onClick={() => setTimingType(type)}
                            className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-all ${
                              timingType === type
                                ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                : 'border-border hover:border-primary/40'
                            }`}
                          >
                            <span className="text-sm font-semibold">
                              {type === 'standard'
                                ? (lang === 'es' ? '📋 Estándar' : '📋 Standard')
                                : (lang === 'es' ? '⚡ On-Call (urgente)' : '⚡ On-Call (urgent)')}
                            </span>
                            <span className="text-xs text-muted-foreground leading-snug">
                              {type === 'standard'
                                ? (lang === 'es' ? 'Recibe cotizaciones y elige un proveedor' : 'Receive quotes and choose a provider')
                                : (lang === 'es' ? 'Un proveedor llega ahora o lo antes posible' : 'A provider comes now or ASAP')}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* ── On-call fields ── */}
                    {timingType === 'on_call' && (
                      <div className="space-y-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
                        <p className="text-sm font-semibold text-primary">
                          {lang === 'es' ? 'Detalles de on-call' : 'On-call details'}
                        </p>
                        <div className="space-y-3">
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium">
                              {lang === 'es' ? 'Persona de contacto en sitio' : 'On-site contact person'} <span className="text-muted-foreground text-xs">({lang === 'es' ? 'opcional' : 'optional'})</span>
                            </label>
                            <input
                              type="text"
                              value={form.watch('contactPerson') ?? ''}
                              onChange={(e) => form.setValue('contactPerson', e.target.value)}
                              placeholder={lang === 'es' ? 'Ej. Juan Pérez' : 'e.g. John Smith'}
                              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium">
                              {lang === 'es' ? 'Teléfono de contacto' : 'Contact phone'}  <span className="text-muted-foreground text-xs">({lang === 'es' ? 'opcional' : 'optional'})</span>
                            </label>
                            <PhoneInput
                              value={form.watch('contactNumberOncall') ?? ''}
                              onChange={(v) => form.setValue('contactNumberOncall', v)}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium">
                              {lang === 'es' ? 'Instrucciones de acceso' : 'Access instructions'} <span className="text-muted-foreground text-xs">({lang === 'es' ? 'opcional' : 'optional'})</span>
                            </label>
                            <textarea
                              value={form.watch('accessInstructionsOncall') ?? ''}
                              onChange={(e) => form.setValue('accessInstructionsOncall', e.target.value)}
                              rows={2}
                              placeholder={lang === 'es' ? 'Código de portón, llave debajo de...' : 'Gate code, key under...'}
                              className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-none"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium">
                              {lang === 'es' ? 'Enlace de mapa' : 'Map link'} <span className="text-muted-foreground text-xs">({lang === 'es' ? 'opcional' : 'optional'})</span>
                            </label>
                            <input
                              type="url"
                              value={form.watch('mapLinkOncall') ?? ''}
                              onChange={(e) => form.setValue('mapLinkOncall', e.target.value)}
                              placeholder="https://maps.google.com/..."
                              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                              <label className="text-sm font-medium">
                                {lang === 'es' ? 'Tarifa/hora preferida (AWG)' : 'Preferred hourly rate (AWG)'} <span className="text-muted-foreground text-xs">{lang === 'es' ? '(opcional)' : '(optional)'}</span>
                              </label>
                              <input
                                type="number"
                                min="0"
                                value={form.watch('preferredHourlyRateAwg') ?? ''}
                                onChange={(e) => form.setValue('preferredHourlyRateAwg', e.target.value)}
                                placeholder="75"
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                              />
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-sm font-medium">
                                {lang === 'es' ? 'Monto máx. autorizado (AWG)' : 'Max authorized amount (AWG)'} <span className="text-muted-foreground text-xs">{lang === 'es' ? '(opcional)' : '(optional)'}</span>
                              </label>
                              <input
                                type="number"
                                min="0"
                                value={form.watch('maxAuthorizedAmountAwg') ?? ''}
                                onChange={(e) => form.setValue('maxAuthorizedAmountAwg', e.target.value)}
                                placeholder="500"
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Photos (optional) */}
                    <div className="space-y-2">
                      <p className="text-sm font-medium">{t('request.photos')}</p>
                      <PhotoUpload photos={photos} onChange={setPhotos} />
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* ── STEP 2: Contact info ── */}
              {step === 2 && (
                <Card>
                  <CardHeader className="pb-4">
                    <CardTitle>{t('request.step2')}</CardTitle>
                    <CardDescription>{t('request.step2.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">

                    {/* First name */}
                    <FormField
                      control={form.control}
                      name="fullName"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.firstName')}</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              placeholder="Juan"
                              autoComplete="given-name"
                              className="h-12 text-base"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* WhatsApp */}
                    <FormField
                      control={form.control}
                      name="whatsapp"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.whatsapp')}</FormLabel>
                          <FormControl>
                            <PhoneInput
                              value={field.value}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              className="h-12 text-base"
                            />
                          </FormControl>
                          <FormDescription className="text-xs">
                            {t('request.whatsapp.helper')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Email */}
                    <FormField
                      control={form.control}
                      name="email"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.email')}</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type="email"
                              placeholder="email@example.com"
                              autoComplete="email"
                              inputMode="email"
                              className="h-12 text-base"
                            />
                          </FormControl>
                          <FormDescription className="text-xs">
                            {t('request.email.hint')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Preferred date (optional) */}
                    <FormField
                      control={form.control}
                      name="preferredDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.preferredDate')}</FormLabel>
                          <FormControl>
                            <Input {...field} type="date" className="h-12 text-base" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Budget (optional) */}
                    <FormField
                      control={form.control}
                      name="budgetAwg"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.budget')}</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type="number"
                              min="0"
                              placeholder="500"
                              inputMode="numeric"
                              className="h-12 text-base"
                            />
                          </FormControl>
                          <FormDescription className="text-xs">
                            {t('request.budget.hint')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Terms */}
                    <FormField
                      control={form.control}
                      name="agreeToTerms"
                      render={({ field }) => (
                        <FormItem className="flex items-start space-x-3 space-y-0 rounded-xl border bg-muted/30 p-4">
                          <FormControl>
                            <Checkbox
                              checked={field.value}
                              onCheckedChange={field.onChange}
                              className="mt-0.5"
                            />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel className="font-normal text-sm leading-snug">
                              {t('request.agreeTerms')}{' '}
                              <Link href="/terms" className="text-primary underline">
                                {t('request.terms.link')}
                              </Link>{' '}
                              {t('request.agreeTerms.and')}{' '}
                              <Link href="/privacy" className="text-primary underline">
                                {t('request.privacy.link')}
                              </Link>
                            </FormLabel>
                            <FormMessage />
                          </div>
                        </FormItem>
                      )}
                    />

                    {submitRequest.isError && (
                      <div className="flex items-center gap-2 p-3 rounded-xl bg-destructive/10 text-destructive text-sm">
                        <AlertCircle className="h-4 w-4 flex-shrink-0" />
                        {t('request.error.generic')}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Navigation */}
              <div className="mt-4 flex gap-3">
                {step === 2 && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStep(1)}
                    className="gap-2 h-12"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    {t('common.back')}
                  </Button>
                )}

                {step === 1 ? (
                  <Button type="button" onClick={handleNext} disabled={!canContinue} className="ml-auto gap-2 h-12 px-6" data-testid="button-request-next">
                    {t('common.next')}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    className="ml-auto min-w-[160px] h-12"
                    disabled={submitRequest.isPending || photos.some((p) => p.uploading)}
                  >
                    {submitRequest.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        {t('common.loading')}
                      </>
                    ) : (
                      t('request.submit')
                    )}
                  </Button>
                )}
              </div>
            </form>
          </Form>
        </div>
      </main>
      <Footer />
    </div>
  );
}
