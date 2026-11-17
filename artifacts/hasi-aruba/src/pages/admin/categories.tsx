import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Plus, Check, X, Pencil, FolderOpen } from 'lucide-react';
import { MERGED_CATEGORIES, MERGED_DIRECT_CATEGORIES } from '@/lib/service-categories';

/** The category that took a merged one over (17 Nov 2026), if any. */
const mergedInto = (id: string): string | undefined => MERGED_CATEGORIES[id] ?? MERGED_DIRECT_CATEGORIES[id];

interface Category {
  id: string;
  name: string;
  nameEs: string;
  slug: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
}

interface EditState {
  name: string;
  nameEs: string;
  slug: string;
  isActive: boolean;
  sortOrder: string;
}

function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${
      active ? 'bg-green-50 text-green-700 border-green-200' : 'bg-gray-100 text-gray-500 border-gray-200'
    }`}>
      {active ? 'Active' : 'Inactive'}
    </span>
  );
}

export default function AdminCategoriesPage() {
  const { token } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryScope, setCategoryScope] = useState<'marketplace' | 'direct'>('marketplace');
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editState, setEditState] = useState<EditState>({ name: '', nameEs: '', slug: '', isActive: true, sortOrder: '' });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');

  // New category form
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNameEs, setNewNameEs] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newSortOrder, setNewSortOrder] = useState('');
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState('');
  const isDirectCategories = categoryScope === 'direct';
  const categoryEndpoint = isDirectCategories ? '/api/categories/admin/direct' : '/api/categories/admin';
  const categoryLabel = isDirectCategories ? 'Hasi Direct Categories' : 'Marketplace Service Categories';

  const fetchCategories = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(categoryEndpoint, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setCategories(await res.json());
    } finally {
      setLoading(false);
    }
  }, [token, categoryEndpoint]);

  useEffect(() => { fetchCategories(); }, [fetchCategories]);

  const startEdit = (cat: Category) => {
    setEditingId(cat.id);
    setEditState({
      name: cat.name,
      nameEs: cat.nameEs,
      slug: cat.slug,
      isActive: cat.isActive,
      sortOrder: String(cat.sortOrder),
    });
    setEditError('');
  };

  const cancelEdit = () => { setEditingId(null); setEditError(''); };

  const saveEdit = async () => {
    if (!editingId) return;
    setEditSaving(true);
    setEditError('');
    try {
      const res = await fetch(`${categoryEndpoint}/${editingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: editState.name.trim(),
          nameEs: editState.nameEs.trim(),
          slug: editState.slug.trim(),
          isActive: editState.isActive,
          sortOrder: editState.sortOrder !== '' ? Number(editState.sortOrder) : 0,
        }),
      });
      if (res.ok) {
        const updated = await res.json();
        setCategories(prev => prev.map(c => c.id === editingId ? updated : c));
        setEditingId(null);
      } else {
        const err = await res.json();
        setEditError(err.error ?? 'Save failed');
      }
    } finally {
      setEditSaving(false);
    }
  };

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddSaving(true);
    setAddError('');
    try {
      const res = await fetch(categoryEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: newName.trim(),
          nameEs: newNameEs.trim(),
          slug: newSlug.trim(),
          sortOrder: newSortOrder !== '' ? Number(newSortOrder) : 0,
        }),
      });
      if (res.ok) {
        const cat = await res.json();
        setCategories(prev => [...prev, cat].sort((a, b) => a.sortOrder - b.sortOrder));
        setNewName(''); setNewNameEs(''); setNewSlug(''); setNewSortOrder('');
        setAddOpen(false);
      } else {
        const err = await res.json();
        setAddError(err.error ?? 'Failed to add category');
      }
    } finally {
      setAddSaving(false);
    }
  };

  // Auto-generate slug from name
  const handleNewNameChange = (v: string) => {
    setNewName(v);
    if (!newSlug) {
      setNewSlug(v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold">{categoryLabel}</h1>
            <p className="text-muted-foreground text-sm mt-1">{categories.length} categories</p>
          </div>
          <Button onClick={() => setAddOpen(v => !v)}>
            <Plus className="h-4 w-4 mr-2" />
            Add Category
          </Button>
        </div>

        <div className="inline-flex rounded-lg border bg-muted/30 p-1">
          <Button type="button" size="sm" variant={!isDirectCategories ? 'secondary' : 'ghost'} onClick={() => { setCategoryScope('marketplace'); setEditingId(null); setAddOpen(false); }}>
            Marketplace
          </Button>
          <Button type="button" size="sm" variant={isDirectCategories ? 'secondary' : 'ghost'} onClick={() => { setCategoryScope('direct'); setEditingId(null); setAddOpen(false); }}>
            Hasi Direct
          </Button>
        </div>

        {/* Add form */}
        {addOpen && (
          <Card className="border-primary/30 bg-primary/5">
            <CardHeader>
              <CardTitle className="text-base">New {isDirectCategories ? 'Hasi Direct ' : ''}Category</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={addCategory} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <Label>Name (English)</Label>
                  <Input value={newName} onChange={e => handleNewNameChange(e.target.value)} placeholder="e.g. Plumbing" required />
                </div>
                <div className="space-y-1">
                  <Label>Name (Spanish)</Label>
                  <Input value={newNameEs} onChange={e => setNewNameEs(e.target.value)} placeholder="e.g. Plomería" required />
                </div>
                <div className="space-y-1">
                  <Label>Slug</Label>
                  <Input value={newSlug} onChange={e => setNewSlug(e.target.value)} placeholder="e.g. plumbing" required />
                </div>
                <div className="space-y-1">
                  <Label>Sort Order</Label>
                  <Input type="number" value={newSortOrder} onChange={e => setNewSortOrder(e.target.value)} placeholder="0" />
                </div>
                {addError && <p className="sm:col-span-2 lg:col-span-3 text-sm text-destructive">{addError}</p>}
                <div className="sm:col-span-2 lg:col-span-3 flex gap-2">
                  <Button type="submit" disabled={addSaving}>
                    {addSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Save
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => { setAddOpen(false); setAddError(''); }}>
                    Cancel
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Table */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : categories.length === 0 ? (
          <div className="text-center py-16">
            <FolderOpen className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No categories yet</p>
          </div>
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Spanish</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Slug</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Order</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {categories.map(cat => (
                    editingId === cat.id ? (
                      <tr key={cat.id} className="bg-accent/30">
                        <td className="px-4 py-2">
                          <Input
                            value={editState.name}
                            onChange={e => setEditState(s => ({ ...s, name: e.target.value }))}
                            className="h-8 text-sm"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <Input
                            value={editState.nameEs}
                            onChange={e => setEditState(s => ({ ...s, nameEs: e.target.value }))}
                            className="h-8 text-sm"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <Input
                            value={editState.slug}
                            onChange={e => setEditState(s => ({ ...s, slug: e.target.value }))}
                            className="h-8 text-sm"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <Input
                            type="number"
                            value={editState.sortOrder}
                            onChange={e => setEditState(s => ({ ...s, sortOrder: e.target.value }))}
                            className="h-8 text-sm w-20"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <button
                            type="button"
                            onClick={() => setEditState(s => ({ ...s, isActive: !s.isActive }))}
                            className="cursor-pointer"
                          >
                            <ActiveBadge active={editState.isActive} />
                          </button>
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex items-center justify-end gap-1">
                            {editError && <span className="text-xs text-destructive mr-2">{editError}</span>}
                            <Button size="sm" variant="ghost" onClick={saveEdit} disabled={editSaving} className="h-8 w-8 p-0">
                              {editSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5 text-green-600" />}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={cancelEdit} className="h-8 w-8 p-0">
                              <X className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr key={cat.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3 font-medium">
                          {cat.name}
                          {mergedInto(cat.id) && (
                            <span className="block text-xs font-normal text-muted-foreground">
                              Merged into {categories.find(c => c.id === mergedInto(cat.id))?.name ?? mergedInto(cat.id)} (17 Nov 2026)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{cat.nameEs}</td>
                        <td className="px-4 py-3">
                          <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{cat.slug}</code>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{cat.sortOrder}</td>
                        <td className="px-4 py-3"><ActiveBadge active={cat.isActive} /></td>
                        <td className="px-4 py-3 text-right">
                          <Button size="sm" variant="ghost" onClick={() => startEdit(cat)} className="h-8 w-8 p-0">
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        </td>
                      </tr>
                    )
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </AdminLayout>
  );
}
