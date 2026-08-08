import { useState } from 'react';
import { Link } from 'wouter';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Loader2, CheckCircle2, ArrowLeft } from 'lucide-react';

const schema = z.object({
  email: z.string().email('Please enter a valid email address'),
});
type FormData = z.infer<typeof schema>;

export default function OrgForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = async (data: FormData) => {
    setServerError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/org/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const json = await res.json() as { error?: string };
        setServerError(json.error ?? 'Request failed');
        return;
      }
      setSent(true);
    } catch {
      setServerError('Connection error — please try again');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Forgot Password | Property Operations | Hasi Aruba" />

      <header className="border-b bg-white">
        <div className="flex items-center gap-2 px-4 h-14">
          <span className="font-display font-bold text-lg tracking-tight" style={{ color: '#062B4F' }}>
            HASI
          </span>
          <span className="text-muted-foreground text-xs border-l pl-2.5">Property Operations</span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <div className="w-full max-w-sm">
          <div className="mb-4">
            <Link href="/org/login" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
            </Link>
          </div>

          <div className="text-center mb-8">
            <h1 className="font-display text-2xl font-bold" style={{ color: '#062B4F' }}>
              Reset your password
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Enter your email and we'll send you a reset link
            </p>
          </div>

          {sent ? (
            <Card>
              <CardContent className="py-8 text-center">
                <CheckCircle2 className="h-10 w-10 mx-auto mb-4" style={{ color: '#10A6A6' }} />
                <h2 className="font-semibold text-lg mb-2">Check your email</h2>
                <p className="text-sm text-muted-foreground">
                  If that email address has an account, we've sent a password reset link.
                  The link expires in 1 hour.
                </p>
                <Link href="/org/login">
                  <Button variant="outline" className="mt-6 w-full">
                    Back to sign in
                  </Button>
                </Link>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="pb-4">
                <CardTitle className="text-base">Password reset</CardTitle>
                <CardDescription className="text-sm">
                  We'll email you a link to reset your password
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Form {...form}>
                  <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                    <FormField
                      control={form.control}
                      name="email"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Email address</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type="email"
                              autoComplete="email"
                              className="h-11"
                              placeholder="you@company.com"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    {serverError && (
                      <p className="text-sm text-destructive">{serverError}</p>
                    )}
                    <Button
                      type="submit"
                      disabled={loading}
                      className="w-full h-11 font-semibold"
                      style={{ background: '#10A6A6' }}
                    >
                      {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        'Send reset link'
                      )}
                    </Button>
                  </form>
                </Form>
              </CardContent>
            </Card>
          )}
        </div>
      </main>
    </div>
  );
}
