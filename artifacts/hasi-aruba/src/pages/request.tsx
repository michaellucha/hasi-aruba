import { useState } from 'react';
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
import { ArrowRight, ArrowLeft, CheckCircle2, MessageCircle } from 'lucide-react';
import { Link, useLocation } from 'wouter';

const requestSchema = z.object({
  preferredLanguage: z.string().optional(),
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
  mediaUrls: z.array(z.string()).optional(),
  agreeToTerms: z.boolean().refine((val) => val === true, 'You must agree to the terms'),
});

type RequestFormData = z.infer<typeof requestSchema>;

export default function RequestPage() {
  const { t, lang } = useI18n();
  const [, setLocation] = useLocation();
  const [step, setStep] = useState(1);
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

  const onSubmit = async (data: RequestFormData) => {
    const payload = {
      ...data,
      budgetAwg: data.budgetAwg ? Number(data.budgetAwg) : undefined,
      mediaUrls: data.mediaUrls || [],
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

  if (submittedRequest) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 py-12 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-2xl">
            <Card className="border-2">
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
                  <Button variant="outline" className="w-full sm:w-auto gap-2">
                    <MessageCircle className="h-4 w-4" />
                    {t('request.success.whatsapp')}
                  </Button>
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
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-4">{t('request.title')}</h1>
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
              {step === 1 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step1')}</CardTitle>
                    <CardDescription>We'll use this to send you updates</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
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
                            <Input {...field} placeholder="+297 5XX XXXX" />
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

              {step === 2 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step2')}</CardTitle>
                    <CardDescription>Help us match you with the right providers</CardDescription>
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
                                <SelectValue placeholder="Select a category" />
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
                                  <SelectValue placeholder="Select a subcategory" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {selectedCategory.subcategories.map((sub) => (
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
                                <SelectValue placeholder="Select your area" />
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
                            <Input {...field} placeholder="e.g., Fix leaking kitchen faucet" />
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
                              placeholder="Provide as much detail as possible..."
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </CardContent>
                </Card>
              )}

              {step === 3 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step3')}</CardTitle>
                    <CardDescription>When and how should providers reach you?</CardDescription>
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
                        <FormItem className="flex items-start space-x-3 space-y-0">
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
                        <FormItem className="flex items-start space-x-3 space-y-0">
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
                        <FormItem className="flex items-start space-x-3 space-y-0">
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
                        <FormItem className="flex items-start space-x-3 space-y-0">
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

              {step === 4 && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('request.step4')}</CardTitle>
                    <CardDescription>Optional but helps providers give accurate quotes</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <FormField
                      control={form.control}
                      name="budgetAwg"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('request.budget')}</FormLabel>
                          <FormControl>
                            <Input {...field} type="number" placeholder="500" />
                          </FormControl>
                          <FormDescription>This helps us find providers in your range</FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="agreeToTerms"
                      render={({ field }) => (
                        <FormItem className="flex items-start space-x-3 space-y-0">
                          <FormControl>
                            <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>{t('request.agreeTerms')}</FormLabel>
                          </div>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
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
                    onClick={() => setStep(step + 1)}
                    className="ml-auto gap-2"
                  >
                    {t('common.next')}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    className="ml-auto"
                    disabled={submitRequest.isPending}
                  >
                    {submitRequest.isPending ? t('common.loading') : t('request.submit')}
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
