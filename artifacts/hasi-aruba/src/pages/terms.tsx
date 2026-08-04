import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';

export default function TermsPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead
        title="Terms of Service | Hasi Aruba"
        description="Read the Hasi Aruba terms and conditions for using the platform."
        canonical="https://hasiaruba.com/terms"
      />
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
          <h1 className="font-display text-4xl sm:text-5xl font-bold mb-8">Terms & Conditions</h1>
          <Card>
            <CardContent className="p-8 sm:p-12 prose max-w-none">
              <p className="text-sm text-muted-foreground">Last updated: January 2025</p>
              <h2>1. Service Description</h2>
              <p>
                Hasi Aruba operates a platform connecting service requesters with service providers in Aruba.
                We facilitate the comparison and selection process but are not direct parties to service agreements.
              </p>
              <h2>2. User Responsibilities</h2>
              <p>
                Users must provide accurate information and communicate clearly with providers. Service requesters
                are responsible for final provider selection and payment terms.
              </p>
              <h2>3. Provider Terms</h2>
              <p>
                Providers must maintain valid licenses, deliver quoted services, and respond professionally.
                Platform fees apply to completed jobs as outlined in pricing tiers.
              </p>
              <h2>4. Limitation of Liability</h2>
              <p>
                Hasi Aruba is a platform service. We verify provider credentials but do not guarantee service outcomes.
                Users engage with providers at their own discretion.
              </p>
              <h2>5. Dispute Resolution</h2>
              <p>
                Disputes between users and providers should first be resolved directly. Hasi Aruba may facilitate
                communication but is not obligated to mediate.
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
