import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { Logo } from '@/components/hasi/Logo';

export function Footer() {
  const { t } = useI18n();

  return (
    <footer style={{ background: '#062B4F' }} className="text-white mt-auto">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10 lg:gap-12">
          {/* Brand column */}
          <div className="sm:col-span-2 lg:col-span-1">
            <Logo variant="white" size="md" />
            <p className="mt-4 text-sm leading-relaxed" style={{ color: 'rgba(255,255,255,0.65)' }}>
              {t('footer.tagline.en')}<br />
              <span className="italic">{t('footer.tagline.es')}</span>
            </p>
          </div>

          {/* Services */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest mb-4" style={{ color: '#10A6A6' }}>
              {t('footer.col.services')}
            </h3>
            <ul className="space-y-2.5">
              <li>
                <Link href="/services" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('nav.services')}
                </Link>
              </li>
              <li>
                <Link href="/providers" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('nav.providers')}
                </Link>
              </li>
              <li>
                <Link href="/how-it-works" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('nav.howItWorks')}
                </Link>
              </li>
              <li>
                <Link href="/maintenance-aruba" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  Maintenance services in Aruba
                </Link>
              </li>
              <li>
                <Link href="/services/plumbing" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  Plumbing services in Aruba
                </Link>
              </li>
              <li>
                <Link href="/hasi-direct" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  Hasi Direct for property companies
                </Link>
              </li>
              <li>
                <Link href="/request" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('cta.requestService')}
                </Link>
              </li>
            </ul>
          </div>

          {/* Company */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest mb-4" style={{ color: '#10A6A6' }}>
              {t('footer.col.company')}
            </h3>
            <ul className="space-y-2.5">
              <li>
                <Link href="/about" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('nav.about')}
                </Link>
              </li>
              <li>
                <Link href="/apply" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('nav.apply')}
                </Link>
              </li>
              <li>
                <Link href="/for-providers" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  Information for providers
                </Link>
              </li>
              <li>
                <Link href="/contact" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  Contact Hasi Aruba
                </Link>
              </li>
              <li>
                <Link href="/provider/login" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('nav.providerLogin')}
                </Link>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest mb-4" style={{ color: '#10A6A6' }}>
              {t('footer.col.legal')}
            </h3>
            <ul className="space-y-2.5">
              <li>
                <Link href="/terms" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('footer.terms')}
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="text-sm transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {t('footer.privacy')}
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Bottom bar */}
      <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)' }}>
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <p className="text-xs" style={{ color: 'rgba(255,255,255,0.45)' }}>
            © {new Date().getFullYear()} Hasi Aruba. {t('footer.rights')}
          </p>
          <p className="text-xs" style={{ color: 'rgba(255,255,255,0.35)' }}>
            Aruba
          </p>
        </div>
      </div>
    </footer>
  );
}
