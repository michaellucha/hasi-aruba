import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';

export function Footer() {
  const { t } = useI18n();

  return (
    <footer className="border-t bg-card mt-auto">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          <div>
            <div className="flex items-center gap-2 mb-4">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary">
                <span className="font-display text-base font-bold text-primary-foreground">H</span>
              </div>
              <span className="font-display text-lg font-bold">Hasi Aruba</span>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {t('landing.hero.subtitle')}
            </p>
          </div>

          <div>
            <h3 className="font-semibold mb-3 text-sm">{t('nav.services')}</h3>
            <ul className="space-y-2">
              <li>
                <Link href="/services" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  {t('nav.services')}
                </Link>
              </li>
              <li>
                <Link href="/providers" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  {t('nav.providers')}
                </Link>
              </li>
              <li>
                <Link href="/how-it-works" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  {t('nav.howItWorks')}
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="font-semibold mb-3 text-sm">Company</h3>
            <ul className="space-y-2">
              <li>
                <Link href="/about" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  {t('nav.about')}
                </Link>
              </li>
              <li>
                <Link href="/contact" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  {t('nav.contact')}
                </Link>
              </li>
              <li>
                <Link href="/apply" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  {t('nav.apply')}
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="font-semibold mb-3 text-sm">Legal</h3>
            <ul className="space-y-2">
              <li>
                <Link href="/terms" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  Terms & Conditions
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  Privacy Policy
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t mt-8 pt-8 text-center text-sm text-muted-foreground">
          © {new Date().getFullYear()} Hasi Aruba. All rights reserved.
        </div>
      </div>
    </footer>
  );
}
