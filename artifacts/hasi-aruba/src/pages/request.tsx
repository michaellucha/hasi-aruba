import { useState, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories, useListAreas, useSubmitRequest } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowRight, ArrowLeft, CheckCircle2, MessageCircle, ImagePlus, X, Loader2, AlertCircle } from 'lucide-react';
import { Link } from 'wouter';

const requestSchema = z.object({
  preferredLanguage: z.string().default('en'),
  fullName: z.string().min(2, 'Name is required'),
  whatsapp: z.string().min(7, 'WhatsApp number is required'),
  email: z.string().email('Valid email is required'),
  categoryId: z.string().min(1, 'Please select a category'),
  subcategoryId: z.string().optional(),
  areaId: z.string().min(1, 'Please select an area'),
  address: z.string().optional(),
  title: z.string().min(5, 'Please provide a brief title'),
  description: z.string().min(20, 'Please provide more details'),
  preferredDate: z.string().optional(),
  isFlexibleDate: z.boolean().default(false),
  isUrgent: z.boolean().default(false),
  hasAccess: z.boolean().default(false),
  inspectionAccepted: z.boolean().default(false),
  budgetAwg: z.string().optional(),
  uploadTokenIds: z.array(z.string()).optional(),
  agreeToTerms: z.boolean().refine((val) => val === true, 'You must agree to the terms'),
});

type RequestFormData = z.infer<typeof requestSchema>;

interface UploadedPhoto {
  id: string;
  previewUrl: string;
  objectPath: string;
  uploadTokenId: string; // server-issued token for validation on submit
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
    // Step 1: get presigned URL and server-issued upload token
    const metaRes = await fetch('/api/storage/uploads/request-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type }),
    });
    if (!metaRes.ok) throw new Error('Failed to get upload URL');
    const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as {
      uploadURL: string; objectPath: string; uploadTokenId: string;
    };

    // Step 2: PUT file directly to GCS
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
            <img
              src={photo.previewUrl}
              alt=""
              className="w-full h-full object-cover"
            />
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

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => e.target.files && handleFiles(e.target.files)}
      />

      <p className="text-xs text-muted-foreground">{t('request.photos.hint')}</p>
    </div>
  );
}

export default function RequestPage() {
  const { t, lang } = useI18n();
  const [step, setStep] = useState(1);
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [submittedRequest, setSubmittedRequest] = useState<{ requestNumber: string; statusToken: string } | null>(null);

  const { data: categories } = useListCategories();
  const { data: areas } = useListAreas();
  const submitRequest = useSubmitRequest();

  const form = useForm<RequestFormData>({
    resolver: zodResolver(requestSchema),
    defaultValues: {
      preferredLanguage: lang,
      isFlexibleDate: false,
      isUrgent: false,
      hasAccess: false,
      inspectionAccepted: false,
      agreeToTerms: false,
    },
  });

  const selectedCategoryId = form.watch('categoryId');
  const selectedCategory = categories?.find((c) => c.id === selectedCategoryId);

  // Fields that must be valid before advancing to the next step
  const stepFields: Record<number, Array<keyof RequestFormData>> = {
    1: ['fullName', 'whatsapp', 'email'],
    2: ['categoryId', 'areaId', 'title', 'description'],
    3: [], // all optional
  };

  const handleNext = async () => {
    const fields = stepFields[step] ?? [];
    const valid = fields.length === 0 || await form.trigger(fields);
    if (valid) setStep(step + 1);
  };

  const onSubmit = async (data: RequestFormData) => {
    // Only include photos with server-issued upload tokens
    const uploadTokenIds = photos
      .filter((p) => !p.uploading && !p.error && p.uploadTokenId)
      .map((p) => p.uploadTokenId);

    const payload = {
      ...data,
      budgetAwg: data.budgetAwg ? Number(data.budgetAwg) : undefined,
      uploadTokenIds,
    };

    submitRequest.mutate(
      { data: payload },
      {
        onSuccess: (response) => {
          setSubmittedRequest({
            requestNumber: response.requestNumber,
            statusToken: response.statusToken,
          });
        },
      }
    );
  };

  const hasiWhatsapp = '+2975000000';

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
              </CardContent>
            </Card>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const totalSteps = 4;

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
          <div className="mb-8">
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-2">{t('request.title')}</h1>
            <p className="text-muted-foreground mb-4">
              {t('request.step' + step)}
              {' '}
              <span className="text-sm text-muted-foreground/60">({step}/{totalSteps})</span>
            </p>
            <div className="flex items-center gap-2">
              {Array.from({ length: totalSteps }).map((_, i) => (
                <div
                  key={i}
                  className={`h-2 flex-1 rounded-full transition-colors ${
                    i + 1 <= step ? 'bg-primary' : 'bg-muted'
                  }`}
                />
              ))}
            </div>
          </div>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)}>
              {/* ── STEP 1: Contact ── */}
              {step === 1 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step1')}</CardTitle>
                    <CardDescription>{t('request.step1.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <FormField
                      control={form.control}
                      name="preferredLanguage"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.preferredLanguage')}</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="en">English</SelectItem>
                              <SelectItem value="es">Español</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="fullName"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.fullName')}</FormLabel>
                          <FormControl>
                            <Input {...field} placeholder="Juan Perez" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="whatsapp"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.whatsapp')}</FormLabel>
                          <FormControl>
                            <Input {...field} placeholder="+297 5XX XXXX" type="tel" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="email"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.email')}</FormLabel>
                          <FormControl>
                            <Input {...field} type="email" placeholder="email@example.com" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </CardContent>
                </Card>
              )}

              {/* ── STEP 2: Service Details ── */}
              {step === 2 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step2')}</CardTitle>
                    <CardDescription>{t('request.step2.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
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
                              {categories?.map((category) => (
                                <SelectItem key={category.id} value={category.id}>
                                  {lang === 'es' ? category.nameEs : category.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {selectedCategory?.subcategories && selectedCategory.subcategories.length > 0 && (
                      <FormField
                        control={form.control}
                        name="subcategoryId"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t('request.subcategory')}</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value}>
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder={t('request.subcategory.placeholder')} />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {(selectedCategory.subcategories ?? []).map((sub) => (
                                  <SelectItem key={sub.id} value={sub.id}>
                                    {lang === 'es' ? sub.nameEs : sub.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    )}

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

                    <FormField
                      control={form.control}
                      name="title"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.title.label')}</FormLabel>
                          <FormControl>
                            <Input {...field} placeholder={t('request.title.placeholder')} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.description')}</FormLabel>
                          <FormControl>
                            <Textarea
                              {...field}
                              rows={5}
                              placeholder={t('request.description.placeholder')}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </CardContent>
                </Card>
              )}

              {/* ── STEP 3: Scheduling ── */}
              {step === 3 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step3')}</CardTitle>
                    <CardDescription>{t('request.step3.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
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

                    <FormField
                      control={form.control}
                      name="isFlexibleDate"
                      render={({ field }) => (
                        <FormItem className="flex items-start space-x-3 space-y-0 rounded-lg border p-4">
                          <FormControl>
                            <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>{t('request.flexibleDate')}</FormLabel>
                          </div>
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="isUrgent"
                      render={({ field }) => (
                        <FormItem className="flex items-start space-x-3 space-y-0 rounded-lg border p-4">
                          <FormControl>
                            <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>{t('request.urgent')}</FormLabel>
                          </div>
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="hasAccess"
                      render={({ field }) => (
                        <FormItem className="flex items-start space-x-3 space-y-0 rounded-lg border p-4">
                          <FormControl>
                            <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>{t('request.hasAccess')}</FormLabel>
                          </div>
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="inspectionAccepted"
                      render={({ field }) => (
                        <FormItem className="flex items-start space-x-3 space-y-0 rounded-lg border p-4">
                          <FormControl>
                            <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>{t('request.inspectionAccepted')}</FormLabel>
                          </div>
                        </FormItem>
                      )}
                    />
                  </CardContent>
                </Card>
              )}

              {/* ── STEP 4: Photos & Budget ── */}
              {step === 4 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step4')}</CardTitle>
                    <CardDescription>{t('request.step4.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    {/* Photos */}
                    <div className="space-y-2">
                      <p className="text-sm font-medium">{t('request.photos')}</p>
                      <PhotoUpload photos={photos} onChange={setPhotos} />
                    </div>

                    {/* Budget */}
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
                            />
                          </FormControl>
                          <FormDescription>{t('request.budget.hint')}</FormDescription>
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
                            <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>
                              {t('request.agreeTerms')}{' '}
                              <Link href="/terms" className="text-primary underline">
                                {t('request.terms.link')}
                              </Link>{' '}
                              {t('request.agreeTerms.and')}{' '}
                              <Link href="/privacy" className="text-primary underline">
                                {t('request.privacy.link')}
                              </Link>
                            </FormLabel>
                          </div>
                          <FormMessage />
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

              <div className="mt-6 flex gap-3">
                {step > 1 && (
                  <Button type="button" variant="outline" onClick={() => setStep(step - 1)} className="gap-2">
                    <ArrowLeft className="h-4 w-4" />
                    {t('common.back')}
                  </Button>
                )}
                {step < totalSteps ? (
                  <Button
                    type="button"
                    onClick={handleNext}
                    className="ml-auto gap-2"
                  >
                    {t('common.next')}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    className="ml-auto"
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
