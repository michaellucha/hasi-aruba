import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Loader2, CheckCircle2, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { useSearch } from 'wouter';

const schema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters'),
  confirm: z.string().min(1, 'Please confirm your password'),
}).refine(d => d.password === d.confirm, {
  message: 'Passwords do not match',
  path: ['confirm'],
});
type FormData = z.infer<typeof schema>;

export default function OrgResetPasswordPage() {
  const search = useSearch();
  const resetToken = new URLSearchParams(search).get('token') ?? '';
  const [, setLocation] = useLocation();

  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<FormData>({ resolver: zodResolver(schema) });

  if (!resetToken) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Reset Password | Property Operations | Hasi Aruba" />
        <header className="border-b bg-white">
          <div className="flex items-center gap-2 px-4 h-14">
            <span className="font-display font-bold text-lg" style={{ color: '#062B4F' }}>HASI</span>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="text-center space-y-4 max-w-sm">
            <AlertCircle className="h-10 w-10 mx-auto text-destructive" />
            <h1 className="font-display text-xl font-bold" style={{ color: '#062B4F' }}>Invalid link</h1>
            <p className="text-sm text-muted-foreground">
              This password reset link is invalid or missing. Please request a new one.
            </p>
            <Link href="/org/forgot-password">
              <Button className="w-full" style={{ background: '#10A6A6' }}>
                Request a new link
              </Button>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const onSubmit = async (data: FormData) => {
    setServerError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/org/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, password: data.password }),
      });
      const json = await res.json() as { success?: boolean; error?: string };
      if (!res.ok) {
        setServerError(json.error ?? 'Reset failed');
        return;
      }
      setDone(true);
    } catch {
      setServerError('Connection error — please try again');
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Password Set | Property Operations | Hasi Aruba" />
        <header className="border-b bg-white">
          <div className="flex items-center gap-2 px-4 h-14">
            <span className="font-display font-bold text-lg" style={{ color: '#062B4F' }}>HASI</span>
            <span className="text-muted-foreground text-xs border-l pl-2.5">Property Operations</span>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center py-12 px-4">
          <div className="w-full max-w-sm">
            <Card>
              <CardContent className="py-8 text-center">
                <CheckCircle2 className="h-10 w-10 mx-auto mb-4" style={{ color: '#10A6A6' }} />
                <h2 className="font-semibold text-lg mb-2">Password set successfully</h2>
                <p className="text-sm text-muted-foreground mb-6">
                  Your password has been updated. You can now sign in.
                </p>
                <Button className="w-full" style={{ background: '#10A6A6' }} onClick={() => setLocation('/org/login')}>
                  Sign in
                </Button>
              </CardContent>
            </Card>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Set New Password | Property Operations | Hasi Aruba" />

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
          <div className="text-center mb-8">
            <h1 className="font-display text-2xl font-bold" style={{ color: '#062B4F' }}>
              Set your password
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Choose a strong password to secure your account
            </p>
          </div>

          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="text-base">New password</CardTitle>
              <CardDescription className="text-sm">At least 8 characters</CardDescription>
            </CardHeader>
            <CardContent>
              <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                  <FormField
                    control={form.control}
                    name="password"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>New password</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Input
                              {...field}
                              type={showPw ? 'text' : 'password'}
                              autoComplete="new-password"
                              className="h-11 pr-10"
                              placeholder="••••••••"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPw(p => !p)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            >
                              {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="confirm"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Confirm password</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Input
                              {...field}
                              type={showConfirm ? 'text' : 'password'}
                              autoComplete="new-password"
                              className="h-11 pr-10"
                              placeholder="••••••••"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirm(p => !p)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            >
                              {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {serverError && (
                    <div className="flex items-center gap-2 text-sm text-destructive">
                      <AlertCircle className="h-4 w-4 shrink-0" /> {serverError}
                    </div>
                  )}
                  <Button
                    type="submit"
                    disabled={loading}
                    className="w-full h-11 font-semibold"
                    style={{ background: '#10A6A6' }}
                  >
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Set password'}
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
