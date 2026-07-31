import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';

export default function AboutPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
          <h1 className="font-display text-4xl sm:text-5xl font-bold mb-8">About Hasi Aruba</h1>
          <Card>
            <CardContent className="p-8 sm:p-12 prose prose-lg max-w-none">
              <p className="lead">
                Hasi Aruba is Aruba's first comparison platform for service requests. We connect residents
                with verified professional providers across all service categories.
              </p>
              <h2>Our Mission</h2>
              <p>
                To make finding and hiring service providers transparent, simple, and fair for everyone in Aruba.
              </p>
              <h2>How We Started</h2>
              <p>
                Launched in 2024, Hasi Aruba began with a carefully selected group of founding providers.
                We're growing thoughtfully to maintain quality and trust.
              </p>
              <h2>What Makes Us Different</h2>
              <ul>
                <li>One request, multiple quotes — you decide</li>
                <li>All providers are verified before joining</li>
                <li>Transparent reviews from real customers</li>
                <li>Bilingual support (English & Spanish)</li>
                <li>Local focus, built for Aruba</li>
              </ul>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
