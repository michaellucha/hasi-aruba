import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';

export default function ProviderRegisterPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
          <h1 className="font-display text-4xl font-bold mb-8 text-center">
            Provider Registration
          </h1>
          <Card>
            <CardContent className="p-12 text-center">
              <p className="text-muted-foreground">
                Registration form coming soon. Contact us directly to apply.
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
