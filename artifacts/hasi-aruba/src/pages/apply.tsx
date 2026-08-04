import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CheckCircle2, TrendingUp, Users, Shield } from 'lucide-react';

export default function ApplyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead
        title="Join as a Provider | Hasi Aruba"
        description="Apply to join the Hasi Aruba professional network and connect with customers looking for maintenance services in Aruba."
        canonical="https://hasiaruba.com/apply"
      />
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
          <div className="text-center mb-16">
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-6">Join Hasi Aruba</h1>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto mb-8">
              Grow your business by connecting with customers actively looking for your services.
            </p>
            <Link href="/provider/register">
              <Button size="lg">Apply as Provider</Button>
            </Link>
          </div>

          <div className="grid md:grid-cols-2 gap-8 mb-16">
            <Card>
              <CardContent className="p-8">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-secondary/10 mb-4">
                  <TrendingUp className="h-6 w-6 text-secondary" />
                </div>
                <h3 className="font-display text-xl font-bold mb-3">Grow Your Business</h3>
                <p className="text-muted-foreground">
                  Access qualified leads from customers actively seeking your services. No cold calling.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-8">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-primary/10 mb-4">
                  <Users className="h-6 w-6 text-primary" />
                </div>
                <h3 className="font-display text-xl font-bold mb-3">Build Your Reputation</h3>
                <p className="text-muted-foreground">
                  Collect verified reviews and showcase your work to build trust with new customers.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-8">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-accent/10 mb-4">
                  <Shield className="h-6 w-6 text-accent" />
                </div>
                <h3 className="font-display text-xl font-bold mb-3">Fair & Transparent</h3>
                <p className="text-muted-foreground">
                  No hidden fees. Clear pricing structure. You only pay when you complete jobs.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-8">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-chart-5/10 mb-4">
                  <CheckCircle2 className="h-6 w-6 text-chart-5" />
                </div>
                <h3 className="font-display text-xl font-bold mb-3">Easy to Use</h3>
                <p className="text-muted-foreground">
                  Simple dashboard to manage invites, send quotes, track jobs, and view earnings.
                </p>
              </CardContent>
            </Card>
          </div>

          <Card className="border-2">
            <CardContent className="p-12 text-center">
              <h2 className="font-display text-3xl font-bold mb-6">Requirements</h2>
              <ul className="space-y-3 text-left max-w-2xl mx-auto mb-8">
                <li className="flex items-start gap-3">
                  <CheckCircle2 className="h-5 w-5 text-secondary flex-shrink-0 mt-0.5" />
                  <span>Valid business registration or professional certification</span>
                </li>
                <li className="flex items-start gap-3">
                  <CheckCircle2 className="h-5 w-5 text-secondary flex-shrink-0 mt-0.5" />
                  <span>Minimum 2 years of experience in your field</span>
                </li>
                <li className="flex items-start gap-3">
                  <CheckCircle2 className="h-5 w-5 text-secondary flex-shrink-0 mt-0.5" />
                  <span>Verifiable identity and contact information</span>
                </li>
                <li className="flex items-start gap-3">
                  <CheckCircle2 className="h-5 w-5 text-secondary flex-shrink-0 mt-0.5" />
                  <span>Commitment to quality service and customer satisfaction</span>
                </li>
              </ul>
              <Link href="/provider/register">
                <Button size="lg">Start Your Application</Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
