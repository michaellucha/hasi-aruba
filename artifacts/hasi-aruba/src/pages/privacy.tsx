import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead
        title="Privacy Policy | Hasi Aruba"
        description="Read the Hasi Aruba privacy policy. We are committed to protecting your personal information."
        canonical="https://hasiaruba.com/privacy"
      />
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
          <h1 className="font-display text-4xl sm:text-5xl font-bold mb-8">Privacy Policy</h1>
          <Card>
            <CardContent className="p-8 sm:p-12 prose max-w-none">
              <p className="text-sm text-muted-foreground">Last updated: January 2025</p>
              <h2>Information We Collect</h2>
              <p>
                We collect information you provide when submitting service requests or creating provider accounts,
                including name, contact details, service requirements, and business credentials.
              </p>
              <h2>How We Use Your Information</h2>
              <p>
                Your information is used to match service requests with providers, facilitate communication,
                process payments, and improve our platform. We share request details with matched providers only.
              </p>
              <h2>Data Security</h2>
              <p>
                We implement industry-standard security measures to protect your data. Access is restricted to
                authorized personnel only.
              </p>
              <h2>Your Rights</h2>
              <p>
                You may request access to, correction of, or deletion of your personal data. Contact us at
                privacy@hasiaruba.com for data-related requests.
              </p>
              <h2>Cookies</h2>
              <p>
                We use essential cookies to maintain session state and language preferences. No tracking cookies
                are used without consent.
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
