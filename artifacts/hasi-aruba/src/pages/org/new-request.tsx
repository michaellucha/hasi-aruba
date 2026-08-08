/**
 * /org/requests/new — multi-step new request form for org users.
 * Calls POST /api/org/assignments on submit.
 *
 * POST /api/org/assignments accepts:
 *   propertyName (required), title (required), description (required),
 *   categoryId, areaId, priority, requestedCompletionDate, appointmentDatetime,
 *   mapLink, locationNote (≤150 chars), numAcUnits (required for cat-003, integer ≥1),
 *   acDetails (optional, for cat-003)
 *
 * Fields NOT accepted by the API are excluded from the payload.
 */
import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Loader2, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { useListCategories } from '@workspace/api-client-react';
import { format } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgProperty {
  id: string;
  name: string;
  /** API returns 'address' (not 'addressLine') */
  address: string | null;
}

const schema = z.object({
  /** ID of a saved property — used to resolve propertyName */
  propertyId: z.string().optional(),
  /** Free-text property name (used when no propertyId is selected) */
  propertyName: z.string().optional(),
  categoryId: z.string().optional(),
  title: z.string().min(3, 'Title is required (min 3 characters)'),
  description: z.string().min(10, 'Please describe the work needed (min 10 characters)'),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  requestedCompletionDate: z.string().optional(),
  locationNote: z.string().max(150, 'Location note must be 150 characters or less').optional(),
  /** Required for Air Conditioning category (cat-003) */
  numAcUnits: z.string().optional(),
  acDetails: z.string().optional(),
});

type FormData = z.infer<typeof schema>;

const PRIORITIES = [
  { value: 'low', label: 'Low — within a few weeks' },
  { value: 'normal', label: 'Normal — within a week' },
  { value: 'high', label: 'High — within a few days' },
  { value: 'urgent', label: 'Urgent — as soon as possible' },
];

const AC_CATEGORY_ID = 'cat-003';

export default function OrgNewRequestPage() {
  const { token } = useOrgAuth();
  const [, setLocation] = useLocation();
  const { data: categories } = useListCategories();

  const [properties, setProperties] = useState<OrgProperty[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<string | null>(null); // assignment ID on success
  const [serverError, setServerError] = useState<string | null>(null);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const form = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { priority: 'normal' },
  });

  const categoryId = useWatch({ control: form.control, name: 'categoryId' });
  const isAcCategory = categoryId === AC_CATEGORY_ID;

  useEffect(() => {
    if (!token) return;
    fetch(`${API}/api/org/properties`, { headers: authHeaders })
      .then(r => r.ok ? r.json() : [])
      .then((data: unknown) => setProperties(Array.isArray(data) ? data as OrgProperty[] : []));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const onSubmit = async (data: FormData) => {
    setServerError(null);

    // Validate AC-specific required field
    if (isAcCategory) {
      const units = parseInt(data.numAcUnits ?? '', 10);
      if (!data.numAcUnits || !Number.isInteger(units) || units < 1) {
        form.setError('numAcUnits', { message: 'Number of AC units is required (positive whole number)' });
        return;
      }
    }

    setSubmitting(true);
    try {
      // Resolve property name: saved property takes precedence over free text
      let propertyName = (data.propertyName ?? '').trim();
      if (data.propertyId) {
        const found = properties.find(p => p.id === data.propertyId);
        if (found) propertyName = found.name;
      }
      // propertyName is required by the API — fall back to 'General' if blank
      if (!propertyName) propertyName = 'General';

      // Build payload with only the fields the API handler accepts
      const payload: Record<string, unknown> = {
        propertyName,
        title: data.title,
        description: data.description,
        categoryId: data.categoryId || undefined,
        priority: data.priority,
        requestedCompletionDate: data.requestedCompletionDate || undefined,
        locationNote: data.locationNote?.trim() || undefined,
      };

      // AC-specific fields (required for cat-003, ignored otherwise)
      if (isAcCategory && data.numAcUnits) {
        payload.numAcUnits = parseInt(data.numAcUnits, 10);
        if (data.acDetails?.trim()) payload.acDetails = data.acDetails.trim();
      }

      const res = await fetch(`${API}/api/org/assignments`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json() as { id?: string; error?: string };
      if (!res.ok) {
        setServerError(json.error ?? 'Submission failed');
        return;
      }
      setDone(json.id!);
    } catch {
      setServerError('Connection error — please try again');
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <OrgLayout title="Request Submitted">
        <div className="container mx-auto px-4 max-w-md py-12">
          <Card>
            <CardContent className="py-10 text-center">
              <CheckCircle2 className="h-12 w-12 mx-auto mb-4" style={{ color: '#10A6A6' }} />
              <h2 className="font-display text-xl font-bold mb-2" style={{ color: '#062B4F' }}>
                Request submitted!
              </h2>
              <p className="text-sm text-muted-foreground mb-6">
                Your request has been received. You'll be notified as it progresses.
              </p>
              <div className="flex flex-col gap-2">
                <Button
                  className="w-full"
                  style={{ background: '#10A6A6' }}
                  onClick={() => setLocation(`/org/requests/${done}`)}
                >
                  View request
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setLocation('/org/requests')}
                >
                  Back to requests
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </OrgLayout>
    );
  }

  return (
    <OrgLayout title="New Request">
      <div className="container mx-auto px-4 sm:px-6 max-w-xl py-6">
        <div className="mb-5">
          <Link href="/org/requests" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to requests
          </Link>
          <h1 className="font-display text-xl font-bold mt-2" style={{ color: '#062B4F' }}>
            New service request
          </h1>
        </div>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
            {/* Property */}
            <Card>
              <CardContent className="p-4 space-y-4">
                <h2 className="font-semibold text-sm" style={{ color: '#062B4F' }}>Property</h2>
                {properties.length > 0 ? (
                  <FormField
                    control={form.control}
                    name="propertyId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Select a property</FormLabel>
                        <Select value={field.value ?? ''} onValueChange={field.onChange}>
                          <FormControl>
                            <SelectTrigger className="h-11">
                              <SelectValue placeholder="Choose a property" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="">No specific property</SelectItem>
                            {properties.map(p => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.name}{p.address ? ` — ${p.address}` : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ) : (
                  <FormField
                    control={form.control}
                    name="propertyName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Property name <span className="text-muted-foreground text-xs">(optional)</span></FormLabel>
                        <FormControl>
                          <Input {...field} className="h-11" placeholder="e.g. Ocean View Villa, Unit 4B" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </CardContent>
            </Card>

            {/* Service details */}
            <Card>
              <CardContent className="p-4 space-y-4">
                <h2 className="font-semibold text-sm" style={{ color: '#062B4F' }}>Service details</h2>

                {categories && categories.length > 0 && (
                  <FormField
                    control={form.control}
                    name="categoryId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Service category <span className="text-muted-foreground text-xs">(optional)</span></FormLabel>
                        <Select value={field.value ?? ''} onValueChange={field.onChange}>
                          <FormControl>
                            <SelectTrigger className="h-11">
                              <SelectValue placeholder="Select a category" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="">General / Not sure</SelectItem>
                            {categories.map(cat => (
                              <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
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
                  name="title"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Title *</FormLabel>
                      <FormControl>
                        <Input {...field} className="h-11" placeholder="e.g. AC not cooling — Unit 3, bedroom" />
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
                      <FormLabel>Description *</FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          rows={4}
                          className="resize-none"
                          placeholder="Describe the issue in detail — when it started, what you've tried, any relevant details…"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* AC-specific fields — shown only when Air Conditioning category is selected */}
                {isAcCategory && (
                  <>
                    <FormField
                      control={form.control}
                      name="numAcUnits"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Number of AC units *</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type="number"
                              min="1"
                              step="1"
                              className="h-11"
                              placeholder="e.g. 2"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="acDetails"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>AC unit details <span className="text-muted-foreground text-xs">(optional)</span></FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              className="h-11"
                              placeholder="e.g. LG, split unit, 1.5 ton — bedroom and living room"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </>
                )}
              </CardContent>
            </Card>

            {/* Scheduling & priority */}
            <Card>
              <CardContent className="p-4 space-y-4">
                <h2 className="font-semibold text-sm" style={{ color: '#062B4F' }}>Scheduling & priority</h2>

                <FormField
                  control={form.control}
                  name="priority"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Priority</FormLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <FormControl>
                          <SelectTrigger className="h-11">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {PRIORITIES.map(p => (
                            <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="requestedCompletionDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Preferred completion date <span className="text-muted-foreground text-xs">(optional)</span></FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type="date"
                          className="h-11"
                          min={format(new Date(), 'yyyy-MM-dd')}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>

            {/* Location note */}
            <Card>
              <CardContent className="p-4 space-y-4">
                <h2 className="font-semibold text-sm" style={{ color: '#062B4F' }}>
                  Access & location <span className="font-normal text-muted-foreground text-xs">(optional)</span>
                </h2>
                <FormField
                  control={form.control}
                  name="locationNote"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Location note <span className="text-muted-foreground text-xs">(max 150 characters)</span></FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          rows={2}
                          className="resize-none"
                          placeholder="Gate code, unit number, parking instructions, on-site contact…"
                          maxLength={150}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>

            {serverError && (
              <p className="text-sm text-destructive px-1">{serverError}</p>
            )}

            <Button
              type="submit"
              disabled={submitting}
              className="w-full h-12 font-semibold text-base"
              style={{ background: '#10A6A6' }}
            >
              {submitting ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Submit request'}
            </Button>
          </form>
        </Form>
      </div>
    </OrgLayout>
  );
}
