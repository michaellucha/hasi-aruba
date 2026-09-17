import { ChangeEvent, useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useAuth } from '@/contexts/auth-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { cn } from '@/lib/utils';
import {
  ArrowLeft, Bot, Building2, Check, CheckCircle2, ChevronsUpDown, FileImage, Loader2,
  MapPin, Paperclip, Pencil, Plus, Send, Sparkles, Upload, X,
} from 'lucide-react';

interface Organization {
  id: string;
  name: string;
}

interface SavedProperty {
  id: string;
  name: string;
  address: string;
}

interface Category {
  id: string;
  name: string;
}

interface ServiceArea {
  id: string;
  name: string;
}

interface UploadedFile {
  localId: string;
  name: string;
  objectPath: string;
  uploadTokenId: string;
  mediaType: 'photo' | 'video';
  uploading: boolean;
  error?: string;
}

interface JobDraft {
  title: string;
  description: string;
  categoryId: string;
  roomOrArea: string;
  priority: string;
  appointmentDatetime: string;
  locationNote: string;
  providerNotes: string;
  areaId: string;
}

interface AiMessage {
  role: 'provider' | 'assistant';
  text: string;
}

const blankDraft: JobDraft = {
  title: '',
  description: '',
  categoryId: '',
  roomOrArea: '',
  priority: 'normal',
  appointmentDatetime: '',
  locationNote: '',
  providerNotes: '',
  areaId: '',
};

function normalizeCategory(name: string, categories: Category[]) {
  const target = name.trim().toLowerCase();
  if (!target) return '';
  return categories.find((category) =>
    category.name.toLowerCase() === target ||
    category.name.toLowerCase().includes(target) ||
    target.includes(category.name.toLowerCase()),
  )?.id ?? '';
}

export default function ProviderDirectNewJobPage() {
  const [, navigate] = useLocation();
  const { token } = useAuth();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [propertyName, setPropertyName] = useState('');
  const [properties, setProperties] = useState<SavedProperty[]>([]);
  const [selectedProperty, setSelectedProperty] = useState<SavedProperty | null>(null);
  const [loadingProperties, setLoadingProperties] = useState(false);
  const [propertyPickerOpen, setPropertyPickerOpen] = useState(false);
  const [propertyFilter, setPropertyFilter] = useState('');
  const [mode, setMode] = useState<'choose' | 'manual' | 'ai'>('choose');
  const [reviewing, setReviewing] = useState(false);
  const [draft, setDraft] = useState<JobDraft>(blankDraft);
  const [priceMode, setPriceMode] = useState<'45' | '55' | '65' | 'custom' | 'tbd'>('tbd');
  const [customPrice, setCustomPrice] = useState('');
  const [suggestedPrice, setSuggestedPrice] = useState<string | null>(null);
  const [uploads, setUploads] = useState<UploadedFile[]>([]);
  const [aiInput, setAiInput] = useState('');
  const [pendingPreview, setPendingPreview] = useState<{ transcript: string; sanitizedText: string; previewToken: string } | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    Promise.all([
      fetch('/api/provider/direct/creation-context', { headers: { Authorization: `Bearer ${token}` } }),
      fetch('/api/categories/direct'),
      fetch('/api/areas'),
    ])
      .then(async ([contextResponse, categoriesResponse, areasResponse]) => {
        if (!contextResponse.ok) throw new Error((await contextResponse.json().catch(() => ({}))).error ?? 'Unable to load your Direct job setup.');
        const [context, categoryList, areaList] = await Promise.all([
          contextResponse.json() as Promise<{ organizations: Organization[] }>,
          categoriesResponse.ok ? categoriesResponse.json() as Promise<Category[]> : Promise.resolve([]),
          areasResponse.ok ? areasResponse.json() as Promise<ServiceArea[]> : Promise.resolve([]),
        ]);
        if (!active) return;
        setOrganizations(context.organizations ?? []);
        setCategories(Array.isArray(categoryList) ? categoryList : []);
        setAreas(Array.isArray(areaList) ? areaList : []);
        if (context.organizations?.length === 1) setOrganizationId(context.organizations[0].id);
      })
      .catch((loadError: unknown) => active && setError(loadError instanceof Error ? loadError.message : 'Unable to load your Direct job setup.'))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [token]);

  const selectedOrganization = organizations.find((organization) => organization.id === organizationId) ?? null;
  const successfulUploads = uploads.filter((upload) => !upload.uploading && !upload.error && upload.objectPath);

  const updateDraft = (field: keyof JobDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const chooseOrganization = (nextOrganizationId: string) => {
    setOrganizationId(nextOrganizationId);
    setPropertyName('');
    setSelectedProperty(null);
    setProperties([]);
    setPropertyFilter('');
    setReviewing(false);
  };

  useEffect(() => {
    if (!token || !organizationId) {
      setProperties([]);
      setLoadingProperties(false);
      return;
    }
    const controller = new AbortController();
    setLoadingProperties(true);
    fetch(`/api/provider/direct/properties?${new URLSearchParams({ organizationId }).toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = await response.json().catch(() => ({})) as { properties?: SavedProperty[] };
        if (!response.ok) throw new Error('Could not load the property list.');
        setProperties(Array.isArray(result.properties) ? result.properties : []);
      })
      .catch((loadError: unknown) => {
        if ((loadError as Error).name !== 'AbortError') setProperties([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingProperties(false);
      });
    return () => controller.abort();
  }, [token, organizationId]);

  const chooseProperty = (property: SavedProperty) => {
    setSelectedProperty(property);
    setPropertyName(property.name);
    setPropertyPickerOpen(false);
    setPropertyFilter('');
    setReviewing(false);
  };

  // A location that is not in the list can still be reported; the job is then
  // flagged for administrator verification (existing behaviour).
  const useUnlistedProperty = (name: string) => {
    setSelectedProperty(null);
    setPropertyName(name.trim());
    setPropertyPickerOpen(false);
    setPropertyFilter('');
    setReviewing(false);
  };

  const uploadFile = async (file: File) => {
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      setError('Please choose an image or video file.');
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setError('Each attachment must be 100 MB or smaller.');
      return;
    }
    if (uploads.length >= 20) {
      setError('You can attach up to 20 files to a job.');
      return;
    }

    const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const mediaType = file.type.startsWith('video/') ? 'video' : 'photo';
    setUploads((current) => [...current, {
      localId, name: file.name, objectPath: '', uploadTokenId: '', mediaType, uploading: true,
    }]);

    try {
      const contentType = file.type.split(';')[0].trim().toLowerCase();
      const tokenResponse = await fetch('/api/provider/direct/uploads/request-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: file.name, size: file.size, contentType }),
      });
      if (!tokenResponse.ok) {
        const body = await tokenResponse.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'Could not prepare the upload.');
      }
      const { uploadURL, objectPath, uploadTokenId } = await tokenResponse.json() as {
        uploadURL: string; objectPath: string; uploadTokenId: string;
      };
      const putResponse = await fetch(uploadURL, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: file,
      });
      if (!putResponse.ok) throw new Error('The upload did not finish. Please try again.');
      setUploads((current) => current.map((upload) =>
        upload.localId === localId
          ? { ...upload, objectPath, uploadTokenId, uploading: false }
          : upload,
      ));
    } catch (uploadError) {
      setUploads((current) => current.map((upload) =>
        upload.localId === localId
          ? { ...upload, uploading: false, error: uploadError instanceof Error ? uploadError.message : 'Upload failed.' }
          : upload,
      ));
    }
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    Array.from(event.target.files ?? []).forEach((file) => void uploadFile(file));
    event.target.value = '';
  };

  const sendToAssist = async () => {
    const providerMessage = aiInput.trim();
    if (!providerMessage || !organizationId || !selectedProperty || !token) return;
    setError(null);
    setAiLoading(true);
    const transcript = [...messages, { role: 'provider' as const, text: providerMessage }]
      .slice(-6)
      .map((message) => `${message.role === 'provider' ? 'Provider' : 'Assistant'}: ${message.text}`)
      .join('\n')
      .slice(-1900);
    try {
      const previewResponse = await fetch('/api/hasi-assist/provider-job-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          text: transcript,
          organizationId,
          propertyName: propertyName.trim(),
          propertyId: selectedProperty?.id,
          confirmed: false,
        }),
      });
      const preview = await previewResponse.json() as { error?: string; message?: string; sanitizedText?: string; previewToken?: string };
      if (!previewResponse.ok || !preview.sanitizedText || !preview.previewToken) {
        throw new Error(preview.message ?? preview.error ?? 'Hasi Assist is unavailable. You can continue manually.');
      }

      setPendingPreview({ transcript, sanitizedText: preview.sanitizedText, previewToken: preview.previewToken });
      setMessages((current) => [...current, { role: 'provider', text: providerMessage }]);
      setAiInput('');
    } catch (assistError) {
      setError(assistError instanceof Error ? assistError.message : 'Hasi Assist is unavailable. You can continue manually.');
    } finally {
      setAiLoading(false);
    }
  };

  const approveAssistPreview = async () => {
    if (!pendingPreview || !organizationId || !selectedProperty || !token) return;
    setError(null);
    setAiLoading(true);
    try {
      const draftResponse = await fetch('/api/hasi-assist/provider-job-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          text: pendingPreview.transcript,
          sanitizedText: pendingPreview.sanitizedText,
          previewToken: pendingPreview.previewToken,
          organizationId,
          propertyName: propertyName.trim(),
          propertyId: selectedProperty?.id,
          confirmed: true,
        }),
      });
      const result = await draftResponse.json() as {
        error?: string;
        message?: string;
        draft?: {
          assistantMessage: string; title: string; description: string; categoryName: string;
          roomOrArea: string; priority: string; appointmentDatetime: string; locationNote: string;
          providerNotes: string; priceMode: '45' | '55' | '65' | 'custom' | 'tbd';
          customPrice: number; missingFields: string[]; readyForReview: boolean;
        };
      };
      if (!draftResponse.ok || !result.draft) {
        throw new Error(result.message ?? result.error ?? 'Hasi Assist is unavailable. You can continue manually.');
      }
      const aiDraft = result.draft;
      setMessages((current) => [...current, { role: 'assistant', text: aiDraft.assistantMessage }]);
      setMissingFields(aiDraft.missingFields ?? []);
      setSuggestedPrice(aiDraft.priceMode === 'tbd' ? null : aiDraft.priceMode);
      setDraft((current) => ({
        ...current,
        title: aiDraft.title || current.title,
        description: aiDraft.description || current.description,
        categoryId: normalizeCategory(aiDraft.categoryName, categories) || current.categoryId,
        roomOrArea: aiDraft.roomOrArea || current.roomOrArea,
        priority: aiDraft.priority || current.priority,
        appointmentDatetime: aiDraft.appointmentDatetime || current.appointmentDatetime,
        locationNote: aiDraft.locationNote || current.locationNote,
        providerNotes: aiDraft.providerNotes || current.providerNotes,
      }));
      setPendingPreview(null);
    } catch (assistError) {
      setError(assistError instanceof Error ? assistError.message : 'Hasi Assist is unavailable. You can continue manually.');
    } finally {
      setAiLoading(false);
    }
  };

  const openReview = () => {
    setError(null);
    if (!organizationId || (!selectedProperty && propertyName.trim().length < 2)) {
      setError('Select the property first.');
      return;
    }
    if (draft.title.trim().length < 3 || draft.description.trim().length < 10) {
      setError('Add a clear job title and description before reviewing.');
      return;
    }
    if (uploads.some((upload) => upload.uploading)) {
      setError('Please wait for all attachments to finish uploading.');
      return;
    }
    if (priceMode === 'custom' && (!Number.isFinite(Number(customPrice)) || Number(customPrice) <= 0)) {
      setError('Enter a valid custom amount.');
      return;
    }
    setReviewing(true);
  };

  const createJob = async () => {
    if (!token || !selectedProperty) return;
    setCreating(true);
    setError(null);
    try {
      const response = await fetch('/api/provider/direct/assignments/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          organizationId,
          propertyId: selectedProperty?.id,
          propertyName: propertyName.trim(),
          title: draft.title,
          description: draft.description,
          directCategoryId: draft.categoryId || undefined,
          areaId: draft.areaId || undefined,
          priority: draft.priority,
          appointmentDatetime: draft.appointmentDatetime || undefined,
          locationNote: [draft.roomOrArea, draft.locationNote].filter(Boolean).join(' — ').slice(0, 150) || undefined,
          providerNotes: draft.providerNotes || undefined,
          priceMode,
          customPrice: priceMode === 'custom' ? Number(customPrice) : undefined,
          uploadTokenIds: successfulUploads.map((upload) => upload.uploadTokenId),
        }),
      });
      const result = await response.json() as { id?: string; error?: string };
      if (!response.ok || !result.id) throw new Error(result.error ?? 'Could not create the Direct job.');
      navigate(`/provider/direct/${result.id}`);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create the Direct job.');
    } finally {
      setCreating(false);
    }
  };

  const priceLabel = priceMode === 'tbd' ? 'To be determined' : priceMode === 'custom' ? `AWG ${customPrice || '—'}` : `AWG ${priceMode}`;

  if (loading) {
    return <ProviderLayout><div className="max-w-3xl space-y-4"><div className="h-10 w-60 rounded bg-muted animate-pulse" /><div className="h-80 rounded-xl bg-muted animate-pulse" /></div></ProviderLayout>;
  }

  return (
    <ProviderLayout>
      <div className="max-w-3xl space-y-5">
        <div className="flex items-start gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate('/provider/direct')} aria-label="Back to Hasi Direct">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="min-w-0">
            <h1 className="text-2xl font-display font-bold">Create a Hasi Direct job</h1>
            <p className="text-sm text-muted-foreground mt-1">Add outside-reported work directly to the organization and saved property.</p>
          </div>
        </div>

        {error && <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}

        {organizations.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center space-y-3">
              <Building2 className="h-8 w-8 mx-auto text-muted-foreground" />
              <p className="font-semibold">No authorized organizations yet</p>
              <p className="text-sm text-muted-foreground max-w-md mx-auto">You can create Direct jobs after you have an existing Direct assignment or invite from an organization.</p>
              <Button variant="outline" onClick={() => navigate('/provider/direct')}>Back to Hasi Direct</Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader><CardTitle className="text-base flex items-center gap-2"><Building2 className="h-4 w-4 text-secondary" /> 1. Choose the organization and property</CardTitle></CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="direct-org">Organization</Label>
                  <select id="direct-org" value={organizationId} onChange={(event) => chooseOrganization(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                    <option value="">Select organization</option>
                    {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="direct-property">Property</Label>
                  <Popover open={propertyPickerOpen} onOpenChange={setPropertyPickerOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        id="direct-property"
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={propertyPickerOpen}
                        disabled={!organizationId || loadingProperties}
                        className={cn('h-10 w-full justify-between font-normal', !propertyName && 'text-muted-foreground')}
                      >
                        <span className="truncate">
                          {loadingProperties ? 'Loading properties…' : propertyName || (organizationId ? 'Select a property' : 'Choose organization first')}
                        </span>
                        {loadingProperties ? <Loader2 className="ml-2 h-4 w-4 shrink-0 animate-spin" /> : <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Search properties…" value={propertyFilter} onValueChange={setPropertyFilter} />
                        <CommandList>
                          <CommandEmpty>
                            {propertyFilter.trim().length >= 2 ? (
                              <button type="button" onClick={() => useUnlistedProperty(propertyFilter)} className="w-full px-2 py-1.5 text-left text-sm hover:bg-muted/60 rounded-sm">
                                <span className="font-medium">Use “{propertyFilter.trim()}”</span>
                                <span className="block text-xs text-muted-foreground mt-0.5">Not in the list — an administrator will verify it.</span>
                              </button>
                            ) : (
                              <span className="text-muted-foreground">No properties available for this organization.</span>
                            )}
                          </CommandEmpty>
                          <CommandGroup>
                            {properties.map((property) => (
                              <CommandItem key={property.id} value={`${property.name} ${property.address}`} onSelect={() => chooseProperty(property)}>
                                <Check className={cn('mr-2 h-4 w-4 shrink-0', selectedProperty?.id === property.id ? 'opacity-100' : 'opacity-0')} />
                                <span className="min-w-0">
                                  <span className="block truncate font-medium">{property.name}</span>
                                  <span className="block truncate text-xs text-muted-foreground">{property.address}</span>
                                </span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  <p className="text-xs text-muted-foreground">Choose from the properties enabled for this organization.</p>
                </div>
                {selectedProperty ? (
                  <div className="sm:col-span-2 rounded-lg bg-secondary/10 px-3 py-2 text-sm flex gap-2"><MapPin className="h-4 w-4 mt-0.5 text-secondary shrink-0" /><span><strong>Saved property confirmed: {selectedProperty.name}</strong><br /><span className="text-muted-foreground">{selectedProperty.address}</span></span></div>
                ) : propertyName.trim().length >= 2 ? (
                  <div className="sm:col-span-2 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground"><strong>{propertyName.trim()}</strong> is not a listed property. The job will be flagged for administrator verification.</div>
                ) : null}
              </CardContent>
            </Card>

            {mode === 'choose' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Card className="border-secondary/35">
                  <CardContent className="p-5 space-y-3">
                    <div className="h-10 w-10 rounded-xl bg-secondary/10 text-secondary flex items-center justify-center"><Sparkles className="h-5 w-5" /></div>
                    <div><h2 className="font-semibold">Create with Hasi AI Assist</h2><p className="text-sm text-muted-foreground mt-1">Describe the issue naturally. Hasi Assist organizes the job and asks only for missing details.</p></div>
                    <Button className="w-full" disabled={!organizationId || !selectedProperty} onClick={() => setMode('ai')}><Bot className="h-4 w-4 mr-2" />Start Hasi AI Assist</Button>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-5 space-y-3">
                    <div className="h-10 w-10 rounded-xl bg-muted text-muted-foreground flex items-center justify-center"><Pencil className="h-5 w-5" /></div>
                    <div><h2 className="font-semibold">Create manually</h2><p className="text-sm text-muted-foreground mt-1">Enter the Direct job details yourself and review them before creating the job.</p></div>
                    <Button variant="outline" className="w-full" disabled={!organizationId || !selectedProperty} onClick={() => setMode('manual')}><Plus className="h-4 w-4 mr-2" />Create manually</Button>
                  </CardContent>
                </Card>
              </div>
            )}

            {mode !== 'choose' && !reviewing && (
              <>
                {mode === 'ai' && (
                  <Card className="border-secondary/30">
                    <CardHeader><CardTitle className="text-base flex items-center gap-2"><Bot className="h-4 w-4 text-secondary" /> 2. Tell Hasi Assist what happened</CardTitle></CardHeader>
                    <CardContent className="space-y-4">
                      {messages.length > 0 && <div className="space-y-2 max-h-72 overflow-y-auto pr-1">{messages.map((message, index) => <div key={`${message.role}-${index}`} className={`rounded-lg px-3 py-2 text-sm ${message.role === 'provider' ? 'bg-secondary text-secondary-foreground ml-8' : 'bg-muted mr-8'}`}>{message.text}</div>)}</div>}
                      {missingFields.length > 0 && <p className="text-xs text-muted-foreground">Still useful to confirm: {missingFields.join(', ')}.</p>}
                      {suggestedPrice && <p className="text-xs text-secondary">Hasi Assist suggested the {suggestedPrice === 'custom' ? 'custom price' : `AWG ${suggestedPrice}`} option. Choose it yourself below if it is correct.</p>}
                      {pendingPreview && <div className="rounded-lg border border-secondary/30 bg-secondary/5 p-3 space-y-2"><p className="text-sm font-medium">Review the sanitized notes before sending them to Hasi Assist</p><p className="whitespace-pre-wrap rounded bg-background p-2 text-xs text-muted-foreground">{pendingPreview.sanitizedText}</p><div className="flex gap-2"><Button size="sm" onClick={() => void approveAssistPreview()} disabled={aiLoading}>{aiLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}Approve &amp; continue</Button><Button size="sm" variant="outline" onClick={() => setPendingPreview(null)} disabled={aiLoading}>Edit notes</Button></div></div>}
                      <div className="flex gap-2 items-end"><div className="flex-1"><Label htmlFor="ai-notes">Issue notes</Label><Textarea id="ai-notes" value={aiInput} onChange={(event) => setAiInput(event.target.value)} disabled={!!pendingPreview} placeholder="For example: The master bedroom AC is blowing air but is not cooling. They want someone tomorrow morning." className="mt-1 min-h-24" /></div><Button onClick={() => void sendToAssist()} disabled={aiLoading || !!pendingPreview || !aiInput.trim()}>{aiLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}<span className="sr-only">Send to Hasi Assist</span></Button></div>
                    </CardContent>
                  </Card>
                )}

                <Card>
                  <CardHeader><CardTitle className="text-base">{mode === 'ai' ? '3. Review and complete the job details' : '2. Add the job details'}</CardTitle></CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2"><Label htmlFor="job-title">Job title</Label><Input id="job-title" value={draft.title} onChange={(event) => updateDraft('title', event.target.value)} placeholder="e.g. Master bedroom AC not cooling" /></div>
                      <div className="space-y-2"><Label htmlFor="job-category">Hasi Direct category</Label><select id="job-category" value={draft.categoryId} onChange={(event) => updateDraft('categoryId', event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Select Hasi Direct category (optional)</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
                    </div>
                    <div className="space-y-2"><Label htmlFor="job-description">Description</Label><Textarea id="job-description" value={draft.description} onChange={(event) => updateDraft('description', event.target.value)} placeholder="Describe the issue and the work needed." /></div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2"><Label htmlFor="job-room">Room or area</Label><Input id="job-room" value={draft.roomOrArea} onChange={(event) => updateDraft('roomOrArea', event.target.value)} placeholder="e.g. Master bedroom" /></div>
                      <div className="space-y-2"><Label htmlFor="job-priority">Priority</Label><select id="job-priority" value={draft.priority} onChange={(event) => updateDraft('priority', event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></div>
                      <div className="space-y-2"><Label htmlFor="job-time">Appointment or timing</Label><Input id="job-time" value={draft.appointmentDatetime} onChange={(event) => updateDraft('appointmentDatetime', event.target.value)} placeholder="e.g. Tomorrow morning, after 11 AM" /></div>
                      <div className="space-y-2"><Label htmlFor="job-service-area">Aruba service area</Label><select id="job-service-area" value={draft.areaId} onChange={(event) => updateDraft('areaId', event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Not specified</option>{areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></div>
                    </div>
                    <div className="space-y-2"><Label htmlFor="job-access">Access or location context</Label><Input id="job-access" maxLength={150} value={draft.locationNote} onChange={(event) => updateDraft('locationNote', event.target.value)} placeholder="Optional access details (saved property location is kept separately)" /></div>
                    <div className="space-y-2"><Label htmlFor="job-provider-notes">Provider notes</Label><Textarea id="job-provider-notes" value={draft.providerNotes} onChange={(event) => updateDraft('providerNotes', event.target.value)} placeholder="Optional notes for the job record" /></div>

                    <div className="space-y-2">
                      <Label>Service / labor price</Label>
                      <div className="flex flex-wrap gap-2">
                        {(['45', '55', '65', 'tbd'] as const).map((option) => <Button key={option} type="button" variant={priceMode === option ? 'default' : 'outline'} size="sm" onClick={() => setPriceMode(option)}>{option === 'tbd' ? 'To be determined' : `AWG ${option}`}</Button>)}
                        <Button type="button" variant={priceMode === 'custom' ? 'default' : 'outline'} size="sm" onClick={() => setPriceMode('custom')}>Custom amount</Button>
                      </div>
                      {priceMode === 'custom' && <Input type="number" min="0.01" step="0.01" value={customPrice} onChange={(event) => setCustomPrice(event.target.value)} placeholder="Custom amount in AWG" className="max-w-xs mt-2" />}
                      <p className="text-xs text-muted-foreground">This is a provider-selected customer-facing amount. Leave it open to use the existing quotation flow later.</p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="job-files">Photos and videos</Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input id="job-files" type="file" multiple accept="image/*,video/*" onChange={onFileChange} className="max-w-sm" />
                        <span className="text-xs text-muted-foreground">Up to 20 files, 100 MB each</span>
                      </div>
                      {uploads.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{uploads.map((upload) => <div key={upload.localId} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><FileImage className="h-4 w-4 text-secondary shrink-0" /><span className="min-w-0 flex-1 truncate">{upload.name}</span>{upload.uploading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}{upload.error && <span className="text-xs text-destructive">Failed</span>}<Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setUploads((current) => current.filter((item) => item.localId !== upload.localId))}><X className="h-4 w-4" /><span className="sr-only">Remove attachment</span></Button></div>)}</div>}
                    </div>

                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                      <Button variant="ghost" onClick={() => setMode('choose')}>Change creation method</Button>
                      <Button onClick={openReview}>Review job <CheckCircle2 className="h-4 w-4 ml-2" /></Button>
                    </div>
                  </CardContent>
                </Card>
              </>
            )}

            {reviewing && selectedOrganization && propertyName.trim() && (
              <Card className="border-secondary/35">
                <CardHeader><CardTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-secondary" /> Review job</CardTitle></CardHeader>
                <CardContent className="space-y-5">
                  <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 text-sm">
                    <div><dt className="text-muted-foreground">Organization</dt><dd className="font-medium mt-1">{selectedOrganization.name}</dd></div>
                    <div><dt className="text-muted-foreground">Property</dt><dd className="font-medium mt-1">{selectedProperty?.name ?? propertyName.trim()}</dd><dd className="text-muted-foreground mt-0.5">{selectedProperty ? selectedProperty.address : 'Pending administrator verification'}</dd></div>
                    <div><dt className="text-muted-foreground">Title</dt><dd className="font-medium mt-1">{draft.title}</dd></div>
                    <div><dt className="text-muted-foreground">Priority</dt><dd className="capitalize mt-1">{draft.priority}</dd></div>
                    <div><dt className="text-muted-foreground">Room / area</dt><dd className="mt-1">{draft.roomOrArea || 'Not specified'}</dd></div>
                    <div><dt className="text-muted-foreground">Appointment / timing</dt><dd className="mt-1">{draft.appointmentDatetime || 'Not specified'}</dd></div>
                    <div><dt className="text-muted-foreground">Price</dt><dd className="font-medium mt-1">{priceLabel}</dd></div>
                    <div><dt className="text-muted-foreground">Attachments</dt><dd className="mt-1">{successfulUploads.length} file{successfulUploads.length === 1 ? '' : 's'}</dd></div>
                    <div className="sm:col-span-2"><dt className="text-muted-foreground">Description</dt><dd className="mt-1 whitespace-pre-wrap">{draft.description}</dd></div>
                    {(draft.locationNote || draft.providerNotes) && <div className="sm:col-span-2"><dt className="text-muted-foreground">Additional context</dt><dd className="mt-1 whitespace-pre-wrap">{[draft.locationNote, draft.providerNotes].filter(Boolean).join('\n')}</dd></div>}
                  </dl>
                  {successfulUploads.length > 0 && <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm flex gap-2 items-center"><Paperclip className="h-4 w-4 text-secondary" />{successfulUploads.map((upload) => upload.name).join(', ')}</div>}
                  <p className="rounded-lg bg-secondary/10 px-3 py-2 text-sm text-secondary">No job is created until you select Confirm &amp; Create Job. This will create an accepted Hasi Direct job for you only — never a Public Job.</p>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                    <Button variant="outline" onClick={() => setReviewing(false)}><Pencil className="h-4 w-4 mr-2" />Edit job</Button>
                    <Button onClick={() => void createJob()} disabled={creating}>{creating ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />Creating…</> : <><CheckCircle2 className="h-4 w-4 mr-2" />Confirm &amp; Create Job</>}</Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </ProviderLayout>
  );
}