import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Loader2, Eye, EyeOff, Building2 } from 'lucide-react';
import { useSearch } from 'wouter';

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
type LoginForm = z.infer<typeof loginSchema>;

export default function OrgLoginPage() {
  const { login } = useOrgAuth();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const redirectTo = new URLSearchParams(search).get('redirect') ?? '/org';
  const [showPw, setShowPw] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const form = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (data: LoginForm) => {
    setServerError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/org/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const json = await res.json() as { token?: string; error?: string };
      if (!res.ok) {
        setServerError(json.error ?? 'Login failed');
        return;
      }
      login(json.token!);
      setLocation(redirectTo);
    } catch {
      setServerError('Connection error — please try again');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Sign In | Property Operations | Hasi Aruba" />

      {/* Simple header */}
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
            <div
              className="h-12 w-12 rounded-xl flex items-center justify-center mx-auto mb-4"
              style={{ background: '#EAF9F7' }}
            >
              <Building2 className="h-6 w-6" style={{ color: '#10A6A6' }} />
            </div>
            <h1 className="font-display text-2xl font-bold" style={{ color: '#062B4F' }}>
              Welcome back
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Sign in to your Property Operations portal
            </p>
          </div>

          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="text-base">Sign in</CardTitle>
              <CardDescription className="text-sm">
                Submit and track service requests for your properties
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
                        <FormLabel>Email</FormLabel>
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
                  <FormField
                    control={form.control}
                    name="password"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Password</FormLabel>
                          <Link
                            href="/org/forgot-password"
                            className="text-xs hover:underline"
                            style={{ color: '#10A6A6' }}
                          >
                            Forgot password?
                          </Link>
                        </div>
                        <FormControl>
                          <div className="relative">
                            <Input
                              {...field}
                              type={showPw ? 'text' : 'password'}
                              autoComplete="current-password"
                              className="h-11 pr-10"
                              placeholder="••••••••"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPw(p => !p)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            >
                              {showPw ? (
                                <EyeOff className="h-4 w-4" />
                              ) : (
                                <Eye className="h-4 w-4" />
                              )}
                            </button>
                          </div>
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
                      'Sign in'
                    )}
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>

          <p className="text-center text-xs text-muted-foreground mt-6">
            Need access?{' '}
            <a href="mailto:info@hasiaruba.com" className="underline hover:text-foreground">
              Contact Hasi Aruba
            </a>
          </p>
        </div>
      </main>
    </div>
  );
}
