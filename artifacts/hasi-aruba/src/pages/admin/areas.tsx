import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Plus, MapPin } from 'lucide-react';

interface Area {
  id: string;
  name: string;
  nameEs: string;
  isActive: boolean;
  createdAt: string;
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

export default function AdminAreasPage() {
  const { token } = useAuth();
  const [areas, setAreas] = useState<Area[]>([]);
  const [loading, setLoading] = useState(true);

  // Add form
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNameEs, setNewNameEs] = useState('');
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState('');

  const fetchAreas = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/areas/admin', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setAreas(await res.json());
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchAreas(); }, [fetchAreas]);

  const addArea = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddSaving(true);
    setAddError('');
    try {
      const res = await fetch('/api/areas/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: newName.trim(), nameEs: newNameEs.trim() }),
      });
      if (res.ok) {
        const area = await res.json();
        setAreas(prev => [...prev, area].sort((a, b) => a.name.localeCompare(b.name)));
        setNewName(''); setNewNameEs('');
        setAddOpen(false);
      } else {
        const err = await res.json();
        setAddError(err.error ?? 'Failed to add area');
      }
    } finally {
      setAddSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold">Service Areas</h1>
            <p className="text-muted-foreground text-sm mt-1">{areas.length} areas</p>
          </div>
          <Button onClick={() => setAddOpen(v => !v)}>
            <Plus className="h-4 w-4 mr-2" />
            Add Area
          </Button>
        </div>

        {/* Add form */}
        {addOpen && (
          <Card className="border-primary/30 bg-primary/5">
            <CardHeader>
              <CardTitle className="text-base">New Area</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={addArea} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label>Name (English)</Label>
                  <Input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Oranjestad" required />
                </div>
                <div className="space-y-1">
                  <Label>Name (Spanish)</Label>
                  <Input value={newNameEs} onChange={e => setNewNameEs(e.target.value)} placeholder="e.g. Oranjestad" required />
                </div>
                {addError && <p className="sm:col-span-2 text-sm text-destructive">{addError}</p>}
                <div className="sm:col-span-2 flex gap-2">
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
        ) : areas.length === 0 ? (
          <div className="text-center py-16">
            <MapPin className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No areas yet</p>
          </div>
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name (English)</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name (Spanish)</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Added</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {areas.map(area => (
                    <tr key={area.id} className="hover:bg-muted/30 transition-colors">
                      <td className="px-4 py-3 font-medium">{area.name}</td>
                      <td className="px-4 py-3 text-muted-foreground">{area.nameEs}</td>
                      <td className="px-4 py-3"><ActiveBadge active={area.isActive} /></td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {new Date(area.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <p className="text-xs text-muted-foreground">
          Note: Editing and deactivating existing areas is not yet supported. Contact your developer to modify existing entries.
        </p>
      </div>
    </AdminLayout>
  );
}
