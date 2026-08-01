import { useState, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories, useListAreas, useSubmitRequest } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowRight, ArrowLeft, CheckCircle2, MessageCircle, ImagePlus, X, Loader2, AlertCircle, BadgeCheck } from 'lucide-react';
import { Link } from 'wouter';
import { saveRequest } from '@/hooks/useRequestHistory';

// ── Schema ─────────────────────────────────────────────────────────────────
const requestSchema = z.object({
  preferredLanguage: z.string().default('en'),
  // title is auto-generated before submit — not shown to the user
  fullName: z.string().min(1, 'First name is required'),
  whatsapp: z.string().min(7, 'WhatsApp number is required'),
  email: z.string().email('Please enter a valid email address'),
  categoryId: z.string().min(1, 'Please select a service'),
  areaId: z.string().min(1, 'Please select an area'),
  description: z.string().min(10, 'Please describe what you need (at least 10 characters)'),
  preferredDate: z.string().optional(),
  budgetAwg: z.string().optional(),
  uploadTokenIds: z.array(z.string()).optional(),
  agreeToTerms: z.boolean().refine((val) => val === true, 'You must agree to the terms'),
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
    const remaining = 5 - photos.length;
    const toProcess = Array.from(files).slice(0, remaining);
    if (toProcess.length === 0) return;

    const newPhotos: UploadedPhoto[] = toProcess.map((file) => ({
      id: Math.random().toString(36).slice(2),
      previewUrl: URL.createObjectURL(file),
      objectPath: '',
      uploadTokenId: '',
      uploading: true,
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
          <div key={photo.id} className="relative aspect-square rounded-lg overflow-hidden bg-muted border">
            <img src={photo.previewUrl} alt="" className="w-full h-full object-cover" />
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
                className="absolute top-1 right-1 w-5 h-5 bg-black/70 rounded-full flex items-center justify-center hover:bg-black"
              >
                <X className="h-3 w-3 text-white" />
              </button>
            )}
          </div>
        ))}

        {photos.length < 5 && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="aspect-square rounded-lg border-2 border-dashed border-muted-foreground/30 hover:border-primary/50 hover:bg-muted/50 flex flex-col items-center justify-center gap-1 transition-colors"
          >
            <ImagePlus className="h-5 w-5 text-muted-foreground" />
            <span className="text-xs text-muted-foreground">{t('request.photos.add')}</span>
          </button>
        )}
      </div>

      {/* accept="image/*" capture="environment" lets mobile users open camera or gallery */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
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
  const [step, setStep] = useState(1);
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
      agreeToTerms: false,
    },
  });

  const selectedCategoryId = form.watch('categoryId');
  const selectedCategory = categories?.find((c) => c.id === selectedCategoryId);

  // Step 1 fields that must be valid before advancing
  const step1Fields: Array<keyof RequestFormData> = ['categoryId', 'areaId', 'description'];

  const handleNext = async () => {
    const valid = await form.trigger(step1Fields);
    if (valid) setStep(2);
  };

  const onSubmit = async (data: RequestFormData) => {
    // Auto-generate a title the backend requires (min 5 chars)
    const categoryLabel =
      (lang === 'es' ? selectedCategory?.nameEs : selectedCategory?.name) ?? 'Service';
    const autoTitle = `${categoryLabel} – ${data.description.slice(0, 50)}`.slice(0, 120);

    const uploadTokenIds = photos
      .filter((p) => !p.uploading && !p.error && p.uploadTokenId)
      .map((p) => p.uploadTokenId);

    submitRequest.mutate(
      {
        data: {
          ...data,
          title: autoTitle,
          // removed fields default to safe values
          subcategoryId: undefined,
          address: undefined,
          isFlexibleDate: false,
          isUrgent: false,
          hasAccess: false,
          inspectionAccepted: false,
          budgetAwg: data.budgetAwg ? Number(data.budgetAwg) : undefined,
          uploadTokenIds,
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

  const hasiWhatsapp = '+2975000000';

  // ── Success screen ─────────────────────────────────────────────────────
  if (submittedRequest) {
    const whatsappMsg = encodeURIComponent(
      `Hi Hasi Aruba, I have a question about my request ${submittedRequest.requestNumber}`
    );
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 py-12 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-2xl">
            <Card className="border-2 border-secondary/30">
              <CardContent className="p-8 sm:p-12 text-center">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-secondary/10 mb-6">
                  <CheckCircle2 className="h-8 w-8 text-secondary" />
                </div>
                <h1 className="font-display text-3xl font-bold mb-4">{t('request.success.title')}</h1>
                <div className="mb-6">
                  <p className="text-sm text-muted-foreground mb-2">{t('request.success.number')}</p>
                  <div className="inline-block px-4 py-2 bg-muted rounded-lg font-mono text-lg font-semibold">
                    {submittedRequest.requestNumber}
                  </div>
                </div>
                <p className="text-muted-foreground mb-8">{t('request.success.text')}</p>
                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                  <Link href={`/status/${submittedRequest.statusToken}`}>
                    <Button variant="default" className="w-full sm:w-auto">
                      {t('request.success.trackStatus')}
                    </Button>
                  </Link>
                  <a
                    href={`https://wa.me/${hasiWhatsapp.replace(/\D/g, '')}?text=${whatsappMsg}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Button variant="outline" className="w-full sm:w-auto gap-2">
                      <MessageCircle className="h-4 w-4" />
                      {t('request.success.whatsapp')}
                    </Button>
                  </a>
                </div>
                <p className="mt-6 text-xs text-muted-foreground">
                  <Link href="/find-request" className="underline hover:text-foreground">
                    {t('lostLink')}
                  </Link>
                </p>
              </CardContent>
            </Card>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Form ───────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-10 sm:py-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-xl">

          {/* Page heading */}
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-3xl sm:text-4xl font-bold mb-1">
                {t('request.title')}
              </h1>
              {/* "It's free" trust badge */}
              <div className="inline-flex items-center gap-1.5 mt-2 px-3 py-1 rounded-full bg-secondary/10 text-secondary text-sm font-medium">
                <BadgeCheck className="h-4 w-4 shrink-0" />
                {t('request.free')}
              </div>
            </div>
            <Link
              href="/my-requests"
              className="shrink-0 text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 mt-1 whitespace-nowrap"
            >
              {t('myRequests.trackLink')}
            </Link>
          </div>

          {/* Step indicator */}
          <div className="flex items-center gap-2 mb-6">
            {[1, 2].map((n) => (
              <div
                key={n}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  n <= step ? 'bg-primary' : 'bg-muted'
                }`}
              />
            ))}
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
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger>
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
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Area */}
                    <FormField
                      control={form.control}
                      name="areaId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.area')}</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger>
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
                              className="resize-none"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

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
                            <Input {...field} placeholder="Juan" autoComplete="given-name" />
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
                            <Input
                              {...field}
                              placeholder="+297 5XX XXXX"
                              type="tel"
                              autoComplete="tel"
                              inputMode="tel"
                            />
                          </FormControl>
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
                            <Input {...field} type="date" />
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
                        <FormItem className="flex items-start space-x-3 space-y-0 rounded-lg border p-4">
                          <FormControl>
                            <Checkbox
                              checked={field.value}
                              onCheckedChange={field.onChange}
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
                      <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
                        <AlertCircle className="h-4 w-4 flex-shrink-0" />
                        {t('request.error.generic')}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Navigation */}
              <div className="mt-5 flex gap-3">
                {step === 2 && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStep(1)}
                    className="gap-2"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    {t('common.back')}
                  </Button>
                )}

                {step === 1 ? (
                  <Button type="button" onClick={handleNext} className="ml-auto gap-2">
                    {t('common.next')}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    className="ml-auto min-w-[140px]"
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
