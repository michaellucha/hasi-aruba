import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Home } from 'lucide-react';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { useI18n } from '@/contexts/i18n-context';

export default function NotFound() {
  const { t } = useI18n();

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead noIndex title="Page Not Found | Hasi Aruba" />
      <Header />
      <main className="flex-1 flex items-center justify-center py-20 px-4">
        <div className="text-center max-w-md">
          <div
            className="font-display text-[8rem] font-bold leading-none mb-2"
            style={{ color: '#EAF9F7', WebkitTextStroke: '2px #10A6A6' }}
          >
            404
          </div>
          <h1 className="font-display text-3xl font-bold mb-3" style={{ color: '#062B4F' }}>
            {t('notFound.title')}
          </h1>
          <p className="text-base mb-8" style={{ color: '#60758A' }}>
            {t('notFound.description')}
          </p>
          <Link href="/">
            <Button
              size="lg"
              className="gap-2 h-12 px-8 font-semibold"
              style={{ background: '#10A6A6' }}
            >
              <Home className="h-4 w-4" />
              {t('notFound.backHome')}
            </Button>
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
