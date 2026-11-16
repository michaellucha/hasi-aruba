/**
 * /org/requests/new — multi-step new request form for org users.
 * Calls POST /api/org/assignments on submit.
 *
 * Supports all Hasi Direct fields plus photo/video upload.
 * Media files are uploaded via signed PUT URLs, then token IDs are passed to the assignment API.
 */
import { useState, useEffect, useRef } from 'react';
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
import { Loader2, ArrowLeft, CheckCircle2, Upload, X, ImageIcon, Video, AlertCircle } from 'lucide-react';
import { useListCategories } from '@workspace/api-client-react';
import { format } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgProperty {
  id: string;
  name: string;
  address: string | null;
  mapLink: string | null;
  accessInstructions: string | null;
}

interface UploadedFile {
  file: File;
  objectPath: string;
  uploadTokenId: string;
  previewUrl?: string; // local blob URL for image thumbnails
  mediaType: 'photo' | 'video';
  uploading: boolean;
  error?: string;
}

interface ConfirmationData {
  id: string;
  assignmentNumber: string;
  propertyName: string;
  categoryId: string | null;
  status: string;
}

const schema = z.object({
  propertyId: z.string().optional(),
  propertyName: z.string().optional(),
  categoryId: z.string().optional(),
  title: z.string().min(3, 'Title is required (min 3 characters)'),
  description: z.string().min(10, 'Please describe the work needed (min 10 characters)'),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  labourPrice: z.string().optional(),
  requestedCompletionDate: z.string().optional(),
  mapLink: z.string().optional(),
  locationNote: z.string().max(150, 'Location note must be 150 characters or less').optional(),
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

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'];
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'];
const MAX_FILE_SIZE_MB = 100;

export default function OrgNewRequestPage() {
  const { token } = useOrgAuth();
  const [, setLocation] = useLocation();
  const { data: categories } = useListCategories();

  const [properties, setProperties] = useState<OrgProperty[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationData | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const prefillAppliedRef = useRef(false);
  const [reviewId, setReviewId] = useState<string | null>(null);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const form = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { priority: 'normal' },
  });

  useEffect(() => {
    if (prefillAppliedRef.current) return;
    const rawDraft = sessionStorage.getItem('hasi:review-request-draft');
    if (!rawDraft) return;
    sessionStorage.removeItem('hasi:review-request-draft');
    let draft: {
      reviewId?: string;
      propertyId?: string;
      propertyName?: string;
      suggestedCategoryId?: string | null;
    };
    try {
      draft = JSON.parse(rawDraft) as typeof draft;
    } catch {
      return;
    }
    if (!draft.reviewId || !draft.propertyId) return;
    const propertyIdParam = draft.propertyId;
    const propertyName = draft.propertyName ?? 'Property';
    const suggestedCategoryId = draft.suggestedCategoryId;
    setReviewId(draft.reviewId);
    if (propertyIdParam) form.setValue('propertyId', propertyIdParam);
    if (suggestedCategoryId) form.setValue('categoryId', suggestedCategoryId);
    form.setValue('title', `Guest review maintenance — ${propertyName}`);
    form.setValue(
      'description',
      'Maintenance issue identified from an authorized guest review. Please inspect the property and document the issue.',
    );
    prefillAppliedRef.current = true;
  }, [form]);

  const categoryId = useWatch({ control: form.control, name: 'categoryId' });
  const propertyId = useWatch({ control: form.control, name: 'propertyId' });
  const isAcCategory = categoryId === AC_CATEGORY_ID;

  useEffect(() => {
    if (!token) return;
    fetch(`${API}/api/org/properties`, { headers: authHeaders })
      .then(r => r.ok ? r.json() : [])
      .then((data: unknown) => setProperties(Array.isArray(data) ? data as OrgProperty[] : []));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Autofill map link and location note when a saved property is selected
  useEffect(() => {
    if (!propertyId) return;
    const prop = properties.find(p => p.id === propertyId);
    if (!prop) return;
    if (prop.mapLink) form.setValue('mapLink', prop.mapLink, { shouldDirty: true });
    if (prop.accessInstructions) form.setValue('locationNote', prop.accessInstructions, { shouldDirty: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId]);

  // ── Media upload helpers ────────────────────────────────────────────────────

  const uploadFile = async (file: File): Promise<void> => {
    const mimeBase = file.type.split(';')[0].trim().toLowerCase();
    const isPhoto = ALLOWED_IMAGE_TYPES.includes(mimeBase);
    const isVideo = ALLOWED_VIDEO_TYPES.includes(mimeBase);

    if (!isPhoto && !isVideo) {
      setMediaError(`"${file.name}" is not an accepted file type (JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM).`);
      return;
    }
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      setMediaError(`"${file.name}" exceeds the ${MAX_FILE_SIZE_MB} MB limit.`);
      return;
    }

    const localId = `${Date.now()}-${Math.random()}`;
    const previewUrl = isPhoto ? URL.createObjectURL(file) : undefined;
    const placeholder: UploadedFile = {
      file,
      objectPath: '',
      uploadTokenId: localId,
      previewUrl,
      mediaType: isPhoto ? 'photo' : 'video',
      uploading: true,
    };
    setUploadedFiles(prev => [...prev, placeholder]);

    try {
      // Step 1: Request a signed upload URL from the server
      const tokenRes = await fetch(`/api/storage/uploads/request-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: file.name, size: file.size, contentType: mimeBase }),
      });
      if (!tokenRes.ok) {
        const err = await tokenRes.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error ?? 'Failed to get upload URL');
      }
      const { uploadURL, objectPath, uploadTokenId } = await tokenRes.json() as {
        uploadURL: string;
        objectPath: string;
        uploadTokenId: string;
      };

      // Step 2: PUT the file directly to GCS
      const putRes = await fetch(uploadURL, {
        method: 'PUT',
        headers: { 'Content-Type': mimeBase },
        body: file,
      });
      if (!putRes.ok) throw new Error('Upload to storage failed');

      // Step 3: Mark as done
      setUploadedFiles(prev =>
        prev.map(f =>
          f.uploadTokenId === localId
            ? { ...f, objectPath, uploadTokenId, uploading: false }
            : f
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadedFiles(prev =>
        prev.map(f =>
          f.uploadTokenId === localId
            ? { ...f, uploading: false, error: msg }
            : f
        )
      );
    }
  };

  const handleFileSelect = (files: FileList | null) => {
    if (!files) return;
    setMediaError(null);
    Array.from(files).forEach(uploadFile);
  };

  const removeFile = (tokenId: string) => {
    setUploadedFiles(prev => {
      const removed = prev.find(f => f.uploadTokenId === tokenId);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter(f => f.uploadTokenId !== tokenId);
    });
  };

  // ── Form submit ─────────────────────────────────────────────────────────────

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

    // Validate mapLink if provided
    if (data.mapLink?.trim()) {
      try { new URL(data.mapLink.trim()); } catch {
        form.setError('mapLink', { message: 'Map link must be a valid URL (e.g. https://maps.google.com/…)' });
        return;
      }
    }

    // Check all uploads are done
    const pendingUploads = uploadedFiles.filter(f => f.uploading);
    if (pendingUploads.length > 0) {
      setServerError('Please wait for all uploads to finish before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      // Resolve property name: saved property takes precedence over free text
      let propertyName = (data.propertyName ?? '').trim();
      let luchaPropertyId: string | undefined;
      if (data.propertyId) {
        const found = properties.find(p => p.id === data.propertyId);
        if (found) {
          propertyName = found.name;
          luchaPropertyId = found.id; // auto-link the property sheet
        }
      }
      if (!propertyName) propertyName = 'General';

      // Collect successfully uploaded token IDs
      const uploadTokenIds = uploadedFiles
        .filter(f => !f.uploading && !f.error && f.uploadTokenId && f.objectPath)
        .map(f => f.uploadTokenId);

      const payload: Record<string, unknown> = {
        propertyName,
        luchaPropertyId,
        hostfullyReviewId: reviewId || undefined,
        title: data.title,
        description: data.description,
        categoryId: data.categoryId || undefined,
        priority: data.priority,
        labourPrice: data.labourPrice ? parseFloat(data.labourPrice) : undefined,
        requestedCompletionDate: data.requestedCompletionDate || undefined,
        mapLink: data.mapLink?.trim() || undefined,
        locationNote: data.locationNote?.trim() || undefined,
        uploadTokenIds: uploadTokenIds.length > 0 ? uploadTokenIds : undefined,
      };

      if (isAcCategory && data.numAcUnits) {
        payload.numAcUnits = parseInt(data.numAcUnits, 10);
        if (data.acDetails?.trim()) payload.acDetails = data.acDetails.trim();
      }

      const res = await fetch(`${API}/api/org/assignments`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json() as {
        id?: string;
        assignmentNumber?: string;
        propertyName?: string;
        categoryId?: string | null;
        status?: string;
        error?: string;
      };
      if (!res.ok) {
        setServerError(json.error ?? 'Submission failed');
        return;
      }
      setConfirmation({
        id: json.id!,
        assignmentNumber: json.assignmentNumber ?? '',
        propertyName: json.propertyName ?? propertyName,
        categoryId: json.categoryId ?? null,
        status: json.status ?? 'draft',
      });
    } catch {
      setServerError('Connection error — please try again');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    // Revoke any blob URLs
    uploadedFiles.forEach(f => { if (f.previewUrl) URL.revokeObjectURL(f.previewUrl); });
    setUploadedFiles([]);
    setMediaError(null);
    setServerError(null);
    setConfirmation(null);
    form.reset({ priority: 'normal' });
  };

  // ── Category display name ───────────────────────────────────────────────────
  const getCategoryName = (id: string | null) => {
    if (!id || !categories) return null;
    return categories.find(c => c.id === id)?.name ?? null;
  };

  // ── Confirmation screen ─────────────────────────────────────────────────────
  if (confirmation) {
    return (
      <OrgLayout title="Request Submitted" maxWidth="max-w-xl">
        <div className="py-8">
          <Card className="border border-slate-200 bg-white shadow-xs">
            <CardContent className="py-10 text-center">
              <CheckCircle2 className="h-12 w-12 mx-auto mb-4" style={{ color: '#10A6A6' }} />
              <h2 className="font-display text-2xl font-extrabold mb-1 text-[#062B4F]">
                Request Submitted ✓
              </h2>
              <p className="text-xs font-mono font-bold text-slate-500 mb-4">
                {confirmation.assignmentNumber}
              </p>

              <div className="text-sm text-left bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 mb-6 space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Property</span>
                  <span className="font-semibold text-right text-slate-900">{confirmation.propertyName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Status</span>
                  <span className="font-semibold text-right capitalize text-slate-900">{confirmation.status}</span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Link href={`/org/requests/${confirmation.id}`}>
                  <Button className="w-full sm:w-auto font-bold text-white shadow-xs" style={{ background: '#10A6A6' }}>
                    View Request Details
                  </Button>
                </Link>
                <Button
                  variant="outline"
                  className="w-full sm:w-auto font-semibold"
                  onClick={() => {
                    setConfirmation(null);
                    setUploadedFiles([]);
                    form.reset();
                  }}
                >
                  Submit Another Request
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </OrgLayout>
    );
  }

  // ── Form ────────────────────────────────────────────────────────────────────
  return (
    <OrgLayout title="New Request" maxWidth="max-w-2xl">
      <div className="space-y-6">
        <div className="pb-2 border-b border-slate-200/80">
          <Link href="/org/requests" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 mb-2">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to requests
          </Link>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F]">
            New Service Request
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Tell us what needs fixing. Hasi sends a checked provider.
          </p>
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

                {/* AC-specific fields */}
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

            {/* Agreed amount */}
            <Card>
              <CardContent className="p-4 space-y-4">
                <h2 className="font-semibold text-sm" style={{ color: '#062B4F' }}>Agreed amount</h2>
                <FormField
                  control={form.control}
                  name="labourPrice"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        Agreed amount (AWG) <span className="text-muted-foreground text-xs">(optional)</span>
                      </FormLabel>
                      <FormControl>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">ƒ</span>
                          <Input
                            {...field}
                            type="number"
                            min="0"
                            step="0.01"
                            className="h-11 pl-7"
                            placeholder="0.00"
                          />
                        </div>
                      </FormControl>
                      <p className="text-xs text-muted-foreground">The agreed service amount in Aruban florins.</p>
                      <FormMessage />
                    </FormItem>
                  )}
                />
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

            {/* Access & location */}
            <Card>
              <CardContent className="p-4 space-y-4">
                <h2 className="font-semibold text-sm" style={{ color: '#062B4F' }}>
                  Access & location <span className="font-normal text-muted-foreground text-xs">(optional)</span>
                </h2>

                <FormField
                  control={form.control}
                  name="mapLink"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Map link <span className="text-muted-foreground text-xs">(optional)</span></FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          className="h-11"
                          placeholder="https://maps.google.com/…"
                          type="url"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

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

            {/* Media upload */}
            <Card>
              <CardContent className="p-4 space-y-4">
                <h2 className="font-semibold text-sm" style={{ color: '#062B4F' }}>
                  Photos & videos <span className="font-normal text-muted-foreground text-xs">(optional)</span>
                </h2>

                {/* Hidden file inputs */}
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp,image/gif,image/heic,image/heif"
                  multiple
                  className="hidden"
                  onChange={e => handleFileSelect(e.target.files)}
                />
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-m4v"
                  multiple
                  className="hidden"
                  onChange={e => handleFileSelect(e.target.files)}
                />

                <div className="flex gap-2 flex-wrap">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 px-4"
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <ImageIcon className="h-4 w-4 mr-1.5" />
                    Add photos
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 px-4"
                    onClick={() => videoInputRef.current?.click()}
                  >
                    <Video className="h-4 w-4 mr-1.5" />
                    Add videos
                  </Button>
                </div>

                {mediaError && (
                  <div className="flex items-start gap-2 text-sm text-destructive">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    {mediaError}
                  </div>
                )}

                {uploadedFiles.length > 0 && (
                  <div className="space-y-2">
                    {/* Photo thumbnails */}
                    {uploadedFiles.filter(f => f.mediaType === 'photo').length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {uploadedFiles.filter(f => f.mediaType === 'photo').map(f => (
                          <div key={f.uploadTokenId} className="relative group w-20 h-20 rounded-lg overflow-hidden border bg-muted">
                            {f.previewUrl ? (
                              <img
                                src={f.previewUrl}
                                alt={f.file.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="flex items-center justify-center w-full h-full">
                                <ImageIcon className="h-8 w-8 text-muted-foreground" />
                              </div>
                            )}
                            {f.uploading && (
                              <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                                <Loader2 className="h-5 w-5 text-white animate-spin" />
                              </div>
                            )}
                            {f.error && (
                              <div className="absolute inset-0 bg-destructive/85 flex flex-col items-center justify-center gap-0.5 p-1 text-center">
                                <AlertCircle className="h-4 w-4 text-white" />
                                <span className="text-[11px] font-semibold leading-tight text-white">Not uploaded</span>
                              </div>
                            )}
                            {!f.uploading && (
                              <button
                                type="button"
                                aria-label={`Remove ${f.file.name}`}
                                className={`absolute top-0.5 right-0.5 bg-black/60 rounded-full p-0.5 transition-opacity ${f.error ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
                                onClick={() => removeFile(f.uploadTokenId)}
                              >
                                <X className="h-3 w-3 text-white" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Video list */}
                    {uploadedFiles.filter(f => f.mediaType === 'video').map(f => (
                      <div
                        key={f.uploadTokenId}
                        className="flex items-center gap-2 text-sm p-2 rounded-lg border bg-muted/40"
                      >
                        <Video className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="flex-1 truncate min-w-0">{f.file.name}</span>
                        <span className="text-xs text-muted-foreground shrink-0">
                          {(f.file.size / 1024 / 1024).toFixed(1)} MB
                        </span>
                        {f.uploading ? (
                          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />
                        ) : f.error ? (
                          <span className="flex items-center gap-1 text-xs font-semibold text-destructive shrink-0">
                            <AlertCircle className="h-4 w-4" /> Not uploaded
                            <button type="button" aria-label={`Remove ${f.file.name}`} onClick={() => removeFile(f.uploadTokenId)} className="ml-1 text-muted-foreground hover:text-foreground">
                              <X className="h-4 w-4" />
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => removeFile(f.uploadTokenId)}
                            className="text-muted-foreground hover:text-foreground shrink-0"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}

                    {uploadedFiles.some(f => f.error) && (
                      <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        {uploadedFiles.filter(f => f.error).length === 1
                          ? '1 file could not be uploaded and will not be sent with this request. Remove it and add it again.'
                          : `${uploadedFiles.filter(f => f.error).length} files could not be uploaded and will not be sent with this request. Remove them and add them again.`}
                      </p>
                    )}
                  </div>
                )}

                <p className="text-xs text-muted-foreground">
                  Accepted: JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM — max {MAX_FILE_SIZE_MB} MB per file.
                </p>
              </CardContent>
            </Card>

            {serverError && (
              <p className="text-sm text-destructive px-1">{serverError}</p>
            )}

            <Button
              type="submit"
              disabled={submitting || uploadedFiles.some(f => f.uploading)}
              className="w-full h-12 font-semibold text-base"
              style={{ background: '#10A6A6' }}
            >
              {submitting
                ? <Loader2 className="h-5 w-5 animate-spin" />
                : uploadedFiles.some(f => f.uploading)
                  ? <><Loader2 className="h-5 w-5 animate-spin mr-2" /> Uploading…</>
                  : 'Submit request'
              }
            </Button>
          </form>
        </Form>
      </div>
    </OrgLayout>
  );
}
