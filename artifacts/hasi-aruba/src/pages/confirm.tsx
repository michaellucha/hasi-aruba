import { useState, useEffect } from 'react';
import { useParams } from 'wouter';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { CheckCircle, XCircle, AlertTriangle } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';

interface ConfirmInfo {
  requestNumber: string;
  providerName: string;
  finalPrice: number | null;
  jobStatus: string;
}

export default function ConfirmPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useI18n();
  const [info, setInfo] = useState<ConfirmInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<'confirmed' | 'issue' | 'not_completed' | null>(null);
  const [issueDescription, setIssueDescription] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/requests/confirm/${token}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data: ConfirmInfo) => {
        setInfo(data);
        setLoading(false);
      })
      .catch(() => {
        setError('not_found');
        setLoading(false);
      });
  }, [token]);

  const submit = async (choice: 'confirmed' | 'issue' | 'not_completed') => {
    if (submitting) return;
    setOutcome(choice);
    if (choice !== 'confirmed' && !issueDescription.trim()) {
      return; // require description for issue/not_completed
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/requests/confirm/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome: choice, issueDescription: issueDescription.trim() || undefined }),
      });
      if (res.ok) {
        setDone(true);
      } else {
        setError('submit_failed');
      }
    } catch {
      setError('submit_failed');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground text-sm">{t('common.loading')}</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (error === 'not_found' || !info) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center">
              <p className="font-semibold text-lg mb-2">{t('status.invalid')}</p>
              <p className="text-sm text-muted-foreground">{t('status.invalidHint')}</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  if (info.jobStatus === 'completed') {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center">
              <CheckCircle className="h-12 w-12 text-green-500 mx-auto mb-4" />
              <p className="font-semibold text-lg mb-2">Job already confirmed</p>
              <p className="text-sm text-muted-foreground">Request {info.requestNumber} has been completed. Thank you!</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  if (done) {
    const wasConfirmed = outcome === 'confirmed';
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center">
              {wasConfirmed
                ? <CheckCircle className="h-12 w-12 text-green-500 mx-auto mb-4" />
                : <AlertTriangle className="h-12 w-12 text-yellow-500 mx-auto mb-4" />}
              <p className="font-semibold text-lg mb-2">
                {wasConfirmed ? 'Thank you for confirming!' : 'Issue reported'}
              </p>
              <p className="text-sm text-muted-foreground">
                {wasConfirmed
                  ? `Your job with ${info.providerName} has been marked complete. You'll receive a review invitation shortly.`
                  : 'Our team has been notified and will follow up with you shortly.'}
              </p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  const needsDescription = outcome && outcome !== 'confirmed';

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <Card className="max-w-lg w-full">
          <CardContent className="p-8 space-y-6">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">Request {info.requestNumber}</p>
              <h1 className="font-display text-2xl font-bold mb-1">Was the work completed?</h1>
              <p className="text-muted-foreground text-sm">
                {info.providerName} has marked your job as completed
                {info.finalPrice != null ? ` at AWG ${info.finalPrice.toFixed(2)}` : ''}.
                Please confirm below.
              </p>
            </div>

            {needsDescription && (
              <div className="space-y-2">
                <Label htmlFor="issue-desc">
                  {outcome === 'not_completed' ? 'What was not completed?' : 'Describe the issue'}
                </Label>
                <Textarea
                  id="issue-desc"
                  value={issueDescription}
                  onChange={(e) => setIssueDescription(e.target.value)}
                  placeholder="Please describe what happened..."
                  className="min-h-[100px]"
                />
              </div>
            )}

            <div className="flex flex-col gap-3">
              <Button
                onClick={() => submit('confirmed')}
                disabled={submitting}
                className="w-full"
                size="lg"
              >
                <CheckCircle className="h-4 w-4 mr-2" />
                Yes, work was completed
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  if (outcome === 'issue' && issueDescription.trim()) {
                    submit('issue');
                  } else {
                    setOutcome('issue');
                  }
                }}
                disabled={submitting}
                className="w-full"
              >
                <AlertTriangle className="h-4 w-4 mr-2" />
                {outcome === 'issue' ? 'Submit issue report' : 'There was an issue'}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (outcome === 'not_completed' && issueDescription.trim()) {
                    submit('not_completed');
                  } else {
                    setOutcome('not_completed');
                  }
                }}
                disabled={submitting}
                className="w-full text-destructive hover:text-destructive"
              >
                <XCircle className="h-4 w-4 mr-2" />
                {outcome === 'not_completed' ? 'Submit — work not done' : 'Work was not completed'}
              </Button>
            </div>

            {error === 'submit_failed' && (
              <p className="text-sm text-destructive text-center">
                Something went wrong. Please try again or contact support.
              </p>
            )}
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
