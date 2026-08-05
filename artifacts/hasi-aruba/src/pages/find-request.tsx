import { useState } from 'react';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CheckCircle2, Loader2, Search } from 'lucide-react';

export default function FindRequestPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [requestNumber, setRequestNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    const body: Record<string, string> = { email: email.trim() };
    if (requestNumber.trim()) body.requestNumber = requestNumber.trim();
    try {
      await fetch('/api/requests/find', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      // Always show the generic success message — never reveal server errors
    } finally {
      setSubmitting(false);
      setDone(true);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Find Request | Hasi Aruba" />
      <Header />
      <main className="flex-1 py-10 sm:py-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-md">
          <Card>
            <CardHeader className="pb-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary mb-3">
                <Search className="h-6 w-6" />
              </div>
              <CardTitle>{t('findRequest.title')}</CardTitle>
              <CardDescription>{t('findRequest.subtitle')}</CardDescription>
            </CardHeader>
            <CardContent>
              {done ? (
                <div className="text-center py-6">
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-secondary/10 mx-auto mb-4">
                    <CheckCircle2 className="h-7 w-7 text-secondary" />
                  </div>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {t('findRequest.success')}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-5">
                  <div className="space-y-2">
                    <Label htmlFor="find-email">{t('findRequest.email')}</Label>
                    <Input
                      id="find-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="email@example.com"
                      autoComplete="email"
                      inputMode="email"
                      className="h-12 text-base"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="find-number">{t('findRequest.requestNumber')}</Label>
                    <Input
                      id="find-number"
                      type="text"
                      value={requestNumber}
                      onChange={(e) => setRequestNumber(e.target.value)}
                      placeholder={t('findRequest.requestNumber.placeholder')}
                      autoCapitalize="characters"
                      className="h-12 text-base font-mono"
                    />
                  </div>
                  <Button
                    type="submit"
                    className="w-full h-12"
                    disabled={submitting || !email.trim()}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        {t('findRequest.sending')}
                      </>
                    ) : (
                      t('findRequest.submit')
                    )}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
