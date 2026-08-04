import { useState, useEffect } from 'react';
import { useParams } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CheckCircle, XCircle, HelpCircle } from 'lucide-react';

type Lang = 'en' | 'es';

const T: Record<Lang, {
  loading: string; notFound: string;
  alreadyAnswered: string; alreadyAnsweredHint: string;
  request: string; question: string; hint: string;
  yes: string; no: string; help: string;
  thankYouYes: string; thankYouYesHint: string;
  thankYouNo: string; thankYouNoHint: string;
  thankYouHelp: string; error: string;
}> = {
  en: {
    loading: 'Loading…',
    notFound: 'This link is invalid or has expired.',
    alreadyAnswered: 'Already answered',
    alreadyAnsweredHint: 'Thank you — your response has already been recorded.',
    request: 'Request',
    question: 'Did you continue working with this provider outside Hasi Aruba?',
    hint: 'This is a confidential question to help us improve the platform for everyone in Aruba.',
    yes: 'Yes, we continued outside Hasi Aruba',
    no: 'No, we did not',
    help: 'I need help with something',
    thankYouYes: 'Thank you for your honesty.',
    thankYouYesHint: 'Your response helps us maintain a fair marketplace. Our team may reach out to follow up.',
    thankYouNo: 'Thank you!',
    thankYouNoHint: 'Your response has been recorded.',
    thankYouHelp: 'Our team will reach out to you shortly.',
    error: 'Something went wrong. Please try again.',
  },
  es: {
    loading: 'Cargando…',
    notFound: 'Este enlace no es válido o ha expirado.',
    alreadyAnswered: 'Ya respondido',
    alreadyAnsweredHint: 'Gracias — tu respuesta ya ha sido registrada.',
    request: 'Solicitud',
    question: '¿Continuó trabajando con este proveedor fuera de Hasi Aruba?',
    hint: 'Esta es una pregunta confidencial para ayudarnos a mejorar la plataforma para todos en Aruba.',
    yes: 'Sí, continuamos fuera de Hasi Aruba',
    no: 'No, no lo hicimos',
    help: 'Necesito ayuda con algo',
    thankYouYes: 'Gracias por su honestidad.',
    thankYouYesHint: 'Tu respuesta nos ayuda a mantener un mercado justo. Nuestro equipo puede comunicarse contigo.',
    thankYouNo: '¡Gracias!',
    thankYouNoHint: 'Tu respuesta ha sido registrada.',
    thankYouHelp: 'Nuestro equipo se comunicará contigo pronto.',
    error: 'Algo salió mal. Por favor intenta de nuevo.',
  },
};

interface AntiBypassInfo {
  requestNumber: string;
  providerName: string;
  lang: Lang;
  responded: boolean;
}

export default function AntiBypassPage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<AntiBypassInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [answered, setAnswered] = useState<'yes' | 'no' | 'help' | null>(null);

  const lang: Lang = info?.lang ?? 'en';
  const tx = T[lang];

  useEffect(() => {
    if (!token) return;
    fetch(`/api/requests/anti-bypass/${token}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then((data: AntiBypassInfo) => { setInfo(data); setLoading(false); })
      .catch(() => { setError('not_found'); setLoading(false); });
  }, [token]);

  const submit = async (response: 'yes' | 'no' | 'help') => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/requests/anti-bypass/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response }),
      });
      if (res.ok) {
        setAnswered(response);
      } else {
        setSubmitError(tx.error);
      }
    } catch {
      setSubmitError(tx.error);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Verify Request | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground text-sm">{T.en.loading}</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (error || !info) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Verify Request | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center">
              <p className="font-semibold text-lg mb-2">{T.en.notFound}</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  if (info.responded || answered) {
    const a = answered;
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Verify Request | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center space-y-3">
              {a === 'help'
                ? <HelpCircle className="h-12 w-12 text-blue-500 mx-auto" />
                : <CheckCircle className="h-12 w-12 text-green-500 mx-auto" />}
              <p className="font-semibold text-lg">
                {!a ? tx.alreadyAnswered : a === 'yes' ? tx.thankYouYes : a === 'no' ? tx.thankYouNo : tx.thankYouHelp}
              </p>
              <p className="text-sm text-muted-foreground">
                {!a ? tx.alreadyAnsweredHint : a === 'yes' ? tx.thankYouYesHint : a === 'no' ? tx.thankYouNoHint : tx.thankYouHelp}
              </p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Verify Request | Hasi Aruba" />
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <Card className="max-w-lg w-full">
          <CardContent className="p-8 space-y-6">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">
                {tx.request} {info.requestNumber}
              </p>
              <h1 className="font-display text-xl font-bold mb-2">{tx.question}</h1>
              <p className="text-sm text-muted-foreground">{tx.hint}</p>
            </div>
            {submitError && <p className="text-sm text-destructive">{submitError}</p>}
            <div className="flex flex-col gap-3">
              <Button
                onClick={() => submit('yes')}
                disabled={submitting}
                variant="outline"
                className="w-full justify-start gap-3 h-12"
              >
                <XCircle className="h-4 w-4 text-destructive shrink-0" />
                {tx.yes}
              </Button>
              <Button
                onClick={() => submit('no')}
                disabled={submitting}
                className="w-full justify-start gap-3 h-12"
              >
                <CheckCircle className="h-4 w-4 shrink-0" />
                {tx.no}
              </Button>
              <Button
                onClick={() => submit('help')}
                disabled={submitting}
                variant="ghost"
                className="w-full justify-start gap-3 h-12"
              >
                <HelpCircle className="h-4 w-4 shrink-0" />
                {tx.help}
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
